import { Mesh } from '../mesh.js';
import { copyVertexGroupWeights } from '../mesh.js';
import { evenNormalOffset, faceNormal, regionNormal, vertexNormal } from './geometry.js';
import { collapseSplitVertex, cornerLayers, replaceFaceCycle, rotate } from './edge-loop-topology.js';
import { weldExtrudedEdges } from './extrude-manifold-weld.js';

const copyMesh = base => Object.assign(new Mesh(), structuredClone(base));
const validVector = value => value?.length === 3 && value.every(Number.isFinite);

function checkedRegion(mesh, faces) {
  const region = new Set(faces);
  for (const face of region) if (!mesh.faces.has(face)) throw new RangeError('Unknown region face');
  return region;
}

function vertexOrder(mesh, vertices, mode = 'EDGE') {
  const selected = new Set(vertices), order = [];
  if (mode === 'INDEX') return [...selected].sort((a, b) => a - b);
  for (const [a, b] of mesh.edges.values()) for (const vertex of [a, b]) {
    if (selected.has(vertex) && !order.includes(vertex)) order.push(vertex);
  }
  for (const vertex of selected) if (!order.includes(vertex)) order.push(vertex);
  return order;
}

function assignSelection(mesh, { verts = [], edges = [], faces = [] }) {
  mesh.selection = {
    verts: new Set(verts),
    edges: new Set(edges),
    faces: new Set(faces),
  };
}

function removeOrphans(mesh) {
  for (const [edge, adjacent] of [...mesh.edgeFaces]) if (!adjacent.size) mesh.removeEdge(edge);
  for (const [vertex, adjacent] of [...mesh.vertexEdges]) if (!adjacent.size) mesh.removeVert(vertex);
}

// Extrude selected edges without filling the enclosed region. Each source edge
// gets one bridging face; connected selected edges share their copied vertices.
export function extrudeEdges(base, { edges = base.selection.edges, offset }) {
  if (!validVector(offset)) throw new RangeError('Invalid offset');
  const mesh = copyMesh(base);
  const selected = new Set(edges);
  const copies = new Map();
  const next = { verts: new Set(), edges: new Set() };
  const selectedVerts = new Set();
  for (const edge of selected) {
    const endpoints = mesh.edges.get(edge);
    if (!endpoints) throw new RangeError('Unknown selected edge');
    endpoints.forEach(vertex => selectedVerts.add(vertex));
  }
  for (const vertex of vertexOrder(mesh, selectedVerts)) {
    const copy = mesh.addVert(mesh.verts.get(vertex).map((x, axis) => x + offset[axis]));
    copyVertexGroupWeights(mesh, vertex, copy);
    copies.set(vertex, copy); next.verts.add(copy);
  }
  for (const edge of selected) {
    const [edgeA, edgeB] = mesh.edges.get(edge);
    let [a, b] = [edgeA, edgeB];
    const adjacentFaces = [...mesh.facesOfEdge(edge)].sort((x, y) => x - y);
    if (adjacentFaces.length) {
      const cycle = mesh.faces.get(adjacentFaces[0]);
      const index = cycle.findIndex((vertex, i) => mesh.edgeBetween(vertex, cycle[(i + 1) % cycle.length]) === edge);
      a = cycle[index];
      b = cycle[(index + 1) % cycle.length];
    }
    next.edges.add(mesh.addEdge(copies.get(edgeA), copies.get(edgeB)));
    mesh.addEdge(edgeB, copies.get(edgeB));
    mesh.addEdge(edgeA, copies.get(edgeA));
    mesh.addFace([a, b, copies.get(b), copies.get(a)], mesh.materialIndices.get(adjacentFaces[0]) ?? 0, adjacentFaces[0]);
  }
  assignSelection(mesh, next);
  return mesh;
}

// Extruding vertices leaves the source cage in place and adds a loose edge to
// each translated copy. In vertex select mode only the copies stay selected.
export function extrudeVertices(base, { verts = base.selection.verts, offset }) {
  if (!validVector(offset)) throw new RangeError('Invalid offset');
  const mesh = copyMesh(base);
  const selected = new Set(verts);
  const next = new Set();
  for (const vertex of selected) {
    const point = mesh.verts.get(vertex);
    if (!point) throw new RangeError('Unknown selected vertex');
    const copy = mesh.addVert(point.map((x, axis) => x + offset[axis]));
    copyVertexGroupWeights(mesh, vertex, copy);
    mesh.addEdge(vertex, copy);
    next.add(copy);
  }
  assignSelection(mesh, { verts: next });
  return mesh;
}

function capAndWalls(mesh, base, face, copies, selection) {
  const cycle = base.faces.get(face);
  const material = base.materialIndices.get(face) ?? 0;
  const cap = cycle.map(vertex => copies.get(vertex));
  const capFace = mesh.addFace(cap, material, face);
  selection.faces.add(capFace);
  cap.forEach((vertex, index) => {
    selection.verts.add(vertex);
    selection.edges.add(mesh.edgeBetween(vertex, cap[(index + 1) % cap.length]));
  });
  cycle.forEach((a, index) => {
    const b = cycle[(index + 1) % cycle.length];
    mesh.addFace([b, copies.get(b), copies.get(a), a], material, face);
  });
}

// Individual-face extrusion deliberately duplicates shared corners per face.
export function extrudeFaces(base, { faces = base.selection.faces, value = 0 }) {
  if (!Number.isFinite(value)) throw new RangeError('Invalid extrusion distance');
  const mesh = copyMesh(base);
  const region = checkedRegion(mesh, faces);
  if (!region.size) return mesh;
  const next = { verts: new Set(), edges: new Set(), faces: new Set() };
  for (const face of region) {
    const copies = new Map();
    const normal = faceNormal(base, face);
    for (const vertex of base.faces.get(face)) {
      const point = base.verts.get(vertex).map((x, axis) => x + normal[axis] * value);
      copies.set(vertex, mesh.addVert(point));
      copyVertexGroupWeights(mesh, vertex, copies.get(vertex));
    }
    capAndWalls(mesh, base, face, copies, next);
  }
  for (const face of region) mesh.removeFace(face);
  removeOrphans(mesh);
  assignSelection(mesh, next);
  return mesh;
}

function extrudeFaceRegion(base, faces, offsetForVertex, orderMode, keepDetachedBase) {
  const mesh = copyMesh(base);
  const region = checkedRegion(mesh, faces);
  if (!region.size) return mesh;
  const copies = new Map();
  const regionEdges = new Map();
  const selection = { verts: new Set(), edges: new Set(), faces: new Set() };
  const regionVertices = new Set([...region].flatMap(face => base.faces.get(face)));
  for (const vertex of vertexOrder(base, regionVertices, orderMode)) {
    const offset = offsetForVertex(vertex);
    copies.set(vertex, mesh.addVert(base.verts.get(vertex).map((x, axis) => x + offset[axis])));
    copyVertexGroupWeights(mesh, vertex, copies.get(vertex));
    selection.verts.add(copies.get(vertex));
  }
  for (const face of region) {
    const cycle = base.faces.get(face);
    for (const vertex of cycle) {
      if (copies.has(vertex)) continue;
      const offset = offsetForVertex(vertex);
      copies.set(vertex, mesh.addVert(base.verts.get(vertex).map((x, axis) => x + offset[axis])));
      copyVertexGroupWeights(mesh, vertex, copies.get(vertex));
      selection.verts.add(copies.get(vertex));
    }
    const material = base.materialIndices.get(face) ?? 0;
    const cap = mesh.addFace(cycle.map(vertex => copies.get(vertex)), material, face);
    selection.faces.add(cap);
    cycle.forEach((a, index) => {
      const b = cycle[(index + 1) % cycle.length];
      const edge = mesh.edgeBetween(a, b);
      regionEdges.set(edge, regionEdges.has(edge) ? null : [a, b, material]);
      selection.edges.add(mesh.edgeBetween(copies.get(a), copies.get(b)));
    });
  }
  // BMesh only removes the source faces when the selection meets an unselected face.
  const removeOriginal = keepDetachedBase
    ? [...regionEdges.keys()].some(edge => [...base.facesOfEdge(edge)].some(face => !region.has(face)))
    : [...regionEdges.values()].some(Boolean);
  for (const face of region) {
    if (removeOriginal) mesh.removeFace(face);
    else if (keepDetachedBase) {
      const cycle = base.faces.get(face);
      const corners = [0, ...cycle.slice(1).map((_, i) => cycle.length - 1 - i)];
      replaceFaceCycle(mesh, face, corners.map(i => cycle[i]), corners);
    }
  }
  for (const [edge, boundary] of regionEdges) {
    if (boundary) {
      const [a, b, material] = boundary;
      mesh.addFace([a, b, copies.get(b), copies.get(a)], material, [...region].find(f => base.faces.get(f).includes(a) && base.faces.get(f).includes(b)));
    } else if (removeOriginal && !mesh.facesOfEdge(edge).size) {
      mesh.removeEdge(edge);
    }
  }
  if (removeOriginal) for (const vertex of copies.keys()) {
    if (!mesh.vertexEdges.get(vertex).size) mesh.removeVert(vertex);
  }
  mesh.selection = selection;
  return mesh;
}

// Return a new mesh. Face IDs and the translation are relative to the base mesh
// (offset is a vector in local Blender coordinates).
export function extrudeRegion(baseMesh, {
  faces = baseMesh.selection.faces, offset, orderMode = 'EDGE', keepDetachedBase = false,
}) {
  if (!validVector(offset)) throw new RangeError('Invalid offset');
  return extrudeFaceRegion(baseMesh, faces, () => offset, orderMode, keepDetachedBase);
}

export function extrudeManifold(base, { offset, useNormalFlip = false }) {
  if (!validVector(offset)) throw new RangeError('Invalid offset');
  const mesh = base.copy();
  const selected = new Set([...base.faces.keys()].filter(face =>
    base.selection.faces.has(face) && !base.hidden.faces.has(face)));
  if (!selected.size) return mesh;

  const regionEdges = new Set(), regionVertices = new Set(), boundary = new Map();
  for (const face of selected) {
    const cycle = base.faces.get(face);
    for (const [i, a] of cycle.entries()) {
      const b = cycle[(i + 1) % cycle.length], edge = base.edgeBetween(a, b);
      regionEdges.add(edge);
      regionVertices.add(a);
      const neighbors = [...base.facesOfEdge(edge)].filter(id => id !== face);
      if (!neighbors.some(id => selected.has(id))) boundary.set(edge, { face, a, b, neighbors });
    }
  }
  const touchesUnselected = [...boundary.values()].some(side => side.neighbors.length);
  const stationary = offset.every(value => value === 0);
  const moved = new Map();
  for (const vertex of vertexOrder(base, regionVertices)) {
    const point = base.verts.get(vertex).map((value, axis) => Math.fround(value + offset[axis]));
    const copy = mesh.addVert(point);
    copyVertexGroupWeights(mesh, vertex, copy);
    for (const key of mesh.shapeKeys) key.coordinates.set(copy, key.coordinates.get(vertex).map((value, axis) => value + offset[axis]));
    for (const layer of [...mesh.attributes.values(), ...mesh.colorAttributes.values()]) {
      if (['POINT', 'VERT'].includes(layer.domain) && layer.data.has(vertex)) {
        layer.data.set(copy, structuredClone(layer.data.get(vertex)));
      }
    }
    moved.set(vertex, copy);
  }
  const selection = { verts: new Set(moved.values()), edges: new Set(), faces: new Set() };
  for (const [edge, pair] of base.edges) if (regionEdges.has(edge)) {
    const copy = mesh.addEdge(...pair.map(vertex => moved.get(vertex)));
    for (const flags of [mesh.seams, mesh.sharpEdges]) if (flags.has(edge)) flags.add(copy);
    for (const values of [mesh.edgeCreases, mesh.edgeBevelWeights,
      ...[...mesh.attributes.values()].filter(layer => layer.domain === 'EDGE').map(layer => layer.data)]) {
      if (values.has(edge)) values.set(copy, structuredClone(values.get(edge)));
    }
    selection.edges.add(copy);
  }
  for (const face of selected) {
    const cycle = base.faces.get(face);
    const cap = mesh.addFace(cycle.map(vertex => moved.get(vertex)), mesh.materialIndices.get(face) ?? 0, face);
    for (const layer of cornerLayers(mesh)) {
      const data = layer.get(face);
      if (data) layer.set(cap, structuredClone(data));
    }
    for (const values of [mesh.faceStrengths,
      ...[...mesh.attributes.values()].filter(layer => layer.domain === 'FACE').map(layer => layer.data)]) {
      if (values.has(face)) values.set(cap, structuredClone(values.get(face)));
    }
    selection.faces.add(cap);
    if (touchesUnselected || stationary) mesh.removeFace(face);
    else {
      const reversed = [0, ...cycle.slice(1).map((_, i) => cycle.length - 1 - i)];
      replaceFaceCycle(mesh, face, reversed.map(i => cycle[i]), reversed);
    }
  }

  const joined = new Set(), dissolved = new Map();
  const normal = regionNormal(base, selected);
  if (!stationary || touchesUnselected) for (const [edge, { face, a, b, neighbors }] of boundary) {
    const nextA = moved.get(a), nextB = moved.get(b);
    const neighbor = neighbors.length === 1 ? neighbors[0] : undefined;
    const perpendicular = !useNormalFlip && neighbor !== undefined && !base.hidden.faces.has(neighbor) &&
      Math.hypot(...normal) > 0 &&
      Math.abs(faceNormal(base, neighbor).reduce((dot, value, axis) => dot + value * normal[axis], 0)) <= 2 ** -23;
    // Dissolve a boundary wall into the perpendicular neighbor before moving
    // the cap. Degree-two corners on the former border can then be removed.
    if (perpendicular) {
      if (!dissolved.has(neighbor)) dissolved.set(neighbor, new Set());
      dissolved.get(neighbor).add(edge);
      joined.add(a);
      joined.add(b);
    } else {
      const wall = [a, b, nextB, nextA];
      if (!touchesUnselected || useNormalFlip) wall.reverse();
      mesh.addFace(wall, base.materialIndices.get(face) ?? 0, face);
    }
  }
  for (const [face, seams] of dissolved) {
    const cycle = base.faces.get(face);
    const border = cycle.map((a, i) => seams.has(base.edgeBetween(a, cycle[(i + 1) % cycle.length])));
    const vertices = [], corners = [];
    let anchor = 0;
    for (const [i, vertex] of cycle.entries()) {
      const incoming = border[(i + cycle.length - 1) % cycle.length], outgoing = border[i];
      if (incoming) {
        anchor = vertices.length;
        vertices.push(moved.get(vertex));
        corners.push(i);
      }
      if (!incoming || !outgoing) {
        vertices.push(vertex);
        corners.push(i);
      }
      if (!incoming && outgoing) {
        vertices.push(moved.get(vertex));
        corners.push(i);
      }
    }
    replaceFaceCycle(mesh, face, rotate(vertices, anchor), rotate(corners, anchor));
  }
  for (const edge of regionEdges) if (!mesh.facesOfEdge(edge).size) mesh.removeEdge(edge);
  for (const vertex of joined) {
    const bridge = mesh.edgeBetween(vertex, moved.get(vertex));
    if (bridge !== undefined && mesh.vertexEdges.get(vertex).size === 2 &&
        [...mesh.facesOfEdge(bridge)].every(face => mesh.faces.get(face).length > 3)) {
      collapseSplitVertex(mesh, vertex, bridge);
    }
  }
  for (const vertex of regionVertices) if (mesh.vertexEdges.get(vertex)?.size === 0) mesh.removeVert(vertex);
  mesh.selection = selection;
  if (!stationary) weldExtrudedEdges(mesh);
  return mesh;
}

export function extrudeRegionShrinkFatten(base, {
  faces = base.selection.faces, value = 0, useEvenOffset = false, keepDetachedBase = false,
}) {
  if (!Number.isFinite(value)) throw new RangeError('Invalid extrusion distance');
  const region = checkedRegion(base, faces);
  if (!region.size) return copyMesh(base);
  const incident = new Map();
  for (const face of region) {
    for (const vertex of base.faces.get(face)) {
      if (!incident.has(vertex)) incident.set(vertex, []);
      incident.get(vertex).push(face);
    }
  }
  return extrudeFaceRegion(base, region, vertex => {
    const normal = vertexNormal(base, vertex, incident.get(vertex));
    return useEvenOffset
      ? evenNormalOffset(base, vertex, normal, incident.get(vertex), value)
      : normal.map(x => x * value);
  }, 'EDGE', keepDetachedBase);
}

// BMesh solidify duplicates the selected face region but keeps its original
// surface. At a vertex, offset is the sum of the selected face normals rather
// than the normalized shrink/fatten vertex normal.
export function solidifyRegion(base, { faces = base.selection.faces, thickness = 0.01 } = {}) {
  if (!Number.isFinite(thickness)) throw new RangeError('Invalid solidify thickness');
  const region = checkedRegion(base, faces);
  const offsets = new Map();
  for (const face of region) {
    const normal = faceNormal(base, face);
    for (const vertex of base.faces.get(face)) {
      if (!offsets.has(vertex)) offsets.set(vertex, [0, 0, 0]);
      offsets.get(vertex).forEach((value, axis) => { offsets.get(vertex)[axis] = value - normal[axis] * thickness; });
    }
  }
  const mesh = copyMesh(base), copies = new Map();
  const newFaces = new Set();
  const vertices = new Set([...region].flatMap(face => base.faces.get(face)));
  for (const vertex of base.verts.keys()) if (vertices.has(vertex)) {
    copies.set(vertex, mesh.addVert(base.verts.get(vertex).map((value, axis) => value + (offsets.get(vertex)?.[axis] ?? 0))));
  }
  const boundaries = new Map();
  for (const face of region) {
    const cycle = base.faces.get(face);
    const inverted = [cycle[0], ...cycle.slice(1).toReversed()];
    const cap = mesh.addFace(inverted.map(vertex => copies.get(vertex)), base.materialIndices.get(face) ?? 0, face);
    newFaces.add(cap);
    cycle.forEach((a, index) => {
      const b = cycle[(index + 1) % cycle.length], edge = base.edgeBetween(a, b);
      boundaries.set(edge, boundaries.has(edge) ? null : [a, b, face]);
    });
  }
  for (const boundary of boundaries.values()) if (boundary) {
    const [a, b, face] = boundary;
    const wall = mesh.addFace([b, a, copies.get(a), copies.get(b)], base.materialIndices.get(face) ?? 0, face);
    newFaces.add(wall);
  }
  mesh.selection = { verts: new Set(copies.values()), edges: new Set(), faces: newFaces };
  for (const face of newFaces) {
    const cycle = mesh.faces.get(face);
    cycle.forEach((vertex, index) => mesh.selection.edges.add(mesh.edgeBetween(vertex, cycle[(index + 1) % cycle.length])));
  }
  return mesh;
}

// Adjust Last Operation evaluates the same operator on its saved pre-operation mesh.
export const redo = extrudeRegion;
