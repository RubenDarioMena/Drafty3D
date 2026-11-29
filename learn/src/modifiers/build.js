import { Mesh } from '../mesh.js';

export const buildDefaults = Object.freeze({
  frame_start: 1,
  frame_duration: 100,
  use_reverse: false,
  use_random_order: false,
  seed: 0,
});

function faceOrder(count, { use_random_order, seed }) {
  const order = Array.from({ length: count }, (_, index) => index);
  if (use_random_order) {
    // Blender's BLI_rng uses the 48-bit drand48 LCG, then shuffles every index
    // (including index 0) with a random index from the full face count.
    const clampedSeed = Math.max(1, Math.min(1048574, seed));
    let state = (BigInt(clampedSeed >>> 0) << 16n) | 0x330en;
    for (let i = order.length - 1; i >= 0; i--) {
      state = (state * 0x5deece66dn + 0xBn) & 0xffffffffffffn;
      const random = Number((state >> 17n) & 0x7fffffffn);
      const j = random % order.length;
      [order[i], order[j]] = [order[j], order[i]];
    }
  }
  return order;
}

export function evaluateBuild(mesh, settings, frame = 1) {
  const { frame_start, frame_duration, use_reverse, use_random_order, seed } = { ...buildDefaults, ...settings };
  if (![frame_start, frame_duration, frame, seed].every(Number.isFinite) || frame_duration < 0 || !Number.isInteger(seed) ||
      typeof use_reverse !== 'boolean' || typeof use_random_order !== 'boolean') throw new RangeError('Invalid Build settings');
  const faces = [...mesh.faces.values()];
  if (!faces.length) return mesh;
  const elapsed = frame - frame_start;
  const visibleCount = frame_duration === 0 ? (use_reverse ? (elapsed <= 0 ? faces.length : 0) : (elapsed >= 0 ? faces.length : 0))
    : Math.max(0, Math.min(faces.length, Math.floor((use_reverse ? frame_start + frame_duration - frame : elapsed) * faces.length / frame_duration)));
  if (!visibleCount) return new Mesh();
  if (visibleCount === faces.length && !use_random_order) return mesh;

  const order = faceOrder(faces.length, { use_random_order, seed }).slice(0, visibleCount);
  const result = new Mesh();
  result.object = mesh.object;
  result.transform = mesh.transform;
  result.materialIndicesExplicit = mesh.materialIndicesExplicit;
  const vertexMap = new Map();
  const ensureVertex = id => {
    if (!vertexMap.has(id)) vertexMap.set(id, result.addVert(mesh.verts.get(id)));
    return vertexMap.get(id);
  };
  for (const index of order) {
    const faceId = [...mesh.faces.keys()][index];
    const outputFace = result.addFace(faces[index].map(ensureVertex), mesh.materialIndices.get(faceId) ?? 0);
    if (mesh.smoothFaces.has(faceId)) result.smoothFaces.add(outputFace);
  }
  for (const [, [a, b]] of mesh.edges) {
    if (!vertexMap.has(a) || !vertexMap.has(b)) continue;
    result.addEdge(vertexMap.get(a), vertexMap.get(b));
  }
  for (const sourceEdge of mesh.sharpEdges ?? []) {
    const [a, b] = mesh.edges.get(sourceEdge) ?? [];
    if (vertexMap.has(a) && vertexMap.has(b)) result.sharpEdges.add(result.edgeBetween(vertexMap.get(a), vertexMap.get(b)));
  }
  return result;
}
