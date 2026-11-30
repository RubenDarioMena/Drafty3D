// Exact predicates on the binary input coordinates. A point (x,y,z,w) has
// Cartesian coordinates (x/w,y/w,z/w), with positive w. Splitting an edge
// therefore never rounds a point onto the wrong side of a subsequent plane.
import { ShapeUtils, Vector2 } from 'three';
import { Mesh, fromEdit, toEdit } from '../mesh.js';

export const booleanDefaults = { object: null, operation: 'DIFFERENCE', solver: 'EXACT' };

const abs = n => n < 0n ? -n : n;
const dot = (a, b) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2];
const cross = (a, b) => [a[1]*b[2] - a[2]*b[1], a[2]*b[0] - a[0]*b[2], a[0]*b[1] - a[1]*b[0]];
const delta = (a, b) => [0, 1, 2].map(i => b[i]*a[3] - a[i]*b[3]);
const side = (plane, p) => dot(plane, p) + plane[3]*p[3];

function reduced(values) {
  let gcd = 0n;
  for (const value of values) {
    let b = abs(value);
    while (b) [gcd, b] = [b, gcd % b];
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
function cartesian(p) {
  return p.slice(0, 3).map(n => {
    const shift = v => BigInt(Math.max(0, abs(v).toString(2).length - 54));
    const a = shift(n), b = shift(p[3]);
    const mantissa = Number(abs(n) >> a) / Number(p[3] >> b);
    return (n < 0n ? -mantissa : mantissa) * 2 ** Number(a - b);
  });
}

const through = (normal, p) => reduced([...normal.map(v => v*p[3]), -dot(normal, p)]);

function face(points) {
  const edges = points.map((a, i) => delta(a, points[(i + 1) % points.length]));
  // Dominant projection and winding for a possibly concave loop.
  let area = [0n, 0n, 0n, 1n];
  for (let i = 1; i + 1 < points.length; i++) {
    const n = cross(delta(points[0], points[i]), delta(points[0], points[i + 1]));
    const w = points[0][3] ** 2n * points[i][3] * points[i + 1][3];
    area = reduced([...n.map((v, j) => v*area[3] + area[j]*w), w*area[3]]);
  }
  const normal = area.slice(0, 3);
  const plane = through(normal, points[0]);
  const boundaries = edges.map((e, i) => through(cross(normal, e), points[i]));
  return { points, plane, boundaries };
}

function convexFaces(mesh) {
  const vertices = new Map([...mesh.verts].map(([id, p]) => [id, exactPoint(p)]));
  return [...mesh.faces.values()].flatMap((loop, sourceFace) => {
    const points = loop.map(id => vertices.get(id));
    const f = face(points);
    if (f.plane.every(v => !v)) return [];
    if (points.every(p => !side(f.plane, p) && f.boundaries.every(e => side(e, p) >= 0n))) {
      return [{ ...f, sourceFace }];
    }
    const axis = [0, 1, 2].reduce((a, b) => abs(f.plane[a]) >= abs(f.plane[b]) ? a : b);
    const outline = loop.map(id => {
      const p = mesh.verts.get(id);
      return new Vector2(p[(axis + 1) % 3], p[(axis + 2) % 3]);
    });
    return ShapeUtils.triangulateShape(outline, []).map(indices => {
      if (f.plane[axis] < 0n) indices.reverse();
      return { ...face(indices.map(i => points[i])), sourceFace };
    });
  });
}

function split(points, plane) {
  const distances = points.map(p => side(plane, p));
  if (!distances.some(d => d < 0n) || !distances.some(d => d > 0n)) return [points];
  const front = [], back = [];
  points.forEach((p, i) => {
    const j = (i + 1) % points.length;
    const a = distances[i], b = distances[j];
    if (a >= 0n) front.push(p);
    if (a <= 0n) back.push(p);
    if (a*b < 0n) {
      const intersection = point(p.map((v, k) => b*v - a*points[j][k]));
      front.push(intersection);
      back.push(intersection);
    }
  });
  return [front, back];
}

function separatedBounds(a, b) {
  for (let axis = 0; axis < 3; axis++) {
    const amin = a.reduce((best, p) => p[axis]*best[3] < best[axis]*p[3] ? p : best);
    const amax = a.reduce((best, p) => p[axis]*best[3] > best[axis]*p[3] ? p : best);
    const bmin = b.reduce((best, p) => p[axis]*best[3] < best[axis]*p[3] ? p : best);
    const bmax = b.reduce((best, p) => p[axis]*best[3] > best[axis]*p[3] ? p : best);
    if (amax[axis]*bmin[3] < bmin[axis]*amax[3] || bmax[axis]*amin[3] < amin[axis]*bmax[3]) return true;
  }
  return false;
}

function section(points, plane) {
  const distances = points.map(p => side(plane, p)), intersections = [];
  points.forEach((p, index) => {
    const next = points[(index + 1) % points.length];
    const a = distances[index], b = distances[(index + 1) % points.length];
    if (!a) intersections.push(p);
    if (a*b < 0n) intersections.push(point(p.map((value, axis) => b*value - a*next[axis])));
  });
  return [...new Map(intersections.map(p => [p.join(), p])).values()];
}

function intersectsAlongPlaneLine(a, b, planeA, planeB) {
  const direction = cross(planeA.slice(0, 3), planeB.slice(0, 3));
  const axis = direction.findIndex(value => value !== 0n);
  if (axis < 0) return false;
  const interval = points => {
    if (points.length < 2) return null;
    const ordered = points.toSorted((p, q) => {
      const difference = p[axis]*q[3] - q[axis]*p[3];
      return difference < 0n ? -1 : difference > 0n ? 1 : 0;
    });
    return [ordered[0], ordered.at(-1)];
  };
  const left = interval(section(a, planeB)), right = interval(section(b, planeA));
  if (!left || !right) return false;
  const start = (left[0][axis]*right[0][3] >= right[0][axis]*left[0][3]) ? left[0] : right[0];
  const end = (left[1][axis]*right[1][3] <= right[1][axis]*left[1][3]) ? left[1] : right[1];
  return start[axis]*end[3] < end[axis]*start[3];
}

function pieces(f, others) {
  let cells = [f.points];
  for (const other of others) {
    if (separatedBounds(f.points, other.points)) continue;
    const distances = other.points.map(p => side(f.plane, p));
    if (distances.every(d => d > 0n) || distances.every(d => d < 0n)) continue;
    if (f.boundaries.some(e => other.points.every(p => side(e, p) < 0n)) ||
        other.boundaries.some(e => f.points.every(p => side(e, p) < 0n))) continue;
    // In a shared plane the overlap is bounded by the other polygon's edges.
    const cuts = distances.every(d => !d) ? other.boundaries : [other.plane];
    for (const cut of cuts) cells = cells.flatMap(cell => {
      if (!distances.every(d => !d) && !intersectsAlongPlaneLine(cell, other.points, f.plane, other.plane)) return [cell];
      return split(cell, cut);
    });
  }
  return cells;
}

// Ray parity, retrying an exact edge or vertex hit with a new direction.
// (1,k,k²) lies in any given plane for at most two values of k.
function occupancy(p, normal, others) {
  for (let k = 1n; ; k++) {
    const ray = [1n, k, k*k];
    let inside = false, ambiguous = false;
    for (const f of others) {
      const distance = side(f.plane, p);
      const rate = dot(f.plane, ray);
      if (distance*rate > 0n || (!rate && distance)) continue;
      const hit = distance ? point(p.map((v, i) => v*rate - distance*(ray[i] ?? 0n))) : p;
      const edges = f.boundaries.map(e => side(e, hit));
      if (edges.every(d => d >= 0n)) {
        if (!distance) {
          const aligned = dot(normal, f.plane) > 0n;
          return { minus: aligned, plus: !aligned, shared: true };
        }
        if (edges.some(d => !d)) { ambiguous = true; break; }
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
      if (protectedPoints.has(current.join())) continue;
      if (cross(delta(previous, current), delta(current, next)).every(value => !value)) {
        cycle.splice(index, 1);
        changed = true;
        break;
      }
    }
  }
  return cycle;
}

// The exact solver builds cells while it classifies both input surfaces. Merge
// cells only within one original face; separate coplanar source faces retain
// their identity and their shared boundary vertices.
function mergeCoplanarPolygons(polygons, protectedPoints, openSource) {
  const edgeKeyFor = (a, b) => a.join() < b.join() ? `${a.join()}|${b.join()}` : `${b.join()}|${a.join()}`;
  const infos = polygons.map(({ points, source }, index) => ({ index, points, source, plane: face(points).plane.join() }));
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
      if (uses[a].info.source !== uses[b].info.source || uses[a].info.plane !== uses[b].info.plane) continue;
      neighbors[uses[a].info.index].add(uses[b].info.index);
      neighbors[uses[b].info.index].add(uses[a].info.index);
    }
  }
  const loopsFor = members => {
    const set = new Set(members), boundary = [];
    for (const index of members) infos[index].points.forEach((from, corner) => {
      const to = infos[index].points[(corner + 1) % infos[index].points.length];
      const key = edgeKeyFor(from, to);
      if (byEdge.get(key).filter(use => set.has(use.info.index)).length === 1) boundary.push({ from, to });
    });
    const outgoing = new Map();
    for (const edge of boundary) {
      const list = outgoing.get(edge.from.join()) ?? [];
      list.push(edge);
      outgoing.set(edge.from.join(), list);
    }
    const remaining = new Set(boundary), loops = [];
    while (remaining.size) {
      const start = [...remaining].sort((a, b) => a.from.join().localeCompare(b.from.join()))[0];
      const cycle = [start.from];
      let edge = start, guard = boundary.length + 1;
      while (edge && remaining.delete(edge) && guard-- > 0) {
        cycle.push(edge.to);
        if (edge.to.join() === cycle[0].join()) break;
        edge = (outgoing.get(edge.to.join()) ?? []).find(candidate => remaining.has(candidate));
      }
      if (cycle.length > 3 && cycle.at(-1).join() === cycle[0].join()) {
        cycle.pop();
        loops.push(simplifyBoundary(cycle, protectedPoints));
      }
    }
    return loops;
  };
  const signedArea = points => {
    const f = face(points), axis = [0, 1, 2].reduce((a, b) => abs(f.plane[a]) >= abs(f.plane[b]) ? a : b);
    let area = 0;
    for (let i = 0; i < points.length; i++) {
      const a = cartesian(points[i]), b = cartesian(points[(i + 1) % points.length]);
      area += a[(axis + 1) % 3] * b[(axis + 2) % 3] - b[(axis + 1) % 3] * a[(axis + 2) % 3];
    }
    return area / 2;
  };
  const distance = (a, b) => Math.hypot(...cartesian(a).map((value, axis) => value - cartesian(b)[axis]));
  const bridgeHole = (outer, hole) => {
    const axis = [0, 1, 2].reduce((a, b) => abs(face(outer).plane[a]) >= abs(face(outer).plane[b]) ? a : b);
    const path = (loop, start, end) => {
      const points = [loop[start]];
      for (let index = start, guard = loop.length + 1; guard-- > 0;) {
        index = (index + 1) % loop.length;
        points.push(loop[index]);
        if (index === end) break;
      }
      return points;
    };
    const simple = points => {
      for (let i = 0; i < points.length; i++) for (let j = i + 1; j < points.length; j++) {
        if (j === i || j === i + 1 || (i === 0 && j === points.length - 1)) continue;
        const a = points[i], b = points[(i + 1) % points.length];
        const c = points[j], d = points[(j + 1) % points.length];
        const orient = (p, q, r) => cross(delta(p, q), delta(p, r))[axis];
        const abC = orient(a, b, c), abD = orient(a, b, d);
        const cdA = orient(c, d, a), cdB = orient(c, d, b);
        if (abC*abD < 0n && cdA*cdB < 0n) return false;
      }
      return true;
    };
    const options = [];
    for (let oi = 0; oi < outer.length; oi++) for (let hi = 0; hi < hole.length; hi++) {
      for (let oj = 0; oj < outer.length; oj++) for (let hj = 0; hj < hole.length; hj++) {
        if (oi === oj || hi === hj) continue;
        const outerA = path(outer, oi, oj), outerB = path(outer, oj, oi);
        const holeA = path(hole, hj, hi), holeB = path(hole, hi, hj);
        const first = [...outerA, ...holeA];
        const second = [...outerB, ...holeB];
        if (new Set(first.map(p => p.join())).size !== first.length ||
            new Set(second.map(p => p.join())).size !== second.length || !simple(first) || !simple(second)) continue;
        const areaA = Math.abs(signedArea(first)), areaB = Math.abs(signedArea(second));
        if (!areaA || !areaB) continue;
        options.push({ first, second, cost: distance(outer[oi], hole[hi]) + distance(outer[oj], hole[hj]),
          balance: Math.min(areaA, areaB), indices: [oi, hi, oj, hj] });
      }
    }
    // On open surfaces, Blender's Exact solver splits the centered grid
    // face-hole fixture into equal-area hexagons among equal-length bridges.
    options.sort((a, b) => a.cost - b.cost || (openSource ? b.balance - a.balance : 0) ||
      a.indices.join(',').localeCompare(b.indices.join(',')));
    if (!options.length) return [outer];
    const { first, second } = options[0];
    return [simplifyBoundary(first, protectedPoints), simplifyBoundary(second, protectedPoints)];
  };

  const unseen = new Set(infos.map(info => info.index)), merged = [];
  while (unseen.size) {
    const first = unseen.values().next().value, queue = [first], component = [];
    unseen.delete(first);
    while (queue.length) {
      const current = queue.pop();
      component.push(current);
      for (const neighbor of neighbors[current]) if (unseen.delete(neighbor)) queue.push(neighbor);
    }
    const loops = loopsFor(component);
    if (loops.length <= 1) {
      if (loops.length) merged.push(loops[0]);
      continue;
    }
    loops.sort((a, b) => Math.abs(signedArea(b)) - Math.abs(signedArea(a)));
    let outer = loops.shift();
    for (const hole of loops) merged.push(...bridgeHole(outer, hole));
  }
  return merged;
}

function meshFromPiecesRaw(polygons) {
  const mesh = new Mesh(), vertices = new Map(), points = [];
  const loops = polygons.map(poly => poly.map(p => {
    const key = p.join();
    if (!vertices.has(key)) {
      vertices.set(key, mesh.addVert(cartesian(p)));
      points.push(p);
    }
    return vertices.get(key);
  }));
  // Plane cuts on adjacent faces can end at different places on their shared
  // edge. Insert all intermediate corners so subsequent modifiers see twins.
  const lines = new Map();
  const edgeLines = loops.map(loop => loop.map((id, i) => {
    const next = loop[(i + 1) % loop.length];
    const a = points[id], b = points[next];
    const direction = delta(a, b);
    const axis = direction.findIndex(v => v !== 0n);
    // Direction plus moment uniquely identify an unoriented projective line.
    const line = reduced([...direction, ...cross(a, b)]);
    const key = (line[axis] < 0n ? line.map(v => -v) : line).join();
    if (!lines.has(key)) lines.set(key, { axis, ids: new Set() });
    const entry = lines.get(key);
    entry.ids.add(id);
    entry.ids.add(next);
    return entry;
  }));
  for (const line of lines.values()) {
    line.ordered = [...line.ids].sort((a, b) => {
      const d = points[a][line.axis]*points[b][3] - points[b][line.axis]*points[a][3];
      return d < 0n ? -1 : 1;
    });
  }
  loops.forEach((loop, k) => {
    const cycle = [];
    loop.forEach((id, i) => {
      const ordered = edgeLines[k][i].ordered;
      const start = ordered.indexOf(id), end = ordered.indexOf(loop[(i + 1) % loop.length]);
      const step = start < end ? 1 : -1;
      for (let j = start; j !== end; j += step) cycle.push(ordered[j]);
    });
    mesh.addFace(cycle);
  });
  return { mesh, points };
}

function meshFromPieces(polygons, openSource) {
  const owners = new Map();
  for (const { points, source } of polygons) for (const p of points) {
    const key = p.join(), sources = owners.get(key) ?? new Set();
    sources.add(source);
    owners.set(key, sources);
  }
  const protectedPoints = new Set([...owners].filter(([, sources]) => sources.size > 1).map(([key]) => key));
  const { mesh, points } = meshFromPiecesRaw(polygons.map(({ points }) => points));
  const aligned = [...mesh.faces.values()].map((cycle, index) => ({
    points: cycle.map(id => points[id]), source: polygons[index].source,
  }));
  return meshFromPiecesRaw(mergeCoplanarPolygons(aligned, protectedPoints, openSource)).mesh;
}

// Split both input surfaces at their pairwise intersections without classifying
// either side. This is the surface-partition stage used by BMesh Intersect CUT.
export function evaluateIntersect(mesh, { target }) {
  if (!target) return mesh;
  const operand = mesh.transform || target.transform ? fromEdit(toEdit(target), mesh.transform) : target;
  const left = convexFaces(mesh), right = convexFaces(operand), polygons = [];
  for (const [source, faces, others] of [['left', left, right], ['right', right, left]]) {
    for (const f of faces) for (const cell of pieces(f, others)) {
      polygons.push({ points: cell, source: `${source}:${f.sourceFace}` });
    }
  }
  const closed = [...mesh.edgeFaces.values()].every(faces => faces.size === 2) &&
    [...operand.edgeFaces.values()].every(faces => faces.size === 2);
  const result = meshFromPieces(polygons, !closed);
  result.transform = mesh.transform;
  return result;
}

export function evaluateBoolean(mesh, { object, operation, solver, targets, invertDifferenceCutter = false }) {
  if (object == null) return mesh;
  if (solver !== 'EXACT') throw new RangeError('Unsupported Boolean solver: ' + solver);
  const target = targets?.find(t => t.name === object)?.mesh;
  if (!target) throw new RangeError('Missing Boolean mesh for ' + object);
  const combine = {
    DIFFERENCE: (a, b) => a && !b,
    UNION: (a, b) => a || b,
    INTERSECT: (a, b) => a && b,
  }[operation];
  if (!combine) throw new RangeError('Unsupported Boolean operation: ' + operation);
  const operand = mesh.transform || target.transform ? fromEdit(toEdit(target), mesh.transform) : target;
  const left = convexFaces(mesh), right = convexFaces(operand);
  const reflection = m => (m.transform?.scale ?? [1, 1, 1]).reduce((a, b) => a*b) < 0;
  if (reflection(mesh) !== reflection(target)) {
    for (const f of right) { f.points.reverse(); f.plane = f.plane.map(v => -v); }
  }
  const polygons = [];
  const closed = [...mesh.edgeFaces.values()].every(faces => faces.size === 2);
  for (const first of [true, false]) {
    if (!first && !closed && operation === 'DIFFERENCE') continue;
    const others = first ? right : left;
    for (const f of first ? left : right) {
      for (const cell of pieces(f, others)) {
        // Positive homogeneous weights place this sample strictly inside the convex cell.
        const sample = cell.reduce((sum, p) => sum.map((v, i) => v + p[i]), [0n, 0n, 0n, 0n]);
        const { minus, plus, shared } = occupancy(sample, f.plane, others);
        if (shared && !first) continue;
        const back = first ? combine(true, minus) : combine(minus, true);
        const front = first ? combine(false, plus) : combine(plus, false);
        if (back !== front) polygons.push({
          points: !back !== (invertDifferenceCutter && !first && operation === 'DIFFERENCE') ? cell.toReversed() : cell,
          source: `${first ? 'left' : 'right'}:${f.sourceFace}`,
        });
      }
    }
  }
  const result = meshFromPieces(polygons, !closed);
  result.transform = mesh.transform;
  return result;
}
