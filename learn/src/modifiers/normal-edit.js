import { Euler, Matrix4, Quaternion, Vector3 } from 'three';
import { cornerNormals, setCustomNormals } from '../mesh.js';
import { faceNormal } from '../ops/geometry.js';
import { vertexGroupInfluence } from './influence.js';

const f = Math.fround;
const pi = f(Math.PI);
const epsilon = 2 ** -23;

export const normalEditDefaults = Object.freeze({
  mode: 'RADIAL', target: null, offset: [0, 0, 0], use_direction_parallel: false,
  mix_mode: 'COPY', mix_factor: 1, mix_limit: pi, no_polynors_fix: false,
  vertex_group: '', invert_vertex_group: false,
});

function matrix(transform = {}) {
  if (transform.matrix) return new Matrix4().fromArray(transform.matrix);
  const angles = (transform.rotation ?? [0, 0, 0]).map(value => value * Math.PI / 180);
  return new Matrix4().compose(new Vector3(...(transform.location ?? [0, 0, 0])),
    new Quaternion().setFromEuler(new Euler(...angles, 'ZYX')), new Vector3(...(transform.scale ?? [1, 1, 1])));
}

function dot(a, b) {
  return f(f(f(a[0] * b[0]) + f(a[1] * b[1])) + f(a[2] * b[2]));
}

function unit(v) {
  const squared = dot(v, v);
  if (!(squared > 1e-35)) return [0, 0, 0];
  const scale = f(1 / f(Math.sqrt(squared)));
  return v.map(x => f(x * scale));
}

function radialSize(mesh, target) {
  let size;
  if (target) {
    size = (target.scale ?? new Vector3().setFromMatrixScale(matrix(target)).toArray()).map(Math.abs);
  } else {
    const lo = [Infinity, Infinity, Infinity], hi = lo.map(x => -x);
    for (const p of mesh.verts.values()) p.forEach((x, i) => {
      lo[i] = Math.min(lo[i], f(x));
      hi[i] = Math.max(hi[i], f(x));
    });
    size = hi.map((x, i) => f(x - lo[i]));
  }
  return size.every(x => x === 0) ? [1, 1, 1] : size.map(x => Math.max(epsilon, x));
}

function generatedNormals(mesh, settings, target) {
  const offset = settings.offset.map(f);
  const center = target ? new Vector3().setFromMatrixPosition(matrix(target))
    .applyMatrix4(matrix(mesh.transform).invert()).toArray().map(f) : offset;
  const normals = new Map();
  if (settings.mode === 'DIRECTIONAL') {
    const parallel = unit(center.map((x, i) => f(x - offset[i])));
    for (const [id, point] of mesh.verts) {
      // Blender first centers the vertex coordinates on the target, then
      // subtracts those coordinates from the target in owner space.
      normals.set(id, settings.use_direction_parallel ? parallel :
        unit(center.map((x, i) => f(x - f(f(point[i]) - x)))));
    }
  } else {
    const [a, b, c] = radialSize(mesh, target).map(x => f(x * x));
    const ry = f(b / a), rz = f(c / a);
    for (const [id, point] of mesh.verts) {
      const [x, y, z] = center.map((v, i) => f(f(point[i]) - v));
      const xx = f(x * x), yy = f(y * y), zz = f(z * z);
      // Gradient of the ellipsoid passing through this point. Keep the
      // component-wise denominators used by MOD_normal_edit.
      normals.set(id, unit([
        f(x / f(f(xx + f(yy / ry)) + f(zz / rz))),
        f(y / f(f(yy + f(xx * ry)) + f(f(zz * ry) / rz))),
        f(z / f(zz + f(f(xx * rz) + f(f(yy * rz) / ry)))),
      ]));
    }
  }
  return normals;
}

function slerp(a, b, t) {
  const cosine = dot(a, b);
  if (cosine < -1 + epsilon) {
    const axis = a.reduce((best, x, i) => Math.abs(x) >= Math.abs(a[best]) ? i : best, 0);
    const ortho = a.map((_, i) => i === axis ? f(-a[(i + 1) % 3] - a[(i + 2) % 3]) : a[axis]);
    const mid = unit(ortho);
    return t < .5 ? slerp(a, mid, 2 * t) : slerp(mid, b, 2 * t - 1);
  }
  let left = f(1 - t), right = t;
  if (Math.abs(cosine) < f(.9999)) {
    const angle = f(Math.acos(cosine)), sine = f(Math.sin(angle));
    left = f(f(Math.sin(f(left * angle))) / sine);
    right = f(f(Math.sin(f(right * angle))) / sine);
  }
  return a.map((x, i) => f(f(left * x) + f(right * b[i])));
}

function mix(old, normal, mode, factor, limit) {
  if (mode === 'ADD') normal = unit(normal.map((x, i) => f(x + old[i])));
  if (mode === 'SUB') normal = unit(normal.map((x, i) => f(x - old[i])));
  if (mode === 'MUL') normal = unit(normal.map((x, i) => f(x * old[i])));
  if (limit < pi) {
    // angle_v3v3 uses the half-chord to preserve precision near parallel vectors.
    const a = unit(old), b = unit(normal);
    const obtuse = dot(a, b) < 0;
    const chord = a.map((x, i) => f((obtuse ? -x : x) - b[i]));
    const acute = f(2 * f(Math.asin(Math.min(1, f(Math.sqrt(dot(chord, chord))) / 2))));
    const angle = obtuse ? f(pi - acute) : acute;
    if (angle > 0) factor = Math.min(factor, f(limit / angle));
  }
  return slerp(old, normal, factor);
}

function flip(mesh, face, values) {
  const layers = [mesh.faces, values, mesh.uvPins, mesh.uvSelection, ...mesh.uvLayers.values()];
  for (const layer of mesh.colorAttributes.values()) {
    if (layer.domain === 'CORNER') layers.push(layer.data);
  }
  for (const layer of layers) {
    const corners = layer.get(face);
    if (corners) layer.set(face, [corners[0], ...corners.slice(1).reverse()]);
  }
}

export function evaluateNormalEdit(base, options) {
  const s = { ...normalEditDefaults, ...options };
  if (!['RADIAL', 'DIRECTIONAL'].includes(s.mode) || !['COPY', 'ADD', 'SUB', 'MUL'].includes(s.mix_mode) ||
      !Array.isArray(s.offset) || s.offset.length !== 3 || !s.offset.every(Number.isFinite) ||
      !Number.isFinite(s.mix_factor) || s.mix_factor < 0 || s.mix_factor > 1 ||
      !Number.isFinite(s.mix_limit) || s.mix_limit < 0 || s.mix_limit > pi ||
      [s.use_direction_parallel, s.no_polynors_fix, s.invert_vertex_group].some(v => typeof v !== 'boolean')) {
    throw new RangeError('Invalid Normal Edit settings');
  }
  const object = typeof s.target === 'string' ? s.targets?.find(o => o.name === s.target) : s.target;
  const target = object?.transform ?? object;
  if (!base.faces.size || (s.mode === 'DIRECTIONAL' && !target)) return base;
  const group = base.vertexGroups.includes(s.vertex_group) ? s.vertex_group : '';
  const generated = generatedNormals(base, s, target);
  const original = s.mix_mode !== 'COPY' || s.mix_factor !== 1 || f(s.mix_limit) < pi || group
    ? cornerNormals(base) : null;
  const mesh = base.copy(), values = new Map();
  for (const [face, cycle] of mesh.faces) {
    const normals = cycle.map((id, i) => {
      if (!original) return generated.get(id);
      const weight = vertexGroupInfluence(mesh, id, group, s.invert_vertex_group);
      return mix(original.get(face)[i], generated.get(id), s.mix_mode, f(weight * f(s.mix_factor)), f(s.mix_limit));
    });
    values.set(face, normals);
    if (!s.no_polynors_fix) {
      const sum = normals.reduce((acc, n) => n.map((v, i) => f(v + acc[i])), [0, 0, 0]);
      if (dot(faceNormal(mesh, face), unit(sum)) < 0) flip(mesh, face, values);
    }
  }
  return setCustomNormals(mesh, values);
}
