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
  throw new RangeError('Decimate ' + decimate_type + ' mode is not implemented');
}
