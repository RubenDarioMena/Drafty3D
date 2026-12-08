import { collapseEdgeComponents } from './mesh-operators.js';
import { averageVertexGroupWeights, fromEdit, Mesh } from '../mesh.js';
import { Vector3 } from 'three';

const kinds = ['verts', 'edges', 'faces'];
const copy = base => Object.assign(new Mesh(), structuredClone(base));

function faceEdges(mesh, cycle) {
  return cycle.map((v, i) => mesh.edgeBetween(v, cycle[(i + 1) % cycle.length]));
}

export function selectAll(base, { action = 'SELECT' } = {}) {
  const mesh = copy(base);
  if (action === 'TOGGLE') action = kinds.some(k => mesh.selection[k].size) ? 'DESELECT' : 'SELECT';
  if (!['SELECT', 'DESELECT', 'INVERT'].includes(action)) throw new RangeError('Unknown select action');
  for (const k of kinds) {
    mesh.selection[k] = new Set([...mesh[k].keys()].filter(id =>
      action === 'SELECT' || (action === 'INVERT' && !mesh.selection[k].has(id))));
  }
  return mesh;
}

export function regionToLoop(base, { extend = false } = {}) {
  const mesh = extend ? copy(base) : selectAll(base, { action: 'DESELECT' });
  for (const [edge, faces] of base.edgeFaces) {
    const count = [...faces].filter(f => base.selection.faces.has(f)).length;
    if (count && (count < faces.size || faces.size === 1)) {
      mesh.selection.edges.add(edge);
      for (const v of mesh.edges.get(edge)) mesh.selection.verts.add(v);
    }
  }
  return mesh;
}

export function deleteGeometry(base, { type }) {
  const mesh = copy(base);
  const faces = new Set(), edges = new Set(), verts = new Set();
  if (type === 'VERT') {
    for (const v of mesh.selection.verts) {
      verts.add(v);
      for (const e of mesh.vertexEdges.get(v)) edges.add(e);
    }
  } else if (type === 'EDGE') {
    for (const e of mesh.selection.edges) edges.add(e);
  } else if (type === 'FACE') {
    for (const f of mesh.selection.faces) {
      faces.add(f);
      for (const e of faceEdges(mesh, mesh.faces.get(f))) edges.add(e);
    }
  } else throw new RangeError('Unknown delete type');
  for (const e of edges) {
    if (type !== 'FACE') for (const f of mesh.facesOfEdge(e)) faces.add(f);
    if (type !== 'VERT') for (const v of mesh.edges.get(e)) verts.add(v);
  }
  for (const f of faces) mesh.removeFace(f);
  for (const e of edges) if (!mesh.facesOfEdge(e).size) mesh.removeEdge(e);
  for (const v of verts) if (!mesh.vertexEdges.get(v).size) mesh.removeVert(v);
  // Removed elements may have shared vertices or edges with surviving faces.
  if (type === 'FACE') {
    for (const e of edges) mesh.selection.edges.delete(e);
    for (const v of verts) mesh.selection.verts.delete(v);
    for (const e of mesh.selection.edges) {
      for (const v of mesh.edges.get(e)) mesh.selection.verts.add(v);
    }
  }
  return mesh;
}

function hasFace(mesh, cycle) {
  return [...mesh.faces.values()].some(other => other.length === cycle.length &&
    other.includes(cycle[0]) && [1, -1].some(dir => cycle.every((v, i) =>
      other[(other.indexOf(cycle[0]) + dir * i + other.length) % other.length] === v)));
}

// Welding non-adjacent corners can split a polygon into two simple cycles.
function weldedFaces(mesh, cycle) {
  const seen = new Map();
  for (const [i, v] of cycle.entries()) {
    if (seen.has(v)) {
      const start = seen.get(v);
      weldedFaces(mesh, cycle.slice(start, i));
      weldedFaces(mesh, [...cycle.slice(0, start), ...cycle.slice(i)]);
      return;
    }
    seen.set(v, i);
  }
  if (cycle.length >= 3 && !hasFace(mesh, cycle)) mesh.addFace(cycle);
}

export function merge(base, { type = 'CENTER', cursor = [0, 0, 0], selectMode = 'VERT',
  vertices = base.selection.verts } = {}) {
  if (type === 'COLLAPSE') return collapseEdgeComponents(base, selectMode);
  const mesh = copy(base);
  // FIRST and LAST use the supplied selection history in insertion order.
  const unique = new Set(vertices);
  const selected = [...unique];
  if (!selected.length) return mesh;
  const target = type === 'LAST' ? selected.at(-1) : type === 'FIRST' ? selected[0]
    : [...mesh.verts.keys()].find(v => unique.has(v));
  averageVertexGroupWeights(mesh, selected, target);
  let point = mesh.verts.get(target);
  if (type === 'CENTER') point = [0, 1, 2].map(i =>
    selected.reduce((sum, v) => sum + mesh.verts.get(v)[i], 0) / selected.length);
  else if (type === 'CURSOR') {
    point = fromEdit({ verts: [cursor], edges: [], faces: [] }, mesh.transform).verts.get(0);
  } else if (!['FIRST', 'LAST'].includes(type)) throw new RangeError('Unknown merge type');

  const edges = new Set(), faces = new Set();
  const removed = new Set(selected.filter(v => v !== target));
  for (const v of removed) for (const e of mesh.vertexEdges.get(v)) edges.add(e);
  for (const e of edges) for (const f of mesh.facesOfEdge(e)) faces.add(f);
  for (const f of faces) mesh.removeFace(f);
  for (const e of edges) mesh.removeEdge(e);
  for (const v of removed) mesh.removeVert(v);
  mesh.verts.get(target).set(point);
  const remap = v => removed.has(v) ? target : v;
  for (const e of edges) {
    const [a, b] = base.edges.get(e).map(remap);
    if (a !== b) mesh.addEdge(a, b);
  }
  for (const f of faces) weldedFaces(mesh, base.faces.get(f).map(remap));
  for (const k of kinds) mesh.selection[k].clear();
  if (selectMode === 'VERT') mesh.selection.verts.add(target);
  return mesh;
}

// With no boundary to traverse, order loose vertices in their common plane.
function planarCycle(mesh, selected) {
  const points = [...selected].map(v => new Vector3(...mesh.verts.get(v)));
  const center = points.reduce((sum, p) => sum.add(p), new Vector3()).divideScalar(points.length);
  for (const p of points) p.sub(center);
  const axis = points.reduce((a, b) => a.lengthSq() > b.lengthSq() ? a : b);
  const normal = new Vector3();
  for (const p of points) {
    const candidate = new Vector3().crossVectors(axis, p);
    if (candidate.lengthSq() > normal.lengthSq()) normal.copy(candidate);
  }
  if (!normal.lengthSq()) return [];
  const tangent = new Vector3().crossVectors(normal, axis).normalize();
  const direction = axis.clone().normalize();
  const angles = points.map(p => Math.atan2(p.dot(tangent), p.dot(direction)));
  const ids = [...selected];
  return angles.map((_, i) => i).sort((a, b) => angles[a] - angles[b]).map(i => ids[i]);
}

export function edgeFaceAdd(base) {
  const mesh = copy(base);
  const selected = mesh.selection.verts;
  if (selected.size === 2) {
    mesh.selection.edges.add(mesh.addEdge(...selected));
    return mesh;
  }

  // Ignore interior edges when the selection includes the surface around a hole.
  const links = new Map();
  for (const [e, [a, b]] of mesh.edges) {
    if (!selected.has(a) || !selected.has(b) || mesh.facesOfEdge(e).size > 1) continue;
    for (const [v, next] of [[a, b], [b, a]]) {
      if (!links.has(v)) links.set(v, []);
      links.get(v).push(next);
    }
  }
  function fill(cycle) {
    if (cycle.length < 3 || hasFace(mesh, cycle)) return;
    // Adjacent polygons traverse a shared edge in opposite directions.
    for (const [i, a] of cycle.entries()) {
      const b = cycle[(i + 1) % cycle.length];
      const adjacent = mesh.facesOfEdge(mesh.edgeBetween(a, b));
      if (!adjacent?.size) continue;
      const neighbor = mesh.faces.get(adjacent.values().next().value);
      if (neighbor[(neighbor.indexOf(a) + 1) % neighbor.length] === b) cycle.reverse();
      break;
    }
    mesh.selection.faces.add(mesh.addFace(cycle));
    for (const e of faceEdges(mesh, cycle)) mesh.selection.edges.add(e);
  }
  if (selected.size >= 3 && !mesh.selection.faces.size && links.size < selected.size) {
    fill(planarCycle(mesh, selected));
    return mesh;
  }
  const remaining = new Set(links.keys());
  while (remaining.size) {
    const component = new Set([remaining.values().next().value]);
    for (const v of component) {
      remaining.delete(v);
      for (const w of links.get(v)) component.add(w);
    }
    if ([...component].some(v => links.get(v).length > 2)) continue;
    let v = [...component].find(v => links.get(v).length === 1) ?? component.values().next().value;
    const cycle = [];
    while (component.delete(v)) {
      cycle.push(v);
      v = links.get(v).find(w => component.has(w));
    }
    fill(cycle);
  }
  return mesh;
}
