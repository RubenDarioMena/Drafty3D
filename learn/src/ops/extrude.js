import { Mesh } from '../mesh.js';
import { copyVertexGroupWeights } from '../mesh.js';
import { evenNormalOffset, faceNormal, vertexNormal } from './geometry.js';

const copyMesh = base => Object.assign(new Mesh(), structuredClone(base));
const validVector = value => value?.length === 3 && value.every(Number.isFinite);

function checkedRegion(mesh, faces) {
  const region = new Set(faces);
  for (const face of region) if (!mesh.faces.has(face)) throw new RangeError('Unknown region face');
  return region;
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
  for (const edge of selected) {
    const endpoints = mesh.edges.get(edge);
    if (!endpoints) throw new RangeError('Unknown selected edge');
    for (const vertex of endpoints) {
      if (copies.has(vertex)) continue;
      const copy = mesh.addVert(mesh.verts.get(vertex).map((x, axis) => x + offset[axis]));
      copyVertexGroupWeights(mesh, vertex, copy);
      copies.set(vertex, copy);
      next.verts.add(copy);
    }
  }
  for (const edge of selected) {
    let [a, b] = mesh.edges.get(edge);
    const adjacentFaces = [...mesh.facesOfEdge(edge)].sort((x, y) => x - y);
    if (adjacentFaces.length) {
      const cycle = mesh.faces.get(adjacentFaces[0]);
      const index = cycle.findIndex((vertex, i) => mesh.edgeBetween(vertex, cycle[(i + 1) % cycle.length]) === edge);
      a = cycle[index];
      b = cycle[(index + 1) % cycle.length];
    }
    next.edges.add(mesh.addEdge(copies.get(a), copies.get(b)));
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
    mesh.addFace([a, b, copies.get(b), copies.get(a)], material, face);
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

function extrudeFaceRegion(base, faces, offsetForVertex) {
  const mesh = copyMesh(base);
  const region = checkedRegion(mesh, faces);
  if (!region.size) return mesh;
  const copies = new Map();
  const regionEdges = new Map();
  const selection = { verts: new Set(), edges: new Set(), faces: new Set() };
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
  const hasBoundary = [...regionEdges.values()].some(Boolean);
  if (hasBoundary) for (const face of region) mesh.removeFace(face);
  for (const [edge, boundary] of regionEdges) {
    if (boundary) {
      const [a, b, material] = boundary;
      mesh.addFace([a, b, copies.get(b), copies.get(a)], material, [...region].find(f => base.faces.get(f).includes(a) && base.faces.get(f).includes(b)));
    } else if (hasBoundary && !mesh.facesOfEdge(edge).size) {
      mesh.removeEdge(edge);
    }
  }
  if (hasBoundary) for (const vertex of copies.keys()) {
    if (!mesh.vertexEdges.get(vertex).size) mesh.removeVert(vertex);
  }
  mesh.selection = selection;
  return mesh;
}

// Return a new mesh. Face IDs and the translation are relative to the base mesh
// (offset is a vector in local Blender coordinates).
export function extrudeRegion(baseMesh, { faces = baseMesh.selection.faces, offset }) {
  if (!validVector(offset)) throw new RangeError('Invalid offset');
  return extrudeFaceRegion(baseMesh, faces, () => offset);
}

export function extrudeRegionShrinkFatten(base, {
  faces = base.selection.faces, value = 0, useEvenOffset = false,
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
  });
}

// Adjust Last Operation evaluates the same operator on its saved pre-operation mesh.
export const redo = extrudeRegion;
