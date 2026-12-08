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

const f32 = Math.fround;
const PI = f32(Math.PI);
const HALF_PI = f32(PI * 0.5);
const add = (a, b) => a.map((value, axis) => f32(f32(value) + f32(b[axis])));
const sub = (a, b) => a.map((value, axis) => f32(f32(value) - f32(b[axis])));
const mul = (a, factor) => a.map(value => f32(f32(value) * f32(factor)));
const dot = (a, b) => f32(f32(f32(f32(a[0]) * f32(b[0])) + f32(f32(a[1]) * f32(b[1]))) + f32(f32(a[2] ?? 0) * f32(b[2] ?? 0)));
const cross = (a, b) => [f32(f32(f32(a[1]) * f32(b[2])) - f32(f32(a[2]) * f32(b[1]))),
  f32(f32(f32(a[2]) * f32(b[0])) - f32(f32(a[0]) * f32(b[2]))),
  f32(f32(f32(a[0]) * f32(b[1])) - f32(f32(a[1]) * f32(b[0])))];
const length = a => f32(Math.sqrt(dot(a, a)));
const normalize = a => { const n = length(a); return n ? mul(a, f32(1 / n)) : [0, 0, 0]; };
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

function mapToPlane(point, normal) {
  const axis = normalize(cross(normal, [0, 0, 1]));
  if (!length(axis)) return point.slice(0, 2).map(f32);
  const angle = f32(Math.acos(Math.max(-1, Math.min(1, dot(normal, [0, 0, 1])))));
  const sine = f32(Math.sin(angle)), cosine = f32(Math.cos(angle));
  const axisProjection = f32(dot(axis, point));
  const crossed = cross(axis, point);
  const oneMinusCosine = f32(1 - cosine);
  return [0, 1].map(component => f32(
    f32(f32(point[component] * cosine) + f32(crossed[component] * sine)) +
      f32(f32(axis[component] * axisProjection) * oneMinusCosine),
  ));
}

function polygonCoordinates(point, face, positions) {
  const points = face.map(id => positions.get(id));
  const normal = faceNormal(points);
  if (!length(normal)) return null;
  return { points, normal, q: mapToPlane(point, normal), ring: points.map(value => mapToPlane(value, normal)) };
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

function barycentric2(point, a, b, c) {
  const ab = [b[0] - a[0], b[1] - a[1]], ac = [c[0] - a[0], c[1] - a[1]], ap = [point[0] - a[0], point[1] - a[1]];
  const denominator = ab[0] * ac[1] - ab[1] * ac[0];
  if (Math.abs(denominator) < 1e-12) return null;
  const wb = (ap[0] * ac[1] - ap[1] * ac[0]) / denominator;
  const wc = (ab[0] * ap[1] - ab[1] * ap[0]) / denominator;
  return [1 - wb - wc, wb, wc];
}

function angleNormalized2(a, b) {
  const dotProduct = dot(a, b);
  const delta = dotProduct < 0 ? add(a, b) : sub(a, b);
  const halfChord = f32(f32(Math.sqrt(dot(delta, delta))) * 0.5);
  const halfAngle = f32(Math.asin(f32(Math.max(-1, Math.min(1, halfChord)))));
  return dotProduct < 0 ? f32(PI - f32(halfAngle * 2)) : f32(halfAngle * 2);
}

function bindPolygon(point, face, positions, selectedVertexId) {
  const geometry = polygonCoordinates(point, face, positions);
  if (!geometry) return null;
  const { points, normal, q, ring } = geometry;
  const centroid = mul(points.reduce((sum, value) => add(sum, value), [0, 0, 0]), 1 / points.length);
  const centroid2 = mul(ring.reduce((sum, value) => add(sum, value), [0, 0]), 1 / ring.length);
  const inside = pointInPolygon2(q, ring);
  if (inside) {
    const weights = meanValueWeights(q, ring);
    if (!weights) return null;
    const bound = points.reduce((sum, value, i) => add(sum, mul(value, weights[i])), [0, 0, 0]);
    return { mode: 'NGON', face, corners: face.map((_, i) => i), weights,
      normal_dist: dot(sub(point, bound), normal), point_distance: length(sub(point, centroid)) };
  }
  const angular = candidateAngle(point, face, positions, selectedVertexId);
  if (!angular) return null;
  const a = angular.side === 0 ? angular.previous : angular.corner;
  const b = angular.side === 0 ? angular.corner : angular.next;
  const centroidBary = barycentric2(q, centroid2, ring[a], ring[b]);
  const closestCorner = angular.corner;
  const triangleCorners = [
    (closestCorner + face.length - 1) % face.length, closestCorner, (closestCorner + 1) % face.length,
  ];
  const triangleBary = barycentric2(q, ...triangleCorners.map(index => ring[index]));
  if (!centroidBary || !triangleBary) return null;
  const centroidWeights = [centroidBary[1], centroidBary[2], centroidBary[0]];
  const centroidBound = add(add(mul(points[a], centroidWeights[0]), mul(points[b], centroidWeights[1])), mul(centroid, centroidWeights[2]));
  const triangleBound = triangleCorners.reduce((sum, corner, i) => add(sum, mul(points[corner], triangleBary[i])), [0, 0, 0]);
  const common = { face, normal_dist: dot(sub(point, centroidBound), normal),
    point_distance: length(sub(point, centroid)) };
  const centroidBind = { ...common, mode: 'CENTROID', corners: [a, b], weights: centroidWeights };
  const loopBind = { ...common, mode: 'LOOPTRI', corners: triangleCorners, weights: triangleBary,
    normal_dist: dot(sub(point, triangleBound), normal) };
  return [centroidBind, loopBind];
}

function candidateAngle(point, face, positions, selectedVertexId) {
  const geometry = polygonCoordinates(point, face, positions);
  if (!geometry || face.length < 3) return null;
  const { ring } = geometry;
  const center = mul(ring.reduce((sum, value) => add(sum, value), [0, 0]), 1 / ring.length);
  const corner = selectedVertexId === undefined ? 0 : face.indexOf(selectedVertexId);
  if (corner < 0) return null;
  const previous = (corner + face.length - 1) % face.length;
  const next = (corner + 1) % face.length;
  const midpointBefore = mul(add(ring[previous], ring[corner]), 0.5);
  const midpointAfter = mul(add(ring[corner], ring[next]), 0.5);
  const rayA = sub(midpointBefore, center), rayB = sub(midpointAfter, center);
  const normalizedA = normalize(rayA), normalizedB = normalize(rayB);
  const angle = angleNormalized2(normalizedA, normalizedB);
  const distanceToLine = (a, b) => {
    const edge = sub(b, a), from = sub(center, a);
    const edgeLengthSquared = dot(edge, edge);
    if (!edgeLengthSquared) return length(from);
    const amount = f32(dot(edge, from) / edgeLengthSquared);
    return length(sub(center, add(a, mul(edge, amount))));
  };
  const lineA = distanceToLine(ring[previous], ring[corner]);
  const lineB = distanceToLine(ring[corner], ring[next]);
  const centerDelta = sub(geometry.q, center);
  const projDistance = f32(Math.sqrt(dot(centerDelta, centerDelta)));
  const centroid = mul(geometry.points.reduce((sum, value) => add(sum, value), [0, 0, 0]), 1 / face.length);
  const pointDistance = length(sub(point, centroid));
  const direction = normalize(sub(geometry.q, center));
  const signed = (from, to) => f32(Math.atan2(
    f32(f32(from[0] * to[1]) - f32(from[1] * to[0])), dot(from, to),
  ));
  const cornerRay = sub(ring[corner], center);
  const fixedDirection = normalize(cornerRay);
  const fixedSignedA = signed(fixedDirection, normalizedA);
  const fixedSignedB = signed(fixedDirection, normalizedB);
  const actualSignedA = signed(direction, normalizedA);
  const actualSignedB = signed(direction, normalizedB);
  let gapA = fixedSignedA < 0 ? f32(-actualSignedA) : actualSignedA;
  let gapB = fixedSignedB < 0 ? f32(-actualSignedB) : actualSignedB;
  if (!(gapA > 0 || gapB > 0)) {
    if (gapA >= gapB) gapA = f32(angle - gapB);
    else gapB = f32(angle - gapA);
  }
  gapA = f32(Math.max(0, gapA));
  gapB = f32(Math.max(0, gapB));
  const fixedA = f32(Math.abs(fixedSignedA));
  const fixedB = f32(Math.abs(fixedSignedB));
  const ratioA = f32(gapA / fixedA), ratioB = f32(gapB / fixedB);
  const angularRatio = f32(Math.min(ratioA, ratioB));
  const angularBlend = f32(Math.sin(f32(f32(Math.min(1, angularRatio)) * HALF_PI)));
  const prevFromCorner = sub(ring[previous], ring[corner]);
  const nextFromCorner = sub(ring[next], ring[corner]);
  const cornerArea = f32(Math.abs(f32(f32(prevFromCorner[0] * nextFromCorner[1]) - f32(prevFromCorner[1] * nextFromCorner[0]))) * 0.5);
  const acrossLength = length(sub(ring[previous], ring[next]));
  const baseDistance = acrossLength ? f32(f32(cornerArea / acrossLength) * f32(Math.SQRT2)) : 0;
  const inside = pointInPolygon2(geometry.q, ring);
  const minLineDistance = Math.min(lineA, lineB);
  const side = ratioA >= ratioB ? 1 : 0;
  const lineRatioA = f32(gapA / Math.max(angle, gapA));
  const lineRatioB = f32(gapB / Math.max(angle, gapB));
  const angularA = side === 0 ? lineRatioA : lineRatioB;
  const angularB = side === 0 ? lineRatioB : lineRatioA;
  const angularSum = f32(angularA + angularB);
  const angularShare = angularSum ? f32(angularA / angularSum) : 0;
  const shareSquared = f32(angularShare * angularShare);
  const inverseShare = f32(1 - angularShare);
  const lineMix = f32(shareSquared / f32(shareSquared + f32(inverseShare * inverseShare)));
  const lineComplement = f32(1 - lineMix);
  const lineBlend = side === 0 ? f32(f32(lineA * lineComplement) + f32(lineB * lineMix)) : f32(f32(lineB * lineComplement) + f32(lineA * lineMix));
  const projectionMix = inside ? f32(Math.min(1, f32(projDistance / minLineDistance))) : 1;
  const cornerDistance = inside ?
    f32(f32(baseDistance * projectionMix) + f32(f32(f32(f32(lineA + lineB) * 0.5) * f32(1 - projectionMix)))) : baseDistance;
  const distanceScale = f32(f32(angularBlend * cornerDistance) + f32(f32(1 - angularBlend) * lineBlend));
  return { angle: Number.isFinite(angle) ? angle : 0, point_distance: pointDistance,
    point_angle: 1, projected_scale: distanceScale > 1e-12 ? projDistance / distanceScale : 0,
    corner, previous, next, side, gapA, gapB, angularBlend };
}

function bindPointAngle(candidates, targetFaces) {
  const byEdge = new Map();
  for (const candidate of candidates) {
    const { faceIndex, angular } = candidate;
    const face = targetFaces[faceIndex];
    for (const [side, a, b] of [[0, angular.previous, angular.corner], [1, angular.corner, angular.next]]) {
      const first = face[a], second = face[b];
      const key = first < second ? `${first},${second}` : `${second},${first}`;
      if (!byEdge.has(key)) byEdge.set(key, []);
      byEdge.get(key).push({ candidate, side });
    }
  }
  for (const neighbors of byEdge.values()) {
    if (neighbors.length > 2) neighbors.length = 2;
    const sine = neighbors.map(({ candidate, side }) => {
      const angle = candidate.angular.angle;
      const gap = side === 0 ? candidate.angular.gapA : candidate.angular.gapB;
      return f32(Math.sin(f32(Math.min(1, angle > 0 ? gap / angle : 0) * HALF_PI)));
    });
    for (const { candidate } of neighbors) {
      let factor = 1;
      for (const value of sine) factor = f32(factor * value);
      if (neighbors.length === 1) factor = f32(factor * sine[0]);
      candidate.angular.point_angle = f32((candidate.angular.point_angle ?? 1) * factor);
    }
  }
}

function targetVertices(mesh, targetInfo) {
  const transform = targetInfo?.transform ?? mesh.transform;
  // The modifier data model carries ordinary object transforms as simple TRS.
  // Convert target-local bind coordinates into the source object's local frame.
  const sourceTransform = targetInfo?.sourceTransform ?? {};
  const apply = (point, object, inverse = false) => {
    const location = (object?.location ?? [0, 0, 0]).map(f32), rotation = (object?.rotation ?? [0, 0, 0]).map(v => f32(f32(v) * f32(Math.PI / 180))), scale = (object?.scale ?? [1, 1, 1]).map(f32);
    let result = inverse ? point.map((v, i) => f32(f32(v) - location[i])) : point.map((v, i) => f32(f32(v) * scale[i]));
    const axes = inverse ? [2, 1, 0] : [0, 1, 2];
    for (const axis of axes) {
      const a = (axis + 1) % 3, b = (axis + 2) % 3;
      const angle = f32(rotation[axis] * (inverse ? -1 : 1)), c = f32(Math.cos(angle)), s = f32(Math.sin(angle));
      [result[a], result[b]] = [f32(f32(c * result[a]) - f32(s * result[b])), f32(f32(s * result[a]) + f32(c * result[b]))];
    }
    return inverse ? result.map((v, i) => f32(v / scale[i])) : result.map((v, i) => f32(v + location[i]));
  };
  return new Map([...mesh.verts].map(([id, point]) => [id, apply(apply(Array.from(point, f32), transform), sourceTransform, true)]));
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
    const point = Array.from(sourcePoint, f32);
    const group = vertexGroupInfluence(mesh, sourceId, vertex_group, invert_vertex_group);
    if (use_sparse_bind && group <= 0) { records.push({ source: sourceId, binds: [] }); continue; }
    const nearest = nearestPolygon(point, targetInSourceSpace);
    if (!nearest) { records.push({ source: sourceId, binds: [] }); continue; }
    const candidates = [];
    const seen = new Set();
    let closestEdge = null, edgeDistance = Infinity;
    for (let corner = 0; corner < nearest.face.length; corner++) {
      const a = transformedTarget.get(nearest.face[corner]);
      const b = transformedTarget.get(nearest.face[(corner + 1) % nearest.face.length]);
      const edge = sub(b, a), denominator = dot(edge, edge);
      const amount = denominator ? f32(Math.max(0, Math.min(1, f32(dot(sub(point, a), edge) / denominator)))) : 0;
      const delta = sub(point, add(a, mul(edge, amount)));
      const distance = dot(delta, delta);
      if (distance < edgeDistance) { edgeDistance = distance; closestEdge = [nearest.face[corner], nearest.face[(corner + 1) % nearest.face.length]]; }
    }
    const endpointA = transformedTarget.get(closestEdge[0]), endpointB = transformedTarget.get(closestEdge[1]);
    const distanceA = dot(sub(point, endpointA), sub(point, endpointA));
    const distanceB = dot(sub(point, endpointB), sub(point, endpointB));
    const closestVertex = distanceA <= distanceB ? closestEdge[0] : closestEdge[1];
    for (const vertexId of [closestVertex]) {
      for (const faceIndex of vertexPolygons.get(vertexId) ?? []) {
        if (seen.has(faceIndex)) continue;
        seen.add(faceIndex);
        const face = [...target.faces.values()][faceIndex];
        const bindings = bindPolygon(point, face, transformedTarget, closestVertex);
        const angle = candidateAngle(point, face, transformedTarget, closestVertex);
        if (bindings && angle) {
          const modes = Array.isArray(bindings) ? bindings : [bindings];
          const modeBindings = modes.map(binding => ({ ...binding, modeFactor:
            binding.mode === 'CENTROID' ? f32(1 - angle.angularBlend) :
              binding.mode === 'LOOPTRI' ? angle.angularBlend : 1,
          }));
          candidates.push({ faceIndex, binding: modeBindings[0], modes: modeBindings, angular: angle, polygonWeight: 0 });
        }
      }
    }
    const epsilon = 1.1920928955078125e-7;
    const distanceTotal = candidates.reduce((sum, candidate) => f32(sum + f32(candidate.binding.point_distance)), 0);
    const averageDistance = candidates.length ? f32(distanceTotal / candidates.length) : 0;
    for (const candidate of candidates) {
      const distanceRatio = averageDistance > 1e-12 ? f32(candidate.binding.point_distance / averageDistance) : 1;
      const projectedRatio = f32(Math.max(1e-12, candidate.angular.projected_scale));
      candidate.projectedTerm = f32(Math.pow(projectedRatio, f32(falloff)));
      candidate.distanceTerm = f32(Math.pow(f32(Math.max(1e-12, distanceRatio)), f32(falloff)));
    }
    let scoreFlags = 0;
    if (candidates.some(candidate => candidate.distanceTerm < epsilon)) scoreFlags |= 0x6;
    else if (candidates.some(candidate => candidate.projectedTerm < epsilon)) scoreFlags |= 0x2;
    if (scoreFlags === 0) {
      bindPointAngle(candidates, [...target.faces.values()]);
      if (candidates.some(candidate => candidate.angular.point_angle < epsilon)) scoreFlags |= 0x1;
    }
    if (candidates.some(candidate => candidate.angular.point_angle < epsilon)) scoreFlags |= 0x1;
    const rawWeights = candidates.map(candidate => {
      let weight = f32(candidate.angular.angle / PI);
      if (scoreFlags & 0x4) weight = candidate.distanceTerm < epsilon ? weight : 0;
      else if (scoreFlags & 0x2) {
        weight = candidate.projectedTerm < epsilon ? f32(weight / candidate.distanceTerm) : 0;
      } else if (scoreFlags & 0x1) {
        weight = candidate.angular.point_angle < epsilon ?
          f32(f32(weight / candidate.projectedTerm) / candidate.distanceTerm) : 0;
      }
      else {
        weight = f32(weight / candidate.angular.point_angle);
        weight = f32(weight / f32(candidate.projectedTerm < epsilon ? 1 : candidate.projectedTerm));
        weight = f32(weight / f32(candidate.distanceTerm < epsilon ? 1 : candidate.distanceTerm));
      }
      return Number.isFinite(weight) && weight > 0 ? f32(weight) : 0;
    });
    const totalWeight = rawWeights.reduce((sum, weight) => f32(sum + f32(weight)), 0);
    const binds = [];
    if (totalWeight > 0) candidates.forEach((candidate, index) => {
      candidate.polygonWeight = f32(rawWeights[index] / totalWeight);
      if (candidate.polygonWeight < epsilon) return;
      for (const binding of candidate.modes) {
        const influence = f32(candidate.polygonWeight * binding.modeFactor);
        if (!(influence > 0)) continue;
        binds.push({ face: candidate.faceIndex, mode: binding.mode, corners: binding.corners,
          weights: binding.weights, normal_dist: binding.normal_dist, polygonWeight: influence });
      }
    });
    records.push({ source: sourceId, binds });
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
