import { Mesh } from '../mesh.js';
import { flushSelection } from './select.js';

const copy = base => Object.assign(new Mesh(), structuredClone(base));

function facePath(mesh, face, from, to) {
  const cycle = mesh.faces.get(face), a = cycle.indexOf(from), b = cycle.indexOf(to);
  if (a < 0 || b < 0 || a === b) return null;
  const path = [from];
  for (let i = (a + 1) % cycle.length; i !== b; i = (i + 1) % cycle.length) {
    if (path.length > cycle.length) return null;
    path.push(cycle[i]);
  }
  path.push(to);
  return path;
}

function connectPair(mesh, a, b) {
  if (a === b || mesh.edgeBetween(a, b) !== undefined) return false;
  const face = [...mesh.faces].find(([, cycle]) => cycle.includes(a) && cycle.includes(b));
  if (!face) return false;
  const [faceId] = face, first = facePath(mesh, faceId, a, b), second = facePath(mesh, faceId, b, a);
  if (!first || !second || first.length < 3 || second.length < 3) return false;
  const material = mesh.materialIndices.get(faceId) ?? 0;
  const smooth = mesh.smoothFaces.has(faceId);
  mesh.removeFace(faceId);
  const f1 = mesh.addFace(first, material), f2 = mesh.addFace(second, material);
  if (smooth) { mesh.smoothFaces.add(f1); mesh.smoothFaces.add(f2); }
  return [f1, f2];
}

function shortestExistingPath(mesh, start, end) {
  const queue = [start], previous = new Map([[start, null]]);
  for (let head = 0; head < queue.length; head++) {
    const vertex = queue[head];
    if (vertex === end) break;
    for (const edge of mesh.vertexEdges.get(vertex) ?? []) {
      const [a, b] = mesh.edges.get(edge), next = a === vertex ? b : a;
      if (previous.has(next)) continue;
      previous.set(next, vertex); queue.push(next);
    }
  }
  if (!previous.has(end)) return [];
  const path = [];
  for (let vertex = end; vertex !== null; vertex = previous.get(vertex)) path.push(vertex);
  return path.reverse();
}

export function vertConnect(base) {
  const mesh = copy(base), selected = [...mesh.selection.verts];
  for (let i = 0; i < selected.length; i++) for (let j = i + 1; j < selected.length; j++) {
    if (mesh.edgeBetween(selected[i], selected[j]) !== undefined) continue;
    connectPair(mesh, selected[i], selected[j]);
  }
  mesh.selection = flushSelection(mesh, { verts: new Set(selected), edges: new Set(), faces: new Set() }, 'VERT');
  return mesh;
}

export function vertConnectPath(base) {
  const mesh = copy(base), order = [...mesh.selection.verts], pathVerts = new Set(order);
  for (let i = 0; i < order.length - 1; i++) {
    const [a, b] = [order[i], order[i + 1]];
    if (!mesh.edgeBetween(a, b) && ![...mesh.faces.values()].some(cycle => cycle.includes(a) && cycle.includes(b))) {
      for (const vertex of shortestExistingPath(mesh, a, b)) pathVerts.add(vertex);
    }
    connectPair(mesh, a, b);
  }
  mesh.selection = flushSelection(mesh, { verts: pathVerts, edges: new Set(), faces: new Set() }, 'VERT');
  return mesh;
}

function remapVertices(base, representative, positions, selectedFaces = null) {
  const result = new Mesh(), map = new Map();
  result.object = base.object; result.transform = base.transform;
  const outputByRepresentative = new Map();
  for (const [id, point] of base.verts) {
    const rep = representative.get(id) ?? id;
    if (!outputByRepresentative.has(rep)) {
      outputByRepresentative.set(rep, result.addVert(positions.get(rep) ?? point));
    }
    map.set(id, outputByRepresentative.get(rep));
  }
  const faceMap = new Map();
  for (const [face, cycle] of base.faces) {
    const mapped = cycle.map(vertex => map.get(vertex)).filter((vertex, i, values) => vertex !== values[(i + values.length - 1) % values.length]);
    if (mapped.length < 3 || new Set(mapped).size !== mapped.length) continue;
    const next = result.addFace(mapped, base.materialIndices.get(face) ?? 0);
    if (base.smoothFaces.has(face)) result.smoothFaces.add(next);
    faceMap.set(face, next);
  }
  for (const [edge, [a, b]] of base.edges) {
    const na = map.get(a), nb = map.get(b);
    if (na === nb || result.edgeBetween(na, nb) !== undefined) continue;
    if (!base.facesOfEdge(edge).size) result.addEdge(na, nb);
  }
  result.selection = { verts: new Set(), edges: new Set(), faces: new Set() };
  for (const vertex of base.selection.verts) if (map.has(vertex)) result.selection.verts.add(map.get(vertex));
  for (const edge of base.selection.edges) {
    const endpoints = base.edges.get(edge)?.map(vertex => map.get(vertex));
    if (!endpoints || endpoints[0] === endpoints[1]) continue;
    const mapped = result.edgeBetween(...endpoints);
    if (mapped !== undefined) result.selection.edges.add(mapped);
  }
  for (const face of base.selection.faces) if (faceMap.has(face)) result.selection.faces.add(faceMap.get(face));
  if (selectedFaces) result.selection.faces = new Set(selectedFaces.map(face => faceMap.get(face)).filter(id => id !== undefined));
  return result;
}

export function edgeCollapse(base) {
  const selected = [...base.selection.edges].filter(edge => base.edges.has(edge));
  if (!selected.length) return copy(base);
  const representative = new Map(), positions = new Map();
  for (const edge of selected) {
    const [a, b] = base.edges.get(edge), keep = Math.min(a, b), drop = Math.max(a, b);
    const pa = base.verts.get(a), pb = base.verts.get(b);
    representative.set(drop, keep);
    positions.set(keep, pa.map((value, axis) => (value + pb[axis]) / 2));
  }
  for (const [vertex, parent] of representative) {
    representative.set(vertex, representative.get(parent) ?? parent);
  }
  return remapVertices(base, representative, positions);
}

export function dissolveDegenerate(base, { threshold = 9.999999747378752e-5 } = {}) {
  if (!Number.isFinite(threshold) || threshold < 0) throw new RangeError('Invalid degenerate threshold');
  const representative = new Map(), positions = new Map();
  const candidates = [...base.edges].filter(([edge, [a, b]]) =>
    Math.hypot(...base.verts.get(a).map((value, axis) => value - base.verts.get(b)[axis])) <= threshold &&
    (!base.selection.verts.size && !base.selection.edges.size || base.selection.edges.has(edge) ||
      (base.selection.verts.has(a) && base.selection.verts.has(b))));
  for (const [edge, [a, b]] of candidates) {
    const keep = Math.min(a, b), drop = Math.max(a, b), pa = base.verts.get(a), pb = base.verts.get(b);
    representative.set(drop, keep);
    positions.set(keep, pa.map((value, axis) => (value + pb[axis]) / 2));
  }
  for (const [vertex, parent] of representative) representative.set(vertex, representative.get(parent) ?? parent);
  return remapVertices(base, representative, positions);
}

const dot = (a, b) => a.reduce((sum, value, axis) => sum + value * b[axis], 0);
const normalize = vector => { const length = Math.hypot(...vector); return length ? vector.map(value => value / length) : [0, 0, 1]; };

function facePlane(points) {
  const center = [0, 1, 2].map(axis => points.reduce((sum, point) => sum + point[axis], 0) / points.length);
  const normal = [0, 0, 0];
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[(i + 1) % points.length];
    normal[0] += (a[1] - b[1]) * (a[2] + b[2]);
    normal[1] += (a[2] - b[2]) * (a[0] + b[0]);
    normal[2] += (a[0] - b[0]) * (a[1] + b[1]);
  }
  return { center, normal: normalize(normal) };
}

export function faceMakePlanar(base, { factor = 1, repeat = 1 } = {}) {
  if (!Number.isFinite(factor) || !Number.isInteger(repeat) || repeat < 1) throw new RangeError('Invalid Make Planar settings');
  const mesh = copy(base), selected = [...mesh.selection.faces];
  // Repeats use a local projected copy per face to recalculate its plane;
  // shared mesh vertices receive the average proposal from their selected faces.
  const localFaces = selected.map(face => (mesh.faces.get(face) ?? []).map(vertex =>
    Array.from(mesh.verts.get(vertex) ?? [0, 0, 0])));
  for (let iteration = 0; iteration < repeat; iteration++) {
    const sums = new Map(), counts = new Map(), nextLocalFaces = [];
    for (const [faceIndex, face] of selected.entries()) {
      const cycle = mesh.faces.get(face);
      if (!cycle || cycle.length < 3) continue;
      const plane = facePlane(localFaces[faceIndex]);
      const localResult = [];
      for (const [vertexIndex, vertex] of cycle.entries()) {
        const localPoint = localFaces[faceIndex][vertexIndex];
        const localDistance = dot(localPoint.map((value, axis) => value - plane.center[axis]), plane.normal);
        localResult.push(localPoint.map((value, axis) =>
          value - plane.normal[axis] * localDistance * factor));
        const point = mesh.verts.get(vertex);
        const distance = dot(point.map((value, axis) => value - plane.center[axis]), plane.normal);
        const projected = point.map((value, axis) => value - plane.normal[axis] * distance * factor);
        const sum = sums.get(vertex) ?? [0, 0, 0];
        for (let axis = 0; axis < 3; axis++) sum[axis] += projected[axis];
        sums.set(vertex, sum); counts.set(vertex, (counts.get(vertex) ?? 0) + 1);
      }
      nextLocalFaces[faceIndex] = localResult;
    }
    for (const [vertex, sum] of sums) {
      mesh.verts.set(vertex, new Float64Array(sum.map(value => value / counts.get(vertex))));
    }
    for (const [faceIndex, points] of nextLocalFaces.entries()) if (points) localFaces[faceIndex] = points;
  }
  return mesh;
}
