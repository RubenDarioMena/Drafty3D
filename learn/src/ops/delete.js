import { Mesh } from '../mesh.js';

const copy = base => Object.assign(new Mesh(), structuredClone(base));

export function deleteGeometry(baseMesh, { type }) {
  if (!['VERT', 'EDGE', 'FACE', 'ONLY_FACE', 'EDGE_FACE'].includes(type)) {
    throw new RangeError('Unknown delete type');
  }
  const mesh = copy(baseMesh);
  const removeEdges = new Set();
  const removeFaces = new Set();
  const removeVerts = new Set();

  if (type === 'VERT') {
    for (const vert of mesh.selection.verts) {
      removeVerts.add(vert);
      for (const edge of mesh.vertexEdges.get(vert) ?? []) {
        removeEdges.add(edge);
        for (const face of mesh.facesOfEdge(edge)) removeFaces.add(face);
      }
    }
  } else if (type === 'EDGE' || type === 'EDGE_FACE') {
    for (const edge of mesh.selection.edges) {
      removeEdges.add(edge);
      for (const face of mesh.facesOfEdge(edge)) removeFaces.add(face);
    }
    if (type === 'EDGE_FACE') for (const face of mesh.selection.faces) removeFaces.add(face);
  } else {
    // FACE and ONLY_FACE keep the boundary edges and vertices.
    for (const face of mesh.selection.faces) removeFaces.add(face);
  }

  for (const face of removeFaces) if (mesh.faces.has(face)) mesh.removeFace(face);
  for (const edge of removeEdges) {
    if (mesh.edges.has(edge) && !mesh.facesOfEdge(edge).size) mesh.removeEdge(edge);
  }
  for (const vert of removeVerts) {
    if (mesh.verts.has(vert) && !mesh.vertexEdges.get(vert).size) mesh.removeVert(vert);
  }
  mesh.selection = { verts: new Set(), edges: new Set(), faces: new Set() };
  return mesh;
}
