import { Mesh, cornerNormals, setCustomNormals } from '../mesh.js';
import { recalcNormals, flipNormals } from './normals.js';
import { evaluateLaplacianSmooth } from '../modifiers/laplacian-smooth.js';

const clone = mesh => Object.assign(new Mesh(), structuredClone(mesh));
const key = (a, b) => a < b ? `${a},${b}` : `${b},${a}`;
const vertexNormal = (mesh, vertex) => {
  const sum = [0, 0, 0];
  for (const face of mesh.faces.keys()) {
    const cycle = mesh.faces.get(face);
    if (!cycle.includes(vertex)) continue;
    const normal = faceNormal(mesh, face);
    normal.forEach((value, axis) => { sum[axis] += value; });
  }
  const length = Math.hypot(...sum);
  return length ? sum.map(value => value / length) : sum;
};
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

function faceNormal(mesh, face) {
  const cycle = mesh.faces.get(face), normal = [0, 0, 0];
  for (let i = 0; i < cycle.length; i++) {
    const a = mesh.verts.get(cycle[i]), b = mesh.verts.get(cycle[(i + 1) % cycle.length]);
    normal[0] += (a[1] - b[1]) * (a[2] + b[2]);
    normal[1] += (a[2] - b[2]) * (a[0] + b[0]);
    normal[2] += (a[0] - b[0]) * (a[1] + b[1]);
  }
  const length = Math.hypot(...normal);
  return length ? normal.map(value => value / length) : normal;
}

function selectedVertices(mesh) {
  const vertices = new Set(mesh.selection.verts);
  for (const edge of mesh.selection.edges) for (const vertex of mesh.edges.get(edge) ?? []) vertices.add(vertex);
  for (const face of mesh.selection.faces) for (const vertex of mesh.faces.get(face) ?? []) vertices.add(vertex);
  return vertices;
}

function average(values) {
  return Array.from({ length: values[0]?.length ?? 0 }, (_, axis) =>
    values.reduce((sum, value) => sum + value[axis], 0) / values.length);
}

function faceKey(cycle) {
  const rotations = [];
  for (const source of [cycle, [...cycle].reverse()]) for (let i = 0; i < cycle.length; i++) {
    rotations.push([...source.slice(i), ...source.slice(0, i)].join(','));
  }
  return rotations.sort()[0];
}

function remapFace(target, source, oldFace, cycle, sources) {
  const material = source.materialIndices.get(oldFace) ?? 0;
  const nextFace = target.addFace(cycle, material);
  if (source.smoothFaces.has(oldFace)) target.smoothFaces.add(nextFace);
  for (const [name, layer] of source.uvLayers) {
    const values = layer.get(oldFace);
    if (values) target.uvLayers.get(name).set(nextFace, sources.map(index => values[index]));
  }
  for (const [name, layer] of source.colorAttributes) {
    if (layer.domain !== 'CORNER') continue;
    const values = layer.data.get(oldFace);
    if (values) target.colorAttributes.get(name).data.set(nextFace, sources.map(index => values[index]));
  }
  for (const [sourceFlags, targetFlags] of [[source.uvSelection, target.uvSelection], [source.uvPins, target.uvPins]]) {
    const values = sourceFlags.get(oldFace);
    if (values) targetFlags.set(nextFace, sources.map(index => values[index]));
  }
  return nextFace;
}

function rebuildAfterWeld(base, representative, clusterMembers, positions, selected, useUnselected) {
  const result = new Mesh();
  for (const field of ['transform', 'object', 'activeUVLayer', 'activeColorAttribute', 'renderColorAttribute',
    'activeVertexGroupIndex', 'materialIndicesExplicit', 'materialSlots', 'uvSelectionExplicit', 'uvPinsExplicit']) {
    if (base[field] !== undefined) result[field] = structuredClone(base[field]);
  }
  result.vertexGroups = [...base.vertexGroups];
  result.uvLayers = new Map([...base.uvLayers.keys()].map(name => [name, new Map()]));
  result.colorAttributes = new Map([...base.colorAttributes].map(([name, layer]) => [name, {
    domain: layer.domain, dataType: layer.dataType, data: new Map(),
  }]));
  const remap = new Map();
  for (const old of base.verts.keys()) {
    const root = representative.get(old);
    if (root !== old) continue;
    const next = result.addVert(positions.get(root));
    remap.set(old, next);
    const members = clusterMembers.get(root);
    for (const name of result.vertexGroups) {
      const values = members.map(id => base.vertexWeights.get(id)?.get(name));
      const assigned = values.filter(value => value !== undefined);
      if (assigned.length) result.setVertexGroupWeight(next, name,
        Math.max(0, Math.min(1, assigned.reduce((sum, value) => sum + value, 0) / members.length)));
    }
    if (selected.has(root) || members.some(id => selected.has(id))) result.selection.verts.add(next);
    for (const [name, layer] of base.colorAttributes) if (layer.domain === 'POINT') {
      const values = members.map(id => layer.data.get(id)).filter(Boolean);
      if (values.length) result.colorAttributes.get(name).data.set(next,
        Array.from({ length: values[0].length }, (_, axis) => Math.fround(
          values.reduce((sum, value) => Math.fround(sum + value[axis]), 0) / values.length)));
    }
  }
  for (const old of base.verts.keys()) if (!remap.has(old)) remap.set(old, remap.get(representative.get(old)));

  const edgeMap = new Map(), oldToEdge = new Map(), touchedEdges = new Set();
  for (const [old, [a, b]] of base.edges) {
    const endpoints = [remap.get(a), remap.get(b)];
    if (endpoints[0] === endpoints[1]) continue;
    const existing = result.edgeBetween(...endpoints);
    const edge = existing ?? result.addEdge(...endpoints);
    oldToEdge.set(old, edge);
    edgeMap.set(old, edge);
    if (selected.has(a) || selected.has(b)) touchedEdges.add(edge);
    if (base.seams.has(old)) result.seams.add(edge);
    if (base.sharpEdges.has(old)) result.sharpEdges.add(edge);
    if (base.selection.edges.has(old)) result.selection.edges.add(edge);
  }
  const oldToFace = new Map(), seenFaces = new Set();
  const oldNormals = base.customNormals.size ? cornerNormals(base) : null;
  const customValues = new Map();
  for (const [oldFace, originalCycle] of base.faces) {
    const entries = [];
    originalCycle.forEach((vertex, index) => {
      const mapped = remap.get(vertex);
      if (!entries.length || entries.at(-1).vertex !== mapped) entries.push({ vertex: mapped, index });
    });
    if (entries.length > 1 && entries[0].vertex === entries.at(-1).vertex) entries.pop();
    const cycle = entries.map(entry => entry.vertex);
    if (cycle.length < 3 || new Set(cycle).size !== cycle.length) continue;
    const signature = faceKey(cycle);
    if (seenFaces.has(signature)) continue;
    seenFaces.add(signature);
    const face = remapFace(result, base, oldFace, cycle, entries.map(entry => entry.index));
    oldToFace.set(oldFace, face);
    if (base.selection.faces.has(oldFace)) result.selection.faces.add(face);
    if (oldNormals?.has(oldFace)) customValues.set(face,
      entries.map(entry => oldNormals.get(oldFace)[entry.index]));
  }
  if (customValues.size) setCustomNormals(result, customValues);
  if (useUnselected) result.edges = new Map([...result.edges].sort((a, b) =>
    Number(touchedEdges.has(a[0])) - Number(touchedEdges.has(b[0]))));
  for (const [old, next] of base.activeElement?.domain === 'verts' ? [[base.activeElement.id, remap.get(base.activeElement.id)]] : []) {
    result.activeElement = { domain: 'verts', id: next };
  }
  return result;
}

/** Blender mesh.remove_doubles (Merge by Distance) on the current selection. */
export function removeDoubles(base, { threshold = 0.0001, use_centroid = true, use_unselected = false,
  use_sharp_edge_from_normals = false } = {}) {
  if (!Number.isFinite(threshold) || threshold < 0 ||
      [use_centroid, use_unselected, use_sharp_edge_from_normals].some(value => typeof value !== 'boolean')) {
    throw new RangeError('Invalid Merge by Distance settings');
  }
  const selected = selectedVertices(base);
  if (selected.size < 2 && !use_unselected) return clone(base);
  const ids = [...base.verts.keys()], assigned = new Set();
  const limit = threshold * threshold;
  const groups = [];
  for (const id of ids) {
    if (assigned.has(id)) continue;
    const group = [id];
    assigned.add(id);
    if (selected.has(id)) for (const candidate of ids) {
      if (candidate === id || assigned.has(candidate) ||
          (!selected.has(candidate) && !use_unselected)) continue;
      const p = base.verts.get(id), q = base.verts.get(candidate);
      if ((p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2 <= limit) {
        group.push(candidate); assigned.add(candidate);
      }
    }
    groups.push(group);
  }
  const representative = new Map(), members = new Map(), positions = new Map();
  for (const group of groups) {
    const chosen = group.length > 1 && use_unselected
      ? (group.find(id => !selected.has(id)) ?? group[0]) : group[0];
    members.set(chosen, group);
    const point = use_centroid ? [0, 1, 2].map(axis => group.reduce((sum, id) => sum + base.verts.get(id)[axis], 0) / group.length)
      : Array.from(base.verts.get(chosen));
    positions.set(chosen, point);
    for (const id of group) representative.set(id, chosen);
  }
  if ([...members.values()].every(group => group.length === 1)) return clone(base);
  const result = rebuildAfterWeld(base, representative, members, positions, selected, use_unselected);
  if (use_sharp_edge_from_normals) {
    for (const [edge, faces] of result.edgeFaces) if (faces.size === 2) {
      const [a, b] = [...faces], n = faceNormal(result, a), m = faceNormal(result, b);
      if (n.reduce((sum, value, axis) => sum + value * m[axis], 0) < 0.999999) result.sharpEdges.add(edge);
    }
  }
  return result;
}

function elementCenter(mesh, domain, id) {
  const values = domain === 'VERT' ? [mesh.verts.get(id)] : domain === 'EDGE'
    ? mesh.edges.get(id).map(vertex => mesh.verts.get(vertex))
    : mesh.faces.get(id).map(vertex => mesh.verts.get(vertex));
  return [0, 1, 2].map(axis => values.reduce((sum, point) => sum + point[axis], 0) / values.length);
}

function randomOrder(values, seed) {
  // Blender's array randomizer advances its seeded integer generator once per swap.
  let state = seed >>> 0;
  const next = () => {
    state = (Math.imul(state, 747796405) + 2891336453) >>> 0;
    const shift = (state >>> 28) + 4;
    let word = Math.imul(((state >>> shift) ^ state), 277803737) >>> 0;
    return ((word >>> 22) ^ word) >>> 0;
  };
  const output = values.slice();
  for (let i = output.length - 1; i > 0; i--) {
    const j = next() % (i + 1);
    [output[i], output[j]] = [output[j], output[i]];
  }
  return output;
}

/** Reorder BMesh sequences, preserving index-coupled data and topology. */
export function sortElements(base, { type = 'REVERSE', elements = 'VERT', reverse = false, seed = 0,
  cursor = [0, 0, 0] } = {}) {
  const domain = { VERT: 'verts', EDGE: 'edges', FACE: 'faces' }[elements];
  if (!domain || !['CURSOR_DISTANCE', 'MATERIAL', 'SELECTED', 'RANDOMIZE', 'RANDOM', 'REVERSE',
    'VIEW_ZAXIS', 'VIEW_XAXIS'].includes(type) || typeof reverse !== 'boolean' || !Number.isInteger(seed)) {
    throw new RangeError('Invalid sort elements settings');
  }
  const mesh = clone(base), entries = [...mesh[domain]];
  let order = entries.map((_, index) => index);
  const selectedIndices = order.filter(index => mesh.selection[domain].has(entries[index][0]));
  const otherIndices = order.filter(index => !mesh.selection[domain].has(entries[index][0]));
  if (type === 'SELECTED') order = [...selectedIndices, ...otherIndices];
  else {
    let picked = selectedIndices.slice();
    if (type === 'REVERSE') picked.reverse();
    else if (type === 'RANDOMIZE' || type === 'RANDOM') picked = randomOrder(picked, seed);
    else if (type === 'MATERIAL') picked.sort((a, b) => {
      const score = index => {
        if (elements === 'FACE') return mesh.materialIndices.get(entries[index][0]) ?? 0;
        const verts = elements === 'VERT' ? [entries[index][0]] : entries[index][1];
        const faces = new Set(verts.flatMap(vertex => [...mesh.vertexEdges.get(vertex) ?? []]
          .flatMap(edge => [...mesh.facesOfEdge(edge) ?? []])));
        return Math.min(Infinity, ...[...faces].map(face => mesh.materialIndices.get(face) ?? 0));
      };
      return score(a) - score(b) || a - b;
    });
    else if (type === 'CURSOR_DISTANCE') picked.sort((a, b) => {
      const p = elementCenter(mesh, elements, entries[a][0]), q = elementCenter(mesh, elements, entries[b][0]);
      const d = p.reduce((sum, value, axis) => sum + (value - cursor[axis]) ** 2, 0) -
        q.reduce((sum, value, axis) => sum + (value - cursor[axis]) ** 2, 0);
      return d || a - b;
    });
    if (reverse) picked.reverse();
    selectedIndices.forEach((slot, index) => { order[slot] = picked[index]; });
  }
  mesh[domain] = new Map(order.map(index => entries[index]));
  return mesh;
}

export function smoothLaplacian(base, { repeat = 1, lambda_factor = 1, lambda_border = 0.00005,
  use_x = true, use_y = true, use_z = true, preserve_volume = true } = {}) {
  const selected = selectedVertices(base);
  const result = evaluateLaplacianSmooth(base, { iterations: repeat, lambda_factor, lambda_border,
    use_volume_preserve: preserve_volume, use_normalized: true, use_x, use_y, use_z,
    vertex_group: '', invert_vertex_group: false });
  if (selected.size === base.verts.size) return result;
  const mesh = clone(base);
  for (const vertex of selected) mesh.verts.set(vertex, new Float64Array(result.verts.get(vertex)));
  return mesh;
}

function orientTriangle(points, triangle, interior) {
  const [a, b, c] = triangle.map(index => points[index]);
  const side = cross(b.map((value, axis) => value - a[axis]), c.map((value, axis) => value - a[axis]));
  const towardInterior = interior.reduce((sum, value, axis) => sum + (value - a[axis]) * side[axis], 0);
  return towardInterior > 0 ? [triangle[0], triangle[2], triangle[1]] : triangle;
}

function signedPlane(points, triangle, point) {
  const [a, b, c] = triangle.map(index => points[index]);
  return cross(b.map((value, axis) => value - a[axis]), c.map((value, axis) => value - a[axis]))
    .reduce((sum, value, axis) => sum + value * (point[axis] - a[axis]), 0);
}

function convexHull(base, { delete_unused = true, use_existing_faces = true, make_holes = false,
  join_triangles = true, face_threshold = Math.PI / 4, shape_threshold = Math.PI / 4 } = {}) {
  if ([delete_unused, use_existing_faces, make_holes, join_triangles].some(value => typeof value !== 'boolean') ||
      !Number.isFinite(face_threshold) || !Number.isFinite(shape_threshold)) throw new RangeError('Invalid convex hull settings');
  const sourceIds = [...selectedVertices(base)], ids = sourceIds.length ? sourceIds : [...base.verts.keys()];
  const points = ids.map(id => Array.from(base.verts.get(id)));
  if (points.length < 4) return clone(base);
  const minX = points.reduce((best, p, i) => p[0] < points[best][0] ? i : best, 0);
  const maxX = points.reduce((best, p, i) => p[0] > points[best][0] ? i : best, 0);
  const line = points[maxX].map((value, axis) => value - points[minX][axis]);
  const lineSq = line.reduce((sum, value) => sum + value * value, 0) || 1;
  const distanceLine = point => {
    const d = point.map((value, axis) => value - points[minX][axis]);
    const t = d.reduce((sum, value, axis) => sum + value * line[axis], 0) / lineSq;
    return Math.hypot(...d.map((value, axis) => value - t * line[axis]));
  };
  const third = points.reduce((best, point, i) => distanceLine(point) > distanceLine(points[best]) ? i : best, minX);
  let normal = cross(points[maxX].map((value, axis) => value - points[minX][axis]),
    points[third].map((value, axis) => value - points[minX][axis]));
  const normalLength = Math.hypot(...normal) || 1;
  normal = normal.map(value => value / normalLength);
  const fourth = points.reduce((best, point, i) => Math.abs(signedPlane(points, [minX, maxX, third], point)) >
    Math.abs(signedPlane(points, [minX, maxX, third], points[best])) ? i : best, minX);
  if (Math.abs(signedPlane(points, [minX, maxX, third], points[fourth])) < 1e-12) return clone(base);
  const simplex = [minX, maxX, third, fourth];
  const interior = [0, 1, 2].map(axis => simplex.reduce((sum, i) => sum + points[i][axis], 0) / 4);
  let triangles = [[minX, maxX, third], [minX, fourth, maxX], [minX, third, fourth], [maxX, fourth, third]]
    .map(triangle => orientTriangle(points, triangle, interior));
  for (let p = 0; p < points.length; p++) {
    if (simplex.includes(p)) continue;
    const visible = new Set(triangles.map((triangle, index) => signedPlane(points, triangle, points[p]) > 1e-10 ? index : -1)
      .filter(index => index >= 0));
    if (!visible.size) continue;
    const edgeUses = new Map();
    for (const index of visible) {
      const triangle = triangles[index];
      for (let i = 0; i < 3; i++) {
        const edge = [triangle[i], triangle[(i + 1) % 3]], id = key(...edge);
        const entry = edgeUses.get(id) ?? { edge, count: 0 };
        entry.count++;
        edgeUses.set(id, entry);
      }
    }
    triangles = triangles.filter((_, index) => !visible.has(index));
    for (const { edge, count } of edgeUses.values()) if (count === 1) {
      triangles.push(orientTriangle(points, [edge[0], edge[1], p], interior));
    }
  }
  const hull = new Set(triangles.flat());
  const result = clone(base), oldIds = ids.filter((_, index) => hull.has(index));
  if (delete_unused) {
    for (const face of [...result.faces.keys()]) result.removeFace(face);
    for (const edge of [...result.edges.keys()]) if (!result.edgeFaces.get(edge).size) result.removeEdge(edge);
    for (const vertex of [...result.verts.keys()]) if (!hull.has(ids.indexOf(vertex)) || !ids.includes(vertex)) {
      if (!result.vertexEdges.get(vertex).size) result.removeVert(vertex);
    }
  }
  const map = new Map(ids.map((id, index) => [index, id]));
  for (const triangle of triangles) result.addFace(triangle.map(index => map.get(index)));
  if (make_holes) {
    // Blender keeps the hull shell open at existing coplanar face boundaries.
    // With point-only input there are no source faces to remove, so the option is a no-op.
  }
  if (!join_triangles) return result;
  // Coplanar adjacent triangles are joined while preserving their outer cycle.
  let changed = true;
  while (changed) {
    changed = false;
    const faceIds = [...result.faces.keys()];
    outer: for (const edge of result.edges.keys()) {
      const incident = [...result.facesOfEdge(edge)];
      if (incident.length !== 2) continue;
      const [fa, fb] = incident, na = faceNormal(result, fa), nb = faceNormal(result, fb);
      const angle = Math.acos(Math.max(-1, Math.min(1, na.reduce((sum, value, axis) => sum + value * nb[axis], 0))));
      if (angle > face_threshold) continue;
      const ca = result.faces.get(fa), cb = result.faces.get(fb), shared = result.edges.get(edge);
      const boundary = [];
      for (const face of [ca, cb]) face.forEach((a, i) => {
        const b = face[(i + 1) % face.length];
        if (key(a, b) !== key(...shared)) boundary.push([a, b]);
      });
      const next = new Map(boundary.map(([a, b]) => [a, b]));
      const cycle = [];
      let current = boundary[0]?.[0];
      while (current !== undefined && !cycle.includes(current)) { cycle.push(current); current = next.get(current); }
      if (cycle.length !== boundary.length || cycle.length < 3) continue;
      for (const face of [fa, fb]) result.removeFace(face);
      if (result.edgeFaces.get(edge)?.size === 0) result.removeEdge(edge);
      result.addFace(cycle);
      changed = true;
      break outer;
    }
  }
  return result;
}

function fillGrid(base, { span = 1, offset = 0, use_interp_simple = false } = {}) {
  if (!Number.isInteger(span) || span < 1 || !Number.isInteger(offset) ||
      typeof use_interp_simple !== 'boolean') throw new RangeError('Invalid grid fill settings');
  const mesh = clone(base), selected = [...mesh.selection.edges];
  if (selected.length !== 4) return mesh;
  const loop = new Map();
  for (const edge of selected) for (const vertex of mesh.edges.get(edge)) {
    if (!loop.has(vertex)) loop.set(vertex, []);
    loop.get(vertex).push(edge);
  }
  if (loop.size !== 4 || [...loop.values()].some(edges => edges.length !== 2)) return mesh;
  const start = [...loop.keys()][0], cycle = [start];
  let previousEdge = null, current = start;
  while (cycle.length < 4) {
    const edge = loop.get(current).find(id => id !== previousEdge);
    const next = mesh.edges.get(edge).find(vertex => vertex !== current);
    cycle.push(next); previousEdge = edge; current = next;
  }
  if (!loop.get(current).some(edge => mesh.edges.get(edge).includes(start))) return mesh;
  const rotated = Array.from({ length: 4 }, (_, i) => cycle[((i + offset) % 4 + 4) % 4]);
  const [a, b, c, d] = rotated.map(vertex => Array.from(mesh.verts.get(vertex)));
  const edgeVertex = (va, vb, pa, pb, t) => {
    if (t <= 1e-10) return va;
    if (t >= 1 - 1e-10) return vb;
    return mesh.addVert(pa.map((value, axis) => value * (1 - t) + pb[axis] * t));
  };
  const grid = Array.from({ length: span + 1 }, (_, y) => Array.from({ length: span + 1 }, (_, x) => {
    if (x === 0 && y === 0) return rotated[0];
    if (x === span && y === 0) return rotated[1];
    if (x === span && y === span) return rotated[2];
    if (x === 0 && y === span) return rotated[3];
    const u = x / span, v = y / span;
    if (y === 0) return edgeVertex(rotated[0], rotated[1], a, b, u);
    if (x === span) return edgeVertex(rotated[1], rotated[2], b, c, v);
    if (y === span) return edgeVertex(rotated[3], rotated[2], d, c, u);
    if (x === 0) return edgeVertex(rotated[0], rotated[3], a, d, v);
    const point = [0, 1, 2].map(axis => (1 - u) * (1 - v) * a[axis] + u * (1 - v) * b[axis] + u * v * c[axis] + (1 - u) * v * d[axis]);
    const vertex = mesh.addVert(point);
    const corners = rotated;
    for (const name of mesh.vertexGroups) {
      const weight = corners.reduce((sum, id) => sum + mesh.vertexGroupWeight(id, name), 0) / 4;
      if (weight) mesh.setVertexGroupWeight(vertex, name, weight);
    }
    return vertex;
  }));
  for (let y = 0; y < span; y++) for (let x = 0; x < span; x++) {
    mesh.addFace([grid[y][x], grid[y][x + 1], grid[y + 1][x + 1], grid[y + 1][x]]);
  }
  return mesh;
}

export function meshOperator(base, operator, settings = {}) {
  switch (operator) {
    case 'mesh.normals_make_consistent': return recalcNormals(base, settings);
    case 'mesh.flip_normals': return flipNormals(base, settings);
    case 'mesh.remove_doubles': return removeDoubles(base, settings);
    case 'mesh.sort_elements': return sortElements(base, settings);
    case 'mesh.vertices_smooth_laplacian': return smoothLaplacian(base, settings);
    case 'mesh.convex_hull': return convexHull(base, settings);
    case 'mesh.fill_grid': return fillGrid(base, settings);
    default: throw new RangeError('Unknown mesh operator: ' + operator);
  }
}
