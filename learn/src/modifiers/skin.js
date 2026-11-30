import { Ray, Vector3 } from 'three';
import { ConvexHull } from 'three/addons/math/ConvexHull.js';
import { Mesh } from '../mesh.js';

export const defaults = Object.freeze({
  branch_smoothing: 0, use_x_symmetry: true, use_y_symmetry: false,
  use_z_symmetry: false, use_smooth_shade: false,
});

const f32 = Math.fround;
const meanRadius = ([x, y]) => f32(f32(x + y) * 0.5);
const vertical = new Vector3(0, 0, 1);

function subdivide(mesh) {
  const nodes = [];
  const segments = [];
  const indices = new Map();
  function node(point, radius, root = false) {
    nodes.push({ point, radius, root, incident: [], rings: [] });
    return nodes.length - 1;
  }
  function segment(a, b) {
    const edge = { a, b };
    nodes[a].incident.push(edge);
    nodes[b].incident.push(edge);
    segments.push(edge);
  }

  // One MVertSkin record per stable input vertex ID, on the Mesh itself.
  for (const [id, co] of mesh.verts) {
    const skin = mesh.skinVertices?.get(id);
    indices.set(id, node(Array.from(co, f32), skin?.radius ?? [.25, .25],
      skin?.use_root ?? (id === mesh.verts.keys().next().value)));
  }
  for (const [aId, bId] of mesh.edges.values()) {
    const a = indices.get(aId), b = indices.get(bId);
    const start = nodes[a], end = nodes[b];
    const r1 = meanRadius(start.radius), r2 = meanRadius(end.radius);
    const delta = end.point.map((x, j) => f32(x - start.point[j]));
    const squares = delta.map(x => f32(x * x));
    const distance = f32(Math.sqrt(f32(f32(squares[0] + squares[1]) + squares[2])));
    const diameter = f32(r1 + r2);
    const minimum = mesh.vertexEdges.get(aId).size > 2 && mesh.vertexEdges.get(bId).size > 2 ? 2 : 0;
    const cuts = Math.max(minimum, diameter ? Math.min(128, Math.trunc(f32(distance / diameter))) : 0);
    const exponent = r1 ? f32((1 + f32(r2 / r1)) * .5) : 1;
    let previous = a;
    for (let i = 1; i <= cuts; i++) {
      const t = f32(f32(i / (cuts + 1)) ** exponent);
      const mix = (x, y) => f32(f32(f32(1 - t) * x) + f32(t * y));
      const next = node(start.point.map((x, j) => mix(x, end.point[j])),
        start.radius.map((x, j) => mix(x, end.radius[j])));
      segment(previous, next);
      previous = next;
    }
    segment(previous, b);
  }
  for (const n of nodes) n.point = new Vector3(...n.point);
  return { nodes, segments };
}

function initialAxes(direction) {
  // calc_edge_mat uses fixed XY axes for either pole.
  if (Math.abs(direction.z) >= 1 - 2 ** -23) {
    return { direction, x: new Vector3(1, 0, 0), y: new Vector3(0, 1, 0) };
  }
  const x = new Vector3().crossVectors(vertical, direction).normalize();
  return { direction, x, y: new Vector3().crossVectors(direction, x).normalize() };
}

function transport(frame, direction, fraction = 1) {
  const axis = new Vector3().crossVectors(frame.direction, direction);
  const opposite = frame.direction.dot(direction) < 0;
  const chord = direction.clone().multiplyScalar(opposite ? -1 : 1).distanceTo(frame.direction);
  const acute = 2 * Math.asin(Math.min(1, chord / 2));
  const angle = f32((opposite ? Math.PI - acute : acute) * fraction);
  // Blender's Rodrigues rotation also defines the collinear reversal (zero axis).
  if (!axis.lengthSq()) {
    const scale = Math.cos(angle);
    return { direction, x: frame.x.clone().multiplyScalar(scale), y: frame.y.clone().multiplyScalar(scale) };
  }
  axis.normalize();
  return { direction, x: frame.x.clone().applyAxisAngle(axis, angle),
    y: frame.y.clone().applyAxisAngle(axis, angle) };
}

function orient(nodes) {
  const stack = [];
  for (const [i, n] of nodes.entries()) {
    if (n.root) for (const edge of n.incident) stack.push({ i, edge });
  }
  while (stack.length) {
    const { i, edge, previous } = stack.pop();
    if (edge.frame) continue;
    const j = edge.a === i ? edge.b : edge.a;
    const direction = nodes[j].point.clone().sub(nodes[i].point).normalize();
    edge.from = i;
    edge.frame = previous && !nodes[i].root && nodes[i].incident.length < 3 ? transport(previous, direction) : initialAxes(direction);
    for (const next of nodes[j].incident) {
      if (!next.frame) stack.push({ i: j, edge: next, previous: edge.frame });
    }
  }
}

const corners = [[1, -1], [-1, -1], [-1, 1], [1, 1]];
function ring(node, axes, offset = 0) {
  return corners.map(([sx, sy]) => {
    const co = node.point.toArray().map((value, k) => {
      const x = f32(axes.x.getComponent(k) * node.radius[0]);
      const y = f32(axes.y.getComponent(k) * node.radius[1]);
      return f32(f32(f32(value + sx * x) + sy * y) + f32(axes.direction.getComponent(k) * offset));
    });
    return { point: new Vector3(...co) };
  });
}

function normal([a, b, c, d]) {
  return c.clone().sub(a).cross(d.clone().sub(b)).normalize();
}

function addFace(mesh, cycle, smooth) {
  // BMesh creates the closing edge first.
  mesh.addEdge(cycle.at(-1), cycle[0]);
  mesh.setFaceSmooth(mesh.addFace(cycle), smooth);
}

function closestOrder(mesh, a, b) {
  const point = id => new Vector3(...mesh.verts.get(id));
  let best = b, cost = Infinity;
  for (const order of [b, b.slice().reverse()]) {
    for (let shift = 0; shift < 4; shift++) {
      const perm = order.slice(shift).concat(order.slice(0, shift));
      const sum = a.reduce((v, id, i) => f32(v + f32(point(id).distanceToSquared(point(perm[i])))), 0);
      if (sum < cost) { cost = sum; best = perm; }
    }
  }
  return best;
}

function bridge(mesh, a, b, smooth, align = false) {
  const point = id => new Vector3(...mesh.verts.get(id));
  const order = align ? closestOrder(mesh, a, b) : b;
  const faces = a.map((id, i) => {
    const j = (i + 1) % 4;
    return [order[i], order[j], a[j], id];
  });
  const quads = faces.map(face => face.map(point));
  const center = points => points.reduce((v, p) => v.add(p), new Vector3()).multiplyScalar(.25);
  const centers = quads.map(center);
  const middle = center(centers);
  const inward = quads.reduce((sum, quad, i) =>
    sum + normal(quad).dot(middle.clone().sub(centers[i])), 0) > 0;
  for (const face of faces) addFace(mesh, inward ? face.reverse() : face, smooth);
}

function buildFrames(nodes) {
  for (const [i, n] of nodes.entries()) {
    const [a, b] = n.incident;
    if (n.incident.length > 2) continue;
    if (!a) {
      const axes = initialAxes(vertical);
      n.rings = [1, -1].map(sign => ring(n, axes, sign * meanRadius(n.radius)));
    } else if (!a.frame || (b && !b.frame)) {
      throw new RangeError('Skin chains require a root');
    } else if (!b) {
      n.rings.push(ring(n, a.frame));
    } else if ((a.from === i) === (b.from === i)) {
      n.rings = n.incident.map(e => ring(n, e.frame, (e.from === i ? 1 : -1) * meanRadius(n.radius)));
    } else {
      const [incoming, outgoing] = a.from === i ? [b, a] : [a, b];
      n.rings.push(ring(n, transport(incoming.frame, outgoing.frame.direction, .5)));
    }
  }
}

function edgeRing(n, edge) {
  return n.rings[n.rings.length === 1 ? 0 : n.incident.indexOf(edge)];
}

function branchFrames(nodes) {
  const branches = [];
  const width = r => (r[0].point.distanceTo(r[1].point) + r[1].point.distanceTo(r[2].point)) / 2;
  for (const [i, n] of nodes.entries()) {
    if (n.incident.length < 3) continue;
    const frames = n.incident.map(e => edgeRing(nodes[e.a === i ? e.b : e.a], e)).filter(Boolean);
    branches.push(frames);
    for (const [j, frame] of frames.entries()) {
      const size = width(frame);
      for (const corner of frame) {
        if (corner.source) continue;
        for (const other of frames.slice(j + 1)) {
          const limit = .5 * Math.min(size, width(other));
          const near = other.find(v => !v.source && !v.shared && v.point.distanceTo(corner.point) < limit);
          if (near) {
            corner.point.add(near.point).multiplyScalar(.5);
            near.point.copy(corner.point);
            near.source = corner;
            corner.shared = true;
          }
        }
      }
    }
  }
  return branches;
}

// Bullet maps the bounding box into an integer lattice before testing planes.
// The medium and longest axes form the projection used to merge partial hulls.
function hullPoints(mesh, ids) {
  const coords = ids.map(id => new Vector3(...mesh.verts.get(id)));
  const lo = coords.reduce((v, p) => v.min(p), coords[0].clone());
  const hi = coords.reduce((v, p) => v.max(p), coords[0].clone());
  const size = hi.clone().sub(lo).toArray();
  const center = hi.add(lo).multiplyScalar(.5).toArray();
  const longest = size.indexOf(Math.max(...size));
  let shortest = size.lastIndexOf(Math.min(...size));
  if (shortest === longest) shortest = (longest + 1) % 3;
  const middle = 3 - longest - shortest;
  const sign = (middle + 1) % 3 === longest ? 1 : -1;
  return coords.map((p, i) => {
    const q = new Vector3(...[middle, longest, shortest].map(k => {
      const scale = size[k] * (1 / 10216) * sign;
      return scale ? Math.trunc((p.getComponent(k) - center[k]) * (1 / scale)) : 0;
    }));
    q.id = ids[i];
    return q;
  }).sort((a, b) => a.y - b.y || a.x - b.x || a.z - b.z);
}

const turn = (a, b, c) => b.clone().sub(a).cross(c.clone().sub(a));

// Monotone chain on a supporting plane. Collinear intermediate points do
// not contribute boundary edges to the merged facet.
function planarBoundary(points, normal) {
  const axis = ['x', 'y', 'z'].sort((a, b) => Math.abs(normal[b]) - Math.abs(normal[a]))[0];
  const [u, v] = { x: ['y', 'z'], y: ['z', 'x'], z: ['x', 'y'] }[axis];
  const sorted = points.slice().sort((a, b) => a[u] - b[u] || a[v] - b[v]);
  function half(sequence) {
    const result = [];
    for (const p of sequence) {
      while (result.length > 1 && turn(result.at(-2), result.at(-1), p)[axis] <= 0) result.pop();
      result.push(p);
    }
    result.pop();
    return result;
  }
  const cycle = half(sorted).concat(half(sorted.reverse()));
  return normal[axis] > 0 ? cycle : cycle.reverse();
}

function facets(points) {
  const a = points[0], b = points.at(-1);
  const c = points.find(p => turn(a, b, p).lengthSq());
  if (!c) return [];
  const normal = turn(a, b, c);
  if (points.every(p => normal.dot(p.clone().sub(a)) === 0)) {
    const face = planarBoundary(points, normal);
    return [face, face.slice().reverse()];
  }
  const hull = new ConvexHull().setFromPoints(points);
  const visited = new Set(), result = [];
  for (const face of hull.faces) {
    if (visited.has(face)) continue;
    const edge = face.edge, origin = edge.head().point;
    const normal = turn(origin, edge.next.head().point, edge.prev.head().point);
    const queue = [face], vertices = new Set();
    visited.add(face);
    for (const f of queue) {
      let e = f.edge;
      do {
        vertices.add(e.head().point);
        const other = e.twin.face;
        if (!visited.has(other) && normal.dot(e.twin.next.head().point.clone().sub(origin)) === 0) {
          visited.add(other);
          queue.push(other);
        }
        e = e.next;
      } while (e !== f.edge);
    }
    result.push(queue.length === 1 ? [...vertices] : planarBoundary([...vertices], normal));
  }
  return result;
}

function rotateTo(cycle, i) {
  return cycle.slice(i).concat(cycle.slice(0, i));
}

// Recover the circular edge lists of the divide-and-conquer hull. On each
// merge the wrap starts at the right tangent of the projected partial hulls.
function orderedHull(points) {
  if (points.length < 2) return new Map(points.map(p => [p, []]));
  if (points.length === 2) return new Map([[points[0], [points[1]]], [points[1], [points[0]]]]);
  const faces = facets(points);
  if (!faces.length) return orderedHull([points[0], points.at(-1)]);
  const middle = Math.floor(points.length / 2);
  const left = points.slice(0, middle), right = points.slice(middle);
  const fans = new Map([...orderedHull(left), ...orderedHull(right)]);
  const next = new Map(), leftSet = new Set(left);
  for (const f of faces) for (const [i, p] of f.entries()) {
    if (!next.has(p)) next.set(p, new Map());
    next.get(p).set(f[(i + 1) % f.length], f[(i + f.length - 1) % f.length]);
  }
  const seam = [];
  for (const [p, star] of next) if (leftSet.has(p)) {
    for (const q of star.keys()) if (!leftSet.has(q)) seam.push([p, q]);
  }
  const start = seam.find(([p, q]) => points.every(v => turn(p, q, v).z >= 0)) ?? seam[0];
  const wrap = [];
  if (start) {
    let [p, q] = start;
    do {
      wrap.push([p, q]);
      const f = faces.find(f => f.includes(q) && f[(f.indexOf(q) + 1) % f.length] === p);
      const i = f.findIndex((v, j) => leftSet.has(v) && !leftSet.has(f[(j + 1) % f.length]));
      p = f[i];
      q = f[(i + 1) % f.length];
    } while ((p !== start[0] || q !== start[1]) && wrap.length < seam.length);
  }
  // Removing an internal edge advances both endpoint pointers to the next
  // radial edge. The two sides of the seam are traversed in opposite senses.
  const remove = (p, q) => {
    for (const [v, w] of [[p, q], [q, p]]) {
      const star = fans.get(v);
      const i = star.indexOf(w);
      if (i >= 0) fans.set(v, rotateTo(star, i + 1).filter(other => other !== w));
    }
  };
  const entry = [null, null], initial = [null, null], pending = [[], []];
  function advance(side, p, exit) {
    const step = side ? 1 : -1;
    const inserted = pending[side];
    if (entry[side]) {
      let star = fans.get(p);
      let i = star.indexOf(entry[side]);
      let w = star[(i + step + star.length) % star.length];
      while (w !== exit && w !== entry[side] && !next.get(p).has(w)) {
        remove(p, w);
        star = fans.get(p);
        i = star.indexOf(entry[side]);
        w = star[(i + step + star.length) % star.length];
      }
    }
    const star = fans.get(p);
    if (!star.length) {
      // A singleton closes only after the entire opposite rim is traversed.
      const first = inserted.at(-1);
      const cycle = side ? inserted : inserted.reverse();
      star.push(...rotateTo(cycle, cycle.indexOf(first)));
    } else {
      const at = star.indexOf(exit) + (side ? 0 : 1);
      const anchor = star[0];
      star.splice(at, 0, ...(side ? inserted : inserted.reverse()));
      fans.set(p, rotateTo(star, star.indexOf(anchor)));
    }
    if (!entry[side]) initial[side] = start[1 - side];
    pending[side] = [];
    entry[side] = p;
  }
  for (let i = 0; i < wrap.length; i++) {
    const pair = wrap[i], following = wrap[(i + 1) % wrap.length];
    for (const side of [1, 0]) {
      pending[side].push(pair[1 - side]);
      if (pair[side] !== following[side]) advance(side, pair[side], following[side]);
    }
  }
  if (start) for (const side of [0, 1]) advance(side, start[side], initial[side]);
  const result = new Map();
  for (const [v, star] of next) {
    const start = fans.get(v)?.find(w => star.has(w)) ?? star.keys().next().value;
    const cycle = [start];
    for (let q = star.get(start); q !== start; q = star.get(q)) cycle.push(q);
    result.set(v, cycle);
  }
  return result;
}

function hullTriangles(mesh, frames) {
  const points = hullPoints(mesh, [...new Set(frames.flat())]);
  const fans = orderedHull(points);
  const start = points.filter(v => fans.has(v)).sort((a, b) => a.x - b.x || a.y - b.y || a.z - b.z)[0];
  const queue = new Set([start]), seen = new Map(), triangles = [];
  for (const p of queue) for (const q of fans.get(p)) {
    queue.add(q);
    if (seen.get(p)?.has(q)) continue;
    const face = [];
    let a = p, b = q;
    do {
      if (!seen.has(a)) seen.set(a, new Set());
      seen.get(a).add(b);
      face.push(b.id);
      const star = fans.get(b);
      const c = star[(star.indexOf(a) + star.length - 1) % star.length];
      a = b;
      b = c;
    } while (a !== p || b !== q);
    for (let i = 2; i < face.length; i++) triangles.push([face[0], face[i - 1], face[i]]);
  }
  return triangles;
}

// BMesh iterates storage slots and reuses recently freed slots first. Keep
// that ordering local to Skin while using Mesh's ordinary adjacency maps.
class SkinHullMesh extends Mesh {
  free = { edges: [], faces: [] };

  // Mesh.addFace creates its edges through _addEdge, so slot reuse must hook there.
  _addEdge(a, b) {
    const id = this.edgeBetween(a, b);
    if (id !== undefined) return id;
    const end = this.nextId.edges;
    this.nextId.edges = this.free.edges.pop() ?? end;
    const edge = super._addEdge(a, b);
    this.nextId.edges = Math.max(this.nextId.edges, end);
    return edge;
  }

  addFace(cycle) {
    const end = this.nextId.faces;
    this.nextId.faces = this.free.faces.pop() ?? end;
    const face = super.addFace(cycle);
    this.nextId.faces = Math.max(this.nextId.faces, end);
    return face;
  }

  removeFace(id) {
    super.removeFace(id);
    this.free.faces.push(id);
  }

  removeEdge(id) {
    super.removeEdge(id);
    this.free.edges.push(id);
  }

  compact() {
    const mesh = new Mesh();
    mesh.object = this.object;
    mesh.transform = this.transform;
    const ids = new Map();
    for (const [id, co] of this.verts) ids.set(id, mesh.addVert(co));
    for (const [, edge] of ordered(this.edges)) mesh.addEdge(...edge.map(v => ids.get(v)));
    for (const [id, face] of ordered(this.faces)) {
      mesh.setFaceSmooth(mesh.addFace(face.map(v => ids.get(v))), this.smoothFaces.has(id));
    }
    return mesh;
  }
}

const ordered = map => [...map].sort(([a], [b]) => a - b);
const point = (mesh, id) => new Vector3(...mesh.verts.get(id));

function deleteFaces(mesh, faces) {
  for (const id of [...faces].sort((a, b) => a - b)) mesh.removeFace(id);
  for (const [id] of ordered(mesh.edges)) if (!mesh.edgeFaces.get(id).size) mesh.removeEdge(id);
}

function buildHull(mesh, frames, settings) {
  const remove = new Set(), detached = [];
  for (const tri of hullTriangles(mesh, frames)) {
    // The convex-hull operator explicitly creates its triangle edges in loop order.
    tri.forEach((v, i) => mesh.addEdge(v, tri[(i + 1) % 3]));
    mesh.setFaceSmooth(mesh.addFace(tri), settings.use_smooth_shade);
  }
  for (const frame of frames) {
    if (frame.some((v, i) => mesh.edgeBetween(v, frame[(i + 1) % 4]) === undefined)) {
      detached.push(frame);
      continue;
    }
    const diag = mesh.edgeBetween(frame[0], frame[2]) ?? mesh.edgeBetween(frame[1], frame[3]);
    if (diag !== undefined) for (const face of mesh.edgeFaces.get(diag)) remove.add(face);
  }
  deleteFaces(mesh, remove);
  return detached;
}

function quadWeight(mesh, face, settings, score) {
  const co = face.map(v => point(mesh, v));
  const n = normal(co);
  if (co.some((v, i) => turn(v, co[(i+1)%4], co[(i+2)%4]).dot(n) < 0)) return null;
  const axes = ['x', 'y', 'z'].filter(k => settings['use_' + k + '_symmetry']);
  if (!axes.some(k => co.some(v => v[k] > 0) && co.some(v => v[k] < 0))) return score;
  for (const k of axes) {
    // Blender's symmetry predicate compares mirrored pairs within 0.0001 units.
    const pair = (a, b) => {
      const mirror = co[a].clone();
      mirror[k] *= -1;
      return mirror.distanceToSquared(co[b]) < f32(f32(1e-4) ** 2);
    };
    if ((pair(0, 1) && pair(2, 3)) || (pair(0, 3) && pair(1, 2))) return score * 10;
  }
  return null;
}

function mergeTriangles(mesh, settings) {
  const candidates = [], remove = new Set();
  for (const [edge, endpoints] of ordered(mesh.edges)) {
    const adjacent = [...mesh.edgeFaces.get(edge)];
    if (adjacent.length !== 2) continue;
    const [a, b] = adjacent.map(id => mesh.faces.get(id));
    if (a.length !== 3 || b.length !== 3) continue;
    const other = a.find(v => !b.includes(v));
    if (other === undefined) continue;
    const quad = b.slice();
    const i = b.findIndex((v, i) => endpoints.includes(v) && endpoints.includes(b[(i + 1) % 3]));
    quad.splice(i + 1, 0, other);
    const [na, nb] = [a, b].map(f => turn(...f.map(v => point(mesh, v))));
    const score = (na.length() + nb.length()) * .5 * na.normalize().dot(nb.normalize());
    const weight = quadWeight(mesh, quad, settings, score);
    if (weight !== null) candidates.push({ adjacent, quad, weight });
  }
  candidates.sort((a, b) => b.weight - a.weight);
  for (const { adjacent, quad } of candidates) {
    if (adjacent.some(id => remove.has(id))) continue;
    for (const id of adjacent) remove.add(id);
    addFace(mesh, quad, settings.use_smooth_shade);
  }
  deleteFaces(mesh, remove);
}

function attachmentFace(mesh, frame) {
  const corners = frame.map(v => point(mesh, v));
  const center = vs => vs.reduce((sum, v) => sum.add(v), new Vector3()).divideScalar(vs.length);
  const origin = center(corners);
  const ray = new Ray(origin, normal(corners).negate());
  let nearest, hitFace, distance = Infinity, hitDistance = Infinity;
  for (const [id, face] of ordered(mesh.faces)) {
    const vs = face.map(v => point(mesh, v));
    const d = center(vs).distanceTo(origin);
    if (d < distance) { nearest = id; distance = d; }
    for (let i = 2; i < vs.length; i++) {
      const hit = ray.intersectTriangle(vs[0], vs[i - 1], vs[i], false, new Vector3());
      if (hit && hit.distanceTo(origin) < hitDistance) {
        hitFace = id;
        hitDistance = hit.distanceTo(origin);
      }
    }
  }
  return hitFace !== undefined && distance >= hitDistance / 2 ? hitFace : nearest;
}

function reconnectFrame(mesh, frame, settings) {
  const face = attachmentFace(mesh, frame);
  if (face === undefined) return;
  frame.forEach((id, i) => {
    if (mesh.vertexEdges.get(id).size) frame[i] = mesh.addVert(mesh.verts.get(id));
  });

  // Extrude the selected hull facet, then weld its copied rim to the frame.
  // A triangular rim acquires its fourth corner on its longest edge.
  const base = mesh.faces.get(face);
  const top = base.map(v => mesh.addVert(mesh.verts.get(v)));
  const rim = top.slice();
  let split = -1;
  if (base.length === 3) {
    const lengths = base.map((v, i) => point(mesh, v).distanceToSquared(point(mesh, base[(i + 1) % 3])));
    split = lengths.indexOf(Math.max(...lengths));
    const mid = point(mesh, top[split]).lerp(point(mesh, top[(split + 1) % 3]), .5);
    rim.splice(split + 1, 0, mesh.addVert(mid.toArray()));
  }
  const target = closestOrder(mesh, rim, frame);
  const weld = new Map(rim.map((v, i) => [v, target[i]]));
  rim.forEach((v, i) => mesh.addEdge(rim[(i + 1) % rim.length], v));
  const cap = mesh.addFace(rim);
  const sides = [];
  for (const [i, a] of base.entries()) {
    const j = (i + 1) % base.length;
    const cycle = [base[j], top[j], top[i], a];
    if (i === split) cycle.splice(2, 0, rim[split + 1]);
    sides.push(mesh.addFace(cycle));
  }
  mesh.removeFace(face);
  mesh.removeFace(cap);
  const mapped = id => weld.get(id) ?? id;
  const obsolete = [];
  for (const [id, [a, b]] of ordered(mesh.edges)) {
    if (weld.has(a) || weld.has(b)) {
      mesh.addEdge(mapped(a), mapped(b));
      obsolete.push(id);
    }
  }
  for (const id of sides) {
    const cycle = mesh.faces.get(id).map(mapped);
    mesh.removeFace(id);
    mesh.setFaceSmooth(mesh.addFace(cycle), settings.use_smooth_shade);
  }
  for (const id of obsolete) mesh.removeEdge(id);
  for (const v of rim) mesh.removeVert(v);
}

function smoothHull(mesh, amount, frameVertices) {
  const original = new Map([...mesh.verts].map(([id]) => [id, point(mesh, id)]));
  for (const [id, co] of original) {
    const edges = mesh.vertexEdges.get(id);
    if (!edges.size) continue;
    const sum = co.clone();
    for (const edge of edges) {
      const [a, b] = mesh.edges.get(edge);
      sum.add(original.get(a === id ? b : a));
    }
    mesh.verts.get(id).set(co.clone().lerp(sum.divideScalar(edges.size + 1), frameVertices.has(id) ? amount * .5 : amount).toArray().map(f32));
  }
}

function emitNode(mesh, n, i, smooth) {
  const [a, b] = n.incident;
  if (!a) {
    bridge(mesh, ...n.rings, smooth);
    addFace(mesh, n.rings[0].slice().reverse(), smooth);
    addFace(mesh, n.rings[1], smooth);
  } else if (!b) {
    const cap = n.rings[0];
    const outward = a.frame.direction.clone().multiplyScalar(a.from === i ? -1 : 1);
    const reverse = normal(cap.map(id => new Vector3(...mesh.verts.get(id)))).dot(outward) < 0;
    addFace(mesh, reverse ? cap.slice().reverse() : cap, smooth);
  } else if (n.rings.length === 2) {
    bridge(mesh, ...n.rings, smooth, true);
  }
}

export function evaluate(mesh, settings) {
  const smooth = settings.use_smooth_shade;
  const { nodes, segments } = subdivide(mesh);
  orient(nodes);
  buildFrames(nodes);
  const branches = branchFrames(nodes);
  const result = branches.length ? new SkinHullMesh() : new Mesh();
  result.object = mesh.object;
  result.transform = mesh.transform;
  for (const n of nodes) for (const frame of n.rings) {
    for (const v of frame) if (!v.source) v.id = result.addVert(v.point.toArray().map(f32));
  }
  for (const n of nodes) for (const frame of n.rings) {
    frame.forEach((v, i) => { frame[i] = (v.source ?? v).id; });
  }
  const detached = branches.flatMap(frames => buildHull(result, frames, settings));
  if (branches.length) {
    mergeTriangles(result, settings);
    for (const frame of detached) reconnectFrame(result, frame, settings);
    if (settings.branch_smoothing) {
      const frameVertices = new Set(nodes.flatMap(n => n.rings.flat()));
      smoothHull(result, settings.branch_smoothing, frameVertices);
    }
  }
  for (const [i, n] of nodes.entries()) emitNode(result, n, i, smooth);
  for (const edge of segments) {
    const ends = [edge.a, edge.b].map(i => edgeRing(nodes[i], edge));
    if (ends.every(Boolean)) {
      bridge(result, ...ends, smooth, nodes[edge.a].rings.length > 1 || nodes[edge.b].rings.length > 1);
    }
  }
  if (branches.length) {
    mergeTriangles(result, settings);
    return result.compact();
  }
  return result;
}
