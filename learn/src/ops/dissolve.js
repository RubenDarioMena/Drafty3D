import { Mesh } from '../mesh.js';

const copy = base => Object.assign(new Mesh(), structuredClone(base));

function faceEdges(mesh, cycle) {
  return cycle.map((a, i) => mesh.edgeBetween(a, cycle[(i + 1) % cycle.length]));
}

function componentsByEdge(mesh, faceIds) {
  const remaining = new Set(faceIds), components = [];
  while (remaining.size) {
    const component = new Set([remaining.values().next().value]);
    for (const face of component) {
      remaining.delete(face);
      for (const edge of faceEdges(mesh, mesh.faces.get(face))) {
        for (const adjacent of mesh.facesOfEdge(edge)) if (remaining.has(adjacent)) component.add(adjacent);
      }
    }
    components.push(component);
  }
  return components;
}

function boundaryLoops(mesh, region) {
  const uses = new Map();
  for (const face of region) {
    const cycle = mesh.faces.get(face);
    cycle.forEach((a, i) => {
      const b = cycle[(i + 1) % cycle.length];
      const edge = mesh.edgeBetween(a, b);
      const list = uses.get(edge) ?? [];
      list.push([a, b]);
      uses.set(edge, list);
    });
  }
  const boundary = [...uses.values()].filter(list => list.length === 1).map(list => list[0]);
  const unused = new Set(boundary.map((_, i) => i));
  const loops = [];
  while (unused.size) {
    const first = unused.values().next().value;
    const [start, next] = boundary[first];
    const loop = [start];
    let b = next;
    unused.delete(first);
    while (b !== start) {
      loop.push(b);
      const edgeIndex = [...unused].find(i => boundary[i][0] === b);
      if (edgeIndex === undefined) break;
      unused.delete(edgeIndex);
      b = boundary[edgeIndex][1];
    }
    if (b === start && loop.length >= 3) loops.push(loop);
  }
  return loops;
}

function dissolveFaceRegions(mesh, faceIds) {
  const result = [];
  for (const region of componentsByEdge(mesh, faceIds)) {
    const loops = boundaryLoops(mesh, region).filter(loop => new Set(loop).size === loop.length);
    if (!loops.length) continue;
    // Dissolve Face Split is off: the regular fixture regions have one boundary loop.
    const cycle = loops.sort((a, b) => b.length - a.length)[0];
    const materialIndices = new Set([...region].map(face => mesh.materialIndices.get(face) ?? 0));
    const smooth = [...region].every(face => mesh.smoothFaces.has(face));
    const newFace = mesh.addFace(cycle, materialIndices.size === 1 ? materialIndices.values().next().value : 0);
    if (smooth) mesh.smoothFaces.add(newFace);
    result.push({ face: newFace, boundary: cycle });
    const candidates = new Set();
    for (const face of region) {
      for (const v of mesh.faces.get(face)) candidates.add(v);
      mesh.removeFace(face);
    }
    const edges = new Set([...candidates].flatMap(v => [...mesh.vertexEdges.get(v)]));
    for (const edge of edges) if (mesh.edges.has(edge) && !mesh.facesOfEdge(edge).size) mesh.removeEdge(edge);
    for (const v of candidates) if (mesh.verts.has(v) && !mesh.vertexEdges.get(v).size) mesh.removeVert(v);
  }
  return result;
}

function clearSelection(mesh) {
  mesh.selection = { verts: new Set(), edges: new Set(), faces: new Set() };
}

export function dissolveFaces(baseMesh) {
  const mesh = copy(baseMesh);
  const regions = dissolveFaceRegions(mesh, [...mesh.selection.faces]);
  clearSelection(mesh);
  for (const { face, boundary } of regions) {
    mesh.selection.faces.add(face);
    for (const v of boundary) mesh.selection.verts.add(v);
    for (const [i, v] of boundary.entries()) mesh.selection.edges.add(mesh.edgeBetween(v, boundary[(i + 1) % boundary.length]));
  }
  return mesh;
}

export function dissolveEdges(baseMesh) {
  const mesh = copy(baseMesh);
  const selectedEdges = [...mesh.selection.edges];
  const faces = new Set();
  for (const edge of selectedEdges) for (const face of mesh.facesOfEdge(edge) ?? []) faces.add(face);
  dissolveFaceRegions(mesh, [...faces]);
  // The radial interior vertices of the dissolved edge region disappear when isolated.
  for (const edge of selectedEdges) {
    if (!mesh.edges.has(edge)) continue;
    if (!mesh.facesOfEdge(edge).size) mesh.removeEdge(edge);
  }
  const selectedVerts = new Set([...mesh.selection.verts].filter(v => mesh.verts.has(v)));
  for (const v of [...mesh.verts.keys()]) if (!mesh.vertexEdges.get(v).size && !selectedVerts.has(v)) mesh.removeVert(v);
  clearSelection(mesh);
  mesh.selection.verts = selectedVerts;
  return mesh;
}

export function dissolveVerts(baseMesh) {
  const mesh = copy(baseMesh);
  const selected = new Set(mesh.selection.verts);
  const faces = new Set();
  for (const vert of selected) {
    for (const edge of mesh.vertexEdges.get(vert) ?? []) {
      for (const face of mesh.facesOfEdge(edge)) faces.add(face);
    }
  }
  dissolveFaceRegions(mesh, [...faces]);
  for (const vert of selected) {
    if (!mesh.verts.has(vert)) continue;
    for (const edge of [...mesh.vertexEdges.get(vert)]) {
      for (const face of [...mesh.facesOfEdge(edge)]) mesh.removeFace(face);
      if (mesh.edges.has(edge) && !mesh.facesOfEdge(edge).size) mesh.removeEdge(edge);
    }
    if (mesh.verts.has(vert) && !mesh.vertexEdges.get(vert).size) mesh.removeVert(vert);
  }
  clearSelection(mesh);
  return mesh;
}
