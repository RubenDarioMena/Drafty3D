import { Mesh } from '../mesh.js';
import { cross, unit } from './geometry.js';

// Walk the oriented face corners around a vertex, starting at a selected edge.
// Each corner runs from its incoming spoke to its outgoing spoke.
function faceFan(mesh, vertex, start) {
  const corners = new Map();
  for (const spoke of mesh.vertexEdges.get(vertex)) {
    for (const face of mesh.facesOfEdge(spoke)) {
      const cycle = mesh.faces.get(face);
      const i = cycle.indexOf(vertex);
      const previous = cycle[(i + cycle.length - 1) % cycle.length];
      const next = cycle[(i + 1) % cycle.length];
      corners.set(mesh.edgeBetween(previous, vertex), { face, next: mesh.edgeBetween(vertex, next) });
    }
  }
  const fan = [];
  let spoke = start;
  do {
    const corner = corners.get(spoke);
    if (!corner || fan.length >= corners.size) throw new RangeError('Expected a closed face fan');
    const neighbor = mesh.edges.get(spoke).find(v => v !== vertex);
    const origin = mesh.verts.get(vertex);
    const direction = unit(Array.from(mesh.verts.get(neighbor), (x, i) => x - origin[i]));
    fan.push({ spoke, face: corner.face, direction });
    spoke = corner.next;
  } while (spoke !== start);
  if (fan.length !== mesh.vertexEdges.get(vertex).size) throw new RangeError('Expected a manifold vertex');
  return fan;
}

// The circular profile is mapped onto the two offset rails in local space.
function profileRow(mesh, origin, a, b, segments) {
  const first = mesh.verts.get(a), last = mesh.verts.get(b);
  const row = [a];
  for (let k = 1; k < segments; k++) {
    const angle = Math.PI * k / (2 * segments);
    row.push(mesh.addVert(origin.map((x, i) => x + (1 - Math.sin(angle)) * (first[i] - x)
      + (1 - Math.cos(angle)) * (last[i] - x))));
  }
  return [...row, b];
}

// Offset the face sector between successive beveled spokes. A common face
// uses the intersection of its offset lines. Otherwise slide along the rails.
function offsetSector(mesh, origin, fan, start, end, offset, corners) {
  const at = i => fan[i % fan.length];
  const add = (direction, distance) => mesh.addVert(origin.map((x, i) => x + distance * direction[i]));
  const a = at(start), b = at(end);
  if (end === start + 1) {
    const bisector = unit(a.direction.map((x, i) => x + b.direction[i]));
    const id = add(bisector, offset / Math.hypot(...cross(a.direction, bisector)));
    corners.set(a.face, [id]);
    return [id];
  }
  const rails = [];
  for (let i = start + 1; i < end; i++) {
    const rail = at(i);
    const bevel = i === start + 1 ? a : i === end - 1 ? b : null;
    const sine = bevel ? Math.hypot(...cross(bevel.direction, rail.direction)) : 1;
    rails.push(add(rail.direction, offset / sine));
  }
  corners.set(a.face, [rails[0]]);
  for (let i = 1; i < rails.length; i++) corners.set(at(start + i).face, rails.slice(i - 1, i + 1));
  corners.set(at(end - 1).face, [rails.at(-1)]);
  return rails;
}

function bevelVertex(mesh, base, vertex, selected, offset, segments) {
  const origin = base.verts.get(vertex);
  const fan = faceFan(base, vertex, selected[0]);
  const corners = new Map();
  const rows = new Map();
  const split = selected.length === 2 ? fan.findIndex(s => s.spoke === selected[1]) : fan.length;
  if (selected.length === 2 && (split > 2 || fan.length - split > 2)) {
    throw new RangeError('Expected at most one rail between beveled edges');
  }
  const first = offsetSector(mesh, origin, fan, 0, split, offset, corners);
  const second = split === fan.length ? first : offsetSector(mesh, origin, fan, split, fan.length, offset, corners);
  const row = profileRow(mesh, origin, first[0], second.at(-1), segments);
  // Store each row in the direction from the named face to the opposite face.
  rows.set(fan[0].spoke, { from: fan[0].face, row });
  let cap;
  if (split < fan.length) {
    rows.set(fan[split].spoke, { from: fan[split].face, row: row.toReversed() });
  } else if (first.length === 2) {
    corners.set(fan[1].face, row);
  } else {
    cap = [...row, ...first.slice(1, -1).reverse()];
  }
  return { corners, rows, cap };
}

export function bevelEdges(baseMesh, { edges = baseMesh.selection.edges, offset = 0, segments = 1,
  profile = 0.5, offsetType = 'OFFSET', affect = 'EDGES', clampOverlap = false } = {}) {
  if (profile !== 0.5 || offsetType !== 'OFFSET' || affect !== 'EDGES' || clampOverlap) {
    throw new RangeError('Expected an unclamped circular edge bevel with offset width');
  }
  if (!Number.isFinite(offset) || offset < 0 || !Number.isInteger(segments) || segments < 1) {
    throw new RangeError('Invalid bevel width or segment count');
  }
  const mesh = Object.assign(new Mesh(), structuredClone(baseMesh));
  const selected = new Set(edges);
  if (!offset || !selected.size) return mesh;
  const incident = new Map();
  for (const edge of selected) {
    if (baseMesh.facesOfEdge(edge)?.size !== 2) throw new RangeError('Expected a two-sided edge');
    for (const v of baseMesh.edges.get(edge)) {
      if (!incident.has(v)) incident.set(v, []);
      incident.get(v).push(edge);
    }
  }
  const vertices = new Map();
  const changedFaces = new Set();
  for (const [v, spokes] of incident) {
    if (spokes.length > 2) throw new RangeError('Expected a chain or loop of bevel edges');
    const bevel = bevelVertex(mesh, baseMesh, v, spokes, offset, segments);
    vertices.set(v, bevel);
    for (const face of bevel.corners.keys()) changedFaces.add(face);
  }
  for (const face of changedFaces) mesh.removeFace(face);
  for (const v of vertices.keys()) {
    for (const edge of mesh.vertexEdges.get(v)) mesh.removeEdge(edge);
    mesh.removeVert(v);
  }
  for (const face of changedFaces) {
    mesh.addFace(baseMesh.faces.get(face).flatMap(v => vertices.get(v)?.corners.get(face) ?? [v]));
  }
  mesh.selection = { verts: new Set(), edges: new Set(), faces: new Set() };
  function addSelectedFace(cycle) {
    mesh.selection.faces.add(mesh.addFace(cycle));
    cycle.forEach((v, i) => {
      mesh.selection.verts.add(v);
      mesh.selection.edges.add(mesh.edgeBetween(v, cycle[(i + 1) % cycle.length]));
    });
  }
  for (const { cap } of vertices.values()) if (cap) addSelectedFace(cap);
  for (const edge of selected) {
    const [face] = baseMesh.facesOfEdge(edge);
    const cycle = baseMesh.faces.get(face);
    const i = cycle.findIndex((v, j) => baseMesh.edgeBetween(v, cycle[(j + 1) % cycle.length]) === edge);
    const [a, b] = [cycle[i], cycle[(i + 1) % cycle.length]].map(v => {
      const { from, row } = vertices.get(v).rows.get(edge);
      return from === face ? row : row.toReversed();
    });
    for (let k = 0; k < segments; k++) addSelectedFace([b[k], a[k], a[k + 1], b[k + 1]]);
  }
  return mesh;
}
