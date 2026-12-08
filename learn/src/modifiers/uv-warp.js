import { Euler, Matrix4, Quaternion, Vector3 } from 'three';
import { vertexGroupInfluence } from './influence.js';

export const uvWarpDefaults = Object.freeze({
  center: [0, 0], axis_u: 'X', axis_v: 'Y', offset: [0, 0], scale: [1, 1], rotation: 0,
  object_from: null, object_to: null, vertex_group: '', invert_vertex_group: false, uv_layer: '',
});

const clone = mesh => Object.assign(Object.create(Object.getPrototypeOf(mesh)), structuredClone(mesh));
const axes = { X: 0, Y: 1, Z: 2 };

function matrix(transform = {}) {
  if (transform.matrix?.length === 16) return new Matrix4().fromArray(transform.matrix);
  return new Matrix4().compose(new Vector3(...(transform.location ?? [0, 0, 0])),
    new Quaternion().setFromEuler(new Euler(...(transform.rotation ?? [0, 0, 0]).map(v => v * Math.PI / 180), 'ZYX')),
    new Vector3(...(transform.scale ?? [1, 1, 1])));
}

function target(name, targets, fallback) {
  if (!name) return fallback;
  return targets?.find(item => item.name === name) ?? null;
}

export function evaluateUVWarp(mesh, settings) {
  const { center, axis_u, axis_v, offset, scale, rotation, object_from, object_to,
    vertex_group = '', invert_vertex_group = false, uv_layer } = { ...uvWarpDefaults, ...settings };
  if (!Array.isArray(center) || center.length !== 2 || !center.every(Number.isFinite) ||
      !Array.isArray(offset) || offset.length !== 2 || !offset.every(Number.isFinite) ||
      !Array.isArray(scale) || scale.length !== 2 || !scale.every(Number.isFinite) || !Number.isFinite(rotation) ||
      axes[axis_u] === undefined || axes[axis_v] === undefined || axis_u === axis_v ||
      typeof invert_vertex_group !== 'boolean') throw new RangeError('Invalid UV Warp settings');
  const layerName = uv_layer || mesh.activeUVLayer;
  const layer = mesh.uvLayers?.get(layerName);
  if (!layer) return mesh;
  const fromTarget = target(object_from, settings.targets, null);
  const toTarget = target(object_to, settings.targets, null);
  if (object_from && !fromTarget || object_to && !toTarget) throw new RangeError('Missing UV Warp object');
  const from = matrix(fromTarget?.transform ?? mesh.transform ?? {});
  const to = matrix(toTarget?.transform ?? mesh.transform ?? {});
  const relative = to.clone().invert().multiply(from);
  const result = clone(mesh), output = result.uvLayers.get(layerName);
  const angle = rotation;
  const cosine = Math.cos(angle), sine = Math.sin(angle);
  const ua = axes[axis_u], va = axes[axis_v];
  for (const [face, values] of layer) {
    const cycle = mesh.faces.get(face) ?? [];
    output.set(face, values.map(([u, v], corner) => {
      let x = u + offset[0], y = v + offset[1];
      let dx = x - center[0], dy = y - center[1];
      x = center[0] + dx * cosine - dy * sine;
      y = center[1] + dx * sine + dy * cosine;
      x = center[0] + (x - center[0]) * scale[0];
      y = center[1] + (y - center[1]) * scale[1];
      const point = [0, 0, 0];
      point[ua] = x - center[0]; point[va] = y - center[1];
      const moved = new Vector3(...point).applyMatrix4(relative).toArray();
      const warped = [moved[ua] + center[0], moved[va] + center[1]];
      const influence = vertexGroupInfluence(mesh, cycle[corner], vertex_group, invert_vertex_group);
      return [u + (warped[0] - u) * influence, v + (warped[1] - v) * influence];
    }));
  }
  return result;
}
