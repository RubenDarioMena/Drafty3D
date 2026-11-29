import { vertexGroupInfluence } from './influence.js';

export const surfaceDeformDefaults = Object.freeze({
  target: null,
  falloff: 4,
  strength: 1,
  use_sparse_bind: false,
  vertex_group: '',
  invert_vertex_group: false,
  is_bound: false,
  bind_data: null,
});

const add = (a, b) => a.map((value, axis) => value + b[axis]);
const sub = (a, b) => a.map((value, axis) => value - b[axis]);
const mul = (a, factor) => a.map(value => value * factor);
const dot = (a, b) => a.reduce((sum, value, axis) => sum + value * b[axis], 0);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const length = a => Math.hypot(...a);
const normalize = a => { const n = length(a); return n ? mul(a, 1 / n) : [0, 0, 0]; };
const cloneMesh = mesh => Object.assign(Object.create(Object.getPrototypeOf(mesh)), structuredClone(mesh));

function closestTriangle(point, a, b, c) {
  const ab = sub(b, a), ac = sub(c, a), ap = sub(point, a);
  const d1 = dot(ab, ap), d2 = dot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return { point: a, bary: [1, 0, 0] };
  const bp = sub(point, b), d3 = dot(ab, bp), d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return { point: b, bary: [0, 1, 0] };
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const t = d1 / (d1 - d3);
    return { point: add(a, mul(ab, t)), bary: [1 - t, t, 0] };
  }
  const cp = sub(point, c), d5 = dot(ab, cp), d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return { point: c, bary: [0, 0, 1] };
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const t = d2 / (d2 - d6);
    return { point: add(a, mul(ac, t)), bary: [1 - t, 0, t] };
  }
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const t = (d4 - d3) / ((d4 - d3) + (d5 - d6));
    return { point: add(b, mul(sub(c, b), t)), bary: [0, 1 - t, t] };
  }
  const inverse = 1 / (va + vb + vc), v = vb * inverse, w = vc * inverse;
  return { point: add(a, add(mul(ab, v), mul(ac, w))), bary: [1 - v - w, v, w] };
}

function faceNormal(points) {
  let normal = [0, 0, 0];
  for (let i = 0; i < points.length; i++) normal = add(normal, cross(points[i], points[(i + 1) % points.length]));
  return normalize(normal);
}

function frameFor(points) {
  const normal = faceNormal(points);
  const tangent = normalize(sub(points[1], points[0]));
  const bitangent = normalize(cross(normal, tangent));
  return { tangent, bitangent, normal };
}

function nearestPolygon(point, target) {
  let nearest = null;
  for (const [faceIndex, face] of [...target.faces.values()].entries()) {
    const points = face.map(id => Array.from(target.verts.get(id)));
    for (let i = 1; i + 1 < face.length; i++) {
      const hit = closestTriangle(point, points[0], points[i], points[i + 1]);
      const distance = dot(sub(point, hit.point), sub(point, hit.point));
      if (!nearest || distance < nearest.distance) nearest = {
        face, faceIndex, points, point: hit.point, distance, normal: faceNormal(points),
        triangle: [0, i, i + 1], bary: hit.bary,
      };
    }
  }
  return nearest;
}

function polygonWeights(point, face, positions) {
  const points = face.map(id => positions.get(id));
  const normal = faceNormal(points);
  const x = normalize(sub(points[1], points[0]));
  const y = normalize(cross(normal, x));
  if (!length(normal) || !length(x) || !length(y)) return null;
  const origin = points[0];
  const p = sub(point, origin);
  const q = [dot(p, x), dot(p, y)];
  const ring = points.map(value => { const delta = sub(value, origin); return [dot(delta, x), dot(delta, y)]; });
  const distances = ring.map(value => Math.hypot(value[0] - q[0], value[1] - q[1]));
  const epsilon = 1e-10;
  for (let i = 0; i < distances.length; i++) {
    if (distances[i] < epsilon) return new Map([[face[i], 1]]);
  }
  for (let i = 0; i < ring.length; i++) {
    const j = (i + 1) % ring.length;
    const edge = [ring[j][0] - ring[i][0], ring[j][1] - ring[i][1]];
    const from = [q[0] - ring[i][0], q[1] - ring[i][1]];
    const t = (from[0] * edge[0] + from[1] * edge[1]) / (edge[0] * edge[0] + edge[1] * edge[1]);
    if (t >= 0 && t <= 1 && Math.abs(from[0] * edge[1] - from[1] * edge[0]) < epsilon) {
      return new Map([[face[i], 1 - t], [face[j], t]]);
    }
  }
  const tangent = [];
  for (let i = 0; i < ring.length; i++) {
    const a = [ring[i][0] - q[0], ring[i][1] - q[1]], b0 = ring[(i + 1) % ring.length];
    const b = [b0[0] - q[0], b0[1] - q[1]];
    const cosine = (a[0] * b[0] + a[1] * b[1]) / (distances[i] * distances[(i + 1) % ring.length]);
    const sine = (a[0] * b[1] - a[1] * b[0]) / (distances[i] * distances[(i + 1) % ring.length]);
    const halfAngleTangent = sine / (1 + cosine);
    tangent.push(Number.isFinite(halfAngleTangent) ? halfAngleTangent : 0);
  }
  const weights = tangent.map((value, i) => (value + tangent[(i + ring.length - 1) % ring.length]) / distances[i]);
  const total = weights.reduce((sum, value) => sum + value, 0);
  if (!Number.isFinite(total) || Math.abs(total) < 1e-12) return null;
  return new Map(face.map((id, i) => [id, weights[i] / total]));
}

function targetVertices(mesh, targetInfo) {
  const transform = targetInfo?.transform ?? mesh.transform;
  // The modifier data model carries ordinary object transforms as simple TRS.
  // Convert target-local bind coordinates into the source object's local frame.
  const sourceTransform = targetInfo?.sourceTransform ?? {};
  const apply = (point, object, inverse = false) => {
    const location = object?.location ?? [0, 0, 0], rotation = (object?.rotation ?? [0, 0, 0]).map(v => v * Math.PI / 180), scale = object?.scale ?? [1, 1, 1];
    let result = inverse ? point.map((v, i) => v - location[i]) : point.map((v, i) => v * scale[i]);
    const axes = inverse ? [2, 1, 0] : [0, 1, 2];
    for (const axis of axes) {
      const a = (axis + 1) % 3, b = (axis + 2) % 3;
      const angle = rotation[axis] * (inverse ? -1 : 1), c = Math.cos(angle), s = Math.sin(angle);
      [result[a], result[b]] = [c * result[a] - s * result[b], s * result[a] + c * result[b]];
    }
    return inverse ? result.map((v, i) => v / scale[i]) : result.map((v, i) => v + location[i]);
  };
  return new Map([...mesh.verts].map(([id, point]) => [id, apply(apply(Array.from(point), transform), sourceTransform, true)]));
}

function falloffWeight(distance, falloff) {
  if (falloff <= 0 || distance >= falloff) return 0;
  const x = 1 - distance / falloff;
  // Smooth first-pass fade; Blender 5.3's precise binding weights are tracked
  // by the fixture TODO until the full polygon-neighborhood algorithm lands.
  return x * x * (3 - 2 * x);
}

/** Build per-source-vertex target polygon bindings, retaining the selected bind mode. */
export function bindSurfaceDeform(mesh, target, settings = {}) {
  const { falloff = 4, vertex_group = '', invert_vertex_group = false } = { ...surfaceDeformDefaults, ...settings };
  if (!(falloff >= 0) || !Number.isFinite(falloff)) throw new RangeError('Invalid Surface Deform falloff');
  const transformedTarget = targetVertices(target, { transform: target.transform, sourceTransform: mesh.transform });
  const records = [];
  for (const [sourceId, sourcePoint] of mesh.verts) {
    const point = Array.from(sourcePoint);
    const nearest = nearestPolygon(point, { ...target, verts: new Map([...transformedTarget].map(([id, value]) => [id, value])) });
    if (!nearest) { records.push({ source: sourceId, mode: 'NONE', weights: [], distance: 0 }); continue; }
    const face = nearest.face;
    const projectionWeights = polygonWeights(nearest.point, face, transformedTarget);
    let weights, mode;
    if (projectionWeights) {
      mode = 'POLYGON';
      weights = [...projectionWeights];
    } else {
      mode = 'TRIANGLE';
      weights = nearest.triangle.map((corner, i) => [face[corner], nearest.bary[i]]);
    }
    // Bind the selected nearest polygon. Blender's multi-polygon neighborhood
    // and polygon/loop/triangle mode selection are not yet reproduced; the
    // fixture TODO records the current position error.
    const frame = frameFor(nearest.points);
    const offset = sub(point, nearest.point);
    const localOffset = [dot(offset, frame.tangent), dot(offset, frame.bitangent), dot(offset, frame.normal)];
    const influence = falloffWeight(Math.sqrt(nearest.distance), falloff);
    records.push({ source: sourceId, mode, face: nearest.faceIndex, faceVertices: face, weights,
      distance: Math.sqrt(nearest.distance), influence, localOffset });
  }
  return { version: 1, targetVertexIds: [...target.verts.keys()], targetRest: [...transformedTarget], records };
}

export function evaluateSurfaceDeform(mesh, settings = {}) {
  const { target, falloff, strength, use_sparse_bind, vertex_group, invert_vertex_group, is_bound, bind_data, targets } = { ...surfaceDeformDefaults, ...settings };
  if (!Number.isFinite(falloff) || falloff < 0 || !Number.isFinite(strength) || typeof use_sparse_bind !== 'boolean' ||
      typeof invert_vertex_group !== 'boolean' || typeof is_bound !== 'boolean') throw new RangeError('Invalid Surface Deform settings');
  if (!is_bound || !bind_data || target == null || !mesh.verts.size) return mesh;
  const targetObject = targets?.find(item => item.name === target);
  if (!targetObject?.mesh) throw new RangeError('Missing Surface Deform target: ' + target);
  const current = targetVertices(targetObject.mesh, { transform: targetObject.transform, sourceTransform: mesh.transform });
  const rest = new Map(bind_data.targetRest ?? []);
  const result = cloneMesh(mesh);
  const records = new Map((bind_data.records ?? []).map(record => [record.source, record]));
  for (const [id, source] of mesh.verts) {
    const binding = records.get(id);
    if (!binding || !binding.weights?.length) continue;
    let displacement = [0, 0, 0];
    let boundPoint = [0, 0, 0];
    for (const [targetId, weight] of binding.weights) {
      const before = rest.get(targetId), after = current.get(targetId);
      if (before && after) {
        displacement = add(displacement, mul(sub(after, before), weight));
        boundPoint = add(boundPoint, mul(after, weight));
      }
    }
    const framePoints = binding.faceVertices.map(targetId => current.get(targetId)).filter(Boolean);
    if (framePoints.length >= 3 && binding.localOffset) {
      const frame = frameFor(framePoints);
      const offset = add(add(mul(frame.tangent, binding.localOffset[0]), mul(frame.bitangent, binding.localOffset[1])), mul(frame.normal, binding.localOffset[2]));
      boundPoint = add(boundPoint, offset);
      displacement = sub(boundPoint, Array.from(source));
    }
    const group = vertexGroupInfluence(mesh, id, vertex_group, invert_vertex_group);
    const influence = strength * group * (binding.influence ?? 1);
    result.verts.set(id, new Float64Array(add(Array.from(source), mul(displacement, influence))));
  }
  return result;
}
