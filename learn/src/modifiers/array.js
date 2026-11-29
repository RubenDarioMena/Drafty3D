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
      ids.set(id, result.addVert(point.map((v, i) => v + copy * offset[i])));
    }
    for (const [a, b] of mesh.edges.values()) result.addEdge(ids.get(a), ids.get(b));
    for (const [faceId, face] of mesh.faces) {
      const outputFace = result.addFace(face.map(id => ids.get(id)), mesh.materialIndices.get(faceId) ?? 0);
      if (mesh.smoothFaces.has(faceId)) result.smoothFaces.add(outputFace);
    }
  }
  return result;
}
