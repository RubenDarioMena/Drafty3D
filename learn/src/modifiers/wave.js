import { mapPositions } from './simple-deform.js';
import { vertexGroupInfluence } from './influence.js';

export const waveDefaults = Object.freeze({
  use_x: true,
  use_y: true,
  use_cyclic: true,
  use_normal: false,
  use_normal_x: true,
  use_normal_y: true,
  use_normal_z: true,
  time_offset: 0,
  lifetime: 0,
  damping_time: 10,
  falloff_radius: 0,
  start_position_x: 0,
  start_position_y: 0,
  start_position_object: null,
  vertex_group: '',
  invert_vertex_group: false,
  speed: 0.25,
  height: 0.5,
  width: 1.5,
  narrowness: 1.5,
});

const waveFalloff = (distance, radius) => radius > 0 ? Math.max(0, 1 - distance / radius) : 1;

function waveValue(distance, travel, width, narrowness, cyclic) {
  let offset = distance - travel;
  if (cyclic) {
    // Blender wraps the signed wavefront coordinate before applying its finite Gaussian pulse.
    offset = width + ((offset - width) % (2 * width));
  }
  if (Math.abs(offset) > width) return 0;
  // Blender subtracts exp(-(width*narrowness)^2), making the Gaussian reach zero at the width boundary.
  return Math.exp(-((offset * narrowness) ** 2)) - Math.exp(-((width * narrowness) ** 2));
}

export function evaluateWave(mesh, settings, frame = 1) {
  const { use_x, use_y, use_cyclic, use_normal, use_normal_x, use_normal_y, use_normal_z,
    time_offset, lifetime, damping_time, falloff_radius, start_position_x, start_position_y,
    speed, height, width, narrowness, vertex_group, invert_vertex_group } = { ...waveDefaults, ...settings };
  if (![use_x, use_y, use_cyclic, use_normal, use_normal_x, use_normal_y, use_normal_z].every(value => typeof value === 'boolean') ||
      ![time_offset, lifetime, damping_time, falloff_radius, start_position_x, start_position_y, speed, height,
        width, narrowness, frame].every(Number.isFinite) || width <= 0 || narrowness <= 0 || damping_time < 0 ||
      lifetime < 0 || falloff_radius < 0) throw new RangeError('Invalid Wave settings');
  if (typeof invert_vertex_group !== 'boolean') throw new RangeError('Invalid Wave vertex group setting');
  if ((!use_x && !use_y) || !mesh.verts.size) return mesh;

  // The fixed scene frame is supplied separately from Blender's modifier settings.
  const elapsed = frame - time_offset;
  let amplitude = height;
  if (lifetime > 0 && elapsed > lifetime) {
    const dampingElapsed = elapsed - lifetime;
    // Blender substitutes its 10-frame default when the stored damping_time is zero.
    const effectiveDampingTime = damping_time > 0 ? damping_time : 10;
    if (dampingElapsed > effectiveDampingTime) amplitude = 0;
    else amplitude *= 1 - Math.sqrt(dampingElapsed / effectiveDampingTime);
  }
  const travel = speed * elapsed;
  if (!use_normal) return mapPositions(mesh, (point, id) => {
    const dx = use_x ? point[0] - start_position_x : 0;
    const dy = use_y ? point[1] - start_position_y : 0;
    const waveDistance = use_x && use_y ? Math.hypot(dx, dy) : use_x ? dx : dy;
    const falloffDistance = use_x && use_y ? Math.hypot(dx, dy) : Math.abs(waveDistance);
    const falloff = waveFalloff(falloffDistance, falloff_radius);
    if (!falloff) return point;
    const displacement = amplitude * falloff * waveValue(waveDistance, travel, width, narrowness, use_cyclic) *
      vertexGroupInfluence(mesh, id, vertex_group, invert_vertex_group);
    point[2] += displacement;
    return point;
  });

  const normals = new Map([...mesh.verts.keys()].map(id => [id, [0, 0, 0]]));
  for (const face of mesh.faces.values()) {
    const polygonNormal = [0, 0, 0];
    for (let i = 0; i < face.length; i++) {
      const current = mesh.verts.get(face[i]), next = mesh.verts.get(face[(i + 1) % face.length]);
      polygonNormal[0] += current[1] * next[2] - current[2] * next[1];
      polygonNormal[1] += current[2] * next[0] - current[0] * next[2];
      polygonNormal[2] += current[0] * next[1] - current[1] * next[0];
    }
    const normalLength = Math.hypot(...polygonNormal);
    if (!normalLength) continue;
    for (let axis = 0; axis < 3; axis++) polygonNormal[axis] /= normalLength;
    // Blender builds vertex normals from polygon normals weighted by each corner angle.
    for (let i = 0; i < face.length; i++) {
      const current = mesh.verts.get(face[i]), next = mesh.verts.get(face[(i + 1) % face.length]);
      const previous = mesh.verts.get(face[(i + face.length - 1) % face.length]);
      const a = previous.map((value, axis) => value - current[axis]);
      const b = next.map((value, axis) => value - current[axis]);
      const denominator = Math.hypot(...a) * Math.hypot(...b);
      if (!denominator) continue;
      const cornerAngle = Math.acos(Math.max(-1, Math.min(1, a.reduce((sum, value, axis) => sum + value * b[axis], 0) / denominator)));
      const sum = normals.get(face[i]);
      for (let axis = 0; axis < 3; axis++) sum[axis] += polygonNormal[axis] * cornerAngle;
    }
  }
  const result = Object.assign(Object.create(Object.getPrototypeOf(mesh)), structuredClone(mesh));
  for (const [id, point] of result.verts) {
    const original = mesh.verts.get(id);
    const dx = use_x ? original[0] - start_position_x : 0;
    const dy = use_y ? original[1] - start_position_y : 0;
    const waveDistance = use_x && use_y ? Math.hypot(dx, dy) : use_x ? dx : dy;
    const falloffDistance = use_x && use_y ? Math.hypot(dx, dy) : Math.abs(waveDistance);
    const value = amplitude * waveFalloff(falloffDistance, falloff_radius) *
      waveValue(waveDistance, travel, width, narrowness, use_cyclic) *
      vertexGroupInfluence(mesh, id, vertex_group, invert_vertex_group);
    const normal = normals.get(id);
    const length = Math.hypot(...normal) || 1;
    const components = [use_normal_x, use_normal_y, use_normal_z];
    for (let axis = 0; axis < 3; axis++) if (components[axis]) point[axis] += value * normal[axis] / length;
  }
  return result;
}
