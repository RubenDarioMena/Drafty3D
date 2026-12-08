import { vertexGroupInfluence } from './influence.js';

export const maskDefaults = Object.freeze({ mode: 'VERTEX_GROUP', vertex_group: '', invert_vertex_group: false, threshold: 0 });

export function evaluateMask(mesh, settings) {
  const { mode, vertex_group, invert_vertex_group, threshold } = { ...maskDefaults, ...settings };
  if (mode !== 'VERTEX_GROUP' || typeof invert_vertex_group !== 'boolean' || !Number.isFinite(threshold) ||
      threshold < 0 || threshold > 1) throw new RangeError('Invalid Mask settings');
  const removed = new Set([...mesh.verts.keys()].filter(id => {
    const weight = vertexGroupInfluence(mesh, id, vertex_group, false);
    return invert_vertex_group ? weight > threshold : weight <= threshold;
  }));
  if (!removed.size) return mesh;

  const result = Object.assign(Object.create(Object.getPrototypeOf(mesh)), structuredClone(mesh));
  for (const [id, face] of [...result.faces]) if (face.some(vertex => removed.has(vertex))) result.removeFace(id);
  for (const [id, [a, b]] of [...result.edges]) {
    if (removed.has(a) || removed.has(b)) {
      if (result.facesOfEdge(id).size) throw new Error('Mask left a face on a removed vertex');
      result.removeEdge(id);
    }
  }
  for (const vertex of removed) if (result.verts.has(vertex)) result.removeVert(vertex);
  return result;
}
