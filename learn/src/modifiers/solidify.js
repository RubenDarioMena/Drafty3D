import { Mesh, copyVertexGroupWeightsTo, edgeKey } from '../mesh.js';
import { faceNormal, unit } from '../ops/geometry.js';
import { vertexGroupInfluence } from './influence.js';

export const solidifyDefaults = Object.freeze({ thickness: 0.01, offset: -1, rim_fill: true,
  vertex_group: '', invert_vertex_group: false, thickness_vertex_group: 0 });

export function evaluateSolidify(mesh, settings, _frame, context = {}, isFinalModifier = false) {
  const { thickness, offset, rim_fill, vertex_group, invert_vertex_group, thickness_vertex_group } = { ...solidifyDefaults, ...settings };
  if (![thickness, offset, thickness_vertex_group].every(Number.isFinite) || typeof rim_fill !== 'boolean' ||
      typeof invert_vertex_group !== 'boolean') throw new RangeError('Invalid Solidify settings');
  // Flat final display does not consume the generated edge adjacency or vertex groups.
  const displayOnly = context.displayOnly && isFinalModifier && !mesh.smoothFaces.size && !mesh.customNormals.size;
  // Blender's simple extrusion uses corner-angle weighted vertex normals.
  let maximumId = -1;
  let denseIds = true;
  for (const id of mesh.verts.keys()) {
    if (!Number.isSafeInteger(id) || id < 0) denseIds = false;
    else if (id > maximumId) maximumId = id;
  }
  denseIds &&= maximumId + 1 === mesh.verts.size;
  const normals = denseIds ? new Float64Array((maximumId + 1) * 3)
    : new Map(Array.from(mesh.verts.keys(), id => [id, [0, 0, 0]]));
  for (const [id, face] of mesh.faces) {
    const normal = faceNormal(mesh, id);
    face.forEach((v, i) => {
      const point = mesh.verts.get(v);
      const previous = mesh.verts.get(face[(i + face.length - 1) % face.length]);
      const following = mesh.verts.get(face[(i + 1) % face.length]);
      let px = previous[0] - point[0], py = previous[1] - point[1], pz = previous[2] - point[2];
      let nx = following[0] - point[0], ny = following[1] - point[1], nz = following[2] - point[2];
      let length = Math.hypot(px, py, pz);
      if (length) { px /= length; py /= length; pz /= length; } else { px = py = pz = 0; }
      length = Math.hypot(nx, ny, nz);
      if (length) { nx /= length; ny /= length; nz /= length; } else { nx = ny = nz = 0; }
      const dot = ((0 + px * nx) + py * ny) + pz * nz;
      const angle = Math.acos(Math.max(-1, Math.min(1, dot)));
      if (denseIds) {
        const offset = v * 3;
        normals[offset] += angle * normal[0];
        normals[offset + 1] += angle * normal[1];
        normals[offset + 2] += angle * normal[2];
      } else {
        const sum = normals.get(v);
        normal.forEach((x, j) => { sum[j] += angle * x; });
      }
    });
  }

  if (denseIds) for (const id of mesh.verts.keys()) {
    const offset = id * 3;
    const length = Math.hypot(normals[offset], normals[offset + 1], normals[offset + 2]);
    if (length > 1e-20) {
      normals[offset] /= length; normals[offset + 1] /= length; normals[offset + 2] /= length;
    } else normals[offset] = normals[offset + 1] = normals[offset + 2] = 0;
  }

  const result = new Mesh();
  result.object = mesh.object;
  result.transform = mesh.transform;
  result.vertexGroups = [...(mesh.vertexGroups ?? [])];
  result.activeVertexGroupIndex = mesh.activeVertexGroupIndex ?? 0;
  const addDisplayFace = (cycle, materialIndex) => {
    const id = result.nextId.faces++;
    result.faces.set(id, cycle);
    if (materialIndex || result.materialIndicesExplicit) result.materialIndices.set(id, materialIndex);
    return id;
  };
  const layers = [1, -1].map(side => {
    const ids = new Map();
    for (const [id, p] of mesh.verts) {
      const vectorOffset = id * 3;
      const normal = denseIds ? normals.subarray(vectorOffset, vectorOffset + 3) : unit(normals.get(id));
      const groupWeight = vertexGroupInfluence(mesh, id, vertex_group, invert_vertex_group);
      const thicknessFactor = groupWeight + (1 - groupWeight) * Math.max(0, Math.min(1, thickness_vertex_group));
      const distance = thickness * (offset + side) / 2 * thicknessFactor;
      const point = p.map((x, j) => x + distance * normal[j]);
      const copy = displayOnly ? result.nextId.verts++ : result.addVert(point);
      if (displayOnly) result.verts.set(copy, new Float64Array(point));
      ids.set(id, copy);
      if (!displayOnly && mesh.vertexGroups.length) copyVertexGroupWeightsTo(mesh, id, result, copy);
    }
    if (!displayOnly) {
      for (const [a, b] of mesh.edges.values()) result.addEdge(ids.get(a), ids.get(b));
    }
    for (const [faceId, face] of mesh.faces) {
      const cycle = face.map(id => ids.get(id));
      const outputCycle = side === 1 ? cycle : cycle.reverse();
      let outputFace;
      const materialIndex = mesh.materialIndices.get(faceId) ?? 0;
      if (displayOnly) {
        outputFace = addDisplayFace(outputCycle, materialIndex);
      } else {
        outputFace = result.addFaceGenerated(outputCycle, materialIndex);
      }
      if (mesh.smoothFaces.has(faceId)) result.smoothFaces.add(outputFace);
    }
    return ids;
  });
  if (rim_fill) {
    const [outer, inner] = layers;
    for (const [faceId, face] of mesh.faces) {
      face.forEach((a, i) => {
        const b = face[(i + 1) % face.length];
        const boundary = mesh.displayEdgeCounts
          ? mesh.displayEdgeCounts.get(edgeKey(a, b)) === 1
          : mesh.facesOfEdge(mesh.edgeBetween(a, b)).size === 1;
        if (boundary) {
          const cycle = [outer.get(b), outer.get(a), inner.get(a), inner.get(b)];
          const outputFace = displayOnly
            ? addDisplayFace(cycle, mesh.materialIndices.get(faceId) ?? 0)
            : result.addFaceGenerated(cycle, mesh.materialIndices.get(faceId) ?? 0);
          if (mesh.smoothFaces.has(faceId)) result.smoothFaces.add(outputFace);
        }
      });
    }
  }
  return result;
}
