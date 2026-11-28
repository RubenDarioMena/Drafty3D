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
  return [...mesh.faces.values()].flatMap(loop => {
    const points = loop.map(id => vertices.get(id));
    const f = face(points);
    if (f.plane.every(v => !v)) return [];
    if (points.every(p => !side(f.plane, p) && f.boundaries.every(e => side(e, p) >= 0n))) return [f];
    const axis = [0, 1, 2].reduce((a, b) => abs(f.plane[a]) >= abs(f.plane[b]) ? a : b);
    const outline = loop.map(id => {
      const p = mesh.verts.get(id);
      return new Vector2(p[(axis + 1) % 3], p[(axis + 2) % 3]);
    });
    return ShapeUtils.triangulateShape(outline, []).map(indices => {
      if (f.plane[axis] < 0n) indices.reverse();
      return face(indices.map(i => points[i]));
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

function pieces(f, others) {
  let cells = [f.points];
  for (const other of others) {
    const distances = other.points.map(p => side(f.plane, p));
    if (distances.every(d => d > 0n) || distances.every(d => d < 0n)) continue;
    if (f.boundaries.some(e => other.points.every(p => side(e, p) < 0n)) ||
        other.boundaries.some(e => f.points.every(p => side(e, p) < 0n))) continue;
    // In a shared plane the overlap is bounded by the other polygon's edges.
    const cuts = distances.every(d => !d) ? other.boundaries : [other.plane];
    for (const cut of cuts) cells = cells.flatMap(cell => split(cell, cut));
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

function meshFromPieces(polygons) {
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
  return mesh;
}

export function evaluateBoolean(mesh, { object, operation, solver, targets }) {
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
  for (const first of [true, false]) {
    const others = first ? right : left;
    for (const f of first ? left : right) {
      for (const cell of pieces(f, others)) {
        // Positive homogeneous weights place this sample strictly inside the convex cell.
        const sample = cell.reduce((sum, p) => sum.map((v, i) => v + p[i]), [0n, 0n, 0n, 0n]);
        const { minus, plus, shared } = occupancy(sample, f.plane, others);
        if (shared && !first) continue;
        const back = first ? combine(true, minus) : combine(minus, true);
        const front = first ? combine(false, plus) : combine(plus, false);
        if (back !== front) polygons.push(back ? cell : cell.toReversed());
      }
    }
  }
  const result = meshFromPieces(polygons);
  result.transform = mesh.transform;
  return result;
}
