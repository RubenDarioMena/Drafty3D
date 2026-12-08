// Exact predicates on the binary input coordinates. A point (x,y,z,w) has
// Cartesian coordinates (x/w,y/w,z/w), with positive w. Splitting an edge
// therefore never rounds a point onto the wrong side of a subsequent plane.
import { ShapeUtils, Vector2 } from 'three';
import { Mesh, fromEdit, toEdit } from '../mesh.js';
import { boxesOverlap, facesAlongRay, facesInBox, faceTree, pointBounds, polygonBounds } from './boolean-spatial.js';

export const booleanDefaults = { object: null, operation: 'DIFFERENCE', solver: 'EXACT' };

const abs = n => n < 0n ? -n : n;
const dot = (a, b) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2];
const cross = (a, b) => [a[1]*b[2] - a[2]*b[1], a[2]*b[0] - a[0]*b[2], a[0]*b[1] - a[1]*b[0]];
const delta = (a, b) => [b[0]*a[3] - a[0]*b[3], b[1]*a[3] - a[1]*b[3], b[2]*a[3] - a[2]*b[3]];
const side = (plane, p) => dot(plane, p) + plane[3]*p[3];
const sign = n => n < 0n ? -1 : n > 0n ? 1 : 0;

const approximations = new WeakMap();
function approximate(values) {
  let result = approximations.get(values);
  if (!result) {
    result = values.map(Number);
    approximations.set(values, result);
  }
  return result;
}

function sideSign(plane, p) {
  const a = approximate(plane), b = approximate(p);
  const x = a[0]*b[0], y = a[1]*b[1], z = a[2]*b[2], w = a[3]*b[3];
  const value = x + y + z + w;
  // Each term has two integer conversions, a product and at most three
  // additions. Nonzero integer terms cannot underflow, and overflow or
  // cancellation within this absolute error bound requires the exact sign.
  const error = (Math.abs(x) + Math.abs(y) + Math.abs(z) + Math.abs(w)) * (8 * Number.EPSILON);
  return Math.abs(value) > error ? Math.sign(value) : sign(side(plane, p));
}

function reduced(values) {
  let gcd = 0n;
  for (const value of values) {
    let b = abs(value);
    while (b) {
      const remainder = gcd % b;
      gcd = b;
      b = remainder;
    }
    if (gcd === 1n) break;
  }
  return gcd > 1n ? values.map(v => v / gcd) : values;
}

function point(values) {
  return reduced(values[3] < 0n ? values.map(v => -v) : values);
}

const bits = new DataView(new ArrayBuffer(8));
function exactPoint(position) {
  const parts = Array.from(position, v => {
    bits.setFloat64(0, v);
    const word = bits.getBigUint64(0);
    const exponent = Number(word >> 52n & 2047n);
    const fraction = word & ((1n << 52n) - 1n);
    const significand = exponent ? fraction + (1n << 52n) : fraction;
    return [v < 0 ? -significand : significand, significand ? Math.max(1, exponent) - 1075 : 0];
  });
  const shift = Math.min(0, ...parts.map(([, e]) => e));
  return point([...parts.map(([n, e]) => n << BigInt(e - shift)), 1n << BigInt(-shift)]);
}

// Remove common powers of two before conversion if intermediate determinants
// exceed the exponent range of a double.
const cartesianCache = new WeakMap();
function cartesian(p) {
  let position = cartesianCache.get(p);
  if (position) return position;
  position = p.slice(0, 3).map(n => {
    const shift = v => BigInt(Math.max(0, abs(v).toString(2).length - 54));
    const a = shift(n), b = shift(p[3]);
    const mantissa = Number(abs(n) >> a) / Number(p[3] >> b);
    return (n < 0n ? -mantissa : mantissa) * 2 ** Number(a - b);
  });
  cartesianCache.set(p, position);
  return position;
}

const planeThrough = (normal, p) => [...normal.map(v => v*p[3]), -dot(normal, p)];
const through = (normal, p) => reduced(planeThrough(normal, p));

function polygonNormal(points) {
  if (points.length === 3) return cross(delta(points[0], points[1]), delta(points[0], points[2]));
  if (points.length === 4) {
    // The two fan triangles share weights at corners 0 and 2. The
    // remaining weights suffice to put their normals over one denominator.
    const [a, b, c, d] = points, diagonal = delta(a, c);
    const first = cross(delta(a, b), diagonal), second = cross(diagonal, delta(a, d));
    return first.map((value, i) => value*d[3] + second[i]*b[3]);
  }
  // Dominant projection and winding for a possibly concave loop.
  let area = [0n, 0n, 0n, 1n];
  for (let i = 1; i + 1 < points.length; i++) {
    const n = cross(delta(points[0], points[i]), delta(points[0], points[i + 1]));
    const w = points[0][3] ** 2n * points[i][3] * points[i + 1][3];
    area = reduced([...n.map((v, j) => v*area[3] + area[j]*w), w*area[3]]);
  }
  return area.slice(0, 3);
}

const polygonPlane = points => through(polygonNormal(points), points[0]);

function face(points, plane = polygonPlane(points)) {
  const normal = plane.slice(0, 3);
  // Boundary planes are only used for signs and edge intersections.
  // A common positive factor cancels in both.
  const boundaries = points.map((p, i) =>
    planeThrough(cross(normal, delta(p, points[(i + 1) % points.length])), p));
  return { points, plane, boundaries };
}

function canRejoinFace(mesh, loop, plane) {
  const origin = mesh.verts.get(loop[0]);
  const normal = approximate(plane).slice(0, 3);
  const length = Math.hypot(...normal);
  if (!Number.isFinite(length) || !length) return false;
  const unit = normal.map(value => value / length);
  let span = 0, deviation = 0;
  for (const id of loop) {
    const offset = mesh.verts.get(id).map((value, i) => value - origin[i]);
    span = Math.max(span, Math.hypot(...offset));
    deviation = Math.max(deviation, Math.abs(dot(unit, offset)));
  }
  // Allow for accumulated rounding of vertices from consecutive modifiers.
  return Number.isFinite(span) && deviation <= (256 * Number.EPSILON) * span;
}

function convexFaces(mesh, rejoinSourceFaces = false) {
  const vertices = new Map([...mesh.verts].map(([id, p]) => [id, exactPoint(p)]));
  return [...mesh.faces].flatMap(([sourceFace, loop]) => {
    const points = loop.map(id => vertices.get(id));
    const plane = polygonPlane(points);
    if (plane.every(v => !v)) return [];
    if (points.every(p => !sideSign(plane, p))) {
      const f = face(points, plane);
      if (points.every(p => f.boundaries.every(e => sideSign(e, p) >= 0))) {
        return [{ ...f, sourceFace }];
      }
    }
    const axis = [0, 1, 2].reduce((a, b) => abs(plane[a]) >= abs(plane[b]) ? a : b);
    // Transforms and previous Boolean results can round a planar input face
    // out of its plane. Cut its triangles exactly, then restore their shared
    // source face if the deviation is at floating-point precision.
    const rejoin = rejoinSourceFaces && canRejoinFace(mesh, loop, plane);
    const outline = loop.map(id => {
      const p = mesh.verts.get(id);
      return new Vector2(p[(axis + 1) % 3], p[(axis + 2) % 3]);
    });
    return ShapeUtils.triangulateShape(outline, []).flatMap(indices => {
      if (plane[axis] < 0n) indices.reverse();
      const corners = indices.map(i => points[i]);
      // Rejoined triangles use their source identity during assembly, so
      // their plane coefficients also only need to be proportional.
      const trianglePlane = rejoin ? planeThrough(polygonNormal(corners), corners[0]) : undefined;
      const triangle = face(corners, trianglePlane);
      return triangle.plane.some(Boolean) ? [{ ...triangle, sourceFace, rejoin }] : [];
    });
  });
}

function split(points, plane) {
  const signs = points.map(p => sideSign(plane, p));
  if (!signs.includes(-1) || !signs.includes(1)) return [points];
  const front = [], back = [];
  points.forEach((p, i) => {
    const j = (i + 1) % points.length;
    const a = signs[i], b = signs[j];
    if (a >= 0) front.push(p);
    if (a <= 0) back.push(p);
    if (a*b < 0) {
      const intersection = point(edgeIntersection(p, points[j], plane));
      front.push(intersection);
      back.push(intersection);
    }
  });
  return [front, back];
}

// Reuse the exact extents when a face is tested against several candidates.
const exactBoxes = new WeakMap();
function exactBounds(points) {
  let bounds = exactBoxes.get(points);
  if (bounds) return bounds;
  bounds = Array(6).fill(points[0]);
  for (let i = 1; i < points.length; i++) {
    const p = points[i];
    for (let axis = 0; axis < 3; axis++) {
      if (compareAxis(p, bounds[axis], axis) < 0n) bounds[axis] = p;
      if (compareAxis(p, bounds[axis + 3], axis) > 0n) bounds[axis + 3] = p;
    }
  }
  exactBoxes.set(points, bounds);
  return bounds;
}

function edgeIntersection(p, q, plane) {
  const a = side(plane, p), b = side(plane, q);
  // Crossing distances have opposite signs. Keep the weight positive
  // so rational comparisons also work before the point is reduced.
  return b > 0n ? p.map((v, axis) => b*v - a*q[axis]) : p.map((v, axis) => a*q[axis] - b*v);
}

function sectionInterval(points, plane, axis) {
  const signs = points.map(p => sideSign(plane, p));
  let start, end;
  points.forEach((p, index) => {
    const next = (index + 1) % points.length;
    const a = signs[index], b = signs[next];
    const hit = !a ? p : a*b < 0 ? edgeIntersection(p, points[next], plane) : null;
    if (!hit) return;
    if (!start || compareAxis(hit, start, axis) < 0n) start = hit;
    if (!end || compareAxis(hit, end, axis) > 0n) end = hit;
  });
  return start && compareAxis(start, end, axis) < 0n ? [start, end] : null;
}

const compareAxis = (p, q, axis) => p[axis]*q[3] - q[axis]*p[3];
const pointKeys = new WeakMap();
function pointKey(p) {
  let key = pointKeys.get(p);
  if (key === undefined) {
    key = p.join();
    pointKeys.set(p, key);
  }
  return key;
}
const edgeKey = (a, b) => a < b ? `${a}|${b}` : `${b}|${a}`;

function intersectionSegment(a, b, planeA, planeB) {
  const direction = cross(planeA.slice(0, 3), planeB.slice(0, 3));
  const axis = direction.findIndex(value => value !== 0n);
  if (axis < 0) return null;
  const left = sectionInterval(a, planeB, axis);
  if (!left) return null;
  const right = sectionInterval(b, planeA, axis);
  if (!right) return null;
  const start = compareAxis(left[0], right[0], axis) >= 0n ? left[0] : right[0];
  const end = compareAxis(left[1], right[1], axis) <= 0n ? left[1] : right[1];
  return compareAxis(start, end, axis) < 0n ? [start, end] : null;
}

function pieces(f, others, constraints) {
  let cells = [f.points];
  if (!others.length) return cells;
  const bounds = exactBounds(f.points);
  for (const other of others) {
    const box = exactBounds(other.points);
    if ([0, 1, 2].some(axis => compareAxis(bounds[axis + 3], box[axis], axis) < 0n ||
        compareAxis(box[axis + 3], bounds[axis], axis) < 0n)) continue;
    const signs = other.points.map(p => sideSign(f.plane, p));
    if (signs.every(d => d > 0) || signs.every(d => d < 0)) continue;
    if (f.boundaries.some(e => other.points.every(p => sideSign(e, p) < 0)) ||
        other.boundaries.some(e => f.points.every(p => sideSign(e, p) < 0))) continue;
    // In a shared plane the overlap is bounded by the other polygon's edges.
    const coplanar = signs.every(d => !d);
    if (constraints && !coplanar) {
      const segment = intersectionSegment(f.points, other.points, f.plane, other.plane);
      if (segment) constraints.push(segment.map(point));
    }
    const cuts = coplanar ? other.boundaries : [other.plane];
    for (const cut of cuts) cells = cells.flatMap(cell => {
      if (!coplanar && (!boxesOverlap(polygonBounds(cell), polygonBounds(other.points)) ||
          !intersectionSegment(cell, other.points, f.plane, other.plane))) return [cell];
      return split(cell, cut);
    });
  }
  return cells;
}

function boundarySign(boundaries, p, orientation = 1) {
  let result = 1;
  for (const boundary of boundaries) {
    const s = sideSign(boundary, p) * orientation;
    if (s < 0) return -1;
    if (!s) result = 0;
  }
  return result;
}

// Ray parity, retrying an exact edge or vertex hit with a new direction.
// (1,k,k²) lies in any given plane for at most two values of k.
function occupancy(p, normal, others, tree) {
  for (let k = 1n; ; k++) {
    const ray = [1n, k, k*k];
    let inside = false, ambiguous = false;
    for (const f of tree ? facesAlongRay(tree, p, ray) : others) {
      const distance = side(f.plane, p);
      const rate = dot(f.plane, ray);
      if (distance && (!rate || (distance > 0n) === (rate > 0n))) continue;
      // The hit is only classified here, so its homogeneous weight may
      // remain negative and there is no need to canonicalize it.
      const hit = distance ? p.map((v, i) => v*rate - distance*(ray[i] ?? 0n)) : p;
      const edges = boundarySign(f.boundaries, hit, distance && rate < 0n ? -1 : 1);
      if (edges >= 0) {
        if (!distance) {
          const aligned = dot(normal, f.plane) > 0n;
          return { minus: aligned, plus: !aligned, shared: true };
        }
        if (!edges) { ambiguous = true; break; }
        inside = !inside;
      } else if (!rate && !distance) { ambiguous = true; break; }
    }
    if (!ambiguous) return { minus: inside, plus: inside, shared: false };
  }
}

function simplifyBoundary(points, protectedPoints = new Set()) {
  const cycle = points.slice();
  let changed = true;
  while (changed && cycle.length > 3) {
    changed = false;
    for (let index = 0; index < cycle.length; index++) {
      const previous = cycle[(index + cycle.length - 1) % cycle.length];
      const current = cycle[index];
      const next = cycle[(index + 1) % cycle.length];
      if (protectedPoints.has(pointKey(current))) continue;
      if (cross(delta(previous, current), delta(current, next)).every(value => !value)) {
        cycle.splice(index, 1);
        changed = true;
        break;
      }
    }
  }
  return cycle;
}

// A face can only store one loop. Merge the cells of a multi-hole region
// along shared boundary paths, retaining enough seams to keep each face simple.
function partitionAroundHoles(component, infos, neighbors) {
  // Edge alignment has already interned coincident vertices.
  const regions = new Map(component.map(index => {
    const { points } = infos[index];
    return [index, new Map(points.map((p, i) => [p, points[(i + 1) % points.length]]))];
  }));
  const pending = new Set(component);
  while (pending.size) {
    const index = pending.values().next().value;
    pending.delete(index);
    for (const other of neighbors[index]) {
      let large = regions.get(index), small = regions.get(other);
      if (large.size < small.size) [large, small] = [small, large];
      let sharedEdges = 0, sharedVertices = 0, sameDirection = false;
      for (const [from, to] of small) {
        if (large.has(from)) sharedVertices++;
        if (large.get(to) === from) sharedEdges++;
        if (large.get(from) === to) { sameDirection = true; break; }
      }
      // On two simple cycles this equality means all common vertices lie
      // along a single path of opposite half-edges.
      if (sameDirection || !sharedEdges || sharedVertices !== sharedEdges + 1) continue;
      const additions = [];
      for (const [from, to] of small) {
        if (large.get(to) === from) large.delete(to);
        else additions.push([from, to]);
      }
      for (const [from, to] of additions) large.set(from, to);
      regions.set(index, large);
      regions.delete(other);
      pending.delete(other);
      for (const adjacent of neighbors[other]) {
        neighbors[adjacent].delete(other);
        if (adjacent === index) continue;
        neighbors[index].add(adjacent);
        neighbors[adjacent].add(index);
      }
      pending.add(index);
      break;
    }
  }
  return Array.from(regions.values(), next => {
    const start = next.keys().next().value, loop = [];
    let p = start;
    do {
      loop.push(p);
      p = next.get(p);
    } while (p !== start);
    return loop;
  });
}

// Reassemble cells within each original face, allowing roundoff-scale
// differences between its tessellated planes. Separate source faces retain
// their identity and their shared boundary vertices.
function mergeCoplanarPolygons(polygons, protectedPoints, openSource, keepEdge) {
  const edgeKeyFor = (a, b) => edgeKey(pointKey(a), pointKey(b));
  const infos = polygons.map(({ points, source, mergePlane }, index) => ({
    index, points, source, plane: mergePlane === undefined ? polygonPlane(points).join() : mergePlane,
  }));
  const byEdge = new Map();
  for (const info of infos) info.points.forEach((from, corner) => {
    const to = info.points[(corner + 1) % info.points.length], key = edgeKeyFor(from, to);
    const uses = byEdge.get(key) ?? [];
    uses.push({ info, from, to });
    byEdge.set(key, uses);
  });
  const neighbors = infos.map(() => new Set());
  for (const uses of byEdge.values()) for (let a = 0; a < uses.length; a++) {
    for (let b = a + 1; b < uses.length; b++) {
      const left = uses[a], right = uses[b];
      if (left.info.source !== right.info.source || left.info.plane !== right.info.plane) continue;
      if (pointKey(left.from) === pointKey(right.from)) continue;
      if (keepEdge?.(left.info.source, left.from, left.to)) continue;
      neighbors[left.info.index].add(right.info.index);
      neighbors[right.info.index].add(left.info.index);
    }
  }
  const loopsFor = members => {
    const set = new Set(members), boundary = [];
    for (const index of members) {
      const { points } = infos[index];
      for (let corner = 0; corner < points.length; corner++) {
        const from = points[corner], to = points[(corner + 1) % points.length];
        const uses = byEdge.get(edgeKeyFor(from, to)).filter(use => set.has(use.info.index));
        if (uses.length === 1) boundary.push({ from, to });
        else if (uses.length !== 2 || pointKey(uses[0].from) === pointKey(uses[1].from)) return [];
      }
    }
    const outgoing = new Map();
    for (const edge of boundary) {
      const key = pointKey(edge.from);
      // Two contours that touch at a vertex cannot be represented as one face.
      if (outgoing.has(key)) return [];
      outgoing.set(key, edge);
    }
    const remaining = new Set(boundary), loops = [];
    while (remaining.size) {
      const start = [...remaining].sort((a, b) => pointKey(a.from).localeCompare(pointKey(b.from)))[0];
      const cycle = [start.from];
      let edge = start;
      while (remaining.delete(edge)) {
        cycle.push(edge.to);
        if (pointKey(edge.to) === pointKey(cycle[0])) break;
        edge = outgoing.get(pointKey(edge.to));
      }
      if (cycle.length < 4 || pointKey(cycle.at(-1)) !== pointKey(cycle[0])) return [];
      cycle.pop();
      loops.push(simplifyBoundary(cycle, protectedPoints));
    }
    return loops;
  };
  const signedArea = points => {
    const plane = polygonPlane(points);
    const axis = [0, 1, 2].reduce((a, b) => abs(plane[a]) >= abs(plane[b]) ? a : b);
    let area = 0;
    for (let i = 0; i < points.length; i++) {
      const a = cartesian(points[i]), b = cartesian(points[(i + 1) % points.length]);
      area += a[(axis + 1) % 3] * b[(axis + 2) % 3] - b[(axis + 1) % 3] * a[(axis + 2) % 3];
    }
    return area / 2;
  };
  const distance = (a, b) => Math.hypot(...cartesian(a).map((value, axis) => value - cartesian(b)[axis]));
  const bridgeHole = (outer, hole) => {
    const plane = polygonPlane(outer);
    const axis = [0, 1, 2].reduce((a, b) => abs(plane[a]) >= abs(plane[b]) ? a : b);
    const u = (axis + 1) % 3, v = (axis + 2) % 3;
    const path = (loop, start, end) => {
      const points = [loop[start]];
      for (let index = start, guard = loop.length + 1; guard-- > 0;) {
        index = (index + 1) % loop.length;
        points.push(loop[index]);
        if (index === end) break;
      }
      return points;
    };
    const orient = ({ from, du, dv }, p) =>
      sign(du*compareAxis(p, from, v) - dv*compareAxis(p, from, u));
    const simple = points => {
      const edges = points.map((from, i) => {
        const to = points[(i + 1) % points.length];
        const a = pointBounds(from), b = pointBounds(to);
        return { from, to, du: compareAxis(to, from, u), dv: compareAxis(to, from, v),
          minU: Math.min(a[u], b[u]), maxU: Math.max(a[u + 3], b[u + 3]),
          minV: Math.min(a[v], b[v]), maxV: Math.max(a[v + 3], b[v + 3]) };
      });
      for (let i = 0; i < edges.length; i++) for (let j = i + 2; j < edges.length; j++) {
        if (!i && j === edges.length - 1) continue;
        const a = edges[i], b = edges[j];
        if (a.maxU < b.minU || b.maxU < a.minU || a.maxV < b.minV || b.maxV < a.minV) continue;
        const ab = orient(a, b.from);
        if (!ab || ab !== -orient(a, b.to)) continue;
        const ba = orient(b, a.from);
        if (ba && ba === -orient(b, a.to)) return false;
      }
      return true;
    };
    const bridges = outer.flatMap((a, oi) => hole.map((b, hi) => ({ oi, hi, length: distance(a, b) })));
    const finiteCosts = Number.isFinite(2 * bridges.reduce((max, bridge) => Math.max(max, bridge.length), 0));
    if (finiteCosts) bridges.sort((a, b) => a.length - b.length);
    // On open surfaces, Blender's Exact solver splits the centered grid
    // face-hole fixture into equal-area hexagons among equal-length bridges.
    const compare = (a, b) => a.cost - b.cost || (openSource ? b.balance - a.balance : 0) ||
      a.indices.localeCompare(b.indices);
    let best;
    const unbounded = [];
    for (const a of bridges) {
      // A more expensive pair cannot beat a valid pair. Still check all ties
      // so the original balance, loop order and index tie-breaks apply.
      if (finiteCosts && best && a.length + bridges[0].length > best.cost) break;
      for (const b of bridges) {
        const cost = a.length + b.length;
        if (finiteCosts && best && cost > best.cost) break;
        const { oi, hi } = a, { oi: oj, hi: hj } = b;
        if (oi === oj || hi === hj) continue;
        const first = [...path(outer, oi, oj), ...path(hole, hj, hi)];
        const second = [...path(outer, oj, oi), ...path(hole, hi, hj)];
        if (new Set(first.map(pointKey)).size !== first.length ||
            new Set(second.map(pointKey)).size !== second.length || !simple(first) || !simple(second)) continue;
        const areaA = Math.abs(signedArea(first)), areaB = Math.abs(signedArea(second));
        if (!areaA || !areaB) continue;
        const option = { first, second, cost, balance: Math.min(areaA, areaB), indices: [oi, hi, oj, hj].join(',') };
        if (!finiteCosts) unbounded.push(option);
        else if (!best || compare(option, best) < 0) best = option;
      }
    }
    if (!finiteCosts) best = unbounded.sort(compare)[0];
    if (!best) return [];
    const { first, second } = best;
    return [simplifyBoundary(first, protectedPoints), simplifyBoundary(second, protectedPoints)];
  };

  const unseen = new Set(infos.map(info => info.index)), merged = [];
  const addLoop = (points, source) => merged.push({ points, source });
  while (unseen.size) {
    const first = unseen.values().next().value, queue = [first], component = [];
    unseen.delete(first);
    while (queue.length) {
      const current = queue.pop();
      component.push(current);
      for (const neighbor of neighbors[current]) if (unseen.delete(neighbor)) queue.push(neighbor);
    }
    let loops = loopsFor(component);
    if (loops.length === 2) {
      loops.sort((a, b) => Math.abs(signedArea(b)) - Math.abs(signedArea(a)));
      loops = bridgeHole(...loops);
    }
    if (loops.length > 2 && !keepEdge) loops = partitionAroundHoles(component, infos, neighbors);
    if (!loops.length || (loops.length > 2 && keepEdge)) {
      // Keep the cells when the boundary is pinched or cannot be bridged,
      // or when merging a multi-hole region could erase edit-mode cuts.
      for (const index of component.sort((a, b) => a - b)) addLoop(infos[index].points, infos[index].source);
    } else {
      for (const loop of loops) addLoop(loop, infos[first].source);
    }
  }
  return merged;
}

const linesByPoint = new WeakMap();
function projectiveLine(a, b) {
  let endpoints = linesByPoint.get(a);
  const existing = endpoints?.get(b) ?? linesByPoint.get(b)?.get(a);
  if (existing) return existing;
  const direction = delta(a, b);
  const axis = direction.findIndex(v => v !== 0n);
  // Direction plus moment uniquely identify an unoriented projective line.
  const line = reduced([...direction, ...cross(a, b)]);
  const key = (line[axis] < 0n ? line.map(v => -v) : line).join();
  const result = { axis, key };
  if (!endpoints) {
    endpoints = new WeakMap();
    linesByPoint.set(a, endpoints);
  }
  endpoints.set(b, result);
  return result;
}

function alignPieceEdges(polygons, constraints = []) {
  const vertices = new Map(), points = [];
  const vertexFor = p => {
    const key = pointKey(p);
    if (!vertices.has(key)) {
      vertices.set(key, points.length);
      points.push(p);
    }
    return vertices.get(key);
  };
  const loops = polygons.map(poly => poly.map(vertexFor));
  // Plane cuts on adjacent faces can end at different places on their shared
  // edge. Insert all intermediate corners so subsequent modifiers see twins.
  const lines = new Map();
  const lineFor = (a, b) => {
    const { axis, key } = projectiveLine(a, b);
    if (!lines.has(key)) lines.set(key, { axis, ids: new Set() });
    return lines.get(key);
  };
  const edgeLines = loops.map(loop => loop.map((id, i) => {
    const next = loop[(i + 1) % loop.length];
    const entry = lineFor(points[id], points[next]);
    entry.ids.add(id);
    entry.ids.add(next);
    return entry;
  }));
  for (const segment of constraints) {
    const line = lineFor(...segment);
    for (const p of segment) line.ids.add(vertexFor(p));
  }
  for (const line of lines.values()) {
    line.ordered = [...line.ids].sort((a, b) => {
      const d = points[a][line.axis]*points[b][3] - points[b][line.axis]*points[a][3];
      return d < 0n ? -1 : 1;
    });
  }
  const cycles = loops.map((loop, k) => {
    const cycle = [];
    loop.forEach((id, i) => {
      const ordered = edgeLines[k][i].ordered;
      const start = ordered.indexOf(id), end = ordered.indexOf(loop[(i + 1) % loop.length]);
      const step = start < end ? 1 : -1;
      for (let j = start; j !== end; j += step) cycle.push(ordered[j]);
    });
    return cycle;
  });
  return { cycles, points };
}

function mergedPieces(polygons, openSource, cuts) {
  const owners = new Map();
  for (const { points, source } of polygons) for (const p of points) {
    const key = pointKey(p), sources = owners.get(key) ?? new Set();
    sources.add(source);
    owners.set(key, sources);
  }
  const protectedPoints = new Set([...owners].filter(([, sources]) => sources.size > 1).map(([key]) => key));
  const segments = cuts ? [...cuts.values()].flat() : [];
  for (const segment of segments) for (const p of segment) protectedPoints.add(pointKey(p));
  const { cycles, points } = alignPieceEdges(polygons.map(({ points }) => points), segments);
  const aligned = cycles.map((cycle, index) => ({
    ...polygons[index], points: cycle.map(id => points[id]),
  }));
  const keepEdge = cuts && ((source, a, b) => cuts.get(source)?.some(segment => onSegment(a, segment) && onSegment(b, segment)));
  return mergeCoplanarPolygons(aligned, protectedPoints, openSource, keepEdge);
}

function onSegment(p, [a, b]) {
  const direction = delta(a, b), axis = direction.findIndex(value => value !== 0n);
  return cross(direction, delta(a, p)).every(value => !value) &&
    compareAxis(a, p, axis)*compareAxis(b, p, axis) <= 0n;
}

// Cancel opposite half-edges only when their union has a single simple
// boundary. This preserves the other faces' seam vertices.
function joinedBoundary(first, second) {
  const edges = new Map();
  let sharedEdges = 0;
  for (const cycle of [first, second]) for (let i = 0; i < cycle.length; i++) {
    const from = cycle[i], to = cycle[(i + 1) % cycle.length];
    const key = edgeKey(from, to), previous = edges.get(key);
    if (!previous) edges.set(key, [from, to]);
    else if (previous[0] === to) {
      edges.delete(key);
      sharedEdges++;
    } else return null;
  }
  const firstVertices = new Set(first);
  const sharedVertices = second.filter(id => firstVertices.has(id)).length;
  // The two faces must meet along one continuous path.
  if (!sharedEdges || sharedVertices !== sharedEdges + 1) return null;
  const next = new Map(edges.values());
  if (next.size !== edges.size || next.size < 3) return null;
  const start = next.keys().next().value, boundary = [];
  let vertex = start;
  while (next.has(vertex)) {
    boundary.push(vertex);
    const following = next.get(vertex);
    next.delete(vertex);
    vertex = following;
  }
  return vertex === start && !next.size ? boundary : null;
}

function absorbCollapsedLoops(cycles, polygons, sourceSize) {
  const collapsed = [];
  for (const [index, { points, source }] of polygons.entries()) {
    const tolerance = sourceSize.get(source) * Number.EPSILON;
    if (!Number.isFinite(tolerance)) continue;
    const origin = cartesian(points[0]);
    if (points.every(p => cartesian(p).every((value, axis) => Math.abs(value - origin[axis]) <= tolerance))) {
      collapsed.push(index);
    }
  }
  if (!collapsed.length) return false;
  // An exact corner can have several rational vertices within the precision
  // of its input face. Keep their edges in the adjacent face loops, where
  // they do not need to bound a standalone face.
  const incident = new Map();
  const edgeKeys = cycle => cycle.map((from, i) => edgeKey(from, cycle[(i + 1) % cycle.length]));
  const link = index => {
    for (const key of edgeKeys(cycles[index])) {
      if (!incident.has(key)) incident.set(key, new Set());
      incident.get(key).add(index);
    }
  };
  const unlink = index => {
    for (const key of edgeKeys(cycles[index])) incident.get(key).delete(index);
  };
  cycles.forEach((_, index) => link(index));
  const tiny = new Set(collapsed);
  let changed = false;
  for (const index of collapsed) {
    if (!cycles[index]) continue;
    const neighbors = new Map();
    for (const key of edgeKeys(cycles[index])) {
      const uses = incident.get(key);
      if (uses.size !== 2) continue;
      for (const other of uses) if (other !== index) {
        neighbors.set(other, (neighbors.get(other) ?? 0) + 1);
      }
    }
    const ordered = [...neighbors].sort(([a, sharedA], [b, sharedB]) =>
      Number(tiny.has(a)) - Number(tiny.has(b)) || sharedB - sharedA);
    for (const [other] of ordered) {
      const boundary = joinedBoundary(cycles[other], cycles[index]);
      if (!boundary) continue;
      unlink(index);
      unlink(other);
      cycles[index] = null;
      cycles[other] = boundary;
      link(other);
      changed = true;
      break;
    }
  }
  return changed;
}

function meshFromPieces(polygons, openSource, sourceSize) {
  const merged = mergedPieces(polygons, openSource);
  const { cycles, points } = alignPieceEdges(merged.map(({ points }) => points));
  const changed = absorbCollapsedLoops(cycles, merged, sourceSize);
  const used = changed ? new Set(cycles.flatMap(cycle => cycle ?? [])) : null;
  const mesh = new Mesh();
  const vertices = points.map((p, i) => !used || used.has(i) ? mesh.addVert(cartesian(p)) : undefined);
  for (const cycle of cycles) if (cycle) mesh.addFaceOwned(cycle.map(id => vertices[id]));
  return mesh;
}

const operations = {
  DIFFERENCE: (a, b) => a && !b,
  UNION: (a, b) => a || b,
  INTERSECT: (a, b) => a && b,
};

const samplePoint = cell => cell.reduce((sum, p) => sum.map((v, i) => v + p[i]), [0n, 0n, 0n, 0n]);
const coversPoint = (f, p) => !sideSign(f.plane, p) && boundarySign(f.boundaries, p) >= 0;

function windingSides(p, normal, faces) {
  for (let k = 1n; ; k++) {
    const ray = [1n, k, k*k], direction = dot(normal, ray);
    if (!direction) continue;
    let winding = 0, surface = 0, ambiguous = false;
    for (const f of faces) {
      const distance = side(f.plane, p), rate = dot(f.plane, ray);
      if (!distance) {
        if (cross(normal, f.plane).every(value => !value) && coversPoint(f, p)) {
          surface += dot(normal, f.plane) > 0n ? 1 : -1;
        }
        continue;
      }
      if (!rate || (distance > 0n) === (rate > 0n)) continue;
      const hit = p.map((v, i) => v*rate - distance*(ray[i] ?? 0n));
      const edges = boundarySign(f.boundaries, hit, rate < 0n ? -1 : 1);
      if (edges < 0) continue;
      if (!edges) { ambiguous = true; break; }
      winding += rate > 0n ? 1 : -1;
    }
    if (!ambiguous) {
      const minus = winding + (direction > 0n ? surface : 0);
      return { minus: minus > 0, plus: minus - surface > 0 };
    }
  }
}

function clipSegment(segment, boundaries) {
  let [a, b] = segment;
  for (const boundary of boundaries) {
    const da = side(boundary, a), db = side(boundary, b);
    if (da < 0n && db < 0n) return null;
    if (da >= 0n && db >= 0n) continue;
    const hit = point(a.map((v, axis) => db*v - da*b[axis]));
    if (da < 0n) a = hit;
    else b = hit;
  }
  return pointKey(a) === pointKey(b) ? null : [a, b];
}

// An intersection can end inside a face. Connect each free end to a visible
// corner so merging the cells leaves the finite cut on two valid face loops.
function bridgeFreeEnds(f, segments, cells, sourceCuts) {
  const unique = new Map(segments.map(([a, b]) => [edgeKey(pointKey(a), pointKey(b)), [a, b]]));
  const ends = new Map([...unique.values()].flat().map(p => [pointKey(p), p]));
  const linePlane = (a, b) => through(cross(f.plane, delta(a, b)), a);
  for (const [key, p] of ends) {
    if (f.boundaries.some(boundary => !side(boundary, p))) continue;
    const adjacent = [...unique.values()].filter(segment => onSegment(p, segment));
    if (adjacent.length !== 1 || !adjacent[0].some(q => pointKey(q) === key)) continue;
    const candidates = f.points.filter(corner => {
      const bridge = [p, corner], plane = linePlane(...bridge);
      return sourceCuts.every(([a, b]) => {
        const line = linePlane(a, b);
        const crosses = side(plane, a)*side(plane, b) < 0n && side(line, p)*side(line, corner) < 0n;
        return !crosses && [a, b].every(q =>
          pointKey(q) === key || pointKey(q) === pointKey(corner) || !onSegment(q, bridge));
      });
    });
    if (!candidates.length) continue;
    const position = cartesian(p);
    const distance = q => Math.hypot(...cartesian(q).map((value, axis) => value - position[axis]));
    const corner = candidates.reduce((nearest, q) => distance(q) < distance(nearest) ? q : nearest);
    const bridge = [p, corner], plane = linePlane(...bridge);
    sourceCuts.push(bridge);
    cells = cells.flatMap(cell => clipSegment(bridge, face(cell).boundaries) ? split(cell, plane) : [cell]);
  }
  return cells;
}

function editFacePieces(mesh, faces, groups, { mode, operation, use_self, use_swap }) {
  const byGroup = [faces.filter(f => groups.get(f.sourceFace) === 0), faces.filter(f => groups.get(f.sourceFace) === 1)];
  const order = new Map(faces.map((f, index) => [f, index]));
  const cuts = new Map(), intersections = new Map(), polygons = [];
  const classify = operations[operation];
  const withinGroup = mode === 'SELECT' || use_self;
  const selectedIsFirst = operation !== 'DIFFERENCE' || use_swap;
  for (const f of faces) {
    const source = f.sourceFace, group = groups.get(source);
    const otherGroup = byGroup[1 - group];
    const others = withinGroup ? faces.filter(other => other.sourceFace !== source) : otherGroup;
    const sourceCuts = cuts.get(source) ?? [];
    cuts.set(source, sourceCuts);
    const segments = [];
    let cells = pieces(f, others, segments);
    sourceCuts.push(...segments);
    for (const [a, b] of segments) intersections.set(edgeKey(pointKey(a), pointKey(b)), [a, b]);
    for (const other of others) {
      if (!other.points.every(p => !sideSign(f.plane, p))) continue;
      if (!cells.some(cell => coversPoint(other, samplePoint(cell)))) continue;
      other.points.forEach((a, i) => {
        const segment = clipSegment([a, other.points[(i + 1) % other.points.length]], f.boundaries);
        if (segment) sourceCuts.push(segment);
      });
    }
    if (!operation && segments.length) cells = bridgeFreeEnds(f, segments, cells, sourceCuts);
    for (const cell of cells) {
      const sample = samplePoint(cell);
      if (others.some(other => order.get(other) < order.get(f) && coversPoint(other, sample))) continue;
      if (!operation) {
        polygons.push({ points: cell, source });
        continue;
      }
      const own = use_self ? windingSides(sample, f.plane, byGroup[group]) : { minus: true, plus: false };
      const classifyOther = use_self ? windingSides : occupancy;
      const opposite = classifyOther(sample, f.plane, otherGroup);
      const combine = (a, b) => (group === 0) === selectedIsFirst ? classify(a, b) : classify(b, a);
      const back = combine(own.minus, opposite.minus), front = combine(own.plus, opposite.plus);
      if (back !== front) polygons.push({ points: back ? cell : cell.toReversed(), source });
    }
  }
  const existing = [...mesh.edges.values()].map(([a, b]) => [exactPoint(mesh.verts.get(a)), exactPoint(mesh.verts.get(b))])
    .filter(([a, b]) => pointKey(a) !== pointKey(b));
  const seams = [...intersections.values()].filter(segment => !existing.some(edge => segment.every(p => onSegment(p, edge))));
  return { cuts, seams, polygons };
}

// At an intersection vertex, faces stay joined through edges that are not cut.
// Walk those connections to identify the copies needed by Separate All.
function separateFans(cycles, seamEdges) {
  const edgeFaces = new Map(), parents = new Map();
  const corner = (key, face) => `${key}:${face}`;
  const root = id => {
    if (!parents.has(id)) parents.set(id, id);
    let parent = parents.get(id);
    while (parent !== parents.get(parent)) parent = parents.get(parent);
    parents.set(id, parent);
    return parent;
  };
  cycles.forEach((cycle, face) => cycle.forEach((a, i) => {
    const b = cycle[(i + 1) % cycle.length], edge = edgeKey(a, b);
    if (seamEdges.has(edge)) return;
    const neighbor = edgeFaces.get(edge);
    if (neighbor === undefined) edgeFaces.set(edge, face);
    else for (const key of [a, b]) parents.set(root(corner(key, face)), root(corner(key, neighbor)));
  }));
  return (key, face) => root(corner(key, face));
}

function sameCycle(before, after) {
  const start = before.indexOf(after[0]), length = before.length;
  return start >= 0 && length === after.length &&
    [1, -1].some(step => after.every((vertex, i) => vertex === before[(start + step*i + length) % length]));
}

function editMeshFromPieces(mesh, polygons, groups, seams, separateMode) {
  const result = mesh.copy();
  const keys = new Map([...mesh.verts].map(([id, p]) => [id, pointKey(exactPoint(p))]));
  const originals = new Map();
  for (const [id, key] of keys) if (!originals.has(key)) originals.set(key, id);
  const cycles = polygons.map(({ points }) => points.map(pointKey));
  const seamEdges = new Set(), seamKeys = new Set(), unselectedKeys = new Set();
  polygons.forEach(({ points, source }, face) => points.forEach((a, i) => {
    const b = points[(i + 1) % points.length], key = cycles[face][i], next = pointKey(b);
    if (separateMode === 'CUT' && groups.get(source) === 1) unselectedKeys.add(key);
    if (!seams.some(segment => onSegment(a, segment) && onSegment(b, segment))) return;
    seamEdges.add(edgeKey(key, next));
    seamKeys.add(key);
    seamKeys.add(next);
  }));
  const fanFor = separateMode === 'ALL' && seamKeys.size ? separateFans(cycles, seamEdges) : null;
  const inputs = polygons.map(({ source }) => new Map(mesh.faces.get(source).map(vertex => [keys.get(vertex), vertex])));
  // When CUT only splits existing topology, the surviving elements retain
  // their selection flags. The extra copies start deselected.
  const splitOnly = unselectedKeys.size > 0 && polygons.length === groups.size && polygons.every(({ source }, index) => {
    const before = mesh.faces.get(source);
    return before.every(id => originals.get(keys.get(id)) === id) &&
      sameCycle(before, cycles[index].map(key => inputs[index].get(key)));
  });
  const inserted = new Map(), claimed = new Set();
  const faceVertices = polygons.map(({ points, source }, index) => {
    return points.map((p, i) => {
      const key = cycles[index][i];
      const separateSide = groups.get(source) === 0 && unselectedKeys.has(key);
      const fan = fanFor && seamKeys.has(key) ? fanFor(key, index) : key;
      const vertexKey = separateSide ? `selected:${key}` : fan;
      if (inserted.has(vertexKey)) return inserted.get(vertexKey);
      const original = inputs[index].get(key) ?? originals.get(key);
      const vertex = !separateSide && original !== undefined && !claimed.has(original)
        ? original : result.addVert(cartesian(p).map(Math.fround));
      inserted.set(vertexKey, vertex);
      claimed.add(vertex);
      return vertex;
    });
  });
  const reused = new Set();
  const unchanged = faceVertices.map((cycle, index) => {
    const id = polygons[index].source;
    if (!sameCycle(mesh.faces.get(id), cycle)) return false;
    reused.add(id);
    return true;
  });
  if (reused.size === groups.size && unchanged.every(Boolean)) return result;
  for (const id of groups.keys()) if (!reused.has(id)) result.removeFace(id);
  faceVertices.forEach((cycle, index) => {
    if (unchanged[index]) return;
    const source = polygons[index].source;
    const id = result.addFace(cycle, mesh.materialIndices.get(source) ?? 0);
    if (mesh.smoothFaces.has(source)) result.smoothFaces.add(id);
    if (splitOnly && mesh.selection.faces.has(source)) result.selection.faces.add(id);
  });
  if (splitOnly) faceVertices.forEach((cycle, face) => cycle.forEach((a, i) => {
    const next = (i + 1) % cycle.length, input = inputs[face], path = cycles[face];
    const edge = mesh.edgeBetween(input.get(path[i]), input.get(path[next]));
    if (mesh.selection.edges.has(edge) && !result.edgeFaces.get(edge).size) {
      result.selection.edges.add(result.edgeBetween(a, cycle[next]));
    }
  }));
  for (const [id, adjacency] of mesh.edgeFaces) {
    if (adjacency.size && !result.edgeFaces.get(id).size) result.removeEdge(id);
  }
  for (const [id, adjacency] of mesh.vertexEdges) {
    if (adjacency.size && !result.vertexEdges.get(id).size) result.removeVert(id);
  }
  result.activeElement = null;
  if (splitOnly) return result;
  result.selection = { verts: new Set(), edges: new Set(), faces: new Set() };
  faceVertices.forEach((cycle, face) => cycle.forEach((a, i) => {
    const next = (i + 1) % cycle.length;
    if (!seamEdges.has(edgeKey(cycles[face][i], cycles[face][next]))) return;
    const b = cycle[next];
    result.selection.verts.add(a);
    result.selection.verts.add(b);
    result.selection.edges.add(result.edgeBetween(a, b));
  }));
  return result;
}

export function evaluateEditIntersection(mesh, { mode, separate_mode, operation, use_self, use_swap }) {
  const groups = new Map();
  for (const id of mesh.faces.keys()) {
    if (mesh.hidden.faces.has(id)) continue;
    const selected = mesh.selection.faces.has(id);
    if (selected || mode !== 'SELECT') groups.set(id, selected ? 0 : 1);
  }
  const operands = new Set(groups.values());
  if (!operands.has(0) || (!operation && mode !== 'SELECT' && !operands.has(1))) return mesh.copy();
  const faces = convexFaces(mesh).filter(f => groups.has(f.sourceFace));
  const { cuts, seams, polygons } = editFacePieces(mesh, faces, groups, { mode, operation, use_self, use_swap });
  const open = [...mesh.edgeFaces.values()].some(faces => faces.size === 1);
  const merged = mergedPieces(polygons, open, cuts);
  const separation = separate_mode === 'CUT' && mode === 'SELECT' ? 'ALL' : separate_mode;
  return editMeshFromPieces(mesh, merged, groups, seams, separation);
}

export function evaluateBoolean(mesh, { object, operation, solver, targets }) {
  if (object == null) return mesh;
  if (solver !== 'EXACT') throw new RangeError('Unsupported Boolean solver: ' + solver);
  const target = targets?.find(t => t.name === object)?.mesh;
  if (!target) throw new RangeError('Missing Boolean mesh for ' + object);
  const combine = operations[operation];
  if (!combine) throw new RangeError('Unsupported Boolean operation: ' + operation);
  const operand = mesh.transform || target.transform ? fromEdit(toEdit(target), mesh.transform) : target;
  const left = convexFaces(mesh, true), right = convexFaces(operand, true);
  const reflection = m => (m.transform?.scale ?? [1, 1, 1]).reduce((a, b) => a*b) < 0;
  if (reflection(mesh) !== reflection(target)) {
    for (const f of right) { f.points.reverse(); f.plane = f.plane.map(v => -v); }
  }
  const leftTree = faceTree(left), rightTree = faceTree(right);
  const polygons = [];
  const sourceSize = new Map();
  const closed = [...mesh.edgeFaces.values()].every(faces => faces.size === 2);
  for (const first of [true, false]) {
    if (!first && !closed && operation === 'DIFFERENCE') continue;
    const others = first ? right : left;
    const tree = first ? rightTree : leftTree;
    for (const f of first ? left : right) {
      const source = `${first ? 'left' : 'right'}:${f.sourceFace}`;
      const bounds = polygonBounds(f.points);
      sourceSize.set(source, Math.max(sourceSize.get(source) ?? 0,
        bounds[3] - bounds[0], bounds[4] - bounds[1], bounds[5] - bounds[2]));
      // A null merge plane groups all cells from this nearly planar source.
      const plane = f.rejoin ? null : f.plane.join();
      const reversePlane = f.rejoin ? null : f.plane.map(value => -value).join();
      for (const cell of pieces(f, facesInBox(tree, bounds))) {
        // Positive homogeneous weights place this sample strictly inside the convex cell.
        const sample = samplePoint(cell);
        const { minus, plus, shared } = occupancy(sample, f.plane, others, tree);
        if (shared && !first) continue;
        const back = first ? combine(true, minus) : combine(minus, true);
        const front = first ? combine(false, plus) : combine(plus, false);
        if (back !== front) polygons.push({
          points: back ? cell : cell.toReversed(),
          source, mergePlane: back ? plane : reversePlane,
        });
      }
    }
  }
  const result = meshFromPieces(polygons, !closed, sourceSize);
  result.transform = mesh.transform;
  return result;
}
