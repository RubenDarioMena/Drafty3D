import { Mesh } from '../mesh.js';
import { cross, faceNormal, unit } from '../ops/geometry.js';

export const bevelDefaults = Object.freeze({ amount: 0.1, segments: 1, angle: 30, clamp_overlap: true });
const dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);
const difference = (a, b) => a.map((x, i) => x - b[i]);

export function evaluateBevel(mesh, { amount, segments, angle, clamp_overlap }) {
  if (!(amount >= 0 && Number.isFinite(amount)) || !Number.isInteger(segments) || segments < 1) {
    throw new RangeError('Invalid bevel width or segments');
  }
  const normals = new Map(Array.from(mesh.faces.keys(), f => [f, faceNormal(mesh, f)]));
  const selected = new Set();
  for (const [e, faces] of mesh.edgeFaces) {
    const [a, b] = faces;
    if (faces.size === 2 && dot(normals.get(a), normals.get(b)) < Math.cos(angle * Math.PI / 180)) selected.add(e);
  }
  if (!amount || !selected.size) return mesh;
  const result = new Mesh();
  result.object = mesh.object;
  result.transform = mesh.transform;
  const offsets = new Map();
  let width = amount;
  for (const [f, cycle] of mesh.faces) {
    const directions = cycle.map((v, i) => {
      const prev = cycle.at(i - 1), next = cycle[(i + 1) % cycle.length], p = mesh.verts.get(v);
      const a = unit(difference(mesh.verts.get(prev), p)), b = unit(difference(mesh.verts.get(next), p));
      const incoming = selected.has(mesh.edgeBetween(prev, v)), outgoing = selected.has(mesh.edgeBetween(v, next));
      if (!incoming && !outgoing) return [0, 0, 0];
      const sine = Math.hypot(...cross(a, b));
      return a.map((x, j) => ((outgoing ? x : 0) + (incoming ? b[j] : 0)) / sine);
    });
    offsets.set(f, directions);
    if (clamp_overlap) cycle.forEach((v, i) => {
      const j = (i + 1) % cycle.length;
      const delta = difference(mesh.verts.get(cycle[j]), mesh.verts.get(v));
      const closing = dot(difference(directions[i], directions[j]), unit(delta));
      if (closing > 0) width = Math.min(width, Math.hypot(...delta) / closing);
    });
  }

  // Share rails across adjacent face corners, but keep coincident source vertices independent.
  const points = new Map(), corners = new Map(), capEdges = new Map();
  function point(v, position) {
    const key = v + '/' + position.map(x => Math.round(x * 1e10)).join(',');
    if (!points.has(key)) points.set(key, result.addVert(position));
    return points.get(key);
  }
  for (const [f, cycle] of mesh.faces) {
    const ids = cycle.map((v, i) => point(v, mesh.verts.get(v).map((x, j) => x + width * offsets.get(f)[i][j])));
    result.addFace(ids);
    corners.set(f, new Map(cycle.map((v, i) => [v, ids[i]])));
  }
  for (const e of selected) {
    const [f, g] = mesh.facesOfEdge(e);
    const cycle = mesh.faces.get(f);
    const i = cycle.findIndex((v, j) => mesh.edgeBetween(v, cycle[(j + 1) % cycle.length]) === e);
    const ends = [cycle[i], cycle[(i + 1) % cycle.length]];
    const rows = ends.map((v, end) => {
      const first = corners.get(f).get(v), last = corners.get(g).get(v);
      const a = result.verts.get(first), b = result.verts.get(last), origin = mesh.verts.get(v);
      const axis = unit(difference(mesh.verts.get(ends[1 - end]), origin));
      const along = dot(difference(a, origin), axis);
      const control = origin.map((x, j) => x + along * axis[j]);
      const row = [first];
      for (let k = 1; k < segments; k++) {
        const t = Math.PI * k / (2 * segments);
        row.push(point(v, control.map((x, j) => x + (1 - Math.sin(t)) * (a[j] - x)
          + (1 - Math.cos(t)) * (b[j] - x))));
      }
      row.push(last);
      if (!capEdges.has(v)) capEdges.set(v, []);
      capEdges.get(v).push(end ? row : row.toReversed());
      return row;
    });
    for (let k = 0; k < segments; k++) result.addFace([rows[1][k], rows[0][k], rows[0][k+1], rows[1][k+1]]);
  }
  for (const rows of capEdges.values()) {
    if (rows.length < 3) continue;
    const cycle = rows[0].slice();
    while (cycle.at(-1) !== cycle[0]) {
      const next = rows.find(row => row[0] === cycle.at(-1));
      if (!next || cycle.length > rows.length * segments) throw new RangeError('Invalid bevel corner');
      cycle.push(...next.slice(1));
    }
    result.addFace(cycle.slice(0, -1));
  }
  return result;
}
