import { Mesh } from '../mesh.js';
import { faceNormal } from '../ops/geometry.js';

const dot = (a, b) => a.reduce((sum, value, axis) => sum + value * b[axis], 0);

export const edgeSplitDefaults = Object.freeze({
  split_angle: Math.PI / 6,
  use_edge_angle: true,
  use_edge_sharp: false,
});

export function evaluateEdgeSplit(mesh, { split_angle, use_edge_angle, use_edge_sharp }) {
  if (!Number.isFinite(split_angle) || split_angle < 0 || split_angle > Math.PI ||
      typeof use_edge_angle !== 'boolean' || typeof use_edge_sharp !== 'boolean') {
    throw new RangeError('Invalid Edge Split settings');
  }
  const split = new Set();
  const isSharp = edge => mesh.sharpEdges?.has(edge) || mesh.mark_sharp?.has?.(edge) ||
    mesh.mark_sharp?.[edge] === true || mesh.mark_sharp?.get?.(edge) === true;
  for (const [edge, faces] of mesh.edgeFaces) {
    if (faces.size !== 2) continue;
    if (use_edge_angle) {
      const [a, b] = [...faces];
      if (dot(faceNormal(mesh, a), faceNormal(mesh, b)) < Math.cos(split_angle)) split.add(edge);
    }
    if (use_edge_sharp && isSharp(edge)) split.add(edge);
  }
  if (!split.size) return mesh;

  const result = new Mesh();
  result.object = mesh.object;
  result.transform = mesh.transform;
  result.materialIndicesExplicit = mesh.materialIndicesExplicit;
  const faceVertex = new Map();
  const primary = new Map();

  for (const [vertex, point] of mesh.verts) {
    const incident = [...mesh.vertexEdges.get(vertex)].flatMap(edge => [...mesh.facesOfEdge(edge)]);
    const faces = [...new Set(incident)];
    if (!faces.length) {
      const id = result.addVert(point);
      primary.set(vertex, id);
      continue;
    }
    const adjacency = new Map(faces.map(face => [face, new Set()]));
    for (const edge of mesh.vertexEdges.get(vertex)) {
      if (split.has(edge)) continue;
      const around = [...mesh.facesOfEdge(edge)];
      if (around.length === 2) {
        adjacency.get(around[0]).add(around[1]);
        adjacency.get(around[1]).add(around[0]);
      }
    }
    const unseen = new Set(faces);
    let isPrimary = true;
    while (unseen.size) {
      const start = unseen.values().next().value;
      const component = new Set([start]);
      const queue = [start];
      unseen.delete(start);
      while (queue.length) {
        for (const other of adjacency.get(queue.pop())) {
          if (unseen.delete(other)) {
            component.add(other);
            queue.push(other);
          }
        }
      }
      const id = result.addVert(point);
      if (isPrimary) primary.set(vertex, id);
      isPrimary = false;
      for (const face of component) {
        if (!faceVertex.has(face)) faceVertex.set(face, new Map());
        faceVertex.get(face).set(vertex, id);
      }
    }
  }

  for (const [faceId, face] of mesh.faces) {
    const mapping = faceVertex.get(faceId);
    const outputFace = result.addFace(face.map(vertex => mapping?.get(vertex) ?? primary.get(vertex)), mesh.materialIndices.get(faceId) ?? 0);
    if (mesh.smoothFaces?.has(faceId)) result.smoothFaces.add(outputFace);
  }
  for (const [edgeId, [a, b]] of mesh.edges) {
    if (mesh.facesOfEdge(edgeId).size) continue;
    result.addEdge(primary.get(a), primary.get(b));
  }
  for (const [sourceEdge, [a, b]] of mesh.edges) {
    if (!isSharp(sourceEdge)) continue;
    const incident = [...mesh.facesOfEdge(sourceEdge)];
    const mappings = incident.length ? incident.map(face => faceVertex.get(face)) : [null];
    for (const mapping of mappings) {
      const start = mapping?.get(a) ?? primary.get(a), end = mapping?.get(b) ?? primary.get(b);
      const edge = result.edgeBetween(start, end);
      if (edge !== undefined) result.sharpEdges.add(edge);
    }
  }
  return result;
}
