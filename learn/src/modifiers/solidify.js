import { Mesh, copyVertexGroupWeightsTo, edgeKey } from '../mesh.js';
import { faceNormal, unit } from '../ops/geometry.js';
import { vertexGroupInfluence } from './influence.js';

const solidifyData = new WeakMap();

function makeVertexLayer(dense, maximumId) {
  return dense ? { dense: true, positions: new Uint32Array(maximumId + 1) }
    : { dense: false, positions: new Map() };
}

function getLayerVertex(layer, id) {
  return layer.dense ? layer.positions[id] : layer.positions.get(id);
}

function setLayerVertex(layer, id, outputId) {
  if (layer.dense) layer.positions[id] = outputId;
  else layer.positions.set(id, outputId);
}

export const solidifyDefaults = Object.freeze({ thickness: 0.01, offset: -1, rim_fill: true,
  vertex_group: '', invert_vertex_group: false, thickness_vertex_group: 0 });

export function transferSolidifyEvaluationData(from, to) {
  const evaluationData = solidifyData.get(from);
  if (!evaluationData) return false;
  solidifyData.set(to, evaluationData);
  return true;
}

export function solidifyEvaluationBytes(mesh) {
  const data = solidifyData.get(mesh);
  return data?.bytes ?? 0;
}

export function clearSolidifyEvaluationData(mesh) {
  const bytes = solidifyEvaluationBytes(mesh);
  solidifyData.delete(mesh);
  return bytes;
}

export function evaluateSolidify(mesh, settings, _frame, context = {}, isFinalModifier = false) {
  const { thickness, offset, rim_fill, vertex_group, invert_vertex_group, thickness_vertex_group } = { ...solidifyDefaults, ...settings };
  if (![thickness, offset, thickness_vertex_group].every(Number.isFinite) || typeof rim_fill !== 'boolean' ||
      typeof invert_vertex_group !== 'boolean') throw new RangeError('Invalid Solidify settings');
  const canUseDisplayOutput = context.displayOnly && !mesh.smoothFaces.size && !mesh.customNormals.size;
  const dropConnectivity = canUseDisplayOutput && context.dropCapabilities?.includes('connectivity');
  const dropBoundaryCounts = canUseDisplayOutput && context.dropCapabilities?.includes('edgeBoundaryCounts');
  const dropVertexAttributes = canUseDisplayOutput && context.dropCapabilities?.includes('vertexAttributes');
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
  if (dropConnectivity && !dropBoundaryCounts) result.displayEdgeCounts = new Map();
  result.vertexGroups = dropVertexAttributes ? [] : [...(mesh.vertexGroups ?? [])];
  result.activeVertexGroupIndex = dropVertexAttributes ? 0 : mesh.activeVertexGroupIndex ?? 0;
  const addDisplayFace = (cycle, materialIndex) => {
    const id = result.nextId.faces++;
    result.faces.set(id, cycle);
    if (materialIndex || result.materialIndicesExplicit) result.materialIndices.set(id, materialIndex);
    if (result.displayEdgeCounts) for (let index = 0; index < cycle.length; index++) {
      const key = edgeKey(cycle[index], cycle[(index + 1) % cycle.length]);
      result.displayEdgeCounts.set(key, (result.displayEdgeCounts.get(key) ?? 0) + 1);
    }
    return id;
  };
  const layers = [1, -1].map(side => {
    const ids = makeVertexLayer(denseIds, maximumId);
    for (const [id, p] of mesh.verts) {
      const vectorOffset = id * 3;
      const normal = denseIds ? normals.subarray(vectorOffset, vectorOffset + 3) : unit(normals.get(id));
      const groupWeight = vertexGroupInfluence(mesh, id, vertex_group, invert_vertex_group);
      const thicknessFactor = groupWeight + (1 - groupWeight) * Math.max(0, Math.min(1, thickness_vertex_group));
      const distance = thickness * (offset + side) / 2 * thicknessFactor;
      const point = p.map((x, j) => x + distance * normal[j]);
      const copy = dropConnectivity ? result.nextId.verts++ : result.addVert(point);
      if (dropConnectivity) result.verts.set(copy, new Float64Array(point));
      setLayerVertex(ids, id, copy);
      if (!dropVertexAttributes && mesh.vertexGroups.length) copyVertexGroupWeightsTo(mesh, id, result, copy);
    }
    if (!dropConnectivity) {
      for (const [a, b] of mesh.edges.values()) result.addEdge(getLayerVertex(ids, a), getLayerVertex(ids, b));
    }
    for (const [faceId, face] of mesh.faces) {
      const cycle = face.map(id => getLayerVertex(ids, id));
      const outputCycle = side === 1 ? cycle : cycle.reverse();
      let outputFace;
      const materialIndex = mesh.materialIndices.get(faceId) ?? 0;
      if (dropConnectivity) {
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
          const cycle = [getLayerVertex(outer, b), getLayerVertex(outer, a),
            getLayerVertex(inner, a), getLayerVertex(inner, b)];
          const outputFace = dropConnectivity
            ? addDisplayFace(cycle, mesh.materialIndices.get(faceId) ?? 0)
            : result.addFaceGenerated(cycle, mesh.materialIndices.get(faceId) ?? 0);
          if (mesh.smoothFaces.has(faceId)) result.smoothFaces.add(outputFace);
        }
      });
    }
  }
  if (context.retainIncrementalState) {
    const vertexFaces = new Map(Array.from(mesh.verts.keys(), id => [id, []]));
    let faceCorners = 0;
    for (const [faceId, face] of mesh.faces) for (const vertex of face) {
      vertexFaces.get(vertex)?.push(faceId);
      faceCorners++;
    }
    // Keep an estimate for the two layer tables, the vertex-to-face map and its
    // arrays. This sidecar counts against the modifier cache just like Smooth's
    // coordinate snapshots do.
    const bytes = layers.reduce((total, layer) => total + (layer.dense
      ? layer.positions.byteLength : layer.positions.size * 40), 0) +
      vertexFaces.size * 64 + faceCorners * 8;
    solidifyData.set(result, { layers, vertexFaces, bytes });
  }
  return result;
}

// Solidify's output topology is stable while its input coordinates move. Only
// vertices in faces touched by the input change can acquire a new corner
// normal; update those vertices on both generated layers and keep the cached
// face and edge layout intact.
export function updateSolidifyPositions(input, output, settings, dirtyVertices, dirtyRegion = null) {
  const data = solidifyData.get(output);
  if (!data) return null;
  const { thickness, offset, vertex_group, invert_vertex_group, thickness_vertex_group } =
    { ...solidifyDefaults, ...settings };
  const affected = dirtyRegion ?? solidifyDirtyVertices(input, output, dirtyVertices);
  if (!affected) return null;
  const normals = new Map();
  for (const vertex of affected) {
    let x = 0, y = 0, z = 0;
    for (const faceId of data.vertexFaces.get(vertex) ?? []) {
      const face = input.faces.get(faceId);
      const normal = faceNormal(input, faceId);
      const index = face.indexOf(vertex), point = input.verts.get(vertex);
      const previous = input.verts.get(face[(index + face.length - 1) % face.length]);
      const following = input.verts.get(face[(index + 1) % face.length]);
      let px = previous[0] - point[0], py = previous[1] - point[1], pz = previous[2] - point[2];
      let nx = following[0] - point[0], ny = following[1] - point[1], nz = following[2] - point[2];
      let length = Math.hypot(px, py, pz);
      if (length) { px /= length; py /= length; pz /= length; } else { px = py = pz = 0; }
      length = Math.hypot(nx, ny, nz);
      if (length) { nx /= length; ny /= length; nz /= length; } else { nx = ny = nz = 0; }
      const dot = ((0 + px * nx) + py * ny) + pz * nz;
      const angle = Math.acos(Math.max(-1, Math.min(1, dot)));
      x += angle * normal[0]; y += angle * normal[1]; z += angle * normal[2];
    }
    const length = Math.hypot(x, y, z);
    normals.set(vertex, length > 1e-20 ? [x / length, y / length, z / length] : [0, 0, 0]);
  }
  const outputVertices = new Set();
  for (const vertex of affected) {
    const point = input.verts.get(vertex), normal = normals.get(vertex) ?? [0, 0, 0];
    const groupWeight = vertexGroupInfluence(input, vertex, vertex_group, invert_vertex_group);
    const thicknessFactor = groupWeight + (1 - groupWeight) * Math.max(0, Math.min(1, thickness_vertex_group));
    for (const [index, side] of [1, -1].entries()) {
      const id = getLayerVertex(data.layers[index], vertex);
      const distance = thickness * (offset + side) / 2 * thicknessFactor;
      output.verts.get(id)?.set(point.map((value, axis) => value + distance * normal[axis]));
      outputVertices.add(id);
    }
  }
  return { mesh: output, dirtyVertices: outputVertices };
}

// A changed corner changes the normal of every incident face, then changes the
// angle-weighted normal of every vertex on those faces. N-gon vertices can be
// in this neighborhood without sharing an edge, so use face incidence rather
// than a graph edge ring.
export function solidifyDirtyVertices(input, output, dirtyVertices) {
  const data = solidifyData.get(output);
  if (!data) return null;
  const changedFaces = new Set();
  for (const vertex of dirtyVertices) for (const face of data.vertexFaces.get(vertex) ?? []) changedFaces.add(face);
  const affected = new Set(dirtyVertices);
  for (const faceId of changedFaces) for (const vertex of input.faces.get(faceId) ?? []) affected.add(vertex);
  return affected;
}
