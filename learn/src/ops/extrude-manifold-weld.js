import { KDTree3D } from '../uv/kdtree.js';
import { lerp, replaceFaceCycle, splitFace } from './edge-loop-topology.js';
import { faceNormal } from './geometry.js';

// Blender's factory edit-mesh merge distance, in mesh coordinates.
const mergeDistance = 0.001;
const dot = (a, b) => a.reduce((sum, value, axis) => sum + value * b[axis], 0);
const subtract = (a, b) => Array.from(a, (value, axis) => value - b[axis]);
const segments = cycle => cycle.map((vertex, i) => [vertex, cycle[(i + 1) % cycle.length]]);

function pointOnSegment(point, a, b) {
  const direction = subtract(b, a), lengthSquared = dot(direction, direction);
  if (lengthSquared <= mergeDistance ** 2) return null;
  const factor = dot(subtract(point, a), direction) / lengthSquared;
  const margins = mergeDistance / Math.sqrt(lengthSquared);
  if (factor <= margins || factor >= 1 - margins) return null;
  const error = subtract(point, lerp(Array.from(a), b, factor));
  return dot(error, error) <= mergeDistance ** 2 ? factor : null;
}

function insertEdgeIntersections(mesh, faceEdges) {
  const fixed = new KDTree3D(), moved = new KDTree3D();
  for (const [vertex, point] of mesh.verts) {
    if (mesh.hidden.verts.has(vertex)) continue;
    (mesh.selection.verts.has(vertex) ? moved : fixed).insert(Array.from(point), vertex);
  }
  fixed.balance();
  moved.balance();
  const cuts = new Map();
  for (const edge of faceEdges) {
    if (mesh.hidden.edges.has(edge)) continue;
    const [first, second] = mesh.edges.get(edge), a = mesh.verts.get(first), b = mesh.verts.get(second);
    const opposite = mesh.selection.edges.has(edge) ? fixed : moved;
    const distance = Math.hypot(...subtract(a, b));
    const hits = opposite.findRange(lerp(Array.from(a), b, 0.5), distance * 0.5 + mergeDistance);
    const points = hits.flatMap(({ index }) => {
      const factor = pointOnSegment(mesh.verts.get(index), a, b);
      return factor === null ? [] : [{ index, factor }];
    });
    if (points.length) cuts.set(edge, points.sort((a, b) => a.factor - b.factor));
  }

  const touched = new Set();
  for (const [face, vertices] of mesh.faces) {
    const expanded = [], corners = [];
    for (const [i, [a, b]] of segments(vertices).entries()) {
      expanded.push(a);
      corners.push(i);
      const edge = mesh.edgeBetween(a, b), points = cuts.get(edge);
      if (!points) continue;
      const forward = mesh.edges.get(edge)[0] === a;
      for (const { index, factor } of forward ? points : points.toReversed()) {
        expanded.push(index);
        corners.push([i, (i + 1) % vertices.length, forward ? factor : 1 - factor]);
      }
    }
    if (expanded.length === vertices.length || new Set(expanded).size !== expanded.length) continue;
    replaceFaceCycle(mesh, face, expanded, corners);
    touched.add(face);
  }
  for (const [edge, points] of cuts) {
    if (!mesh.selection.edges.has(edge)) continue;
    const [a, b] = mesh.edges.get(edge);
    for (const segment of segments([a, ...points.map(({ index }) => index), b]).slice(0, -1)) {
      const child = mesh.edgeBetween(...segment);
      if (child !== undefined) mesh.selection.edges.add(child);
    }
  }
  return touched;
}

function isInteriorChord(mesh, face, a, b) {
  const cycle = mesh.faces.get(face), normal = faceNormal(mesh, face);
  const axis = normal.map(Math.abs).indexOf(Math.max(...normal.map(Math.abs)));
  const i = (axis + 1) % 3, j = (axis + 2) % 3;
  const start = mesh.verts.get(a), end = mesh.verts.get(b);
  const x = (start[i] + end[i]) * 0.5, y = (start[j] + end[j]) * 0.5;
  let inside = false;
  for (const [first, second] of segments(cycle)) {
    const p = mesh.verts.get(first), q = mesh.verts.get(second);
    if (pointOnSegment([x, y, 0], [p[i], p[j], 0], [q[i], q[j], 0]) !== null) return false;
    if ((p[j] > y) !== (q[j] > y) && x < p[i] + (q[i] - p[i]) * (y - p[j]) / (q[j] - p[j])) inside = !inside;
  }
  return inside;
}

function splitAtOverlappingEdges(mesh, touched, originalEdges) {
  const fragments = new Map();
  for (const face of touched) {
    const copy = mesh.selection.faces.has(face);
    const pending = [face];
    for (const child of pending) {
      fragments.set(child, copy);
      const cycle = mesh.faces.get(child);
      const membership = new Set(cycle);
      for (const a of cycle) {
        const chord = [...mesh.vertexEdges.get(a)].find(edge => {
          if (!originalEdges.has(edge) || mesh.selection.edges.has(edge) === copy) return false;
          const b = mesh.edges.get(edge).find(vertex => vertex !== a);
          return membership.has(b) && !mesh.facesOfEdge(edge).has(child) && isInteriorChord(mesh, child, a, b);
        });
        if (chord === undefined) continue;
        const b = mesh.edges.get(chord).find(vertex => vertex !== a);
        const result = splitFace(mesh, child, a, b, true);
        if (result) {
          pending.push(child, result.child);
          break;
        }
      }
    }
  }
  return fragments;
}

function faceKey(cycle) {
  const first = cycle.indexOf(Math.min(...cycle));
  const ahead = cycle[(first + 1) % cycle.length], behind = cycle[(first + cycle.length - 1) % cycle.length];
  const direction = ahead < behind ? 1 : -1;
  return cycle.map((_, i) => cycle[(first + direction * i + cycle.length) % cycle.length]).join(',');
}

export function weldExtrudedEdges(mesh) {
  const originalEdges = new Set([...mesh.edges.keys()].filter(edge => mesh.facesOfEdge(edge).size));
  const touched = insertEdgeIntersections(mesh, originalEdges);
  if (!touched.size) return;
  const fragments = splitAtOverlappingEdges(mesh, touched, originalEdges);
  const translated = new Set([...fragments].filter(([, copy]) => copy).map(([face]) => faceKey(mesh.faces.get(face))));
  for (const [face, copy] of fragments) {
    if (copy) continue;
    if (translated.has(faceKey(mesh.faces.get(face)))) mesh.removeFace(face);
  }
  for (const edge of originalEdges) if (!mesh.facesOfEdge(edge).size) mesh.removeEdge(edge);
  for (const face of mesh.selection.faces) {
    if (!mesh.faces.get(face).every(vertex => mesh.selection.verts.has(vertex))) mesh.selection.faces.delete(face);
  }
}
