const domains = ['verts', 'edges', 'faces'];
const selectionCopy = selection => Object.fromEntries(domains.map(kind => [kind, new Set(selection?.[kind] ?? [])]));

function modeDomain(mode) {
  const domain = { VERT: 'verts', EDGE: 'edges', FACE: 'faces' }[mode];
  if (!domain) throw new RangeError('mode must be VERT, EDGE, or FACE');
  return domain;
}

function faceEdges(mesh, face) {
  const cycle = mesh.faces.get(face);
  return cycle.map((a, i) => mesh.edgeBetween(a, cycle[(i + 1) % cycle.length]));
}

function faceNeighbors(mesh, face) {
  const neighbors = new Set();
  for (const edge of faceEdges(mesh, face)) {
    for (const other of mesh.facesOfEdge(edge)) if (other !== face) neighbors.add(other);
  }
  return neighbors;
}

// Selection is represented on all three domains. Flush derives the implied
// lower or higher domains while keeping explicitly selected elements intact.
export function flushSelection(mesh, selection, mode) {
  const result = selectionCopy(selection);
  const domain = modeDomain(mode);

  if (domain === 'verts') {
    for (const [edge, [a, b]] of mesh.edges) {
      if (result.verts.has(a) && result.verts.has(b)) result.edges.add(edge);
    }
    for (const [face, cycle] of mesh.faces) {
      if (cycle.every(vert => result.verts.has(vert))) result.faces.add(face);
    }
  } else if (domain === 'edges') {
    for (const edge of result.edges) {
      const endpoints = mesh.edges.get(edge);
      if (endpoints) endpoints.forEach(vert => result.verts.add(vert));
    }
    for (const [face, cycle] of mesh.faces) {
      if (faceEdges(mesh, face).every(edge => result.edges.has(edge))) result.faces.add(face);
    }
  } else {
    for (const face of result.faces) {
      const cycle = mesh.faces.get(face);
      if (!cycle) continue;
      cycle.forEach(vert => result.verts.add(vert));
      faceEdges(mesh, face).forEach(edge => result.edges.add(edge));
    }
  }
  return result;
}

function edgeMulti(mesh, mode, traversal) {
  modeDomain(mode);
  const edges = new Set();
  for (const seed of mesh.selection.edges) {
    for (const edge of mesh[traversal](seed)) edges.add(edge);
    // Blender follows the boundary of an adjacent n-gon when extending a loop
    // from one of its perimeter edges (the ring is then flushed to the face).
    if (traversal === 'edgeLoop') {
      for (const face of mesh.facesOfEdge(seed)) {
        const cycle = mesh.faces.get(face);
        if (cycle.length < 5) continue;
        cycle.forEach((a, i) => edges.add(mesh.edgeBetween(a, cycle[(i + 1) % cycle.length])));
      }
    }
  }
  return flushSelection(mesh, { verts: new Set(), edges, faces: new Set() }, mode);
}

export function selectEdgeLoopMulti(mesh, mode = 'EDGE') {
  return edgeMulti(mesh, mode, 'edgeLoop');
}

export function selectEdgeRingMulti(mesh, mode = 'EDGE') {
  return edgeMulti(mesh, mode, 'edgeRing');
}

function selectedModeElements(mesh, mode) {
  const domain = modeDomain(mode);
  return new Set(mesh.selection[domain]);
}

function growVerts(mesh, verts, useFaceStep) {
  const grown = new Set(verts);
  if (useFaceStep) {
    for (const [face, cycle] of mesh.faces) {
      if (cycle.some(vert => verts.has(vert))) cycle.forEach(vert => grown.add(vert));
    }
  } else {
    for (const vert of verts) {
      for (const edge of mesh.vertexEdges.get(vert) ?? []) {
        mesh.edges.get(edge).forEach(other => grown.add(other));
      }
    }
  }
  return grown;
}

function growEdges(mesh, edges, useFaceStep) {
  const grown = new Set(edges);
  if (useFaceStep) {
    for (const edge of edges) {
      for (const face of mesh.facesOfEdge(edge) ?? []) faceEdges(mesh, face).forEach(other => grown.add(other));
    }
  } else {
    for (const edge of edges) {
      for (const vert of mesh.edges.get(edge) ?? []) {
        for (const adjacent of mesh.vertexEdges.get(vert) ?? []) grown.add(adjacent);
      }
    }
  }
  return grown;
}

function growFaces(mesh, faces) {
  const grown = new Set(faces);
  const verts = new Set([...faces].flatMap(face => mesh.faces.get(face)));
  for (const [face, cycle] of mesh.faces) {
    if (cycle.some(vert => verts.has(vert))) grown.add(face);
  }
  return grown;
}

export function selectMore(mesh, mode, { use_face_step: useFaceStep = true, useFaceStep: camelFaceStep } = {}) {
  const domain = modeDomain(mode);
  if (camelFaceStep !== undefined) useFaceStep = camelFaceStep;
  const selected = selectedModeElements(mesh, mode);
  const expanded = domain === 'verts' ? growVerts(mesh, selected, useFaceStep)
    : domain === 'edges' ? growEdges(mesh, selected, useFaceStep)
      : growFaces(mesh, selected);
  return flushSelection(mesh, {
    verts: domain === 'verts' ? expanded : new Set(),
    edges: domain === 'edges' ? expanded : new Set(),
    faces: domain === 'faces' ? expanded : new Set(),
  }, mode);
}

function shrinkVerts(mesh, verts, useFaceStep) {
  return new Set([...verts].filter(vert => {
    if (useFaceStep) {
      const incidentFaces = [...(mesh.vertexEdges.get(vert) ?? [])]
        .flatMap(edge => [...(mesh.facesOfEdge(edge) ?? [])]);
      if (incidentFaces.length) return incidentFaces.every(face => mesh.faces.get(face).every(v => verts.has(v)));
    }
    return [...(mesh.vertexEdges.get(vert) ?? [])].every(edge => {
      const [a, b] = mesh.edges.get(edge);
      return verts.has(a === vert ? b : a);
    });
  }));
}

function shrinkEdges(mesh, edges, useFaceStep) {
  return new Set([...edges].filter(edge => {
    if (useFaceStep) {
      const incidentFaces = mesh.facesOfEdge(edge) ?? new Set();
      if (incidentFaces.size) return [...incidentFaces].every(face => faceEdges(mesh, face).every(other => edges.has(other)));
    }
    return mesh.edges.get(edge).every(vert => [...(mesh.vertexEdges.get(vert) ?? [])].every(other => edges.has(other)));
  }));
}

function shrinkFaces(mesh, faces) {
  return new Set([...faces].filter(face => faceEdges(mesh, face).every(edge => {
    const adjacent = mesh.facesOfEdge(edge) ?? new Set();
    return adjacent.size > 1 && [...adjacent].every(other => faces.has(other));
  })));
}

export function selectLess(mesh, mode, { use_face_step: useFaceStep = true, useFaceStep: camelFaceStep } = {}) {
  const domain = modeDomain(mode);
  if (camelFaceStep !== undefined) useFaceStep = camelFaceStep;
  const selected = selectedModeElements(mesh, mode);
  const reduced = domain === 'verts' ? shrinkVerts(mesh, selected, useFaceStep)
    : domain === 'edges' ? shrinkEdges(mesh, selected, useFaceStep)
      : shrinkFaces(mesh, selected);
  return flushSelection(mesh, {
    verts: domain === 'verts' ? reduced : new Set(),
    edges: domain === 'edges' ? reduced : new Set(),
    faces: domain === 'faces' ? reduced : new Set(),
  }, mode);
}

function linkedVerts(mesh, seeds) {
  const verts = new Set(seeds);
  for (const vert of verts) {
    for (const edge of mesh.vertexEdges.get(vert) ?? []) {
      const [a, b] = mesh.edges.get(edge);
      verts.add(a === vert ? b : a);
    }
  }
  return verts;
}

function linkedEdges(mesh, seeds) {
  const edges = new Set(seeds);
  for (const edge of edges) {
    for (const vert of mesh.edges.get(edge) ?? []) {
      for (const adjacent of mesh.vertexEdges.get(vert) ?? []) edges.add(adjacent);
    }
  }
  return edges;
}

function linkedFaces(mesh, seeds) {
  const faces = new Set(seeds);
  for (const face of faces) faceNeighbors(mesh, face).forEach(other => faces.add(other));
  return faces;
}

export function selectLinked(mesh, mode) {
  const domain = modeDomain(mode);
  const seeds = selectedModeElements(mesh, mode);
  let selection;
  if (domain === 'verts') {
    selection = { verts: linkedVerts(mesh, seeds), edges: new Set(), faces: new Set() };
  } else if (domain === 'edges') {
    selection = { verts: new Set(), edges: linkedEdges(mesh, seeds), faces: new Set() };
  } else {
    selection = { verts: new Set(), edges: new Set(), faces: linkedFaces(mesh, seeds) };
  }
  return flushSelection(mesh, selection, mode);
}

export function regionToLoop(mesh, mode = 'FACE') {
  modeDomain(mode);
  const selectedFaces = mesh.selection.faces;
  const edges = new Set();
  const verts = new Set();
  for (const face of selectedFaces) {
    for (const edge of faceEdges(mesh, face)) {
      const selectedIncident = [...(mesh.facesOfEdge(edge) ?? [])].filter(other => selectedFaces.has(other));
      if (selectedIncident.length !== 1) continue;
      edges.add(edge);
      mesh.edges.get(edge).forEach(vert => verts.add(vert));
    }
  }
  return flushSelection(mesh, { verts, edges, faces: new Set() }, mode);
}

export function selectInvert(mesh, mode) {
  const domain = modeDomain(mode);
  const selected = mesh.selection[domain];
  const inverted = new Set([...mesh[domain].keys()].filter(id => !selected.has(id)));
  if (domain === 'faces') {
    return flushSelection(mesh, {
      verts: new Set(),
      edges: new Set(),
      faces: inverted,
    }, mode);
  }
  return flushSelection(mesh, {
    verts: domain === 'verts' ? inverted : new Set(),
    edges: domain === 'edges' ? inverted : new Set(),
    faces: new Set(),
  }, mode);
}
