import { Mesh } from '../mesh.js';

export const mirrorDefaults = Object.freeze({
  axis_x: true, axis_y: false, axis_z: false, merge: true, merge_distance: 0.001,
});

function reflect(mesh, axis, { merge, merge_distance }) {
  const result = new Mesh();
  result.object = mesh.object;
  result.transform = mesh.transform;
  const original = new Map(), reflected = new Map();
  for (const [id, point] of mesh.verts) {
    const p = Array.from(point);
    // Blender measures the distance between a vertex and its reflected partner.
    const weld = merge && 2 * Math.abs(p[axis]) <= merge_distance;
    if (weld) p[axis] = 0;
    original.set(id, result.addVert(p));
    p[axis] *= -1;
    reflected.set(id, weld ? original.get(id) : result.addVert(p));
  }
  for (const [a, b] of mesh.edges.values()) {
    result.addEdge(original.get(a), original.get(b));
    result.addEdge(reflected.get(a), reflected.get(b));
  }
  for (const [faceId, face] of mesh.faces) {
    const normalFace = result.addFace(face.map(id => original.get(id)), mesh.materialIndices.get(faceId) ?? 0);
    if (mesh.smoothFaces.has(faceId)) result.smoothFaces.add(normalFace);
    if (face.some(id => reflected.get(id) !== original.get(id))) {
      const reflectedFace = result.addFace(face.map(id => reflected.get(id)).reverse(), mesh.materialIndices.get(faceId) ?? 0);
      if (mesh.smoothFaces.has(faceId)) result.smoothFaces.add(reflectedFace);
    }
  }
  return result;
}

export function evaluateMirror(mesh, settings) {
  for (const [axis, enabled] of [settings.axis_x, settings.axis_y, settings.axis_z].entries()) {
    if (enabled) mesh = reflect(mesh, axis, settings);
  }
  return mesh;
}
