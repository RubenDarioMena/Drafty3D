import { buildTriangleBVH, firstRayDistance } from './bvh.js';
import { contactGraph } from './clearance.js';
import { diagnose, formatNumber, readTopology } from './diagnose.js';
import { loadTriangle, squaredDistance, triangleCentroid, unitNormal } from './triangle-geometry.js';

const unitsPerMeter = { m: 1, cm: 100, mm: 1000 };
const relativeEdgeLimit = 1e-5;
const relativePlanarityLimit = 1e-5;
const wallSampleCount = 256;

const pointAt = (positions, offset) => Array.from(positions.subarray(offset, offset + 3));

// The area-weighted normal and vertex mean define a reference plane. Use
// local offsets in both calculations to keep distant geometry accurate.
function nonplanarCorner(p, corners, start, end) {
  const origin = 3 * corners[start];
  const normal = [0, 0, 0], center = [0, 0, 0];
  const min = [0, 0, 0], max = [0, 0, 0];
  let previous = [0, 0, 0], strongest = previous, largest = 0;
  for (let i = start + 1; i < end; i++) {
    const a = 3 * corners[i];
    const next = [p[a] - p[origin], p[a + 1] - p[origin + 1], p[a + 2] - p[origin + 2]];
    const cross = [
      previous[1] * next[2] - previous[2] * next[1],
      previous[2] * next[0] - previous[0] * next[2],
      previous[0] * next[1] - previous[1] * next[0],
    ];
    const strength = Math.hypot(...cross);
    if (strength > largest) { largest = strength; strongest = cross; }
    for (let axis = 0; axis < 3; axis++) {
      normal[axis] += cross[axis];
      center[axis] += next[axis];
      min[axis] = Math.min(min[axis], next[axis]);
      max[axis] = Math.max(max[axis], next[axis]);
    }
    previous = next;
  }
  if (!largest) return null;
  const length = Math.hypot(...normal);
  const direction = length >= largest * 1e-8 ? normal : strongest;
  const divisor = direction === normal ? length : largest;
  for (let axis = 0; axis < 3; axis++) {
    direction[axis] /= divisor;
    center[axis] /= end - start;
  }
  const tolerance = relativePlanarityLimit * Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]);
  let distance = tolerance, at = -1;
  for (let i = start; i < end; i++) {
    const a = 3 * corners[i];
    let deviation = 0;
    for (let axis = 0; axis < 3; axis++) deviation += (p[a + axis] - p[origin + axis] - center[axis]) * direction[axis];
    if (Math.abs(deviation) > distance) { distance = Math.abs(deviation); at = a; }
  }
  return at === -1 ? null : { distance, at };
}

function edgeDiagonal(mesh, positions, diagnosis) {
  if (!diagnosis.loose || !(mesh.edgePairs?.length || mesh.edges?.length)) return Math.hypot(...diagnosis.size);
  const min = diagnosis.bbox?.min.slice() ?? [Infinity, Infinity, Infinity];
  const max = diagnosis.bbox?.max.slice() ?? [-Infinity, -Infinity, -Infinity];
  function include(vertex) {
    for (let axis = 0; axis < 3; axis++) {
      const value = positions[3 * vertex + axis];
      if (!Number.isFinite(value)) continue;
      min[axis] = Math.min(min[axis], value);
      max[axis] = Math.max(max[axis], value);
    }
  }
  for (const vertex of mesh.edgePairs ?? []) include(vertex);
  for (const [a, b] of mesh.edges ?? []) { include(a); include(b); }
  return Number.isFinite(min[0]) && Number.isFinite(min[1]) && Number.isFinite(min[2])
    ? Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) : 0;
}

function topologyWarnings(mesh, { positions, offsets, corners }, diagnosis, unitScale, warn) {
  let minimum = (relativeEdgeLimit * edgeDiagonal(mesh, positions, diagnosis)) ** 2;
  let edgeA = -1, edgeB = -1, nonplanar = null;
  function checkEdge(a, b) {
    if (a === b) return;
    const length = squaredDistance(positions, 3 * a, positions, 3 * b);
    if (length < minimum) { minimum = length; edgeA = 3 * a; edgeB = 3 * b; }
  }
  const edges = mesh.edgePairs;
  if (edges) for (let i = 0; i < edges.length; i += 2) checkEdge(edges[i], edges[i + 1]);
  for (const [a, b] of mesh.edges ?? []) checkEdge(a, b);
  for (let f = 1; f < offsets.length; f++) {
    const start = offsets[f - 1], end = offsets[f];
    for (let i = start; i < end; i++) checkEdge(corners[i], corners[i + 1 < end ? i + 1 : start]);
    if (end - start <= 4) continue;
    const issue = nonplanarCorner(positions, corners, start, end);
    if (issue && (!nonplanar || issue.distance > nonplanar.distance)) nonplanar = issue;
  }
  if (edgeA >= 0) {
    const at = pointAt(positions, edgeA).map((value, axis) => value + (positions[edgeB + axis] - value) / 2);
    warn('TINY_EDGE', `length=${formatNumber(Math.sqrt(minimum) * unitScale)}`, at);
  }
  if (nonplanar) {
    warn('NONPLANAR_NGON', `deviation=${formatNumber(nonplanar.distance * unitScale)}`, pointAt(positions, nonplanar.at));
  }
}

function thinWall(tree, inverted, threshold) {
  const count = Math.min(wallSampleCount, tree.order.length);
  const triangle = new Float64Array(9), target = new Float64Array(9);
  const point = new Float64Array(3), direction = new Float64Array(3);
  const b = tree.boxes;
  const epsilon = Number.EPSILON * Math.max(...b.subarray(0, 6).map(Math.abs), 0) * 4;
  function sample(i, limit) {
    const index = tree.order[Math.floor((i + 0.5) * tree.order.length / count)];
    loadTriangle(tree, index, triangle);
    if (!unitNormal(triangle, direction)) return Infinity;
    triangleCentroid(triangle, point);
    if (!inverted) for (let axis = 0; axis < 3; axis++) direction[axis] = -direction[axis];
    return firstRayDistance(tree, point, direction, epsilon, limit, index, target);
  }

  // Healthy parts only need short rays. If any hit, measure the full
  // distribution, so p1 also works when fewer than 1% fall below the limit.
  let suspect = 0;
  while (suspect < count && sample(suspect, threshold) === Infinity) suspect++;
  if (suspect === count) return null;
  const distances = [];
  let min = Infinity, at = null;
  for (let i = 0; i < count; i++) {
    const distance = sample(i, Infinity);
    if (!Number.isFinite(distance)) continue;
    distances.push(distance);
    if (distance < min) { min = distance; at = Array.from(point); }
  }
  if (!at) return null;
  distances.sort((a, b) => a - b);
  return { min, p1: distances[Math.ceil(distances.length * 0.01) - 1], at };
}

function overlapExtent(a, b) {
  return Math.min(...a.min.map((value, axis) =>
    Math.min(a.max[axis], b.max[axis]) - Math.max(value, b.min[axis])));
}

/**
 * Inspect world-space meshes in meters. Measurements in messages, witness
 * points and thinWallThreshold use the selected document units. A threshold
 * of zero disables sampling. Hidden meshes can be omitted or flagged hidden.
 */
export function lint(meshesByName, { units = 'm', expectShells = {}, thinWallThreshold } = {}) {
  if (!Object.hasOwn(unitsPerMeter, units)) throw new RangeError('Lint units must be m, cm or mm');
  const unitScale = unitsPerMeter[units];
  if (thinWallThreshold !== undefined && (!Number.isFinite(thinWallThreshold) || thinWallThreshold < 0)) {
    throw new RangeError('Thin wall threshold must be finite and non-negative');
  }
  const threshold = thinWallThreshold === undefined ? 0.0008 : thinWallThreshold / unitScale;

  const warnings = [], visible = new Map(), prepared = new Map();
  const entries = meshesByName instanceof Map ? meshesByName : Object.entries(meshesByName);
  function warn(object, code, message, at) {
    warnings.push({ code, object, message, at: at?.map(value => value * unitScale) ?? null });
  }
  for (const [name, mesh] of entries) {
    if (mesh.hidden === true || mesh.visible === false) continue;
    const allowedShells = Object.hasOwn(expectShells, name) ? Math.max(1, expectShells[name]) : 1;
    const report = (code, message, at) => warn(name, code, message, at);
    const diagnosis = diagnose(mesh, { shellWitnessAbove: allowedShells });
    const topology = readTopology(mesh, false);
    const part = { diagnosis };
    if (diagnosis.bbox && diagnosis.faces) {
      visible.set(name, mesh);
      prepared.set(name, part);
    }
    if (diagnosis.shells > allowedShells) {
      report('FLOATING', `shells=${diagnosis.shells}`, diagnosis.smallestShellPoint);
    }
    if (diagnosis.inverted && !diagnosis.nanVerts) {
      report('FLIPPED', `signedVolume=${formatNumber(diagnosis.signedVolume * unitScale ** 3)}`,
        pointAt(topology.positions, 3 * topology.corners[0]));
    }
    topologyWarnings(mesh, topology, diagnosis, unitScale, report);
    if (threshold > 0 && diagnosis.watertight && diagnosis.consistentWinding &&
        !diagnosis.nonManifoldVerts && !diagnosis.nanVerts) {
      part.tree = buildTriangleBVH(mesh);
      const wall = thinWall(part.tree, diagnosis.inverted, threshold);
      if (wall) report('THIN_WALL', `min=${formatNumber(wall.min * unitScale)} p1=${formatNumber(wall.p1 * unitScale)}`, wall.at);
    }
  }

  if (visible.size > 1) {
    const worst = new Map();
    for (const { a, b, pointA, pointB } of contactGraph(visible, { intersectionsOnly: true, prepared })) {
      // Clearance reports zero for all crossings. Rank multiple partners by
      // the smallest axis overlap of their boxes and keep a clearance witness.
      const overlap = overlapExtent(prepared.get(a).diagnosis.bbox, prepared.get(b).diagnosis.bbox);
      if (!worst.has(a) || overlap > worst.get(a).overlap) worst.set(a, { other: b, overlap, at: pointA });
      if (!worst.has(b) || overlap > worst.get(b).overlap) worst.set(b, { other: a, overlap, at: pointB });
    }
    for (const [name, { other, at }] of worst) warn(name, 'INTERPENETRATING', `with ${other}`, at);
  }
  return warnings;
}

/** One line per warning for CLI and MCP output. */
export function formatLint(warnings) {
  return warnings.map(({ code, object, message, at }) =>
    `lint ${object} ${code}: ${message}${at ? ` near (${at.map(formatNumber).join(',')})` : ''}`).join('\n');
}
