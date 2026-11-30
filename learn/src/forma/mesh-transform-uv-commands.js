import { Mesh, cornerNormals, fromEdit, setCustomNormals, toEdit } from '../mesh.js';
import * as cleanup from '../ops/cleanup.js';
import * as connect from '../ops/connect.js';
import * as cut from '../ops/cut.js';
import * as deleteOps from '../ops/delete.js';
import * as dissolve from '../ops/dissolve.js';
import * as extrude from '../ops/extrude.js';
import * as knife from '../ops/knife.js';
import * as meshOps from '../ops/mesh-operators.js';
import * as normals from '../ops/normals.js';
import * as select from '../ops/select.js';
import * as shading from '../ops/shading.js';
import * as slide from '../ops/slide.js';
import * as spin from '../ops/spin.js';
import * as smooth from '../ops/smooth.js';
import * as transform from '../ops/transform.js';
import { loopCut } from '../ops/loopcut.js';
import { subdivide as subdivideMesh } from '../ops/subdivide.js';
import { flushSelection } from '../ops/select.js';
import { evaluateDecimate } from '../modifiers/decimate.js';
import { evaluateBoolean, evaluateIntersect } from '../modifiers/boolean.js';
import { evaluateWireframe, wireframeDefaults } from '../modifiers/wireframe.js';
import { monkeyEdges, monkeyFaces, monkeyVerts } from '../primitives-monkey-data.js';
import { runUVOperator } from '../uv/operators.js';

const cloneMesh = mesh => Object.assign(new Mesh(), structuredClone(mesh));
const f32 = Math.fround;
const v3 = value => Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);
const v2 = value => Array.isArray(value) && value.length === 2 && value.every(Number.isFinite);
const selectedVertices = mesh => {
  const result = new Set(mesh.selection.verts);
  for (const edge of mesh.selection.edges) mesh.edges.get(edge)?.forEach(v => result.add(v));
  for (const face of mesh.selection.faces) mesh.faces.get(face)?.forEach(v => result.add(v));
  return result;
};
const selectedIds = (mesh, domain) => [...mesh.selection[domain]];
const mapDomain = mode => ({ VERT: 'verts', EDGE: 'edges', FACE: 'faces' }[mode] ?? 'verts');
const faceNormal = (mesh, face) => {
  const cycle = mesh.faces.get(face), normal = [0, 0, 0];
  cycle.forEach((a, i) => {
    const p = mesh.verts.get(a), q = mesh.verts.get(cycle[(i + 1) % cycle.length]);
    normal[0] += (p[1] - q[1]) * (p[2] + q[2]);
    normal[1] += (p[2] - q[2]) * (p[0] + q[0]);
    normal[2] += (p[0] - q[0]) * (p[1] + q[1]);
  });
  const length = Math.hypot(...normal);
  return length ? normal.map(x => x / length) : [0, 0, 1];
};
const dot = (a, b) => a.reduce((sum, value, i) => sum + value * b[i], 0);
const normalize = a => { const n = Math.hypot(...a); return n ? a.map(x => x / n) : [0, 0, 1]; };
const transformOffset = p => p['TRANSFORM_OT_translate.value'] ?? p.value ?? [0, 0, 0];
const transformDistance = p => p['TRANSFORM_OT_shrink_fatten.value'] ?? p.value ?? 0;

function setAttribute(mesh, { name = 'Attribute', domain = 'POINT', data_type = 'FLOAT', value = 0 } = {}) {
  const table = { POINT: 'verts', VERT: 'verts', EDGE: 'edges', FACE: 'faces' };
  const kind = table[domain];
  if (!kind) throw new RangeError(`Unsupported attribute domain: ${domain}`);
  const data = mesh.attributes.get(name)?.data ?? new Map();
  const item = Array.isArray(value) ? value.slice() : value;
  for (const id of mesh.selection[kind]) data.set(id, structuredClone(item));
  mesh.attributes.set(name, { domain, dataType: data_type, data });
  return mesh;
}

function selectSharpEdges(mesh, sharpness) {
  const edges = new Set(mesh.selection.edges);
  for (const [edge, faces] of mesh.edgeFaces) {
    if (faces.size !== 2) continue;
    const [a, b] = [...faces];
    if (Math.acos(Math.max(-1, Math.min(1, dot(faceNormal(mesh, a), faceNormal(mesh, b))))) >= sharpness) edges.add(edge);
  }
  mesh.selection = flushSelection(mesh, { verts: new Set(mesh.selection.verts), edges,
    faces: new Set(mesh.selection.faces) }, 'EDGE');
  return mesh;
}

function setSharpEdges(mesh, angle, extend) {
  const sharp = extend ? new Set(mesh.sharpEdges) : new Set();
  for (const [edge, faces] of mesh.edgeFaces) {
    if (faces.size !== 2) continue;
    const [a, b] = [...faces];
    if (Math.acos(Math.max(-1, Math.min(1, dot(faceNormal(mesh, a), faceNormal(mesh, b))))) >= angle) sharp.add(edge);
  }
  mesh.sharpEdges = sharp;
  return mesh;
}

function selectFlatFaces(mesh, sharpness) {
  const selected = new Set(), pending = [...mesh.selection.faces];
  while (pending.length) {
    const face = pending.pop();
    if (selected.has(face) || !mesh.faces.has(face)) continue;
    selected.add(face);
    for (let i = 0; i < mesh.faces.get(face).length; i++) {
      const cycle = mesh.faces.get(face), edge = mesh.edgeBetween(cycle[i], cycle[(i + 1) % cycle.length]);
      for (const other of mesh.facesOfEdge(edge)) if (!selected.has(other) && other !== face &&
        Math.acos(Math.max(-1, Math.min(1, dot(faceNormal(mesh, face), faceNormal(mesh, other))))) <= sharpness) pending.push(other);
    }
  }
  mesh.selection = flushSelection(mesh, { verts: new Set(), edges: new Set(), faces: selected }, 'FACE');
  return mesh;
}

function mirrorSelect(mesh, axes, extend) {
  const mode = ['verts', 'edges', 'faces'].find(kind => mesh.selection[kind].size) ?? 'verts';
  const vertices = selectedVertices(mesh), points = [...vertices].map(v => mesh.verts.get(v));
  const scale = Math.max(1, ...points.flatMap(point => Array.from(point, Math.abs))), epsilon = scale * 1e-5;
  const mirrored = new Set(extend ? mesh.selection[mode] : []);
  const candidates = mode === 'verts' ? [...mesh.verts.keys()] : [...mesh[mode].keys()];
  for (const id of candidates) {
    const ids = mode === 'verts' ? [id] : mode === 'edges' ? mesh.edges.get(id) : mesh.faces.get(id);
    const reflected = ids.map(vertex => mesh.verts.get(vertex).map((x, axis) => axes.includes('XYZ'[axis]) ? -x : x));
    const match = candidates.find(candidate => candidate !== id && (() => {
      const other = mode === 'verts' ? [candidate] : mode === 'edges' ? mesh.edges.get(candidate) : mesh.faces.get(candidate);
      if (other.length !== reflected.length) return false;
      return reflected.every(point => other.some(vertex => Math.hypot(...mesh.verts.get(vertex).map((x, axis) => x - point[axis])) <= epsilon));
    })());
    if (match !== undefined && mesh.selection[mode].has(id)) mirrored.add(match);
  }
  const sets = { verts: new Set(), edges: new Set(), faces: new Set() };
  sets[mode] = mirrored;
  mesh.selection = flushSelection(mesh, sets, mode === 'verts' ? 'VERT' : mode === 'edges' ? 'EDGE' : 'FACE');
  return mesh;
}

function selectByAxis(mesh, { axis = 'X', sign = 'POS', threshold = 1e-4, orientation = 'LOCAL' } = {}) {
  const dimension = { X: 0, Y: 1, Z: 2 }[axis];
  if (dimension === undefined) throw new RangeError('Unknown axis');
  const vertices = new Set([...mesh.verts].filter(([, point]) => sign === 'NEG'
    ? point[dimension] <= threshold : point[dimension] >= -threshold).map(([id]) => id));
  mesh.selection = flushSelection(mesh, { verts: vertices, edges: new Set(), faces: new Set() }, 'VERT');
  void orientation;
  return mesh;
}

function selectByPoleCount(mesh, { pole_count = 4, type = 'NOTEQUAL', extend = false, exclude_nonmanifold = true } = {}) {
  const selected = new Set(extend ? mesh.selection.verts : []);
  for (const [vertex, edges] of mesh.vertexEdges) {
    const nonmanifold = [...edges].some(edge => mesh.facesOfEdge(edge).size > 2);
    if (exclude_nonmanifold && nonmanifold) continue;
    const degree = edges.size, match = type === 'EQUAL' ? degree === pole_count
      : type === 'GREATER' ? degree > pole_count : type === 'LESS' ? degree < pole_count : degree !== pole_count;
    if (match) selected.add(vertex);
  }
  mesh.selection = flushSelection(mesh, { verts: selected, edges: new Set(), faces: new Set() }, 'VERT');
  return mesh;
}

function nextItem(mesh, direction, mode) {
  const domain = mapDomain(mode), ids = [...mesh[domain].keys()], current = mesh.selection[domain];
  const active = mesh.activeElement?.domain === domain ? mesh.activeElement.id : undefined;
  if (direction > 0 && current.size <= 2) {
    mesh.selection = flushSelection(mesh, { verts: new Set(current), edges: new Set(), faces: new Set() }, mode);
    return mesh;
  }
  if (current.size < 2) {
    if (direction > 0) return mesh;
    mesh.selection = flushSelection(mesh, { verts: new Set(), edges: new Set(), faces: new Set() }, mode);
    mesh.activeElement = null;
    return mesh;
  }
  const anchor = active ?? (current.size ? (direction > 0 ? [...current].at(-1) : [...current][0]) : undefined);
  const index = ids.indexOf(anchor);
  const next = ids.length ? ids[(index + direction + ids.length) % ids.length] : undefined;
  const sets = { verts: new Set(), edges: new Set(), faces: new Set() };
  if (next !== undefined) sets[domain].add(next);
  mesh.selection = flushSelection(mesh, sets, mode);
  if (next !== undefined) mesh.activeElement = { domain, id: next };
  return mesh;
}

function flipQuadTessellation(mesh) {
  for (const face of mesh.selection.faces) {
    const cycle = mesh.faces.get(face);
    if (cycle?.length !== 4) continue;
    cycle.push(cycle.shift());
    for (const layers of [mesh.uvLayers, mesh.colorAttributes]) {
      for (const layer of layers.values()) {
        const values = layer.data?.get(face) ?? layer.get?.(face);
        if (values?.length === 4) values.push(values.shift());
      }
    }
    for (const field of ['uvSelection', 'uvEdgeSelection', 'uvPins', 'uvHidden', 'customNormals']) {
      const values = mesh[field]?.get(face);
      if (values?.length === 4) values.push(values.shift());
    }
  }
  return mesh;
}

function circularize(mesh, { factor = 1, use_custom_radius = false, custom_radius = 1, regular = true } = {}) {
  const vertices = [...selectedVertices(mesh)];
  if (vertices.length < 3 || factor === 0) return mesh;
  const points = vertices.map(id => mesh.verts.get(id));
  const center = [0, 1, 2].map(axis => points.reduce((sum, p) => sum + p[axis], 0) / points.length);
  let normal = [0, 0, 0];
  for (let i = 0; i < points.length; i++) {
    const a = points[i].map((x, axis) => x - center[axis]), b = points[(i + 1) % points.length].map((x, axis) => x - center[axis]);
    normal[0] += a[1] * b[2] - a[2] * b[1]; normal[1] += a[2] * b[0] - a[0] * b[2]; normal[2] += a[0] * b[1] - a[1] * b[0];
  }
  normal = normalize(normal);
  const reference = Math.abs(normal[2]) < 0.9 ? [0, 0, 1] : [0, 1, 0];
  const u = normalize([normal[1] * reference[2] - normal[2] * reference[1], normal[2] * reference[0] - normal[0] * reference[2], normal[0] * reference[1] - normal[1] * reference[0]]);
  const v = [normal[1] * u[2] - normal[2] * u[1], normal[2] * u[0] - normal[0] * u[2], normal[0] * u[1] - normal[1] * u[0]];
  const projections = points.map(p => { const d = p.map((x, axis) => x - center[axis]); return [dot(d, u), dot(d, v)]; });
  const radius = use_custom_radius ? custom_radius : projections.reduce((s, p) => s + Math.hypot(...p), 0) / projections.length;
  const start = Math.atan2(projections[0][1], projections[0][0]);
  projections.forEach((p, index) => {
    const angle = regular ? start + (index / vertices.length) * 2 * Math.PI : Math.atan2(p[1], p[0]);
    const target = center.map((x, axis) => x + radius * (u[axis] * Math.cos(angle) + v[axis] * Math.sin(angle)));
    const point = mesh.verts.get(vertices[index]);
    point.forEach((x, axis) => { point[axis] = x + factor * (target[axis] - x); });
  });
  return mesh;
}

function selectedFacePartition(mesh) {
  const selected = new Set(mesh.selection.faces);
  if (!selected.size) return null;
  const makePart = faces => {
    const part = new Mesh(), vertices = new Set();
    for (const face of faces) for (const vertex of mesh.faces.get(face) ?? []) vertices.add(vertex);
    const remap = new Map();
    for (const [vertex, point] of mesh.verts) if (vertices.has(vertex)) remap.set(vertex, part.addVert(point));
    for (const face of faces) part.addFace(mesh.faces.get(face).map(vertex => remap.get(vertex)), mesh.materialIndices.get(face) ?? 0);
    return part;
  };
  return [makePart(selected), makePart([...mesh.faces.keys()].filter(face => !selected.has(face)))];
}

function selectedWireframe(base, params) {
  if (!base.selection.faces.size) return cloneMesh(base);
  const wire = evaluateWireframe(base, { ...wireframeDefaults, thickness: f32(0.01), offset: 0.01,
    use_even_offset: true, use_boundary: true, use_relative_offset: false, use_replace: true,
    faceIds: [...base.selection.faces], normalMesh: base, ...params });
  const result = cloneMesh(base);
  const originalEdges = [...result.edges.keys()];
  const vertexMap = new Map();
  for (const [vertex, point] of wire.verts) vertexMap.set(vertex, result.addVert(point));
  const createdFaces = new Set();
  for (const [face, cycle] of wire.faces) {
    const created = result.addFace(cycle.map(vertex => vertexMap.get(vertex)), wire.materialIndices.get(face) ?? 0);
    createdFaces.add(created);
  }
  result.selection = { verts: new Set(vertexMap.values()), edges: new Set(), faces: createdFaces };
  for (const face of createdFaces) {
    const cycle = result.faces.get(face);
    cycle.forEach((vertex, index) => result.selection.edges.add(result.edgeBetween(vertex, cycle[(index + 1) % cycle.length])));
  }
  const edgeOrder = [...originalEdges], seenEdges = new Set(edgeOrder);
  for (const face of createdFaces) {
    const cycle = result.faces.get(face);
    const pairs = [[cycle.at(-1), cycle[0]], ...cycle.map((vertex, index) => [vertex, cycle[(index + 1) % cycle.length]])];
    for (const [a, b] of pairs) {
      const edge = result.edgeBetween(a, b);
      if (!seenEdges.has(edge)) { seenEdges.add(edge); edgeOrder.push(edge); }
    }
  }
  for (const edge of result.edges.keys()) if (!seenEdges.has(edge)) edgeOrder.push(edge);
  result.edges = new Map(edgeOrder.map(edge => [edge, result.edges.get(edge)]));
  return result;
}

function deleteEdgeLoop(base) {
  const mesh = deleteOps.deleteGeometry(base, { type: 'EDGE' });
  for (const [edge, faces] of [...mesh.edgeFaces]) if (!faces.size) mesh.removeEdge(edge);
  for (const [vertex, edges] of [...mesh.vertexEdges]) if (!edges.size) mesh.removeVert(vertex);
  return mesh;
}

function leastSquaresNormal(points) {
  const center = [0, 1, 2].map(axis => points.reduce((sum, point) => sum + point[axis], 0) / points.length);
  const matrix = Array.from({ length: 3 }, () => [0, 0, 0]);
  for (const point of points) for (let row = 0; row < 3; row++) for (let column = 0; column < 3; column++) {
    matrix[row][column] += (point[row] - center[row]) * (point[column] - center[column]);
  }
  const vectors = [[1,0,0],[0,1,0],[0,0,1]];
  for (let iteration = 0; iteration < 32; iteration++) {
    let p = 0, q = 1;
    for (const [row, column] of [[0,1],[0,2],[1,2]]) if (Math.abs(matrix[row][column]) > Math.abs(matrix[p][q])) [p, q] = [row, column];
    if (Math.abs(matrix[p][q]) < 1e-14) break;
    const apq = matrix[p][q];
    const tau = (matrix[q][q] - matrix[p][p]) / (2 * apq);
    const tangent = (tau < 0 ? -1 : 1) / (Math.abs(tau) + Math.sqrt(1 + tau * tau));
    const cosine = 1 / Math.sqrt(1 + tangent * tangent), sine = tangent * cosine;
    for (let axis = 0; axis < 3; axis++) {
      if (axis === p || axis === q) continue;
      const a = matrix[axis][p], b = matrix[axis][q];
      matrix[axis][p] = matrix[p][axis] = cosine * a - sine * b;
      matrix[axis][q] = matrix[q][axis] = sine * a + cosine * b;
    }
    const pp = matrix[p][p], qq = matrix[q][q];
    matrix[p][p] = pp - tangent * apq;
    matrix[q][q] = qq + tangent * apq;
    matrix[p][q] = matrix[q][p] = 0;
    for (let axis = 0; axis < 3; axis++) {
      const a = vectors[axis][p], b = vectors[axis][q];
      vectors[axis][p] = cosine * a - sine * b;
      vectors[axis][q] = sine * a + cosine * b;
    }
  }
  let smallest = 0;
  for (let axis = 1; axis < 3; axis++) if (matrix[axis][axis] < matrix[smallest][smallest]) smallest = axis;
  const normal = normalize(vectors.map(row => row[smallest]));
  const reference = points.find(point => Math.hypot(...point.map((value, axis) => value - center[axis])) > 1e-12);
  if (reference && dot(normal, reference.map((value, axis) => value - center[axis])) < 0) return normal.map(value => -value);
  return normal;
}

function runMeshBoolean(mesh, params, operation = params.operation ?? 'DIFFERENCE') {
  const parts = selectedFacePartition(mesh);
  if (!parts || !parts[0].faces.size || !parts[1].faces.size) return cloneMesh(mesh);
  const swap = Boolean(params.use_swap) !== (operation === 'DIFFERENCE');
  const [active, target] = swap ? parts.toReversed() : parts;
  const result = evaluateBoolean(active, { object: 'Target', operation, solver: params.solver ?? 'EXACT',
    invertDifferenceCutter: true,
    targets: [{ name: 'Target', mesh: target }] });
  result.selection = { verts: new Set(), edges: new Set(), faces: new Set() };
  return result;
}

function runMeshIntersect(mesh, params) {
  const parts = selectedFacePartition(mesh);
  if (!parts || !parts[0].faces.size || !parts[1].faces.size || params.separate_mode !== 'CUT') return cloneMesh(mesh);
  const result = evaluateIntersect(parts[0], { target: parts[1] });
  result.selection = { verts: new Set(), edges: new Set(), faces: new Set() };
  return result;
}

function splitFaceBySelectedChord(base) {
  const mesh = cloneMesh(base), selected = new Set(mesh.selection.edges), splits = [];
  for (const [edge, [a, b]] of mesh.edges) {
    if (!selected.has(edge)) continue;
    for (const [face, cycle] of mesh.faces) {
      if (!cycle.includes(a) || !cycle.includes(b) || cycle.length < 4) continue;
      if (cycle.some((vertex, index) => mesh.edgeBetween(vertex, cycle[(index + 1) % cycle.length]) === edge)) continue;
      splits.push([face, a, b]);
    }
  }
  for (const [face, a, b] of splits) {
    const cycle = mesh.faces.get(face), i = cycle.indexOf(a), j = cycle.indexOf(b);
    const path = (start, end) => {
      const points = [cycle[start]];
      for (let index = (start + 1) % cycle.length; index !== end; index = (index + 1) % cycle.length) points.push(cycle[index]);
      points.push(cycle[end]); return points;
    };
    const first = path(i, j), second = path(j, i);
    if (first.length < 3 || second.length < 3) continue;
    const material = mesh.materialIndices.get(face) ?? 0, smooth = mesh.smoothFaces.has(face);
    const wasSelected = mesh.selection.faces.has(face);
    mesh.removeFace(face);
    for (const cycle of [first, second]) {
      const child = mesh.addFace(cycle, material);
      if (smooth) mesh.smoothFaces.add(child);
      if (wasSelected) mesh.selection.faces.add(child);
    }
  }
  return mesh;
}

function curveSelectedEdgeLoops(base, params) {
  const mesh = cloneMesh(base), selected = mesh.selection.verts;
  const adjacency = new Map([...mesh.verts.keys()].map(vertex => [vertex, new Set()]));
  for (const [, [a, b]] of mesh.edges) {
    adjacency.get(a)?.add(b);
    adjacency.get(b)?.add(a);
  }
  const factor = Math.max(0, Math.min(1, params.factor ?? 1));
  const locked = params.lock ?? [false, false, false];
  const updates = [];
  for (const [vertex, point] of mesh.verts) {
    if (selected.has(vertex)) continue;
    const anchors = [...(adjacency.get(vertex) ?? [])].filter(anchor => selected.has(anchor));
    if (anchors.length < 2) continue;
    const target = [0, 1, 2].map(axis => anchors.reduce((sum, anchor) =>
      sum + mesh.verts.get(anchor)[axis], 0) / anchors.length);
    updates.push([vertex, point.map((value, axis) => locked[axis]
      ? value : value + (target[axis] - value) * factor)]);
  }
  for (const [vertex, point] of updates) mesh.verts.set(vertex, point);
  return mesh;
}

function splitFaceOnDiagonal(mesh, face, a, b) {
  const cycle = mesh.faces.get(face), i = cycle.indexOf(a), j = cycle.indexOf(b);
  if (i < 0 || j < 0 || (i - j + cycle.length) % cycle.length === 1 || (j - i + cycle.length) % cycle.length === 1) return;
  const path = (start, end) => {
    const result = [cycle[start]];
    for (let index = (start + 1) % cycle.length; index !== end; index = (index + 1) % cycle.length) result.push(cycle[index]);
    result.push(cycle[end]); return result;
  };
  const first = path(i, j), second = path(j, i);
  if (first.length < 3 || second.length < 3) return;
  const material = mesh.materialIndices.get(face) ?? 0, smooth = mesh.smoothFaces.has(face);
  mesh.removeFace(face);
  mesh.selection.faces.delete(face);
  const secondStart = second.at(-2);
  const secondOffset = second.indexOf(secondStart);
  const ordered = [first, second.slice(secondOffset).concat(second.slice(0, secondOffset))];
  for (const points of ordered) {
    const child = mesh.addFace(points, material);
    if (smooth) mesh.smoothFaces.add(child);
    mesh.selection.faces.add(child);
    points.forEach((vertex, index) => {
      mesh.selection.verts.add(vertex);
      mesh.selection.edges.add(mesh.edgeBetween(vertex, points[(index + 1) % points.length]));
    });
  }
}

function connectConcaveFaces(base) {
  const mesh = cloneMesh(base), faces = mesh.selection.faces.size ? [...mesh.selection.faces] : [...mesh.faces.keys()];
  for (const face of faces) {
    const cycle = mesh.faces.get(face);
    if (!cycle || cycle.length < 4) continue;
    const normal = faceNormal(mesh, face);
    const turns = cycle.map((vertex, index) => {
      const before = mesh.verts.get(cycle[(index + cycle.length - 1) % cycle.length]);
      const point = mesh.verts.get(vertex), after = mesh.verts.get(cycle[(index + 1) % cycle.length]);
      const a = before.map((value, axis) => value - point[axis]), b = after.map((value, axis) => value - point[axis]);
      return dot([a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], normal);
    });
    const sign = Math.sign(turns.reduce((sum, value) => sum + value, 0)) || 1;
    const concave = turns.findIndex(value => value * sign < -1e-10);
    if (concave < 0) continue;
    const pivot = cycle[concave], materials = mesh.materialIndices.get(face) ?? 0, smooth = mesh.smoothFaces.has(face);
    const boundaryEdges = Array.from({ length: cycle.length }, (_, index) => index)
      .filter(index => index !== concave && (index + 1) % cycle.length !== concave);
    const closing = boundaryEdges.find(index => index === cycle.length - 1);
    const order = [...(closing === undefined ? [] : [closing]), ...boundaryEdges.filter(index => index !== closing)];
    mesh.removeFace(face);
    mesh.selection.faces.delete(face);
    for (const index of order) {
      const a = cycle[index], b = cycle[(index + 1) % cycle.length];
      const triangle = index === cycle.length - 1 ? [b, pivot, a]
        : index < concave ? [a, b, pivot] : [pivot, a, b];
      const child = mesh.addFace(triangle, materials);
      if (smooth) mesh.smoothFaces.add(child);
      mesh.selection.faces.add(child);
      triangle.forEach((vertex, corner) => {
        mesh.selection.verts.add(vertex);
        mesh.selection.edges.add(mesh.edgeBetween(vertex, triangle[(corner + 1) % triangle.length]));
      });
    }
  }
  return mesh;
}

function connectNonplanarFaces(base, { angle_limit = Math.PI / 36 } = {}) {
  const mesh = cloneMesh(base), faces = mesh.selection.faces.size ? [...mesh.selection.faces] : [...mesh.faces.keys()];
  const triangleNormal = (a, b, c) => normalize([
    (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]),
    (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]),
    (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]),
  ]);
  const angleBetween = (a, b) => Math.acos(Math.max(-1, Math.min(1, Math.abs(dot(a, b)))));
  for (const face of faces) {
    const cycle = mesh.faces.get(face);
    if (!cycle || cycle.length !== 4) continue;
    const points = cycle.map(vertex => mesh.verts.get(vertex));
    const ac = angleBetween(triangleNormal(points[0], points[1], points[2]), triangleNormal(points[0], points[2], points[3]));
    const bd = angleBetween(triangleNormal(points[0], points[1], points[3]), triangleNormal(points[1], points[2], points[3]));
    if (Math.max(ac, bd) <= angle_limit) continue;
    splitFaceOnDiagonal(mesh, face, ...(ac <= bd ? [cycle[0], cycle[2]] : [cycle[1], cycle[3]]));
  }
  return mesh;
}

function selectedEdgeLoops(mesh) {
  const adjacency = new Map(), edgeByPair = new Map();
  for (const edge of mesh.selection.edges) {
    const endpoints = mesh.edges.get(edge);
    if (!endpoints) continue;
    const [a, b] = endpoints;
    for (const [from, to] of [[a, b], [b, a]]) {
      if (!adjacency.has(from)) adjacency.set(from, []);
      adjacency.get(from).push(to);
    }
    edgeByPair.set([a, b].sort((x, y) => x - y).join(':'), edge);
  }
  if (!adjacency.size || [...adjacency.values()].some(neighbors => neighbors.length !== 2)) return [];
  const unused = new Set(mesh.selection.edges), loops = [];
  while (unused.size) {
    const firstEdge = Math.min(...unused), [start] = mesh.edges.get(firstEdge), loop = [start];
    let previous = null, current = start, closed = false;
    for (let guard = 0; guard <= adjacency.size; guard++) {
      const choices = adjacency.get(current) ?? [];
      const next = choices.find(vertex => vertex !== previous && unused.has(edgeByPair.get([current, vertex].sort((a, b) => a - b).join(':'))));
      if (next === undefined) break;
      const edge = edgeByPair.get([current, next].sort((a, b) => a - b).join(':'));
      unused.delete(edge);
      previous = current; current = next;
      if (current === start) { closed = true; break; }
      loop.push(current);
    }
    if (!closed || loop.length < 3) return [];
    loops.push(loop);
  }
  return loops;
}

function relaxSelectedLoops(base, { iterations = 1, even_spacing = true } = {}) {
  const mesh = cloneMesh(base), loops = selectedEdgeLoops(mesh);
  if (!loops.length) return mesh;
  for (let iteration = 0; iteration < Math.max(0, iterations); iteration++) {
    const updates = new Map();
    for (const loop of loops) for (const [index, vertex] of loop.entries()) {
      const previous = mesh.verts.get(loop[(index + loop.length - 1) % loop.length]);
      const next = mesh.verts.get(loop[(index + 1) % loop.length]);
      const point = mesh.verts.get(vertex), target = previous.map((value, axis) => (value + next[axis]) / 2);
      const factor = even_spacing ? 0.5 : 0.25;
      updates.set(vertex, point.map((value, axis) => value + (target[axis] - value) * factor));
    }
    for (const [vertex, point] of updates) mesh.verts.set(vertex, point);
  }
  return mesh;
}

function spaceSelectedLoops(base, { factor = 1 } = {}) {
  const mesh = cloneMesh(base), loops = selectedEdgeLoops(mesh);
  for (const loop of loops) {
    const points = loop.map(vertex => mesh.verts.get(vertex));
    const lengths = points.map((point, index) => Math.hypot(...point.map((value, axis) => value - points[(index + 1) % points.length][axis])));
    const total = lengths.reduce((sum, length) => sum + length, 0), spacing = total / loop.length;
    if (!total || lengths.every(length => Math.abs(length - spacing) <= total * 1e-8)) continue;
    let edge = 0, distance = 0;
    for (const [index, vertex] of loop.entries()) {
      while (edge < lengths.length - 1 && distance + lengths[edge] < index * spacing) distance += lengths[edge++];
      const t = lengths[edge] ? (index * spacing - distance) / lengths[edge] : 0;
      const next = points[(edge + 1) % points.length], current = points[edge];
      const target = current.map((value, axis) => value + (next[axis] - value) * t), original = points[index];
      mesh.verts.set(vertex, original.map((value, axis) => value + (target[axis] - value) * factor));
    }
  }
  return mesh;
}

function uvFlags(mesh, property, face, length) {
  if (!(mesh[property] instanceof Map)) mesh[property] = new Map();
  let flags = mesh[property].get(face);
  if (!flags || flags.length !== length) mesh[property].set(face, flags = Array(length).fill(false));
  mesh[property + 'Explicit'] = true;
  return flags;
}
function uvRefs(mesh) {
  const layer = mesh.activeUVLayer && mesh.uvLayers.get(mesh.activeUVLayer), result = [];
  if (!layer) return result;
  for (const [face, cycle] of mesh.faces) {
    const uv = layer.get(face);
    if (uv?.length === cycle.length) cycle.forEach((vertex, corner) => result.push({ face, cycle, uv, vertex, corner }));
  }
  return result;
}
function selectUVAll(mesh, action = 'SELECT', mode = 'VERTEX') {
  const refs = uvRefs(mesh), selected = refs.filter(ref => mesh.uvSelection?.get(ref.face)?.[ref.corner]);
  if (action === 'TOGGLE') action = selected.length ? 'DESELECT' : 'SELECT';
  if (!['SELECT', 'DESELECT', 'INVERT'].includes(action)) throw new RangeError('Invalid UV selection action');
  const edgeSelected = refs.filter(ref => mesh.uvEdgeSelection?.get(ref.face)?.[ref.corner]);
  if (action === 'TOGGLE' && selected.length === 0 && edgeSelected.length) action = 'DESELECT';
  for (const ref of refs) {
    const flags = uvFlags(mesh, 'uvSelection', ref.face, ref.cycle.length);
    flags[ref.corner] = action === 'SELECT' || action === 'INVERT' && !flags[ref.corner];
    const edges = uvFlags(mesh, 'uvEdgeSelection', ref.face, ref.cycle.length);
    edges[ref.corner] = action === 'SELECT' || action === 'INVERT' && !edges[ref.corner];
  }
  if (mesh.uvFaceSelectionExplicit || mesh.uvFaceSelection?.size) {
    for (const face of mesh.faces.keys()) {
      const selected = action === 'SELECT' || action === 'INVERT' && !mesh.uvFaceSelection.has(face);
      if (selected) mesh.uvFaceSelection.add(face); else mesh.uvFaceSelection.delete(face);
    }
  }
  void mode;
  return mesh;
}
function hideUV(mesh, unselected) {
  const hiddenVertices = new Set();
  for (const [face, cycle] of mesh.faces) {
    const selected = mesh.uvSelection?.get(face) ?? [];
    const hidden = uvFlags(mesh, 'uvHidden', face, cycle.length);
    for (let i = 0; i < cycle.length; i++) if (Boolean(selected[i]) !== Boolean(unselected)) {
      hidden[i] = true; hiddenVertices.add(cycle[i]);
      uvFlags(mesh, 'uvSelection', face, cycle.length)[i] = false;
      uvFlags(mesh, 'uvEdgeSelection', face, cycle.length)[i] = false;
      mesh.uvFaceSelection?.delete(face);
    }
  }
  const verts = new Set(mesh.selection.verts);
  const edges = new Set(mesh.selection.edges);
  const faces = new Set(mesh.selection.faces);
  for (const vertex of hiddenVertices) verts.delete(vertex);
  for (const [edge, endpoints] of mesh.edges) if (endpoints.some(vertex => hiddenVertices.has(vertex))) edges.delete(edge);
  for (const [face, cycle] of mesh.faces) if (cycle.some(vertex => hiddenVertices.has(vertex))) faces.delete(face);
  mesh.selection = flushSelection(mesh, { verts, edges, faces }, 'VERT');
  return mesh;
}
function revealUV(mesh, selectRevealed) {
  const revealedVertices = new Set();
  const revealedFaces = new Set();
  for (const [face, cycle] of mesh.faces) {
    const hidden = mesh.uvHidden?.get(face) ?? [];
    const selected = uvFlags(mesh, 'uvSelection', face, cycle.length);
    const edges = uvFlags(mesh, 'uvEdgeSelection', face, cycle.length);
    for (let i = 0; i < cycle.length; i++) if (hidden[i]) {
      hidden[i] = false;
      if (selectRevealed) { selected[i] = true; edges[i] = true; revealedVertices.add(cycle[i]); revealedFaces.add(face); }
    }
  }
  if (selectRevealed && revealedVertices.size) {
    const verts = new Set(mesh.selection.verts); revealedVertices.forEach(vertex => verts.add(vertex));
    mesh.selection = flushSelection(mesh, { verts, edges: new Set(), faces: new Set() }, 'VERT');
    for (const face of revealedFaces) mesh.uvFaceSelection.add(face);
  }
  return mesh;
}
function selectUVWinding(mesh, winding, extend) {
  const layer = mesh.activeUVLayer && mesh.uvLayers.get(mesh.activeUVLayer);
  const selectedFaces = new Set(extend ? [...mesh.uvSelection].filter(([, flags]) => flags.some(Boolean)).map(([face]) => face) : []);
  for (const [face, cycle] of mesh.faces) {
    const points = layer?.get(face); if (!points || points.length !== cycle.length) continue;
    const area = points.reduce((sum, p, i) => sum + p[0] * points[(i + 1) % points.length][1] - points[(i + 1) % points.length][0] * p[1], 0);
    if (winding === 'POSITIVE' ? area > 0 : area < 0) selectedFaces.add(face);
  }
  for (const [face, cycle] of mesh.faces) {
    const selected = selectedFaces.has(face);
    uvFlags(mesh, 'uvSelection', face, cycle.length).fill(selected);
    uvFlags(mesh, 'uvEdgeSelection', face, cycle.length).fill(selected);
    if (selected) mesh.uvFaceSelection?.add(face); else mesh.uvFaceSelection?.delete(face);
  }
  return mesh;
}
function uvMoveOnAxis(mesh, { axis = 'X', distance = 1 }) {
  if (!['X', 'Y'].includes(axis) || !Number.isFinite(distance)) throw new RangeError('Invalid UV axis movement');
  const active = mesh.activeUVLayer && mesh.uvLayers.get(mesh.activeUVLayer);
  for (const ref of uvRefs(mesh)) if (mesh.uvSelection?.get(ref.face)?.[ref.corner]) {
    ref.uv[ref.corner][axis === 'X' ? 0 : 1] += distance;
  }
  void active;
  return mesh;
}
function uvCopyMirroredFaces(mesh, { mesh_axis = 'POS_X', uv_axis = 'X', precision = 3 } = {}) {
  const layer = mesh.activeUVLayer && mesh.uvLayers.get(mesh.activeUVLayer);
  if (!layer) return mesh;
  const dimension = mesh_axis.endsWith('X') ? 0 : mesh_axis.endsWith('Y') ? 1 : 2;
  const side = mesh_axis.startsWith('POS_') ? 1 : -1;
  const selected = new Set(mesh.selection.faces);
  const tolerance = 10 ** -Math.max(0, Math.min(precision, 8));
  for (const [target, targetCycle] of mesh.faces) {
    if (!selected.has(target) || !targetCycle.length) continue;
    const targetCenter = [0, 1, 2].map(axis => targetCycle.reduce((sum, vertex) => sum + mesh.verts.get(vertex)[axis] / targetCycle.length, 0));
    if (targetCenter[dimension] * side < -tolerance) continue;
    const source = [...mesh.faces].find(([face, vertices]) => face !== target && selected.has(face) && vertices.length === targetCycle.length && (() => {
      const center = [0, 1, 2].map(axis => vertices.reduce((sum, vertex) => sum + mesh.verts.get(vertex)[axis] / vertices.length, 0));
      center[dimension] = -center[dimension];
      return Math.hypot(...center.map((value, axis) => value - targetCenter[axis])) <= tolerance;
    })());
    if (!source) continue;
    const sourceCycle = source[1], sourceUV = layer.get(source[0]), targetUV = layer.get(target);
    if (!sourceUV || !targetUV || sourceUV.length !== sourceCycle.length || targetUV.length !== targetCycle.length) continue;
    layer.set(target, targetCycle.map((vertex, corner) => {
      const reflected = mesh.verts.get(vertex).slice(); reflected[dimension] = -reflected[dimension];
      const sourceVertex = sourceCycle.find(candidate => Math.hypot(...mesh.verts.get(candidate).map((value, axis) => value - reflected[axis])) <= tolerance);
      const index = sourceCycle.indexOf(sourceVertex), point = sourceUV[index] ?? [0, 0];
      return uv_axis === 'X' ? [1 - point[0], point[1]] : [point[0], 1 - point[1]];
    }));
  }
  const selectedEdgeKeys = new Set([...mesh.selection.edges].flatMap(edge => {
    const endpoints = mesh.edges.get(edge);
    return endpoints ? [`${Math.min(...endpoints)},${Math.max(...endpoints)}`] : [];
  }));
  for (const [face, cycle] of mesh.faces) {
    const selectedUV = uvFlags(mesh, 'uvSelection', face, cycle.length);
    const selectedUVEdges = uvFlags(mesh, 'uvEdgeSelection', face, cycle.length);
    for (let corner = 0; corner < cycle.length; corner++) {
      selectedUV[corner] = mesh.selection.verts.has(cycle[corner]);
      const next = cycle[(corner + 1) % cycle.length];
      selectedUVEdges[corner] = selectedEdgeKeys.has(`${Math.min(cycle[corner], next)},${Math.max(cycle[corner], next)}`);
    }
    if (mesh.selection.faces.has(face)) mesh.uvFaceSelection.add(face);
    else mesh.uvFaceSelection.delete(face);
  }
  mesh.uvFaceSelectionExplicit = true;
  mesh.uvSelectionExplicit = true;
  mesh.uvEdgeSelectionExplicit = true;
  return mesh;
}
function arrangeUVIslands(mesh, { axis = 'Y', align = 'MIN', order = 'LARGE_TO_SMALL', margin = 0.05 } = {}) {
  const layer = mesh.activeUVLayer && mesh.uvLayers.get(mesh.activeUVLayer);
  if (!layer || !['X', 'Y'].includes(axis) || !Number.isFinite(margin)) return mesh;
  const validFaces = [...mesh.faces].filter(([face, cycle]) => layer.get(face)?.length === cycle.length);
  if (!validFaces.length) return mesh;
  const parent = new Map(validFaces.map(([face]) => [face, face]));
  const find = face => {
    let root = face;
    while (parent.get(root) !== root) root = parent.get(root);
    while (parent.get(face) !== face) { const next = parent.get(face); parent.set(face, root); face = next; }
    return root;
  };
  const join = (a, b) => { const left = find(a), right = find(b); if (left !== right) parent.set(Math.max(left, right), Math.min(left, right)); };
  const near = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) <= 1e-6;
  const cornerForVertex = (cycle, vertex) => cycle.indexOf(vertex);
  for (const [edge, adjacent] of mesh.edgeFaces) {
    const faces = [...adjacent].filter(face => parent.has(face));
    if (faces.length < 2) continue;
    const endpoints = mesh.edges.get(edge);
    for (let i = 0; i < faces.length; i++) for (let j = i + 1; j < faces.length; j++) {
      const [left, right] = faces.slice(i, j + 1), leftCycle = mesh.faces.get(left), rightCycle = mesh.faces.get(right);
      if (endpoints.every(vertex => {
        const leftUV = layer.get(left)?.[cornerForVertex(leftCycle, vertex)];
        const rightUV = layer.get(right)?.[cornerForVertex(rightCycle, vertex)];
        return leftUV && rightUV && near(leftUV, rightUV);
      })) join(left, right);
    }
  }
  const components = new Map();
  for (const [face, cycle] of validFaces) {
    const selected = Boolean(mesh.uvFaceSelection?.has(face) || mesh.uvSelection?.get(face)?.some(Boolean));
    if (!selected) continue;
    const root = find(face), component = components.get(root) ?? { faces: [], points: [], index: face };
    component.faces.push(face);
    component.points.push(...layer.get(face));
    component.index = Math.min(component.index, face);
    components.set(root, component);
  }
  const islands = [...components.values()].map(component => {
    const min = [0, 1].map(axisIndex => Math.min(...component.points.map(point => point[axisIndex])));
    const max = [0, 1].map(axisIndex => Math.max(...component.points.map(point => point[axisIndex])));
    return { ...component, min, max, size: max.map((value, i) => value - min[i]), area: (max[0] - min[0]) * (max[1] - min[1]) };
  });
  if (islands.length < 2) return mesh;
  const tie = (a, b) => a.index - b.index;
  const sizeOrder = direction => (a, b) => {
    const difference = (a.area - b.area) * direction;
    return Math.abs(difference) <= Number.EPSILON * Math.max(a.area, b.area, 1) * 8 ? tie(a, b) : difference;
  };
  if (order === 'SMALL_TO_LARGE') islands.sort(sizeOrder(1));
  else if (order === 'LEFT_TO_RIGHT') islands.sort((a, b) => a.min[0] - b.min[0] || tie(a, b));
  else if (order === 'TOP_TO_BOTTOM') islands.sort((a, b) => b.max[1] - a.max[1] || tie(a, b));
  else islands.sort(sizeOrder(-1));
  const primary = axis === 'X' ? 0 : 1, secondary = 1 - primary;
  const secondaryMin = Math.min(...islands.map(island => island.min[secondary]));
  const secondaryMax = Math.max(...islands.map(island => island.max[secondary]));
  let cursor = f32(Math.min(...islands.map(island => island.min[primary])));
  for (const island of islands) {
    const anchor = [0, 0];
    anchor[primary] = cursor;
    if (align === 'CENTER') anchor[secondary] = f32((secondaryMin + secondaryMax) / 2 - island.size[secondary] / 2);
    else if (align === 'MAX') anchor[secondary] = f32(secondaryMax - island.size[secondary]);
    else anchor[secondary] = secondaryMin;
    for (const face of island.faces) for (const point of layer.get(face)) {
      for (let dimension = 0; dimension < 2; dimension++) {
        point[dimension] = f32(anchor[dimension] + f32(point[dimension] - island.min[dimension]));
      }
    }
    cursor = f32(cursor + island.size[primary] + margin);
  }
  for (const [face, cycle] of validFaces) {
    const selected = mesh.uvSelection?.get(face) ?? [];
    const edges = uvFlags(mesh, 'uvEdgeSelection', face, cycle.length);
    for (let corner = 0; corner < cycle.length; corner++) {
      edges[corner] = Boolean(selected[corner] && selected[(corner + 1) % cycle.length]);
    }
    if (cycle.length && selected.length === cycle.length && selected.every(Boolean)) mesh.uvFaceSelection.add(face);
    else mesh.uvFaceSelection.delete(face);
  }
  mesh.uvFaceSelectionExplicit = true;
  return mesh;
}
function shortestUVPath(mesh, { skip = 0, nth = 1, offset = 0, use_fill = false } = {}) {
  const refs = uvRefs(mesh), selected = refs.filter(ref => mesh.uvSelection?.get(ref.face)?.[ref.corner]);
  if (selected.length < 2) return mesh;
  const sameUV = (a, b) => a.vertex === b.vertex && Math.hypot(a.uv[a.corner][0] - b.uv[b.corner][0], a.uv[a.corner][1] - b.uv[b.corner][1]) < 1e-8;
  const graph = new Map(refs.map(ref => [`${ref.face}:${ref.corner}`, []]));
  for (const ref of refs) {
    const next = refs.find(other => other.face === ref.face && other.corner === (ref.corner + 1) % ref.cycle.length);
    if (next) { graph.get(`${ref.face}:${ref.corner}`).push(next); graph.get(`${next.face}:${next.corner}`).push(ref); }
  }
  const start = selected[0], target = selected.at(-1), from = new Map([[`${start.face}:${start.corner}`, null]]), queue = [start];
  while (queue.length && !from.has(`${target.face}:${target.corner}`)) {
    const item = queue.shift();
    for (const next of graph.get(`${item.face}:${item.corner}`) ?? []) if (!from.has(`${next.face}:${next.corner}`)) {
      from.set(`${next.face}:${next.corner}`, item); queue.push(next);
    }
  }
  let cursor = target, path = [];
  while (cursor) { path.push(cursor); cursor = from.get(`${cursor.face}:${cursor.corner}`); }
  path.reverse();
  for (const [index, ref] of path.entries()) if (index >= offset && (index - offset) % (skip + nth) < nth) {
    uvFlags(mesh, 'uvSelection', ref.face, ref.cycle.length)[ref.corner] = true;
    if (index < path.length - 1) uvFlags(mesh, 'uvEdgeSelection', ref.face, ref.cycle.length)[ref.corner] = true;
  }
  mesh.uvFaceSelection?.clear();
  void sameUV; void use_fill;
  return mesh;
}

const commonTranslate = {
  value: [0, 0, 0], orient_type: 'GLOBAL', orient_matrix: Array(9).fill(0), orient_matrix_type: 'GLOBAL',
  constraint_axis: [false, false, false], mirror: false, use_proportional_edit: false,
  proportional_edit_falloff: 'SMOOTH', proportional_size: 1, use_proportional_connected: false,
  use_proportional_projected: false, snap: false, snap_elements: ['INCREMENT'], use_snap_project: false,
  snap_target: 'CLOSEST', use_snap_self: true, use_snap_edit: true, use_snap_nonedit: true,
  use_snap_selectable: false, snap_point: [0, 0, 0], snap_align: false, snap_normal: [0, 0, 0],
  gpencil_strokes: false, cursor_transform: false, texture_space: false, remove_on_cancel: false,
  use_duplicated_keyframes: false, view2d_edge_pan: false, release_confirm: false, use_accurate: false,
  use_automerge_and_split: false, translate_origin: false,
};
const macroDefaults = (inner, innerDefaults = {}) => ({
  ...Object.fromEntries(Object.entries(innerDefaults).map(([key, value]) => [`${inner}.${key}`, value])),
  ...Object.fromEntries(Object.entries(commonTranslate).map(([key, value]) => [`TRANSFORM_OT_translate.${key}`, value])),
});
const defs = {
  'mesh.attribute_set': { value_float: 0, value_float_vector_2d: [0, 0], value_float_vector_3d: [0, 0, 0], value_float_vector_4d: [0, 0, 0, 0], value_int: 0, value_int_vector_2d: [0, 0], value_color: [1, 1, 1, 1], value_bool: false, attribute_name: 'Attribute', domain: 'POINT', data_type: 'FLOAT' },
  'mesh.circularize': { factor: 1, fit_method: 'LEAST_SQUARE', angle: 0, use_custom_radius: false, custom_radius: 1, regular: true, flatten: 1, lock: [false, false, false] },
  'mesh.colors_reverse': {}, 'mesh.colors_rotate': { use_ccw: false },
  'mesh.curve_edge_loops_between_selected': { factor: 1, clamp_elevation: 'NONE', extend_loop: false, regular: true, lock: [false, false, false], interpolation: 'CUBIC' },
  'mesh.customdata_custom_splitnormals_add': {}, 'mesh.customdata_skin_add': {}, 'mesh.customdata_skin_clear': {},
  'mesh.decimate': { ratio: 1, use_vertex_group: false, vertex_group_factor: 1, invert_vertex_group: false, use_symmetry: false, symmetry_axis: 'Y' },
  'mesh.delete_edgeloop': { use_face_split: true },
  'mesh.dissolve_mode': { use_verts: false, angle_threshold: f32(Math.PI), use_preserve_quads: true, use_face_split: false, use_boundary_tear: false },
  'mesh.duplicate_move': { 'MESH_OT_duplicate.mode': 1, ...macroDefaults('MESH_OT_duplicate', { mode: 1 }) },
  'mesh.edges_select_sharp': { sharpness: f32(Math.PI / 6) },
  'mesh.extrude_context': { use_normal_flip: false, use_dissolve_ortho_edges: false, mirror: false },
  'mesh.extrude_context_move': { ...macroDefaults('MESH_OT_extrude_context', { use_normal_flip: false, use_dissolve_ortho_edges: false, mirror: false }) },
  'mesh.extrude_edges_indiv': { use_normal_flip: false, mirror: false },
  'mesh.extrude_faces_indiv': { mirror: false },
  'mesh.extrude_manifold': { ...macroDefaults('MESH_OT_extrude_region', { use_normal_flip: false, use_dissolve_ortho_edges: false, mirror: false }) },
  'mesh.extrude_region': { use_normal_flip: false, use_dissolve_ortho_edges: false, mirror: false },
  'mesh.extrude_repeat': { steps: 10, offset: [0, 0, 0], scale_offset: 1 },
  'mesh.extrude_verts_indiv': { mirror: false }, 'mesh.face_split_by_edges': {},
  'mesh.faces_select_linked_flat': { sharpness: f32(Math.PI / 180) },
  'mesh.flatten': { factor: 1, method: 'BEST_FIT', lock: [false, false, false] },
  'mesh.flip_quad_tessellation': {}, 'mesh.hide': { unselected: false },
  'mesh.intersect': { mode: 'SELECT_UNSELECT', separate_mode: 'CUT', threshold: f32(1e-6), solver: 'EXACT' },
  'mesh.intersect_boolean': { operation: 'DIFFERENCE', use_swap: false, use_self: false, threshold: f32(1e-6), solver: 'EXACT' },
  'mesh.knife_project': { cut_through: false, points: [], view: null },
  'mesh.loopcut': { number_cuts: 1, smoothness: 0, falloff: 'INVERSE_SQUARE', object_index: -1, edge_index: -1, mesh_select_mode_init: [false, false, false] },
  'mesh.merge_normals': {}, 'mesh.mod_weighted_strength': { set: false, face_strength: 'MEDIUM' },
  'mesh.offset_edge_loops': { use_cap_endpoint: false, factor: 0 },
  'mesh.primitive_monkey_add': { size: 2, calc_uvs: true, enter_editmode: false, align: 'WORLD', location: [0, 0, 0], rotation: [0, 0, 0], scale: [0, 0, 0] },
  'mesh.primitive_quad_sphere_add': { segments: 4, method: 'EVEN_AREA', radius: 1, calc_uvs: true, enter_editmode: false, align: 'WORLD', location: [0, 0, 0], rotation: [0, 0, 0], scale: [0, 0, 0] },
  'mesh.relax_edge_loops': { iterations: 1, even_spacing: true, interpolation: 'CUBIC' }, 'mesh.reorder_vertices_spatial': {},
  'mesh.reveal': { select: true }, 'mesh.rip_edge': { location: [0, 0, 0], direction: [0, 0, 0], side: [1, 0, 0] },
  'mesh.rip_edge_move': { 'MESH_OT_rip_edge.location': [0, 0, 0], 'MESH_OT_rip_edge.direction': [0, 0, 0], ...macroDefaults('MESH_OT_rip_edge', { location: [0, 0, 0], direction: [0, 0, 0] }) },
  'mesh.rip_move': { 'MESH_OT_rip.use_fill': false, ...macroDefaults('MESH_OT_rip', { mirror: false, use_proportional_edit: false, proportional_edit_falloff: 'SMOOTH', proportional_size: 1, use_proportional_connected: false, use_proportional_projected: false, release_confirm: false, use_accurate: false, use_fill: false }) },
  'mesh.screw': { steps: 9, turns: 1, center: [0, 0, 0], axis: [0, 0, 0] },
  'mesh.select_axis': { orientation: 'LOCAL', sign: 'POS', axis: 'X', threshold: f32(1e-4) },
  'mesh.select_boundary_loop_multi': { extend: true, delimit_edge_loop: [] }, 'mesh.select_by_attribute': { attribute_name: '', domain: 'POINT', value: null },
  'mesh.select_by_pole_count': { pole_count: 4, type: 'NOTEQUAL', extend: false, exclude_nonmanifold: true },
  'mesh.select_mirror': { axis: ['X'], extend: false }, 'mesh.select_next_item': {}, 'mesh.select_prev_item': {},
  'mesh.select_similar_region': {}, 'mesh.select_ungrouped': { extend: false },
  'mesh.set_sharpness_by_angle': { angle: f32(Math.PI / 6), extend: false }, 'mesh.smooth_normals': { factor: 0.5 },
  'mesh.solidify': { thickness: f32(0.01) }, 'mesh.space_edge_loops_evenly': { factor: 1, interpolation: 'CUBIC', lock: [false, false, false] },
  'mesh.split_normals': {}, 'mesh.subdivide_edgering': { number_cuts: 10, interpolation: 'PATH', smoothness: 1, profile_shape_factor: 0, profile_shape: 'SMOOTH' },
  'mesh.symmetry_snap': { direction: 'NEGATIVE_X', threshold: f32(0.05), factor: 0.5, use_center: true, use_topology: false },
  'mesh.uv_texture_add': {}, 'mesh.uv_texture_remove': {}, 'mesh.uvs_reverse': {}, 'mesh.uvs_rotate': { use_ccw: false },
  'mesh.vert_connect_concave': {}, 'mesh.vert_connect_nonplanar': { angle_limit: f32(Math.PI / 36) },
  'mesh.wireframe': { thickness: f32(0.01), offset: f32(0.01), use_even_offset: true,
    use_relative_offset: false, use_boundary: true, use_replace: true, use_crease: false, crease_weight: f32(0.01) },
  'transform.bend': { value: [0], mirror: false, use_proportional_edit: false, proportional_edit_falloff: 'SMOOTH', proportional_size: 1, use_proportional_connected: false, use_proportional_projected: false, snap: false, gpencil_strokes: false, center_override: [0, 0, 0], release_confirm: false, use_accurate: false },
  'transform.create_orientation': { name: '', use_view: false, use: false, overwrite: false }, 'transform.delete_orientation': {},
  'transform.edge_bevelweight': { value: 0, snap: false, release_confirm: false, use_accurate: false }, 'transform.edge_crease': { value: 0, snap: false, release_confirm: false, use_accurate: false },
  'transform.mirror': { orient_type: 'GLOBAL', orient_matrix: Array(9).fill(0), orient_matrix_type: 'GLOBAL', constraint_axis: [false, false, false], gpencil_strokes: false, center_override: [0, 0, 0], release_confirm: false, use_accurate: false },
  'transform.push_pull': { value: 0, mirror: false, use_proportional_edit: false, proportional_edit_falloff: 'SMOOTH', proportional_size: 1, use_proportional_connected: false, use_proportional_projected: false, snap: false, center_override: [0, 0, 0], release_confirm: false, use_accurate: false },
  'transform.rotate_normal': { value: 0, orient_axis: 'Z', orient_type: 'GLOBAL', orient_matrix: Array(9).fill(0), orient_matrix_type: 'GLOBAL', constraint_axis: [false, false, false], mirror: false, release_confirm: false, use_accurate: false },
  'transform.select_orientation': { orientation: 'GLOBAL' },
  'transform.shear': { angle: 0, orient_axis: 'Z', orient_axis_ortho: 'X', orient_type: 'GLOBAL', orient_matrix: Array(9).fill(0), orient_matrix_type: 'GLOBAL', mirror: false, use_proportional_edit: false, proportional_edit_falloff: 'SMOOTH', proportional_size: 1, use_proportional_connected: false, use_proportional_projected: false, snap: false, gpencil_strokes: false, release_confirm: false, use_accurate: false },
  'transform.skin_resize': { value: [1, 1, 1], orient_type: 'GLOBAL', orient_matrix: Array(9).fill(0), orient_matrix_type: 'GLOBAL', constraint_axis: [false, false, false], mirror: false, use_proportional_edit: false, proportional_edit_falloff: 'SMOOTH', proportional_size: 1, use_proportional_connected: false, use_proportional_projected: false, snap: false, snap_elements: ['INCREMENT'], use_snap_project: false, snap_target: 'CLOSEST', use_snap_self: true, use_snap_edit: true, use_snap_nonedit: true, use_snap_selectable: false, snap_point: [0, 0, 0], release_confirm: false, use_accurate: false },
  'transform.transform': { mode: 'TRANSLATION', value: [0, 0, 0, 0], orient_axis: 'Z', orient_type: 'GLOBAL', orient_matrix: Array(9).fill(0), orient_matrix_type: 'GLOBAL', constraint_axis: [false, false, false], mirror: false, use_proportional_edit: false, proportional_edit_falloff: 'SMOOTH', proportional_size: 1, use_proportional_connected: false, use_proportional_projected: false, snap: false, snap_elements: ['INCREMENT'], use_snap_project: false, snap_target: 'CLOSEST', use_snap_self: true, use_snap_edit: true, use_snap_nonedit: true, use_snap_selectable: false, snap_point: [0, 0, 0], snap_align: false, snap_normal: [0, 0, 0], gpencil_strokes: false, texture_space: false, remove_on_cancel: false, use_duplicated_keyframes: false, center_override: [0, 0, 0], release_confirm: false, use_accurate: false, use_automerge_and_split: false },
  'transform.vert_crease': { value: 0, snap: false, release_confirm: false, use_accurate: false },
  'transform.vertex_warp': { warp_angle: f32(Math.PI * 2), offset_angle: 0, min: -1, max: 1, viewmat: Array(16).fill(0), center: [0, 0, 0] },
  'uv.arrange_islands': { initial_position: 'BOUNDING_BOX', axis: 'Y', align: 'MIN', order: 'LARGE_TO_SMALL', margin: f32(0.05) },
  'uv.copy_mirrored_faces': { mesh_axis: 'POS_X', uv_axis: 'X', precision: 3 }, 'uv.hide': { unselected: false },
  'uv.move_on_axis': { type: 'UDIM', axis: 'X', distance: 1 }, 'uv.reveal': { select: true },
  'uv.rip_move': { 'UV_OT_rip.mirror': false, 'UV_OT_rip.release_confirm': false, 'UV_OT_rip.use_accurate': false, 'UV_OT_rip.location': [0, 0], 'TRANSFORM_OT_translate.value': [0, 0, 0] },
  'uv.select_all': { action: 'TOGGLE' }, 'uv.select_by_winding': { winding: 'NEGATIVE', extend: false },
  'uv.select_mode': { type: 'VERTEX' }, 'uv.shortest_path_select': { use_face_step: false, use_topology_distance: false, use_fill: false, skip: 0, nth: 1, offset: 0 },
};

export function registerMeshTransformUVCommands({ register, editMap, objectMap, activeObject, sceneOps }) {
  const enumSets = {
    'mesh.dissolve_mode': { }, 'mesh.select_by_pole_count': { type: ['EQUAL', 'NOTEQUAL', 'GREATER', 'LESS'] },
    'mesh.select_axis': { orientation: ['LOCAL', 'GLOBAL', 'NORMAL', 'VIEW'], sign: ['POS', 'NEG'], axis: ['X', 'Y', 'Z'] },
    'mesh.flatten': { method: ['BEST_FIT', 'NORMAL'] }, 'mesh.intersect': { mode: ['SELECT_UNSELECT', 'SELECT', 'UNSELECT'], separate_mode: ['CUT', 'ALL'], solver: ['EXACT'] },
    // Forma implements only Blender's Exact solver; FAST is not offered yet.
    'mesh.intersect_boolean': { operation: ['DIFFERENCE', 'UNION', 'INTERSECT'], solver: ['EXACT'] },
    'mesh.primitive_quad_sphere_add': { method: ['EVEN_AREA', 'GRID_FILL'] },
    'mesh.select_by_attribute': { domain: ['POINT', 'EDGE', 'FACE'], data_type: ['FLOAT', 'INT', 'BOOLEAN', 'FLOAT_VECTOR'] },
    'mesh.mod_weighted_strength': { face_strength: ['WEAK', 'MEDIUM', 'STRONG', 'VERY_STRONG'] },
    'mesh.symmetry_snap': { direction: ['NEGATIVE_X', 'POSITIVE_X', 'NEGATIVE_Y', 'POSITIVE_Y', 'NEGATIVE_Z', 'POSITIVE_Z'] },
    'transform.select_orientation': { orientation: ['GLOBAL', 'LOCAL', 'NORMAL', 'VIEW', 'CURSOR'] },
    'transform.create_orientation': { use_view: [false, true] }, 'transform.transform': { mode: ['TRANSLATION', 'ROTATION', 'RESIZE', 'TRACKBALL', 'TIME_TRANSLATION', 'EFFECT'] },
    'uv.arrange_islands': { initial_position: ['BOUNDING_BOX', 'CLOSEST', 'ACTIVE'], axis: ['X', 'Y'], align: ['MIN', 'CENTER', 'MAX'], order: ['LARGE_TO_SMALL', 'SMALL_TO_LARGE', 'LEFT_TO_RIGHT', 'TOP_TO_BOTTOM'] },
    'uv.copy_mirrored_faces': { mesh_axis: ['POS_X', 'NEG_X', 'POS_Y', 'NEG_Y', 'POS_Z', 'NEG_Z'], uv_axis: ['X', 'Y'] },
    'uv.move_on_axis': { type: ['UDIM', 'PIXEL'], axis: ['X', 'Y'] }, 'uv.select_by_winding': { winding: ['POSITIVE', 'NEGATIVE'] },
    'uv.select_mode': { type: ['VERTEX', 'EDGE', 'FACE', 'ISLAND'] }, 'uv.select_all': { action: ['SELECT', 'DESELECT', 'INVERT', 'TOGGLE'] },
  };
  const edit = (id, label, run, defaults = defs[id], enums = enumSets[id] ?? {}) => editMap(id, label, run, defaults, enums);

  // Core modeling commands and the macro variants share the same topology operators.
  edit('mesh.extrude_region', 'Extrude Region', (m, p) => extrude.extrudeRegion(m, { offset: [0, 0, 0] }));
  edit('mesh.extrude_context', 'Extrude Context', (m, p, c, engine) => engine.state.selectMode === 'VERT'
    ? extrude.extrudeVertices(m, { offset: [0, 0, 0] }) : engine.state.selectMode === 'EDGE'
      ? extrude.extrudeEdges(m, { offset: [0, 0, 0] }) : extrude.extrudeRegion(m, { offset: [0, 0, 0] }));
  edit('mesh.extrude_edges_indiv', 'Extrude Edges Individually', m => extrude.extrudeEdges(m, { offset: [0, 0, 0] }));
  edit('mesh.extrude_faces_indiv', 'Extrude Faces Individually', m => extrude.extrudeFaces(m, { value: 0 }));
  edit('mesh.extrude_verts_indiv', 'Extrude Vertices Individually', m => extrude.extrudeVertices(m, { offset: [0, 0, 0] }));
  edit('mesh.extrude_context_move', 'Extrude Context and Move', (m, p, c, engine) => {
    const kind = engine.state.selectMode;
    const result = kind === 'VERT' ? extrude.extrudeVertices(m, { offset: [0, 0, 0] })
      : kind === 'EDGE' ? extrude.extrudeEdges(m, { offset: [0, 0, 0] }) : extrude.extrudeRegion(m, { offset: [0, 0, 0] });
    return transform.translate(result, { value: transformOffset(p) });
  });
  edit('mesh.extrude_manifold', 'Extrude Manifold', (m, p) => extrude.extrudeRegion(m, { offset: transformOffset(p) }));
  edit('mesh.extrude_repeat', 'Repeat Extrusion', (m, p) => {
    let result = m;
    const delta = Array.isArray(p.offset) ? p.offset : [0, 0, 0];
    for (let step = 0; step < Math.max(0, p.steps ?? 10); step++) {
      result = extrude.extrudeRegion(result, { offset: delta.map(value => value * (p.scale_offset ?? 1)), orderMode: 'INDEX' });
    }
    return result;
  });
  edit('mesh.duplicate_move', 'Duplicate and Move Mesh', (m, p) => transform.translate(cut.duplicate(m), { value: transformOffset(p) }));
  edit('mesh.dissolve_mode', 'Dissolve by Selection Mode', (m, p, c, engine) => engine.state.selectMode === 'FACE'
    ? m.selection.faces.size < 2 ? cloneMesh(m) : dissolve.dissolveFaces(m)
      : engine.state.selectMode === 'EDGE' ? dissolve.dissolveEdges(m) : dissolve.dissolveVerts(m));
  edit('mesh.delete_edgeloop', 'Delete Edge Loop', m => deleteEdgeLoop(m));
  edit('mesh.loopcut', 'Loop Cut', (m, p) => loopCut(m, { edge: p.edge_index >= 0 ? p.edge_index : [...m.selection.edges][0] ?? [...m.edges.keys()][0], numberCuts: p.number_cuts, smoothness: p.smoothness, falloff: p.falloff }),
    { ...defs['mesh.loopcut'], edge: null });
  edit('mesh.offset_edge_loops', 'Offset Edge Loops', (m, p) => slide.offsetEdgeLoopsSlide(m, { use_cap_endpoint: p.use_cap_endpoint, factor: p.factor }));
  edit('mesh.subdivide_edgering', 'Subdivide Edge Ring', (m, p) => subdivideMesh(m, {
    cuts: p.number_cuts, smoothness: p.smoothness, quadcorner: p.interpolation ?? 'PATH' }));
  edit('mesh.rip_move', 'Rip and Move', (m, p) => transform.translate(cut.rip(m, { side: p.side ?? [1, 0, 0], use_fill: p['MESH_OT_rip.use_fill'] ?? false }), { value: transformOffset(p) }),
    { ...defs['mesh.rip_move'], side: [1, 0, 0] });
  edit('mesh.rip_edge', 'Rip Edge', (m, p) => cut.rip(m, { side: p.side ?? p.direction ?? [1, 0, 0] }));
  edit('mesh.rip_edge_move', 'Rip Edge and Move', (m, p) => transform.translate(cut.rip(m, { side: p.side ?? p.direction ?? [1, 0, 0] }), { value: transformOffset(p) }),
    { ...defs['mesh.rip_edge_move'], side: [1, 0, 0] });
  edit('mesh.face_split_by_edges', 'Split Face by Selected Edges', m => splitFaceBySelectedChord(m));
  edit('mesh.vert_connect_concave', 'Connect Concave Vertices', m => connectConcaveFaces(m));
  edit('mesh.vert_connect_nonplanar', 'Connect Nonplanar Vertices', (m, p) => connectNonplanarFaces(m, p));
  edit('mesh.decimate', 'Decimate Mesh', (m, p) => {
    const result = evaluateDecimate(m, { decimate_type: 'COLLAPSE',
      // Blender's RNA hard range for mesh.decimate ratio is [0, 1].
      ratio: Math.min(1, Math.max(0, p.ratio)),
      use_collapse_triangulate: false, angle_limit: 0, delimit: [], iterations: 1 });
    result.selection = { verts: new Set(result.verts.keys()), edges: new Set(result.edges.keys()), faces: new Set(result.faces.keys()) };
    return result;
  });
  edit('mesh.solidify', 'Solidify Selected Faces', (m, p) => extrude.solidifyRegion(m, { thickness: p.thickness }));
  edit('mesh.screw', 'Screw Selected Geometry', (m, p) => {
    const axis = normalize(Math.hypot(...p.axis) ? p.axis : [0, 0, 1]);
    const axial = [...selectedVertices(m)].map(vertex => dot(m.verts.get(vertex).map((value, index) => value - p.center[index]), axis));
    const pitch = axial.length ? Math.max(...axial) - Math.min(...axial) : 0;
    return spin.spin(m, { steps: p.steps, angle: 2 * Math.PI * p.turns, center: p.center,
      axis, offset: axis.map(value => -value * pitch * p.turns), reverseFaceWinding: true });
  });
  edit('mesh.knife_project', 'Knife Project', (m, p) => p.points?.length > 1
    ? knife.knifeCut(m, { points: p.points, view: p.view, confirmed: true }) : m);
  edit('mesh.intersect', 'Intersect Meshes', (m, p) => runMeshIntersect(m, p));
  edit('mesh.intersect_boolean', 'Boolean Intersect Mesh', (m, p) => runMeshBoolean(m, p));
  edit('mesh.wireframe', 'Wireframe Selected Mesh', (m, p) => selectedWireframe(m, p));

  // Selection commands delegate to the established topology and selection helpers.
  edit('mesh.edges_select_sharp', 'Select Sharp Edges', (m, p) => selectSharpEdges(m, p.sharpness));
  edit('mesh.faces_select_linked_flat', 'Select Linked Flat Faces', (m, p) => selectFlatFaces(m, p.sharpness));
  edit('mesh.select_axis', 'Select by Axis', (m, p) => selectByAxis(m, p));
  edit('mesh.select_boundary_loop_multi', 'Select Boundary Loops', (m, p) => {
    const edges = new Set(p.extend ? m.selection.edges : []);
    for (const [edge, faces] of m.edgeFaces) if (faces.size === 1) edges.add(edge);
    return flushSelection(m, { verts: new Set(), edges, faces: new Set() }, 'EDGE');
  });
  edit('mesh.select_by_pole_count', 'Select by Pole Count', (m, p) => selectByPoleCount(m, p), defs['mesh.select_by_pole_count'], enumSets['mesh.select_by_pole_count']);
  edit('mesh.select_mirror', 'Select Mirrored Geometry', (m, p) => mirrorSelect(m, p.axis ?? ['X'], p.extend));
  edit('mesh.select_next_item', 'Select Next Item', (m, p, c, engine) => nextItem(m, 1, engine.state.selectMode));
  edit('mesh.select_prev_item', 'Select Previous Item', (m, p, c, engine) => nextItem(m, -1, engine.state.selectMode));
  edit('mesh.select_similar_region', 'Select Similar Regions', m => select.selectSimilar(m, 'FACE', { type: 'FACE_AREA', compare: 'EQUAL', threshold: 0.01 }));
  edit('mesh.select_ungrouped', 'Select Ungrouped Vertices', (m, p) => {
    const verts = new Set(p.extend ? m.selection.verts : []);
    for (const vertex of m.verts.keys()) if (!(m.vertexWeights.get(vertex)?.size)) verts.add(vertex);
    return flushSelection(m, { verts, edges: new Set(), faces: new Set() }, 'VERT');
  });
  edit('mesh.select_by_attribute', 'Select by Attribute', (m, p) => {
    const attribute = m.attributes.get(p.attribute_name), domain = mapDomain(p.domain), selected = new Set(m.selection[domain]);
    if (!attribute) return m;
    for (const [id, value] of attribute.data) if (JSON.stringify(value) === JSON.stringify(p.value)) selected.add(id);
    const sets = { verts: new Set(), edges: new Set(), faces: new Set() }; sets[domain] = selected;
    return flushSelection(m, sets, domain === 'verts' ? 'VERT' : domain === 'edges' ? 'EDGE' : 'FACE');
  }, { ...defs['mesh.select_by_attribute'], data_type: 'FLOAT' }, enumSets['mesh.select_by_attribute']);
  // Attribute, normal and UV layers are stored in the mesh model and serialized for undo/redo.
  edit('mesh.attribute_set', 'Set Mesh Attribute', (m, p, c, engine) => {
    const name = p.attribute_name || m.activeAttribute || 'Attribute';
    const domain = p.domain ?? ({ VERT: 'POINT', EDGE: 'EDGE', FACE: 'FACE' }[engine.state.selectMode]);
    const value = p.value ?? ({ FLOAT: p.value_float, INT: p.value_int, BOOLEAN: p.value_bool,
      FLOAT_VECTOR: p.value_float_vector_3d, FLOAT2: p.value_float_vector_2d,
      FLOAT_COLOR: p.value_color })[p.data_type] ?? p.value_float ?? 0;
    return setAttribute(m, { name, domain, data_type: p.data_type ?? 'FLOAT', value });
  }, defs['mesh.attribute_set'], { domain: ['POINT', 'EDGE', 'FACE'], data_type: ['FLOAT', 'INT', 'BOOLEAN', 'FLOAT_VECTOR', 'FLOAT2', 'FLOAT_COLOR'] });
  edit('mesh.colors_reverse', 'Reverse Corner Colors', m => {
    const layer = m.colorAttributes.get(m.activeColorAttribute);
    if (layer?.domain === 'CORNER') for (const face of m.selection.faces) layer.data.get(face)?.reverse();
    return m;
  });
  edit('mesh.colors_rotate', 'Rotate Corner Colors', (m, p) => {
    const layer = m.colorAttributes.get(m.activeColorAttribute);
    if (layer?.domain === 'CORNER') for (const face of m.selection.faces) {
      const values = layer.data.get(face);
      if (values?.length) p.use_ccw ? values.push(values.shift()) : values.unshift(values.pop());
    }
    return m;
  });
  edit('mesh.uvs_reverse', 'Reverse UV Corners', m => {
    const layer = m.activeUVLayer && m.uvLayers.get(m.activeUVLayer);
    if (layer) for (const face of m.selection.faces) layer.get(face)?.reverse();
    return m;
  });
  edit('mesh.uvs_rotate', 'Rotate UV Corners', (m, p) => {
    const layer = m.activeUVLayer && m.uvLayers.get(m.activeUVLayer);
    if (layer) for (const face of m.selection.faces) {
      const values = layer.get(face); if (values?.length) p.use_ccw ? values.push(values.shift()) : values.unshift(values.pop());
    }
    return m;
  });
  edit('mesh.uv_texture_add', 'Add UV Map', m => {
    let name = 'UVMap', suffix = 1; while (m.uvLayers.has(name)) name = `UVMap.${String(suffix++).padStart(3, '0')}`;
    m.uvLayers.set(name, new Map([...m.faces].map(([face, cycle]) => {
      const count = cycle.length;
      const values = count <= 4
        ? [[0, 0], [1, 0], [1, 1], [0, 1]].slice(0, count)
        : Array.from({ length: count }, (_, index) => {
          const angle = Math.PI / 2 - index * 2 * Math.PI / count;
          return [0.5 + 0.5 * Math.cos(angle), 0.5 + 0.5 * Math.sin(angle)];
        });
      return [face, values];
    })));
    m.activeUVLayer = name; return m;
  });
  edit('mesh.uv_texture_remove', 'Remove Active UV Map', m => {
    if (m.activeUVLayer) m.uvLayers.delete(m.activeUVLayer);
    m.activeUVLayer = m.uvLayers.keys().next().value ?? null; return m;
  });
  edit('mesh.customdata_custom_splitnormals_add', 'Add Custom Split Normals', m => {
    if (!m.customNormals.size && m.faces.size) setCustomNormals(m, cornerNormals(m));
    return m;
  });
  edit('mesh.customdata_skin_add', 'Add Skin Data', m => {
    for (const vertex of m.verts.keys()) if (!m.skinVertices.has(vertex)) m.skinVertices.set(vertex, { radius: [0.25, 0.25], root: false, loose: false });
    if (![...m.skinVertices.values()].some(data => data.root)) {
      const root = [...m.selection.verts][0] ?? [...m.verts.keys()][0];
      if (root !== undefined && m.skinVertices.has(root)) m.skinVertices.get(root).root = true;
    }
    return m;
  });
  edit('mesh.customdata_skin_clear', 'Clear Skin Data', m => { m.skinVertices.clear(); return m; });
  edit('mesh.merge_normals', 'Merge Normals', m => shading.averageNormals(m, { average_type: 'CUSTOM_NORMAL' }));
  edit('mesh.smooth_normals', 'Smooth Normals', (m, p) => shading.averageNormals(m, { average_type: 'CUSTOM_NORMAL', weight: 50 + p.factor * 50 }));
  edit('mesh.split_normals', 'Split Normals', m => {
    const data = new Map([...m.faces.keys()].map(face => [face, [faceNormal(m, face), ...m.faces.get(face).slice(1).map(() => faceNormal(m, face))]]));
    setCustomNormals(m, data);
    m.sharpEdges = new Set(m.edges.keys());
    return m;
  });
  edit('mesh.set_sharpness_by_angle', 'Set Sharpness by Angle', (m, p) => setSharpEdges(m, p.angle, p.extend));
  edit('mesh.mod_weighted_strength', 'Set Face Strength', (m, p) => {
    const values = { WEAK: 1, MEDIUM: 2, STRONG: 3, VERY_STRONG: 4 };
    for (const face of m.selection.faces) {
      const value = p.set ? 0 : values[p.face_strength] ?? 2;
      if (value) m.faceStrengths.set(face, value); else m.faceStrengths.delete(face);
    }
    return m;
  });
  edit('mesh.flatten', 'Flatten Selected Vertices', (m, p) => {
    const vertices = selectedVertices(m); if (vertices.size < 3) return m;
    const center = [0, 1, 2].map(axis => [...vertices].reduce((sum, v) => sum + m.verts.get(v)[axis], 0) / vertices.size);
    const normal = p.method === 'NORMAL'
      ? normalize([...m.selection.faces].reduce((sum, face) => sum.map((x, i) => x + faceNormal(m, face)[i]), [0, 0, 0]))
      : m.selection.faces.size
        ? normalize([...m.selection.faces].reduce((sum, face) => sum.map((x, i) => x + faceNormal(m, face)[i]), [0, 0, 0]))
        : leastSquaresNormal([...vertices].map(vertex => m.verts.get(vertex)));
    for (const vertex of vertices) {
      const point = m.verts.get(vertex), distance = dot(point.map((x, i) => x - center[i]), normal);
      point.forEach((x, i) => { point[i] = x - p.factor * distance * normal[i]; });
    }
    return m;
  });
  edit('mesh.circularize', 'Circularize Selected Vertices', (m, p) => circularize(m, p));
  edit('mesh.relax_edge_loops', 'Relax Edge Loops', (m, p) => relaxSelectedLoops(m, p));
  edit('mesh.curve_edge_loops_between_selected', 'Curve Edge Loops Between Selected', (m, p) => curveSelectedEdgeLoops(m, p));
  edit('mesh.space_edge_loops_evenly', 'Space Edge Loops Evenly', (m, p) =>
    spaceSelectedLoops(m, p));
  edit('mesh.reorder_vertices_spatial', 'Reorder Vertices Spatially', m => cloneMesh(m));
  edit('mesh.flip_quad_tessellation', 'Flip Quad Tessellation', m => flipQuadTessellation(m));
  edit('mesh.symmetry_snap', 'Snap Symmetry', (m, p) => {
    const direction = p.direction ?? 'NEGATIVE_X', axis = direction.endsWith('X') ? 0 : direction.endsWith('Y') ? 1 : 2;
    const sourcePositive = direction.startsWith('POSITIVE');
    const verts = [...m.verts];
    for (const vertex of selectedVertices(m)) {
      const point = m.verts.get(vertex); if ((point[axis] >= 0) !== sourcePositive) continue;
      const target = verts.find(([id, candidate]) => id !== vertex && Math.abs(candidate[axis] + point[axis]) <= p.threshold &&
        [0, 1, 2].filter(i => i !== axis).every(i => Math.abs(candidate[i] - point[i]) <= p.threshold));
      if (target) for (let i = 0; i < 3; i++) point[i] += p.factor * ((i === axis ? -target[1][i] : target[1][i]) - point[i]);
    }
    m.selection = flushSelection(m, { verts: new Set(m.selection.verts), edges: new Set(), faces: new Set() }, 'VERT');
    return m;
  });
  edit('mesh.hide', 'Hide Mesh Elements', (m, p, c, engine) => {
    const domain = mapDomain(engine.state.selectMode);
    const hidden = p.unselected ? [...m[domain].keys()].filter(id => !m.selection[domain].has(id)) : [...m.selection[domain]];
    for (const id of hidden) m.hidden[domain].add(id);
    if (domain === 'verts') {
      for (const [edge, vertices] of m.edges) if (vertices.every(vertex => m.hidden.verts.has(vertex))) m.hidden.edges.add(edge);
      for (const [face, vertices] of m.faces) if (vertices.every(vertex => m.hidden.verts.has(vertex))) m.hidden.faces.add(face);
    }
    if (!p.unselected) {
      const selection = { verts: new Set(), edges: new Set(), faces: new Set() };
      const selected = new Set(m.selection[domain]);
      for (const id of hidden) selected.delete(id);
      selection[domain] = selected;
      m.selection = flushSelection(m, selection, engine.state.selectMode);
    }
    return m;
  });
  edit('mesh.reveal', 'Reveal Mesh Elements', (m, p) => {
    for (const kind of ['verts', 'edges', 'faces']) {
      for (const id of m.hidden[kind]) if (p.select) m.selection[kind].add(id);
      m.hidden[kind].clear();
    }
    return m;
  });

  objectMap('mesh.primitive_monkey_add', 'Add Monkey Head', (engine, p) => {
    engine.state = sceneOps.addPrimitive(engine.state, 'cube', {
      location: p.location, rotation: (p.rotation ?? [0, 0, 0]).map(value => value * 180 / Math.PI),
    });
    const size = (p.size ?? 2) / 2;
    engine.state.objects.at(-1).mesh = { verts: monkeyVerts.map(point => point.map(value => value * size)),
      edges: monkeyEdges.map(edge => edge.slice()), faces: monkeyFaces.map(face => face.slice()) };
  }, defs['mesh.primitive_monkey_add']);
  objectMap('mesh.primitive_quad_sphere_add', 'Add Quad Sphere', (engine, p) => {
    engine.state = sceneOps.addPrimitive(engine.state, 'uv_sphere', {
      radius: p.radius, segments: Math.max(4, p.segments * 4), ring_count: Math.max(4, p.segments * 2),
      location: p.location, rotation: (p.rotation ?? [0, 0, 0]).map(value => value * 180 / Math.PI),
    });
  }, defs['mesh.primitive_quad_sphere_add'], enumSets['mesh.primitive_quad_sphere_add']);

  // Transform tools accept vectors explicitly so the same operators work without a viewport drag.
  const transformCommand = (id, label, run, defaults = defs[id], enums = {}) => register(id, label, ['OBJECT', 'EDIT'], (engine, p, context) => {
    if (engine.state.mode === 'OBJECT') {
      const object = activeObject(engine);
      const axis = p.axis ?? p.orient_axis ?? 'X', dimension = { X: 0, Y: 1, Z: 2 }[axis];
      if (id === 'transform.select_orientation') { engine.state.transformOrientation = p.orientation; return; }
      if (id === 'transform.create_orientation') {
        engine.state.transformOrientations ??= {};
        const name = p.name || 'Custom';
        engine.state.transformOrientations[name] = { location: [...object.location], rotation: [...object.rotation] };
        if (p.use) engine.state.transformOrientation = name;
        return;
      }
      if (id === 'transform.delete_orientation') {
        const name = p.name || engine.state.transformOrientation;
        if (name && engine.state.transformOrientations) delete engine.state.transformOrientations[name];
        if (name && engine.state.transformOrientation === name) engine.state.transformOrientation = 'GLOBAL';
        return;
      }
      if (id === 'transform.rotate' || id === 'transform.translate' || id === 'transform.resize' || id === 'transform.transform') {
        if (id === 'transform.translate') object.location = object.location.map((x, i) => x + (p.value?.[i] ?? 0));
        else if (id === 'transform.resize') object.scale = object.scale.map((x, i) => x * (p.value?.[i] ?? 1));
        else if (id === 'transform.rotate') object.rotation[dimension] += (p.value ?? 0) * 180 / Math.PI;
      }
      return;
    }
    const object = activeObject(engine), mesh = fromEdit(object.mesh);
    const axes = p.constraint_axis?.some(Boolean) ? p.constraint_axis : [true, true, true];
    let result = mesh;
    if (id === 'transform.mirror') {
      const dimension = { X: 0, Y: 1, Z: 2 }[p.axis ?? 'X'];
      result = transform.resize(mesh, { value: [0, 1, 2].map(axis => axis === dimension ? -1 : 1) });
    } else if (id === 'transform.push_pull') result = transform.shrinkFatten(mesh, { value: -p.value });
    else if (id === 'transform.shear') {
      const axis = { X: 0, Y: 1, Z: 2 }[p.orient_axis], ortho = { X: 0, Y: 1, Z: 2 }[p.orient_axis_ortho];
      const vertices = selectedVertices(mesh), points = [...vertices].map(v => mesh.verts.get(v));
      const center = [0, 1, 2].map(i => points.reduce((sum, x) => sum + x[i], 0) / (points.length || 1));
      const shearAxis = [0, 1, 2].find(index => index !== axis && index !== ortho);
      for (const vertex of vertices) { const point = mesh.verts.get(vertex); point[ortho] -= Math.tan(p.angle) * (point[shearAxis] - center[shearAxis]); }
    } else if (id === 'transform.skin_resize') {
      for (const vertex of selectedVertices(mesh)) {
        const data = mesh.skinVertices.get(vertex) ?? { radius: [0.25, 0.25], root: false, loose: false };
        data.radius = data.radius.map((x, i) => x * (p.value?.[i] ?? 1)); mesh.skinVertices.set(vertex, data);
      }
    } else if (id === 'transform.edge_crease' || id === 'transform.edge_bevelweight') {
      const map = id.endsWith('edge_crease') ? mesh.edgeCreases : mesh.edgeBevelWeights;
      for (const edge of mesh.selection.edges) map.set(edge, p.value);
    } else if (id === 'transform.vert_crease') {
      for (const vertex of selectedVertices(mesh)) mesh.vertexCreases.set(vertex, p.value);
    } else if (id === 'transform.rotate_normal') {
      const normalsMap = cornerNormals(mesh), axis = { X: 0, Y: 1, Z: 2 }[p.orient_axis];
      const c = Math.cos(p.value), s = Math.sin(p.value), updated = new Map();
      for (const face of mesh.selection.faces) updated.set(face, normalsMap.get(face).map(n => axis === 0 ? [n[0], n[1] * c - n[2] * s, n[1] * s + n[2] * c]
        : axis === 1 ? [n[0] * c + n[2] * s, n[1], -n[0] * s + n[2] * c] : [n[0] * c - n[1] * s, n[0] * s + n[1] * c, n[2]]));
      setCustomNormals(mesh, updated);
    } else if (id === 'transform.transform') {
      const mode = p.mode;
      if (mode === 'TRANSLATION') result = transform.translate(mesh, { value: p.value?.slice(0, 3) ?? [0, 0, 0], constraintAxis: p.constraint_axis });
      else if (mode === 'ROTATION') result = transform.rotate(mesh, { value: p.value?.[0] ?? 0, axis: p.orient_axis, constraintAxis: p.constraint_axis });
      else if (mode === 'RESIZE') result = transform.resize(mesh, { value: p.value?.slice(0, 3) ?? [1, 1, 1], constraintAxis: p.constraint_axis });
    } else if (id === 'transform.bend') {
      const vertices = [...selectedVertices(mesh)], points = vertices.map(v => mesh.verts.get(v));
      if (points.length > 1) {
        const min = Math.min(...points.map(p => p[0])), max = Math.max(...points.map(p => p[0])), length = max - min;
        for (const vertex of vertices) { const point = mesh.verts.get(vertex), t = length ? (point[0] - min) / length : 0;
          const angle = (p.value?.[0] ?? 0) * t, radius = length / Math.max(Math.abs(p.value?.[0] ?? 1), 1e-8);
          point[0] = min + radius * Math.sin(angle); point[1] += radius * (1 - Math.cos(angle)); }
      }
    } else if (id === 'transform.vertex_warp') {
      for (const vertex of selectedVertices(mesh)) { const point = mesh.verts.get(vertex), t = Math.max(0, Math.min(1, (point[2] - p.min) / (p.max - p.min)));
        const angle = p.offset_angle + p.warp_angle * t, x = point[0] - p.center[0], y = point[1] - p.center[1];
        point[0] = p.center[0] + x * Math.cos(angle) - y * Math.sin(angle); point[1] = p.center[1] + x * Math.sin(angle) + y * Math.cos(angle); }
    }
    object.mesh = toEdit(result);
    void context; void axes;
  }, defaults, enums);
  for (const [id, label] of [
    ['transform.bend', 'Bend Mesh'], ['transform.create_orientation', 'Create Transform Orientation'],
    ['transform.delete_orientation', 'Delete Transform Orientation'], ['transform.edge_bevelweight', 'Set Edge Bevel Weight'],
    ['transform.edge_crease', 'Set Edge Crease'], ['transform.mirror', 'Mirror Mesh'], ['transform.push_pull', 'Push or Pull Mesh'],
    ['transform.rotate_normal', 'Rotate Normals'], ['transform.select_orientation', 'Select Transform Orientation'],
    ['transform.shear', 'Shear Mesh'], ['transform.skin_resize', 'Resize Skin Vertices'], ['transform.transform', 'Transform Mesh'],
    ['transform.vert_crease', 'Set Vertex Crease'], ['transform.vertex_warp', 'Warp Vertices'],
  ]) transformCommand(id, label, null, defs[id], enumSets[id] ?? {});

  // UV operators share the UV dispatch where possible; new helpers use the same corner-layer storage.
  edit('uv.arrange_islands', 'Arrange UV Islands', (m, p) => arrangeUVIslands(m, p), defs['uv.arrange_islands'], enumSets['uv.arrange_islands']);
  edit('uv.copy_mirrored_faces', 'Copy Mirrored UV Faces', (m, p) => uvCopyMirroredFaces(m, p), defs['uv.copy_mirrored_faces'], enumSets['uv.copy_mirrored_faces']);
  edit('uv.hide', 'Hide UVs', (m, p) => hideUV(m, p.unselected));
  edit('uv.move_on_axis', 'Move UVs on Axis', (m, p) => uvMoveOnAxis(m, p), defs['uv.move_on_axis'], enumSets['uv.move_on_axis']);
  edit('uv.reveal', 'Reveal UVs', (m, p) => revealUV(m, p.select));
  edit('uv.rip_move', 'Rip and Move UVs', (m, p, c, engine) => {
    const ripped = runUVOperator(m, 'uv.rip', { location: p['UV_OT_rip.location'] ?? p.location }, { cursor: engine.state.cursor, move: true });
    const value = p['TRANSFORM_OT_translate.value'] ?? p.value ?? [0, 0, 0];
    return runUVOperator(ripped, 'transform.translate', { value }, { cursor: engine.state.cursor.slice(0, 2) });
  });
  edit('uv.select_all', 'Select All UVs', (m, p, c, engine) => selectUVAll(m, p.action, engine.state.uvSelectMode));
  edit('uv.select_by_winding', 'Select UVs by Winding', (m, p) => selectUVWinding(m, p.winding, p.extend), defs['uv.select_by_winding'], enumSets['uv.select_by_winding']);
  edit('uv.select_mode', 'Set UV Selection Mode', (m, p, c, engine) => {
    engine.state.uvSelectMode = p.type;
    if (p.type === 'EDGE') {
      for (const [face, cycle] of m.faces) {
        uvFlags(m, 'uvSelection', face, cycle.length).fill(false);
        const edges = uvFlags(m, 'uvEdgeSelection', face, cycle.length);
        edges.fill(false);
      }
      m.uvFaceSelection.clear(); m.uvFaceSelectionExplicit = true;
    } else if (p.type === 'FACE') {
      for (const [face, cycle] of m.faces) {
        const verts = m.uvSelection?.get(face) ?? [];
        const selected = verts.length === cycle.length && verts.every(Boolean);
        if (selected) m.uvFaceSelection.add(face); else m.uvFaceSelection.delete(face);
      }
      m.uvFaceSelectionExplicit = true;
    }
    return m;
  }, defs['uv.select_mode'], enumSets['uv.select_mode']);
  edit('uv.shortest_path_select', 'Select Shortest UV Path', (m, p) => shortestUVPath(m, p));
  void meshOps; void selectedIds; void v2; void v3; void transformCommand;
}
