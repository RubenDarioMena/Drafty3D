import { vertexGroupInfluence } from './influence.js';
import { cross } from '../ops/geometry.js';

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

function difference(a, b) {
  return a.map((value, axis) => value - b[axis]);
}

function dot(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function normalize(v) {
  const length = Math.hypot(...v);
  return length * length > 1e-35 ? v.map(x => x / length) : [0, 0, 0];
}

// Blender's fast_acosf polynomial, used for the angle between oriented edges.
function turnAngle(cosine) {
  const x = Math.min(1, Math.abs(cosine));
  const angle = Math.sqrt(1 - x) *
    (((-0.02164095 * x + 0.07798048) * x - 0.21330099) * x + Math.PI / 2);
  return cosine < 0 ? Math.PI - angle : angle;
}

function cornerFrame(positions, previous, vertex, next) {
  const point = positions.get(vertex);
  const a = normalize(difference(positions.get(previous), point));
  const b = normalize(difference(point, positions.get(next)));
  // Blender assigns an identity frame and zero weight to a straight turn.
  if (a.every((value, i) => Math.abs(value - b[i]) <= 10 * 2 ** -23)) {
    return { axes: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], weight: 0 };
  }
  const tangent = normalize(a.map((value, i) => value + b[i]));
  const normal = normalize(cross(a, b));
  return { axes: [tangent, cross(normal, tangent), normal], weight: turnAngle(dot(a, b)) };
}

function withPositions(mesh, positions) {
  const result = Object.assign(Object.create(Object.getPrototypeOf(mesh)), structuredClone(mesh));
  for (const [id, point] of positions) result.verts.set(id, new Float64Array(point));
  return result;
}

export function evaluateCorrectiveSmooth(mesh, settings, restOverride) {
  // The modifier stack passes the evaluation frame as the third argument.
  const restPositions = Array.isArray(restOverride) ? restOverride : settings.rest_positions;
  const { factor, iterations, scale, rest_source, smooth_type, use_only_smooth, vertex_group, invert_vertex_group } = { ...correctiveSmoothDefaults, ...settings };
  if (!Number.isFinite(factor) || !Number.isInteger(iterations) || iterations < 0 || !Number.isFinite(scale) ||
      !['ORCO', 'BIND'].includes(rest_source) || !['SIMPLE', 'LENGTH_WEIGHTED'].includes(smooth_type) ||
      typeof use_only_smooth !== 'boolean' || typeof invert_vertex_group !== 'boolean') throw new RangeError('Invalid Corrective Smooth settings');
  if (!mesh.verts.size || !iterations || !factor || (!use_only_smooth && !restPositions)) return mesh;

  const input = new Map([...mesh.verts].map(([id, point]) => [id, Array.from(point)]));
  const smoothed = smoothPositions(mesh, input, smooth_type, factor, iterations, vertex_group, invert_vertex_group);
  if (use_only_smooth || !scale) return withPositions(mesh, smoothed);

  const ids = [...mesh.verts.keys()];
  const rest = new Map(ids.map((id, index) => [id, Array.from(restPositions[index] ?? restPositions[id] ?? input.get(id))]));
  const smoothRest = smoothPositions(mesh, rest, smooth_type, factor, iterations, vertex_group, invert_vertex_group);
  const corrections = new Map();
  for (const face of mesh.faces.values()) {
    for (let i = 0; i < face.length; i++) {
      const id = face[i];
      const previous = face[(i + face.length - 1) % face.length];
      const next = face[(i + 1) % face.length];
      const deformed = cornerFrame(smoothed, previous, id, next);
      if (!deformed.weight) continue;
      const original = cornerFrame(smoothRest, previous, id, next);
      const delta = difference(rest.get(id), smoothRest.get(id));
      const local = original.axes.map(axis => dot(axis, delta));

      // Transport each corner's delta first, then average it at the vertex
      // using the turning angles of the smoothed deformed mesh.
      const correction = corrections.get(id) ?? { sum: [0, 0, 0], weight: 0 };
      for (const [j, axis] of deformed.axes.entries()) {
        axis.forEach((value, k) => { correction.sum[k] += deformed.weight * local[j] * value; });
      }
      correction.weight += deformed.weight;
      corrections.set(id, correction);
    }
  }
  for (const [id, { sum, weight }] of corrections) {
    smoothed.set(id, smoothed.get(id).map((value, i) => value + scale * sum[i] / weight));
  }
  return withPositions(mesh, smoothed);
}
