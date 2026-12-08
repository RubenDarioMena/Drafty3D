import { boxDistanceSquared, buildTriangleBVH, containsPoint, traverseTrianglePairs } from './bvh.js';
import { diagnose, formatNumber } from './diagnose.js';
import {
  COPLANAR, CROSS, NONE, TOUCH, coplanarIntersection, geometryScratch, loadTriangle,
  planeIntersection, triangleEpsilon, updateClosestPair,
} from './triangle-geometry.js';

function prepare(mesh) {
  const tree = buildTriangleBVH(mesh);
  const b = tree.boxes;
  return { mesh, tree, diagonal: tree.nodeCount ? Math.hypot(b[3] - b[0], b[4] - b[1], b[5] - b[2]) : 0 };
}

function closed(part) {
  const d = part.diagnosis ??= diagnose(part.mesh);
  return d.watertight && !d.nonManifoldVerts && !d.nanVerts;
}

function overlappingInteriors(a, b) {
  for (let i = 0; i < 3; i++) {
    if (Math.min(a[i + 3], b[i + 3]) <= Math.max(a[i], b[i])) return false;
  }
  return true;
}

function canCross(a, b) {
  // A planar mesh can still cross another box if its plane lies strictly inside.
  for (let i = 0; i < 3; i++) {
    if (a[i + 3] <= b[i] || b[i + 3] <= a[i]) return false;
  }
  return true;
}

function containsBox(outer, inner) {
  for (let i = 0; i < 3; i++) {
    if (outer[i] > inner[i] || outer[i + 3] < inner[i + 3]) return false;
  }
  return true;
}

function centroid(triangle, out) {
  for (let i = 0; i < 3; i++) {
    out[i] = triangle[i] + ((triangle[i + 3] - triangle[i]) + (triangle[i + 6] - triangle[i])) / 3;
  }
}

// With disjoint surfaces each connected shell is entirely inside or outside.
// Test one representative per shell, including shells without any contact pairs.
function containedPoint(source, target, triangle, point, epsilon) {
  const tree = source.tree;
  const inside = index => {
    loadTriangle(tree, index, triangle);
    centroid(triangle, point);
    return containsPoint(target.tree, point, epsilon);
  };
  if (source.diagnosis.shells === 1) {
    return containsBox(target.tree.boxes, tree.boxes) && inside(tree.order[0]);
  }

  const parent = new Uint32Array(tree.positions.length / 3);
  const seen = new Uint8Array(parent.length);
  for (let i = 0; i < parent.length; i++) parent[i] = i;
  function root(v) {
    while (parent[v] !== v) {
      parent[v] = parent[parent[v]];
      v = parent[v];
    }
    return v;
  }
  for (const index of tree.order) {
    const i = 3 * index, ids = tree.triangles, first = root(ids[i]);
    parent[root(ids[i + 1])] = first;
    parent[root(ids[i + 2])] = first;
  }
  for (const index of tree.order) {
    const shell = root(tree.triangles[3 * index]);
    if (!seen[shell] && inside(index)) return true;
    seen[shell] = 1;
  }
  return false;
}

// A cut can run along a triangulation seam. Check the adjacent triangle
// interiors before treating the cut as a mere touch.
function faceEntersSolid(face, tree, witness, extent, epsilon, probe) {
  centroid(face, probe);
  if (containsPoint(tree, probe, epsilon)) return true;
  if (extent <= epsilon) return false;
  for (let i = 0; i < 9; i += 3) {
    const x = face[i] - witness[0], y = face[i + 1] - witness[1], z = face[i + 2] - witness[2];
    const length = Math.hypot(x, y, z);
    if (length <= epsilon) continue;
    const t = Math.min(0.5, 32 * epsilon / length);
    probe[0] = witness[0] + t * x;
    probe[1] = witness[1] + t * y;
    probe[2] = witness[2] + t * z;
    if (containsPoint(tree, probe, epsilon)) return true;
  }
  return false;
}

function sharedInterior(a, b, point, normal, epsilon, probe) {
  for (let direction = -1; direction <= 1; direction += 2) {
    for (let i = 0; i < 3; i++) probe[i] = point[i] + direction * (8 * epsilon) * normal[i];
    if (containsPoint(a, probe, epsilon) && containsPoint(b, probe, epsilon)) return true;
  }
  return false;
}

function intersection(point) {
  const witness = Array.from(point);
  return { status: 'INTERSECTING', distance: 0, pointA: witness, pointB: witness.slice() };
}

function compare(partA, partB, { tolerance } = {}) {
  if (tolerance !== undefined && (!Number.isFinite(tolerance) || tolerance < 0)) {
    throw new RangeError('Clearance tolerance must be finite and non-negative');
  }
  const a = partA.tree, b = partB.tree;
  if (!a.nodeCount || !b.nodeCount) return { status: 'DISJOINT', distance: Infinity, pointA: null, pointB: null };

  const lowerBound = boxDistanceSquared(a.boxes, 0, b.boxes, 0);
  const possibleCrossing = lowerBound === 0 && canCross(a.boxes, b.boxes);
  const possibleVolumeOverlap = possibleCrossing && overlappingInteriors(a.boxes, b.boxes);
  const solids = () => possibleVolumeOverlap && closed(partA) && closed(partB);
  const triangleA = new Float64Array(9), triangleB = new Float64Array(9);
  const scratch = geometryScratch(), probe = new Float64Array(3);
  const result = { distanceSquared: Infinity, pointA: [0, 0, 0], pointB: [0, 0, 0] };
  let overlap = null;

  traverseTrianglePairs(a, b, (i, j, boxDistance) => {
    loadTriangle(a, i, triangleA);
    loadTriangle(b, j, triangleB);
    if (boxDistance === 0) {
      const epsilon = triangleEpsilon(triangleA, triangleB);
      let kind = planeIntersection(triangleA, triangleB, epsilon, scratch);
      const point = scratch.point;
      if (kind === CROSS) {
        overlap = intersection(point);
        return -1;
      }
      if (kind === COPLANAR) kind = coplanarIntersection(triangleA, triangleB, epsilon, scratch);
      if (kind === TOUCH) {
        if (solids() &&
          (faceEntersSolid(triangleA, b, point, scratch.extent, epsilon, probe) ||
           faceEntersSolid(triangleB, a, point, scratch.extent, epsilon, probe))) {
          overlap = intersection(probe);
          return -1;
        }
      }
      if (kind === COPLANAR && solids() &&
          sharedInterior(a, b, point, scratch.normalB, epsilon, probe)) {
        overlap = intersection(point);
        return -1;
      }
      if (kind !== NONE && result.distanceSquared > 0) {
        result.distanceSquared = 0;
        for (let axis = 0; axis < 3; axis++) result.pointA[axis] = result.pointB[axis] = point[axis];
      }
    }
    if (result.distanceSquared > 0) updateClosestPair(triangleA, triangleB, result, scratch);
    if (result.distanceSquared <= lowerBound && !possibleCrossing) return -1;
    return result.distanceSquared;
  });
  if (overlap) return overlap;

  const ba = a.boxes, bb = b.boxes;
  const minDiagonal = Math.min(partA.diagonal, partB.diagonal);
  if (solids()) {
    const magnitude = Math.max(...ba.subarray(0, 6).map(Math.abs), ...bb.subarray(0, 6).map(Math.abs));
    const epsilon = Number.EPSILON * Math.max(32 * minDiagonal, 2 * magnitude);
    if (containedPoint(partA, partB, triangleA, probe, epsilon) ||
        containedPoint(partB, partA, triangleB, probe, epsilon)) return intersection(probe);
  }

  tolerance ??= 1e-6 * Math.hypot(
    Math.max(ba[3], bb[3]) - Math.min(ba[0], bb[0]),
    Math.max(ba[4], bb[4]) - Math.min(ba[1], bb[1]),
    Math.max(ba[5], bb[5]) - Math.min(ba[2], bb[2]),
  );
  const distance = Math.sqrt(result.distanceSquared);
  const status = distance <= tolerance ? 'CONTACT' : distance < 0.01 * minDiagonal ? 'NEAR_GAP' : 'DISJOINT';
  return { status, distance, pointA: result.pointA, pointB: result.pointB };
}

/** Measure the minimum clearance of two polygon meshes in world space. */
export function clearance(meshA, meshB, opts) {
  return compare(prepare(meshA), prepare(meshB), opts);
}

/** Measure each unordered pair in a named assembly (an object or Map). */
export function contactGraph(meshesByName, opts) {
  const entries = meshesByName instanceof Map ? Array.from(meshesByName) : Object.entries(meshesByName);
  const parts = entries.map(([, mesh]) => prepare(mesh));
  const pairs = [];
  for (let i = 0; i < parts.length; i++) {
    for (let j = i + 1; j < parts.length; j++) {
      pairs.push({ a: entries[i][0], b: entries[j][0], ...compare(parts[i], parts[j], opts) });
    }
  }
  return pairs;
}

const coordinates = point => `(${point.map(formatNumber).join(',')})`;

/** One line per pair for CLI and MCP output. */
export function formatClearance(a, b, { status, distance, pointA, pointB }) {
  const prefix = `clearance ${a} ${b}: ${status} d=${formatNumber(distance)}`;
  if (!pointA || !pointB) return prefix;
  if (distance === 0) return `${prefix} at ${coordinates(pointA)}`;
  return `${prefix} between ${coordinates(pointA)} and ${coordinates(pointB)}`;
}
