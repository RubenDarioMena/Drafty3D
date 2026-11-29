import { Mesh, copyVertexGroupWeightsTo } from '../mesh.js';
import { faceNormal, unit } from '../ops/geometry.js';
import { vertexGroupInfluence } from './influence.js';

export const solidifyDefaults = Object.freeze({ thickness: 0.01, offset: -1, rim_fill: true,
  vertex_group: '', invert_vertex_group: false, thickness_vertex_group: 0 });

export function evaluateSolidify(mesh, settings) {
  const { thickness, offset, rim_fill, vertex_group, invert_vertex_group, thickness_vertex_group } = { ...solidifyDefaults, ...settings };
  if (![thickness, offset, thickness_vertex_group].every(Number.isFinite) || typeof rim_fill !== 'boolean' ||
      typeof invert_vertex_group !== 'boolean') throw new RangeError('Invalid Solidify settings');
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
  result.vertexGroups = [...(mesh.vertexGroups ?? [])];
  result.activeVertexGroupIndex = mesh.activeVertexGroupIndex ?? 0;
  const layers = [1, -1].map(side => {
    const ids = new Map();
    for (const [id, p] of mesh.verts) {
      const normal = unit(normals.get(id));
      const groupWeight = vertexGroupInfluence(mesh, id, vertex_group, invert_vertex_group);
      const thicknessFactor = groupWeight + (1 - groupWeight) * Math.max(0, Math.min(1, thickness_vertex_group));
      const distance = thickness * (offset + side) / 2 * thicknessFactor;
      const copy = result.addVert(p.map((x, j) => x + distance * normal[j]));
      ids.set(id, copy);
      copyVertexGroupWeightsTo(mesh, id, result, copy);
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
