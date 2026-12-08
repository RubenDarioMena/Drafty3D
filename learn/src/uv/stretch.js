import { ShapeUtils, Vector2 } from 'three';
import { islands, boundaryLoops } from './unwrap-topology.js';
import { splitQuad } from './unwrap-quad.js';
import { triangleVisitOrder } from './unwrap-order.js';

const UV_EPSILON = 1e-5;
const sameUV = (a, b) => Math.abs(a[0] - b[0]) <= UV_EPSILON && Math.abs(a[1] - b[1]) <= UV_EPSILON;

function activeLayer(mesh) {
  if (!(mesh.uvLayers instanceof Map)) mesh.uvLayers = new Map();
  let name = mesh.activeUVLayer;
  if (!name || !mesh.uvLayers.has(name)) {
    name ||= 'UVMap';
    mesh.activeUVLayer = name;
    mesh.uvLayers.set(name, new Map());
  }
  return mesh.uvLayers.get(name);
}

const f = Math.fround;
const add = (a, b) => f(a + b);
const mul = (a, b) => f(a * b);
const sub = (a, b) => f(a - b);
const length = (a, b) => {
  const x = sub(a[0], b[0]), y = sub(a[1], b[1]);
  return f(Math.sqrt(add(mul(x, x), mul(y, y))));
};

function stretchRandom() {
  // BLI_rng_new and BLI_rng_get_float use a 48-bit LCG.
  let state = (31415926n << 16n) | 0x330en;
  return () => {
    state = BigInt.asUintN(48, state * 0x5deece66dn + 11n);
    return f(Number(state >> 17n) / 2 ** 31);
  };
}

// RMS length of the two UV-to-surface partial derivatives. Blender assigns
// inverted triangles a perimeter penalty and discounts virtual fill faces.
function faceStretch({ nodes: [a, b, c], filled }) {
  const [u, v] = a.uv, [s, t] = b.uv, [x, y] = c.uv;
  const det = sub(mul(sub(s, u), sub(y, v)), mul(sub(t, v), sub(x, u)));
  if (det <= 0) {
    const perimeter = add(add(add(1, length(a.uv, b.uv)), length(b.uv, c.uv)), length(c.uv, a.uv));
    return mul(1e8, perimeter);
  }
  const inverse = f(1 / det);
  function derivativeSquared(wa, wb, wc) {
    let sum = 0;
    for (let axis = 0; axis < 3; axis++) {
      const d = mul(inverse, add(add(mul(wa, a.point[axis]), mul(wb, b.point[axis])), mul(wc, c.point[axis])));
      sum = add(sum, mul(d, d));
    }
    return sum;
  }
  const ds = derivativeSquared(sub(t, y), sub(y, v), sub(v, t));
  const dt = derivativeSquared(sub(x, s), sub(u, x), sub(s, u));
  const rms = f(Math.sqrt(mul(0.5, add(ds, dt))));
  return filled ? mul(f(0.2), rms) : rms;
}

function moveVertex(node, random) {
  const energy = () => node.ring.reduce((sum, edge) => add(sum, faceStretch(edge.triangle)), 0);
  const initial = energy();
  const radius = f(node.ring.reduce((sum, e) => add(sum, length(node.uv, e.next.node.uv)), 0) / (2 * node.ring.length));
  const angle = mul(2 * random(), f(Math.PI));
  const dx = mul(radius, f(Math.cos(angle))), dy = mul(radius, f(Math.sin(angle)));
  const [u, v] = node.uv;
  function sample(step) {
    node.uv[0] = add(u, mul(step, dx));
    node.uv[1] = add(v, mul(step, dy));
    return energy();
  }
  // Bisect toward the lower-energy endpoint, then test the last midpoint.
  let lo = 0, hi = 1, left = initial, right = sample(hi), midEnergy;
  for (let i = 0; i < 20; i++) {
    const mid = (lo + hi) / 2;
    midEnergy = sample(mid);
    if (left < right) {
      hi = mid; right = midEnergy;
    } else {
      lo = mid; left = midEnergy;
    }
  }
  if (!(midEnergy < initial)) node.uv = [u, v];
}

function triangulate(face, points) {
  if (face.length === 4) return splitQuad(face, points);
  if (face.length === 3) return [face];
  const normal = [0, 0, 0];
  face.forEach((id, i) => {
    const a = points[id], b = points[face[(i + 1) % face.length]];
    for (let k = 0; k < 3; k++) {
      const j = (k + 1) % 3, l = (k + 2) % 3;
      normal[k] += (a[j] - b[j]) * (a[l] + b[l]);
    }
  });
  const magnitude = normal.map(Math.abs);
  const axis = magnitude.indexOf(Math.max(...magnitude));
  const contour = face.map(id => new Vector2(points[id][(axis + 1) % 3], points[id][(axis + 2) % 3]));
  const triangles = ShapeUtils.triangulateShape(contour, []);
  // A collapsed projection can lose ears. Keep every corner in the chart.
  if (triangles.length !== face.length - 2) return face.slice(2).map((c, i) => [face[0], face[i + 1], c]);
  return triangles.map(tri =>
    (normal[axis] < 0 ? tri.reverse() : tri).map(i => face[i]));
}

function buildChart(chart, source, mesh, fillHoles) {
  const points = chart.vertexIndices.map(id => mesh.verts.get(id).map(f));
  const nodes = points.map(point => ({ point, refs: [], selected: false, ring: [] }));
  const triangles = [], edges = new Map();
  function triangle(ids, refs, filled) {
    const tri = { nodes: ids.map(i => nodes[i]), filled };
    const sides = ids.map((id, i) => {
      const dest = ids[(i + 1) % 3];
      const edge = { node: nodes[id], triangle: tri, ref: refs?.[i] };
      const pair = edges.get(dest + '/' + id);
      if (pair) { edge.pair = pair; pair.pair = edge; }
      edges.set(id + '/' + dest, edge);
      nodes[id].start ??= edge;
      return edge;
    });
    sides.forEach((side, i) => {
      side.next = sides[(i + 1) % 3];
      side.prev = sides[(i + 2) % 3];
    });
    triangles.push(sides);
  }
  chart.faces.forEach((face, j) => {
    const refs = source[chart.faceIndices[j]];
    face.forEach((id, i) => nodes[id].refs.push(refs[i]));
    for (const ids of triangulate(face, points)) triangle(ids, ids.map(id => refs[face.indexOf(id)]), false);
  });
  // p_split_vert prepends each new vertex in triangle hash order.
  const order = [...new Set(chart.triangleOrder.flatMap(i => triangles[i].map(e => e.node)))].reverse();
  for (const edge of edges.values()) if (!edge.pair) edge.node.start = edge;
  if (fillHoles) {
    const rims = boundaryLoops(chart.faces);
    const perimeter = rim => rim.reduce((sum, id, i) => {
      const b = points[rim[(i + 1) % rim.length]];
      return sum + Math.hypot(...points[id].map((x, axis) => x - b[axis]));
    }, 0);
    rims.sort((a, b) => perimeter(b) - perimeter(a));
    for (const rim of rims.slice(1)) {
      for (const ids of triangulate(rim.reverse(), points)) triangle(ids, null, true);
    }
  }
  for (const node of nodes) {
    let edge = node.start;
    do {
      node.ring.push(edge);
      edge = edge.prev.pair;
    } while (edge && edge !== node.start);
    const refs = node.ring.map(e => e.ref).filter(Boolean);
    node.selected = refs.some(r => r.selected);
    // Corner pins influence the starting average. stretch_begin then replaces
    // the vertex pin flags with the chart boundary.
    const pins = refs.filter(r => r.pinned);
    const inputs = pins.length ? pins : refs;
    node.uv = [0, 1].map(axis => f(inputs.reduce((sum, r) => add(sum, r.uv[axis]), 0) / inputs.length));
  }
  return { nodes, movable: order.filter(node => node.start.pair && node.selected) };
}

export function minimizeStretch(mesh, options = {}) {
  const fillHoles = Boolean(options.fill_holes ?? options.fillHoles ?? true);
  const blendValue = Number(options.blend ?? 0);
  const blend = f(blendValue);
  const iterations = Number(options.iterations ?? 0);
  if (!Number.isFinite(blendValue) || blendValue < 0 || blendValue > 1) throw new RangeError('Stretch blend must be between 0 and 1');
  if (!Number.isInteger(iterations) || iterations < 0) throw new RangeError('Stretch iterations must be a non-negative integer');
  const layer = activeLayer(mesh);
  if (!iterations || blend === 1) return mesh;
  const faces = [], source = [], cuts = [], sides = new Map();
  for (const [id, face] of mesh.faces) {
    const values = layer.get(id);
    if (values?.length !== face.length) continue;
    faces.push(face);
    source.push(values.map((uv, i) => ({
      uv, values, i, selected: mesh.uvSelection.get(id)?.[i] ?? !mesh.uvSelectionExplicit,
      pinned: mesh.uvPins.get(id)?.[i],
    })));
    face.forEach((a, i) => {
      const j = (i + 1) % face.length, b = face[j];
      const key = mesh.edgeBetween(a, b);
      const other = sides.get(key);
      if (!other) sides.set(key, { a, uv: values[i], nextUV: values[j] });
      else if (other.a === a || !sameUV(other.uv, values[j]) || !sameUV(other.nextUV, values[i])) {
        cuts.push([a, b]);
      }
    });
  }
  const charts = islands(faces, cuts);
  // The first triangle encountered in PHash order starts the next chart.
  const chartByFace = [];
  for (const chart of charts) for (const i of chart.faceIndices) chartByFace[i] = chart;
  const owners = faces.flatMap((face, i) => Array(face.length - 2).fill(chartByFace[i]));
  const order = new Set(triangleVisitOrder(faces).map(i => owners[i]));
  const prepared = Array.from(order, chart => buildChart(chart, source, mesh, fillHoles));
  const random = stretchRandom();
  for (let pass = 0; pass < iterations; pass++) {
    for (const chart of prepared) for (const node of chart.movable) moveVertex(node, random);
  }
  for (const { nodes } of prepared) for (const node of nodes) for (const ref of node.refs) {
    ref.values[ref.i] = node.uv.map((value, axis) => add(mul(value, sub(1, blend)), mul(ref.uv[axis], blend)));
  }
  return mesh;
}

export const minimize_stretch = minimizeStretch;
