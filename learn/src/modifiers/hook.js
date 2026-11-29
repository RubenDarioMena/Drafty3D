import { Euler, Matrix4, Quaternion, Vector3 } from 'three';
import { vertexGroupInfluence } from './influence.js';

export const hookDefaults = Object.freeze({
  object: null, center: [0, 0, 0], falloff_type: 'SMOOTH', falloff_radius: 1,
  use_falloff_uniform: false, strength: 1, vertex_indices: [], vertex_group: '', invert_vertex_group: false,
});

const clone = mesh => Object.assign(Object.create(Object.getPrototypeOf(mesh)), structuredClone(mesh));
const hookFalloffs = new Set(['NONE', 'SHARP', 'SMOOTH', 'ROOT', 'LINEAR', 'SPHERE', 'INVERSE_SQUARE', 'CONSTANT']);

function matrix(value = {}) {
  if (value?.isMatrix4) return value.clone();
  if (value?.elements?.length === 16) return new Matrix4().fromArray(value.elements);
  if (Array.isArray(value) && value.length === 16) return new Matrix4().fromArray(value);
  if (Array.isArray(value) && value.length === 4 && value.every(row => Array.isArray(row) && row.length === 4)) {
    return new Matrix4().set(...value.flat());
  }
  return new Matrix4().compose(new Vector3(...(value.location ?? [0, 0, 0])),
    new Quaternion().setFromEuler(new Euler(...(value.rotation ?? [0, 0, 0]).map(v => v * Math.PI / 180), 'ZYX')),
    new Vector3(...(value.scale ?? [1, 1, 1])));
}

function falloff(type, distance, radius) {
  if (type === 'NONE' || type === 'CONSTANT') return type === 'CONSTANT' && radius > 0 && distance >= radius ? 0 : 1;
  if (!(radius > 0) || distance >= radius) return 0;
  const x = Math.max(0, Math.min(1, 1 - distance / radius));
  switch (type) {
    case 'SHARP': return x * x;
    case 'SMOOTH': return x * x * (3 - 2 * x);
    case 'ROOT': return Math.sqrt(x);
    case 'SPHERE': return Math.sqrt(Math.max(0, 2 * x - x * x));
    case 'INVERSE_SQUARE': return 1 - (1 - x) * (1 - x);
    default: return x;
  }
}

export function evaluateHook(mesh, settings) {
  const { object, center, falloff_type, falloff_radius, use_falloff_uniform, strength,
    vertex_indices, vertex_indices_set, vertex_group, invert_vertex_group, targets } = { ...hookDefaults, ...settings };
  if (!Array.isArray(center) || center.length !== 3 || !center.every(Number.isFinite) ||
      !Number.isFinite(falloff_radius) || falloff_radius < 0 || !Number.isFinite(strength) ||
      !hookFalloffs.has(falloff_type) || typeof use_falloff_uniform !== 'boolean' ||
      typeof invert_vertex_group !== 'boolean') throw new RangeError('Invalid Hook settings');
  if (!object || !mesh.verts.size) return mesh;
  const target = targets?.find(item => item.name === object);
  if (!target) throw new RangeError('Missing Hook object: ' + object);
  const selected = vertex_indices_set ?? vertex_indices;
  if (!Array.isArray(selected) && !(selected instanceof Set)) throw new RangeError('Hook vertex_indices must be an array or set');
  const ids = new Set([...selected].map(index => mesh.indexMap?.verts?.[index] ?? index));
  const source = matrix(mesh.transform ?? {});
  const sourceInverse = source.clone().invert();
  const hookInverse = matrix(settings.matrix_inverse ?? []);
  const destination = sourceInverse.clone().multiply(matrix(target.transform ?? target)).multiply(hookInverse);
  const uniformCenter = new Vector3(...center).applyMatrix4(hookInverse);
  const result = clone(mesh);
  for (const id of ids) {
    const point = mesh.verts.get(id);
    if (!point) continue;
    const transformed = new Vector3(...point).applyMatrix4(destination).toArray();
    const sourcePoint = new Vector3(...point);
    const distancePoint = use_falloff_uniform ? sourcePoint.applyMatrix4(hookInverse) : sourcePoint;
    const distanceCenter = use_falloff_uniform ? uniformCenter : new Vector3(...center);
    const distance = distancePoint.distanceTo(distanceCenter);
    const group = vertexGroupInfluence(mesh, id, vertex_group, invert_vertex_group);
    const influence = strength * falloff(falloff_type, distance, falloff_radius) * group;
    result.verts.set(id, new Float64Array(Array.from(point, (value, axis) => value + (transformed[axis] - value) * influence)));
  }
  return result;
}
