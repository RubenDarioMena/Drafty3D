import { Mesh } from '../mesh.js';

export const arrayDefaults = Object.freeze({ count: 2, factor_x: 1, factor_y: 0, factor_z: 0 });

// Fixed count, relative offset, no merging. Dimensions are in object space.
export function evaluateArray(mesh, { count, factor_x, factor_y, factor_z }) {
  if (!Number.isSafeInteger(count) || count < 1) throw new RangeError('Invalid Array count');
  const result = new Mesh();
  result.object = mesh.object;
  result.transform = mesh.transform;
  if (!mesh.verts.size) return result;
  const min = [Infinity, Infinity, Infinity], max = min.map(() => -Infinity);
  for (const point of mesh.verts.values()) {
    point.forEach((v, i) => {
      min[i] = Math.min(min[i], v);
      max[i] = Math.max(max[i], v);
    });
  }
  const offset = [factor_x, factor_y, factor_z].map((factor, i) => factor * (max[i] - min[i]));
  for (let copy = 0; copy < count; copy++) {
    const ids = new Map();
    for (const [id, point] of mesh.verts) {
      const output = result.addVert(point.map((v, i) => v + copy * offset[i]));
      ids.set(id, output);
      if (mesh.selection.verts.has(id)) result.selection.verts.add(output);
    }
    for (const [id, [a, b]] of mesh.edges) {
      const output = result.addEdge(ids.get(a), ids.get(b));
      if (mesh.selection.edges.has(id)) result.selection.edges.add(output);
    }
    for (const [faceId, face] of mesh.faces) {
      const outputFace = result.addFace(face.map(id => ids.get(id)), mesh.materialIndices.get(faceId) ?? 0);
      if (mesh.selection.faces.has(faceId)) result.selection.faces.add(outputFace);
      if (mesh.smoothFaces.has(faceId)) result.smoothFaces.add(outputFace);
    }
  }
  return result;
}
