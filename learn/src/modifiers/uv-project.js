import { Euler, Matrix3, Matrix4, Quaternion, Vector3 } from 'three';

export const uvProjectDefaults = Object.freeze({
  projectors: [], aspect_x: 1, aspect_y: 1, scale_x: 1, scale_y: 1, uv_layer: '',
});

const clone = mesh => Object.assign(Object.create(Object.getPrototypeOf(mesh)), structuredClone(mesh));

function matrix(transform = {}) {
  if (transform.matrix?.length === 16) return new Matrix4().fromArray(transform.matrix);
  return new Matrix4().compose(new Vector3(...(transform.location ?? [0, 0, 0])),
    new Quaternion().setFromEuler(new Euler(...(transform.rotation ?? [0, 0, 0]).map(v => v * Math.PI / 180), 'ZYX')),
    new Vector3(...(transform.scale ?? [1, 1, 1])));
}

const sub = (a, b) => a.map((value, i) => value - b[i]);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const normalize = vector => { const len = Math.hypot(...vector); return len ? vector.map(value => value / len) : [0, 0, 0]; };

function projectorMatrix(target) {
  return matrix(target.transform ?? target.camera?.transform ?? {});
}

function projection(target, point) {
  const camera = target.camera ?? target.data ?? {};
  const type = camera.type ?? camera.projection_type ?? 'PERSP';
  const worldToCamera = projectorMatrix(target).invert();
  const [x, y, z] = new Vector3(...point).applyMatrix4(worldToCamera).toArray();
  let u, v;
  if (type === 'ORTHO' || type === 'ORTHOGRAPHIC') {
    const scale = camera.ortho_scale ?? camera.orthoScale ?? 6;
    u = 0.5 + x / scale;
    v = 0.5 + y / scale;
  } else {
    const lens = camera.lens ?? 50;
    const sensor = camera.sensor_width ?? camera.sensorWidth ?? 36;
    const fit = camera.sensor_fit ?? camera.sensorFit ?? 'AUTO';
    const horizontal = fit !== 'VERTICAL';
    const focal = lens / (horizontal ? sensor : camera.sensor_height ?? camera.sensorHeight ?? 24);
    const divisor = Math.abs(z) < 1e-15 ? (z < 0 ? -1e-15 : 1e-15) : -z;
    u = 0.5 + x / divisor * focal;
    v = 0.5 + y / divisor * focal;
  }
  u -= camera.shift_x ?? camera.shiftX ?? 0;
  v -= camera.shift_y ?? camera.shiftY ?? 0;
  return [u, v];
}

function faceNormal(mesh, face) {
  const points = face.map(id => Array.from(mesh.verts.get(id)));
  return normalize(cross(sub(points[1], points[0]), sub(points[2], points[0])));
}

function projectorDirection(target) {
  const world = projectorMatrix(target);
  return new Vector3(0, 0, 1).applyMatrix3(new Matrix3().setFromMatrix4(world)).toArray();
}

export function evaluateUVProject(mesh, settings) {
  const { projectors, aspect_x, aspect_y, scale_x, scale_y, uv_layer } = { ...uvProjectDefaults, ...settings };
  if (![aspect_x, aspect_y, scale_x, scale_y].every(Number.isFinite) || aspect_x <= 0 || aspect_y <= 0 ||
      typeof uv_layer !== 'string' || !Array.isArray(projectors)) throw new RangeError('Invalid UV Project settings');
  if (!projectors.length || !mesh.faces.size) return mesh;
  const targets = settings.targets ?? [];
  const entries = projectors.map(item => {
    const target = typeof item === 'string' ? targets.find(value => value.name === item) :
      item?.name ? targets.find(value => value.name === item.name) ?? item : item;
    if (!target) throw new RangeError('Missing UV Project projector: ' + item);
    return target;
  });
  if (entries.length > 3) throw new RangeError('UV Project supports at most three projectors');
  const result = clone(mesh);
  const layerName = uv_layer || mesh.activeUVLayer || 'UVMap';
  if (!result.uvLayers.has(layerName)) result.uvLayers.set(layerName, new Map());
  result.activeUVLayer = layerName;
  const layer = result.uvLayers.get(layerName);
  const sourceWorld = matrix(mesh.transform ?? {});
  for (const [faceId, face] of mesh.faces) {
    let chosen = entries[0], bestFacing = -Infinity;
    const normal = faceNormal(mesh, face);
    for (const target of entries) {
      const direction = projectorDirection(target);
      const facing = normal.reduce((sum, value, axis) => sum + value * direction[axis], 0);
      if (facing > bestFacing) { bestFacing = facing; chosen = target; }
    }
    const uv = face.map(id => {
      const point = new Vector3(...mesh.verts.get(id)).applyMatrix4(sourceWorld).toArray();
      const projected = projection(chosen, point);
      const uAspect = aspect_y > aspect_x ? aspect_y : 1;
      const vAspect = aspect_x > aspect_y ? aspect_x : 1;
      return [0.5 + (projected[0] - 0.5) * uAspect / scale_x,
        0.5 + (projected[1] - 0.5) * vAspect / scale_y];
    });
    layer.set(faceId, uv);
  }
  return result;
}
