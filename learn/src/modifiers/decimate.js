import { Mesh } from '../mesh.js';
import { evaluateTriangulate } from './triangulate.js';
import { cross, faceNormal, unit } from '../ops/geometry.js';

export const decimateDefaults = Object.freeze({
  decimate_type: 'COLLAPSE',
  ratio: 0.5,
  use_collapse_triangulate: false,
  angle_limit: Math.PI / 36,
  delimit: [],
  iterations: 2,
});

const dot = (a, b) => a.reduce((sum, value, axis) => sum + value * b[axis], 0);
const subtract = (a, b) => a.map((value, axis) => value - b[axis]);

const f32 = Math.fround;

const floatDifference = (a, b) => a.map((x, i) => f32(x - b[i]));
const floatDot = (a, b) => a.reduce((sum, x, i) => f32(sum + f32(x * b[i])), 0);
const floatCross = (a, b) => a.map((_, i) => {
  const j = (i + 1) % 3, k = (i + 2) % 3;
  return f32(f32(a[j] * b[k]) - f32(a[k] * b[j]));
});

function collapseFaceNormal(mesh, face) {
  const corners = mesh.faces.get(face);
  if (corners.length > 4) return faceNormal(mesh, face).map(f32);
  const [a, b, c, d] = corners.map(v => mesh.verts.get(v));
  const n = d ? floatCross(floatDifference(a, c), floatDifference(b, d))
    : floatCross(floatDifference(a, b), floatDifference(b, c));
  const length = f32(Math.sqrt(floatDot(n, n)));
  return n.map(x => length ? f32(x * f32(1 / length)) : 0);
}

function facePlane(mesh, faceId, normal) {
  const triangle = mesh.faces.get(faceId);
  const center = normal.map((_, axis) =>
    f32(triangle.reduce((sum, v) => f32(sum + mesh.verts.get(v)[axis]), 0) * f32(1 / 3)));
  return [...normal, -dot(normal, center)];
}

function quadricAdd(quadric, plane, weight) {
  for (let row = 0; row < 4; row++) {
    for (let column = 0; column < 4; column++) quadric[row][column] += weight * plane[row] * plane[column];
  }
}

function quadricCost(quadric, point) {
  const vector = [...point, 1];
  let cost = 0;
  for (let row = 0; row < 4; row++) {
    for (let column = 0; column < 4; column++) cost += vector[row] * quadric[row][column] * vector[column];
  }
  return cost;
}

function solve3(matrix, right) {
  const [a, b, c] = matrix;
  const bc = cross(b, c), ca = cross(c, a), ab = cross(a, b);
  const determinant = dot(a, bc);
  if (Math.abs(determinant) < 1e-8) return null;
  return a.map((_, i) => (bc[i] * right[0] + ca[i] * right[1] + ab[i] * right[2]) / determinant);
}

function collapseQuadrics(mesh, faceNormals) {
  const quadrics = new Map([...mesh.verts.keys()].map(vertex => [vertex, Array.from({ length: 4 }, () => [0, 0, 0, 0])]));
  for (const face of mesh.faces.keys()) {
    const plane = facePlane(mesh, face, faceNormals.get(face));
    for (const vertex of mesh.faces.get(face)) quadricAdd(quadrics.get(vertex), plane, 1);
  }
  for (const [edge, [a, b]] of mesh.edges) {
    const faces = mesh.facesOfEdge(edge);
    if (faces.size !== 1) continue;
    const face = faces.values().next().value;
    const direction = floatDifference(mesh.verts.get(b), mesh.verts.get(a));
    const perpendicular = floatCross(direction, faceNormals.get(face));
    if (Math.hypot(...perpendicular) <= 2 ** -23) continue;
    const normal = unit(perpendicular);
    const point = mesh.verts.get(a).map((v, i) => f32((v + mesh.verts.get(b)[i]) / 2));
    const plane = [...normal, -dot(normal, point)];
    quadricAdd(quadrics.get(a), plane, 100);
    quadricAdd(quadrics.get(b), plane, 100);
  }
  return quadrics;
}

function sumQuadrics(a, b) {
  return a.map((row, i) => row.map((value, j) => value + b[i][j]));
}

function collapseCandidate(mesh, a, b, quadrics, normals) {
  const qa = quadrics.get(a), qb = quadrics.get(b);
  const combined = sumQuadrics(qa, qb);
  const optimum = solve3(combined.slice(0, 3).map(row => row.slice(0, 3)), combined.slice(0, 3).map(row => -row[3]));
  const pa = mesh.verts.get(a), pb = mesh.verts.get(b);
  const point = optimum ?? pa.map((v, i) => (v + pb[i]) / 2);
  let cost = Math.abs(f32(quadricCost(qa, point) + quadricCost(qb, point)));
  // Unweighted, non-symmetric path. On planar patches QEM alone can't rank edges.
  if (cost < 1e-12) {
    const direction = floatDifference(pa, pb);
    const alignment = Math.abs(floatDot(normals.get(a), normals.get(b)));
    cost = f32(-alignment / Math.max(floatDot(direction, direction), 2 ** -23)) - cost;
  }
  return { a, b, point: point.map(f32), cost: f32(cost) };
}

// BLI_heap compares float keys alone. An insertion rises past equal parents,
// while sinking selects a child only on strict improvement.
class EdgeHeap {
  nodes = [];
  byEdge = new Map();

  swap(i, j) {
    const nodes = this.nodes;
    [nodes[i], nodes[j]] = [nodes[j], nodes[i]];
    nodes[i].index = i;
    nodes[j].index = j;
  }

  rise(i) {
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.nodes[parent].cost < this.nodes[i].cost) break;
      this.swap(i, parent);
      i = parent;
    }
  }

  sink(i) {
    while (2 * i + 1 < this.nodes.length) {
      const left = 2 * i + 1, right = left + 1;
      let best = this.nodes[left].cost < this.nodes[i].cost ? left : i;
      if (right < this.nodes.length && this.nodes[right].cost < this.nodes[best].cost) best = right;
      if (best === i) break;
      this.swap(i, best);
      i = best;
    }
  }

  set(edge, candidate) {
    const node = this.byEdge.get(edge);
    if (node) {
      const previous = node.cost;
      Object.assign(node, candidate);
      if (candidate.cost < previous) this.rise(node.index);
      if (candidate.cost > previous) this.sink(node.index);
    } else {
      const index = this.nodes.length;
      const added = { edge, index, ...candidate };
      this.nodes.push(added);
      this.byEdge.set(edge, added);
      this.rise(index);
    }
  }

  remove(edge) {
    const node = this.byEdge.get(edge);
    if (!node) return;
    while (node.index) this.swap(node.index, (node.index - 1) >> 1);
    this.swap(0, this.nodes.length - 1);
    this.nodes.pop();
    this.byEdge.delete(edge);
    this.sink(0);
  }
}

function incidentFaces(mesh, vertex) {
  return new Set([...mesh.vertexEdges.get(vertex)].flatMap(e => [...mesh.facesOfEdge(e)]));
}

function collapseIsValid(mesh, { edge, a, b, point }) {
  const opposites = new Set([...mesh.facesOfEdge(edge)].map(f => mesh.faces.get(f).find(v => v !== a && v !== b)));
  for (const e of mesh.vertexEdges.get(b)) {
    const neighbor = mesh.edges.get(e).find(v => v !== b);
    if (mesh.edgeBetween(a, neighbor) !== undefined && !opposites.has(neighbor)) return false;
  }
  for (const vertex of [a, b]) {
    for (const f of incidentFaces(mesh, vertex)) {
      if (mesh.facesOfEdge(edge).has(f)) continue;
      const [u, v] = mesh.faces.get(f).filter(id => id !== vertex).map(id => mesh.verts.get(id));
      const base = subtract(u, v);
      const oldNormal = cross(base, subtract(mesh.verts.get(vertex), v));
      const newNormal = cross(base, subtract(point, v));
      if (dot(oldNormal, newNormal) <= 0.01 * (dot(oldNormal, oldNormal) + dot(newNormal, newNormal))) return false;
    }
  }
  return true;
}

function rejoin(mesh, origins) {
  for (const [edge, faces] of mesh.edgeFaces) {
    if (faces.size !== 2) continue;
    const [f, g] = faces;
    if (origins.get(f) !== origins.get(g)) continue;
    const first = mesh.faces.get(f), second = mesh.faces.get(g);
    const path = cycle => {
      const start = cycle.findIndex((v, i) => mesh.edgeBetween(cycle.at(i - 1), v) === edge);
      return [...cycle.slice(start), ...cycle.slice(0, start)];
    };
    const left = path(first), right = path(second);
    if (left[0] !== right.at(-1)) continue;
    const joined = [...left, ...right.slice(1, -1)];
    if (new Set(joined).size !== joined.length) continue;
    if (joined.length === 4) {
      const [p, q, r, s] = joined.map(id => mesh.verts.get(id));
      const diagonal = subtract(r, p), other = subtract(s, q);
      const side = (axis, x, y) => dot(cross(axis, x), cross(axis, y)) < 0;
      if (!side(diagonal, subtract(q, p), subtract(s, p)) || !side(other, subtract(p, q), subtract(r, q))) continue;
    }
    const material = mesh.materialIndices.get(f);
    mesh.removeFace(f);
    mesh.removeFace(g);
    mesh.removeEdge(edge);
    origins.set(mesh.addFace(joined, material), origins.get(f));
  }
}

function prepareCollapse(input) {
  const mesh = evaluateTriangulate(input, { quad_method: 'BEAUTY', ngon_method: 'BEAUTY', min_vertices: 4 });
  mesh.materialIndicesExplicit = input.materialIndicesExplicit;
  const dense = new Map([...input.verts.keys()].map((id, i) => [id, i]));
  const normals = new Map([...mesh.verts.keys()].map(id => [id, [0, 0, 0]]));
  const faceNormals = new Map(), origins = new Map();
  let triangle = 0;
  for (const [face, cycle] of input.faces) {
    const originalNormal = collapseFaceNormal(input, face);
    cycle.forEach((id, i) => {
      const p = input.verts.get(id);
      const before = unit(subtract(input.verts.get(cycle.at(i - 1)), p));
      const after = unit(subtract(input.verts.get(cycle[(i + 1) % cycle.length]), p));
      const angle = Math.acos(Math.max(-1, Math.min(1, dot(before, after))));
      const normal = normals.get(dense.get(id));
      originalNormal.forEach((n, axis) => { normal[axis] += n * angle; });
    });
    // BM_face_triangulate reuses the BMFace for the last triangle. Decimate
    // refreshes normals only on the newly allocated faces, before building Q.
    const last = triangle + cycle.length - 3;
    for (; triangle <= last; triangle++) {
      const corners = mesh.faces.get(triangle);
      const retained = cycle.length === 4
        ? corners.includes(dense.get(cycle[0])) && corners.includes(dense.get(cycle[3]))
        : triangle === last;
      // BMesh starts the retained alternate-diagonal triangle at corner 1.
      if (retained && cycle.length === 4 && corners[1] === dense.get(cycle[1])) {
        corners.push(corners.shift());
      }
      faceNormals.set(triangle, retained ? originalNormal : collapseFaceNormal(mesh, triangle));
      origins.set(triangle, face);
    }
  }
  for (const [id, normal] of normals) normals.set(id, unit(normal));
  return { mesh, origins, normals, faceNormals };
}

function decimateCollapse(input, ratio, triangulate) {
  ratio = f32(ratio);
  if (ratio === 1 || input.faces.size <= 3) return input;
  const { mesh, origins, normals, faceNormals } = prepareCollapse(input);
  const quadrics = collapseQuadrics(mesh, faceNormals);
  // BMesh multiplies the triangle count by the RNA float before truncation.
  const target = Math.trunc(f32(f32(mesh.faces.size) * ratio));
  const heap = new EdgeHeap();
  const update = edge => {
    const count = mesh.facesOfEdge(edge).size;
    if (count === 1 || count === 2) heap.set(edge, collapseCandidate(mesh, ...mesh.edges.get(edge), quadrics, normals));
    else heap.remove(edge);
  };
  for (const edge of mesh.edges.keys()) update(edge);
  while (mesh.faces.size > target && heap.nodes.length) {
    const best = heap.nodes[0];
    if (best.cost === Infinity) break;
    heap.remove(best.edge);
    if (!collapseIsValid(mesh, best)) {
      heap.set(best.edge, { ...best, cost: Infinity });
      continue;
    }
    const { a, b, point } = best;
    const direction = subtract(mesh.verts.get(b), mesh.verts.get(a));
    const factor = direction.every(x => Math.abs(x) <= 2 ** -23) ? 0.5
      : dot(direction, subtract(point, mesh.verts.get(a))) / dot(direction, direction);
    normals.set(a, unit(normals.get(a).map((x, i) => (1 - factor) * x + factor * normals.get(b)[i])));
    const moved = [];
    for (const face of incidentFaces(mesh, b)) {
      const cycle = mesh.faces.get(face);
      if (!cycle.includes(a)) {
        moved.push({
          cycle: cycle.map(v => v === b ? a : v),
          material: mesh.materialIndices.get(face),
          origin: origins.get(face),
        });
      }
      mesh.removeFace(face);
    }
    for (const edge of [...mesh.vertexEdges.get(b)]) {
      const other = mesh.edges.get(edge).find(v => v !== b);
      heap.remove(edge);
      mesh.removeEdge(edge);
      if (other !== a) mesh.addEdge(a, other);
    }
    mesh.removeVert(b);
    mesh.verts.set(a, new Float64Array(point));
    quadrics.set(a, sumQuadrics(quadrics.get(a), quadrics.get(b)));
    for (const face of moved) origins.set(mesh.addFace(face.cycle, face.material), face.origin);
    for (const edge of mesh.vertexEdges.get(a)) update(edge);
    // A previously rejected opposite edge can become valid after this collapse.
    for (const face of incidentFaces(mesh, a)) {
      const edge = mesh.edgeBetween(...mesh.faces.get(face).filter(v => v !== a));
      if (heap.byEdge.get(edge)?.cost === Infinity) update(edge);
    }
  }
  if (!triangulate) rejoin(mesh, origins);

  // Downstream modifiers consume a densely indexed evaluated mesh.
  const result = new Mesh();
  result.object = input.object;
  result.transform = input.transform;
  result.materialIndicesExplicit = input.materialIndicesExplicit;
  const remap = new Map();
  for (const [id, point] of mesh.verts) remap.set(id, result.addVert(point));
  for (const [a, b] of mesh.edges.values()) result.addEdge(remap.get(a), remap.get(b));
  for (const [face, cycle] of mesh.faces) {
    result.addFace(cycle.map(id => remap.get(id)), mesh.materialIndices.get(face));
  }
  return result;
}

function floatUnit(vector) {
  const length = f32(Math.sqrt(floatDot(vector, vector)));
  return vector.map(x => length ? f32(x * f32(1 / length)) : 0);
}

function dissolveFaceNormal(mesh, face) {
  const cycle = mesh.faces.get(face);
  if (cycle.length <= 4) return collapseFaceNormal(mesh, face);
  const normal = [0, 0, 0];
  let prev = mesh.verts.get(cycle.at(-1));
  for (const vertex of cycle) {
    const point = mesh.verts.get(vertex);
    for (let axis = 0; axis < 3; axis++) {
      const j = (axis + 1) % 3, k = (axis + 2) % 3;
      const term = f32(f32(prev[j] - point[j]) * f32(prev[k] + point[k]));
      normal[axis] = f32(normal[axis] + term);
    }
    prev = point;
  }
  return floatUnit(normal);
}

// Blender measures normalized-vector angles from the chord near parallel normals.
function normalAngle(a, b) {
  const opposite = floatDot(a, b) < 0;
  const chord = a.map((x, i) => f32(opposite ? x + b[i] : x - b[i]));
  const halfChord = 0.5 * f32(Math.sqrt(floatDot(chord, chord)));
  const angle = 2 * f32(Math.asin(Math.min(1, halfChord)));
  return opposite ? f32(f32(Math.PI) - angle) : angle;
}

function cycleEdges(mesh, cycle) {
  return cycle.map((a, i) => mesh.edgeBetween(a, cycle[(i + 1) % cycle.length]));
}

function edgeDirection(mesh, face, a, b) {
  const cycle = mesh.faces.get(face);
  return cycle[(cycle.indexOf(a) + 1) % cycle.length] === b;
}

function isDelimiter(mesh, edge, delimit) {
  const [f, g] = mesh.facesOfEdge(edge);
  const [a, b] = mesh.edges.get(edge);
  if (delimit.includes('NORMAL') && edgeDirection(mesh, f, a, b) === edgeDirection(mesh, g, a, b)) return true;
  if (delimit.includes('MATERIAL') && (mesh.materialIndices.get(f) ?? 0) !== (mesh.materialIndices.get(g) ?? 0)) return true;
  if (delimit.includes('SEAM') && mesh.seams.has(edge)) return true;
  if (delimit.includes('SHARP') && mesh.sharpEdges.has(edge)) return true;
  if (delimit.includes('UV')) {
    for (const layer of mesh.uvLayers.values()) {
      for (const vertex of [a, b]) {
        const p = layer.get(f)?.[mesh.faces.get(f).indexOf(vertex)];
        const q = layer.get(g)?.[mesh.faces.get(g).indexOf(vertex)];
        if (p?.[0] !== q?.[0] || p?.[1] !== q?.[1]) return true;
      }
    }
  }
  return false;
}

// Keep the source loop with each outgoing boundary segment, including its UVs.
function joinPair(mesh, edge) {
  const faces = [...mesh.facesOfEdge(edge)];
  const [a, b] = mesh.edges.get(edge);
  const reverse = edgeDirection(mesh, faces[0], a, b) === edgeDirection(mesh, faces[1], a, b);
  const outgoing = new Map(), interior = new Set();
  for (const face of faces) {
    const cycle = mesh.faces.get(face);
    const step = reverse && face === faces[1] ? cycle.length - 1 : 1;
    for (let i = 0; i < cycle.length; i++) {
      const start = cycle[i], end = cycle[(i + step) % cycle.length];
      const id = mesh.edgeBetween(start, end);
      if (mesh.facesOfEdge(id).size === 2 && faces.every(f => mesh.facesOfEdge(id).has(f))) {
        interior.add(id);
      } else {
        if (outgoing.has(start)) return null;
        outgoing.set(start, { end, face, i });
      }
    }
  }
  const cycle = [], seen = new Set();
  const first = outgoing.keys().next().value;
  let vertex = first;
  while (outgoing.has(vertex) && !seen.has(vertex)) {
    cycle.push(vertex);
    seen.add(vertex);
    vertex = outgoing.get(vertex).end;
  }
  if (vertex !== first || cycle.length < 3 || cycle.length !== outgoing.size) return null;
  const loops = cycle.map(v => outgoing.get(v));
  const face = replaceFaces(mesh, faces, cycle, loops);
  for (const id of interior) {
    const endpoints = mesh.edges.get(id);
    mesh.removeEdge(id);
    for (const v of endpoints) if (!mesh.vertexEdges.get(v).size) mesh.removeVert(v);
  }
  return face;
}

function replaceFaces(mesh, faces, cycle, loops) {
  const material = mesh.materialIndices.get(faces[0]);
  const selected = faces.some(face => mesh.selection.faces.has(face));
  const layers = [mesh.uvSelection, mesh.uvPins, ...mesh.uvLayers.values(), ...[...mesh.colorAttributes.values()]
    .filter(layer => layer.domain === 'CORNER').map(layer => layer.data)];
  const data = layers.map(layer => loops.map(({ face, i }) => layer.get(face)?.[i]));
  for (const face of faces) mesh.removeFace(face);
  if (cycle.length < 3) return null;
  const face = mesh.addFace(cycle, material);
  layers.forEach((layer, i) => {
    if (data[i].every(value => value !== undefined)) layer.set(face, data[i]);
  });
  if (selected) mesh.selection.faces.add(face);
  return face;
}

function dissolveVertex(mesh, vertex) {
  const edges = [...mesh.vertexEdges.get(vertex)];
  const neighbors = edges.map(edge => mesh.edges.get(edge).find(v => v !== vertex));
  const selected = edges.some(edge => mesh.selection.edges.has(edge));
  for (const face of incidentFaces(mesh, vertex)) {
    const original = mesh.faces.get(face);
    const cycle = original.filter(v => v !== vertex);
    replaceFaces(mesh, [face], cycle, cycle.map(v => ({ face, i: original.indexOf(v) })));
  }
  for (const edge of edges) mesh.removeEdge(edge);
  mesh.removeVert(vertex);
  const edge = mesh.addEdge(...neighbors);
  if (selected) mesh.selection.edges.add(edge);
  return neighbors;
}

function dissolveVertices(mesh, vertices, limit, boundaries, delimit) {
  if (boundaries) {
    // BM_mesh_decimate_dissolve_ex walks the original vertex buffer once here.
    for (const v of vertices) if (mesh.vertexEdges.get(v)?.size === 2) dissolveVertex(mesh, v);
    return;
  }
  const heap = new EdgeHeap();
  function update(v) {
    const edges = [...mesh.vertexEdges.get(v)];
    let cost = Infinity;
    if (edges.length === 2) {
      const directions = edges.map(edge => {
        const other = mesh.edges.get(edge).find(id => id !== v);
        return floatUnit(floatDifference(mesh.verts.get(other), mesh.verts.get(v)));
      });
      cost = f32(f32(Math.PI) - normalAngle(...directions));
      if (mesh.facesOfEdge(edges[0]).size === 2 && !edges.some(e => isDelimiter(mesh, e, delimit))) {
        const normals = [...mesh.facesOfEdge(edges[0])].map(f => dissolveFaceNormal(mesh, f));
        const scale = f32(2 / Math.PI);
        cost = f32(f32(cost * scale) * f32(normalAngle(...normals) * scale)) * f32(Math.PI / 2);
      }
    }
    heap.set(v, { cost: f32(cost) });
  }
  for (const v of vertices) if (mesh.verts.has(v)) update(v);
  while (heap.nodes.length && heap.nodes[0].cost < limit) {
    const v = heap.nodes[0].edge;
    heap.remove(v);
    for (const other of dissolveVertex(mesh, v)) if (heap.byEdge.has(other)) update(other);
  }
}

export function joinFaces(input, angleLimit, selectedFaces, { selectedOnly = false, use_dissolve_boundaries = false, delimit = [] } = {}) {
  const mesh = input.copy(), heap = new EdgeHeap();
  const region = selectedFaces === undefined ? null : new Set(selectedFaces);
  const selection = selectedOnly || region ? mesh.selection : null;
  if (region) selection.faces = region;
  if (selection) {
    for (const face of selection.faces) {
      const cycle = mesh.faces.get(face);
      for (const v of cycle) selection.verts.add(v);
      for (const edge of cycleEdges(mesh, cycle)) selection.edges.add(edge);
    }
    if (!selection.edges.size) {
      for (const [id, ends] of mesh.edges) if (ends.every(v => selection.verts.has(v))) selection.edges.add(id);
    }
  }
  const normals = new Map([...mesh.faces.keys()].map(f => [f, dissolveFaceNormal(mesh, f)]));
  function update(edge) {
    const faces = mesh.facesOfEdge(edge);
    let cost = Infinity;
    if (faces?.size === 2 && !isDelimiter(mesh, edge, delimit)) {
      const [f, g] = faces, [a, b] = mesh.edges.get(edge);
      const contiguous = edgeDirection(mesh, f, a, b) !== edgeDirection(mesh, g, a, b);
      cost = floatDot(normals.get(f), normals.get(g)) * (contiguous ? -1 : 1);
    }
    heap.set(edge, { cost });
  }
  // All input edges occupy heap slots, even when their current cost is infinite.
  // The Blender heap compares signed float dot products, including ties.
  for (const edge of mesh.edges.keys()) {
    if (selection && !selection.edges.has(edge)) continue;
    if (region && ![...mesh.facesOfEdge(edge)].every(f => region.has(f))) continue;
    update(edge);
  }
  const limit = f32(angleLimit), threshold = -f32(Math.cos(limit));
  while (heap.nodes.length && heap.nodes[0].cost < threshold) {
    const edge = heap.nodes[0].edge;
    const face = mesh.facesOfEdge(edge)?.size === 2 ? joinPair(mesh, edge) : null;
    if (face === null) {
      heap.set(edge, { cost: Infinity });
      continue;
    }
    heap.remove(edge);
    normals.set(face, dissolveFaceNormal(mesh, face));
    for (const id of cycleEdges(mesh, mesh.faces.get(face))) if (heap.byEdge.has(id)) update(id);
  }
  const vertices = [...input.verts.keys()].filter(v => !selection || selection.verts.has(v));
  dissolveVertices(mesh, vertices, limit, use_dissolve_boundaries, delimit);
  return mesh;
}

export function unsubdivideOnce(mesh) {
  const quadOrBoundaryMesh = [...mesh.faces.values()].some(face => face.length === 4) &&
    [...mesh.faces.values()].every(face => face.length === 3 || face.length === 4);
  if (quadOrBoundaryMesh) {
    const colors = new Map();
    let bipartite = true;
    const quadEdges = new Set([...mesh.faces].filter(([, face]) => face.length === 4)
      .flatMap(([, face]) => face.map((vertex, index) => mesh.edgeBetween(vertex, face[(index + 1) % face.length]))));
    for (const root of mesh.verts.keys()) {
      if (colors.has(root) || ![...(mesh.vertexEdges.get(root) ?? [])].some(edge => quadEdges.has(edge))) continue;
      colors.set(root, 0);
      const queue = [root];
      while (queue.length && bipartite) {
        const vertex = queue.shift();
        for (const edge of mesh.vertexEdges.get(vertex)) {
          if (!quadEdges.has(edge)) continue;
          const [a, b] = mesh.edges.get(edge);
          const other = a === vertex ? b : a;
          const color = 1 - colors.get(vertex);
          if (colors.has(other)) {
            if (colors.get(other) !== color) { bipartite = false; break; }
          } else {
            colors.set(other, color);
            queue.push(other);
          }
        }
      }
    }
    for (const face of mesh.faces.values()) {
      if (face.length !== 4) continue;
      if (face.some((vertex, index) => colors.get(vertex) === colors.get(face[(index + 1) % face.length]))) {
        bipartite = false;
        break;
      }
    }
    const root = mesh.verts.keys().next().value;
    const keepColor = colors.get(root) ?? 0;
    const kept = new Set([...mesh.verts.keys()].filter(vertex =>
      !colors.has(vertex) || colors.get(vertex) === keepColor));
    const hasClosedRemovableRing = [...mesh.verts.keys()].some(vertex => {
      if (!colors.has(vertex) || colors.get(vertex) === keepColor) return false;
      const links = new Map(), incoming = new Set();
      const incidentFaces = new Set([...(mesh.vertexEdges.get(vertex) ?? [])]
        .flatMap(edge => [...mesh.facesOfEdge(edge)]));
      if (incidentFaces.size < 3 || [...incidentFaces].some(face => mesh.faces.get(face).length !== 4)) return false;
      for (const faceId of incidentFaces) {
        const face = mesh.faces.get(faceId), index = face.indexOf(vertex);
        const before = face[(index + face.length - 1) % face.length];
        const after = face[(index + 1) % face.length];
        if (!kept.has(before) || !kept.has(after)) return false;
        links.set(after, before);
        incoming.add(before);
      }
      if (links.size !== incidentFaces.size || incoming.size !== links.size ||
          [...links.values()].some(next => !links.has(next))) return false;
      const start = links.keys().next().value, seen = new Set();
      let current = start;
      while (links.has(current) && !seen.has(current)) {
        seen.add(current);
        current = links.get(current);
      }
      return current === start && seen.size === links.size;
    });
    if (bipartite && hasClosedRemovableRing) {
      const result = new Mesh();
      result.object = mesh.object;
      result.transform = mesh.transform;
      result.materialIndicesExplicit = mesh.materialIndicesExplicit;
      const remap = new Map();
      for (const [vertex, point] of mesh.verts) if (kept.has(vertex)) remap.set(vertex, result.addVert(point));

      for (const vertex of mesh.verts.keys()) {
        if (kept.has(vertex)) continue;
        const links = new Map(), incoming = new Set(), materials = [];
        const incidentFaces = new Set([...(mesh.vertexEdges.get(vertex) ?? [])]
          .flatMap(edge => [...mesh.facesOfEdge(edge)]));
        for (const faceId of incidentFaces) {
          const face = mesh.faces.get(faceId), index = face.indexOf(vertex);
          if (index < 0 || face.length < 3) continue;
          const before = face[(index + face.length - 1) % face.length];
          const after = face[(index + 1) % face.length];
          if (!kept.has(before) || !kept.has(after)) continue;
          links.set(after, before);
          incoming.add(before);
          materials.push(mesh.materialIndices.get(faceId) ?? 0);
        }
        if (links.size < 2) continue;
        const openStarts = [...links.keys()].filter(start => !incoming.has(start));
        const start = openStarts[0] ?? links.keys().next().value;
        const ring = [], seen = new Set();
        let current = start;
        while (links.has(current) && !seen.has(current)) {
          ring.push(current);
          seen.add(current);
          current = links.get(current);
        }
        if (current === start && ring.length > 2) {
          // The closing link is represented by the cycle's implicit final edge.
        } else {
          if (!openStarts.length) continue;
          if (!seen.has(current)) ring.push(current);
        }
        if (ring.length >= 3) result.addFace(ring.map(id => remap.get(id)), materials[0] ?? 0);
      }

      for (const [edge, [a, b]] of mesh.edges) {
        if (mesh.facesOfEdge(edge).size || !kept.has(a) || !kept.has(b)) continue;
        result.addEdge(remap.get(a), remap.get(b));
      }
      return result;
    }
  }

  // Keep the local fallback when no closed checkerboard ring can be removed.
  const center = [...mesh.verts.keys()].find(vertex => {
    const edges = mesh.vertexEdges.get(vertex);
    if (edges.size !== 4) return false;
    const faces = new Set([...edges].flatMap(edge => [...mesh.facesOfEdge(edge)]));
    return faces.size === 4 && [...faces].every(face => mesh.faces.get(face).length === 4);
  });
  if (center === undefined) return mesh;

  const around = new Set([...mesh.vertexEdges.get(center)].flatMap(edge => [...mesh.facesOfEdge(edge)]));
  const next = new Map();
  const triangles = [];
  for (const faceId of around) {
    const face = mesh.faces.get(faceId);
    const at = face.indexOf(center);
    const before = face[(at + face.length - 1) % face.length];
    const after = face[(at + 1) % face.length];
    next.set(after, before);
    triangles.push({ cycle: face.filter(vertex => vertex !== center), material: mesh.materialIndices.get(faceId) ?? 0 });
  }
  const centerCycle = [];
  const start = next.keys().next().value;
  let current = start;
  const seen = new Set();
  while (next.has(current) && !seen.has(current)) {
    seen.add(current);
    centerCycle.push(current);
    current = next.get(current);
  }
  if (current !== start || centerCycle.length !== 4 || triangles.some(face => face.cycle.length !== 3)) return mesh;

  const result = new Mesh();
  result.object = mesh.object;
  result.transform = mesh.transform;
  result.materialIndicesExplicit = mesh.materialIndicesExplicit;
  const remap = new Map();
  for (const [id, point] of mesh.verts) if (id !== center) remap.set(id, result.addVert(point));
  for (const [faceId, face] of mesh.faces) {
    if (around.has(faceId)) continue;
    result.addFace(face.map(id => remap.get(id)), mesh.materialIndices.get(faceId) ?? 0);
  }
  for (const face of triangles) result.addFace(face.cycle.map(id => remap.get(id)), face.material);
  const centerMaterial = triangles[0]?.material ?? 0;
  result.addFace(centerCycle.map(id => remap.get(id)), centerMaterial);
  for (const [edgeId, [a, b]] of mesh.edges) {
    if (!mesh.facesOfEdge(edgeId).size && a !== center && b !== center) result.addEdge(remap.get(a), remap.get(b));
  }
  return result;
}

export function evaluateDecimate(mesh, { decimate_type, ratio, use_collapse_triangulate, angle_limit, delimit, iterations }) {
  if (!['COLLAPSE', 'DISSOLVE', 'UNSUBDIV'].includes(decimate_type)) throw new RangeError('Invalid Decimate mode');
  if (!Number.isFinite(ratio) || ratio < 0 || ratio > 1 || typeof use_collapse_triangulate !== 'boolean' ||
      !Number.isFinite(angle_limit) || angle_limit < 0 || !Array.isArray(delimit) ||
      !Number.isInteger(iterations) || iterations < 0) throw new RangeError('Invalid Decimate settings');
  if (decimate_type === 'DISSOLVE') return joinFaces(mesh, angle_limit, undefined, { delimit });
  if (decimate_type === 'UNSUBDIV') {
    let result = mesh;
    for (let iteration = 0; iteration < iterations; iteration++) result = unsubdivideOnce(result);
    return result;
  }
  return decimateCollapse(mesh, ratio, use_collapse_triangulate);
}
