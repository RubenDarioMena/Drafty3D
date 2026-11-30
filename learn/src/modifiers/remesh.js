import { Mesh } from '../mesh.js';
import { evaluateTriangulate } from './triangulate.js';
import { evaluateVoxelRemesh } from './voxel-remesh.js';

export const remeshDefaults = Object.freeze({
  mode: 'VOXEL',
  octree_depth: 4,
  scale: 0.9,
  sharpness: 1,
  use_remove_disconnected: true,
  threshold: 1,
  use_smooth_shade: false,
  voxel_size: 0.1,
  adaptivity: 0,
});

const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const length = a => Math.hypot(...a);
const f32 = Math.fround;
const cellKey = (n, x, y, z) => (x * n + y) * n + z;
const nodeKey = (n, x, y, z) => (x * (n + 1) + y) * (n + 1) + z;

function inputTriangles(input) {
  const mesh = evaluateTriangulate(input, { quad_method: 'FIXED', ngon_method: 'BEAUTY', min_vertices: 3 });
  const triangles = [];
  for (const face of mesh.faces.values()) {
    const [a, b, c] = face.map(id => mesh.verts.get(id));
    const normal = cross(sub(b, a), sub(c, a));
    const magnitude = length(normal);
    if (magnitude > 1e-14) triangles.push({ a, b, c, normal: mul(normal, 1 / magnitude), bounds: [
      [Math.min(a[0], b[0], c[0]), Math.min(a[1], b[1], c[1]), Math.min(a[2], b[2], c[2])],
      [Math.max(a[0], b[0], c[0]), Math.max(a[1], b[1], c[1]), Math.max(a[2], b[2], c[2])],
    ] });
  }
  return { mesh, triangles };
}

// The signed solid angle is stable at edges and works for either global face winding.
function insideByWinding(point, triangles) {
  let angle = 0;
  for (const { a, b, c } of triangles) {
    const u = sub(a, point), v = sub(b, point), w = sub(c, point);
    const lu = length(u), lv = length(v), lw = length(w);
    if (Math.min(lu, lv, lw) < 1e-13) return true;
    const surfacePoint = closestPointTriangle(point, a, b, c);
    if (dot(sub(surfacePoint, point), sub(surfacePoint, point)) < 1e-12) return true;
    const numerator = dot(u, cross(v, w));
    const denominator = lu * lv * lw + dot(u, v) * lw + dot(v, w) * lu + dot(w, u) * lv;
    angle += 2 * Math.atan2(numerator, denominator);
  }
  return Math.abs(angle) > Math.PI * 2;
}

function insideByRays(point, triangles) {
  // Open meshes have no winding number. Dualcon classifies them from a fixed
  // ray set; parity votes keep the result independent of face winding.
  let inside = 0;
  const rayCount = 256;
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (const triangle of triangles) {
    const closest = closestPointTriangle(point, triangle.a, triangle.b, triangle.c);
    if (dot(sub(closest, point), sub(closest, point)) < 1e-12) return true;
  }
  for (let ray = 0; ray < rayCount; ray++) {
    const y = 1 - 2 * (ray + 0.5) / rayCount;
    const radius = Math.sqrt(1 - y * y), angle = ray * golden;
    const direction = [Math.cos(angle) * radius, y, Math.sin(angle) * radius];
    const intersections = [];
    for (const triangle of triangles) {
      const edge1 = sub(triangle.b, triangle.a), edge2 = sub(triangle.c, triangle.a);
      const p = cross(direction, edge2), determinant = dot(edge1, p);
      if (Math.abs(determinant) < 1e-12) continue;
      const inverse = 1 / determinant, offset = sub(point, triangle.a), u = dot(offset, p) * inverse;
      if (u < -1e-8 || u > 1 + 1e-8) continue;
      const q = cross(offset, edge1), v = dot(direction, q) * inverse;
      if (v < -1e-8 || u + v > 1 + 1e-8) continue;
      const distance = dot(edge2, q) * inverse;
      if (distance > 1e-8) intersections.push(distance);
    }
    intersections.sort((a, b) => a - b);
    let unique = 0, previous = -Infinity;
    for (const distance of intersections) if (distance - previous > 1e-7) { unique++; previous = distance; }
    inside += unique & 1;
  }
  return inside * 2 > rayCount;
}

function closestPointTriangle(p, a, b, c) {
  const ab = sub(b, a), ac = sub(c, a), ap = sub(p, a);
  const d1 = dot(ab, ap), d2 = dot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return a;
  const bp = sub(p, b), d3 = dot(ab, bp), d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return b;
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return add(a, mul(ab, d1 / (d1 - d3)));
  const cp = sub(p, c), d5 = dot(ab, cp), d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return c;
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return add(a, mul(ac, d2 / (d2 - d6)));
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    return add(b, mul(sub(c, b), (d4 - d3) / (d4 - d3 + d5 - d6)));
  }
  const denom = 1 / (va + vb + vc);
  return add(a, add(mul(ab, vb * denom), mul(ac, vc * denom)));
}

function segmentTriangle(a, b, triangle) {
  const direction = sub(b, a), axis = direction.findIndex(value => Math.abs(value) > 1e-14);
  if (axis < 0 || Math.abs(triangle.normal[axis]) < 1e-12) return null;
  const along = dot(triangle.normal, sub(triangle.a, a)) / (triangle.normal[axis] * direction[axis]);
  if (along < -1e-8 || along > 1 + 1e-8) return null;
  const point = add(a, mul(direction, Math.max(0, Math.min(1, along))));
  const edge0 = sub(triangle.b, triangle.a), edge1 = sub(triangle.c, triangle.a), offset = sub(point, triangle.a);
  const d00 = dot(edge0, edge0), d01 = dot(edge0, edge1), d11 = dot(edge1, edge1);
  const d20 = dot(offset, edge0), d21 = dot(offset, edge1), denominator = d00 * d11 - d01 * d01;
  if (Math.abs(denominator) < 1e-24) return null;
  const v = (d11 * d20 - d01 * d21) / denominator, w = (d00 * d21 - d01 * d20) / denominator;
  return v >= -1e-8 && w >= -1e-8 && v + w <= 1 + 1e-8 ? Math.max(0, Math.min(1, along)) : null;
}

function hermite(a, b, triangles, gridA, gridB, origin, step, allowFallback = true) {
  let hits = [];
  for (const triangle of triangles) {
    const t = segmentTriangle(a, b, triangle);
    if (t !== null) {
      const fraction = f32(t);
      const point = gridA.map((value, axis) => f32(value + f32((gridB[axis] - value) * fraction)));
      hits.push({ point, normal: triangle.normal });
    }
  }
  if (hits.length) {
    return hits[0];
  }
  if (!allowFallback) return null;
  const middle = mul(add(a, b), 0.5);
  let closest = null, distance = Infinity;
  for (const triangle of triangles) {
    const worldPoint = closestPointTriangle(middle, triangle.a, triangle.b, triangle.c);
    const next = dot(sub(worldPoint, middle), sub(worldPoint, middle));
    if (next < distance) {
      distance = next;
      closest = { point: worldPoint.map((value, axis) => f32((value - origin[axis]) / step)), normal: triangle.normal };
    }
  }
  return closest;
}

function symmetricEigen3(input) {
  const matrix = input.map(row => [...row]);
  const vectors = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let iteration = 0; iteration < 24; iteration++) {
    let p = 0, q = 1;
    if (Math.abs(matrix[0][2]) > Math.abs(matrix[p][q])) [p, q] = [0, 2];
    if (Math.abs(matrix[1][2]) > Math.abs(matrix[p][q])) [p, q] = [1, 2];
    const offDiagonal = matrix[p][q];
    if (Math.abs(offDiagonal) < 1e-12) break;
    const tau = (matrix[q][q] - matrix[p][p]) / (2 * offDiagonal);
    const t = (tau < 0 ? -1 : 1) / (Math.abs(tau) + Math.sqrt(1 + tau * tau));
    const cosine = 1 / Math.sqrt(1 + t * t), sine = t * cosine;
    const app = matrix[p][p], aqq = matrix[q][q];
    matrix[p][p] = app - t * offDiagonal;
    matrix[q][q] = aqq + t * offDiagonal;
    matrix[p][q] = matrix[q][p] = 0;
    for (let axis = 0; axis < 3; axis++) {
      if (axis !== p && axis !== q) {
        const ap = matrix[axis][p], aq = matrix[axis][q];
        matrix[axis][p] = matrix[p][axis] = cosine * ap - sine * aq;
        matrix[axis][q] = matrix[q][axis] = sine * ap + cosine * aq;
      }
      const vp = vectors[axis][p], vq = vectors[axis][q];
      vectors[axis][p] = cosine * vp - sine * vq;
      vectors[axis][q] = sine * vp + cosine * vq;
    }
  }
  return { values: [matrix[0][0], matrix[1][1], matrix[2][2]], vectors };
}

function qefPoint(samples, center, bounds, sharpness = 1) {
  if (!samples.length) return center;
  const matrix = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], rhs = [0, 0, 0], mass = [0, 0, 0];
  for (const { point, normal } of samples) {
    const p = point.map(f32), n = normal.map(f32);
    const distance = f32(f32(f32(n[0] * p[0]) + f32(n[1] * p[1])) + f32(n[2] * p[2]));
    for (let row = 0; row < 3; row++) {
      mass[row] = f32(mass[row] + p[row]);
      rhs[row] = f32(rhs[row] + f32(n[row] * distance));
      for (let column = 0; column < 3; column++) matrix[row][column] = f32(matrix[row][column] + f32(n[row] * n[column]));
    }
  }
  const count = samples.length;
  for (let axis = 0; axis < 3; axis++) mass[axis] = f32(mass[axis] / count);
  const eigen = symmetricEigen3(matrix);
  const delta = rhs.map((value, axis) => f32(value - matrix[axis].reduce((sum, entry, column) => f32(sum + f32(entry * mass[column])), 0)));
  const correction = [0, 0, 0];
  for (let component = 0; component < 3; component++) {
    const singular = eigen.values[component];
    if (Math.abs(singular) <= 0.1) continue;
    const direction = eigen.vectors.map(row => f32(row[component]));
    const projection = f32(f32(f32(direction[0] * delta[0]) + f32(direction[1] * delta[1]) + f32(direction[2] * delta[2])) / f32(singular));
    for (let axis = 0; axis < 3; axis++) correction[axis] = f32(correction[axis] + f32(direction[axis] * projection));
  }
  const optimum = mass.map((value, axis) => f32(value + correction[axis]));
  // Dualcon accepts a QEF point inside a sharpness-expanded cell; otherwise it
  // falls back to the Hermite mass point instead of clamping the QEF solution.
  const allowed = Math.max(0, sharpness);
  if (optimum.some((value, axis) => value < bounds[0][axis] - allowed * (bounds[1][axis] - bounds[0][axis]) ||
      value > bounds[1][axis] + allowed * (bounds[1][axis] - bounds[0][axis]))) return mass;
  return optimum;
}

function buildDual(input, settings) {
  const { mesh: triangulated, triangles } = inputTriangles(input);
  const dimensions = [0, 1, 2].map(axis => {
    const values = [...triangulated.verts.values()].map(point => point[axis]);
    return [f32(Math.min(...values)), f32(Math.max(...values))];
  });
  const extent = f32(Math.max(...dimensions.map(([min, max]) => f32(max - min))));
  const center = dimensions.map(([min, max]) => f32(f32(min + max) * 0.5));
  if (!triangles.length || extent <= 1e-12) return emptyMesh(input);
  const depth = settings.octree_depth;
  if (!Number.isInteger(depth) || depth < 1 || depth > 8) throw new RangeError('Remesh octree_depth must be an integer between 1 and 8');
  if (!Number.isFinite(settings.scale) || settings.scale <= 0 || settings.scale > 1) throw new RangeError('Remesh scale must be greater than 0 and at most 1');
  const n = 2 ** depth, inverseScale = f32(1 / f32(settings.scale)), side = f32(extent * inverseScale), step = f32(side / n);
  const padding = f32(f32(f32(inverseScale - 1) * extent) * 0.5);
  const origin = center.map(value => f32(f32(value - f32(extent * 0.5)) - padding));
  const pointAt = (i, j, k) => [i, j, k].map((value, axis) => f32(origin[axis] + f32(value * step)));
  const worldPoint = point => point.map((value, axis) => f32(origin[axis] + f32(f32(value * side) / n)));
  const closed = [...triangulated.edgeFaces.values()].every(faces => faces.size === 2);
  const signAt = closed ? insideByWinding : insideByRays;
  const signs = new Uint8Array((n + 1) ** 3);
  for (let i = 0; i <= n; i++) for (let j = 0; j <= n; j++) for (let k = 0; k <= n; k++) {
    signs[nodeKey(n, i, j, k)] = signAt(pointAt(i, j, k), triangles) ? 1 : 0;
  }
  const changed = (a, b) => signs[a] !== signs[b];
  const active = new Map();
  const createCell = (i, j, k) => {
    if (i < 0 || j < 0 || k < 0 || i >= n || j >= n || k >= n) return null;
    const index = cellKey(n, i, j, k);
    let cell = active.get(index);
    if (!cell) {
      const lo = pointAt(i, j, k), hi = pointAt(i + 1, j + 1, k + 1);
      cell = { index, i, j, k, center: [i, j, k].map(value => f32(value + 0.5)),
        bounds: [[i, j, k], [i + 1, j + 1, k + 1]], samples: [] };
      active.set(index, cell);
    }
    return cell;
  };
  const crossings = [];
  const connectEdge = (axis, i, j, k, edgeA, edgeB, cells) => {
    const hasSignChange = changed(edgeA, edgeB);
    const gridA = [i, j, k], gridB = [i + (axis === 0), j + (axis === 1), k + (axis === 2)];
    const pointA = pointAt(...gridA), pointB = pointAt(...gridB);
    const sample = hermite(pointA, pointB, triangles, gridA, gridB, origin, step, hasSignChange);
    if (!sample) return;
    const surrounding = cells.map(([x, y, z]) => hasSignChange ? createCell(x, y, z) : active.get(cellKey(n, x, y, z)) ?? null);
    for (const cell of surrounding) if (cell) cell.samples.push(sample);
    if (hasSignChange && surrounding.every(Boolean)) crossings.push({ cells: surrounding, sign: signs[edgeA] });
  };
  // Grid edges are dual contour faces. Four incident cells form a quad.
  for (let i = 0; i < n; i++) for (let j = 1; j < n; j++) for (let k = 1; k < n; k++) {
    connectEdge(0, i, j, k, nodeKey(n, i, j, k), nodeKey(n, i + 1, j, k),
      [[i, j - 1, k - 1], [i, j, k - 1], [i, j, k], [i, j - 1, k]]);
  }
  for (let i = 1; i < n; i++) for (let j = 0; j < n; j++) for (let k = 1; k < n; k++) {
    connectEdge(1, i, j, k, nodeKey(n, i, j, k), nodeKey(n, i, j + 1, k),
      [[i - 1, j, k - 1], [i - 1, j, k], [i, j, k], [i, j, k - 1]]);
  }
  for (let i = 1; i < n; i++) for (let j = 1; j < n; j++) for (let k = 0; k < n; k++) {
    connectEdge(2, i, j, k, nodeKey(n, i, j, k), nodeKey(n, i, j, k + 1),
      [[i - 1, j - 1, k], [i, j - 1, k], [i, j, k], [i - 1, j, k]]);
  }
  if (!crossings.length) return emptyMesh(input);

  const result = new Mesh();
  result.object = input.object;
  result.transform = input.transform;
  const vertexByCell = new Map();
  for (const cell of [...active.values()].sort((a, b) => a.index - b.index)) {
    let point = cell.center;
    if (settings.mode === 'SMOOTH') {
      const total = [0, 0, 0];
      for (const sample of cell.samples) for (let axis = 0; axis < 3; axis++) total[axis] = f32(total[axis] + sample.point[axis]);
      point = total.map(value => f32(value / Math.max(cell.samples.length, 1)));
      point = point.map((value, axis) => Math.max(cell.bounds[0][axis], Math.min(cell.bounds[1][axis], value)));
    } else if (settings.mode === 'SHARP') {
      point = qefPoint(cell.samples, cell.center, cell.bounds, settings.sharpness);
    }
    vertexByCell.set(cell.index, result.addVert(worldPoint(point)));
  }
  const faceSets = new Set();
  for (const crossing of crossings) {
    const cells = crossing.sign ? crossing.cells : [...crossing.cells].reverse();
    const ids = cells.map(cell => vertexByCell.get(cell.index));
    if (ids.some(id => id === undefined)) continue;
    const canonical = [...ids].sort((a, b) => a - b).join(',');
    if (faceSets.has(canonical)) continue;
    faceSets.add(canonical);
    const face = result.addFace(ids);
    if (settings.use_smooth_shade) result.setFaceSmooth(face, true);
  }
  return removeDisconnected(result, settings);
}

function meshBounds(mesh) {
  return [0, 1, 2].map(axis => {
    const values = [...mesh.verts.values()].map(point => point[axis]);
    return values.length ? [Math.min(...values), Math.max(...values)] : [0, 0];
  });
}

function buildVoxel(input, settings) {
  const { mesh: source, triangles } = inputTriangles(input);
  if (!triangles.length) return emptyMesh(input);
  if (!Number.isFinite(settings.voxel_size) || settings.voxel_size <= 0) throw new RangeError('Remesh voxel_size must be positive');
  const voxel = settings.voxel_size, bounds = meshBounds(source), pad = voxel * 2;
  // OpenVDB's linear transform is anchored to the object-space voxel grid.
  const origin = bounds.map(([min]) => Math.floor((min - pad) / voxel) * voxel);
  const dims = bounds.map(([min, max], axis) => Math.ceil((max + pad - origin[axis]) / voxel));
  const total = dims.reduce((a, b) => a * b, 1);
  if (total > 2_000_000) throw new RangeError('Remesh voxel grid exceeds two million samples');
  const sampleCount = (dims[0] + 1) * (dims[1] + 1) * (dims[2] + 1);
  const field = new Float32Array(sampleCount), id = (x, y, z) => (x * (dims[1] + 1) + y) * (dims[2] + 1) + z;
  for (let x = 0; x <= dims[0]; x++) for (let y = 0; y <= dims[1]; y++) for (let z = 0; z <= dims[2]; z++) {
    const point = [origin[0] + x * voxel, origin[1] + y * voxel, origin[2] + z * voxel];
    let distance = Infinity;
    for (const triangle of triangles) {
      const closest = closestPointTriangle(point, triangle.a, triangle.b, triangle.c);
      distance = Math.min(distance, length(sub(point, closest)));
    }
    field[id(x, y, z)] = (insideByWinding(point, triangles) ? -distance : distance);
  }
  const result = new Mesh();
  result.object = input.object;
  result.transform = input.transform;
  const vertexMap = new Map();
  const vertexAt = point => {
    const key = point.map(value => Math.round(value * 1e8)).join(',');
    if (!vertexMap.has(key)) vertexMap.set(key, result.addVert(point));
    return vertexMap.get(key);
  };
  const tetrahedra = [[0, 5, 1, 6], [0, 1, 2, 6], [0, 2, 3, 6], [0, 3, 7, 6], [0, 7, 4, 6], [0, 4, 5, 6]];
  const corners = [[0,0,0],[1,0,0],[1,1,0],[0,1,0],[0,0,1],[1,0,1],[1,1,1],[0,1,1]];
  for (let x = 0; x < dims[0]; x++) for (let y = 0; y < dims[1]; y++) for (let z = 0; z < dims[2]; z++) {
    const points = corners.map(([dx, dy, dz]) => [origin[0] + (x + dx) * voxel, origin[1] + (y + dy) * voxel, origin[2] + (z + dz) * voxel]);
    const values = corners.map(([dx, dy, dz]) => field[id(x + dx, y + dy, z + dz)]);
    for (const tet of tetrahedra) {
      const inside = tet.filter(index => values[index] < 0), outside = tet.filter(index => values[index] >= 0);
      if (!inside.length || !outside.length) continue;
      const intersections = [];
      for (const a of inside) for (const b of outside) {
        const t = values[a] / (values[a] - values[b]);
        intersections.push(vertexAt(add(points[a], mul(sub(points[b], points[a]), t))));
      }
      const unique = [...new Set(intersections)];
      if (unique.length === 3) result.addFace(unique);
      else if (unique.length === 4) {
        result.addFace([unique[0], unique[1], unique[2]]);
        result.addFace([unique[0], unique[2], unique[3]]);
      }
    }
  }
  if (settings.use_smooth_shade) for (const face of result.faces.keys()) result.setFaceSmooth(face, true);
  return result;
}

function removeDisconnected(mesh, settings) {
  if (!settings.use_remove_disconnected || !mesh.faces.size || settings.threshold <= 0) return mesh;
  const unvisited = new Set(mesh.faces.keys()), components = [];
  while (unvisited.size) {
    const seed = unvisited.values().next().value, stack = [seed], faces = new Set(), verts = new Set();
    unvisited.delete(seed);
    while (stack.length) {
      const face = stack.pop();
      faces.add(face);
      for (const vertex of mesh.faces.get(face)) {
        verts.add(vertex);
        for (const edge of mesh.vertexEdges.get(vertex)) for (const adjacent of mesh.edgeFaces.get(edge) ?? []) {
          if (unvisited.delete(adjacent)) stack.push(adjacent);
        }
      }
    }
    components.push({ faces, verts });
  }
  const largest = Math.max(...components.map(component => component.verts.size));
  const kept = components.filter(component => component.verts.size >= largest * settings.threshold);
  if (kept.length === components.length) return mesh;
  const result = new Mesh();
  result.object = mesh.object;
  result.transform = mesh.transform;
  const used = new Set(kept.flatMap(component => [...component.verts]));
  const remap = new Map([...used].map(vertex => [vertex, result.addVert(mesh.verts.get(vertex))]));
  for (const component of kept) for (const face of component.faces) {
    const child = result.addFace(mesh.faces.get(face).map(vertex => remap.get(vertex)));
    if (mesh.smoothFaces.has(face)) result.setFaceSmooth(child, true);
  }
  return result;
}

function emptyMesh(input) {
  const result = new Mesh();
  result.object = input.object;
  result.transform = input.transform;
  return result;
}

export function evaluateRemesh(input, settings = {}) {
  const options = { ...remeshDefaults, ...settings };
  if (!['BLOCKS', 'SMOOTH', 'SHARP', 'VOXEL'].includes(options.mode)) throw new RangeError('Invalid Remesh mode');
  if (!Number.isFinite(options.threshold) || options.threshold < 0 || options.threshold > 1) throw new RangeError('Remesh threshold must be between 0 and 1');
  if (options.mode === 'VOXEL') return evaluateVoxelRemesh(input, options);
  return buildDual(input, options);
}
