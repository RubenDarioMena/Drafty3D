import { Mesh, cornerNormals, setCustomNormals } from '../mesh.js';
import { recalcNormals, flipNormals } from './normals.js';
import { smoothLaplacianEditMode } from './laplacian-smooth.js';
import { createBlenderRngFromSeed } from '../modifiers/blender-rng.js';
import { KDTree3D } from '../uv/kdtree.js';
import { convexHull } from './convex-hull.js';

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

function rebuildAfterWeld(base, representative, clusterMembers, positions, selected, useUnselected, edges = base.edges) {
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
  for (const [old, [a, b]] of edges) {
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
  // A replacement loop colliding with a surviving face keeps that face's
  // winding, corner data and slot, even if the replacement was visited first.
  const survivingFaces = new Map();
  for (const [face, cycle] of base.faces) {
    if (cycle.every(v => representative.get(v) === v)) {
      survivingFaces.set(faceKey(cycle.map(v => remap.get(v))), face);
    }
  }
  const seenFaces = new Set();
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
    if (seenFaces.has(signature) || (survivingFaces.has(signature) && survivingFaces.get(signature) !== oldFace)) continue;
    seenFaces.add(signature);
    const face = remapFace(result, base, oldFace, cycle, entries.map(entry => entry.index));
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

// BMesh collapses a connected set of selected edges to the mean of their
// midpoints. Junctions therefore contribute once per incident selected edge.
export function collapseEdgeComponents(base, selectMode) {
  if (!base.selection.edges.size) return clone(base);
  const representatives = new Map(), members = new Map(), positions = new Map();
  const pending = new Set([...base.edges.keys()].filter(edge => base.selection.edges.has(edge)));
  const replacedEdges = new Set();
  while (pending.size) {
    const component = new Set([pending.values().next().value]), vertices = new Set();
    const center = [0, 0, 0];
    let root;
    for (const edge of component) {
      // The weld retains v1 of the last edge reached in the connected walk.
      root = base.edges.get(edge)[0];
      pending.delete(edge);
      for (const v of base.edges.get(edge)) {
        vertices.add(v);
        base.verts.get(v).forEach((x, axis) => { center[axis] += x; });
        for (const next of base.vertexEdges.get(v)) if (pending.has(next)) component.add(next);
      }
    }
    for (const v of vertices) {
      representatives.set(v, root);
      if (v !== root) for (const edge of base.vertexEdges.get(v)) replacedEdges.add(edge);
    }
    members.set(root, [...vertices]);
    positions.set(root, center.map(x => x / (2 * component.size)));
  }
  for (const [v, point] of base.verts) if (!representatives.has(v)) {
    representatives.set(v, v);
    members.set(v, [v]);
    positions.set(v, point);
  }
  // Surviving edges keep their slots. Edges that require a new endpoint are appended.
  const edges = [...base.edges].sort(([a], [b]) => Number(replacedEdges.has(a)) - Number(replacedEdges.has(b)));
  const mesh = rebuildAfterWeld(base, representatives, members, positions, base.selection.verts, false, edges);
  if (selectMode !== 'VERT') mesh.selection.verts.clear();
  return mesh;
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
  const tree = new KDTree3D(), anchors = new KDTree3D();
  for (const [id, point] of base.verts) {
    if (selected.has(id)) tree.insert(point, id);
    else if (use_unselected) anchors.insert(point, id);
  }
  tree.balance();
  anchors.balance();
  const representative = new Map(), members = new Map(), positions = new Map();
  const groups = new Map();
  for (const [id, point] of base.verts) {
    if (!selected.has(id)) {
      if (!groups.has(id)) groups.set(id, [id]);
    } else if (anchors.nodes.length) {
      const nearest = anchors.find(point);
      if (nearest.distance > Math.fround(threshold)) continue;
      if (!groups.has(nearest.index)) groups.set(nearest.index, [nearest.index]);
      groups.get(nearest.index).push(id);
      representative.set(id, nearest.index);
    }
  }
  // Blender visits the balanced node array when choosing surviving vertices.
  for (const node of tree.nodes) {
    if (representative.has(node.index)) continue;
    const group = [node.index];
    representative.set(node.index, node.index);
    for (const hit of tree.findRange(node.point, threshold)) {
      if (representative.has(hit.index)) continue;
      group.push(hit.index);
      representative.set(hit.index, node.index);
    }
    groups.set(node.index, group);
  }
  for (const [chosen, group] of groups) {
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
  // Blender assigns one BLI_rng_get_float key per selected element and orders
  // those records by key. The random values are float32, like BLI_rng_get_float.
  const rng = createBlenderRngFromSeed(seed);
  return values.map((value, index) => ({ value, index, key: rng.getFloat() }))
    .sort((a, b) => a.key - b.key || a.index - b.index)
    .map(entry => entry.value);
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
  return smoothLaplacianEditMode(base, { repeat, lambda_factor, lambda_border, preserve_volume,
    use_x, use_y, use_z, selected });
}

const add3 = (a, b) => a.map((value, axis) => value + b[axis]);
const sub3 = (a, b) => a.map((value, axis) => value - b[axis]);
const scale3 = (a, amount) => a.map(value => value * amount);
const dot3 = (a, b) => a.reduce((sum, value, axis) => sum + value * b[axis], 0);
const length3 = a => Math.hypot(...a);
const normalize3 = a => { const length = length3(a); return length ? scale3(a, 1 / length) : [0, 0, 0]; };

function gridRailFrame(near, far, index) {
  const tangent = (from, to) => normalize3(add3(
    normalize3(sub3(near[to], near[from])), normalize3(sub3(far[to], far[from]))));
  let direction = index === near.length - 1 ? tangent(index - 1, index) : tangent(index, index + 1);
  if (index > 0 && index < near.length - 1) direction = normalize3(add3(direction, tangent(index - 1, index)));
  const a = near[index], base = sub3(far[index], a), baseLength = length3(base);
  const side = add3(scale3(base, 0.5), scale3(direction, baseLength));
  const normal = cross(base, side), area = length3(normal);
  return { a, base, side, normal: scale3(normal, 1 / (area || 1)), area };
}

function gridTransferPoint(point, source, target) {
  if (!source.area) return add3(add3(target.a, scale3(target.base, 1 / 3)), scale3(target.side, 1 / 3));
  const delta = sub3(point, source.a);
  const u = dot3(cross(delta, source.side), source.normal) / source.area;
  const v = dot3(cross(source.base, delta), source.normal) / source.area;
  const height = dot3(delta, source.normal) * Math.sqrt(target.area / source.area);
  return add3(add3(add3(target.a, scale3(target.base, u)), scale3(target.side, v)), scale3(target.normal, height));
}

function gridInterpSimple(first, last, near, far, u, v) {
  const weights = [1 / u, 1 / (1 - u), 1 / v, 1 / (1 - v)];
  const total = weights.reduce((sum, value) => sum + value, 0);
  return [first, last, near, far].reduce((sum, point, index) =>
    add3(sum, scale3(point, weights[index] / total)), [0, 0, 0]);
}

function selectedEdgeCycles(mesh) {
  const selected = mesh.selection.edges.size ? [...mesh.selection.edges] : [...mesh.edges]
    .filter(([, [a, b]]) => mesh.selection.verts.has(a) && mesh.selection.verts.has(b))
    .filter(([edge]) => mesh.facesOfEdge(edge).size < 2).map(([edge]) => edge);
  const remaining = new Set(selected.filter(edge => mesh.edges.has(edge))), cycles = [];
  while (remaining.size) {
    const component = new Set([remaining.values().next().value]);
    for (const edge of component) for (const vertex of mesh.edges.get(edge)) {
      for (const adjacent of mesh.vertexEdges.get(vertex) ?? []) if (remaining.has(adjacent)) component.add(adjacent);
    }
    for (const edge of component) remaining.delete(edge);
    const links = new Map();
    for (const edge of component) for (const vertex of mesh.edges.get(edge)) {
      const atVertex = links.get(vertex) ?? []; atVertex.push(edge); links.set(vertex, atVertex);
    }
    if (links.size < 4 || links.size !== component.size || [...links.values()].some(edges => edges.length !== 2)) continue;

    const next = new Map(); let hasBoundaryFace = false, conflict = false;
    for (const edge of component) {
      const face = [...mesh.facesOfEdge(edge)][0];
      if (face === undefined || mesh.facesOfEdge(edge).size !== 1) continue;
      const [a, b] = mesh.edges.get(edge), faceCycle = mesh.faces.get(face);
      let direction;
      for (let index = 0; index < faceCycle.length; index++) {
        const from = faceCycle[index], to = faceCycle[(index + 1) % faceCycle.length];
        if (from === a && to === b || from === b && to === a) { direction = [to, from]; break; }
      }
      if (!direction) continue;
      hasBoundaryFace = true;
      if (next.has(direction[0]) && next.get(direction[0]) !== direction[1]) conflict = true;
      next.set(direction[0], direction[1]);
    }
    let cycle;
    if (hasBoundaryFace) {
      if (conflict || next.size !== component.size) continue;
      const start = Math.min(...next.keys()); cycle = [start]; let current = start;
      while (cycle.length <= component.size) {
        current = next.get(current);
        if (current === start) break;
        if (current === undefined || cycle.includes(current)) break;
        cycle.push(current);
      }
      if (current !== start || cycle.length !== component.size) continue;
    } else {
      const firstEdge = [...component].sort((a, b) => a - b)[0];
      const start = mesh.edges.get(firstEdge)[0]; cycle = [start]; let current = start, previous;
      while (cycle.length <= component.size) {
        const edge = links.get(current)?.find(candidate => candidate !== previous);
        if (edge === undefined) break;
        const [a, b] = mesh.edges.get(edge), following = a === current ? b : a;
        previous = edge;
        if (following === start) break;
        if (cycle.includes(following)) break;
        cycle.push(following); current = following;
      }
      if (cycle.length !== component.size || !links.get(current)?.some(edge => mesh.edges.get(edge).includes(start))) continue;
      // Wire contours have no face winding. Preserve the edge walk but choose
      // Blender's stable normal-facing direction for the loop sequence.
      const normal = [0, 0, 0];
      for (let index = 0; index < cycle.length; index++) {
        const a = mesh.verts.get(cycle[index]), b = mesh.verts.get(cycle[(index + 1) % cycle.length]);
        normal[0] += (a[1] - b[1]) * (a[2] + b[2]);
        normal[1] += (a[2] - b[2]) * (a[0] + b[0]);
        normal[2] += (a[0] - b[0]) * (a[1] + b[1]);
      }
      const axis = normal.map(Math.abs).indexOf(Math.max(...normal.map(Math.abs)));
      if (normal[axis] > 0) cycle = [cycle[0], ...cycle.slice(1).reverse()];
    }
    cycles.push(cycle);
  }
  return cycles;
}

function selectedEdgeRailPair(mesh) {
  const selected = mesh.selection.edges.size ? [...mesh.selection.edges] : [...mesh.edges]
    .filter(([, [a, b]]) => mesh.selection.verts.has(a) && mesh.selection.verts.has(b))
    .filter(([edge]) => mesh.facesOfEdge(edge).size < 2).map(([edge]) => edge);
  const remaining = new Set(selected.filter(edge => mesh.edges.has(edge))), paths = [];
  while (remaining.size) {
    const component = new Set([remaining.values().next().value]);
    for (const edge of component) for (const vertex of mesh.edges.get(edge)) {
      for (const adjacent of mesh.vertexEdges.get(vertex) ?? []) if (remaining.has(adjacent)) component.add(adjacent);
    }
    for (const edge of component) remaining.delete(edge);
    const links = new Map();
    for (const edge of component) for (const vertex of mesh.edges.get(edge)) {
      const atVertex = links.get(vertex) ?? []; atVertex.push(edge); links.set(vertex, atVertex);
    }
    const endpoints = [...links].filter(([, edges]) => edges.length === 1).map(([vertex]) => vertex);
    if (endpoints.length !== 2 || [...links.values()].some(edges => edges.length > 2)) continue;
    const first = mesh.edges.get(component.values().next().value);
    const start = endpoints.includes(first[0]) ? first[0] : endpoints.includes(first[1]) ? first[1] : Math.min(...endpoints);
    const path = [start]; let current = start, previous;
    while (path.length <= component.size) {
      const edge = links.get(current)?.find(candidate => candidate !== previous);
      if (edge === undefined) break;
      const [a, b] = mesh.edges.get(edge), following = a === current ? b : a;
      previous = edge;
      if (path.includes(following)) break;
      path.push(following); current = following;
    }
    if (path.length === component.size + 1 && endpoints.includes(path.at(-1))) paths.push(path);
  }
  if (paths.length !== 2 || paths[0].length !== paths[1].length) return [];
  const [first, second] = paths;
  const connected = (a, b) => {
    const edge = mesh.edgeBetween(a, b);
    return edge !== undefined && !mesh.selection.edges.has(edge) && mesh.facesOfEdge(edge).size < 2;
  };
  let railA = first, railB = second;
  if (!connected(railA[0], railB[0]) && connected(railA[0], railB.at(-1))) railB = [...railB].reverse();
  if (!connected(railA[0], railB[0]) || !connected(railA.at(-1), railB.at(-1))) return [];
  return [railA, railB];
}

function gridFillLoopAngles(mesh, loop) {
  return loop.map((vertex, index) => {
    const point = mesh.verts.get(vertex);
    const previous = sub3(mesh.verts.get(loop[(index + loop.length - 1) % loop.length]), point);
    const next = sub3(mesh.verts.get(loop[(index + 1) % loop.length]), point);
    const cosine = dot3(previous, next) / Math.sqrt(dot3(previous, previous) * dot3(next, next));
    return Math.acos(Math.max(-1, Math.min(1, cosine)));
  });
}

function gridFillSpanCalc(loopAngles) {
  const corners = loopAngles.map((angle, index) => ({ angle, index }))
    .sort((a, b) => a.angle - b.angle || a.index - b.index).slice(0, 4)
    .map(({ index }) => index).sort((a, b) => a - b);
  if (corners.length < 4) return 1;
  const sideSpans = corners.map((corner, index) =>
    (corners[(index + 1) % corners.length] - corner + loopAngles.length) % loopAngles.length);
  return Math.max(1, Math.min(...sideSpans));
}

function gridFillSingleLoopPrepare(mesh, loop, span, rows, offset, loopAngles) {
  let anchor = loop.findIndex(vertex => mesh.activeElement?.domain === 'verts' && mesh.activeElement.id === vertex);
  if (anchor < 0) {
    let sharpestAngle = Infinity;
    for (let index = 0; index < loop.length; index++) {
      const angle = loopAngles[index];
      if (angle < sharpestAngle) { anchor = index; sharpestAngle = angle; }
    }
  }
  const anchored = Array.from({ length: loop.length }, (_, index) => loop[(index + anchor) % loop.length]);
  const railLength = span + rows;
  let offsetStep = offset % railLength;
  if (offsetStep > railLength / 2) offsetStep -= railLength;
  else if (offsetStep < -railLength / 2) offsetStep += railLength;
  const shift = ((offsetStep % anchored.length) + anchored.length) % anchored.length;
  const cycle = Array.from({ length: anchored.length }, (_, index) => anchored[(index + shift) % anchored.length]);
  // edbm_fill_grid_prepare tags the other pair: the row-length paths joining
  // the ends of the span rails. bmo_grid_fill discovers those paths in BMesh
  // edge-sequence order, which determines how its grid array is oriented.
  const sideRailA = cycle.slice(span, span + rows + 1);
  const sideRailB = Array.from({ length: rows + 1 }, (_, index) =>
    cycle[(2 * span + rows + index) % cycle.length]);
  return { cycle, taggedRails: [sideRailA, sideRailB] };
}

function gridFillBMeshCycle(mesh, cycle, span, rows, taggedRails) {
  const edgeSetForRail = path => new Set(path.slice(1).map((vertex, index) =>
    mesh.edgeBetween(path[index], vertex)).filter(edge => edge !== undefined));
  const taggedEdges = taggedRails.map(edgeSetForRail);
  const firstTaggedRail = [];
  for (const edge of mesh.edges.keys()) {
    for (let rail = 0; rail < taggedEdges.length; rail++) {
      if (taggedEdges[rail].has(edge) && !firstTaggedRail.includes(rail)) firstTaggedRail.push(rail);
    }
    if (firstTaggedRail.length === taggedEdges.length) break;
  }

  // BM_mesh_edgeloops_find returns the first tagged path as loop A. When the
  // tagged A rail is found first, direction normalization starts the grid at
  // the opposite corner; rotate the boundary cycle by half its perimeter.
  if (firstTaggedRail[0] === 0) {
    const shift = span + rows;
    return [...cycle.slice(shift), ...cycle.slice(0, shift)];
  }
  return cycle;
}

function interpolateGridLayer(grid, cols, rows, getBoundaryValue, useInterpSimple) {
  const sideValues = ids => ids.map((vertex, index) => {
    const edge = index + 1 < ids.length ? [vertex, ids[index + 1]] : [ids[index - 1], vertex];
    return getBoundaryValue(vertex, edge);
  });
  const near = sideValues(grid[0]), far = sideValues(grid[rows]);
  const first = sideValues(grid.map(row => row[0])), last = sideValues(grid.map(row => row[cols]));
  const values = [...near, ...far, ...first, ...last];
  if (values.some(value => value == null)) return new Map();
  const dimension = Math.max(...values.map(value => value.length));
  const vector = value => [value[0] ?? 0, value[1] ?? 0, value[2] ?? 0];
  const near3 = near.map(vector), far3 = far.map(vector), first3 = first.map(vector), last3 = last.map(vector);
  const frames = near3.map((_, index) => gridRailFrame(near3, far3, index));
  const result = new Map();
  for (let i = 1; i < cols; i++) for (let j = rows - 1; j > 0; j--) {
    const u = i / cols, v = j / rows;
    const value = useInterpSimple
      ? gridInterpSimple(first3[j], last3[j], near3[i], far3[i], u, v)
      : gridTransferPoint(first3[j], frames[0], frames[i]).map((part, axis) =>
        part + (gridTransferPoint(last3[j], frames[cols], frames[i])[axis] - part) * u);
    const output = value.slice(0, Math.min(dimension, 3));
    for (let axis = 3; axis < dimension; axis++) {
      const bottom = near[i][axis] ?? 0, top = far[i][axis] ?? 0;
      const left = first[j][axis] ?? 0, right = last[j][axis] ?? 0;
      const corners = [near[0][axis] ?? 0, near[cols][axis] ?? 0,
        far[cols][axis] ?? 0, far[0][axis] ?? 0];
      const bilinear = (1-u)*(1-v)*corners[0] + u*(1-v)*corners[1] + u*v*corners[2] + (1-u)*v*corners[3];
      output.push((1-v)*bottom + v*top + (1-u)*left + u*right - bilinear);
    }
    result.set(`${j},${i}`, output.map(Math.fround));
  }
  return result;
}

const f32Add = (a, b) => Math.fround(Math.fround(a) + Math.fround(b));
const f32Sub = (a, b) => Math.fround(Math.fround(a) - Math.fround(b));
const f32Mul = (a, b) => Math.fround(Math.fround(a) * Math.fround(b));
const f32Div = (a, b) => Math.fround(Math.fround(a) / Math.fround(b));

function barycentricWeightsV2Quad(columns, rows, column, row) {
  // BMesh builds the normalized query from a rounded reciprocal times each
  // grid index, with its row coordinate first.
  const x = f32Mul(row, f32Div(1, rows));
  const y = f32Mul(column, f32Div(1, columns));
  const point = [x, y];
  const corners = [[x, 0], [0, y], [x, 1], [1, y]];
  const vectors = corners.map(corner => [
    f32Sub(corner[0], point[0]), f32Sub(corner[1], point[1]),
  ]);
  const lengths = vectors.map(([x, y]) => Math.fround(Math.sqrt(
    f32Add(f32Mul(x, x), f32Mul(y, y)),
  )));
  const halfAngleTangents = vectors.map((vector, index) => {
    const next = vectors[(index + 1) % vectors.length];
    const cross2 = f32Sub(f32Mul(vector[0], next[1]), f32Mul(vector[1], next[0]));
    const dot2 = f32Add(f32Mul(vector[0], next[0]), f32Mul(vector[1], next[1]));
    const lengthProduct = f32Mul(lengths[index], lengths[(index + 1) % lengths.length]);
    return f32Div(Math.abs(f32Sub(lengthProduct, dot2)), Math.abs(cross2));
  });
  const weights = vectors.map((_, index) => f32Div(
    f32Add(halfAngleTangents[(index + vectors.length - 1) % vectors.length], halfAngleTangents[index]),
    lengths[index],
  ));
  // Keep Blender's float accumulation order while normalizing the table.
  let total = f32Add(weights[1], weights[0]);
  total = f32Add(weights[2], total);
  total = f32Add(weights[3], total);
  const inverseTotal = f32Div(1, total);
  return weights.map(weight => f32Mul(weight, inverseTotal));
}

function gridCustomDataWeights(cols, rows) {
  const result = new Map();
  for (let i = 1; i < cols; i++) for (let j = rows - 1; j > 0; j--) {
    result.set(`${j},${i}`, barycentricWeightsV2Quad(cols, rows, i, rows - j));
  }
  return result;
}

function interpolateGridCustomData(grid, cols, rows, weights, getValue) {
  const result = new Map();
  for (let i = 1; i < cols; i++) for (let j = rows - 1; j > 0; j--) {
    const sourceVertices = [grid[j][0], grid[rows][i], grid[j][cols], grid[0][i]];
    const values = sourceVertices.map((vertex, source) => getValue(vertex, source, i, j));
    if (values.some(value => value == null)) continue;
    const dimension = Math.max(...values.map(value => value.length));
    const [top, left, bottom, right] = weights.get(`${j},${i}`);
    const factors = [top, left, bottom, right];
    const value = Array.from({ length: dimension }, (_, axis) => {
      let sum = Math.fround(0);
      for (let source = 0; source < sourceVertices.length; source++) {
        sum = f32Add(sum, f32Mul(values[source][axis] ?? 0, factors[source]));
      }
      return sum;
    });
    result.set(`${j},${i}`, value);
  }
  return result;
}

function fillGrid(base, settings = {}) {
  const spanWasSet = settings.span !== undefined;
  const requestedSpan = settings.span;
  const { offset = 0, use_interp_simple = false } = settings;
  if (spanWasSet && (!Number.isInteger(requestedSpan) || requestedSpan < 1) || !Number.isInteger(offset) ||
      typeof use_interp_simple !== 'boolean') throw new RangeError('Invalid grid fill settings');
  const mesh = clone(base), cycles = selectedEdgeCycles(mesh), railPair = selectedEdgeRailPair(mesh);
  const createdFaces = [], createdVerts = [], createdEdges = [];
  if (railPair.length) {
    const [nearRail, farRail] = railPair;
    for (let index = nearRail.length - 2; index >= 0; index--) {
      const face = mesh.addFace([nearRail[index], farRail[index], farRail[index + 1], nearRail[index + 1]]);
      createdFaces.push(face);
      mesh.selection.faces.add(face);
      for (const vertex of mesh.faces.get(face)) mesh.selection.verts.add(vertex);
      for (let corner = 0; corner < 4; corner++) {
        const edge = mesh.edgeBetween(mesh.faces.get(face)[corner], mesh.faces.get(face)[(corner + 1) % 4]);
        mesh.selection.edges.add(edge);
      }
    }
  }
  for (const raw of cycles) {
    const loopAngles = gridFillLoopAngles(mesh, raw);
    const cols = spanWasSet ? requestedSpan : gridFillSpanCalc(loopAngles);
    const other = raw.length / 2 - cols;
    if (!Number.isInteger(other) || other < 1) continue;
    const rows = other;
    const prepared = gridFillSingleLoopPrepare(mesh, raw, cols, rows, offset, loopAngles);
    if (!prepared) continue;
    const cycle = gridFillBMeshCycle(mesh, prepared.cycle, cols, rows, prepared.taggedRails);
    if (2 * (cols + rows) !== cycle.length) continue;
    const nearRail = cycle.slice(0, cols + 1);
    const farRail = Array.from({ length: cols + 1 }, (_, index) => cycle[2 * cols + rows - index]);
    const grid = Array.from({ length: rows + 1 }, () => Array(cols + 1));
    for (let i = 0; i <= cols; i++) grid[0][i] = nearRail[i];
    for (let i = 0; i <= cols; i++) grid[rows][i] = farRail[i];
    for (let j = 0; j <= rows; j++) grid[j][cols] = cycle[cols + j];
    for (let j = 0; j <= rows; j++) grid[rows - j][0] = cycle[(2 * cols + rows + j) % cycle.length];

    const point = id => Array.from(mesh.verts.get(id));
    const near = grid[0].map(point), far = grid[rows].map(point);
    const first = grid.map(row => point(row[0])), last = grid.map(row => point(row[cols]));
    const frames = near.map((_, index) => gridRailFrame(near, far, index));
    const getPosition = (i, j) => {
      const u = i / cols;
      return use_interp_simple ? gridInterpSimple(first[j], last[j], near[i], far[i], u, j / rows)
        : gridTransferPoint(first[j], frames[0], frames[i]).map((value, axis) =>
          value + (gridTransferPoint(last[j], frames[cols], frames[i])[axis] - value) * u);
    };
    const boundarySources = new Map();
    for (const edge of cycle.map((vertex, index) => mesh.edgeBetween(vertex, cycle[(index + 1) % cycle.length]))) {
      const face = [...mesh.facesOfEdge(edge)][0];
      if (face !== undefined) boundarySources.set(edge, face);
    }
    const sourceLoopValue = (layer, face, vertex, cornerDomain) => {
      if (face === undefined) return null;
      const faceCycle = mesh.faces.get(face), corner = faceCycle.indexOf(vertex);
      if (corner < 0) return null;
      const values = cornerDomain ? layer.data.get(face) : layer.get(face);
      return values?.[corner] ?? null;
    };
    const customDataWeights = gridCustomDataWeights(cols, rows);
    const cornerLayerValues = new Map();
    for (const layer of mesh.uvLayers.values()) {
      cornerLayerValues.set(layer, interpolateGridCustomData(grid, cols, rows, customDataWeights,
        (vertex, source, i, j) => {
          const endpoints = [[grid[j][0], grid[j + 1][0]], [grid[rows][i], grid[rows][i + 1]],
            [grid[j][cols], grid[j + 1][cols]], [grid[0][i], grid[0][i + 1]]][source];
          const edge = mesh.edgeBetween(...endpoints), face = boundarySources.get(edge);
          const value = sourceLoopValue(layer, face, vertex, false);
          return value ? Array.from(value) : null;
        }));
    }
    for (const layer of mesh.colorAttributes.values()) if (layer.domain === 'CORNER') {
      cornerLayerValues.set(layer, interpolateGridCustomData(grid, cols, rows, customDataWeights,
        (vertex, source, i, j) => {
          const endpoints = [[grid[j][0], grid[j + 1][0]], [grid[rows][i], grid[rows][i + 1]],
            [grid[j][cols], grid[j + 1][cols]], [grid[0][i], grid[0][i + 1]]][source];
          const edge = mesh.edgeBetween(...endpoints), face = boundarySources.get(edge);
          const value = sourceLoopValue(layer, face, vertex, true);
          return value ? Array.from(value) : null;
        }));
    }
    const pointLayerValues = new Map();
    for (const layer of mesh.colorAttributes.values()) if (layer.domain === 'POINT') {
      pointLayerValues.set(layer, interpolateGridCustomData(grid, cols, rows, customDataWeights,
        vertex => layer.data.get(vertex)?.slice() ?? null));
    }
    const groupLayerValues = new Map();
    for (const name of mesh.vertexGroups) {
      groupLayerValues.set(name, interpolateGridCustomData(grid, cols, rows, customDataWeights,
        vertex => [mesh.vertexGroupWeight(vertex, name)]));
    }
    const newGridVertices = new Set(), interiorCoordinates = new Map();
    for (let i = 1; i < cols; i++) for (let j = rows - 1; j > 0; j--) {
      const vertex = mesh.addVert(getPosition(i, j));
      grid[j][i] = vertex; newGridVertices.add(vertex); createdVerts.push(vertex);
      interiorCoordinates.set(vertex, [i, j]);
      for (const name of mesh.vertexGroups) {
        const value = groupLayerValues.get(name)?.get(`${j},${i}`)?.[0];
        if (value != null && value !== 0) mesh.setVertexGroupWeight(vertex, name, Math.max(0, Math.min(1, value)));
      }
      for (const layer of mesh.colorAttributes.values()) if (layer.domain === 'POINT') {
        const value = pointLayerValues.get(layer)?.get(`${j},${i}`);
        if (value) layer.data.set(vertex, value);
      }
    }
    // Face vertices are allocated column by column; BMesh then creates the
    // inner spokes row by row, left to right, before it makes any faces.
    for (let j = rows - 1; j > 0; j--) for (let i = 1; i < cols; i++) {
      const spokes = [[grid[j][i - 1], grid[j][i]], [grid[j + 1][i], grid[j][i]],
        [grid[j][i], grid[j][i + 1]]];
      for (const [a, b] of spokes) {
        const before = mesh.edges.size, edge = mesh.addEdge(a, b);
        if (mesh.edges.size !== before) createdEdges.push(edge);
      }
    }
    if (rows > 1) for (let i = 1; i < cols; i++) {
      const before = mesh.edges.size, edge = mesh.addEdge(grid[0][i], grid[1][i]);
      if (mesh.edges.size !== before) createdEdges.push(edge);
    }
    const sourceForCorner = (faceCycle, index) => {
      const vertex = faceCycle[index], nextEdge = mesh.edgeBetween(vertex, faceCycle[(index + 1) % faceCycle.length]);
      const prevEdge = mesh.edgeBetween(faceCycle[(index + faceCycle.length - 1) % faceCycle.length], vertex);
      return boundarySources.get(nextEdge) ?? boundarySources.get(prevEdge);
    };

    // Build faces from the top rail toward the bottom rail. This is BMesh's
    // face allocation order for a grid fill, independent of the loop length.
    for (let j = rows - 1; j >= 0; j--) for (let i = 0; i < cols; i++) {
      const faceCycle = [grid[j][i], grid[j][i + 1], grid[j + 1][i + 1], grid[j + 1][i]];
      const oldEdges = new Set(mesh.edges.keys());
      const face = mesh.addFace(faceCycle); createdFaces.push(face);
      for (const edge of mesh.edges.keys()) if (!oldEdges.has(edge)) createdEdges.push(edge);
      for (const layer of mesh.uvLayers.values()) {
        layer.set(face, faceCycle.map((vertex, index) => {
          const source = sourceForCorner(faceCycle, index);
          const boundaryValue = sourceLoopValue(layer, source, vertex, false);
          if (boundaryValue) return Array.from(boundaryValue);
          const coordinates = interiorCoordinates.get(vertex);
          const value = coordinates && cornerLayerValues.get(layer)?.get(`${coordinates[1]},${coordinates[0]}`);
          return value ?? [0, 0];
        }));
      }
      for (const layer of mesh.colorAttributes.values()) if (layer.domain === 'CORNER') {
        layer.data.set(face, faceCycle.map((vertex, index) => {
          const source = sourceForCorner(faceCycle, index);
          const boundaryValue = sourceLoopValue(layer, source, vertex, true);
          if (boundaryValue) return Array.from(boundaryValue);
          const coordinates = interiorCoordinates.get(vertex);
          const value = coordinates && cornerLayerValues.get(layer)?.get(`${coordinates[1]},${coordinates[0]}`);
          return value ?? [1, 1, 1, 1];
        }));
      }
      mesh.selection.faces.add(face);
    }
  }
  for (const vertex of createdVerts) mesh.selection.verts.add(vertex);
  for (const edge of createdEdges) mesh.selection.edges.add(edge);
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
