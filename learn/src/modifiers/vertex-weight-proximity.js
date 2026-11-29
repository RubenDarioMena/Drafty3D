import { Euler, Matrix4, Quaternion, Vector3 } from 'three';
import { vertexGroupInfluence, weightFalloff } from './influence.js';
import { createBlenderRng } from './blender-rng.js';

export const vertexWeightProximityDefaults = Object.freeze({
  target: null, proximity_mode: 'OBJECT', proximity_geometry: ['VERTEX'],
  min_dist: 0, max_dist: 1, falloff_type: 'LINEAR', invert_falloff: false,
  normalize: false, mask_constant: 1, mask_vertex_group: '', invert_mask_vertex_group: false,
  modifier_name: 'Vertex_Weight_Proximity',
});

const clone = mesh => Object.assign(Object.create(Object.getPrototypeOf(mesh)), structuredClone(mesh));
const sub = (a, b) => a.map((value, i) => value - b[i]);
const dot = (a, b) => a.reduce((sum, value, i) => sum + value * b[i], 0);

function matrix(transform = {}) {
  if (transform.matrix?.length === 16) return new Matrix4().fromArray(transform.matrix);
  const location = transform.location ?? [0, 0, 0];
  const rotation = transform.rotation ?? [0, 0, 0];
  const scale = transform.scale ?? [1, 1, 1];
  return new Matrix4().compose(new Vector3(...location), new Quaternion().setFromEuler(
    new Euler(...rotation.map(value => value * Math.PI / 180), 'ZYX')),
  new Vector3(...scale));
}

function closestSegment(p, a, b) {
  const ab = sub(b, a), denominator = dot(ab, ab);
  const t = denominator ? Math.max(0, Math.min(1, dot(sub(p, a), ab) / denominator)) : 0;
  return a.map((value, axis) => value + ab[axis] * t);
}

function closestTriangle(p, a, b, c) {
  const ab = sub(b, a), ac = sub(c, a), ap = sub(p, a);
  const d1 = dot(ab, ap), d2 = dot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return a;
  const bp = sub(p, b), d3 = dot(ab, bp), d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return b;
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return closestSegment(p, a, b);
  const cp = sub(p, c), d5 = dot(ab, cp), d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return c;
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return closestSegment(p, a, c);
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) return closestSegment(p, b, c);
  const inverse = 1 / (va + vb + vc), v = vb * inverse, w = vc * inverse;
  return a.map((value, axis) => value + ab[axis] * v + ac[axis] * w);
}

function distanceToTarget(point, target, geometry) {
  const targetMesh = target.mesh ?? target.geometry;
  const transform = target.transform ?? targetMesh?.transform ?? {};
  const objectToLocal = matrix(transform).invert();
  if (!targetMesh || !geometry.length) return Math.hypot(...point.map((value, axis) => value - (transform.location?.[axis] ?? 0)));
  const query = new Vector3(...point).applyMatrix4(objectToLocal).toArray();
  const points = targetMesh.verts instanceof Map ? [...targetMesh.verts.values()].map(p => Array.from(p))
    : (targetMesh.verts ?? []).map(p => Array.from(p));
  let best = Infinity;
  const distance = candidate => { best = Math.min(best, Math.hypot(...sub(query, candidate))); };
  if (geometry.includes('VERTEX')) for (const p of points) distance(p);
  const faces = targetMesh.faces instanceof Map ? [...targetMesh.faces.values()] : targetMesh.faces ?? [];
  const edges = targetMesh.edges instanceof Map ? [...targetMesh.edges.values()] : targetMesh.edges ?? [];
  if (geometry.includes('EDGE')) {
    const sourceEdges = edges.length ? edges : faces.flatMap(face => face.map((v, i) => [v, face[(i + 1) % face.length]]));
    for (const [a, b] of sourceEdges) distance(closestSegment(query, points[a], points[b]));
  }
  if (geometry.includes('FACE')) for (const face of faces) {
    for (let i = 1; i + 1 < face.length; i++) distance(closestTriangle(query, points[face[0]], points[face[i]], points[face[i + 1]]));
  }
  return best;
}

function normalizeGroup(mesh, group) {
  const vertices = [...mesh.verts.keys()].filter(vertex => mesh.vertexWeights.get(vertex)?.has(group));
  const values = vertices.map(vertex => mesh.vertexGroupWeight(vertex, group));
  const minimum = Math.min(...values), maximum = Math.max(...values), range = maximum - minimum;
  if (range > 0) for (let i = 0; i < vertices.length; i++) {
    mesh.setVertexGroupWeight(vertices[i], group, (values[i] - minimum) / range);
  }
}

export function evaluateVertexWeightProximity(mesh, settings) {
  const { target, targets, vertex_group = '', proximity_mode, proximity_geometry, min_dist, max_dist,
    falloff_type, invert_falloff, normalize, mask_constant, mask_vertex_group, invert_mask_vertex_group,
    modifier_name } =
    { ...vertexWeightProximityDefaults, ...settings };
  if (!['OBJECT', 'GEOMETRY'].includes(proximity_mode) ||
      typeof modifier_name !== 'string' || typeof mask_vertex_group !== 'string' ||
      ![min_dist, max_dist, mask_constant].every(Number.isFinite) || mask_constant < 0 || mask_constant > 1 ||
      [invert_falloff, normalize, invert_mask_vertex_group].some(value => typeof value !== 'boolean')) {
    throw new RangeError('Invalid Vertex Weight Proximity settings');
  }
  const geometry = Array.isArray(proximity_geometry) ? proximity_geometry : [proximity_geometry];
  if (!geometry.length || geometry.some(value => !['VERTEX', 'EDGE', 'FACE'].includes(value))) throw new RangeError('Invalid proximity geometry');
  if (!vertex_group || !mesh.vertexGroups.includes(vertex_group) || !mesh.verts.size || target == null) return mesh;
  const object = targets?.find(item => item.name === target);
  if (!object) throw new RangeError('Missing Vertex Weight Proximity target: ' + target);
  const result = clone(mesh);
  if (!['LINEAR', 'SHARP', 'SMOOTH', 'ROOT', 'SPHERE', 'ICON_SPHERECURVE', 'INVERSE_SQUARE', 'STEP', 'RANDOM'].includes(falloff_type)) {
    throw new RangeError('Unsupported weight falloff: ' + falloff_type);
  }
  const random = falloff_type === 'RANDOM' ? createBlenderRng(mesh.objectName || modifier_name) : null;
  const sourceTransform = matrix(mesh.transform ?? {});
  const sourceOrigin = new Vector3().setFromMatrixPosition(sourceTransform).toArray();
  const targetTransform = matrix(object.transform ?? object.mesh?.transform ?? {});
  const targetOrigin = new Vector3().setFromMatrixPosition(targetTransform).toArray();
  for (const [id, local] of mesh.verts) {
    if (!mesh.vertexWeights.get(id)?.has(vertex_group)) continue;
    const randomValue = random?.();
    const point = new Vector3(...local).applyMatrix4(sourceTransform).toArray();
    const distance = proximity_mode === 'OBJECT'
      ? Math.hypot(...sub(sourceOrigin, targetOrigin))
      : distanceToTarget(point, object, geometry);
    const ramp = max_dist === min_dist ? (distance >= max_dist ? 1 : 0) : (distance - min_dist) / (max_dist - min_dist);
    let mapped = random ? Math.fround(Math.fround(Math.max(0, Math.min(1, ramp))) * randomValue) :
      weightFalloff(ramp, falloff_type, invert_falloff);
    if (random && invert_falloff) mapped = 1 - mapped;
    const mask = mask_constant * vertexGroupInfluence(mesh, id, mask_vertex_group, invert_mask_vertex_group);
    const value = mesh.vertexWeights.get(id)?.get(vertex_group) ?? 0;
    result.setVertexGroupWeight(id, vertex_group, Math.max(0, Math.min(1, value + (mapped - value) * mask)));
  }
  if (normalize) normalizeGroup(result, vertex_group);
  return result;
}
