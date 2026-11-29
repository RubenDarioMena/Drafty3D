import { Matrix4, Quaternion, Vector3 } from 'three';
import { mapPositions } from './simple-deform.js';
import { vertexGroupInfluence } from './influence.js';

export const warpDefaults = Object.freeze({
  object_from: null,
  object_to: null,
  strength: 1,
  falloff_type: 'NONE',
  falloff_radius: 1,
  use_volume_preserve: true,
  vertex_group: '',
  invert_vertex_group: false,
});

const falloffs = new Set(['NONE', 'SMOOTH', 'SPHERE', 'ROOT', 'SHARP', 'LINEAR', 'INVERSE_SQUARE']);
const blend = (type, x) => {
  x = Math.max(0, Math.min(1, x));
  if (type === 'SMOOTH') return x * x * (3 - 2 * x);
  if (type === 'SPHERE') return Math.sqrt(Math.max(0, 2 * x - x * x));
  if (type === 'ROOT') return Math.sqrt(x);
  if (type === 'SHARP') return x * x;
  if (type === 'INVERSE_SQUARE') return x * x / (x * x + (1 - x) * (1 - x));
  return x;
};

function matrix(value, label) {
  if (!Array.isArray(value) || value.length !== 4 || value.some(row => !Array.isArray(row) || row.length !== 4 || !row.every(Number.isFinite))) {
    throw new RangeError(`Warp ${label} must be a finite 4x4 matrix`);
  }
  return new Matrix4().set(...value.flat());
}

export function evaluateWarp(mesh, settings) {
  const { object_from, object_to, strength, falloff_type, falloff_radius, use_volume_preserve,
    vertex_group, invert_vertex_group } = { ...warpDefaults, ...settings };
  if (!Number.isFinite(strength) || !Number.isFinite(falloff_radius) || falloff_radius < 0 || !falloffs.has(falloff_type)) {
    throw new RangeError('Invalid Warp settings');
  }
  if (typeof use_volume_preserve !== 'boolean') throw new RangeError('Invalid Warp volume preservation setting');
  if (typeof invert_vertex_group !== 'boolean') throw new RangeError('Invalid Warp vertex group setting');
  if (!object_from || !object_to) return mesh;
  const from = matrix(object_from, 'object_from');
  const to = matrix(object_to, 'object_to');
  const fromInverse = from.clone().invert();
  const deltaMatrix = to.clone().multiply(fromInverse);
  const translation = new Vector3(), rotation = new Quaternion(), scale = new Vector3();
  deltaMatrix.decompose(translation, rotation, scale);
  return mapPositions(mesh, (point, id) => {
    const local = new Vector3(...point);
    const source = local.clone().applyMatrix4(fromInverse);
    const warped = local.clone().applyMatrix4(deltaMatrix);
    let weight = 1;
    if (falloff_type !== 'NONE' && falloff_radius > 0) {
      const distance = Math.hypot(source.x, source.y, source.z);
      weight = distance >= falloff_radius ? 0 : blend(falloff_type, 1 - distance / falloff_radius);
    }
    const groupWeight = vertexGroupInfluence(mesh, id, vertex_group, invert_vertex_group);
    if (use_volume_preserve) {
      const influence = strength * weight * groupWeight;
      const partialRotation = new Quaternion().slerp(rotation, influence);
      const partialScale = new Vector3(
        1 + (scale.x - 1) * influence,
        1 + (scale.y - 1) * influence,
        1 + (scale.z - 1) * influence,
      );
      const partialTranslation = translation.clone().multiplyScalar(influence);
      return local.applyMatrix4(new Matrix4().compose(partialTranslation, partialRotation, partialScale)).toArray();
    }
    return point.map((value, axis) => value + (warped.toArray()[axis] - value) * strength * weight * groupWeight);
  });
}
