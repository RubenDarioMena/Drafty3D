/*
 * JavaScript port of btConvexHullComputer from the Bullet Physics Library,
 * altered from the original C++ (this is not the original software).
 *
 * Copyright (c) 2011 Ole Kniemeyer, MAXON, www.maxon.net
 *
 * This software is provided 'as-is', without any express or implied warranty.
 * In no event will the authors be held liable for any damages arising from the use of this software.
 * Permission is granted to anyone to use this software for any purpose,
 * including commercial applications, and to alter it and redistribute it freely,
 * subject to the following restrictions:
 *
 * 1. The origin of this software must not be misrepresented; you must not claim that you wrote the original software. If you use this software in a product, an acknowledgment in the product documentation would be appreciated but is not required.
 * 2. Altered source versions must be plainly marked as such, and must not be misrepresented as being the original software.
 * 3. This notice may not be removed or altered from any source distribution.
 */
import { Mesh } from '../mesh.js';

const clone = mesh => Object.assign(new Mesh(), structuredClone(mesh));
const edgeKey = (a, b) => a < b ? `${a},${b}` : `${b},${a}`;

function selectedVertices(mesh) {
  const vertices = new Set(mesh.selection.verts);
  for (const edge of mesh.selection.edges) for (const vertex of mesh.edges.get(edge) ?? []) vertices.add(vertex);
  for (const face of mesh.selection.faces) for (const vertex of mesh.faces.get(face) ?? []) vertices.add(vertex);
  return vertices;
}

function faceNormal(mesh, face) {
  const cycle = mesh.faces.get(face), normal = [0, 0, 0];
  for (let i = 0; i < cycle.length; i++) {
    const a = mesh.verts.get(cycle[i]), b = mesh.verts.get(cycle[(i + 1) % cycle.length]);
    normal[0] += (a[1] - b[1]) * (a[2] + b[2]);
    normal[1] += (a[2] - b[2]) * (a[0] + b[0]);
    normal[2] += (a[0] - b[0]) * (a[1] + b[1]);
  }
  const length = Math.hypot(...normal);
  return length ? normal.map(value => value / length) : normal;
}

const f32 = Math.fround;
const f32Add = (a, b) => f32(f32(a) + f32(b));
const f32Sub = (a, b) => f32(f32(a) - f32(b));
const f32Mul = (a, b) => f32(f32(a) * f32(b));
const f32Div = (a, b) => f32(f32(a) / f32(b));

function triangleNormal(a, b, c) {
  // Match Blender's normal_tri_v3 operation order: (a - b) x (b - c).
  // The equivalent (b - a) x (c - a) changes low float bits and heap order.
  const ab = a.map((value, axis) => f32Sub(value, b[axis]));
  const bc = b.map((value, axis) => f32Sub(value, c[axis]));
  const normal = [
    f32Sub(f32Mul(ab[1], bc[2]), f32Mul(bc[1], ab[2])),
    f32Sub(f32Mul(ab[2], bc[0]), f32Mul(ab[0], bc[2])),
    f32Sub(f32Mul(ab[0], bc[1]), f32Mul(bc[0], ab[1])),
  ];
  const lengthSquared = f32Add(f32Add(f32Mul(normal[0], normal[0]), f32Mul(normal[1], normal[1])),
    f32Mul(normal[2], normal[2]));
  if (!(lengthSquared > f32(1e-13))) return [0, 0, 0];
  const inverseLength = f32Div(1, f32(Math.sqrt(lengthSquared)));
  return normal.map(value => f32Mul(value, inverseLength));
}

function angleNormalized(a, b) {
  const dot = f32Add(f32Add(f32Mul(a[0], b[0]), f32Mul(a[1], b[1])), f32Mul(a[2], b[2]));
  const vector = dot >= 0 ? a.map((value, axis) => f32Sub(value, b[axis]))
    : a.map((value, axis) => f32Add(value, b[axis]));
  const lengthSquared = f32Add(f32Add(f32Mul(vector[0], vector[0]), f32Mul(vector[1], vector[1])),
    f32Mul(vector[2], vector[2]));
  const halfLength = f32Mul(f32(Math.sqrt(lengthSquared)), 0.5);
  const clamped = Math.max(-1, Math.min(1, halfLength));
  const halfAngle = f32(Math.asin(clamped));
  return dot >= 0 ? f32Mul(halfAngle, 2) : f32Sub(f32(3.1415927410125732), f32Mul(halfAngle, 2));
}

function quadCalcError(mesh, cycle) {
  const points = cycle.map(vertex => mesh.verts.get(vertex));
  const [a, b, c, d] = points;
  const normalError = f32Add(
    angleNormalized(triangleNormal(a, b, c), triangleNormal(a, c, d)),
    angleNormalized(triangleNormal(b, c, d), triangleNormal(d, a, b)));
  const normalize = vector => {
    const lengthSquared = f32Add(f32Add(f32Mul(vector[0], vector[0]), f32Mul(vector[1], vector[1])),
      f32Mul(vector[2], vector[2]));
    if (!(lengthSquared > f32(1e-13))) return [0, 0, 0];
    const inverseLength = f32Div(1, f32(Math.sqrt(lengthSquared)));
    return vector.map(value => f32Mul(value, inverseLength));
  };
  // Blender measures consecutive directed edges. Their supplementary angles
  // have the same ideal deviation from a right angle but different float bits.
  const directions = points.map((value, index) => normalize(value.map((coord, axis) =>
    f32Sub(coord, points[(index + 1) % 4][axis]))));
  const cornerError = directions.reduce((sum, direction, index) => {
    const angle = angleNormalized(direction, directions[(index + 1) % 4]);
    return f32Add(sum, Math.abs(f32Add(angle, f32(-1.5707963705062866))));
  }, 0);
  const area = (p, q, r) => {
    // Match area_tri_v3's (p - q) x (q - r) arithmetic and reduction order.
    const u = p.map((value, axis) => f32Sub(value, q[axis]));
    const v = q.map((value, axis) => f32Sub(value, r[axis]));
    const n = [
      f32Sub(f32Mul(u[1], v[2]), f32Mul(v[1], u[2])),
      f32Sub(f32Mul(u[2], v[0]), f32Mul(u[0], v[2])),
      f32Sub(f32Mul(u[0], v[1]), f32Mul(v[0], u[1])),
    ];
    const lengthSquared = f32Add(f32Mul(n[0], n[0]),
      f32Add(f32Mul(n[1], n[1]), f32Mul(n[2], n[2])));
    const length = f32(Math.sqrt(lengthSquared));
    return f32Mul(length, 0.5);
  };
  const diagonalA = f32Add(area(a, b, c), area(a, c, d));
  const diagonalB = f32Add(area(b, c, d), area(d, a, b));
  const areaError = Math.max(diagonalA, diagonalB)
    ? f32Sub(1, f32Div(Math.min(diagonalA, diagonalB), Math.max(diagonalA, diagonalB))) : 1;
  const tau = f32(2 * Math.PI);
  let error = f32Add(f32Div(normalError, tau), 0);
  error = f32Add(error, f32Div(cornerError, tau));
  return f32Add(areaError, error);
}

function heapPush(heap, value) {
  let index = heap.length;
  heap.push(value);
  while (index > 0) {
    const parent = (index - 1) >> 1;
    // BLI_heap_insert stops only when the parent is strictly smaller; an
    // equal error bubbles toward the root and changes the join/free order.
    if (value.error > heap[parent].error) break;
    heap[index] = heap[parent]; index = parent;
  }
  heap[index] = value;
}

function heapPop(heap) {
  const root = heap[0], last = heap.pop();
  if (heap.length) {
    let index = 0;
    while (true) {
      const left = index * 2 + 1;
      if (left >= heap.length) break;
      const right = left + 1;
      const child = right < heap.length && heap[right].error < heap[left].error ? right : left;
      if (!(heap[child].error < last.error)) break;
      heap[index] = heap[child]; index = child;
    }
    heap[index] = last;
  }
  return root;
}

// Hull predicates use Bullet's fixed point coordinates. BigInt keeps every
// cross product and rational cross multiplication exact (including products
// that exceed signed 64-bit range).
const point = (x, y, z, index = -1) => ({ x: BigInt(x), y: BigInt(y), z: BigInt(z), index });
const sub = (a, b) => point(a.x - b.x, a.y - b.y, a.z - b.z);
const equal = (a, b) => a.x === b.x && a.y === b.y && a.z === b.z;
const equalXY = (a, b) => a.x === b.x && a.y === b.y;
const cross32 = (a, b) => point(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;

class Int128 {
  constructor(value) { this.value = BigInt(value); }
  static multiply64(a, b) { return new Int128(BigInt(a) * BigInt(b)); }
  compare(other) { return this.value > other.value ? 1 : this.value < other.value ? -1 : 0; }
}

class Rational64 {
  constructor(numerator, denominator) {
    this.sign = numerator > 0n ? 1 : numerator < 0n ? -1 : 0;
    this.numerator = numerator < 0n ? -numerator : numerator;
    if (denominator < 0n) { this.sign = -this.sign; denominator = -denominator; }
    this.denominator = denominator;
  }
  isNaN() { return this.sign === 0 && this.denominator === 0n; }
  isNegativeInfinity() { return this.sign < 0 && this.denominator === 0n; }
  compare(other) {
    if (this.sign !== other.sign) return this.sign - other.sign;
    if (this.sign === 0) return 0;
    const left = Int128.multiply64(this.numerator, other.denominator);
    const right = Int128.multiply64(other.numerator, this.denominator);
    return this.sign * left.compare(right);
  }
}

class HullVertex {
  constructor(position) {
    this.point = position;
    this.next = this;
    this.prev = this;
    this.edges = null;
    this.copy = -1;
  }
}

class HullEdge {
  constructor() {
    this.next = this;
    this.prev = this;
    this.reverse = null;
    this.target = null;
    this.face = null;
    this.copy = -1;
  }
  link(next) {
    this.next = next;
    next.prev = this;
  }
}

class IntermediateHull {
  constructor() {
    this.minXy = null;
    this.maxXy = null;
    this.minYx = null;
    this.maxYx = null;
  }
}

const ORIENT_NONE = 0;
const ORIENT_CW = 1;
const ORIENT_CCW = 2;

class BulletHull {
  constructor(points) {
    this.mergeStamp = -3;
    this.originalVertices = points.map(p => new HullVertex(p));
  }

  edgePair(from, to) {
    const edge = new HullEdge(), reverse = new HullEdge();
    edge.reverse = reverse; reverse.reverse = edge;
    edge.target = to; reverse.target = from;
    edge.copy = this.mergeStamp; reverse.copy = this.mergeStamp;
    return edge;
  }

  removeEdgePair(edge) {
    const next = edge.next, reverse = edge.reverse;
    const source = reverse.target, target = edge.target;
    if (next !== edge) {
      next.prev = edge.prev; edge.prev.next = next; source.edges = next;
    } else source.edges = null;
    const reverseNext = reverse.next;
    if (reverseNext !== reverse) {
      reverseNext.prev = reverse.prev; reverse.prev.next = reverseNext; target.edges = reverseNext;
    } else target.edges = null;
  }

  orientation(prev, next, s, t) {
    if (prev.next === next) {
      if (prev.prev === next) {
        const n = cross32(t, s);
        const m = cross32(sub(prev.target.point, next.reverse.target.point),
          sub(next.target.point, next.reverse.target.point));
        return dot(n, m) > 0n ? ORIENT_CCW : ORIENT_CW;
      }
      return ORIENT_CCW;
    }
    return prev.prev === next ? ORIENT_CW : ORIENT_NONE;
  }

  findMaxAngle(ccw, start, s, rxs, sxrxs, currentCot) {
    let minEdge = null, minCot = currentCot;
    if (!start.edges) return { edge: minEdge, cot: minCot };
    let edge = start.edges;
    do {
      if (edge.copy > this.mergeStamp) {
        const direction = sub(edge.target.point, start.point);
        const cot = new Rational64(dot(direction, sxrxs), dot(direction, rxs));
        if (!cot.isNaN()) {
          if (!minEdge || cot.compare(minCot) < 0 ||
              (cot.compare(minCot) === 0 && (ccw === (this.orientation(minEdge, edge, s, direction) === ORIENT_CCW)))) {
            minCot = cot;
            minEdge = edge;
          }
        }
      }
      edge = edge.next;
    } while (edge !== start.edges);
    return { edge: minEdge, cot: minCot };
  }

  mergeProjection(h0, h1) {
    let v0 = h0.maxYx, v1 = h1.minYx;
    if (equalXY(v0.point, v1.point)) {
      let v1p = v1.prev;
      if (v1p === v1) {
        const c0 = v0;
        if (v1.edges) v1 = v1.edges.target;
        return { merged: false, c0, c1: v1 };
      }
      const v1n = v1.next;
      v1p.next = v1n; v1n.prev = v1p;
      if (v1 === h1.minXy) h1.minXy = (v1n.point.x < v1p.point.x ||
        (v1n.point.x === v1p.point.x && v1n.point.y < v1p.point.y)) ? v1n : v1p;
      if (v1 === h1.maxXy) h1.maxXy = (v1n.point.x > v1p.point.x ||
        (v1n.point.x === v1p.point.x && v1n.point.y > v1p.point.y)) ? v1n : v1p;
    }

    v0 = h0.maxXy; v1 = h1.maxXy;
    let v00 = null, v10 = null;
    let sign = 1n;
    for (let side = 0; side <= 1; side++) {
      let dx = (v1.point.x - v0.point.x) * sign;
      if (dx > 0n) {
        while (true) {
          const dy = v1.point.y - v0.point.y;
          const w0 = side ? v0.next : v0.prev;
          if (w0 !== v0) {
            const dx0 = (w0.point.x - v0.point.x) * sign;
            const dy0 = w0.point.y - v0.point.y;
            if (dy0 <= 0n && (dx0 === 0n || (dx0 < 0n && dy0 * dx <= dy * dx0))) {
              v0 = w0; dx = (v1.point.x - v0.point.x) * sign; continue;
            }
          }
          const w1 = side ? v1.next : v1.prev;
          if (w1 !== v1) {
            const dx1 = (w1.point.x - v1.point.x) * sign;
            const dy1 = w1.point.y - v1.point.y;
            const dxn = (w1.point.x - v0.point.x) * sign;
            if (dxn > 0n && dy1 < 0n && (dx1 === 0n || (dx1 < 0n && dy1 * dx <= dy * dx1))) {
              v1 = w1; dx = dxn; continue;
            }
          }
          break;
        }
      } else if (dx < 0n) {
        while (true) {
          const dy = v1.point.y - v0.point.y;
          const w1 = side ? v1.prev : v1.next;
          if (w1 !== v1) {
            const dx1 = (w1.point.x - v1.point.x) * sign;
            const dy1 = w1.point.y - v1.point.y;
            if (dy1 >= 0n && (dx1 === 0n || (dx1 < 0n && dy1 * dx <= dy * dx1))) {
              v1 = w1; dx = (v1.point.x - v0.point.x) * sign; continue;
            }
          }
          const w0 = side ? v0.prev : v0.next;
          if (w0 !== v0) {
            const dx0 = (w0.point.x - v0.point.x) * sign;
            const dy0 = w0.point.y - v0.point.y;
            const dxn = (v1.point.x - w0.point.x) * sign;
            if (dxn < 0n && dy0 > 0n && (dx0 === 0n || (dx0 < 0n && dy0 * dx <= dy * dx0))) {
              v0 = w0; dx = dxn; continue;
            }
          }
          break;
        }
      } else {
        const x = v0.point.x;
        let y0 = v0.point.y, w0 = v0, t;
        while ((t = side ? w0.next : w0.prev) !== v0 && t.point.x === x && t.point.y <= y0) {
          w0 = t; y0 = t.point.y;
        }
        v0 = w0;
        let y1 = v1.point.y, w1 = v1;
        while ((t = side ? w1.prev : w1.next) !== v1 && t.point.x === x && t.point.y >= y1) {
          w1 = t; y1 = t.point.y;
        }
        v1 = w1;
      }
      if (side === 0) {
        v00 = v0; v10 = v1;
        v0 = h0.minXy; v1 = h1.minXy; sign = -1n;
      }
    }
    v0.prev = v1; v1.next = v0;
    v00.next = v10; v10.prev = v00;
    if (h1.minXy.point.x < h0.minXy.point.x) h0.minXy = h1.minXy;
    if (h1.maxXy.point.x >= h0.maxXy.point.x) h0.maxXy = h1.maxXy;
    h0.maxYx = h1.maxYx;
    return { merged: true, c0: v00, c1: v10 };
  }

  findEdgeForCoplanarFaces(c0, c1, e0, e1, stop0 = null, stop1 = null) {
    const start0 = e0, start1 = e1;
    let et0 = start0 ? start0.target.point : c0.point;
    let et1 = start1 ? start1.target.point : c1.point;
    const s = sub(c1.point, c0.point);
    const normal = cross32(start0 ? sub(start0.target.point, c0.point) : sub(start1.target.point, c0.point), s);
    const dist = dot(c0.point, normal);
    const perp = cross32(s, normal);
    let maxDot0 = dot(et0, perp);
    if (e0) {
      while (e0.target !== stop0) {
        const edge = e0.reverse.prev;
        const plane = dot(edge.target.point, normal);
        if (plane < dist) break;
        if (edge.copy === this.mergeStamp) break;
        const value = dot(edge.target.point, perp);
        if (value <= maxDot0) break;
        maxDot0 = value; e0 = edge; et0 = edge.target.point;
      }
    }
    let maxDot1 = dot(et1, perp);
    if (e1) {
      while (e1.target !== stop1) {
        const edge = e1.reverse.next;
        const plane = dot(edge.target.point, normal);
        if (plane < dist) break;
        if (edge.copy === this.mergeStamp) break;
        const value = dot(edge.target.point, perp);
        if (value <= maxDot1) break;
        maxDot1 = value; e1 = edge; et1 = edge.target.point;
      }
    }
    let dx = maxDot1 - maxDot0;
    if (dx > 0n) {
      while (true) {
        const dy = dot(sub(et1, et0), s);
        if (e0 && e0.target !== stop0) {
          const f0 = e0.next.reverse;
          if (f0.copy > this.mergeStamp) {
            const d0 = sub(f0.target.point, et0);
            const dx0 = dot(d0, perp), dy0 = dot(d0, s);
            if ((dx0 === 0n && dy0 < 0n) || (dx0 < 0n && new Rational64(dy0, dx0).compare(new Rational64(dy, dx)) >= 0)) {
              et0 = f0.target.point; dx = dot(sub(et1, et0), perp); e0 = e0 === start0 ? null : f0; continue;
            }
          }
        }
        if (e1 && e1.target !== stop1) {
          const f1 = e1.reverse.next;
          if (f1.copy > this.mergeStamp) {
            const d1 = sub(f1.target.point, et1);
            if (dot(d1, normal) === 0n) {
              const dx1 = dot(d1, perp), dy1 = dot(d1, s), dxn = dot(sub(f1.target.point, et0), perp);
              if (dxn > 0n && ((dx1 === 0n && dy1 < 0n) ||
                  (dx1 < 0n && new Rational64(dy1, dx1).compare(new Rational64(dy, dx)) > 0))) {
                e1 = f1; et1 = e1.target.point; dx = dxn; continue;
              }
            }
          }
        }
        break;
      }
    } else if (dx < 0n) {
      while (true) {
        const dy = dot(sub(et1, et0), s);
        if (e1 && e1.target !== stop1) {
          const f1 = e1.prev.reverse;
          if (f1.copy > this.mergeStamp) {
            const d1 = sub(f1.target.point, et1);
            const dx1 = dot(d1, perp), dy1 = dot(d1, s);
            if ((dx1 === 0n && dy1 > 0n) || (dx1 < 0n && new Rational64(dy1, dx1).compare(new Rational64(dy, dx)) <= 0)) {
              et1 = f1.target.point; dx = dot(sub(et1, et0), perp); e1 = e1 === start1 ? null : f1; continue;
            }
          }
        }
        if (e0 && e0.target !== stop0) {
          const f0 = e0.reverse.prev;
          if (f0.copy > this.mergeStamp) {
            const d0 = sub(f0.target.point, et0);
            if (dot(d0, normal) === 0n) {
              const dx0 = dot(d0, perp), dy0 = dot(d0, s), dxn = dot(sub(et1, f0.target.point), perp);
              if (dxn < 0n && ((dx0 === 0n && dy0 > 0n) ||
                  (dx0 < 0n && new Rational64(dy0, dx0).compare(new Rational64(dy, dx)) < 0))) {
                e0 = f0; et0 = e0.target.point; dx = dxn; continue;
              }
            }
          }
        }
        break;
      }
    }
    return { e0, e1 };
  }

  merge(h0, h1) {
    if (!h1.maxXy) return;
    if (!h0.maxXy) { Object.assign(h0, h1); return; }
    this.mergeStamp--;
    let c0 = null, c1 = null;
    let toPrev0 = null, firstNew0 = null, pendingHead0 = null, pendingTail0 = null;
    let toPrev1 = null, firstNew1 = null, pendingHead1 = null, pendingTail1 = null;
    let previousPoint;
    const projection = this.mergeProjection(h0, h1);
    c0 = projection.c0; c1 = projection.c1;
    if (projection.merged) {
      const s = sub(c1.point, c0.point);
      const normal = cross32(point(0, 0, -1), s);
      const t = cross32(s, normal);
      let start0 = null, start1 = null;
      if (c0.edges) {
        let edge = c0.edges;
        do {
          const d = sub(edge.target.point, c0.point);
          if (dot(d, normal) === 0n && dot(d, t) > 0n &&
              (!start0 || this.orientation(start0, edge, s, point(0, 0, -1)) === ORIENT_CW)) start0 = edge;
          edge = edge.next;
        } while (edge !== c0.edges);
      }
      if (c1.edges) {
        let edge = c1.edges;
        do {
          const d = sub(edge.target.point, c1.point);
          if (dot(d, normal) === 0n && dot(d, t) > 0n &&
              (!start1 || this.orientation(start1, edge, s, point(0, 0, -1)) === ORIENT_CCW)) start1 = edge;
          edge = edge.next;
        } while (edge !== c1.edges);
      }
      if (start0 || start1) {
        ({ e0: start0, e1: start1 } = this.findEdgeForCoplanarFaces(c0, c1, start0, start1));
        if (start0) c0 = start0.target;
        if (start1) c1 = start1.target;
      }
      previousPoint = point(c1.point.x, c1.point.y, c1.point.z + 1n);
    } else previousPoint = point(c1.point.x + 1n, c1.point.y, c1.point.z);

    const first0 = c0, first1 = c1;
    let firstRun = true;
    while (true) {
      const s = sub(c1.point, c0.point);
      const r = sub(previousPoint, c0.point);
      const rxs = cross32(r, s);
      const sxrxs = cross32(s, rxs);
      const found0 = this.findMaxAngle(false, c0, s, rxs, sxrxs, new Rational64(0n, 0n));
      const found1 = this.findMaxAngle(true, c1, s, rxs, sxrxs, new Rational64(0n, 0n));
      const min0 = found0.edge, min1 = found1.edge;
      const minCot0 = found0.cot, minCot1 = found1.cot;
      if (!min0 && !min1) {
        let e = this.edgePair(c0, c1); e.link(e); c0.edges = e;
        e = e.reverse; e.link(e); c1.edges = e;
        return;
      }
      const cmp = !min0 ? 1 : !min1 ? -1 : minCot0.compare(minCot1);
      if (firstRun || ((cmp >= 0) ? !minCot1.isNegativeInfinity() : !minCot0.isNegativeInfinity())) {
        let e = this.edgePair(c0, c1);
        if (pendingTail0) pendingTail0.prev = e; else pendingHead0 = e;
        e.next = pendingTail0; pendingTail0 = e;
        e = e.reverse;
        if (pendingTail1) pendingTail1.next = e; else pendingHead1 = e;
        e.prev = pendingTail1; pendingTail1 = e;
      }
      let e0 = min0, e1 = min1;
      if (cmp === 0) ({ e0, e1 } = this.findEdgeForCoplanarFaces(c0, c1, e0, e1));
      if (cmp >= 0 && e1) {
        if (toPrev1) for (let e = toPrev1.next; e !== min1;) { const next = e.next; this.removeEdgePair(e); e = next; }
        if (pendingTail1) {
          if (toPrev1) toPrev1.link(pendingHead1);
          else { min1.prev.link(pendingHead1); firstNew1 = pendingHead1; }
          pendingTail1.link(min1); pendingHead1 = pendingTail1 = null;
        } else if (!toPrev1) firstNew1 = min1;
        previousPoint = c1.point; c1 = e1.target; toPrev1 = e1.reverse;
      }
      if (cmp <= 0 && e0) {
        if (toPrev0) for (let e = toPrev0.prev; e !== min0;) { const previous = e.prev; this.removeEdgePair(e); e = previous; }
        if (pendingTail0) {
          if (toPrev0) pendingHead0.link(toPrev0);
          else { pendingHead0.link(min0.next); firstNew0 = pendingHead0; }
          min0.link(pendingTail0); pendingHead0 = pendingTail0 = null;
        } else if (!toPrev0) firstNew0 = min0;
        previousPoint = c0.point; c0 = e0.target; toPrev0 = e0.reverse;
      }
      if (c0 === first0 && c1 === first1) {
        if (!toPrev0) { pendingHead0.link(pendingTail0); c0.edges = pendingTail0; }
        else {
          for (let e = toPrev0.prev; e !== firstNew0;) { const previous = e.prev; this.removeEdgePair(e); e = previous; }
          if (pendingTail0) { pendingHead0.link(toPrev0); firstNew0.link(pendingTail0); }
        }
        if (!toPrev1) { pendingTail1.link(pendingHead1); c1.edges = pendingTail1; }
        else {
          for (let e = toPrev1.next; e !== firstNew1;) { const next = e.next; this.removeEdgePair(e); e = next; }
          if (pendingTail1) { toPrev1.link(pendingHead1); pendingTail1.link(firstNew1); }
        }
        return;
      }
      firstRun = false;
    }
  }

  computeInternal(start, end, result) {
    const n = end - start;
    if (n === 0) return;
    if (n === 1) {
      const v = this.originalVertices[start];
      v.edges = null; result.minXy = result.maxXy = result.minYx = result.maxYx = v; return;
    }
    if (n === 2) {
      let v = this.originalVertices[start], w = this.originalVertices[start + 1];
      if (!equal(v.point, w.point)) {
        const dx = v.point.x - w.point.x, dy = v.point.y - w.point.y;
        if (dx === 0n && dy === 0n) {
          if (v.point.z > w.point.z) [v, w] = [w, v];
          v.next = v.prev = v;
          result.minXy = result.maxXy = result.minYx = result.maxYx = v;
        } else {
          v.next = w; v.prev = w; w.next = v; w.prev = v;
          if (dx > 0n || (dx === 0n && dy > 0n)) { result.minXy = w; result.maxXy = v; }
          else { result.minXy = v; result.maxXy = w; }
          if (dy > 0n || (dy === 0n && dx > 0n)) { result.minYx = w; result.maxYx = v; }
          else { result.minYx = v; result.maxYx = w; }
        }
        let edge = this.edgePair(v, w); edge.link(edge); v.edges = edge;
        edge = edge.reverse; edge.link(edge); w.edges = edge;
        return;
      }
      v.edges = null; v.next = v.prev = v;
      result.minXy = result.maxXy = result.minYx = result.maxYx = v;
      return;
    }
    const split0 = start + Math.floor(n / 2);
    const pivot = this.originalVertices[split0 - 1].point;
    let split1 = split0;
    while (split1 < end && equal(this.originalVertices[split1].point, pivot)) split1++;
    this.computeInternal(start, split0, result);
    const right = new IntermediateHull();
    this.computeInternal(split1, end, right);
    this.merge(result, right);
  }

  output() {
    if (!this.originalVertices.length) return { vertices: [], faces: [] };
    const result = new IntermediateHull();
    this.computeInternal(0, this.originalVertices.length, result);
    if (!result.minXy) return { vertices: [], faces: [] };
    const vertices = [];
    const getVertexCopy = vertex => {
      if (vertex.copy < 0) { vertex.copy = vertices.length; vertices.push(vertex); }
      return vertex.copy;
    };
    getVertexCopy(result.minXy);
    for (let i = 0; i < vertices.length; i++) {
      const vertex = vertices[i], start = vertex.edges;
      if (!start) continue;
      let edge = start;
      do { getVertexCopy(edge.target); edge = edge.next; } while (edge !== start);
    }
    const edges = [];
    for (let i = 0; i < vertices.length; i++) {
      const start = vertices[i].edges;
      if (!start) continue;
      let firstCopy = -1, previousCopy = -1, edge = start;
      do {
        if (edge.copy < 0) {
          const index = edges.length;
          edges.push({ reverse: 1, next: 0, target: getVertexCopy(edge.target) });
          edges.push({ reverse: -1, next: 0, target: i });
          edge.copy = index; edge.reverse.copy = index + 1;
        }
        if (previousCopy >= 0) edges[edge.copy].next = previousCopy - edge.copy;
        else firstCopy = edge.copy;
        previousCopy = edge.copy; edge = edge.next;
      } while (edge !== start);
      edges[firstCopy].next = previousCopy - firstCopy;
    }
    const faceStarts = [];
    for (const vertex of vertices) {
      const start = vertex.edges;
      if (!start) continue;
      let edge = start;
      do {
        if (edge.copy >= 0) {
          faceStarts.push(edge.copy);
          let faceEdge = edge;
          do { faceEdge.copy = -1; faceEdge = faceEdge.reverse.prev; } while (faceEdge !== edge);
        }
        edge = edge.next;
      } while (edge !== start);
    }
    const nextFace = index => {
      const reverseIndex = index + edges[index].reverse;
      return reverseIndex + edges[reverseIndex].next;
    };
    const faces = faceStarts.map(start => {
      const cycle = [];
      let edge = start;
      do { cycle.push(edges[edge].target); edge = nextFace(edge); } while (edge !== start && cycle.length <= edges.length);
      return cycle;
    });
    return { vertices: vertices.map(v => v.point.index), faces };
  }
}

function quickSort(points, less, lo = 0, hi = points.length - 1) {
  if (lo >= hi) return;
  let i = lo, j = hi;
  const pivot = points[Math.floor((lo + hi) / 2)];
  while (i <= j) {
    while (less(points[i], pivot)) i++;
    while (less(pivot, points[j])) j--;
    if (i <= j) { [points[i], points[j]] = [points[j], points[i]]; i++; j--; }
  }
  if (lo < j) quickSort(points, less, lo, j);
  if (i < hi) quickSort(points, less, i, hi);
}

function loadBulletPoints(input) {
  if (!input.length) return [];
  const coords = input.map(value => value.map(Math.fround));
  const min = [0, 1, 2].map(axis => Math.min(...coords.map(p => p[axis])));
  const max = [0, 1, 2].map(axis => Math.max(...coords.map(p => p[axis])));
  const span = [0, 1, 2].map(axis => Math.fround(max[axis] - min[axis]));
  const maxAxis = span[0] < span[1] ? (span[1] < span[2] ? 2 : 1) : (span[0] < span[2] ? 2 : 0);
  let minAxis = span[0] < span[1] ? (span[0] < span[2] ? 0 : 2) : (span[1] < span[2] ? 1 : 2);
  if (minAxis === maxAxis) minAxis = (maxAxis + 1) % 3;
  const medAxis = 3 - maxAxis - minAxis;
  const invert = ((medAxis + 1) % 3) !== maxAxis;
  const scale = span.map(value => Math.fround((invert ? -value : value) / 10216));
  const inverseScale = scale.map(value => value ? Math.fround(1 / value) : 0);
  const center = min.map((value, axis) => Math.fround(Math.fround(value + max[axis]) * 0.5));
  const points = coords.map((p, index) => {
    const local = p.map((value, axis) => Math.fround(Math.fround(value - center[axis]) * inverseScale[axis]));
    return point(Math.trunc(local[medAxis]), Math.trunc(local[maxAxis]), Math.trunc(local[minAxis]), index);
  });
  quickSort(points, (p, q) => p.y < q.y || (p.y === q.y && (p.x < q.x || (p.x === q.x && p.z < q.z))));
  return points;
}

export function convexHull(base, { delete_unused = true, use_existing_faces = true, make_holes = false,
  join_triangles = true, face_threshold = Math.PI / 4, shape_threshold = Math.PI / 4 } = {}) {
  if ([delete_unused, use_existing_faces, make_holes, join_triangles].some(value => typeof value !== 'boolean') ||
      !Number.isFinite(face_threshold) || !Number.isFinite(shape_threshold)) throw new RangeError('Invalid convex hull settings');
  const sourceIds = [...selectedVertices(base)], ids = sourceIds.length ? sourceIds : [...base.verts.keys()];
  const input = ids.map(id => Array.from(base.verts.get(id)));
  if (input.length < 3) return clone(base);
  const hull = new BulletHull(loadBulletPoints(input)).output();
  if (hull.vertices.length < 3 || !hull.faces.length) return clone(base);
  const outputIds = hull.vertices.map(index => ids[index]);
  const result = clone(base);
  if (delete_unused) {
    for (const face of [...result.faces.keys()]) result.removeFace(face);
    for (const edge of [...result.edges.keys()]) if (!result.edgeFaces.get(edge).size) result.removeEdge(edge);
    const hullVertices = new Set(outputIds);
    for (const vertex of [...result.verts.keys()]) if (!hullVertices.has(vertex) && !result.vertexEdges.get(vertex).size) result.removeVert(vertex);
  }
  const createdFaces = new Set();
  for (const cycle of hull.faces) {
    if (cycle.length < 3) continue;
    for (let i = 1; i + 1 < cycle.length; i++) {
      const triangle = [outputIds[cycle[0]], outputIds[cycle[i]], outputIds[cycle[i + 1]]];
      const faceKey = triangle.slice().sort((a, b) => a - b).join(',');
      if (createdFaces.has(faceKey)) continue;
      createdFaces.add(faceKey);
      const face = result.addFace(triangle);
      for (const layer of result.uvLayers.values()) layer.set(face, Array.from({ length: 3 }, () => [0, 0]));
      for (const layer of result.colorAttributes.values()) if (layer.domain === 'CORNER') {
        layer.data.set(face, Array.from({ length: 3 }, () => [1, 1, 1, 1]));
      }
    }
  }
  result.selection.verts = new Set(outputIds);
  result.selection.edges = new Set(result.edges.keys());
  result.selection.faces = new Set(result.faces.keys());
  if (!join_triangles) return result;
  const joins = [];
  for (const edge of result.edges.keys()) {
    const incident = [...result.facesOfEdge(edge)];
    if (incident.length !== 2) continue;
    const [fa, fb] = incident, ca = result.faces.get(fa), cb = result.faces.get(fb);
    if (ca.length !== 3 || cb.length !== 3) continue;
    const na = faceNormal(result, fa), nb = faceNormal(result, fb);
    const faceAngle = Math.acos(Math.max(-1, Math.min(1, na.reduce((sum, value, axis) => sum + value * nb[axis], 0))));
    if (faceAngle > face_threshold) continue;
    const shared = result.edges.get(edge), boundary = [];
    for (const face of [ca, cb]) face.forEach((a, i) => {
      const b = face[(i + 1) % face.length];
      if (edgeKey(a, b) !== edgeKey(...shared)) boundary.push([a, b]);
    });
    const next = new Map(boundary.map(([a, b]) => [a, b]));
    const cycle = [];
    let current = boundary[0]?.[0];
    while (current !== undefined && !cycle.includes(current)) { cycle.push(current); current = next.get(current); }
    if (cycle.length !== boundary.length || cycle.length !== 4) continue;
    // Blender's shape test bounds the corner-angle deviation of the quad.
    const shapeAngle = Math.max(...cycle.map((vertex, index) => {
      const position = result.verts.get(vertex);
      const before = result.verts.get(cycle[(index + cycle.length - 1) % cycle.length]);
      const after = result.verts.get(cycle[(index + 1) % cycle.length]);
      const a = Array.from(position, (value, axis) => before[axis] - value);
      const b = Array.from(position, (value, axis) => after[axis] - value);
      const corner = Math.acos(Math.max(-1, Math.min(1,
        a.reduce((sum, value, axis) => sum + value * b[axis], 0) / (Math.hypot(...a) * Math.hypot(...b)))));
      return Math.abs(corner - Math.PI / 2);
    }));
    if (shapeAngle > shape_threshold) continue;
    const anchorIndex = cb.findIndex((vertex, index) =>
      edgeKey(vertex, cb[(index + 1) % cb.length]) !== edgeKey(...shared));
    const anchor = cb[anchorIndex];
    const offset = cycle.indexOf(anchor);
    const orderedCycle = [...cycle.slice(offset), ...cycle.slice(0, offset)];
    joins.push({ faces: [fa, fb], cycle: orderedCycle, faceAngle, shapeAngle,
      edge, error: quadCalcError(result, orderedCycle) });
  }
  const heap = [];
  for (const join of joins) heapPush(heap, join);
  const selectedFaces = new Set(), accepted = [];
  while (heap.length) {
    const join = heapPop(heap);
    if (join.faces.some(face => selectedFaces.has(face))) continue;
    join.faces.forEach(face => selectedFaces.add(face));
    accepted.push(join);
  }
  // BM_faces_join creates the joined face before it kills its two source
  // faces. The face-pair iterator order is opposite this map's radial order;
  // BLI_mempool reuses the last freed slot first (LIFO), then Mesh writing
  // compacts the live pool slots while preserving storage order.
  const faceSlots = new Map([...result.faces.keys()].map((face, slot) => [face, slot]));
  const freeFaceSlots = [];
  let nextFaceSlot = faceSlots.size;
  const retainedEdges = new Set();
  for (const { faces, cycle } of accepted) {
    const face = result.addFace(cycle);
    const reusedSlot = freeFaceSlots.pop();
    faceSlots.set(face, reusedSlot === undefined ? nextFaceSlot++ : reusedSlot);
    for (const source of [...faces].reverse()) {
      result.removeFace(source);
      freeFaceSlots.push(faceSlots.get(source));
      faceSlots.delete(source);
    }
    for (const layer of result.uvLayers.values()) layer.set(face, Array.from({ length: cycle.length }, () => [0, 0]));
    for (const layer of result.colorAttributes.values()) if (layer.domain === 'CORNER') {
      layer.data.set(face, Array.from({ length: cycle.length }, () => [1, 1, 1, 1]));
    }
    for (let i = 0; i < cycle.length; i++) {
      retainedEdges.add(result.edgeBetween(cycle[i], cycle[(i + 1) % cycle.length]));
    }
  }
  for (const edge of [...result.edges.keys()]) {
    if (!result.edgeFaces.get(edge).size && !retainedEdges.has(edge)) result.removeEdge(edge);
  }
  result.faces = new Map([...result.faces].sort((a, b) => faceSlots.get(a[0]) - faceSlots.get(b[0])));
  result.selection.verts = new Set(outputIds);
  result.selection.edges = new Set(result.edges.keys());
  result.selection.faces = new Set(result.faces.keys());
  return result;
}
