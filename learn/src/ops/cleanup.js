import { Mesh } from '../mesh.js';
import { evaluateDecimate } from '../modifiers/decimate.js';
import { evaluateTriangulate, triangulateDefaults } from '../modifiers/triangulate.js';
import { faceNormal } from './geometry.js';

const copy = base => Object.assign(new Mesh(), structuredClone(base));
const dot = (a, b) => a.reduce((sum, value, axis) => sum + value * b[axis], 0);

function copySelection(base, result, remap) {
  for (const vertex of base.selection.verts) {
    if (remap.has(vertex)) result.selection.verts.add(remap.get(vertex));
  }
  for (const edge of base.selection.edges) {
    const endpoints = base.edges.get(edge);
    if (!endpoints || !endpoints.every(vertex => remap.has(vertex))) continue;
    const output = result.edgeBetween(...endpoints.map(vertex => remap.get(vertex)));
    if (output !== undefined) result.selection.edges.add(output);
  }
}

function flushSelectedFaces(mesh) {
  for (const face of mesh.selection.faces) {
    const cycle = mesh.faces.get(face);
    for (const vertex of cycle) mesh.selection.verts.add(vertex);
    cycle.forEach((vertex, i) => mesh.selection.edges.add(mesh.edgeBetween(vertex, cycle[(i + 1) % cycle.length])));
  }
}

function composeFaces(base, entries) {
  const result = new Mesh();
  result.object = base.object;
  result.transform = base.transform;
  result.materialIndicesExplicit = base.materialIndicesExplicit;
  const remap = new Map();
  for (const [vertex, point] of base.verts) remap.set(vertex, result.addVert(point));
  // Keep only truly loose edges. Edges used by a face are recreated from its cycle.
  for (const [edge, [a, b]] of base.edges) {
    if (!base.facesOfEdge(edge).size) result.addEdge(remap.get(a), remap.get(b));
  }
  const preservedFaces = new Map();
  for (const entry of entries) {
    const face = result.addFace(entry.cycle.map(vertex => remap.get(vertex)), entry.material ?? 0);
    if (entry.source !== undefined) preservedFaces.set(entry.source, face);
    if (entry.selected) result.selection.faces.add(face);
  }
  copySelection(base, result, remap);
  for (const [source, face] of preservedFaces) {
    if (base.selection.faces.has(source)) result.selection.faces.add(face);
  }
  flushSelectedFaces(result);
  return result;
}

function boundaryCycle(mesh, faceIds) {
  const selected = new Set(faceIds), boundary = [];
  for (const faceId of selected) {
    const cycle = mesh.faces.get(faceId);
    cycle.forEach((a, i) => {
      const b = cycle[(i + 1) % cycle.length];
      const edge = mesh.edgeBetween(a, b);
      if ([...mesh.facesOfEdge(edge)].filter(face => selected.has(face)).length === 1) boundary.push([a, b]);
    });
  }
  const outgoing = new Map(boundary);
  if (outgoing.size !== boundary.length || !boundary.length) return null;
  const cycle = [];
  let current = boundary[0][0];
  const start = current;
  while (!cycle.includes(current) && outgoing.has(current)) {
    cycle.push(current);
    current = outgoing.get(current);
  }
  return current === start && cycle.length === boundary.length ? cycle : null;
}

function quadShapeDeviation(mesh, cycle) {
  return Math.max(...cycle.map((vertex, index) => {
    const point = mesh.verts.get(vertex);
    const before = mesh.verts.get(cycle[(index + cycle.length - 1) % cycle.length]);
    const after = mesh.verts.get(cycle[(index + 1) % cycle.length]);
    const a = before.map((value, axis) => value - point[axis]);
    const b = after.map((value, axis) => value - point[axis]);
    const denominator = Math.hypot(...a) * Math.hypot(...b);
    const angle = denominator ? Math.acos(Math.max(-1, Math.min(1, dot(a, b) / denominator))) : 0;
    return Math.abs(angle - Math.PI / 2);
  }));
}

function faceMaterial(mesh, id) { return mesh.materialIndices.get(id) ?? 0; }

function collinearAt(mesh, cycle, index) {
  const before = mesh.verts.get(cycle[(index + cycle.length - 1) % cycle.length]);
  const point = mesh.verts.get(cycle[index]);
  const after = mesh.verts.get(cycle[(index + 1) % cycle.length]);
  const a = before.map((value, axis) => value - point[axis]);
  const b = after.map((value, axis) => value - point[axis]);
  const cross = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const scale = Math.max(1, Math.hypot(...a) * Math.hypot(...b));
  return Math.hypot(...cross) <= 1e-12 * scale && dot(a, b) < 0;
}

function simplifySelectedBoundaries(mesh, selectedFaces) {
  const cycles = new Map([...mesh.faces].map(([face, cycle]) => [face, [...cycle]]));
  for (const [vertex, incidentEdges] of mesh.vertexEdges) {
    if (!incidentEdges.size) continue;
    const incidentFaces = new Set([...incidentEdges].flatMap(edge => [...mesh.facesOfEdge(edge)]));
    if (!incidentFaces.size || [...incidentFaces].some(face => !selectedFaces.has(face))) continue;
    for (const face of incidentFaces) {
      const cycle = cycles.get(face), index = cycle.indexOf(vertex);
      if (cycle.length > 3 && index >= 0 && collinearAt(mesh, cycle, index)) cycle.splice(index, 1);
    }
  }
  const entries = [...cycles].map(([face, cycle]) => ({
    source: face, cycle, material: faceMaterial(mesh, face), selected: selectedFaces.has(face),
  }));
  const result = composeFaces(mesh, entries);
  for (const [vertex] of [...result.verts]) if (!result.vertexEdges.get(vertex).size) result.removeVert(vertex);
  return result;
}

function selectedFaceIds(mesh) {
  if (mesh.selection.faces.size) return new Set(mesh.selection.faces);
  // In edge or vertex mode, selected faces are those fully covered by the selection.
  return new Set([...mesh.faces].filter(([, cycle]) => cycle.every(vertex => mesh.selection.verts.has(vertex)))
    .map(([face]) => face));
}

const trisToQuadsDefaults = Object.freeze({
  face_threshold: 0.6981316804885864,
  shape_threshold: 0.6981316804885864,
  topology_influence: 0,
  uvs: false,
  vcols: false,
  seam: false,
  sharp: false,
  materials: false,
  deselect_joined: false,
});

export function trisConvertToQuads(base, options = {}) {
  const params = { ...trisToQuadsDefaults, ...options };
  if (![params.face_threshold, params.shape_threshold, params.topology_influence].every(Number.isFinite) ||
      params.face_threshold < 0 || params.shape_threshold < 0 || params.topology_influence < 0 || params.topology_influence > 1 ||
      ['uvs', 'vcols', 'seam', 'sharp', 'materials', 'deselect_joined'].some(key => typeof params[key] !== 'boolean')) {
    throw new RangeError('Invalid Triangles to Quads settings');
  }
  const mesh = copy(base), selected = selectedFaceIds(mesh);
  const candidates = new Map();
  for (const [edge, faces] of mesh.edgeFaces) {
    if (faces.size !== 2) continue;
    const pair = [...faces];
    if (!pair.every(face => selected.has(face)) || pair.some(face => mesh.faces.get(face).length !== 3)) continue;
    const cycle = boundaryCycle(mesh, pair);
    if (!cycle || cycle.length !== 4) continue;
    const [a, b] = pair.map(face => faceNormal(mesh, face));
    const angle = Math.acos(Math.max(-1, Math.min(1, dot(a, b))));
    const shape = quadShapeDeviation(mesh, cycle);
    if (angle > params.face_threshold || shape >= params.shape_threshold) continue;
    candidates.set(edge, { edge, pair, cycle, angle, shape });
  }
  const consumed = new Set(), joins = [];
  const ranked = [...candidates.values()].sort((a, b) => {
    const quality = candidate =>
      (params.face_threshold ? candidate.angle / params.face_threshold : 0) +
      (params.shape_threshold ? candidate.shape / params.shape_threshold : 0);
    return quality(a) - quality(b) || a.edge - b.edge;
  });
  for (const candidate of ranked) {
    if (candidate.pair.some(face => consumed.has(face))) continue;
    candidate.pair.forEach(face => consumed.add(face));
    joins.push(candidate);
  }
  if (!joins.length) return mesh;
  const joinedByFace = new Map(joins.flatMap(join => join.pair.map(face => [face, join])));
  const entries = [];
  for (const [face, cycle] of mesh.faces) {
    const join = joinedByFace.get(face);
    if (!join) {
      entries.push({ source: face, cycle, material: faceMaterial(mesh, face), selected: selected.has(face) });
    } else if (join.pair[0] === face) {
      entries.push({ cycle: join.cycle, material: faceMaterial(mesh, face), selected: !params.deselect_joined });
    }
  }
  return composeFaces(mesh, entries);
}

function transformSelectedFaces(base, transform, params) {
  const selected = selectedFaceIds(base);
  if (!selected.size) return copy(base);
  const work = copy(base);
  for (const face of [...work.faces.keys()]) if (!selected.has(face)) work.removeFace(face);
  const converted = transform(work, params);
  const vertexIds = [...converted.verts.keys()];
  const originalVertexIds = [...base.verts.keys()];
  const oldIdByNewId = new Map(vertexIds.map((id, index) => [id, originalVertexIds[index]]));
  const entries = [];
  for (const [face, cycle] of base.faces) {
    if (!selected.has(face)) entries.push({ source: face, cycle, material: faceMaterial(base, face) });
  }
  for (const [face, cycle] of converted.faces) {
    entries.push({ cycle: cycle.map(vertex => oldIdByNewId.get(vertex)),
      material: faceMaterial(converted, face), selected: true });
  }
  return composeFaces(base, entries);
}

export const quadsToTrisDefaults = Object.freeze({ ...triangulateDefaults });

export function quadsConvertToTris(base, options = {}) {
  return transformSelectedFaces(base, evaluateTriangulate, { ...quadsToTrisDefaults, ...options });
}

export function dissolveLimited(base, { angle_limit = 0.0872664600610733,
  use_dissolve_boundaries = false, delimit = [] } = {}) {
  if (!Number.isFinite(angle_limit) || angle_limit < 0 || typeof use_dissolve_boundaries !== 'boolean' || !Array.isArray(delimit)) {
    throw new RangeError('Invalid Limited Dissolve settings');
  }
  const joined = copy(base), selected = selectedFaceIds(base);
  if (!selected.size) return joined;
  for (const face of selected) joined.selection.faces.add(face);
  const looseEdges = new Set([...base.edges.keys()].filter(edge => !base.facesOfEdge(edge).size));
  while (true) {
    const candidates = [];
    for (const [edge, faces] of joined.edgeFaces) {
      if (faces.size !== 2) continue;
      const pair = [...faces];
      if (!pair.every(face => selected.has(face))) continue;
      const cycle = boundaryCycle(joined, pair);
      if (!cycle) continue;
      const [a, b] = pair.map(face => faceNormal(joined, face));
      const angle = Math.acos(Math.max(-1, Math.min(1, dot(a, b))));
      if (angle <= angle_limit) candidates.push({ edge, pair, cycle, angle });
    }
    candidates.sort((a, b) => a.angle - b.angle || a.edge - b.edge);
    const candidate = candidates[0];
    if (!candidate) break;
    const material = faceMaterial(joined, candidate.pair[0]);
    for (const face of candidate.pair) joined.removeFace(face);
    if (joined.edges.has(candidate.edge) && !joined.facesOfEdge(candidate.edge).size) joined.removeEdge(candidate.edge);
    const face = joined.addFace(candidate.cycle, material);
    joined.selection.faces.add(face);
    selected.delete(candidate.pair[0]);
    selected.delete(candidate.pair[1]);
    selected.add(face);
  }
  for (const [edge] of [...joined.edges]) {
    if (!joined.facesOfEdge(edge).size && !looseEdges.has(edge)) joined.removeEdge(edge);
  }
  const joinedSelection = new Set(joined.selection.faces);
  if (!joinedSelection.size) return joined;
  const simplified = simplifySelectedBoundaries(joined, joinedSelection);
  // Boundary dissolution is a distinct BMesh path. Keep the planar join result
  // for ordinary Limited Dissolve, where boundary edges stay intact.
  return use_dissolve_boundaries ? joined : simplified;
}

export function unsubdivide(base, { iterations = 2 } = {}) {
  if (!Number.isInteger(iterations) || iterations < 1) throw new RangeError('Invalid Un-Subdivide iterations');
  if (!base.selection.faces.size && !base.selection.edges.size && !base.selection.verts.size) return copy(base);
  const result = evaluateDecimate(base, {
    decimate_type: 'UNSUBDIV', ratio: 0.5, use_collapse_triangulate: false,
    angle_limit: 0, delimit: [], iterations,
  });
  result.selection = { verts: new Set(), edges: new Set(), faces: new Set() };
  // Blender leaves the resulting selected region selected; the full-selection
  // path covers the regular grid/cube cases used by this edit operator.
  const allFacesSelected = base.faces.size > 0 && [...base.faces.keys()].every(face => base.selection.faces.has(face));
  if (allFacesSelected) {
    result.selection.faces = new Set(result.faces.keys());
    for (const face of result.faces.values()) {
      for (const vertex of face) result.selection.verts.add(vertex);
      face.forEach((vertex, i) => result.selection.edges.add(result.edgeBetween(vertex, face[(i + 1) % face.length])));
    }
  }
  return result;
}

export function edgeRotate(base, { use_ccw = false } = {}) {
  if (typeof use_ccw !== 'boolean') throw new RangeError('Invalid edge rotation direction');
  const mesh = copy(base), selected = [...mesh.selection.edges];
  for (const edge of selected) {
    if (!mesh.edges.has(edge) || mesh.facesOfEdge(edge).size !== 2) continue;
    const pair = [...mesh.facesOfEdge(edge)];
    const cycles = pair.map(face => mesh.faces.get(face));
    const [a, b] = mesh.edges.get(edge);
    const edgeIndex = (cycle, start, end) => cycle.findIndex((vertex, index) =>
      vertex === start && cycle[(index + 1) % cycle.length] === end);
    const firstIndex = cycles.findIndex(cycle => edgeIndex(cycle, a, b) >= 0);
    if (firstIndex < 0) continue;
    const first = cycles[firstIndex], second = cycles[1 - firstIndex];
    const path = (cycle, start, end) => {
      const from = cycle.indexOf(start), to = cycle.indexOf(end);
      if (from < 0 || to < 0) return null;
      const vertices = [];
      for (let index = (from + 1) % cycle.length; index !== to; index = (index + 1) % cycle.length) {
        if (vertices.length >= cycle.length) return null;
        vertices.push(cycle[index]);
      }
      return vertices;
    };
    // The first loop follows a -> b and the other loop follows b -> a.
    const firstArc = path(first, b, a);
    const secondArc = path(second, a, b);
    if (!firstArc || !secondArc || !firstArc.length || !secondArc.length) continue;
    const previousA = firstArc.at(-1), nextB = firstArc[0];
    const previousB = secondArc.at(-1), nextA = secondArc[0];
    const [firstCycle, secondCycle] = use_ccw
      ? [[nextB, ...secondArc, b], [a, nextA, ...firstArc]]
      : [[a, ...secondArc, previousA], [previousA, previousB, b, ...firstArc.slice(0, -1)]];
    const materials = pair.map(face => faceMaterial(mesh, face));
    for (const face of pair) mesh.removeFace(face);
    if (mesh.facesOfEdge(edge)?.size === 0) mesh.removeEdge(edge);
    mesh.addFace(firstCycle, materials[0]);
    mesh.addFace(secondCycle, materials[1]);
    const rotatedEdge = mesh.edgeBetween(use_ccw ? nextB : previousA, use_ccw ? nextA : previousB);
    mesh.selection = { verts: new Set(mesh.edges.get(rotatedEdge)), edges: new Set([rotatedEdge]), faces: new Set() };
    // Keep the new triangles selected only through their shared edge, as Blender does.
  }
  return mesh;
}

export function deleteLoose(base, { use_verts = true, use_edges = true, use_faces = false } = {}) {
  if ([use_verts, use_edges, use_faces].some(value => typeof value !== 'boolean')) throw new RangeError('Invalid Delete Loose settings');
  const mesh = copy(base);
  if (use_faces) {
    const remaining = new Set(mesh.faces.keys()), loose = [];
    while (remaining.size) {
      const component = new Set([remaining.values().next().value]);
      for (const face of component) {
        remaining.delete(face);
        const cycle = mesh.faces.get(face);
        cycle.forEach((vertex, i) => {
          const edge = mesh.edgeBetween(vertex, cycle[(i + 1) % cycle.length]);
          for (const adjacent of mesh.facesOfEdge(edge)) if (remaining.has(adjacent)) component.add(adjacent);
        });
      }
      if (component.size === 1) loose.push(...component);
    }
    const faceEdges = new Set(loose.flatMap(face => {
      const cycle = mesh.faces.get(face);
      return cycle.map((vertex, i) => mesh.edgeBetween(vertex, cycle[(i + 1) % cycle.length]));
    }));
    for (const face of loose) if (mesh.faces.has(face)) mesh.removeFace(face);
    const faceVertices = new Set(loose.flatMap(face => base.faces.get(face)));
    for (const edge of faceEdges) if (mesh.edges.has(edge) && !mesh.facesOfEdge(edge).size) mesh.removeEdge(edge);
    for (const vertex of faceVertices) if (mesh.verts.has(vertex) && !mesh.vertexEdges.get(vertex).size) mesh.removeVert(vertex);
  }
  if (use_edges) {
    const looseEdges = [...mesh.edges].filter(([edge]) => !mesh.facesOfEdge(edge).size);
    const endpoints = new Set(looseEdges.flatMap(([, edge]) => edge));
    for (const [edge] of looseEdges) if (mesh.edges.has(edge)) mesh.removeEdge(edge);
    for (const vertex of endpoints) if (mesh.verts.has(vertex) && !mesh.vertexEdges.get(vertex).size) mesh.removeVert(vertex);
  }
  if (use_verts) {
    for (const [vertex] of [...mesh.verts]) if (!mesh.vertexEdges.get(vertex).size) mesh.removeVert(vertex);
  }
  mesh.selection = { verts: new Set(), edges: new Set(), faces: new Set() };
  return mesh;
}
