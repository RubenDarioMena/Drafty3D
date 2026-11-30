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

export function evaluateSmooth(mesh, settings, _frame, { consumeBase = false } = {}) {
  const { factor, iterations, use_x, use_y, use_z, vertex_group, invert_vertex_group } = { ...smoothDefaults, ...settings };
  if (!Number.isFinite(factor) || !Number.isInteger(iterations) || iterations < 0 ||
      [use_x, use_y, use_z, invert_vertex_group].some(value => typeof value !== 'boolean')) {
    throw new RangeError('Invalid Smooth settings');
  }
  if (!iterations || !mesh.verts.size || !factor) return mesh;

  const enabled = [use_x, use_y, use_z];
  const stepFactor = factor / iterations;
  let maximumId = -1;
  let dense = true;
  for (const id of mesh.verts.keys()) {
    if (!Number.isSafeInteger(id) || id < 0) dense = false;
    else if (id > maximumId) maximumId = id;
  }
  dense &&= maximumId + 1 === mesh.verts.size;
  if (!dense) {
    let positions = new Map(Array.from(mesh.verts, ([id, point]) => [id, Array.from(point)]));
    for (let iteration = 0; iteration < iterations; iteration++) {
      const next = new Map();
      for (const [id, point] of positions) {
        const edges = mesh.vertexEdges.get(id);
        if (!edges?.size) { next.set(id, point); continue; }
        let x = 0, y = 0, z = 0;
        for (const edge of edges) {
          const [a, b] = mesh.edges.get(edge), other = positions.get(a === id ? b : a);
          x += other[0]; y += other[1]; z += other[2];
        }
        const influence = vertexGroupInfluence(mesh, id, vertex_group, invert_vertex_group);
        const count = edges.size;
        next.set(id, [
          use_x ? point[0] + stepFactor * influence * (x / count - point[0]) : point[0],
          use_y ? point[1] + stepFactor * influence * (y / count - point[1]) : point[1],
          use_z ? point[2] + stepFactor * influence * (z / count - point[2]) : point[2],
        ]);
      }
      positions = next;
    }
    const result = consumeBase ? mesh : Object.assign(Object.create(Object.getPrototypeOf(mesh)), structuredClone(mesh));
    for (const [id, point] of positions) result.verts.set(id, new Float64Array(point));
    return result;
  }
  let positions = new Float64Array((maximumId + 1) * 3);
  for (const [id, point] of mesh.verts) {
    const offset = id * 3;
    positions[offset] = point[0]; positions[offset + 1] = point[1]; positions[offset + 2] = point[2];
  }
  for (let iteration = 0; iteration < iterations; iteration++) {
    const next = new Float64Array(positions.length);
    for (const [id] of mesh.verts) {
      const offset = id * 3;
      const edges = mesh.vertexEdges.get(id);
      if (!edges?.size) {
        next[offset] = positions[offset]; next[offset + 1] = positions[offset + 1]; next[offset + 2] = positions[offset + 2];
        continue;
      }
      let x = 0, y = 0, z = 0;
      for (const edge of edges) {
        const [a, b] = mesh.edges.get(edge);
        const neighbor = (a === id ? b : a) * 3;
        x += positions[neighbor]; y += positions[neighbor + 1]; z += positions[neighbor + 2];
      }
      const influence = vertexGroupInfluence(mesh, id, vertex_group, invert_vertex_group);
      const count = edges.size;
      next[offset] = enabled[0]
        ? positions[offset] + stepFactor * influence * (x / count - positions[offset]) : positions[offset];
      next[offset + 1] = enabled[1]
        ? positions[offset + 1] + stepFactor * influence * (y / count - positions[offset + 1]) : positions[offset + 1];
      next[offset + 2] = enabled[2]
        ? positions[offset + 2] + stepFactor * influence * (z / count - positions[offset + 2]) : positions[offset + 2];
    }
    positions = next;
  }
  const result = consumeBase ? mesh : Object.assign(Object.create(Object.getPrototypeOf(mesh)), structuredClone(mesh));
  for (const [id] of mesh.verts) {
    const offset = id * 3;
    result.verts.set(id, new Float64Array([positions[offset], positions[offset + 1], positions[offset + 2]]));
  }
  return result;
}
