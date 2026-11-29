import { Mesh } from '../mesh.js';
import { faceNormal, unit } from '../ops/geometry.js';

export const solidifyDefaults = Object.freeze({ thickness: 0.01, offset: -1, rim_fill: true });

export function evaluateSolidify(mesh, { thickness, offset, rim_fill }) {
  // Blender's simple extrusion uses corner-angle weighted vertex normals.
  const normals = new Map(Array.from(mesh.verts.keys(), id => [id, [0, 0, 0]]));
  for (const [id, face] of mesh.faces) {
    const normal = faceNormal(mesh, id);
    face.forEach((v, i) => {
      const point = mesh.verts.get(v);
      const direction = index => unit(mesh.verts.get(face[index]).map((x, j) => x - point[j]));
      const prev = direction((i + face.length - 1) % face.length);
      const next = direction((i + 1) % face.length);
      const dot = prev.reduce((sum, x, j) => sum + x * next[j], 0);
      const angle = Math.acos(Math.max(-1, Math.min(1, dot)));
      normal.forEach((x, j) => { normals.get(v)[j] += angle * x; });
    });
  }

  const result = new Mesh();
  result.object = mesh.object;
  result.transform = mesh.transform;
  const layers = [1, -1].map(side => {
    const ids = new Map();
    const distance = thickness * (offset + side) / 2;
    for (const [id, p] of mesh.verts) {
      const normal = unit(normals.get(id));
      ids.set(id, result.addVert(p.map((x, j) => x + distance * normal[j])));
    }
    for (const [a, b] of mesh.edges.values()) result.addEdge(ids.get(a), ids.get(b));
    for (const [faceId, face] of mesh.faces) {
      const cycle = face.map(id => ids.get(id));
      const outputFace = result.addFace(side === 1 ? cycle : cycle.reverse(), mesh.materialIndices.get(faceId) ?? 0);
      if (mesh.smoothFaces.has(faceId)) result.smoothFaces.add(outputFace);
    }
    return ids;
  });
  if (rim_fill) {
    const [outer, inner] = layers;
    for (const [faceId, face] of mesh.faces) {
      face.forEach((a, i) => {
        const b = face[(i + 1) % face.length];
        if (mesh.facesOfEdge(mesh.edgeBetween(a, b)).size === 1) {
          const outputFace = result.addFace([outer.get(b), outer.get(a), inner.get(a), inner.get(b)],
            mesh.materialIndices.get(faceId) ?? 0);
          if (mesh.smoothFaces.has(faceId)) result.smoothFaces.add(outputFace);
        }
      });
    }
  }
  return result;
}
