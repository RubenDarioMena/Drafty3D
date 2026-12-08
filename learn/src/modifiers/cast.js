import { vertexGroupInfluence } from './influence.js';

export const castDefaults = Object.freeze({
  cast_type: 'SPHERE',
  factor: 0.5,
  radius: 0,
  size: 0,
  use_x: true,
  use_y: true,
  use_z: true,
  vertex_group: '',
  invert_vertex_group: false,
});

export function evaluateCast(mesh, settings) {
  const { cast_type, factor, radius, size, use_x, use_y, use_z, vertex_group, invert_vertex_group } = { ...castDefaults, ...settings };
  if (!['SPHERE', 'CYLINDER', 'CUBOID'].includes(cast_type) ||
      ![factor, radius, size].every(Number.isFinite) || radius < 0 || size < 0 ||
      [use_x, use_y, use_z, invert_vertex_group].some(value => typeof value !== 'boolean')) {
    throw new RangeError('Invalid Cast settings');
  }
  if (!mesh.verts.size || !factor) return mesh;
  const enabled = [use_x, use_y, use_z];
  const points = [...mesh.verts.values()];
  const bounds = [0, 1, 2].map(axis => Math.max(...points.map(point => Math.abs(point[axis]))));
  const averageRadius = points.reduce((sum, point) => sum + Math.hypot(...point), 0) / points.length;
  const targetRadius = radius || averageRadius;
  const result = Object.assign(Object.create(Object.getPrototypeOf(mesh)), structuredClone(mesh));
  for (const [id, point] of mesh.verts) {
    let target = Array.from(point);
    if (cast_type === 'SPHERE') {
      const distance = Math.hypot(...point);
      if (distance > 0 && (!radius || distance < targetRadius)) {
        target = target.map((value, axis) => enabled[axis] ? value * targetRadius / distance : value);
      }
    } else if (cast_type === 'CYLINDER') {
      const distance = Math.hypot(point[0], point[1]);
      if (distance > 0) {
        target[0] = point[0] * targetRadius / distance;
        target[1] = point[1] * targetRadius / distance;
      }
      if (!enabled[0]) target[0] = point[0];
      if (!enabled[1]) target[1] = point[1];
      if (!enabled[2]) target[2] = point[2];
    } else {
      const extents = size ? [size, size, size] : bounds;
      let scale = Infinity;
      for (let axis = 0; axis < 3; axis++) {
        if (enabled[axis] && Math.abs(point[axis]) > 1e-15) {
          scale = Math.min(scale, extents[axis] / Math.abs(point[axis]));
        }
      }
      if (Number.isFinite(scale)) target = target.map((value, axis) => enabled[axis] ? value * scale : value);
    }
    const influence = factor * vertexGroupInfluence(mesh, id, vertex_group, invert_vertex_group);
    result.verts.set(id, new Float64Array(point.map((value, axis) => value + influence * (target[axis] - value))));
  }
  return result;
}
