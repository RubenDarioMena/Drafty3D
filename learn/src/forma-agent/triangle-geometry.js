// Narrow-phase geometry. Triangles are packed XYZ triples and hot queries reuse scratch buffers.
export const NONE = 0, TOUCH = 1, CROSS = 2, COPLANAR = 3;

const clamp = (value, lo, hi) => Math.min(hi, Math.max(lo, value));
const nextCorner = offset => offset === 6 ? 0 : offset + 3;

export function loadTriangle(tree, index, out) {
  const { triangles, positions } = tree;
  for (let i = 0; i < 3; i++) {
    const p = 3 * triangles[3 * index + i];
    out[3 * i] = positions[p];
    out[3 * i + 1] = positions[p + 1];
    out[3 * i + 2] = positions[p + 2];
  }
}

export function triangleCentroid(triangle, out) {
  for (let i = 0; i < 3; i++) {
    out[i] = triangle[i] + ((triangle[i + 3] - triangle[i]) + (triangle[i + 6] - triangle[i])) / 3;
  }
}

function copyPoint(source, offset, out) {
  out[0] = source[offset]; out[1] = source[offset + 1]; out[2] = source[offset + 2];
}

export function squaredDistance(a, i, b, j) {
  const x = a[i] - b[j], y = a[i + 1] - b[j + 1], z = a[i + 2] - b[j + 2];
  return x * x + y * y + z * z;
}

function mixPoint(triangle, a, b, t, out, i) {
  for (let axis = 0; axis < 3; axis++) {
    out[i + axis] = triangle[a + axis] + t * (triangle[b + axis] - triangle[a + axis]);
  }
}

// The closest point is the orthogonal projection if it lies inside the
// triangle, or the closest point on one of the three edges (also for degeneracies).
export function closestOnTriangle(p, i, t, out) {
  const ux = t[3] - t[0], uy = t[4] - t[1], uz = t[5] - t[2];
  const vx = t[6] - t[0], vy = t[7] - t[1], vz = t[8] - t[2];
  const wx = p[i] - t[0], wy = p[i + 1] - t[1], wz = p[i + 2] - t[2];
  const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  const areaSquared = nx * nx + ny * ny + nz * nz;
  if (areaSquared > 0) {
    const s = ((wy * vz - wz * vy) * nx + (wz * vx - wx * vz) * ny + (wx * vy - wy * vx) * nz) / areaSquared;
    const r = ((uy * wz - uz * wy) * nx + (uz * wx - ux * wz) * ny + (ux * wy - uy * wx) * nz) / areaSquared;
    if (s >= 0 && r >= 0 && s + r <= 1) {
      out[0] = t[0] + s * ux + r * vx;
      out[1] = t[1] + s * uy + r * vy;
      out[2] = t[2] + s * uz + r * vz;
      return;
    }
  }
  let best = Infinity;
  for (let a = 0; a < 9; a += 3) {
    const b = nextCorner(a);
    const ux = t[b] - t[a], uy = t[b + 1] - t[a + 1], uz = t[b + 2] - t[a + 2];
    const wx = p[i] - t[a], wy = p[i + 1] - t[a + 1], wz = p[i + 2] - t[a + 2];
    const length = ux * ux + uy * uy + uz * uz;
    const s = length ? clamp((ux * wx + uy * wy + uz * wz) / length, 0, 1) : 0;
    const dx = wx - s * ux, dy = wy - s * uy, dz = wz - s * uz;
    const distance = dx * dx + dy * dy + dz * dz;
    if (distance < best) {
      best = distance;
      mixPoint(t, a, b, s, out, 0);
    }
  }
}

function closestOnEdges(a, ai, b, bi, outA, outB) {
  const aj = nextCorner(ai), bj = nextCorner(bi);
  const ux = a[aj] - a[ai], uy = a[aj + 1] - a[ai + 1], uz = a[aj + 2] - a[ai + 2];
  const vx = b[bj] - b[bi], vy = b[bj + 1] - b[bi + 1], vz = b[bj + 2] - b[bi + 2];
  const wx = b[bi] - a[ai], wy = b[bi + 1] - a[ai + 1], wz = b[bi + 2] - a[ai + 2];
  const uu = ux * ux + uy * uy + uz * uz, vv = vx * vx + vy * vy + vz * vz;
  const uw = ux * wx + uy * wy + uz * wz, vw = vx * wx + vy * wy + vz * wz;
  const uv = ux * vx + uy * vy + uz * vz;
  const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  const determinant = nx * nx + ny * ny + nz * nz;
  let s = determinant
    ? clamp(((wy * vz - wz * vy) * nx + (wz * vx - wx * vz) * ny + (wx * vy - wy * vx) * nz) / determinant, 0, 1)
    : 0;
  const t = vv ? clamp((s * uv - vw) / vv, 0, 1) : 0;
  if (uu && (t === 0 || t === 1)) s = clamp((uw + t * uv) / uu, 0, 1);
  mixPoint(a, ai, aj, s, outA, 0);
  mixPoint(b, bi, bj, t, outB, 0);
}

function consider(result, p, i, q, j) {
  const distanceSquared = squaredDistance(p, i, q, j);
  if (distanceSquared < result.distanceSquared) {
    result.distanceSquared = distanceSquared;
    copyPoint(p, i, result.pointA);
    copyPoint(q, j, result.pointB);
  }
}

// For disjoint triangles the minimum is vertex/face or edge/edge.
export function updateClosestPair(a, b, result, scratch) {
  const { nearA, nearB } = scratch;
  for (let i = 0; i < 9; i += 3) {
    closestOnTriangle(a, i, b, nearB);
    consider(result, a, i, nearB, 0);
    closestOnTriangle(b, i, a, nearA);
    consider(result, nearA, 0, b, i);
  }
  for (let i = 0; i < 9; i += 3) {
    for (let j = 0; j < 9; j += 3) {
      closestOnEdges(a, i, b, j, nearA, nearB);
      consider(result, nearA, 0, nearB, 0);
    }
  }
  return result.distanceSquared;
}

export function unitNormal(t, out) {
  const ux = t[3] - t[0], uy = t[4] - t[1], uz = t[5] - t[2];
  const vx = t[6] - t[0], vy = t[7] - t[1], vz = t[8] - t[2];
  const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  const length = Math.hypot(nx, ny, nz);
  if (length === 0) return false;
  out[0] = nx / length; out[1] = ny / length; out[2] = nz / length;
  return true;
}

// Return a mask of the sides occupied by the three vertices.
function planeSides(triangle, origin, normal, out, epsilon) {
  let sides = 0;
  for (let i = 0; i < 3; i++) {
    const j = 3 * i;
    const d = (triangle[j] - origin[0]) * normal[0] +
      (triangle[j + 1] - origin[1]) * normal[1] + (triangle[j + 2] - origin[2]) * normal[2];
    out[i] = Math.abs(d) <= epsilon ? 0 : d;
    sides |= out[i] < 0 ? 1 : out[i] > 0 ? 2 : 4;
  }
  return sides;
}

// The caller handles coplanar triangles separately. Return the number of points.
export function cutByPlane(triangle, distances, out) {
  let count = 0;
  for (let i = 0; i < 3; i++) {
    const j = (i + 1) % 3, a = distances[i], b = distances[j];
    if (a === 0) {
      for (let axis = 0; axis < 3; axis++) out[count + axis] = triangle[3 * i + axis];
      count += 3;
    } else if ((a < 0 && b > 0) || (a > 0 && b < 0)) {
      mixPoint(triangle, 3 * i, 3 * j, a / (a - b), out, count);
      count += 3;
    }
  }
  if (count === 3) for (let axis = 0; axis < 3; axis++) out[3 + axis] = out[axis];
  return count / 3;
}

// Möller–Trumbore with a small dimensionless margin on shared edges.
export function rayTriangleDistance(origin, direction, t) {
  const [dx, dy, dz] = direction;
  const ux = t[3] - t[0], uy = t[4] - t[1], uz = t[5] - t[2];
  const vx = t[6] - t[0], vy = t[7] - t[1], vz = t[8] - t[2];
  const px = dy * vz - dz * vy, py = dz * vx - dx * vz, pz = dx * vy - dy * vx;
  const determinant = ux * px + uy * py + uz * pz;
  if (determinant === 0) return Infinity;
  const wx = origin[0] - t[0], wy = origin[1] - t[1], wz = origin[2] - t[2];
  const u = (wx * px + wy * py + wz * pz) / determinant;
  const margin = 8 * Number.EPSILON;
  if (u < -margin || u > 1 + margin) return Infinity;
  const qx = wy * uz - wz * uy, qy = wz * ux - wx * uz, qz = wx * uy - wy * ux;
  const v = (dx * qx + dy * qy + dz * qz) / determinant;
  if (v < -margin || u + v > 1 + margin) return Infinity;
  return (vx * qx + vy * qy + vz * qz) / determinant;
}

function degenerateIntersection(segment, face, normal, epsilon, scratch) {
  const { distancesA, cutA, point, nearA } = scratch;
  const sides = planeSides(segment, face, normal, distancesA, epsilon);
  if (sides === 1 || sides === 2 || sides === 4) return NONE;
  cutByPlane(segment, distancesA, cutA);
  for (let i = 0; i <= 3; i += 3) {
    closestOnTriangle(cutA, i, face, nearA);
    if (squaredDistance(cutA, i, nearA, 0) <= epsilon * epsilon) {
      copyPoint(cutA, i, point);
      return TOUCH;
    }
  }
  return NONE;
}

export function geometryScratch() {
  return {
    normalA: new Float64Array(3), normalB: new Float64Array(3),
    distancesA: new Float64Array(3), distancesB: new Float64Array(3),
    cutA: new Float64Array(6), cutB: new Float64Array(6),
    point: new Float64Array(3), extent: 0,
    nearA: new Float64Array(3), nearB: new Float64Array(3),
    clipA: new Float64Array(24), clipB: new Float64Array(24),
  };
}

/** Floating-point margin based on local edge lengths and world coordinate resolution. */
export function triangleEpsilon(a, b) {
  let scale = 0, magnitude = 0;
  for (let i = 0; i < 9; i++) {
    scale = Math.max(scale, Math.abs(a[i] - a[i % 3]), Math.abs(b[i] - b[i % 3]));
    magnitude = Math.max(magnitude, Math.abs(a[i]), Math.abs(b[i]));
  }
  return Number.EPSILON * Math.max(32 * scale, 2 * magnitude);
}

/**
 * Intersect the cuts of the two triangles by each other's planes. A shared
 * interval through both interiors is a transverse intersection. A vertex or
 * edge on the other plane can give a contact interval without a crossing.
 */
export function planeIntersection(a, b, epsilon, scratch) {
  const { normalA, normalB, distancesA, distancesB, cutA, cutB, point } = scratch;
  scratch.extent = 0;
  const validA = unitNormal(a, normalA), validB = unitNormal(b, normalB);
  if (!validA && !validB) return NONE;
  if (!validA) return degenerateIntersection(a, b, normalB, epsilon, scratch);
  if (!validB) return degenerateIntersection(b, a, normalA, epsilon, scratch);
  const sidesA = planeSides(a, b, normalB, distancesA, epsilon);
  if (sidesA === 1 || sidesA === 2) return NONE;
  const sidesB = planeSides(b, a, normalA, distancesB, epsilon);
  if (sidesB === 1 || sidesB === 2) return NONE;
  if (sidesA === 4 || sidesB === 4) return sidesA === sidesB ? COPLANAR : NONE;

  const x = Math.abs(normalA[1] * normalB[2] - normalA[2] * normalB[1]);
  const y = Math.abs(normalA[2] * normalB[0] - normalA[0] * normalB[2]);
  const z = Math.abs(normalA[0] * normalB[1] - normalA[1] * normalB[0]);
  if (x === 0 && y === 0 && z === 0) return NONE;
  const axis = x >= y && x >= z ? 0 : y >= z ? 1 : 2;
  cutByPlane(a, distancesA, cutA);
  cutByPlane(b, distancesB, cutB);
  const lo = Math.max(Math.min(cutA[axis], cutA[axis + 3]), Math.min(cutB[axis], cutB[axis + 3]));
  const hi = Math.min(Math.max(cutA[axis], cutA[axis + 3]), Math.max(cutB[axis], cutB[axis + 3]));
  if (lo > hi) return NONE;
  const cut = Math.abs(cutA[axis + 3] - cutA[axis]) >= Math.abs(cutB[axis + 3] - cutB[axis]) ? cutA : cutB;
  const span = cut[axis + 3] - cut[axis];
  mixPoint(cut, 0, 3, span ? (lo - cut[axis] + (hi - lo) * 0.5) / span : 0, point, 0);
  scratch.extent = hi - lo;
  return hi - lo > epsilon && (sidesA & 3) === 3 && (sidesB & 3) === 3 ? CROSS : TOUCH;
}

function inwardDistance(p, i, t, j, u, v, sign) {
  const next = nextCorner(j);
  const x = t[next + u] - t[j + u], y = t[next + v] - t[j + v];
  return sign * (x * (p[i + v] - t[j + v]) - y * (p[i + u] - t[j + u]));
}

// Clip to the three half-planes of B in the dominant projection. The mean of
// the remaining vertices witnesses the contact, including a shared edge or point.
export function coplanarIntersection(a, b, epsilon, scratch) {
  const { normalB, point } = scratch;
  const x = Math.abs(normalB[0]), y = Math.abs(normalB[1]), z = Math.abs(normalB[2]);
  const axis = x >= y && x >= z ? 0 : y >= z ? 1 : 2;
  const u = (axis + 1) % 3, v = (axis + 2) % 3, sign = Math.sign(normalB[axis]);
  let input = scratch.clipA, output = scratch.clipB, count = 9;
  input.set(a);
  for (let edge = 0; edge < 9; edge += 3) {
    let previous = count - 3, written = 0;
    let before = inwardDistance(input, previous, b, edge, u, v, sign);
    for (let i = 0; i < count; i += 3) {
      const after = inwardDistance(input, i, b, edge, u, v, sign);
      if ((before < 0 && after > 0) || (before > 0 && after < 0)) {
        mixPoint(input, previous, i, before / (before - after), output, written);
        written += 3;
      }
      if (after >= 0) {
        for (let c = 0; c < 3; c++) output[written + c] = input[i + c];
        written += 3;
      }
      previous = i;
      before = after;
    }
    if (written === 0) return NONE;
    count = written;
    const swap = input; input = output; output = swap;
  }
  for (let axis = 0; axis < 3; axis++) {
    let delta = 0;
    for (let i = 3; i < count; i += 3) delta += input[i + axis] - input[axis];
    point[axis] = input[axis] + delta / (count / 3);
  }
  for (let edge = 0; edge < 9; edge += 3) {
    const next = nextCorner(edge);
    const length = Math.hypot(b[next + u] - b[edge + u], b[next + v] - b[edge + v]);
    if (inwardDistance(point, 0, b, edge, u, v, sign) <= epsilon * length) return TOUCH;
    const lengthA = Math.hypot(a[next + u] - a[edge + u], a[next + v] - a[edge + v]);
    if (inwardDistance(point, 0, a, edge, u, v, Math.sign(scratch.normalA[axis])) <= epsilon * lengthA) return TOUCH;
  }
  return COPLANAR;
}

/** Intersect two triangles (each an array of three XYZ points). */
export function intersectTriangles(triangleA, triangleB, { epsilon } = {}) {
  const a = new Float64Array(9), b = new Float64Array(9);
  for (let i = 0; i < 3; i++) {
    a.set(triangleA[i], 3 * i);
    b.set(triangleB[i], 3 * i);
  }
  epsilon ??= triangleEpsilon(a, b);
  const scratch = geometryScratch();
  let kind = planeIntersection(a, b, epsilon, scratch);
  if (kind === COPLANAR) kind = coplanarIntersection(a, b, epsilon, scratch);
  if (kind !== NONE) return { point: Array.from(scratch.point), penetrating: kind === CROSS };
  const pair = { distanceSquared: Infinity, pointA: [0, 0, 0], pointB: [0, 0, 0] };
  if (updateClosestPair(a, b, pair, scratch) > epsilon * epsilon) return null;
  return { point: pair.pointA, penetrating: false };
}
