import { Mesh } from '../mesh.js';

const copy = base => Object.assign(new Mesh(), structuredClone(base));

// Resolve the side selected by Blender's slide_origdata setup. The default
// side follows a radial face whose loop traverses the stored edge backwards;
// flipping selects the face on the other side.
function sideTargets(mesh, edgeId, flipped = false) {
  const [a, b] = mesh.edges.get(edgeId);
  for (const face of mesh.facesOfEdge(edgeId) ?? []) {
    const cycle = mesh.faces.get(face);
    const index = cycle.findIndex((v, i) => v === a && cycle[(i + 1) % cycle.length] === b);
    const reverse = index < 0;
    if (reverse !== !flipped) continue;
    let edgeIndex = index;
    if (reverse) edgeIndex = cycle.findIndex((v, i) => v === b && cycle[(i + 1) % cycle.length] === a);
    if (edgeIndex < 0) continue;
    const next = (edgeIndex + 1) % cycle.length;
    const prev = (edgeIndex + cycle.length - 1) % cycle.length;
    if (reverse) {
      // Loop direction is b -> a: the face-side vertices are next(a) and prev(b).
      return new Map([[a, cycle[(edgeIndex + 2) % cycle.length]], [b, cycle[prev]]]);
    }
    // Loop direction is a -> b: invert the chosen side for flipped mode.
    return new Map([[a, cycle[prev]], [b, cycle[(edgeIndex + 2) % cycle.length]]]);
  }
  return null;
}

function moveToward(mesh, start, target, factor) {
  const from = mesh.verts.get(start), to = mesh.verts.get(target);
  if (!to) return;
  mesh.verts.set(start, new Float64Array(from.map((value, axis) => value + (to[axis] - value) * factor)));
}

// Slide a selected edge loop toward one of its adjacent edge loops. Face
// winding supplies Blender's default side, and `flipped` swaps that choice.
export function edgeSlide(baseMesh, { factor, even = false, flipped = false } = {}) {
  if (!Number.isFinite(factor)) throw new RangeError('Invalid slide factor');
  const mesh = copy(baseMesh);
  const targets = new Map();
  for (const edge of mesh.selection.edges) {
    if (!mesh.edges.has(edge)) throw new RangeError('Unknown selected edge');
    const side = sideTargets(mesh, edge, flipped);
    if (!side) continue;
    for (const [vert, target] of side) if (!targets.has(vert)) targets.set(vert, target);
  }
  for (const [vert, target] of targets) moveToward(mesh, vert, target, factor);
  return mesh;
}

// A vertex slide starts from the first edge in the vertex's radial order and
// applies the same side rule used by edge slide. This is the no-mouse default.
export function vertSlide(baseMesh, { factor } = {}) {
  if (!Number.isFinite(factor)) throw new RangeError('Invalid slide factor');
  const mesh = copy(baseMesh);
  for (const vert of mesh.selection.verts) {
    const firstEdge = mesh.vertexEdges.get(vert)?.values().next().value;
    if (firstEdge === undefined) continue;
    const side = sideTargets(mesh, firstEdge, false);
    const target = side?.get(vert);
    if (target !== undefined) moveToward(mesh, vert, target, factor);
  }
  return mesh;
}

export function offsetEdgeLoopsSlide(baseMesh, { use_cap_endpoint = false, factor = 0 } = {}) {
  if (typeof use_cap_endpoint !== 'boolean' || !Number.isFinite(factor)) throw new RangeError('Invalid Offset Edge Loops settings');
  const mesh = copy(baseMesh), selected = new Set([...mesh.selection.edges].filter(edge => mesh.edges.has(edge)));
  if (!selected.size) return mesh;
  const originalFaces = [...mesh.faces];
  const newVerts = new Set(), newEdges = new Set(), offsetBySide = new Map();
  const edgeInsertions = new Map();
  const selectedDegree = new Map();
  for (const edge of selected) for (const vertex of mesh.edges.get(edge)) {
    selectedDegree.set(vertex, (selectedDegree.get(vertex) ?? 0) + 1);
  }
  const closedLoop = [...selectedDegree.values()].every(degree => degree === 2);
  const insertOnEdge = (edge, vertex, from) => {
    const inserts = edgeInsertions.get(edge) ?? [];
    inserts.push({ vertex, from, t: factor });
    edgeInsertions.set(edge, inserts);
  };
  const pointAt = (vertex, target) => {
    const key = closedLoop ? `${vertex}` : `${vertex}:${target.side}`;
    if (!offsetBySide.has(key)) {
      const point = mesh.verts.get(vertex), toward = mesh.verts.get(target.toward);
      const id = mesh.addVert(point.map((value, axis) => value + (toward[axis] - value) * factor));
      offsetBySide.set(key, id); newVerts.add(id);
    }
    return offsetBySide.get(key);
  };
  if (closedLoop) {
    const targets = new Map();
    for (const [face, cycle] of originalFaces) {
      const cuts = cycle.map((a, i) => ({ edge: mesh.edgeBetween(a, cycle[(i + 1) % cycle.length]), i }))
        .filter(item => selected.has(item.edge));
      if (cuts.length !== 1 || cycle.length !== 4) continue;
      const { i } = cuts[0], a = cycle[i], b = cycle[(i + 1) % 4];
      if (!targets.has(a)) targets.set(a, cycle[(i + 3) % 4]);
      if (!targets.has(b)) targets.set(b, cycle[(i + 2) % 4]);
    }
    for (const edge of selected) for (const vertex of mesh.edges.get(edge)) {
      const toward = targets.get(vertex);
      if (toward !== undefined) pointAt(vertex, { toward, side: 0 });
    }
  }
  const vector = (a, b) => b.map((value, axis) => value - a[axis]);
  const dot = (a, b) => a.reduce((sum, value, axis) => sum + value * b[axis], 0);
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const normalize = v => { const length = Math.hypot(...v); return length ? v.map(value => value / length) : [0, 0, 1]; };
  const normalOf = cycle => normalize(cycle.reduce((normal, vertex, i) => {
    const a = mesh.verts.get(vertex), b = mesh.verts.get(cycle[(i + 1) % cycle.length]);
    normal[0] += (a[1] - b[1]) * (a[2] + b[2]);
    normal[1] += (a[2] - b[2]) * (a[0] + b[0]);
    normal[2] += (a[0] - b[0]) * (a[1] + b[1]);
    return normal;
  }, [0, 0, 0]));
  const orientTo = (cycle, reference) => dot(normalOf(cycle), normalOf(reference)) < 0 ? [...cycle].reverse() : cycle;
  for (const [face, cycle] of originalFaces) {
    const cuts = cycle.map((a, i) => ({ edge: mesh.edgeBetween(a, cycle[(i + 1) % cycle.length]), i }))
      .filter(item => selected.has(item.edge));
    if (cuts.length !== 1 || cycle.length !== 4) continue;
    const { i } = cuts[0], a = cycle[i], b = cycle[(i + 1) % 4], c = cycle[(i + 2) % 4], d = cycle[(i + 3) % 4];
    const pa = Array.from(mesh.verts.get(a)), pb = Array.from(mesh.verts.get(b));
    const tangent = normalize(vector(pa, pb).map((value, axis) => {
      // Orient the edge consistently in object coordinates, independent of face winding.
      const first = [0, 1, 2].find(k => Math.abs(pa[k] - pb[k]) > 1e-12);
      return axis === first && pa[first] > pb[first] ? -value : value;
    }));
    const points = cycle.map(vertex => Array.from(mesh.verts.get(vertex)));
    const normalRaw = [0, 0, 0];
    for (let j = 0; j < points.length; j++) {
      const u = points[j], v = points[(j + 1) % points.length];
      normalRaw[0] += (u[1] - v[1]) * (u[2] + v[2]);
      normalRaw[1] += (u[2] - v[2]) * (u[0] + v[0]);
      normalRaw[2] += (u[0] - v[0]) * (u[1] + v[1]);
    }
    const normal = normalize(normalRaw), sideVector = cross(tangent, normal);
    const midpoint = pa.map((value, axis) => (value + pb[axis]) / 2);
    const center = [0, 1, 2].map(axis => points.reduce((sum, point) => sum + point[axis], 0) / points.length);
    const side = dot(sideVector, vector(midpoint, center)) >= 0 ? 1 : -1;
    const aOffset = pointAt(a, { toward: d, side }), bOffset = pointAt(b, { toward: c, side });
    insertOnEdge(mesh.edgeBetween(a, d), aOffset, a);
    insertOnEdge(mesh.edgeBetween(b, c), bOffset, b);
    const smooth = mesh.smoothFaces.has(face), material = mesh.materialIndices.get(face) ?? 0;
    mesh.removeFace(face);
    const first = mesh.addFace(orientTo([a, b, bOffset, aOffset], cycle), material);
    const second = mesh.addFace(orientTo([aOffset, d, c, bOffset], cycle), material);
    if (smooth) { mesh.smoothFaces.add(first); mesh.smoothFaces.add(second); }
    newEdges.add(mesh.addEdge(aOffset, bOffset));
  }
  if (!newEdges.size) return mesh;
  for (const [face, cycle] of originalFaces) {
    if (!mesh.faces.has(face)) continue;
    const expanded = [];
    const insertedVertices = new Set();
    let changed = false;
    for (let i = 0; i < cycle.length; i++) {
      const a = cycle[i], b = cycle[(i + 1) % cycle.length], edge = mesh.edgeBetween(a, b);
      expanded.push(a);
      insertedVertices.add(a);
      const inserts = edgeInsertions.get(edge);
      if (!inserts?.length) continue;
      const ordered = inserts.map(item => ({ ...item, u: item.from === a ? item.t : 1 - item.t }))
        .filter(item => item.vertex !== a && item.vertex !== b).sort((left, right) => left.u - right.u);
      for (const item of ordered) if (!insertedVertices.has(item.vertex)) {
        expanded.push(item.vertex);
        insertedVertices.add(item.vertex);
        changed = true;
      }
    }
    if (!changed) continue;
    const material = mesh.materialIndices.get(face) ?? 0;
    const smooth = mesh.smoothFaces.has(face);
    mesh.removeFace(face);
    const outputFace = mesh.addFace(expanded, material);
    if (smooth) mesh.smoothFaces.add(outputFace);
  }
  for (const edge of edgeInsertions.keys()) {
    if (mesh.edges.has(edge) && !mesh.facesOfEdge(edge).size) mesh.removeEdge(edge);
  }
  mesh.selection = { verts: newVerts, edges: newEdges, faces: new Set() };
  return mesh;
}
