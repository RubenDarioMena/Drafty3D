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

function frameFor(points, normal = faceNormal(points)) {
  const edge = sub(points[1], points[0]);
  const tangent = normalize(sub(edge, mul(normal, dot(edge, normal))));
  const bitangent = normalize(cross(normal, tangent));
  return { tangent, bitangent, normal };
}

function nearestPolygon(point, target) {
  let nearest = null;
  const faces = [...target.faces.values()];
  const triangles = target.loopTriangles ?? target.triangles ?? faces.flatMap((face, faceIndex) =>
    Array.from({ length: face.length - 2 }, (_, i) => [faceIndex, [face[0], face[i + 1], face[i + 2]]])
  );
  for (const [faceIndex, triangleIds] of triangles) {
    const face = faces[faceIndex];
    if (!face) continue;
    const triangle = triangleIds.map(id => face.indexOf(id));
    if (triangle.includes(-1)) continue;
    const points = face.map(id => Array.from(target.verts.get(id)));
    const hit = closestTriangle(point, ...triangle.map(corner => points[corner]));
    const distance = dot(sub(point, hit.point), sub(point, hit.point));
    if (!nearest || distance < nearest.distance) nearest = {
      face, faceIndex, points, point: hit.point, distance, normal: faceNormal(points),
      triangle, bary: hit.bary,
    };
  }
  return nearest;
}

function projectToPlane(point, origin, normal) {
  return sub(point, mul(normal, dot(sub(point, origin), normal)));
}

function polygonCoordinates(point, face, positions) {
  const points = face.map(id => positions.get(id));
  const normal = faceNormal(points);
  const frame = frameFor(points, normal);
  if (!length(normal) || !length(frame.tangent) || !length(frame.bitangent)) return null;
  const projected = projectToPlane(point, points[0], normal);
  const to2 = value => {
    const delta = sub(value, points[0]);
    return [dot(delta, frame.tangent), dot(delta, frame.bitangent)];
  };
  return { points, normal, frame, projected, q: to2(projected), ring: points.map(to2) };
}

function pointInPolygon2(point, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    const crosses = (a[1] > point[1]) !== (b[1] > point[1]) &&
      point[0] < ((b[0] - a[0]) * (point[1] - a[1])) / (b[1] - a[1]) + a[0];
    if (crosses) inside = !inside;
  }
  return inside;
}

function meanValueWeights(point, ring) {
  const distances = ring.map(value => Math.hypot(value[0] - point[0], value[1] - point[1]));
  const epsilon = 1e-7;
  for (let i = 0; i < distances.length; i++) {
    if (distances[i] < epsilon) return ring.map((_, j) => i === j ? 1 : 0);
  }
  for (let i = 0; i < ring.length; i++) {
    const j = (i + 1) % ring.length;
    const edge = [ring[j][0] - ring[i][0], ring[j][1] - ring[i][1]];
    const from = [point[0] - ring[i][0], point[1] - ring[i][1]];
    const t = (from[0] * edge[0] + from[1] * edge[1]) / dot(edge, edge);
    const edgeLength = Math.hypot(edge[0], edge[1]);
    if (t >= 0 && t <= 1 && Math.abs(from[0] * edge[1] - from[1] * edge[0]) < epsilon * Math.max(1, edgeLength)) {
      return ring.map((_, k) => k === i ? 1 - t : k === j ? t : 0);
    }
  }
  const halfAngles = [];
  for (let i = 0; i < ring.length; i++) {
    const a = [ring[i][0] - point[0], ring[i][1] - point[1]];
    const b = [ring[(i + 1) % ring.length][0] - point[0], ring[(i + 1) % ring.length][1] - point[1]];
    const denominator = distances[i] * distances[(i + 1) % ring.length] + dot(a, b);
    const tangent = (a[0] * b[1] - a[1] * b[0]) / denominator;
    halfAngles.push(Number.isFinite(tangent) ? tangent : 0);
  }
  const weights = halfAngles.map((value, i) => (value + halfAngles[(i + ring.length - 1) % ring.length]) / distances[i]);
  const total = weights.reduce((sum, value) => sum + value, 0);
  return Number.isFinite(total) && Math.abs(total) > 1e-12 ? weights.map(value => value / total) : null;
}

function closestSegment2(point, a, b) {
  const edge = [b[0] - a[0], b[1] - a[1]];
  const denominator = dot(edge, edge);
  const amount = denominator ? Math.max(0, Math.min(1, ((point[0] - a[0]) * edge[0] + (point[1] - a[1]) * edge[1]) / denominator)) : 0;
  const hit = [a[0] + edge[0] * amount, a[1] + edge[1] * amount];
  return { amount, distance: Math.hypot(point[0] - hit[0], point[1] - hit[1]) };
}

function barycentric2(point, a, b, c) {
  const ab = [b[0] - a[0], b[1] - a[1]], ac = [c[0] - a[0], c[1] - a[1]], ap = [point[0] - a[0], point[1] - a[1]];
  const denominator = ab[0] * ac[1] - ab[1] * ac[0];
  if (Math.abs(denominator) < 1e-12) return null;
  const wb = (ap[0] * ac[1] - ap[1] * ac[0]) / denominator;
  const wc = (ab[0] * ap[1] - ab[1] * ap[0]) / denominator;
  return [1 - wb - wc, wb, wc];
}

function bindPolygon(point, face, positions) {
  const geometry = polygonCoordinates(point, face, positions);
  if (!geometry) return null;
  const { points, normal, projected, q, ring } = geometry;
  const centroid = mul(points.reduce((sum, value) => add(sum, value), [0, 0, 0]), 1 / points.length);
  const centroid2 = mul(ring.reduce((sum, value) => add(sum, value), [0, 0]), 1 / ring.length);
  const inside = pointInPolygon2(q, ring);
  if (inside) {
    const weights = meanValueWeights(q, ring);
    if (!weights) return null;
    const bound = points.reduce((sum, value, i) => add(sum, mul(value, weights[i])), [0, 0, 0]);
    return { mode: 'NGON', face, corners: face.map((_, i) => i), weights,
      normal_dist: dot(sub(point, bound), normal), projected, centroid, normal,
      projected_distance: Math.hypot(q[0] - centroid2[0], q[1] - centroid2[1]),
      point_distance: length(sub(point, centroid)), centroid2, q, ring };
  }
  const angular = candidateAngle(point, face, positions);
  if (!angular) return null;
  const rotated = Array.from({ length: face.length }, (_, i) => (angular.nearestEdge + i) % face.length);
  const a = rotated[0], b = rotated[1];
  const centroidBary = barycentric2(q, centroid2, ring[a], ring[b]);
  const closestCorner = angular.corner;
  const triangleCorners = face.length === 3 ? [0, 1, 2] : [
    (closestCorner + face.length - 1) % face.length, closestCorner, (closestCorner + 1) % face.length,
  ];
  const triangleBary = barycentric2(q, ...triangleCorners.map(index => ring[index]));
  if (!centroidBary || !triangleBary) return null;
  const centroidWeights = [centroidBary[1], centroidBary[2], centroidBary[0]];
  const centroidBound = add(add(mul(points[a], centroidWeights[0]), mul(points[b], centroidWeights[1])), mul(centroid, centroidWeights[2]));
  const triangleBound = triangleCorners.reduce((sum, corner, i) => add(sum, mul(points[corner], triangleBary[i])), [0, 0, 0]);
  const common = { face, normal_dist: dot(sub(point, centroidBound), normal), projected, centroid, normal,
    projected_distance: Math.hypot(q[0] - centroid2[0], q[1] - centroid2[1]),
    point_distance: length(sub(point, centroid)), centroid2, q, ring };
  const centroidBind = { ...common, mode: 'CENTROID', corners: [a, b], weights: centroidWeights };
  const loopBind = { ...common, mode: 'LOOPTRI', corners: triangleCorners, weights: triangleBary,
    normal_dist: dot(sub(point, triangleBound), normal) };
  return [centroidBind, loopBind];
}

function candidateAngle(point, face, positions) {
  const geometry = polygonCoordinates(point, face, positions);
  if (!geometry || face.length < 3) return null;
  const { ring } = geometry;
  const center = mul(ring.reduce((sum, value) => add(sum, value), [0, 0]), 1 / ring.length);
  let nearestEdge = 0, nearestEdgeDistance = Infinity, nearestEdgeAmount = 0;
  for (let i = 0; i < ring.length; i++) {
    const hit = closestSegment2(geometry.q, ring[i], ring[(i + 1) % ring.length]);
    const tieTolerance = 1e-12 * Math.max(1, hit.distance, nearestEdgeDistance);
    if (hit.distance < nearestEdgeDistance - tieTolerance || Math.abs(hit.distance - nearestEdgeDistance) <= tieTolerance) {
      nearestEdgeDistance = hit.distance;
      nearestEdge = i;
      nearestEdgeAmount = hit.amount;
    }
  }
  const edgeEnd = (nearestEdge + 1) % face.length;
  const corner = nearestEdgeAmount > 0.5 ? edgeEnd : nearestEdge;
  const previous = (corner + face.length - 1) % face.length;
  const next = (corner + 1) % face.length;
  const midpointBefore = mul(add(ring[previous], ring[corner]), 0.5);
  const midpointAfter = mul(add(ring[corner], ring[next]), 0.5);
  const rayA = sub(midpointBefore, center), rayB = sub(midpointAfter, center);
  const angle = Math.acos(Math.max(-1, Math.min(1, dot(rayA, rayB) / (length(rayA) * length(rayB) || 1))));
  const distanceToLine = (a, b) => {
    const edge = sub(b, a), from = sub(center, a);
    return Math.abs(from[0] * edge[1] - from[1] * edge[0]) / (length(edge) || 1);
  };
  const lineA = distanceToLine(ring[previous], ring[corner]);
  const lineB = distanceToLine(ring[corner], ring[next]);
  const projDistance = Math.hypot(geometry.q[0] - center[0], geometry.q[1] - center[1]);
  const pointDistance = length(sub(point, mul(geometry.points.reduce((sum, value) => add(sum, value), [0, 0, 0]), 1 / face.length)));
  const direction = [geometry.q[0] - center[0], geometry.q[1] - center[1]];
  const signed = ray => Math.atan2(direction[0] * ray[1] - direction[1] * ray[0], dot(direction, ray));
  const cornerRay = sub(ring[corner], center);
  const fixedA = Math.abs(Math.atan2(cornerRay[0] * rayA[1] - cornerRay[1] * rayA[0], dot(cornerRay, rayA)));
  const fixedB = Math.abs(Math.atan2(cornerRay[0] * rayB[1] - cornerRay[1] * rayB[0], dot(cornerRay, rayB)));
  const angularGapA = Math.abs(signed(rayA));
  const angularGapB = Math.abs(signed(rayB));
  const angularRatio = Math.min(1, angularGapA / Math.max(1e-12, fixedA), angularGapB / Math.max(1e-12, fixedB));
  const angularBlend = Math.sin(Math.PI * 0.5 * angularRatio);
  const cornerArea = Math.abs((ring[previous][0] - ring[corner][0]) * (ring[next][1] - ring[corner][1]) -
    (ring[previous][1] - ring[corner][1]) * (ring[next][0] - ring[corner][0])) * 0.5;
  const acrossLength = length(sub(ring[previous], ring[next]));
  const baseDistance = acrossLength ? cornerArea / acrossLength * Math.SQRT2 : 0;
  const inside = pointInPolygon2(geometry.q, ring);
  const minLineDistance = Math.min(lineA, lineB);
  const insideMix = minLineDistance > 1e-12 ? Math.min(1, projDistance / minLineDistance) : 1;
  const distanceScale = inside ? baseDistance * insideMix + (lineA + lineB) * 0.5 * (1 - insideMix) : baseDistance;
  return { angle: Number.isFinite(angle) ? angle : 0, projected_distance: projDistance,
    point_distance: pointDistance, projected_scale: distanceScale > 1e-12 ? projDistance / distanceScale : 0,
    nearestEdge, nearestEdgeAmount, corner, previous, next, ratio: angularRatio, angularBlend, baseDistance, selected: corner };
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

/** Build Blender-style per-source-vertex bindings to the target's nearby polygons. */
export function bindSurfaceDeform(mesh, target, settings = {}) {
  const { falloff = 4, vertex_group = '', invert_vertex_group = false, use_sparse_bind = false } = { ...surfaceDeformDefaults, ...settings };
  if (!(falloff >= 0) || !Number.isFinite(falloff)) throw new RangeError('Invalid Surface Deform falloff');
  const transformedTarget = targetVertices(target, { transform: target.transform, sourceTransform: mesh.transform });
  const targetInSourceSpace = { ...target, verts: new Map(transformedTarget) };
  const vertexPolygons = new Map([...target.verts.keys()].map(id => [id, []]));
  for (const [faceIndex, face] of [...target.faces.values()].entries()) {
    for (const id of face) vertexPolygons.get(id)?.push(faceIndex);
  }
  const records = [];
  for (const [sourceId, sourcePoint] of mesh.verts) {
    const point = Array.from(sourcePoint);
    const group = vertexGroupInfluence(mesh, sourceId, vertex_group, invert_vertex_group);
    if (use_sparse_bind && group <= 0) { records.push({ source: sourceId, binds: [] }); continue; }
    const nearest = nearestPolygon(point, targetInSourceSpace);
    if (!nearest) { records.push({ source: sourceId, binds: [] }); continue; }
    const candidates = [];
    const seen = new Set();
    let closestVertex = nearest.face[0], vertexDistance = Infinity;
    for (const vertexId of nearest.face) {
      const delta = sub(transformedTarget.get(vertexId), nearest.point);
      const distance = dot(delta, delta);
      if (distance < vertexDistance) { vertexDistance = distance; closestVertex = vertexId; }
    }
    for (const vertexId of [closestVertex]) {
      for (const faceIndex of vertexPolygons.get(vertexId) ?? []) {
        if (seen.has(faceIndex)) continue;
        seen.add(faceIndex);
        const face = [...target.faces.values()][faceIndex];
        const bindings = bindPolygon(point, face, transformedTarget);
        const angle = candidateAngle(point, face, transformedTarget);
        if (bindings && angle) {
          const modes = Array.isArray(bindings) ? bindings : [bindings];
          for (const binding of modes) {
            const modeFactor = binding.mode === 'CENTROID' ? 1 - angle.angularBlend :
              binding.mode === 'LOOPTRI' ? angle.angularBlend : 1;
            if (modeFactor > 1e-12) candidates.push({ ...binding, faceIndex, polygonWeight: 0, angular: angle, modeFactor });
          }
        }
      }
    }
    const polygonDistances = new Map();
    for (const binding of candidates) polygonDistances.set(binding.faceIndex, binding.point_distance);
    const averageDistance = polygonDistances.size ?
      [...polygonDistances.values()].reduce((sum, distance) => sum + distance, 0) / polygonDistances.size : 0;
    const rawWeights = candidates.map(binding => {
      const normalizedPointDistance = averageDistance > 1e-12 ? binding.point_distance / averageDistance : 1;
      const projectionFactor = Math.max(1e-12, binding.angular.projected_scale);
      const pointFactor = Math.max(1e-12, normalizedPointDistance);
      const epsilon = 1.1920928955078125e-7;
      const projectionTerm = Math.pow(projectionFactor, falloff);
      const pointTerm = Math.pow(pointFactor, falloff);
      const weight = ((binding.angular.angle / Math.PI) * binding.modeFactor) /
        ((projectionTerm < epsilon ? 1 : projectionTerm) * (pointTerm < epsilon ? 1 : pointTerm));
      return Number.isFinite(weight) && weight > 0 ? weight : 0;
    });
    const totalWeight = rawWeights.reduce((sum, weight) => sum + weight, 0);
    if (totalWeight > 0) candidates.forEach((binding, index) => { binding.polygonWeight = rawWeights[index] / totalWeight; });
    records.push({ source: sourceId, binds: candidates.map(({ faceIndex, mode, corners, weights, normal_dist, polygonWeight }) => ({
      face: faceIndex, mode, corners, weights, normal_dist, polygonWeight,
    })) });
  }
  return { version: 2, targetVertexIds: [...target.verts.keys()], targetRest: [...transformedTarget],
    targetFaces: [...target.faces.values()].map(face => [...face]), records };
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
  const targetFaces = bind_data.targetFaces ?? [...(targetObject.mesh.faces?.values?.() ?? [])];
  const result = cloneMesh(mesh);
  const records = new Map((bind_data.records ?? []).map(record => [record.source, record]));
  for (const [id, source] of mesh.verts) {
    const binding = records.get(id);
    if (!binding?.binds?.length) continue;
    let deformed = [0, 0, 0];
    for (const bind of binding.binds) {
      const faceIds = bind_data.targetFaces?.[bind.face];
      if (!faceIds) continue;
      const currentFace = faceIds.map(targetId => current.get(targetId));
      if (currentFace.some(point => !point)) continue;
      const modePoint = (weights, ids) => ids.reduce((sum, targetId, i) => {
        const targetPoint = current.get(targetId);
        return targetPoint ? add(sum, mul(targetPoint, weights[i] ?? 0)) : sum;
      }, [0, 0, 0]);
      let point, normal;
      if (bind.mode === 'CENTROID') {
        const [firstCorner, secondCorner] = bind.corners;
        const firstId = faceIds[firstCorner], secondId = faceIds[secondCorner];
        const centroid = mul(currentFace.reduce((sum, value) => add(sum, value), [0, 0, 0]), 1 / currentFace.length);
        point = add(add(mul(current.get(firstId), bind.weights[0]), mul(current.get(secondId), bind.weights[1])), mul(centroid, bind.weights[2]));
        normal = faceNormal(currentFace);
      } else {
        const ids = bind.corners.map(corner => faceIds[corner]);
        point = modePoint(bind.weights, ids);
        if (bind.mode === 'LOOPTRI') normal = faceNormal(currentFace);
        else normal = faceNormal(currentFace);
      }
      const targetPoint = add(point, mul(normal, bind.normal_dist));
      deformed = add(deformed, mul(targetPoint, bind.polygonWeight));
    }
    const group = vertexGroupInfluence(mesh, id, vertex_group, invert_vertex_group);
    const influence = strength * group;
    result.verts.set(id, new Float64Array(add(Array.from(source), mul(sub(deformed, Array.from(source)), influence))));
  }
  return result;
}
