// Triangle queries over the evaluated polygon topology. The input buffers are read-only.
import { clipNgon } from '../modifiers/polyfill.js';
import { readTopology } from './diagnose.js';
import { closestOnTriangle, loadTriangle, rayTriangleDistance, squaredDistance } from './triangle-geometry.js';

const LEAF_SIZE = 6;

// Project onto the dominant plane and look for a turn against the polygon winding.
function isConcave(p, corners, start, end) {
  const first = 3 * corners[start];
  let nx = 0, ny = 0, nz = 0;
  for (let i = start + 1; i + 1 < end; i++) {
    const a = 3 * corners[i], b = 3 * corners[i + 1];
    const ax = p[a] - p[first], ay = p[a + 1] - p[first + 1], az = p[a + 2] - p[first + 2];
    const bx = p[b] - p[first], by = p[b + 1] - p[first + 1], bz = p[b + 2] - p[first + 2];
    nx += ay * bz - az * by;
    ny += az * bx - ax * bz;
    nz += ax * by - ay * bx;
  }
  const axis = longestAxis(Math.abs(nx), Math.abs(ny), Math.abs(nz));
  const winding = Math.sign(axis === 0 ? nx : axis === 1 ? ny : nz);
  const u = (axis + 1) % 3, v = (axis + 2) % 3;
  for (let i = start; i < end; i++) {
    const a = 3 * corners[i === start ? end - 1 : i - 1];
    const b = 3 * corners[i], c = 3 * corners[i + 1 === end ? start : i + 1];
    const abU = p[b + u] - p[a + u], abV = p[b + v] - p[a + v];
    const bcU = p[c + u] - p[b + u], bcV = p[c + v] - p[b + v];
    if (winding * (abU * bcV - abV * bcU) < 0) return true;
  }
  return false;
}

function triangulate(positions, offsets, corners) {
  let count = 0;
  for (let f = 1; f < offsets.length; f++) count += Math.max(0, offsets[f] - offsets[f - 1] - 2);
  const triangles = new Uint32Array(3 * count);
  let cursor = 0;
  for (let f = 1; f < offsets.length; f++) {
    const start = offsets[f - 1], end = offsets[f];
    if (end - start > 3 && isConcave(positions, corners, start, end)) {
      const cycle = Array.from(corners.slice(start, end));
      const origin = 3 * cycle[0];
      const points = cycle.map(vertex => {
        const p = 3 * vertex;
        return [positions[p] - positions[origin], positions[p + 1] - positions[origin + 1],
          positions[p + 2] - positions[origin + 2]];
      });
      // The ear clipper uses float32 arithmetic. Keep its projection near unit scale.
      let scale = 0;
      for (const [x, y, z] of points) scale = Math.max(scale, Math.abs(x), Math.abs(y), Math.abs(z));
      if (scale > 0) for (const p of points) for (let axis = 0; axis < 3; axis++) p[axis] /= scale;
      for (const triangle of clipNgon(cycle, points)) {
        triangles.set(triangle, cursor);
        cursor += 3;
      }
    } else {
      for (let i = start + 1; i + 1 < end; i++) {
        triangles[cursor++] = corners[start];
        triangles[cursor++] = corners[i];
        triangles[cursor++] = corners[i + 1];
      }
    }
  }
  return triangles;
}

function longestAxis(x, y, z) {
  return x >= y && x >= z ? 0 : y >= z ? 1 : 2;
}

// Quickselect the median in-place, keeping equal centroids on both sides.
function partitionMedian(order, centers, axis, start, end, median) {
  let lo = start, hi = end - 1;
  while (lo < hi) {
    const pivot = centers[3 * order[(lo + hi) >>> 1] + axis];
    let i = lo, j = hi;
    while (i <= j) {
      while (centers[3 * order[i] + axis] < pivot) i++;
      while (centers[3 * order[j] + axis] > pivot) j--;
      if (i <= j) {
        const triangle = order[i];
        order[i++] = order[j];
        order[j--] = triangle;
      }
    }
    if (median <= j) hi = j;
    else if (median >= i) lo = i;
    else break;
  }
}

/**
 * Build a median-split BVH from world-space polygon topology.
 * Boxes store [minX, minY, minZ, maxX, maxY, maxZ]. Each node stores an
 * exclusive range into order and two children (zero in a leaf).
 */
export function buildTriangleBVH(mesh) {
  const { positions, offsets, corners } = readTopology(mesh, false);
  const triangles = triangulate(positions, offsets, corners);
  const triangleCount = triangles.length / 3;
  const order = new Uint32Array(triangleCount);
  const triangleBoxes = new Float64Array(6 * triangleCount);
  const centers = new Float64Array(3 * triangleCount);
  let validCount = 0;
  for (let i = 0; i < triangleCount; i++) {
    const a = 3 * triangles[3 * i], b = 3 * triangles[3 * i + 1], c = 3 * triangles[3 * i + 2];
    let finite = true;
    for (let axis = 0; axis < 3; axis++) {
      const lo = Math.min(positions[a + axis], positions[b + axis], positions[c + axis]);
      const hi = Math.max(positions[a + axis], positions[b + axis], positions[c + axis]);
      triangleBoxes[6 * i + axis] = lo;
      triangleBoxes[6 * i + axis + 3] = hi;
      centers[3 * i + axis] = lo * 0.5 + hi * 0.5;
      finite &&= Number.isFinite(lo) && Number.isFinite(hi);
    }
    if (finite) order[validCount++] = i;
  }
  const capacity = validCount ? 2 * 2 ** Math.max(0, Math.ceil(Math.log2(validCount / LEAF_SIZE))) - 1 : 0;
  const boxes = new Float64Array(6 * capacity);
  const nodes = new Uint32Array(4 * capacity);
  let nodeCount = 0;

  function build(start, end) {
    const node = nodeCount++, box = 6 * node, record = 4 * node;
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (let i = start; i < end; i++) {
      const t = 6 * order[i];
      minX = Math.min(minX, triangleBoxes[t]);
      minY = Math.min(minY, triangleBoxes[t + 1]);
      minZ = Math.min(minZ, triangleBoxes[t + 2]);
      maxX = Math.max(maxX, triangleBoxes[t + 3]);
      maxY = Math.max(maxY, triangleBoxes[t + 4]);
      maxZ = Math.max(maxZ, triangleBoxes[t + 5]);
    }
    boxes[box] = minX; boxes[box + 1] = minY; boxes[box + 2] = minZ;
    boxes[box + 3] = maxX; boxes[box + 4] = maxY; boxes[box + 5] = maxZ;
    nodes[record] = start;
    nodes[record + 1] = end;
    if (end - start > LEAF_SIZE) {
      const mid = (start + end) >>> 1;
      partitionMedian(order, centers, longestAxis(maxX - minX, maxY - minY, maxZ - minZ), start, end, mid);
      nodes[record + 2] = build(start, mid);
      nodes[record + 3] = build(mid, end);
    }
    return node;
  }

  if (validCount) build(0, validCount);
  return { positions, triangles, order: order.subarray(0, validCount), triangleBoxes, boxes, nodes, nodeCount };
}

export function boxDistanceSquared(a, i, b, j) {
  const x = Math.max(0, a[i] - b[j + 3], b[j] - a[i + 3]);
  const y = Math.max(0, a[i + 1] - b[j + 4], b[j + 1] - a[i + 4]);
  const z = Math.max(0, a[i + 2] - b[j + 5], b[j + 2] - a[i + 5]);
  return x * x + y * y + z * z;
}

/** Visit triangles whose bounds meet the given axis-aligned plane. */
export function traversePlaneTriangles(tree, axis, lo, hi, visit) {
  const { boxes, nodes, order, triangleBoxes } = tree;
  function walk(node) {
    const box = 6 * node + axis;
    if (boxes[box] > hi || boxes[box + 3] < lo) return;
    const record = 4 * node, left = nodes[record + 2];
    if (left) {
      walk(left);
      walk(nodes[record + 3]);
      return;
    }
    for (let i = nodes[record]; i < nodes[record + 1]; i++) {
      const triangle = order[i], offset = 6 * triangle + axis;
      if (triangleBoxes[offset] <= hi && triangleBoxes[offset + 3] >= lo) visit(triangle);
    }
  }
  if (tree.nodeCount) walk(0);
}

/** Nearest ray hit within (minimum, maximum), or Infinity. Direction is a unit vector. */
export function firstRayDistance(tree, origin, direction, minimum, maximum, skip, triangle) {
  const { boxes, nodes, order, triangleBoxes } = tree;
  let best = maximum;
  function entry(bounds, offset) {
    let near = minimum, far = best;
    for (let axis = 0; axis < 3; axis++) {
      const lo = bounds[offset + axis] - origin[axis], hi = bounds[offset + axis + 3] - origin[axis];
      if (direction[axis] === 0) {
        if (lo > 0 || hi < 0) return Infinity;
      } else {
        const a = lo / direction[axis], b = hi / direction[axis];
        near = Math.max(near, Math.min(a, b));
        far = Math.min(far, Math.max(a, b));
        if (near > far) return Infinity;
      }
    }
    return near;
  }
  function walk(node, distance) {
    if (distance >= best) return;
    const record = 4 * node, left = nodes[record + 2], right = nodes[record + 3];
    if (left) {
      const a = entry(boxes, 6 * left), b = entry(boxes, 6 * right);
      if (a <= b) { walk(left, a); walk(right, b); }
      else { walk(right, b); walk(left, a); }
      return;
    }
    for (let i = nodes[record]; i < nodes[record + 1]; i++) {
      const index = order[i];
      if (index === skip || entry(triangleBoxes, 6 * index) >= best) continue;
      loadTriangle(tree, index, triangle);
      const hit = rayTriangleDistance(origin, direction, triangle);
      if (hit > minimum && hit < best) best = hit;
    }
  }
  if (tree.nodeCount) walk(0, entry(boxes, 0));
  return best < maximum ? best : Infinity;
}

/**
 * Visit triangle pairs whose AABBs are within the current squared distance.
 * The visitor receives (triangleA, triangleB, boxDistanceSquared). It can
 * tighten the bound by returning a smaller value, or stop with -1.
 */
export function traverseTrianglePairs(a, b, visit, maxDistanceSquared = Infinity) {
  const an = a.nodes, bn = b.nodes;
  let limit = maxDistanceSquared;
  function walk(left, right, lowerBound) {
    if (lowerBound > limit || limit < 0) return;
    const ai = 4 * left, bi = 4 * right;
    const aChild = an[ai + 2], bChild = bn[bi + 2];
    if (!aChild && !bChild) {
      for (let i = an[ai]; i < an[ai + 1] && limit >= 0; i++) {
        for (let j = bn[bi]; j < bn[bi + 1] && limit >= 0; j++) {
          const t = a.order[i], u = b.order[j];
          const distance = boxDistanceSquared(a.triangleBoxes, 6 * t, b.triangleBoxes, 6 * u);
          if (distance > limit) continue;
          const bound = visit(t, u, distance);
          if (bound < limit) limit = bound;
        }
      }
    } else if (aChild && (!bChild || an[ai + 1] - an[ai] >= bn[bi + 1] - bn[bi])) {
      const other = an[ai + 3];
      const d1 = boxDistanceSquared(a.boxes, 6 * aChild, b.boxes, 6 * right);
      const d2 = boxDistanceSquared(a.boxes, 6 * other, b.boxes, 6 * right);
      if (d1 <= d2) { walk(aChild, right, d1); walk(other, right, d2); }
      else { walk(other, right, d2); walk(aChild, right, d1); }
    } else {
      const other = bn[bi + 3];
      const d1 = boxDistanceSquared(a.boxes, 6 * left, b.boxes, 6 * bChild);
      const d2 = boxDistanceSquared(a.boxes, 6 * left, b.boxes, 6 * other);
      if (d1 <= d2) { walk(left, bChild, d1); walk(left, other, d2); }
      else { walk(left, other, d2); walk(left, bChild, d1); }
    }
  }
  if (a.nodeCount && b.nodeCount) walk(0, 0, boxDistanceSquared(a.boxes, 0, b.boxes, 0));
  return limit;
}

function pointBoxDistanceSquared(point, b, i) {
  const x = Math.max(0, b[i] - point[0], point[0] - b[i + 3]);
  const y = Math.max(0, b[i + 1] - point[1], point[1] - b[i + 4]);
  const z = Math.max(0, b[i + 2] - point[2], point[2] - b[i + 5]);
  return x * x + y * y + z * z;
}

function walkPoint(tree, point, limit, hit) {
  const { boxes, nodes, order, triangleBoxes } = tree;
  const triangle = new Float64Array(9), closest = new Float64Array(3);

  function walk(node, lowerBound) {
    if (lowerBound > limit || limit < 0) return;
    const record = 4 * node, left = nodes[record + 2], right = nodes[record + 3];
    if (left) {
      const d1 = pointBoxDistanceSquared(point, boxes, 6 * left);
      const d2 = pointBoxDistanceSquared(point, boxes, 6 * right);
      if (d1 <= d2) { walk(left, d1); walk(right, d2); }
      else { walk(right, d2); walk(left, d1); }
    } else {
      for (let i = nodes[record]; i < nodes[record + 1] && limit >= 0; i++) {
        const index = order[i];
        if (pointBoxDistanceSquared(point, triangleBoxes, 6 * index) > limit) continue;
        loadTriangle(tree, index, triangle);
        closestOnTriangle(point, 0, triangle, closest);
        const distance = squaredDistance(point, 0, closest, 0);
        if (distance <= limit) limit = hit(index, closest, distance);
      }
    }
  }
  if (tree.nodeCount) walk(0, pointBoxDistanceSquared(point, boxes, 0));
  return limit;
}

/** Return { distance, point, triangleIndex } for an XYZ point, or null for an empty tree. */
export function closestPointToPoint(tree, point) {
  let result = null;
  walkPoint(tree, point, Infinity, (triangleIndex, closest, distance) => {
    result ??= { distance: 0, point: [0, 0, 0], triangleIndex };
    result.triangleIndex = triangleIndex;
    for (let axis = 0; axis < 3; axis++) result.point[axis] = closest[axis];
    result.distance = Math.sqrt(distance);
    return distance === 0 ? -1 : distance;
  });
  return result;
}

// Half-open edge ownership after projection onto YZ. Two incident triangles
// either own one edge hit between them or cancel in pairs at a tangency.
function ownsEdge(y1, z1, y2, z2) {
  return z1 < z2 || (z1 === z2 && y1 < y2);
}

function rayHitsTriangle(tree, index, point) {
  const { triangles: ids, positions: p } = tree;
  const a = 3 * ids[3 * index], b = 3 * ids[3 * index + 1], c = 3 * ids[3 * index + 2];
  const ay = p[a + 1] - point[1], az = p[a + 2] - point[2];
  const by = p[b + 1] - point[1], bz = p[b + 2] - point[2];
  const cy = p[c + 1] - point[1], cz = p[c + 2] - point[2];
  const wa = by * cz - bz * cy, wb = cy * az - cz * ay, wc = ay * bz - az * by;
  const area = wa + wb + wc;
  if (area === 0) return false;
  const sign = Math.sign(area);
  if (sign * wa < 0 || sign * wb < 0 || sign * wc < 0) return false;
  if (wa === 0 && ownsEdge(by, bz, cy, cz) !== (sign > 0)) return false;
  if (wb === 0 && ownsEdge(cy, cz, ay, az) !== (sign > 0)) return false;
  if (wc === 0 && ownsEdge(ay, az, by, bz) !== (sign > 0)) return false;
  return sign * (wa * (p[a] - point[0]) + wb * (p[b] - point[0]) + wc * (p[c] - point[0])) > 0;
}

/** Strict interior of a closed mesh, by parity along +X. */
export function containsPoint(tree, point, epsilon) {
  const { boxes, nodes, order, triangleBoxes } = tree;
  if (!tree.nodeCount ||
    point[0] <= boxes[0] || point[0] >= boxes[3] ||
    point[1] <= boxes[1] || point[1] >= boxes[4] ||
    point[2] <= boxes[2] || point[2] >= boxes[5]) return false;

  function rayCanHit(b, i) {
    return point[0] < b[i + 3] && point[1] >= b[i + 1] && point[1] <= b[i + 4] &&
      point[2] >= b[i + 2] && point[2] <= b[i + 5];
  }
  function parity(node) {
    if (!rayCanHit(boxes, 6 * node)) return 0;
    const record = 4 * node, left = nodes[record + 2], right = nodes[record + 3];
    if (left) return parity(left) ^ parity(right);
    let result = 0;
    for (let i = nodes[record]; i < nodes[record + 1]; i++) {
      const triangle = order[i];
      if (rayCanHit(triangleBoxes, 6 * triangle) && rayHitsTriangle(tree, triangle, point)) result ^= 1;
    }
    return result;
  }
  return parity(0) === 1 && walkPoint(tree, point, epsilon * epsilon, () => -1) >= 0;
}

export { intersectTriangles } from './triangle-geometry.js';
