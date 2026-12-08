import { shuffleBlenderArray } from '../modifiers/blender-rng.js';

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

const emptySelection = () => ({ verts: new Set(), edges: new Set(), faces: new Set() });
const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const faceCenter = (mesh, face) => {
  const cycle = mesh.faces.get(face);
  return cycle.reduce((p, v) => p.map((x, i) => x + mesh.verts.get(v)[i] / cycle.length), [0, 0, 0]);
};

function faceNormal(mesh, face) {
  const cycle = mesh.faces.get(face);
  const normal = [0, 0, 0];
  for (let i = 0; i < cycle.length; i++) {
    const a = mesh.verts.get(cycle[i]), b = mesh.verts.get(cycle[(i + 1) % cycle.length]);
    normal[0] += (a[1] - b[1]) * (a[2] + b[2]);
    normal[1] += (a[2] - b[2]) * (a[0] + b[0]);
    normal[2] += (a[0] - b[0]) * (a[1] + b[1]);
  }
  const len = Math.hypot(...normal);
  return len ? normal.map(value => value / len) : [0, 0, 0];
}

function faceArea(mesh, face) {
  const cycle = mesh.faces.get(face), origin = mesh.verts.get(cycle[0]);
  let area = 0;
  for (let i = 1; i + 1 < cycle.length; i++) {
    const a = mesh.verts.get(cycle[i]), b = mesh.verts.get(cycle[i + 1]);
    const u = a.map((value, axis) => value - origin[axis]);
    const v = b.map((value, axis) => value - origin[axis]);
    area += Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2;
  }
  return area;
}

function selectionWithActive(mesh, sets, active = mesh.activeElement) {
  const value = { ...sets };
  if (active === null) value.activeElement = null;
  else if (active && value[active.domain]?.has(active.id)) value.activeElement = { ...active };
  else value.activeElement = null;
  return value;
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
  return selectionWithActive(mesh, result, selection.activeElement !== undefined ? selection.activeElement : mesh.activeElement);
}

export function selectRandom(mesh, mode, { ratio = 0.5, seed = 0, action = 'SELECT' } = {}) {
  const domain = modeDomain(mode);
  if (!Number.isFinite(ratio) || ratio < 0 || ratio > 1 || !['SELECT', 'DESELECT'].includes(action)) {
    throw new RangeError('Invalid random selection parameters');
  }
  const order = shuffleBlenderArray([...mesh[domain].keys()], seed);
  const selection = emptySelection();
  selection[domain] = new Set(mesh.selection[domain]);
  for (const id of order.slice(0, Math.trunc(Math.fround(order.length * Math.fround(ratio))))) {
    if (action === 'SELECT') selection[domain].add(id);
    else selection[domain].delete(id);
  }
  return flushSelection(mesh, selection, mode);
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

/** Convert a selected edge loop into its bounded face region. */
export function loopToRegion(mesh, mode = 'EDGE', { select_bigger: selectBigger = false, selectBigger: camel = undefined } = {}) {
  modeDomain(mode);
  if (camel !== undefined) selectBigger = camel;
  const boundary = new Set(mesh.selection.edges);
  const components = [], unseen = new Set(mesh.faces.keys());
  while (unseen.size) {
    const seed = unseen.values().next().value, component = new Set([seed]);
    unseen.delete(seed);
    for (const face of component) for (const edge of faceEdges(mesh, face)) {
      if (boundary.has(edge)) continue;
      for (const other of mesh.facesOfEdge(edge) ?? []) if (unseen.delete(other)) component.add(other);
    }
    components.push(component);
  }
  let faces = new Set();
  if (components.length > 1) {
    const chosen = components.reduce((best, component) => selectBigger
      ? component.size > best.size ? component : best
      : component.size < best.size ? component : best);
    faces = chosen;
  }
  return flushSelection(mesh, { ...emptySelection(), faces, activeElement: null }, 'FACE');
}

export const selectLoopToRegion = loopToRegion;

function shortestPath(nodes, neighbors, weight) {
  const starts = [...nodes];
  if (starts.length !== 2) return nodes;
  const [start, goal] = starts;
  const dist = new Map([[start, 0]]), prev = new Map(), open = new Set([start]);
  while (open.size) {
    let current;
    for (const node of open) if (current === undefined || dist.get(node) < dist.get(current)) current = node;
    open.delete(current);
    if (current === goal) break;
    for (const next of neighbors(current)) {
      const score = dist.get(current) + weight(current, next);
      if (score < (dist.get(next) ?? Infinity)) {
        dist.set(next, score); prev.set(next, current); open.add(next);
      }
    }
  }
  if (!dist.has(goal)) return new Set(starts);
  const path = new Set([goal]);
  for (let node = goal; node !== start;) { node = prev.get(node); if (node === undefined) return new Set(starts); path.add(node); }
  return path;
}

function pathOptions(params) {
  return {
    topology: params.use_topology_distance ?? params.useTopologyDistance ?? false,
    faceStep: params.use_face_step ?? params.useFaceStep ?? false,
  };
}

function pathVerts(mesh, seeds, { topology, faceStep }) {
  const neighbors = vert => {
    const found = new Set();
    for (const edge of mesh.vertexEdges.get(vert) ?? []) {
      const pair = mesh.edges.get(edge);
      found.add(pair[0] === vert ? pair[1] : pair[0]);
    }
    if (faceStep) {
      for (const face of mesh.faces.keys()) if (mesh.faces.get(face).includes(vert)) {
        mesh.faces.get(face).forEach(other => { if (other !== vert) found.add(other); });
      }
    }
    return found;
  };
  return shortestPath(seeds, neighbors, (a, b) => topology ? 1 : distance(mesh.verts.get(a), mesh.verts.get(b)));
}

function pathFaces(mesh, seeds, { topology, faceStep }) {
  const neighbors = face => {
    const found = faceNeighbors(mesh, face);
    if (faceStep) {
      const verts = new Set(mesh.faces.get(face));
      for (const [other, cycle] of mesh.faces) if (other !== face && cycle.some(vert => verts.has(vert))) found.add(other);
    }
    return found;
  };
  return shortestPath(seeds, neighbors, (a, b) => topology ? 1 : distance(faceCenter(mesh, a), faceCenter(mesh, b)));
}

function computeShortestPathSelect(mesh, mode, params = {}) {
  const domain = modeDomain(mode), options = pathOptions(params), selected = selectedModeElements(mesh, mode);
  if (selected.size !== 2) return flushSelection(mesh, mesh.selection, mode);
  const path = domain === 'verts' ? pathVerts(mesh, selected, options)
    : domain === 'faces' ? pathFaces(mesh, selected, options) : new Set(selected);
  const result = { ...emptySelection(), [domain]: path };
  return flushSelection(mesh, result, mode);
}

export function shortestPathSelect(mesh, mode = 'VERT', params = {}) {
  return computeShortestPathSelect(mesh, mode, params);
}

// Blender's picker needs a VIEW_3D region, so headless fixtures verify this
// same active/picked-element path search through mesh.shortest_path_select.
export function shortestPathPick(mesh, mode = 'VERT', params = {}) {
  return computeShortestPathSelect(mesh, mode, params);
}

function orderedSelected(mesh, mode, elements) {
  const domain = modeDomain(mode);
  const active = mesh.activeElement?.domain === domain ? mesh.activeElement.id : undefined;
  const adjacency = id => {
    const result = new Set();
    if (domain === 'verts') {
      for (const edge of mesh.vertexEdges.get(id) ?? []) {
        const [a, b] = mesh.edges.get(edge), other = a === id ? b : a;
        if (elements.has(other)) result.add(other);
      }
    } else if (domain === 'edges') {
      for (const vert of mesh.edges.get(id) ?? []) for (const edge of mesh.vertexEdges.get(vert) ?? []) if (edge !== id && elements.has(edge)) result.add(edge);
    } else {
      for (const face of faceNeighbors(mesh, id)) if (elements.has(face)) result.add(face);
    }
    return result;
  };
  const origin = elements.has(active) ? active : [...elements].sort((a, b) => a - b)[0];
  const ordered = [], visited = new Set();
  const visit = id => {
    if (visited.has(id)) return;
    visited.add(id); ordered.push(id);
    for (const next of [...adjacency(id)].sort((a, b) => a - b)) visit(next);
  };
  if (origin !== undefined) visit(origin);
  for (const id of [...elements].sort((a, b) => a - b)) visit(id);
  return ordered;
}

export function selectNth(mesh, mode, { skip = 1, nth = 1, offset = 0 } = {}) {
  const domain = modeDomain(mode), selected = selectedModeElements(mesh, mode);
  if (!Number.isInteger(skip) || skip < 0 || !Number.isInteger(nth) || nth < 1 || !Number.isInteger(offset)) {
    throw new RangeError('select_nth expects non-negative skip, positive nth, and integer offset');
  }
  const order = orderedSelected(mesh, mode, selected);
  const keep = new Set();
  const period = skip + nth;
  for (const [i, id] of order.entries()) {
    const position = (i + offset % Math.max(period, 1) + period) % period;
    if (position >= skip) keep.add(id);
  }
  const active = mesh.activeElement?.domain === domain && !keep.has(mesh.activeElement.id) ? null : mesh.activeElement;
  return flushSelection(mesh, { ...emptySelection(), [domain]: keep, activeElement: active }, mode);
}

function edgeDirection(mesh, edge) {
  const [a, b] = mesh.edges.get(edge), pa = mesh.verts.get(a), pb = mesh.verts.get(b);
  const d = pb.map((value, i) => value - pa[i]), length = Math.hypot(...d);
  return d.map(value => value / length);
}

function edgeDihedral(mesh, edge) {
  const faces = [...(mesh.facesOfEdge(edge) ?? [])];
  if (faces.length !== 2) return 0;
  const a = faceNormal(mesh, faces[0]), b = faceNormal(mesh, faces[1]);
  return Math.acos(Math.max(-1, Math.min(1, a.reduce((sum, value, i) => sum + value * b[i], 0))));
}

function similarValue(mesh, domain, id, type) {
  if (domain === 'faces') {
    if (type === 'AREA') return faceArea(mesh, id);
    if (type === 'SIDES') return mesh.faces.get(id).length;
    if (type === 'NORMAL') return faceNormal(mesh, id);
    if (type === 'COPLANAR') return { normal: faceNormal(mesh, id), point: faceCenter(mesh, id) };
  } else {
    if (type === 'LENGTH') {
      const [a, b] = mesh.edges.get(id); return distance(mesh.verts.get(a), mesh.verts.get(b));
    }
    if (type === 'DIR') return edgeDirection(mesh, id);
    if (type === 'FACE_ANGLE') return edgeDihedral(mesh, id);
  }
  throw new RangeError(`Unsupported select_similar type ${type} for ${domain}`);
}

function compareSimilar(value, target, compare, threshold, type) {
  if (type === 'COPLANAR') {
    const dot = Math.abs(value.normal.reduce((sum, item, i) => sum + item * target.normal[i], 0));
    const angle = Math.acos(Math.max(-1, Math.min(1, dot)));
    const planeDistance = Math.abs(value.normal.reduce((sum, item, i) => sum + item * (value.point[i] - target.point[i]), 0));
    return angle <= threshold && planeDistance <= threshold;
  }
  const vector = typeof value !== 'number', dot = vector ? value.reduce((sum, item, i) => sum + item * target[i], 0) : 0;
  const diff = vector ? Math.acos(Math.max(-1, Math.min(1, type === 'DIR' ? Math.abs(dot) : dot))) : Math.abs(value - target);
  const tolerance = type === 'SIDES' ? 0 : threshold;
  if (compare === 'EQUAL') return diff <= tolerance;
  if (compare === 'GREATER') return !vector && value > target - tolerance;
  if (compare === 'LESS') return !vector && value < target - tolerance;
  throw new RangeError(`Unsupported comparison ${compare}`);
}

export function selectSimilar(mesh, mode, { type, compare = 'EQUAL', threshold = 0.01 } = {}) {
  const domain = modeDomain(mode), selected = selectedModeElements(mesh, mode);
  const normalized = ({ FACE_AREA: 'AREA', FACE_SIDES: 'SIDES', FACE_NORMAL: 'NORMAL', FACE_COPLANAR: 'COPLANAR',
    EDGE_LENGTH: 'LENGTH', EDGE_DIR: 'DIR', EDGE_FACE_ANGLE: 'FACE_ANGLE' })[type] ?? type;
  const supported = domain === 'faces' ? ['AREA', 'SIDES', 'NORMAL', 'COPLANAR'] : ['LENGTH', 'DIR', 'FACE_ANGLE'];
  if (!supported.includes(normalized)) throw new RangeError(`Unsupported select_similar type ${type} in ${mode} mode`);
  const activeId = mesh.activeElement?.domain === domain && selected.has(mesh.activeElement.id) ? mesh.activeElement.id : undefined;
  const reference = activeId ?? selected.values().next().value;
  const targets = reference === undefined ? [] : [similarValue(mesh, domain, reference, normalized)];
  const matches = new Set([...mesh[domain].keys()].filter(id => {
    const value = similarValue(mesh, domain, id, normalized);
    return targets.some(target => compareSimilar(value, target, compare, threshold, normalized));
  }));
  return flushSelection(mesh, { ...emptySelection(), [domain]: new Set([...selected, ...matches]) }, mode);
}

export function selectFaceBySides(mesh, mode = 'FACE', { number = 4, type = 'EQUAL', extend = true } = {}) {
  modeDomain(mode);
  const matches = new Set([...mesh.faces].filter(([, cycle]) => type === 'EQUAL' ? cycle.length === number
    : type === 'NOTEQUAL' ? cycle.length !== number : type === 'GREATER' ? cycle.length > number : cycle.length < number).map(([id]) => id));
  if (extend) for (const face of mesh.selection.faces) matches.add(face);
  return flushSelection(mesh, { ...emptySelection(), faces: matches,
    activeElement: extend ? mesh.activeElement : null }, 'FACE');
}

export function selectNonManifold(mesh, mode = 'EDGE', { extend = false, use_wire = true, use_boundary = true,
  use_multi_face = true, use_non_contiguous = true, use_verts = false } = {}) {
  const edges = new Set(extend ? mesh.selection.edges : []);
  for (const [edge, incident] of mesh.edgeFaces) {
    let select = (incident.size === 0 && use_wire) || (incident.size === 1 && use_boundary) || (incident.size > 2 && use_multi_face);
    if (!select && incident.size === 2 && use_non_contiguous) {
      const [a, b] = [...incident], edgeEnds = mesh.edges.get(edge);
      const direction = face => {
        const cycle = mesh.faces.get(face);
        for (let i = 0; i < cycle.length; i++) if (mesh.edgeBetween(cycle[i], cycle[(i + 1) % cycle.length]) === edge) {
          return cycle[i] === edgeEnds[0];
        }
        return false;
      };
      select = direction(a) === direction(b);
    }
    if (select) edges.add(edge);
  }
  const verts = new Set(extend ? mesh.selection.verts : []);
  if (use_verts) {
    for (const edge of edges) mesh.edges.get(edge).forEach(vert => verts.add(vert));
    for (const [edge, incident] of mesh.edgeFaces) if (!incident.size) mesh.edges.get(edge).forEach(vert => verts.add(vert));
    for (const [vert, linked] of mesh.vertexEdges) if (!linked.size) verts.add(vert);
  }
  return flushSelection(mesh, { verts, edges, faces: new Set(extend ? mesh.selection.faces : []) }, mode);
}

export function selectLoose(mesh, mode = 'VERT', { extend = false } = {}) {
  const domain = modeDomain(mode), verts = new Set(extend ? mesh.selection.verts : []), edges = new Set(extend ? mesh.selection.edges : []);
  if (domain === 'verts') {
    for (const [vert, linked] of mesh.vertexEdges) if (linked.size === 0) verts.add(vert);
  } else {
    for (const [edge, faces] of mesh.edgeFaces) if (!faces.size) edges.add(edge);
  }
  return flushSelection(mesh, { verts, edges, faces: new Set(extend ? mesh.selection.faces : []) }, mode);
}

export function selectInteriorFaces(mesh, mode = 'FACE') {
  modeDomain(mode);
  const faces = new Set(mesh.selection.faces);
  for (const [face, cycle] of mesh.faces) {
    const edges = cycle.map((a, i) => mesh.edgeBetween(a, cycle[(i + 1) % cycle.length]));
    // Blender treats boundary and multi-face edges as non-manifold here.
    if (edges.every(edge => mesh.facesOfEdge(edge).size !== 2)) faces.add(face);
  }
  return flushSelection(mesh, { ...mesh.selection, faces }, mode);
}

function markedEdges(mesh) {
  const edges = new Set();
  if (mesh.selection.faces.size) {
    for (const face of mesh.selection.faces) faceEdges(mesh, face).forEach(edge => edges.add(edge));
  } else if (mesh.selection.edges.size) {
    for (const edge of mesh.selection.edges) edges.add(edge);
  } else {
    for (const [edge, [a, b]] of mesh.edges) if (mesh.selection.verts.has(a) && mesh.selection.verts.has(b)) edges.add(edge);
  }
  return edges;
}

export function markSeam(mesh, { clear = false } = {}) {
  if (!mesh.seams) mesh.seams = new Set();
  for (const edge of markedEdges(mesh)) clear ? mesh.seams.delete(edge) : mesh.seams.add(edge);
  return mesh;
}

export function markSharp(mesh, { clear = false, use_verts = false } = {}) {
  if (!mesh.sharpEdges) mesh.sharpEdges = new Set();
  const edges = markedEdges(mesh);
  if (use_verts) for (const [edge, [a, b]] of mesh.edges) {
    if (mesh.selection.verts.has(a) && mesh.selection.verts.has(b)) edges.add(edge);
  }
  for (const edge of edges) clear ? mesh.sharpEdges.delete(edge) : mesh.sharpEdges.add(edge);
  return mesh;
}
