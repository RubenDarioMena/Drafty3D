import { collapseSplitVertex, lerp, splitEdge, splitFace } from './edge-loop-topology.js';

function facesAtVertex(mesh, vertex, splitEdges) {
  const disk = [...mesh.vertexEdges.get(vertex)];
  const first = disk.find(edge => mesh.edgeFaces.get(edge).size);
  if (first === undefined) return [];
  const radial = [...mesh.edgeFaces.get(first)];
  const firstFace = splitEdges.has(first) ? radial[0] : radial.at(-1);
  const cycle = mesh.faces.get(firstFace), index = cycle.indexOf(vertex);
  const start = disk.indexOf(mesh.edgeBetween(vertex, cycle[(index + 1) % cycle.length]));
  const faces = new Set([firstFace]);
  for (const edge of [...disk.slice(start + 1), ...disk.slice(0, start + 1)]) for (const face of mesh.edgeFaces.get(edge)) {
    const cycle = mesh.faces.get(face), i = cycle.indexOf(vertex);
    if (mesh.edgeBetween(vertex, cycle[(i + 1) % cycle.length]) === edge) faces.add(face);
  }
  return faces;
}

function elementSlots(elements) {
  const order = new Map([...elements.keys()].map((id, slot) => [id, slot]));
  let next = order.size;
  const reusable = [];
  const allocate = () => reusable.pop() ?? next++;
  return {
    add: id => order.set(id, allocate()),
    reserve: count => {
      const temporary = Array.from({ length: count }, allocate);
      return () => reusable.push(...temporary);
    },
    sort: () => new Map([...elements].sort(([a], [b]) => order.get(a) - order.get(b))),
  };
}

export function offsetEdgeLoops(base, { use_cap_endpoint = false, factor = 0 } = {}) {
  const mesh = base.copy();
  const selected = new Set([...base.edges.keys()].filter(edge => base.selection.edges.has(edge) && !base.hidden.edges.has(edge)));
  const endpoints = new Set([...selected].flatMap(edge => base.edges.get(edge)));
  const vertices = [...endpoints].filter(vertex => [...base.vertexEdges.get(vertex)].some(edge => !selected.has(edge)));
  const endpointsToUncap = new Set(), inserted = new Map(), dirtyFaces = new Set();
  const newEdges = new Set();

  for (const vertex of vertices) {
    let degree = 0;
    const incident = [...mesh.vertexEdges.get(vertex)];
    for (const edge of incident) {
      if (selected.has(edge)) { degree++; continue; }
      const other = mesh.edges.get(edge).find(endpoint => endpoint !== vertex);
      for (const face of mesh.edgeFaces.get(edge)) dirtyFaces.add(face);
      const point = lerp(mesh.verts.get(vertex), mesh.verts.get(other), factor);
      inserted.set(splitEdge(mesh, edge, other, 1 - factor, point), edge);
    }
    if (degree === 1) endpointsToUncap.add(vertex);
  }

  const splitEdges = new Set(inserted.values());
  const vertexSlots = elementSlots(mesh.verts), edgeSlots = elementSlots(mesh.edges), faceSlots = elementSlots(mesh.faces);
  for (const vertex of vertices) for (const face of facesAtVertex(mesh, vertex, splitEdges)) {
    if (!dirtyFaces.has(face)) continue;
    const cycle = mesh.faces.get(face), index = cycle.indexOf(vertex);
    const next = cycle[(index + 1) % cycle.length], previous = cycle[(index + cycle.length - 1) % cycle.length];
    if (cycle.length < 4 || !inserted.has(next)) continue;
    let first = previous;
    const copied = [];
    if (inserted.has(previous)) {
      if (!use_cap_endpoint && endpointsToUncap.has(vertex)) continue;
    } else {
      if (cycle.length < 5 || !selected.has(mesh.edgeBetween(previous, vertex))) continue;
      for (let step = 2; step < cycle.length - 1; step++) {
        copied.push(first);
        first = cycle[(index + cycle.length - step) % cycle.length];
        if (inserted.has(first)) break;
      }
      if (!inserted.has(first)) continue;
    }
    if (mesh.edgeBetween(first, next) !== undefined) continue;
    // BM_face_split_n copies the polygon for corner interpolation and then
    // frees it. Later splits can reuse those element slots.
    const temporary = copied.length > 1
      ? [vertexSlots.reserve(cycle.length), edgeSlots.reserve(cycle.length), faceSlots.reserve(1)] : [];
    const split = splitFace(mesh, face, first, next);
    if (!split) {
      temporary.forEach(release => release());
      continue;
    }
    edgeSlots.add(split.diagonal);
    faceSlots.add(split.child);
    newEdges.add(split.diagonal);
    dirtyFaces.delete(face);
    let from = next;
    for (const source of copied.slice(0, -1)) {
      const point = mesh.verts.get(source);
      const replacement = splitEdge(mesh, split.diagonal, from, 0, point);
      inserted.set(replacement, split.diagonal);
      const segment = mesh.edgeBetween(from, replacement);
      vertexSlots.add(replacement);
      edgeSlots.add(segment);
      newEdges.add(segment);
      from = replacement;
    }
    temporary.forEach(release => release());
  }
  if (!use_cap_endpoint) for (const [vertex, edge] of inserted) {
    const incident = mesh.vertexEdges.get(vertex);
    if (incident.size === 2 && incident.has(edge) && ![...incident].some(id => newEdges.has(id))) {
      collapseSplitVertex(mesh, vertex, edge);
    }
  }
  mesh.verts = vertexSlots.sort();
  mesh.edges = edgeSlots.sort();
  mesh.faces = faceSlots.sort();
  mesh.selection = { faces: new Set(), edges: newEdges, verts: new Set([...newEdges].flatMap(edge => mesh.edges.get(edge))) };
  return mesh;
}
