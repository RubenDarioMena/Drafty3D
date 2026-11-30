import { Mesh } from '../mesh.js';
import { evaluateTriangulate } from './triangulate.js';

const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const length = a => Math.hypot(...a);
const f32 = Math.fround;
const cellKey = (n, x, y, z) => (x * n + y) * n + z;
const nodeKey = (n, x, y, z) => (x * (n + 1) + y) * (n + 1) + z;

export function inputTriangles(input) {
  const mesh = evaluateTriangulate(input, { quad_method: 'FIXED', ngon_method: 'BEAUTY', min_vertices: 3 });
  const triangles = [];
  for (const face of mesh.faces.values()) {
    const [a, b, c] = face.map(id => mesh.verts.get(id));
    const normal = cross(sub(b, a), sub(c, a));
    const magnitude = length(normal);
    const ab = sub(b, a).map(f32), ac = sub(c, a).map(f32);
    const raw32 = [
      f32(f32(ab[1] * ac[2]) - f32(ab[2] * ac[1])),
      f32(f32(ab[2] * ac[0]) - f32(ab[0] * ac[2])),
      f32(f32(ab[0] * ac[1]) - f32(ab[1] * ac[0])),
    ];
    const norm32 = f32(Math.sqrt(f32(f32(f32(raw32[0] * raw32[0]) + f32(raw32[1] * raw32[1])) + f32(raw32[2] * raw32[2]))));
    const qefNormal = raw32.map(value => f32(value / norm32));
    if (magnitude > 1e-14) triangles.push({ a, b, c, indices: face.slice(), normal: mul(normal, 1 / magnitude), qefNormal, bounds: [
      [Math.min(a[0], b[0], c[0]), Math.min(a[1], b[1], c[1]), Math.min(a[2], b[2], c[2])],
      [Math.max(a[0], b[0], c[0]), Math.max(a[1], b[1], c[1]), Math.max(a[2], b[2], c[2])],
    ] });
  }
  return { mesh, triangles };
}

// The signed solid angle is stable at edges and works for either global face winding.
export function insideByWinding(point, triangles) {
  return Math.abs(signedWindingAngle(point, triangles)) > Math.PI * 2;
}

function signedWindingAngle(point, triangles) {
  let angle = 0;
  for (const { a, b, c } of triangles) {
    const u = sub(a, point), v = sub(b, point), w = sub(c, point);
    const lu = length(u), lv = length(v), lw = length(w);
    if (Math.min(lu, lv, lw) < 1e-13) return Math.PI * 4;
    const surfacePoint = closestPointTriangle(point, a, b, c);
    if (dot(sub(surfacePoint, point), sub(surfacePoint, point)) < 1e-12) return Math.PI * 4;
    const numerator = dot(u, cross(v, w));
    const denominator = lu * lv * lw + dot(u, v) * lw + dot(v, w) * lu + dot(w, u) * lv;
    angle += 2 * Math.atan2(numerator, denominator);
  }
  return angle;
}

function insideByRays(point, triangles) {
  // Open meshes have no winding number. Dualcon classifies them from a fixed
  // ray set; parity votes keep the result independent of face winding.
  let inside = 0;
  const rayCount = 256;
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (const triangle of triangles) {
    const closest = closestPointTriangle(point, triangle.a, triangle.b, triangle.c);
    if (dot(sub(closest, point), sub(closest, point)) < 1e-12) return false;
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

export function closestPointTriangle(p, a, b, c) {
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

function hermite(a, b, triangles, gridA, gridB, origin, step, allowBoundaryPatch, patchRadiusInCells) {
  const hits = [];
  for (const triangle of triangles) {
    const t = segmentTriangle(a, b, triangle);
    if (t !== null) {
      const fraction = f32(t);
      const point = gridA.map((value, axis) => f32(value + f32((gridB[axis] - value) * fraction)));
      const shared = hits.find(hit => hit.point.every((value, axis) => value === point[axis]));
      // Keep all planes at a shared crossing until its per-edge owner is known.
      if (!shared) hits.push({ point, triangles: [triangle] });
      else shared.triangles.push(triangle);
    }
  }
  if (hits.length || !allowBoundaryPatch) return hits.map(hit => ({
    point: hit.point,
    candidates: hit.triangles.map(triangle => ({ normal: triangle.qefNormal, indices: triangle.indices, triangle })),
  }));
  const middle = mul(add(a, b), 0.5);
  let closest = null, distanceSq = Infinity;
  for (const triangle of triangles) {
    const point = closestPointTriangle(middle, triangle.a, triangle.b, triangle.c);
    const delta = sub(point, middle), next = dot(delta, delta);
    if (next < distanceSq) {
      distanceSq = next;
      closest = { point: point.map((value, axis) => f32((value - origin[axis]) / step)), normal: triangle.normal };
    }
  }
  // An open-boundary path may separate samples without an exact triangle-edge
  // intersection. Patch only inside half the diagonal of the square normal to
  // the lattice edge.
  return closest && distanceSq <= patchRadiusInCells * patchRadiusInCells * step * step ? [closest] : [];
}

function hermiteNormalForCell(sample, edgeAxis, origin, step) {
  const perpendicular = [0, 1, 2].filter(axis => axis !== edgeAxis);
  if (!sample.candidates?.length) return sample.normal;
  const point = perpendicular.map(axis => f32(origin[axis] + f32(sample.point[axis] * step)));
  const ownsProjectedPoint = triangle => {
    let vertices = [triangle.a, triangle.b, triangle.c].map(vertex => perpendicular.map(axis => f32(vertex[axis])));
    const area = (vertices[1][0] - vertices[0][0]) * (vertices[2][1] - vertices[0][1]) -
      (vertices[1][1] - vertices[0][1]) * (vertices[2][0] - vertices[0][0]);
    if (area < 0) vertices = [vertices[0], vertices[2], vertices[1]];
    const scale = Math.max(1, ...vertices.flatMap(vertex => vertex.map(Math.abs)), ...point.map(Math.abs));
    const tolerance = 8 * 2 ** -23 * scale * scale;
    for (let edge = 0; edge < 3; edge++) {
      const a = vertices[edge], b = vertices[(edge + 1) % 3];
      const dx = b[0] - a[0], dy = b[1] - a[1];
      const side = dx * (point[1] - a[1]) - dy * (point[0] - a[0]);
      if (side < -tolerance) return false;
      if (Math.abs(side) <= tolerance && !(dy < 0 || (Math.abs(dy) <= tolerance && dx > 0))) return false;
    }
    return true;
  };
  const owner = sample.candidates.find(candidate => ownsProjectedPoint(candidate.triangle));
  if (owner) return owner.normal;
  // Degenerate projected seams can have no half-open owner; retain the first
  // intersected plane, matching the triangle traversal order.
  return sample.candidates[0].normal;
}

function jacobiSvdSolve(matrix, rhs, threshold) {
  const columns = matrix.map(row => row.map(f32));
  const vectors = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let sweep = 0; sweep < 32; sweep++) {
    let changed = false;
    for (const [p, q] of [[0, 1], [0, 2], [1, 2]]) {
      let alpha = 0, beta = 0, gamma = 0;
      for (let row = 0; row < 3; row++) {
        alpha = f32(alpha + f32(columns[row][p] * columns[row][p]));
        beta = f32(beta + f32(columns[row][q] * columns[row][q]));
        gamma = f32(gamma + f32(columns[row][p] * columns[row][q]));
      }
      if (Math.abs(gamma) <= 2 ** -23 * Math.sqrt(alpha * beta)) continue;
      changed = true;
      const tau = (beta - alpha) / (2 * gamma);
      const tangent = (tau < 0 ? -1 : 1) / (Math.abs(tau) + Math.sqrt(1 + tau * tau));
      const cosine = f32(1 / Math.sqrt(1 + tangent * tangent)), sine = f32(tangent * cosine);
      for (let row = 0; row < 3; row++) {
        const left = columns[row][p], right = columns[row][q];
        columns[row][p] = f32(f32(cosine * left) - f32(sine * right));
        columns[row][q] = f32(f32(sine * left) + f32(cosine * right));
        const vp = vectors[row][p], vq = vectors[row][q];
        vectors[row][p] = f32(f32(cosine * vp) - f32(sine * vq));
        vectors[row][q] = f32(f32(sine * vp) + f32(cosine * vq));
      }
    }
    if (!changed) break;
  }
  const correction = [0, 0, 0], singular = [];
  for (let component = 0; component < 3; component++) {
    let square = 0, projection = 0;
    for (let row = 0; row < 3; row++) {
      square = f32(square + f32(columns[row][component] * columns[row][component]));
      projection = f32(projection + f32(columns[row][component] * rhs[row]));
    }
    const value = f32(Math.sqrt(square));
    singular.push(value);
    if (value <= threshold) continue;
    const coefficient = f32(projection / f32(value * value));
    for (let axis = 0; axis < 3; axis++) correction[axis] = f32(correction[axis] + f32(vectors[axis][component] * coefficient));
  }
  return { correction, singular, vectors };
}

function qefPoint(samples, center, bounds, sharpness = 1) {
  if (!samples.length) return center;
  const ata = Array.from({ length: 4 }, () => [0, 0, 0, 0]), mass = [0, 0, 0];
  for (const { point, normal } of samples) {
    const p = point.map(f32), n = normal.map(f32);
    const distance = f32(f32(f32(n[0] * p[0]) + f32(n[1] * p[1])) + f32(n[2] * p[2]));
    const plane = [n[0], n[1], n[2], f32(-distance)];
    for (let row = 0; row < 4; row++) {
      for (let column = 0; column < 4; column++) ata[row][column] = f32(ata[row][column] + f32(plane[row] * plane[column]));
      if (row === 3) continue;
      mass[row] = f32(mass[row] + p[row]);
    }
  }
  const count = samples.length;
  for (let axis = 0; axis < 3; axis++) mass[axis] = f32(mass[axis] / count);
  const matrix = ata.slice(0, 3).map(row => row.slice(0, 3));
  const rhs = ata.slice(0, 3).map(row => f32(-row[3]));
  const delta = rhs.map((value, axis) => f32(value - matrix[axis].reduce((sum, entry, column) => f32(sum + f32(entry * mass[column])), 0)));
  const { correction } = jacobiSvdSolve(matrix, delta, 0.1);
  const optimum = mass.map((value, axis) => f32(value + correction[axis]));
  // Dualcon accepts a QEF point inside a sharpness-expanded cell; otherwise it
  // falls back to the Hermite mass point instead of clamping the QEF solution.
  const allowed = Math.max(0, sharpness);
  if (optimum.some((value, axis) => value < bounds[0][axis] - allowed * (bounds[1][axis] - bounds[0][axis]) ||
      value > bounds[1][axis] + allowed * (bounds[1][axis] - bounds[0][axis]))) return mass;
  return optimum;
}

function findPaths(mesh) {
  const adjacency = new Map();
  for (const [edge, faces] of mesh.edgeFaces) {
    if (faces.size !== 1) continue;
    const [a, b] = mesh.edges.get(edge);
    if (!adjacency.has(a)) adjacency.set(a, []);
    if (!adjacency.has(b)) adjacency.set(b, []);
    adjacency.get(a).push(b);
    adjacency.get(b).push(a);
  }

  const visited = new Set(), paths = [];
  for (const start of adjacency.keys()) {
    if (visited.has(start)) continue;
    const component = [], stack = [start];
    visited.add(start);
    while (stack.length) {
      const vertex = stack.pop();
      component.push(vertex);
      for (const next of adjacency.get(vertex)) if (!visited.has(next)) {
        visited.add(next);
        stack.push(next);
      }
    }
    // A connector is unambiguous when the boundary component is one closed
    // path. Branched paths need the octree path combination step first.
    if (component.some(vertex => adjacency.get(vertex).length !== 2)) continue;
    const path = [start];
    let previous = -1, current = start;
    while (true) {
      const next = adjacency.get(current).find(vertex => vertex !== previous);
      if (next === start) break;
      if (next === undefined || path.includes(next)) {
        path.length = 0;
        break;
      }
      path.push(next);
      previous = current;
      current = next;
    }
    if (path.length >= 3) paths.push(path);
  }
  return paths;
}

function combinePaths(paths) {
  const unique = new Map();
  for (const path of paths) {
    if (new Set(path).size !== path.length) continue;
    // The same connector may be discovered in either direction by adjacent
    // octree paths. Canonicalize its vertex set and retain one ordered cycle.
    const key = [...path].sort((a, b) => a - b).join(',');
    if (!unique.has(key)) unique.set(key, path);
  }
  return [...unique.values()];
}

function patch(mesh, settings) {
  for (const connector of combinePaths(findPaths(mesh))) {
    const face = mesh.addFace(connector);
    if (settings.use_smooth_shade) mesh.setFaceSmooth(face, true);
  }
}

export function evaluateDual(input, settings) {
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
  const signAt = closed ? insideByWinding : point => {
    return insideByRays(point, triangles);
  };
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
      cell = { index, i, j, k, center: [i, j, k].map(value => f32(value + 0.5)),
        bounds: [[i, j, k], [i + 1, j + 1, k + 1]], samples: [] };
      active.set(index, cell);
    }
    return cell;
  };
  const crossings = [];
  const connectEdge = (axis, i, j, k, edgeA, edgeB, cells) => {
    const gridA = [i, j, k], gridB = [i + (axis === 0), j + (axis === 1), k + (axis === 2)];
    const pointA = pointAt(...gridA), pointB = pointAt(...gridB);
    const hasSignChange = changed(edgeA, edgeB);
    const samples = hermite(pointA, pointB, triangles, gridA, gridB, origin, step, hasSignChange,
      Math.SQRT2 / 2);
    if (!samples.length) return;
    const surrounding = cells.map(([x, y, z]) => hasSignChange ? createCell(x, y, z) : active.get(cellKey(n, x, y, z)) ?? null);
    for (const cell of surrounding) if (cell) {
      if (settings.mode === 'SHARP') {
        if (!hasSignChange) continue;
        // Each cell owns the Hermite crossing on its side of a grid edge.
        const nearest = samples.reduce((best, sample) => {
          const distance = dot(sub(sample.point, cell.center), sub(sample.point, cell.center));
          return !best || distance < best.distance ? { sample, distance } : best;
        }, null);
        cell.samples.push({ ...nearest.sample, point: nearest.sample.point.map((value, axis) => f32(value - [cell.i, cell.j, cell.k][axis])),
          normal: hermiteNormalForCell(nearest.sample, axis, origin, step) });
      } else {
        cell.samples.push(...samples);
      }
    }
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
      point = qefPoint(cell.samples, [0.5, 0.5, 0.5], [[0, 0, 0], [1, 1, 1]], settings.sharpness);
    }
    const position = settings.mode === 'SHARP'
      ? worldPoint(point.map((value, axis) => f32([cell.i, cell.j, cell.k][axis] + value)))
      : worldPoint(point);
    vertexByCell.set(cell.index, result.addVert(position));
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
  if (!closed) patch(result, settings);
  return removeDisconnected(pruneUnusedVertices(result), settings);
}

function pruneUnusedVertices(mesh) {
  const used = new Set([...mesh.faces.values()].flat());
  if (used.size === mesh.verts.size) return mesh;
  const result = new Mesh();
  result.object = mesh.object;
  result.transform = mesh.transform;
  const remap = new Map([...used].map(index => [index, result.addVert(mesh.verts.get(index))]));
  for (const [faceId, face] of mesh.faces) {
    const child = result.addFace(face.map(index => remap.get(index)));
    if (mesh.smoothFaces.has(faceId)) result.setFaceSmooth(child, true);
  }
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
