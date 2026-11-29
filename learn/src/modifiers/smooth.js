import { vertexGroupInfluence } from './influence.js';

export const smoothDefaults = Object.freeze({
  factor: 0.5,
  iterations: 1,
  use_x: true,
  use_y: true,
  use_z: true,
  vertex_group: '',
  invert_vertex_group: false,
});

export function evaluateSmooth(mesh, settings) {
  const { factor, iterations, use_x, use_y, use_z, vertex_group, invert_vertex_group } = { ...smoothDefaults, ...settings };
  if (!Number.isFinite(factor) || !Number.isInteger(iterations) || iterations < 0 ||
      [use_x, use_y, use_z, invert_vertex_group].some(value => typeof value !== 'boolean')) {
    throw new RangeError('Invalid Smooth settings');
  }
  if (!iterations || !mesh.verts.size || !factor) return mesh;

  const enabled = [use_x, use_y, use_z];
  const stepFactor = factor / iterations;
  let positions = new Map(Array.from(mesh.verts, ([id, point]) => [id, Array.from(point)]));
  for (let iteration = 0; iteration < iterations; iteration++) {
    const next = new Map();
    for (const [id, point] of positions) {
      const edges = mesh.vertexEdges.get(id);
      if (!edges?.size) {
        next.set(id, point);
        continue;
      }
      const neighbors = [];
      for (const edge of edges) {
        const [a, b] = mesh.edges.get(edge);
        neighbors.push(positions.get(a === id ? b : a));
      }
      const influence = vertexGroupInfluence(mesh, id, vertex_group, invert_vertex_group);
      next.set(id, point.map((value, axis) => enabled[axis]
        ? value + stepFactor * influence * (neighbors.reduce((sum, other) => sum + other[axis], 0) / neighbors.length - value)
        : value));
    }
    positions = next;
  }
  const result = Object.assign(Object.create(Object.getPrototypeOf(mesh)), structuredClone(mesh));
  for (const [id, point] of positions) result.verts.set(id, new Float64Array(point));
  return result;
}
