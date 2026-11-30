import { Mesh, copyVertexGroupWeights } from '../mesh.js';

const copy = base => Object.assign(new Mesh(), structuredClone(base));
const distanceSq = (a, b) => a.reduce((sum, value, axis) => sum + (value - b[axis]) ** 2, 0);

function rotate(point, center, axis, angle) {
  const length = Math.hypot(...axis);
  if (!length) throw new RangeError('Spin axis must be non-zero');
  const [x, y, z] = axis.map(value => value / length);
  const [px, py, pz] = point.map((value, i) => value - center[i]);
  const c = Math.cos(angle), s = Math.sin(angle), d = x * px + y * py + z * pz;
  // Rodrigues' right-handed rotation; the caller supplies Blender's negative angle.
  return [
    center[0] + px * c + (y * pz - z * py) * s + x * d * (1 - c),
    center[1] + py * c + (z * px - x * pz) * s + y * d * (1 - c),
    center[2] + pz * c + (x * py - y * px) * s + z * d * (1 - c),
  ];
}

function faceCycle(mesh, face) { return mesh.faces.get(face); }

// Map a previous slice onto the next one, reusing vertices only when the
// requested final step closes exactly onto already existing geometry.
function makeSlice(mesh, sourceVerts, angle, center, axis, weld, stepOffset = [0, 0, 0]) {
  const mapping = new Map();
  const points = [...sourceVerts].map(id => [id, rotate(mesh.verts.get(id), center, axis, angle)
    .map((value, component) => value + stepOffset[component])]);
  let scale = 1;
  if (points.length) {
    const mins = [0, 1, 2].map(i => Math.min(...points.map(([, p]) => p[i])));
    const maxs = [0, 1, 2].map(i => Math.max(...points.map(([, p]) => p[i])));
    scale = Math.max(1, Math.hypot(...maxs.map((x, i) => x - mins[i])));
  }
  const toleranceSq = (scale * 1e-7) ** 2;
  for (const [source, point] of points) {
    let existing;
    if (weld) for (const [id, candidate] of mesh.verts) {
      if (distanceSq(point, candidate) <= toleranceSq) { existing = id; break; }
    }
    const target = existing ?? mesh.addVert(point);
    if (existing === undefined) copyVertexGroupWeights(mesh, source, target);
    mapping.set(source, target);
  }
  return mapping;
}

function copySelectedEdges(mesh, sourceEdges, mapping) {
  const edges = new Map();
  for (const edge of sourceEdges) {
    const [a, b] = mesh.edges.get(edge);
    const mappedA = mapping.get(a), mappedB = mapping.get(b);
    if (mappedA !== mappedB) edges.set(edge, mesh.addEdge(mappedA, mappedB));
  }
  return edges;
}

function addFaceOrReuse(mesh, cycle, smooth = false) {
  for (const [face, existing] of mesh.faces) {
    if (existing.length !== cycle.length) continue;
    const start = existing.indexOf(cycle[0]);
    if (start >= 0 && cycle.every((vert, i) => existing[(start + i) % existing.length] === vert)) {
      if (smooth) mesh.smoothFaces.add(face);
      return face;
    }
  }
  const face = mesh.addFace(cycle);
  if (smooth) mesh.smoothFaces.add(face);
  return face;
}

function linkEdges(mesh, sourceEdges, mapping, smoothEdges = new Map(), reverseFaceWinding = false) {
  for (const edge of sourceEdges) {
    const [a, b] = mesh.edges.get(edge);
    const na = mapping.get(a), nb = mapping.get(b);
    if (a !== na) mesh.addEdge(a, na);
    if (b !== nb) mesh.addEdge(b, nb);
    if (new Set([a, b, nb, na]).size === 4) {
      const face = mesh.addFace(reverseFaceWinding ? [b, a, na, nb] : [a, b, nb, na]);
      if (smoothEdges.get(edge)) mesh.smoothFaces.add(face);
    }
  }
}

// Spin selected loose vertices, edges or faces around an axis. The operation
// advances a slice at a time, so faces from a selected region share their
// boundary and intermediate caps are removed as the region moves forward.
export function spin(baseMesh, { steps, angle, center = [0, 0, 0], axis = [0, 0, 1],
  dupli = false, autoMerge = false, offset = [0, 0, 0], reverseFaceWinding = false } = {}) {
  if (!Number.isInteger(steps) || steps < 1 || !Number.isFinite(angle) ||
    center?.length !== 3 || axis?.length !== 3 || !center.every(Number.isFinite) ||
    !axis.every(Number.isFinite) || Math.hypot(...axis) === 0 || offset?.length !== 3 ||
    !offset.every(Number.isFinite)) throw new RangeError('Invalid spin parameters');
  const mesh = copy(baseMesh);
  const selectedVerts = new Set(mesh.selection.verts);
  for (const edge of mesh.selection.edges) {
    const endpoints = mesh.edges.get(edge);
    if (!endpoints) throw new RangeError('Unknown selected edge');
    endpoints.forEach(v => selectedVerts.add(v));
  }
  const selectedFaces = new Set(mesh.selection.faces);
  for (const face of selectedFaces) {
    const cycle = mesh.faces.get(face);
    if (!cycle) throw new RangeError('Unknown selected face');
    cycle.forEach(v => selectedVerts.add(v));
  }
  if (!selectedVerts.size) return mesh;

  const sourceEdges = new Set(mesh.selection.edges);
  for (const face of selectedFaces) {
    const cycle = faceCycle(mesh, face);
    cycle.forEach((v, i) => sourceEdges.add(mesh.edgeBetween(v, cycle[(i + 1) % cycle.length])));
  }
  const sourceFaces = [...selectedFaces];
  const smoothEdges = new Map();
  for (const edge of sourceEdges) {
    const adjacent = [...mesh.facesOfEdge(edge)];
    smoothEdges.set(edge, adjacent.length > 0 && adjacent.every(face => mesh.smoothFaces.has(face)));
  }
  let previousVerts = new Map([...selectedVerts].map(v => [v, v]));
  let previousEdges = new Map([...sourceEdges].map(e => [e, e]));
  let previousFaces = new Map(sourceFaces.map(f => [f, f]));
  let finalVerts = new Set(selectedVerts), finalEdges = new Set(sourceEdges), finalFaces = new Set(sourceFaces);

  for (let step = 1; step <= steps; step++) {
    const weld = !dupli && autoMerge && step === steps;
    const angleStep = -angle / steps;
    const mapping = makeSlice(mesh, [...previousVerts.values()], angleStep, center, axis, weld,
      offset.map(value => value / steps));
    const edgeCopies = copySelectedEdges(mesh, [...previousEdges.values()], mapping);

    // For face selection, preserve the starting cap while replacing each
    // moving cap with its successor. Duplicated spin keeps every cap.
    const faceCopies = new Map();
    for (const [sourceFace, previousFace] of previousFaces) {
      const cycle = mesh.faces.get(previousFace);
      if (!cycle) continue;
      faceCopies.set(sourceFace, addFaceOrReuse(mesh, cycle.map(v => mapping.get(v)), mesh.smoothFaces.has(previousFace)));
    }
    const edgeFlags = new Map([...previousEdges].map(([source, edge]) => [edge, smoothEdges.get(source)]));
    if (!dupli) linkEdges(mesh, [...previousEdges.values()], mapping, edgeFlags, reverseFaceWinding);

    if (!dupli && sourceFaces.length && step > 1) {
      for (const face of previousFaces.values()) if (mesh.faces.has(face)) mesh.removeFace(face);
    }

    if (dupli) {
      // Separate copies include selected faces but no connecting geometry.
      previousVerts = new Map([...mapping].map(([v, newV]) => [v, newV]));
      previousEdges = edgeCopies;
      previousFaces = faceCopies;
    } else {
      previousVerts = new Map([...mapping].map(([v, newV]) => [v, newV]));
      previousEdges = edgeCopies;
      previousFaces = faceCopies;
    }
    finalVerts = new Set(previousVerts.values());
    finalEdges = new Set(previousEdges.values());
    finalFaces = new Set(previousFaces.values());

    // If a closed final step welded to the initial slice, restore its edge
    // selection through the resulting edge IDs.
  }

  mesh.selection = { verts: finalVerts, edges: finalEdges, faces: finalFaces };
  return mesh;
}
