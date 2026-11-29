import { vertexGroupInfluence } from './influence.js';

export const correctiveSmoothDefaults = Object.freeze({
  factor: 0.5,
  iterations: 5,
  scale: 1,
  rest_source: 'ORCO',
  smooth_type: 'SIMPLE',
  use_only_smooth: false,
  vertex_group: '',
  invert_vertex_group: false,
});

function weightedNeighbors(mesh, vertex, positions, smoothType) {
  const edges = mesh.vertexEdges.get(vertex) ?? [];
  const rows = [];
  for (const edge of edges) {
    const [a, b] = mesh.edges.get(edge);
    const other = a === vertex ? b : a;
    const length = Math.hypot(...positions.get(vertex).map((value, axis) => value - positions.get(other)[axis]));
    const weight = smoothType === 'LENGTH_WEIGHTED' ? length : 1;
    if (weight) rows.push([other, weight]);
  }
  return rows;
}

function smoothPositions(mesh, input, smoothType, factor, iterations, vertexGroup, invertVertexGroup) {
  let positions = new Map([...input].map(([id, point]) => [id, Array.from(point)]));
  for (let iteration = 0; iteration < iterations; iteration++) {
    const next = new Map();
    for (const [id, point] of positions) {
      const neighbors = weightedNeighbors(mesh, id, positions, smoothType);
      const sum = neighbors.reduce((total, [, weight]) => total + weight, 0);
      if (!sum) { next.set(id, point); continue; }
      // Blender scales LENGTH_WEIGHTED's edge-length average by 2 / valence:
      // degree-2 strips retain SIMPLE's factor, while degree-3 and degree-4
      // vertices move by 2/3 and 1/2 of that amount respectively.
      const groupFactor = vertexGroupInfluence(mesh, id, vertexGroup, invertVertexGroup);
      const vertexFactor = (smoothType === 'LENGTH_WEIGHTED' ? factor * 2 / neighbors.length : factor) * groupFactor;
      next.set(id, point.map((value, axis) => value + vertexFactor *
        (neighbors.reduce((total, [other, weight]) => total + positions.get(other)[axis] * weight, 0) / sum - value)));
    }
    positions = next;
  }
  return positions;
}

function withPositions(mesh, positions) {
  const result = Object.assign(Object.create(Object.getPrototypeOf(mesh)), structuredClone(mesh));
  for (const [id, point] of positions) result.verts.set(id, new Float64Array(point));
  return result;
}

export function evaluateCorrectiveSmooth(mesh, settings, restPositions = settings.rest_positions) {
  const { factor, iterations, scale, rest_source, smooth_type, use_only_smooth, vertex_group, invert_vertex_group } = { ...correctiveSmoothDefaults, ...settings };
  if (!Number.isFinite(factor) || !Number.isInteger(iterations) || iterations < 0 || !Number.isFinite(scale) ||
      !['ORCO', 'BIND'].includes(rest_source) || !['SIMPLE', 'LENGTH_WEIGHTED'].includes(smooth_type) ||
      typeof use_only_smooth !== 'boolean' || typeof invert_vertex_group !== 'boolean') throw new RangeError('Invalid Corrective Smooth settings');
  if (!mesh.verts.size || !iterations || !factor) return mesh;

  const input = new Map([...mesh.verts].map(([id, point]) => [id, Array.from(point)]));
  if (use_only_smooth) {
    const smoothed = smoothPositions(mesh, input, smooth_type, factor, iterations, vertex_group, invert_vertex_group);
    return withPositions(mesh, smoothed);
  }

  // ORCO data is supplied by the caller as the aligned rest shape. Corrective
  // smoothing operates on the displacement field and applies it over that rest.
  if (!restPositions) return mesh;
  const ids = [...mesh.verts.keys()];
  const rest = new Map(ids.map((id, index) => [id, Array.from(restPositions[index] ?? restPositions[id] ?? input.get(id))]));
  const offsets = new Map(ids.map(id => [id, input.get(id).map((value, axis) => value - rest.get(id)[axis])]));
  const smoothOffsets = smoothPositions(mesh, offsets, smooth_type, factor, iterations, vertex_group, invert_vertex_group);
  const positions = new Map(ids.map(id => [id, rest.get(id).map((value, axis) => value + smoothOffsets.get(id)[axis] * scale)]));
  return withPositions(mesh, positions);
}
