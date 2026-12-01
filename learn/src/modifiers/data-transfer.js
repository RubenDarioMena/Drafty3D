import { Box3, Euler, Matrix4, Quaternion, Ray, Triangle, Vector3 } from 'three';
import { cornerNormals, setCustomNormals } from '../mesh.js';
import { faceNormal, vertexNormal } from '../ops/geometry.js';
import { vertexGroupInfluence } from './influence.js';
import { clipNgon } from './polyfill.js';

const defaults = Object.freeze({
  object: null, use_vert_data: false, use_loop_data: false, data_types_verts: [], data_types_loops: [],
  use_edge_data: false, data_types_edges: [], edge_mapping: 'NEAREST',
  use_poly_data: false, data_types_polys: [], poly_mapping: 'NEAREST',
  vert_mapping: 'NEAREST', loop_mapping: 'NEAREST_POLYNOR', layers_vgroup_select_src: 'ALL',
  layers_vgroup_select_dst: 'NAME', use_object_transform: true, use_max_distance: false,
  max_distance: 1, ray_radius: 0, islands_precision: 0, mix_mode: 'REPLACE', mix_factor: 1,
  vertex_group: '', invert_vertex_group: false,
});

const vec = p => new Vector3(...p);
const clamp = t => Math.min(1, Math.max(0, t));

const f = Math.fround;
const roundVec = v => v.set(f(v.x), f(v.y), f(v.z));
const diff = (a, b) => roundVec(a.clone().sub(b));
const dot = (a, b) => f(f(f(a.x * b.x) + f(a.y * b.y)) + f(a.z * b.z));
const moved = (a, delta, t) => roundVec(a.clone().add(roundVec(delta.clone().multiplyScalar(t))));
function distanceSq(a, b) {
  const d = diff(a, b);
  return dot(d, d);
}

function centerOf(points) {
  const sum = new Vector3();
  for (const p of points) roundVec(sum.add(p));
  return roundVec(sum.multiplyScalar(f(1 / points.length)));
}

function transformed(p, matrix) {
  const m = matrix.elements;
  return new Vector3(...[0, 1, 2].map(i =>
    f(f(f(f(p[0] * f(m[i])) + f(p[1] * f(m[i + 4]))) + f(p[2] * f(m[i + 8]))) + f(m[i + 12]))));
}

// closest_on_tri_to_point_v3 tests the vertex and edge Voronoi regions first.
// Rounding the point on each directed edge matters for adjoining triangles.
function closestOnTri(p, {a, b, c}) {
  const ab = diff(b, a), ac = diff(c, a), ap = diff(p, a);
  const d1 = dot(ab, ap), d2 = dot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return a;
  const bp = diff(p, b), d3 = dot(ab, bp), d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return b;
  const vc = f(f(d1 * d4) - f(d3 * d2));
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return moved(a, ab, f(d1 / f(d1 - d3)) || 0);
  const cp = diff(p, c), d5 = dot(ab, cp), d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return c;
  const vb = f(f(d5 * d2) - f(d1 * d6));
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return moved(a, ac, f(d2 / f(d2 - d6)) || 0);
  const va = f(f(d3 * d6) - f(d5 * d4)), db = f(d4 - d3), dc = f(d5 - d6);
  if (va <= 0 && db >= 0 && dc >= 0) return moved(b, diff(c, b), f(db / f(db + dc)) || 0);
  const inv = f(1 / f(f(va + vb) + vc));
  return moved(moved(a, ab, f(vb * inv)), ac, f(vc * inv));
}

function matrix(t = {}) {
  if (t?.matrix) return new Matrix4().fromArray(t.matrix);
  const angles = (t?.rotation ?? [0, 0, 0]).map(v => v * Math.PI / 180);
  return new Matrix4().compose(vec(t?.location ?? [0, 0, 0]),
    new Quaternion().setFromEuler(new Euler(...angles, 'ZYX')), vec(t?.scale ?? [1, 1, 1]));
}

// Eigen inverts the four 2x2 blocks in single precision. Computing the
// transform in double precision can change which triangle wins an edge hit.
function inverseBlocks(m) {
  const block = i => [m[i], m[i + 4], m[i + 1], m[i + 5]];
  const a = block(0), b = block(8), c = block(2), d = block(10);
  const det = v => f(f(v[0] * v[3]) - f(v[1] * v[2]));
  const adj = v => [v[3], -v[1], -v[2], v[0]];
  const mul = (u, v) => u.map((_, i) => {
    const row = i & 2, col = i & 1;
    return f(f(u[row] * v[col]) + f(u[row + 1] * v[col + 2]));
  });
  const ab = mul(adj(a), b), dc = mul(adj(d), c);
  const trace = f(f(f(ab[0] * dc[0]) + f(ab[2] * dc[1])) + f(f(ab[1] * dc[2]) + f(ab[3] * dc[3])));
  const determinant = f(f(f(det(a) * det(d)) + f(det(b) * det(c))) - trace);
  const inv = determinant ? f(1 / determinant) : 0;
  const minor = (v, scale, product) => adj(v.map((n, i) => f(f(n * scale) - product[i]))).map(x => f(x * inv));
  const A = minor(a, det(d), mul(b, dc)), D = minor(d, det(a), mul(c, ab));
  const B = minor(c, det(b), mul(d, adj(ab))), C = minor(b, det(c), mul(a, adj(dc)));
  return [A[0], A[2], C[0], C[2], A[1], A[3], C[1], C[3],
    B[0], B[2], D[0], D[2], B[1], B[3], D[1], D[3]];
}

function relativeMatrix(source, dest) {
  const inv = inverseBlocks(matrix(source).elements.map(f));
  const local = matrix(dest).elements.map(f);
  const entries = local.map((_, i) => {
    const row = i % 4, col = i - row;
    return f(f(f(inv[row] * local[col]) + f(inv[row + 4] * local[col + 1])) +
      f(f(inv[row + 8] * local[col + 2]) + f(inv[row + 12] * local[col + 3])));
  });
  return new Matrix4().fromArray(entries);
}

function normalizeNormal(normal) {
  const squared = dot(normal, normal);
  if (squared <= f(1e-35)) return normal.set(0, 0, 0);
  return roundVec(normal.multiplyScalar(f(1 / f(Math.sqrt(squared)))));
}

// layerInterp_normal accumulates and normalizes the weighted sum in float32.
function interpolateNormal(face, map) {
  const normal = new Vector3();
  for (const [vertex, weight] of map) {
    const source = face.normals[face.ids.indexOf(vertex)];
    roundVec(normal.add(roundVec(source.clone().multiplyScalar(f(weight)))));
  }
  return normalizeNormal(normal);
}

function transformedNormal(normal, matrix) {
  const m = matrix.elements;
  const n = new Vector3(...[0, 1, 2].map(i =>
    f(f(f(f(normal[0]) * m[i]) + f(f(normal[1]) * m[i + 4])) + f(f(normal[2]) * m[i + 8]))));
  return normalizeNormal(n);
}

function onSegment(p, a, b) {
  const ab = b.clone().sub(a);
  const t = clamp(p.clone().sub(a).dot(ab) / (ab.lengthSq() || 1));
  return { t, point: a.clone().addScaledVector(ab, t) };
}

// interp_weights_poly_v3 uses 3D mean-value coordinates over the entire polygon.
function polygonWeights(point, points) {
  const rays = points.map(p => p.clone().sub(point));
  const lengths = rays.map(p => p.length());
  const epsilon = Math.max(...rays.map(p => Math.max(Math.abs(p.x), Math.abs(p.y), Math.abs(p.z)))) * 2 ** -19;
  const tangents = [];
  for (let i = 0; i < points.length; i++) {
    const j = (i + 1) % points.length;
    const edge = onSegment(point, points[i], points[j]);
    if (edge.point.distanceTo(point) <= epsilon) {
      return points.map((_, k) => k === i ? 1 - edge.t : k === j ? edge.t : 0);
    }
    const cross = rays[i].clone().cross(rays[j]).length();
    tangents.push(cross ? (lengths[i] * lengths[j] - rays[i].dot(rays[j])) / cross : 0);
  }
  const weights = lengths.map((length, i) => (tangents.at(i - 1) + tangents[i]) / length);
  const sum = weights.reduce((a, b) => a + b, 0);
  return weights.map(w => sum ? w / sum : 0);
}

// BLI_kdopbvh partitions on the upper bound along the longest axis. Its
// median-of-three partition can reorder equal keys, which affects shared edges.
function partition(nodes, nth, axis) {
  const key = node => node.box.max[axis];
  let lo = 0, hi = nodes.length;
  while (hi - lo > 3) {
    const a = key(nodes[lo]), b = key(nodes[(lo + hi) >> 1]), c = key(nodes[hi - 1]);
    const pivot = Math.max(Math.min(a, b), Math.min(Math.max(a, b), c));
    let left = lo, right = hi;
    while (true) {
      while (key(nodes[left]) < pivot) left++;
      do { right--; } while (key(nodes[right]) > pivot);
      if (left >= right) break;
      [nodes[left], nodes[right]] = [nodes[right], nodes[left]];
      left++;
    }
    if (nth < left) hi = left;
    else lo = left;
  }
  const sorted = nodes.slice(lo, hi).sort((a, b) => key(a) - key(b));
  nodes.splice(lo, sorted.length, ...sorted);
}

function leaf(points, data) {
  const box = new Box3().setFromPoints(points).expandByScalar(2 ** -23);
  for (const v of [box.min, box.max]) v.set(Math.fround(v.x), Math.fround(v.y), Math.fround(v.z));
  return { box, data };
}

function buildTree(nodes) {
  if (nodes.length <= 1) return nodes[0];
  const box = new Box3();
  for (const node of nodes) box.union(node.box);
  const size = box.getSize(new Vector3());
  const axis = size.x > size.y && size.x > size.z ? 'x' : size.y > size.z ? 'y' : 'z';
  const capacity = 2 ** Math.floor(Math.log2(nodes.length - 1));
  const split = Math.min(capacity, nodes.length - capacity / 2);
  partition(nodes, Math.ceil(split), axis);
  return { box, axis, left: buildTree(nodes.slice(0, Math.ceil(split))), right: buildTree(nodes.slice(Math.ceil(split))) };
}

function visit(node, point, ray, radius, best, callback) {
  if (!node) return;
  if (ray) {
    const bounds = radius ? node.box.clone().expandByScalar(radius) : node.box;
    if (!ray.intersectsBox(bounds)) return;
  } else if (node.box.distanceToPoint(point) > best.distance) return;
  if (node.data !== undefined) {
    const hit = callback(node.data, best.distance);
    // Blender 5.3's point/edge query resolves a float-distance tie by
    // primitive index. Triangle remapping retains the first BVH leaf.
    const lowerIndex = hit && best.hit && hit.order < best.hit.order;
    if (hit && (hit.distance < best.distance || (hit.distance === best.distance && lowerIndex))) {
      best.distance = hit.distance;
      best.hit = hit;
    }
    return;
  }
  const forward = ray ? ray.direction[node.axis] > 0 : point[node.axis] <= node.left.box.max[node.axis];
  visit(forward ? node.left : node.right, point, ray, radius, best, callback);
  visit(forward ? node.right : node.left, point, ray, radius, best, callback);
}

function region(faces, positions, ids = [...new Set(faces.flatMap(face => face.ids))].sort((a,b) => a-b)) {
  return {
    faces,
    vertices: buildTree(ids.map(id => leaf([positions.get(id)], id))),
    surface: buildTree(faces.flatMap(face => face.triangles.map(tri => leaf([tri.a, tri.b, tri.c], { tri, face })))),
  };
}

function geometry(mesh) {
  const positions = new Map([...mesh.verts].map(([id, p]) => [id, vec(p)]));
  const normals = cornerNormals(mesh);
  const faces = [...mesh.faces].map(([id, ids]) => {
    const points = ids.map(v => positions.get(v));
    let tessellation;
    if (ids.length === 3) tessellation = [ids];
    else if (ids.length === 4) {
      const [a, b, c, d] = points;
      const ac = c.clone().sub(a);
      const flipped = ac.clone().cross(b.clone().sub(a)).dot(d.clone().sub(a).cross(ac)) < 0;
      tessellation = flipped ? [[ids[0],ids[1],ids[3]], [ids[1],ids[2],ids[3]]] :
        [[ids[0],ids[1],ids[2]], [ids[0],ids[2],ids[3]]];
    } else tessellation = clipNgon(ids, ids.map(v => mesh.verts.get(v)));
    return { id, ids, points, center: centerOf(points), normal: vec(faceNormal(mesh, id)),
      normals: normals.get(id).map(vec), triangles: tessellation.map(tri => new Triangle(...tri.map(v => positions.get(v)))) };
  });
  const edges = [...mesh.edges].map(([id, ids], order) => leaf(ids.map(v => positions.get(v)), { id, ids, order }));
  return { positions, ...region(faces, positions, [...positions.keys()]), edges: buildTree(edges) };
}

function closestVertex(point, positions, ids) {
  let vertex, best = Infinity;
  for (const id of ids) {
    const distance = point.distanceToSquared(positions.get(id));
    if (distance < best) { vertex = id; best = distance; }
  }
  return { vertex, distance: Math.sqrt(best) };
}

function nearest(point, tree, geo, limit) {
  const best = { distance: limit };
  visit(tree, point, null, 0, best, vertex => ({ vertex, order: vertex, distance: Math.sqrt(distanceSq(point, geo.positions.get(vertex))) }));
  return best.hit;
}

function edgeMap(point, geo, mode, limit) {
  const best = { distance: limit };
  visit(geo.edges, point, null, 0, best, ({ ids: [a, b], order }) => {
    const hit = onSegment(point, geo.positions.get(a), geo.positions.get(b));
    const closest = distanceSq(point, geo.positions.get(a)) <= distanceSq(point, geo.positions.get(b)) ? a : b;
    const map = mode === 'EDGE_NEAREST' ? [[closest, 1]] : [[a, 1 - hit.t], [b, hit.t]];
    return { distance: Math.sqrt(distanceSq(hit.point, point)), map, order };
  });
  return best.hit?.map;
}

// BLI sweeps a sphere over a finite segment. Its roots are fractions of that
// segment. Keep float overflow behavior when the modifier supplies FLT_MAX.
function sweep(ray, tri, radius, limit) {
  const velocity = diff(moved(ray.origin, ray.direction, limit), ray.origin);
  const normal = roundVec(tri.getNormal(new Vector3()));
  if (dot(normal, velocity) > 0) normal.negate();
  const speed = dot(normal, velocity);
  const height = f(dot(normal, ray.origin) - dot(normal, tri.a));
  if (Math.abs(speed) >= 1e-6) {
    // Blender evaluates these floats with subnormals flushed to zero.
    const fraction = h => {
      const t = f(f(h - height) / speed);
      return Math.abs(t) < 2 ** -126 ? 0 : t;
    };
    const start = fraction(radius), end = fraction(-radius);
    if (start > 1 || end < 0) return;
    const t = Math.max(0, start);
    const contact = moved(moved(ray.origin, velocity, t), normal, -radius);
    if (tri.containsPoint(contact)) return f(t * limit);
  } else if (Math.abs(height) >= radius) return;

  // Outside the triangle's interior, test its vertices and edge cylinders.
  const speedSq = dot(velocity, velocity);
  let first = 1;
  function roots(a, b, c, accept) {
    const disc = f(f(b * b) - f(f(4 * a) * c));
    if (!(disc >= 0)) return;
    const root = f(Math.sqrt(disc));
    const times = [f(f(-b - root) / f(2 * a)), f(f(-b + root) / f(2 * a))];
    times.sort((x, y) => x - y);
    const t = times.find(time => time > 0 && time < first);
    if (t !== undefined && accept(t)) first = t;
  }
  const vertices = [tri.a, tri.b, tri.c];
  for (const v of vertices) {
    const d = diff(ray.origin, v);
    roots(speedSq, f(2 * dot(velocity, d)), f(dot(d, d) - f(radius * radius)), () => true);
  }
  vertices.forEach((v, i) => {
    const edge = diff(vertices[(i + 1) % 3], v), offset = diff(v, ray.origin);
    const lengthSq = dot(edge, edge), along = dot(edge, velocity), offsetAlong = dot(edge, offset);
    roots(f(f(along * along) - f(lengthSq * speedSq)),
      f(2 * f(f(lengthSq * dot(velocity, offset)) - f(along * offsetAlong))),
      f(f(lengthSq * f(f(radius * radius) - dot(offset, offset))) + f(offsetAlong * offsetAlong)),
      t => {
        const fraction = f(f(f(along * t) - offsetAlong) / lengthSq);
        return fraction >= 0 && fraction <= 1;
      });
  });
  if (first < 1) return f(first * limit);
}

function surface(point, region, limit, direction, radius = 0) {
  const best = { distance: limit };
  const ray = direction && new Ray(point, direction);
  visit(region.surface, point, ray, radius, best, ({face, tri}, remaining) => {
    if (radius) {
      const distance = sweep(ray, tri, radius, remaining);
      return distance === undefined ? null : { face, point: moved(point, direction, distance), distance };
    }
    const hit = ray ? ray.intersectTriangle(tri.a, tri.b, tri.c, false, new Vector3()) :
      closestOnTri(point, tri);
    return hit && { face, point: hit, distance: Math.sqrt(distanceSq(hit, point)) };
  });
  return best.hit;
}

function projection(point, region, limit, normal, radius) {
  const forward = surface(point, region, limit, normal, radius);
  return surface(point, region, forward?.distance ?? limit, normal.clone().negate(), radius) ?? forward;
}

function polygonMap(hit, geo, interpolate) {
  if (!hit) return null;
  const { face, point } = hit;
  if (!interpolate) return [[closestVertex(point, geo.positions, face.ids).vertex, 1]];
  const weights = polygonWeights(point, face.points);
  return face.ids.map((v, i) => [v, weights[i]]);
}

function mixScalar(dst, src, mode, factor) {
  switch (mode) {
    case 'ABOVE_THRESHOLD': return dst >= factor ? src : dst;
    case 'BELOW_THRESHOLD': return dst <= factor ? src : dst;
    case 'MIX': src = (src + dst) / 2; break;
    case 'ADD': src = dst + src; break;
    case 'SUB': src = dst - src; break;
    case 'MUL': src = dst * src; break;
    case 'REPLACE': break;
    default: throw new RangeError('Unsupported data transfer mix mode ' + mode);
  }
  return dst + factor * (src - dst);
}

// Topology maps use dense domain order. Mesh IDs can have gaps after edits.
function topology(source, destination) {
  if (source.size !== destination.size) return new Map();
  const keys = [...source.keys()];
  return new Map([...destination.keys()].map((id, i) => [id, keys[i]]));
}

function layerPairs(src, dst, activeSrc, activeDst, selectSrc = 'ALL', selectDst = 'NAME') {
  const names = [...dst];
  return [...src].flatMap((name, i) => {
    if (selectSrc !== 'ALL' && name !== (selectSrc === 'ACTIVE' ? activeSrc : selectSrc)) return [];
    const target = selectDst === 'INDEX' ? names[i] : selectDst === 'ACTIVE' ? activeDst :
      selectDst === 'NAME' ? name : selectDst;
    return names.includes(target) ? [[name, target]] : [];
  });
}

function colorPairs(ctx, domain) {
  const {source, base, s} = ctx;
  const names = mesh => [...mesh.colorAttributes].filter(([,layer]) => layer.domain === domain).map(([name]) => name);
  const prefix = domain === 'POINT' ? 'layers_vcol_vert' : 'layers_vcol_loop';
  return layerPairs(names(source), names(base), source.activeColorAttribute, base.activeColorAttribute,
    s[prefix + '_select_src'], s[prefix + '_select_dst']);
}

function sample(map, read) {
  const first = read(map[0][0]);
  if (typeof first === 'number') return map.reduce((sum, [id, w]) => sum + w * read(id), 0);
  const sum = Array(first.length).fill(0);
  for (const [id, weight] of map) {
    const value = read(id);
    for (let axis = 0; axis < sum.length; axis++) sum[axis] += weight * value[axis];
  }
  return sum;
}

function mixColor(dst, src, mode, factor) {
  // Blender float color blending uses premultiplied RGBA arithmetic.
  const intensity = (dst[0] + dst[1] + dst[2]) / 3;
  if (mode === 'ABOVE_THRESHOLD') return intensity >= factor ? src : dst;
  if (mode === 'BELOW_THRESHOLD') return intensity <= factor ? src : dst;
  if (!src[3] && ['MIX', 'ADD', 'SUB', 'MUL'].includes(mode)) return dst;
  return dst.map((old, i) => {
    let value = src[i];
    if (mode === 'MIX') value += old * (1 - src[3]);
    if (mode === 'ADD') value = i === 3 ? old : old + src[i] * dst[3];
    if (mode === 'SUB') value = i === 3 ? old : Math.max(0, old - src[i] * dst[3]);
    if (mode === 'MUL') value = i === 3 ? old : old * (1 - src[3] + dst[3] * src[i]);
    return f(old + factor * (value - old));
  });
}

const toLinear = c => c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4;
const toSrgb = c => c <= .0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - .055;
const packColor = rgba => rgba.map((v, i) => Math.round(255 * clamp(i === 3 ? v : toSrgb(v))));
const unpackColor = bytes => bytes.map((v, i) => i === 3 ? v / 255 : toLinear(v / 255));

function mixByteColor(dst, src, mode, factor) {
  const intensity = (dst[0] + dst[1] + dst[2]) / (3 * 255);
  if (mode === 'ABOVE_THRESHOLD') return intensity >= factor ? src : dst;
  if (mode === 'BELOW_THRESHOLD') return intensity <= factor ? src : dst;
  const alpha = src[3] / 255;
  let blend = src;
  if (mode !== 'REPLACE') {
    blend = dst.map((v, i) => {
      if (!alpha) return v;
      if (mode === 'MIX') {
        const outAlpha = src[3] + dst[3] * (1 - alpha);
        return Math.round(i === 3 ? outAlpha : (src[i]*src[3] + v*dst[3]*(1-alpha)) / outAlpha);
      }
      if (i === 3) return v;
      if (mode === 'ADD') return Math.min(255, Math.round(v + src[i]*alpha));
      if (mode === 'SUB') return Math.max(0, Math.round(v - src[i]*alpha));
      return Math.round(v * (1 - alpha + src[i] * alpha / 255));
    });
  }
  const t = Math.round(255 * factor);
  const a = (255 - t) * dst[3], b = t * blend[3];
  return dst.map((v,i) => Math.round(i === 3 ? (a+b)/255 : a+b ? (v*a + blend[i]*b)/(a+b) : v));
}

function transferColor(input, output, map, read, old, mode, factor) {
  if (input.dataType !== output.dataType) return old;
  if (input.dataType === 'BYTE_COLOR') {
    const color = sample(map, key => packColor(read(key))).map(Math.round);
    return unpackColor(mixByteColor(packColor(old), color, mode, factor));
  }
  return mixColor(old, sample(map, read), mode, factor);
}

function mixValue(dst, src, mode, factor) {
  if (typeof src === 'number') return f(mixScalar(dst, src, mode, factor));
  return dst.map((v, i) => f(mixScalar(v, src[i], mode, factor)));
}

// FlashCraft's additional point attributes use the same named, typed layers
// as point colors. Keep integer and boolean storage after interpolation.
function transferAttribute(input, output, id, map, mode, factor) {
  const old = output.data.get(id);
  if (old === undefined || map.some(([v, w]) => w && !input.data.has(v))) return;
  const contributors = map.filter(([, weight]) => weight !== 0);
  if (!contributors.length) return;
  const read = v => input.data.get(v);
  if (typeof old === 'boolean') {
    const value = sample(contributors, v => Number(read(v)));
    output.data.set(id, mixScalar(Number(old), value, mode, factor) >= .5);
    return;
  }
  if (typeof old === 'string') {
    const [nearest] = contributors.reduce((best, item) => item[1] > best[1] ? item : best);
    if (factor >= .5) output.data.set(id, read(nearest));
    return;
  }
  const value = sample(contributors, read);
  const initial = ArrayBuffer.isView(old) ? Array.from(old) : old;
  let mixed = mixValue(initial, value, mode, factor);
  if (input.dataType?.startsWith('INT')) {
    mixed = typeof mixed === 'number' ? Math.round(mixed) : mixed.map(Math.round);
  }
  output.data.set(id, ArrayBuffer.isView(old) ? new old.constructor(mixed) : mixed);
}

function transferVertices(ctx) {
  const { base, result, source, geo, transform, limit, s, influence } = ctx;
  const types = new Set(s.data_types_verts);
  const groups = types.has('VGROUP_WEIGHTS') ? layerPairs(source.vertexGroups, base.vertexGroups,
    source.vertexGroups[source.activeVertexGroupIndex], base.vertexGroups[base.activeVertexGroupIndex],
    s.layers_vgroup_select_src, s.layers_vgroup_select_dst) : [];
  const colors = types.has('COLOR_VERTEX') ? colorPairs(ctx, 'POINT') : [];
  const keys = types.has('SHAPEKEY') ? source.shapeKeys.flatMap(key => {
    const dest = result.shapeKeys.find(k => k.name === key.name);
    return dest ? [[key.coordinates, dest.coordinates]] : [];
  }) : [];
  const attributes = [...source.attributes ?? []].filter(([name, layer]) =>
    layer.domain === 'POINT' && result.attributes?.get(name)?.domain === 'POINT' &&
    result.attributes.get(name).dataType === layer.dataType &&
    (types.has('CUSTOM_ATTRIBUTE') || types.has(name)));
  const indices = s.vert_mapping === 'TOPOLOGY' && topology(source.verts, base.verts);
  const toDest = transform.clone().invert();
  for (const [id, p] of base.verts) {
    const point = transformed(p, transform);
    let map;
    switch (s.vert_mapping) {
      case 'TOPOLOGY':
        if (indices.has(id)) map = [[indices.get(id), 1]];
        break;
      case 'NEAREST': {
        const hit = nearest(point, geo.vertices, geo, limit);
        if (hit) map = [[hit.vertex, 1]];
        break;
      }
      case 'EDGE_NEAREST': case 'EDGEINTERP_NEAREST':
        map = edgeMap(point, geo, s.vert_mapping, limit);
        break;
      case 'POLY_NEAREST': case 'POLYINTERP_NEAREST':
        map = polygonMap(surface(point, geo, limit), geo, s.vert_mapping !== 'POLY_NEAREST');
        break;
      case 'POLYINTERP_VNORPROJ': {
        const normal = transformedNormal(vertexNormal(base, id), transform);
        map = polygonMap(projection(point, geo, limit, normal, s.ray_radius), geo, true);
        break;
      }
      default: throw new RangeError('Unsupported vertex mapping ' + s.vert_mapping);
    }
    if (!map) continue;
    for (const [src, dst] of groups) {
      const value = map.reduce((sum, [v, w]) => sum + w * source.vertexGroupWeight(v, src), 0);
      const weight = clamp(mixScalar(base.vertexGroupWeight(id, dst), value, s.mix_mode, influence(id)));
      const assigned = base.vertexWeights.get(id)?.has(dst);
      if (assigned || (s.mix_mode !== 'ABOVE_THRESHOLD' && map.some(([v]) => source.vertexWeights.get(v)?.has(src)))) {
        result.setVertexGroupWeight(id, dst, weight);
      }
    }
    const factor = influence(id);
    for (const [src, dst] of colors) {
      const input = source.colorAttributes.get(src), output = result.colorAttributes.get(dst);
      output.data.set(id, transferColor(input, output, map, v => input.data.get(v), output.data.get(id),
        s.mix_mode, factor));
    }
    function transferCoordinates(input, output) {
      const xyz = transformed(sample(map, v => input.get(v)), toDest).toArray();
      output.set(id, mixValue(output.get(id), xyz, s.mix_mode, factor));
    }
    if (types.has('POSITION')) transferCoordinates(source.verts, result.verts);
    for (const [input, output] of keys) transferCoordinates(input, output);
    for (const [name, layer] of attributes) {
      transferAttribute(layer, result.attributes.get(name), id, map, s.mix_mode, factor);
    }
    if (types.has('BEVEL_WEIGHT_VERT') && source.vertexBevelWeights) {
      result.vertexBevelWeights ??= new Map();
      result.vertexBevelWeights.set(id, sample(map, v => source.vertexBevelWeights.get(v) ?? 0));
    }
  }
}

const normalEpsilon = 8 * 2 ** -23;

function loopMap(point, normal, center, region, geo, mode, limit, radius) {
  if (mode === 'NEAREST_NORMAL' || mode === 'NEAREST_POLYNOR') {
    const hit = nearest(point, region.vertices, geo, limit);
    if (!hit) return null;
    const { vertex, distance } = hit;
    let best, cosine = -2, centerDistance = Infinity;
    for (const face of region.faces) {
      const index = face.ids.indexOf(vertex);
      if (index < 0) continue;
      const dot = normal.dot(mode === 'NEAREST_NORMAL' ? face.normals[index] : face.normal);
      const d = distanceSq(face.center, center);
      if (dot > cosine + normalEpsilon || (dot > cosine - normalEpsilon && d < centerDistance)) {
        best = face; cosine = dot; centerDistance = d;
      }
    }
    return best && { face: best, map: [[vertex, 1]], score: (cosine + 1) / 2 / (distance || 1e-18) };
  }
  let hit, quality = 1;
  if (mode === 'POLYINTERP_LNORPROJ') {
    for (const weight of radius ? [1, .2, .04] : [1]) {
      hit = projection(point, region, limit, normal, f(f(radius) / f(weight)));
      if (hit) { quality = weight; break; }
    }
    if (!hit) quality = 0;
  }
  hit ??= surface(point, region, limit);
  return hit && { face: hit.face, map: polygonMap(hit, geo, mode !== 'NEAREST_POLY'),
    score: quality / (hit.distance || 1e-18) };
}

// BKE builds UV transfer islands from seam edges in the source mesh.
function islands(mesh, faces) {
  const remaining = new Map(faces.map(f => [f.id, f]));
  const result = [];
  for (const face of faces) {
    if (!remaining.delete(face.id)) continue;
    const island = [face];
    for (const f of island) f.ids.forEach((v, i) => {
      const edge = mesh.edgeBetween(v, f.ids[(i + 1) % f.ids.length]);
      if (mesh.seams.has(edge)) return;
      for (const neighbor of mesh.edgeFaces.get(edge) ?? []) {
        if (remaining.has(neighbor)) { island.push(remaining.get(neighbor)); remaining.delete(neighbor); }
      }
    });
    result.push(island.sort((a,b) => a.id - b.id));
  }
  return result;
}

function mixNormal(dst, src, mode, factor) {
  const from = vec(dst);
  if (mode === 'ABOVE_THRESHOLD' || mode === 'BELOW_THRESHOLD') return src.toArray();
  if (mode === 'REPLACE') return sphericalMix(from, src, f(factor)).toArray();
  const target = src.clone();
  if (mode === 'ADD' || mode === 'MIX') roundVec(target.add(from));
  else if (mode === 'SUB') target.copy(diff(from, src));
  else if (mode === 'MUL') roundVec(target.multiply(from));
  else return dst;
  const length = f(Math.sqrt(dot(target, target)));
  if (!length) return dst;
  roundVec(target.multiplyScalar(f(1 / length)));
  return sphericalMix(from, target, f(factor)).toArray();
}

// Single-precision spherical interpolation, including the antipodal case
// where the cross product cannot define an axis of rotation.
function sphericalMix(from, to, t) {
  const cosine = dot(from, to);
  if (cosine < -1 + 2 ** -23) {
    const a = from.toArray();
    const axis = a.reduce((best, x, i) => Math.abs(x) >= Math.abs(a[best]) ? i : best, 0);
    const mid = roundVec(vec(a.map((_, i) => i === axis ? -a[(i+1)%3] - a[(i+2)%3] : a[axis])).normalize());
    return t < .5 ? sphericalMix(from, mid, 2*t) : sphericalMix(mid, to, 2*t-1);
  }
  let left = f(1 - t), right = t;
  if (Math.abs(cosine) < f(.9999)) {
    const angle = f(Math.acos(cosine)), sine = f(Math.sin(angle));
    left = f(f(Math.sin(f(left * angle))) / sine);
    right = f(f(Math.sin(f(right * angle))) / sine);
  }
  return roundVec(roundVec(from.clone().multiplyScalar(left)).add(roundVec(to.clone().multiplyScalar(right))));
}

function transferCorners(ctx, uv) {
  const { base, result, source, geo, transform, limit, s, influence } = ctx;
  const normals = cornerNormals(base);
  const topo = s.loop_mapping === 'TOPOLOGY';
  const regions = topo ? [] : uv ? islands(source, geo.faces).map(faces => region(faces, geo.positions)) : [geo];
  const corners = topo && geo.faces.flatMap(face => face.ids.map(v => ({face, map: [[v, 1]]})));
  if (topo && corners.length !== [...base.faces.values()].reduce((n, face) => n + face.length, 0)) return;
  let offset = 0;
  const layers = uv ? layerPairs(source.uvLayers.keys(), result.uvLayers.keys(), source.activeUVLayer,
    base.activeUVLayer, s.layers_uv_select_src, s.layers_uv_select_dst) : [];
  const colors = !uv && s.data_types_loops.includes('COLOR_CORNER') ? colorPairs(ctx, 'CORNER') : [];
  const custom = !uv && s.data_types_loops.includes('CUSTOM_NORMAL');
  const outputNormals = custom && cornerNormals(result);
  let wroteNormals = false;
  for (const [id, ids] of base.faces) {
    const center = centerOf(ids.map(v => vec(base.verts.get(v))));
    const points = ids.map(v => transformed(base.verts.get(v), transform));
    let best, bestScore = 0;
    for (const faces of regions) {
      const hits = points.map((p, i) => {
        const normal = s.loop_mapping === 'NEAREST_POLYNOR' ? faceNormal(base, id) : normals.get(id)[i];
        return loopMap(p, transformedNormal(normal, transform), center, faces, geo, s.loop_mapping, limit, s.ray_radius);
      });
      const score = hits.reduce((sum, hit) => sum + (hit?.score ?? 0), 0);
      if (score > bestScore) { best = hits; bestScore = score; }
    }
    if (topo) {
      best = corners.slice(offset, offset + ids.length);
      offset += ids.length;
    }
    if (!best) continue;
    best.forEach((hit, i) => {
      if (!hit) return;
      const {face, map} = hit;
      const factor = influence(ids[i]);
      const read = values => sample(map, v => values[face.ids.indexOf(v)]);
      for (const [src, dst] of layers) {
        const input = source.uvLayers.get(src).get(face.id);
        const output = result.uvLayers.get(dst).get(id);
        if (input && output) output[i] = mixValue(output[i], read(input), 'REPLACE', factor);
      }
      for (const [src, dst] of colors) {
        const input = source.colorAttributes.get(src), output = result.colorAttributes.get(dst);
        const corners = output.data.get(id);
        corners[i] = transferColor(input, output, map, v => input.data.get(face.id)[face.ids.indexOf(v)],
          corners[i], s.mix_mode, factor);
      }
      if (custom) {
        const interpolated = interpolateNormal(face, map);
        // Source-local normals go into destination space by the transpose
        // of the destination-to-source linear transform.
        const src = s.use_object_transform ? transformedNormal(interpolated.toArray(), ctx.normalToDest) : interpolated;
        const output = outputNormals.get(id);
        output[i] = mixNormal(output[i], src, s.mix_mode, factor);
        wroteNormals = true;
      }
    });
  }
  if (wroteNormals) setCustomNormals(result, outputNormals);
}

function single(id) {
  return id === undefined ? null : [[id, 1]];
}

function normalizedHits(hits) {
  const total = [...hits.values()].reduce((a, b) => a + b, 0);
  return total ? [...hits].map(([id, w]) => [id, w / total]) : null;
}

function edgeRemap(ctx, ids, mode) {
  const {base, source, geo, transform, limit, s} = ctx;
  const [a, b] = ids.map(v => transformed(base.verts.get(v), transform));
  const center = centerOf([a, b]);
  if (mode === 'VERT_NEAREST') {
    let best, score = Infinity;
    // The vertex search uses source space. The incident-edge comparison
    // in BKE uses the original coordinate of the opposite endpoint.
    for (const [p, opposite] of [[a, ids[1]], [b, ids[0]]]) {
      const hit = nearest(p, geo.vertices, geo, limit);
      const other = vec(base.verts.get(opposite));
      if (!hit) continue;
      for (const edge of source.vertexEdges.get(hit.vertex)) {
        const ends = source.edges.get(edge);
        const next = ends[0] === hit.vertex ? ends[1] : ends[0];
        const d = hit.distance + geo.positions.get(next).distanceTo(other);
        if (d < score) { score = d; best = edge; }
      }
    }
    return single(best);
  }
  if (mode === 'NEAREST') {
    const best = {distance: limit};
    visit(geo.edges, center, null, 0, best, ({ids: [v,w], order, id}) => ({
      id, order, distance: onSegment(center, geo.positions.get(v), geo.positions.get(w)).point.distanceTo(center),
    }));
    return single(best.hit?.id);
  }
  if (mode === 'POLY_NEAREST') {
    const hit = surface(center, geo, limit);
    if (!hit) return null;
    let best, distance = Infinity;
    hit.face.ids.forEach((v,i) => {
      const w = hit.face.ids[(i + 1) % hit.face.ids.length];
      const mid = centerOf([geo.positions.get(v), geo.positions.get(w)]);
      const d = mid.distanceToSquared(center);
      if (d < distance) { distance = d; best = source.edgeBetween(v, w); }
    });
    return single(best);
  }
  if (mode !== 'EDGEINTERP_VNORPROJ') throw new RangeError('Unsupported edge mapping ' + mode);
  const normals = ids.map(v => transformedNormal(vertexNormal(base, v), transform));
  const hits = new Map();
  const count = rayCount(a.distanceTo(b), s.ray_radius);
  for (let i = 0; i < count; i++) {
    const t = i / count;
    const origin = a.clone().lerp(b, t);
    const direction = normals[0].clone().lerp(normals[1], t).normalize();
    for (const weight of s.ray_radius ? [1, .2, .04] : [1]) {
      const radius = s.ray_radius / weight;
      const best = {distance: limit};
      for (const sign of [1, -1]) {
        const ray = new Ray(origin, direction.clone().multiplyScalar(sign));
        visit(geo.edges, origin, ray, radius, best, ({id, ids:[v,w], order}) => {
          const a = geo.positions.get(v), b = geo.positions.get(w);
          const edge = diff(b, a);
          const perpendicular = edge.clone().addScaledVector(ray.direction, -edge.dot(ray.direction));
          const t = diff(origin, a).dot(perpendicular) / (perpendicular.lengthSq() || 1);
          const distance = diff(moved(a, edge, t), origin).dot(ray.direction);
          const point = moved(origin, ray.direction, distance);
          if (distance < 0 || point.distanceToSquared(moved(a, edge, clamp(t))) > radius * radius) return null;
          return {id, order, distance};
        });
      }
      if (best.hit) {
        const id = best.hit.id;
        hits.set(id, (hits.get(id) ?? 0) + weight);
        break;
      }
    }
  }
  return [...hits.values()].reduce((a,b) => a+b,0) > count / 2 ? normalizedHits(hits) : null;
}

// Bound the ray grid for small (including zero) ray radii.
function rayCount(length, radius) {
  return radius > 0 ? Math.min(20, Math.max(4, Math.round(length / radius))) : 20;
}

function transferEdges(ctx) {
  const {base, source, result, s} = ctx;
  const indices = s.edge_mapping === 'TOPOLOGY' && topology(source.edges, base.edges);
  for (const [id, ends] of base.edges) {
    const map = indices ? single(indices.get(id)) : edgeRemap(ctx, ends, s.edge_mapping);
    if (!map) continue;
    for (const type of s.data_types_edges) {
      const flag = {SEAM:'seams', SHARP_EDGE:'sharpEdges'}[type];
      if (flag) {
        if (map.some(([edge]) => source[flag].has(edge))) result[flag].add(id);
        else result[flag].delete(id);
      }
      const attr = {CREASE:'edgeCreases', BEVEL_WEIGHT_EDGE:'edgeBevelWeights'}[type];
      if (attr && source[attr]) {
        result[attr] ??= new Map();
        result[attr].set(id, f(sample(map, edge => source[attr].get(edge) ?? 0)));
      }
    }
  }
}

function faceRemap(ctx, id, points) {
  const {base, geo, limit, transform, s} = ctx;
  const center = centerOf(points);
  const mode = s.poly_mapping;
  if (mode === 'NEAREST') return single(surface(center, geo, limit)?.face.id);
  const normal = transformedNormal(faceNormal(base, id), transform);
  if (mode === 'NORMAL') return single(projection(center, geo, limit, normal, s.ray_radius)?.face.id);
  if (mode !== 'POLYINTERP_PNORPROJ') throw new RangeError('Unsupported face mapping ' + mode);
  const cycle = points.map((_, i) => i);
  const tris = clipNgon(cycle, points.map(p => p.toArray()));
  const hits = new Map();
  for (const [i,j,k] of tris) {
    const triangle = new Triangle(points[i], points[j], points[k]);
    const area = triangle.getArea();
    if (!area) continue;
    const n = rayCount(Math.sqrt(area), s.ray_radius);
    // Equal-area subtriangles. Both orientations must contribute for an
    // unbiased projected-area fraction along a shared source boundary.
    for (let row = 0; row < n; row++) {
      for (let col = 0; col < n - row; col++) {
        for (const offset of col + row + 1 < n ? [1/3, 2/3] : [1/3]) {
          const point = triangle.a.clone().addScaledVector(diff(triangle.b, triangle.a), (row + offset) / n)
            .addScaledVector(diff(triangle.c, triangle.a), (col + offset) / n);
          const hit = projection(point, geo, limit, normal, s.ray_radius);
          if (hit) hits.set(hit.face.id, (hits.get(hit.face.id) ?? 0) + area / (n*n));
        }
      }
    }
  }
  return normalizedHits(hits);
}

function transferFaces(ctx) {
  const {base, source, result, transform, s} = ctx;
  const indices = s.poly_mapping === 'TOPOLOGY' && topology(source.faces, base.faces);
  for (const [id, cycle] of base.faces) {
    const map = indices ? single(indices.get(id)) :
      faceRemap(ctx, id, cycle.map(v => transformed(base.verts.get(v), transform)));
    if (!map) continue;
    if (s.data_types_polys.includes('SMOOTH')) {
      result.setFaceSmooth(id, map.every(([face]) => source.smoothFaces.has(face)));
    }
    if (s.data_types_polys.includes('MATERIAL')) {
      // Material slots are categories. Vote between source slots and the
      // existing slot with the remaining destination influence.
      const factor = cycle.reduce((sum, v) => sum + ctx.influence(v), 0) / cycle.length;
      const slots = new Map([[base.materialIndices.get(id) ?? 0, 1 - factor]]);
      for (const [face, weight] of map) {
        const slot = source.materialIndices.get(face) ?? 0;
        slots.set(slot, (slots.get(slot) ?? 0) + factor * weight);
      }
      result.materialIndices.set(id, [...slots].sort((a,b) => b[1] - a[1])[0][0]);
      result.materialIndicesExplicit = true;
    }
  }
}

function evaluate(base, s) {
  const name = s.object ?? s.target;
  if (!name) return base;
  const target = typeof name === 'string' ? s.targets?.find(item => item.name === name) : name;
  if (!target?.mesh) throw new RangeError('Missing Data Transfer source mesh');
  const source = target.mesh;
  const verts = s.use_vert_data && s.data_types_verts.length;
  const loops = s.use_loop_data && s.data_types_loops.length;
  const edges = s.use_edge_data && s.data_types_edges.length;
  const faces = s.use_poly_data && s.data_types_polys.length;
  if (!verts && !loops && !edges && !faces) return base;
  const transform = s.use_object_transform ?
    relativeMatrix(target.transform ?? source.transform, base.transform) : new Matrix4();
  const group = base.vertexGroups.includes(s.vertex_group) ? s.vertex_group : '';
  const ctx = { base, s, source, transform, geo: geometry(source), result: base.copy(),
    limit: s.use_max_distance ? s.max_distance : (2 - 2 ** -23) * 2 ** 127,
    influence: id => s.mix_factor * vertexGroupInfluence(base, id, group, s.invert_vertex_group) };
  ctx.normalToDest = transform.clone().transpose();
  if (verts) transferVertices(ctx);
  if (edges) transferEdges(ctx);
  if (faces) transferFaces(ctx);
  if (loops && s.data_types_loops.includes('UV')) transferCorners(ctx, true);
  if (loops && s.data_types_loops.some(t => t !== 'UV')) transferCorners(ctx, false);
  return ctx.result;
}

export const dataTransfer = { defaults, evaluate };
