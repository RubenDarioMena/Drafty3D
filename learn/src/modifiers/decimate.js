import { Mesh } from '../mesh.js';
import { faceNormal } from '../ops/geometry.js';

export const decimateDefaults = Object.freeze({
  decimate_type: 'COLLAPSE',
  ratio: 0.5,
  use_collapse_triangulate: false,
  angle_limit: Math.PI / 36,
  delimit: [],
  iterations: 2,
});

const dot = (a, b) => a.reduce((sum, value, axis) => sum + value * b[axis], 0);
const subtract = (a, b) => a.map((value, axis) => value - b[axis]);

function facePlane(mesh, faceId) {
  const cycle = mesh.faces.get(faceId);
  const normal = faceNormal(mesh, faceId);
  const origin = mesh.verts.get(cycle[0]);
  let area = 0;
  for (let i = 1; i < cycle.length - 1; i++) {
    const a = subtract(mesh.verts.get(cycle[i]), origin);
    const b = subtract(mesh.verts.get(cycle[i + 1]), origin);
    const cross = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    area += Math.hypot(...cross) / 2;
  }
  return { plane: [...normal, -dot(normal, origin)], weight: area };
}

function faceTriangleCount(mesh) {
  let count = 0;
  for (const cycle of mesh.faces.values()) count += Math.max(0, cycle.length - 2);
  return count;
}

function quadricAdd(quadric, plane, weight) {
  for (let row = 0; row < 4; row++) {
    for (let column = 0; column < 4; column++) quadric[row][column] += weight * plane[row] * plane[column];
  }
}

function quadricCost(quadric, point) {
  const vector = [...point, 1];
  let cost = 0;
  for (let row = 0; row < 4; row++) {
    for (let column = 0; column < 4; column++) cost += vector[row] * quadric[row][column] * vector[column];
  }
  return Math.max(0, cost);
}

function solve3(matrix, right) {
  const rows = matrix.map((row, index) => [...row, right[index]]);
  for (let column = 0; column < 3; column++) {
    let pivot = column;
    for (let row = column + 1; row < 3; row++) {
      if (Math.abs(rows[row][column]) > Math.abs(rows[pivot][column])) pivot = row;
    }
    if (Math.abs(rows[pivot][column]) < 1e-12) return null;
    [rows[column], rows[pivot]] = [rows[pivot], rows[column]];
    const divisor = rows[column][column];
    for (let entry = column; entry < 4; entry++) rows[column][entry] /= divisor;
    for (let row = 0; row < 3; row++) {
      if (row === column) continue;
      const factor = rows[row][column];
      for (let entry = column; entry < 4; entry++) rows[row][entry] -= factor * rows[column][entry];
    }
  }
  return rows.map(row => row[3]);
}

function collapseQuadrics(mesh) {
  const quadrics = new Map([...mesh.verts.keys()].map(vertex => [vertex, Array.from({ length: 4 }, () => [0, 0, 0, 0])]));
  for (const face of mesh.faces.keys()) {
    const { plane, weight } = facePlane(mesh, face);
    for (const vertex of mesh.faces.get(face)) quadricAdd(quadrics.get(vertex), plane, weight);
  }
  return quadrics;
}

function collapseCandidate(mesh, a, b, quadrics) {
  const qa = quadrics.get(a), qb = quadrics.get(b);
  const combined = Array.from({ length: 4 }, (_, row) => Array.from({ length: 4 }, (_, column) => qa[row][column] + qb[row][column]));
  const optimum = solve3(combined.slice(0, 3).map(row => row.slice(0, 3)), combined.slice(0, 3).map(row => -row[3]));
  const pa = mesh.verts.get(a), pb = mesh.verts.get(b);
  const candidates = [pa, pb, pa.map((value, axis) => (value + pb[axis]) / 2)];
  if (optimum?.every(Number.isFinite)) candidates.push(optimum);
  let best = null;
  for (const point of candidates) {
    const cost = quadricCost(combined, point);
    if (!best || cost < best.cost) best = { point: Array.from(point), cost };
  }
  return best;
}

function collapseEdge(mesh, a, b, point) {
  const result = new Mesh();
  result.object = mesh.object;
  result.transform = mesh.transform;
  result.materialIndicesExplicit = mesh.materialIndicesExplicit;
  const remap = new Map();
  for (const [vertex, position] of mesh.verts) {
    if (vertex === b) continue;
    remap.set(vertex, result.addVert(vertex === a ? point : position));
  }
  const seenFaces = new Set();
  for (const [faceId, cycle] of mesh.faces) {
    const collapsed = [];
    for (const oldVertex of cycle) {
      const vertex = oldVertex === b ? a : oldVertex;
      if (!collapsed.length || collapsed.at(-1) !== vertex) collapsed.push(vertex);
    }
    if (collapsed.length > 1 && collapsed[0] === collapsed.at(-1)) collapsed.pop();
    if (collapsed.length < 3 || new Set(collapsed).size !== collapsed.length) continue;
    const remapped = collapsed.map(vertex => remap.get(vertex));
    const smallest = remapped.indexOf(Math.min(...remapped));
    const key = [...remapped.slice(smallest), ...remapped.slice(0, smallest)].join(',');
    if (seenFaces.has(key)) continue;
    seenFaces.add(key);
    result.addFace(remapped, mesh.materialIndices.get(faceId) ?? 0);
  }
  for (const [edgeId, [x, y]] of mesh.edges) {
    if (mesh.facesOfEdge(edgeId).size) continue;
    const start = x === b ? a : x, end = y === b ? a : y;
    if (start !== end) result.addEdge(remap.get(start), remap.get(end));
  }
  return result;
}

function collapsedTriangleCount(mesh, a, b) {
  let triangles = 0;
  for (const cycle of mesh.faces.values()) {
    const collapsed = [];
    for (const oldVertex of cycle) {
      const vertex = oldVertex === b ? a : oldVertex;
      if (!collapsed.length || collapsed.at(-1) !== vertex) collapsed.push(vertex);
    }
    if (collapsed.length > 1 && collapsed[0] === collapsed.at(-1)) collapsed.pop();
    if (new Set(collapsed).size >= 3) triangles += Math.max(0, collapsed.length - 2);
  }
  return triangles;
}

function decimateCollapse(mesh, ratio) {
  const target = Math.floor(faceTriangleCount(mesh) * ratio + 1e-9);
  let result = mesh;
  while (faceTriangleCount(result) > target) {
    const quadrics = collapseQuadrics(result);
    let best = null;
    for (const [edge, [a, b]] of result.edges) {
      if (!result.facesOfEdge(edge).size) continue;
      if (collapsedTriangleCount(result, a, b) < target) continue;
      const candidate = collapseCandidate(result, a, b, quadrics);
      if (!best || candidate.cost < best.cost - 1e-12) best = { a, b, ...candidate, edge };
    }
    if (!best) break;
    result = collapseEdge(result, best.a, best.b, best.point);
  }
  return result;
}

function joinFaces(mesh, angle_limit) {
  const join = new Map();
  for (const [edge, faces] of mesh.edgeFaces) {
    if (faces.size !== 2) continue;
    const [a, b] = [...faces];
    const na = faceNormal(mesh, a), nb = faceNormal(mesh, b);
    const angle = Math.acos(Math.max(-1, Math.min(1, na.reduce((sum, value, axis) => sum + value * nb[axis], 0))));
    if (angle <= angle_limit) {
      if (!join.has(a)) join.set(a, new Set());
      if (!join.has(b)) join.set(b, new Set());
      join.get(a).add(b);
      join.get(b).add(a);
    }
  }

  const components = [];
  const unseen = new Set(mesh.faces.keys());
  while (unseen.size) {
    const start = unseen.values().next().value;
    const component = new Set([start]);
    const queue = [start];
    unseen.delete(start);
    while (queue.length) {
      for (const other of join.get(queue.pop()) ?? []) {
        if (unseen.delete(other)) {
          component.add(other);
          queue.push(other);
        }
      }
    }
    components.push(component);
  }

  const result = new Mesh();
  result.object = mesh.object;
  result.transform = mesh.transform;
  result.materialIndicesExplicit = mesh.materialIndicesExplicit;
  for (const point of mesh.verts.values()) result.addVert(point);
  const faceComponent = new Map();
  components.forEach((component, index) => component.forEach(face => faceComponent.set(face, index)));
  for (const component of components) {
    const boundary = [];
    for (const faceId of component) {
      const face = mesh.faces.get(faceId);
      face.forEach((a, i) => {
        const b = face[(i + 1) % face.length];
        const edge = mesh.edgeBetween(a, b);
        const around = [...mesh.facesOfEdge(edge)];
        if (around.length !== 2 || faceComponent.get(around.find(id => id !== faceId)) !== faceComponent.get(faceId)) {
          boundary.push([a, b]);
        }
      });
    }
    const outgoing = new Map(boundary.map(([a, b]) => [a, b]));
    const cycle = [];
    if (boundary.length) {
      const start = boundary[0][0];
      let current = start;
      const seen = new Set();
      while (!seen.has(current) && outgoing.has(current)) {
        seen.add(current);
        cycle.push(current);
        current = outgoing.get(current);
      }
      if (current === start) cycle.push(start);
    }
    if (cycle.length < 4 || cycle.at(-1) !== cycle[0]) {
      // A malformed or holed region cannot be represented by a single polygon.
      for (const faceId of component) {
        const face = mesh.faces.get(faceId);
        result.addFace(face, mesh.materialIndices.get(faceId) ?? 0);
      }
    } else if (cycle.length >= 3) {
      const material = mesh.materialIndices.get(component.values().next().value) ?? 0;
      result.addFace(cycle.slice(0, -1), material);
    }
  }
  for (const [edge, [a, b]] of mesh.edges) {
    if (!mesh.facesOfEdge(edge).size) result.addEdge(a, b);
  }
  return result;
}

function unsubdivideOnce(mesh) {
  const center = [...mesh.verts.keys()].find(vertex => {
    const edges = mesh.vertexEdges.get(vertex);
    if (edges.size !== 4) return false;
    const faces = new Set([...edges].flatMap(edge => [...mesh.facesOfEdge(edge)]));
    return faces.size === 4 && [...faces].every(face => mesh.faces.get(face).length === 4);
  });
  if (center === undefined) return mesh;

  const around = new Set([...mesh.vertexEdges.get(center)].flatMap(edge => [...mesh.facesOfEdge(edge)]));
  const next = new Map();
  const triangles = [];
  for (const faceId of around) {
    const face = mesh.faces.get(faceId);
    const at = face.indexOf(center);
    const before = face[(at + face.length - 1) % face.length];
    const after = face[(at + 1) % face.length];
    next.set(after, before);
    triangles.push({ cycle: face.filter(vertex => vertex !== center), material: mesh.materialIndices.get(faceId) ?? 0 });
  }
  const centerCycle = [];
  const start = next.keys().next().value;
  let current = start;
  const seen = new Set();
  while (next.has(current) && !seen.has(current)) {
    seen.add(current);
    centerCycle.push(current);
    current = next.get(current);
  }
  if (current !== start || centerCycle.length !== 4 || triangles.some(face => face.cycle.length !== 3)) return mesh;

  const result = new Mesh();
  result.object = mesh.object;
  result.transform = mesh.transform;
  result.materialIndicesExplicit = mesh.materialIndicesExplicit;
  const remap = new Map();
  for (const [id, point] of mesh.verts) if (id !== center) remap.set(id, result.addVert(point));
  for (const [faceId, face] of mesh.faces) {
    if (around.has(faceId)) continue;
    result.addFace(face.map(id => remap.get(id)), mesh.materialIndices.get(faceId) ?? 0);
  }
  for (const face of triangles) result.addFace(face.cycle.map(id => remap.get(id)), face.material);
  const centerMaterial = triangles[0]?.material ?? 0;
  result.addFace(centerCycle.map(id => remap.get(id)), centerMaterial);
  for (const [edgeId, [a, b]] of mesh.edges) {
    if (!mesh.facesOfEdge(edgeId).size && a !== center && b !== center) result.addEdge(remap.get(a), remap.get(b));
  }
  return result;
}

export function evaluateDecimate(mesh, { decimate_type, ratio, use_collapse_triangulate, angle_limit, delimit, iterations }) {
  if (!['COLLAPSE', 'DISSOLVE', 'UNSUBDIV'].includes(decimate_type)) throw new RangeError('Invalid Decimate mode');
  if (!Number.isFinite(ratio) || ratio < 0 || ratio > 1 || typeof use_collapse_triangulate !== 'boolean' ||
      !Number.isFinite(angle_limit) || angle_limit < 0 || !Array.isArray(delimit) ||
      !Number.isInteger(iterations) || iterations < 0) throw new RangeError('Invalid Decimate settings');
  if (decimate_type === 'DISSOLVE') return joinFaces(mesh, angle_limit);
  if (decimate_type === 'UNSUBDIV') {
    let result = mesh;
    for (let iteration = 0; iteration < iterations; iteration++) result = unsubdivideOnce(result);
    return result;
  }
  return decimateCollapse(mesh, ratio);
}
