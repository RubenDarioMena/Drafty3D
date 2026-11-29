import { Vector3 } from 'three';
import { Mesh } from '../mesh.js';

export const defaults = Object.freeze({
  branch_smoothing: 0, use_x_symmetry: true, use_y_symmetry: false,
  use_z_symmetry: false, use_smooth_shade: false,
});

const f32 = Math.fround;
const meanRadius = ([x, y]) => f32(f32(x + y) * 0.5);
const vertical = new Vector3(0, 0, 1);

function subdivide(mesh) {
  const nodes = [];
  const segments = [];
  const indices = new Map();
  function node(point, radius, root = false) {
    nodes.push({ point, radius, root, incident: [], rings: [] });
    return nodes.length - 1;
  }
  function segment(a, b) {
    const edge = { a, b };
    nodes[a].incident.push(edge);
    nodes[b].incident.push(edge);
    segments.push(edge);
  }

  // One MVertSkin record per stable input vertex ID, on the Mesh itself.
  for (const [id, co] of mesh.verts) {
    const skin = mesh.skinVertices?.get(id);
    indices.set(id, node(Array.from(co, f32), skin?.radius ?? [.25, .25],
      skin?.use_root ?? (id === mesh.verts.keys().next().value)));
  }
  for (const [aId, bId] of mesh.edges.values()) {
    const a = indices.get(aId), b = indices.get(bId);
    const start = nodes[a], end = nodes[b];
    const r1 = meanRadius(start.radius), r2 = meanRadius(end.radius);
    const delta = end.point.map((x, j) => f32(x - start.point[j]));
    const squares = delta.map(x => f32(x * x));
    const distance = f32(Math.sqrt(f32(f32(squares[0] + squares[1]) + squares[2])));
    const diameter = f32(r1 + r2);
    const cuts = diameter ? Math.min(128, Math.trunc(f32(distance / diameter))) : 0;
    const exponent = r1 ? f32((1 + f32(r2 / r1)) * .5) : 1;
    let previous = a;
    for (let i = 1; i <= cuts; i++) {
      const t = f32(f32(i / (cuts + 1)) ** exponent);
      const mix = (x, y) => f32(f32(f32(1 - t) * x) + f32(t * y));
      const next = node(start.point.map((x, j) => mix(x, end.point[j])),
        start.radius.map((x, j) => mix(x, end.radius[j])));
      segment(previous, next);
      previous = next;
    }
    segment(previous, b);
  }
  for (const n of nodes) n.point = new Vector3(...n.point);
  return { nodes, segments };
}

function initialAxes(direction) {
  // calc_edge_mat uses fixed XY axes for either pole.
  if (Math.abs(direction.z) >= 1 - 2 ** -23) {
    return { direction, x: new Vector3(1, 0, 0), y: new Vector3(0, 1, 0) };
  }
  const x = new Vector3().crossVectors(vertical, direction).normalize();
  return { direction, x, y: new Vector3().crossVectors(direction, x).normalize() };
}

function transport(frame, direction, fraction = 1) {
  const axis = new Vector3().crossVectors(frame.direction, direction);
  const opposite = frame.direction.dot(direction) < 0;
  const chord = direction.clone().multiplyScalar(opposite ? -1 : 1).distanceTo(frame.direction);
  const acute = 2 * Math.asin(Math.min(1, chord / 2));
  const angle = f32((opposite ? Math.PI - acute : acute) * fraction);
  // Blender's Rodrigues rotation also defines the collinear reversal (zero axis).
  if (!axis.lengthSq()) {
    const scale = Math.cos(angle);
    return { direction, x: frame.x.clone().multiplyScalar(scale), y: frame.y.clone().multiplyScalar(scale) };
  }
  axis.normalize();
  return { direction, x: frame.x.clone().applyAxisAngle(axis, angle),
    y: frame.y.clone().applyAxisAngle(axis, angle) };
}

function orient(nodes) {
  const stack = [];
  for (const [i, n] of nodes.entries()) {
    if (n.root) for (const edge of n.incident) stack.push({ i, edge });
  }
  while (stack.length) {
    const { i, edge, previous } = stack.pop();
    if (edge.frame) continue;
    const j = edge.a === i ? edge.b : edge.a;
    const direction = nodes[j].point.clone().sub(nodes[i].point).normalize();
    edge.from = i;
    edge.frame = previous && !nodes[i].root ? transport(previous, direction) : initialAxes(direction);
    for (const next of nodes[j].incident) {
      if (!next.frame) stack.push({ i: j, edge: next, previous: edge.frame });
    }
  }
}

const corners = [[1, -1], [-1, -1], [-1, 1], [1, 1]];
function ring(mesh, node, axes, offset = 0) {
  const center = node.point.clone().addScaledVector(axes.direction, offset);
  return corners.map(([x, y]) => mesh.addVert(center.clone()
    .addScaledVector(axes.x, x * node.radius[0])
    .addScaledVector(axes.y, y * node.radius[1]).toArray().map(f32)));
}

function normal([a, b, c, d]) {
  return c.clone().sub(a).cross(d.clone().sub(b)).normalize();
}

function addFace(mesh, cycle, smooth) {
  // BMesh creates the closing edge first.
  mesh.addEdge(cycle.at(-1), cycle[0]);
  mesh.setFaceSmooth(mesh.addFace(cycle), smooth);
}

function closestOrder(mesh, a, b) {
  const point = id => new Vector3(...mesh.verts.get(id));
  let best = b, cost = Infinity;
  for (const order of [b, b.slice().reverse()]) {
    for (let shift = 0; shift < 4; shift++) {
      const perm = order.slice(shift).concat(order.slice(0, shift));
      const sum = a.reduce((v, id, i) => f32(v + f32(point(id).distanceToSquared(point(perm[i])))), 0);
      if (sum < cost) { cost = sum; best = perm; }
    }
  }
  return best;
}

function bridge(mesh, a, b, smooth, align = false) {
  const point = id => new Vector3(...mesh.verts.get(id));
  const order = align ? closestOrder(mesh, a, b) : b;
  const faces = a.map((id, i) => {
    const j = (i + 1) % 4;
    return [order[i], order[j], a[j], id];
  });
  const quads = faces.map(face => face.map(point));
  const center = points => points.reduce((v, p) => v.add(p), new Vector3()).multiplyScalar(.25);
  const centers = quads.map(center);
  const middle = center(centers);
  const inward = quads.reduce((sum, quad, i) =>
    sum + normal(quad).dot(middle.clone().sub(centers[i])), 0) > 0;
  for (const face of faces) addFace(mesh, inward ? face.reverse() : face, smooth);
}

export function evaluate(mesh, { use_smooth_shade: smooth }) {
  for (const edges of mesh.vertexEdges.values()) {
    if (edges.size > 2) throw new RangeError('Skin branch hulls are not implemented');
  }
  const { nodes, segments } = subdivide(mesh);
  orient(nodes);
  const result = new Mesh();
  result.object = mesh.object;
  result.transform = mesh.transform;
  for (const [i, n] of nodes.entries()) {
    const [a, b] = n.incident;
    if (!a) {
      const axes = initialAxes(vertical);
      n.rings = [1, -1].map(sign => ring(result, n, axes, sign * meanRadius(n.radius)));
      bridge(result, ...n.rings, smooth);
      addFace(result, n.rings[0].slice().reverse(), smooth);
      addFace(result, n.rings[1], smooth);
    } else if (!a.frame || (b && !b.frame)) {
      throw new RangeError('Skin chains require a root');
    } else if (!b) {
      const cap = ring(result, n, a.frame);
      n.rings.push(cap);
      const outward = a.frame.direction.clone().multiplyScalar(a.from === i ? -1 : 1);
      const reverse = normal(cap.map(id => new Vector3(...result.verts.get(id)))).dot(outward) < 0;
      addFace(result, reverse ? cap.slice().reverse() : cap, smooth);
    } else if ((a.from === i) === (b.from === i)) {
      n.rings = n.incident.map(e => ring(result, n, e.frame,
        (e.from === i ? 1 : -1) * meanRadius(n.radius)));
      bridge(result, ...n.rings, smooth, true);
    } else {
      const [incoming, outgoing] = a.from === i ? [b, a] : [a, b];
      n.rings.push(ring(result, n, transport(incoming.frame, outgoing.frame.direction, .5)));
    }
  }
  for (const edge of segments) {
    const ends = [edge.a, edge.b].map(i => {
      const n = nodes[i];
      return n.rings[n.rings.length === 1 ? 0 : n.incident.indexOf(edge)];
    });
    bridge(result, ...ends, smooth, nodes[edge.a].rings.length > 1 || nodes[edge.b].rings.length > 1);
  }
  return result;
}
