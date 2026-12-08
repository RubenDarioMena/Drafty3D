import { Mesh } from '../mesh.js';

export const weldDefaults = Object.freeze({ merge_threshold: 0.001, mode: 'ALL' });

function connectedComponents(mesh) {
  const component = new Map();
  let next = 0;
  for (const start of mesh.verts.keys()) {
    if (component.has(start)) continue;
    const queue = [start];
    component.set(start, next);
    while (queue.length) {
      const vertex = queue.pop();
      for (const edge of mesh.vertexEdges.get(vertex)) {
        const [a, b] = mesh.edges.get(edge);
        const other = a === vertex ? b : a;
        if (!component.has(other)) {
          component.set(other, next);
          queue.push(other);
        }
      }
    }
    next++;
  }
  return component;
}

// Process centers in mesh index order. A claimed vertex is never a center,
// and every radius query uses the original, unaveraged coordinates.
function allTargets(mesh, ids, threshold) {
  function build(points, depth) {
    if (!points.length) return null;
    const axis = depth % 3;
    points.sort((a, b) => mesh.verts.get(a)[axis] - mesh.verts.get(b)[axis]);
    const mid = Math.floor(points.length / 2);
    return { id: points[mid], axis, left: build(points.slice(0, mid), depth + 1),
      right: build(points.slice(mid + 1), depth + 1) };
  }
  const tree = build([...ids], 0);
  const targets = new Map();
  const radiusSq = threshold * threshold;
  function claim(node, center, point) {
    if (!node) return;
    const other = mesh.verts.get(node.id);
    const delta = point[node.axis] - other[node.axis];
    if (!targets.has(node.id) && other.reduce((sum, x, i) => sum + (x - point[i]) ** 2, 0) <= radiusSq) {
      targets.set(node.id, center);
    }
    if (delta <= threshold) claim(node.left, center, point);
    if (delta >= -threshold) claim(node.right, center, point);
  }
  for (const id of ids) {
    if (!targets.has(id)) claim(tree, id, mesh.verts.get(id));
  }
  return targets;
}

function connectedTargets(mesh, ids, merge_threshold) {
  const parents = new Map(ids.map(id => [id, id]));
  const root = id => {
    let parent = parents.get(id);
    while (parent !== parents.get(parent)) parent = parents.get(parent);
    let current = id;
    while (current !== parent) {
      const next = parents.get(current);
      parents.set(current, parent);
      current = next;
    }
    return parent;
  };
  const component = connectedComponents(mesh);
  const thresholdSq = merge_threshold * merge_threshold;
  for (let i = 0; i < ids.length; i++) {
    const a = ids[i], pa = mesh.verts.get(a);
    for (let j = i + 1; j < ids.length; j++) {
      const b = ids[j], pb = mesh.verts.get(b);
      if (component.get(a) !== component.get(b)) continue;
      const distanceSq = pa.reduce((sum, value, axis) => sum + (value - pb[axis]) ** 2, 0);
      if (distanceSq <= thresholdSq) {
        const ra = root(a), rb = root(b);
        if (ra !== rb) parents.set(rb, ra);
      }
    }
  }

  return new Map(ids.map(id => [id, root(id)]));
}

// Welding nonconsecutive corners pinches a polygon into two separate cycles.
// Keep each surviving polygon and leave two-corner remnants as loose edges.
function* splitFace(cycle) {
  const seen = new Map();
  for (let i = 0; i < cycle.length; i++) {
    const start = seen.get(cycle[i]);
    if (start !== undefined) {
      yield* splitFace([...cycle.slice(0, start), ...cycle.slice(i)]);
      yield* splitFace(cycle.slice(start, i));
      return;
    }
    seen.set(cycle[i], i);
  }
  if (cycle.length >= 3) yield cycle;
}

function faceKey(cycle) {
  const first = cycle.indexOf(Math.min(...cycle));
  const n = cycle.length;
  const step = cycle[(first + 1) % n] < cycle[(first + n - 1) % n] ? 1 : -1;
  return cycle.map((_, i) => cycle[(first + step * i + n) % n]).join(',');
}

export function evaluateWeld(mesh, { merge_threshold, mode }) {
  if (!Number.isFinite(merge_threshold) || merge_threshold < 0) {
    throw new RangeError('Invalid Weld merge threshold');
  }
  if (mode !== 'ALL' && mode !== 'CONNECTED') throw new RangeError('Invalid Weld mode');

  const ids = [...mesh.verts.keys()];
  const targets = mode === 'ALL' ? allTargets(mesh, ids, merge_threshold) : connectedTargets(mesh, ids, merge_threshold);
  const members = new Map();
  for (const id of ids) {
    const representative = targets.get(id);
    if (!members.has(representative)) members.set(representative, []);
    members.get(representative).push(id);
  }

  const result = new Mesh();
  result.object = mesh.object;
  result.transform = mesh.transform;
  const remap = new Map();
  for (const [representative, group] of members) {
    const points = group.map(id => mesh.verts.get(id));
    const average = [0, 1, 2].map(axis => points.reduce((sum, point) => sum + point[axis], 0) / points.length);
    remap.set(representative, result.addVert(average));
  }
  const map = id => remap.get(targets.get(id));
  for (const [a, b] of mesh.edges.values()) {
    const from = map(a), to = map(b);
    if (from !== to) result.addEdge(from, to);
  }
  const faceKeys = new Set();
  const splitPolygons = [];
  function addWeldedFace(polygon) {
    const key = faceKey(polygon);
    if (faceKeys.has(key)) return;
    result.addFace(polygon);
    faceKeys.add(key);
  }
  for (const face of mesh.faces.values()) {
    if (face.every(id => members.get(targets.get(id)).length === 1)) {
      result.addFace(face.map(map));
      continue;
    }
    const cycle = [];
    for (const id of face) {
      const mapped = map(id);
      if (cycle.at(-1) !== mapped) cycle.push(mapped);
    }
    if (cycle.length > 1 && cycle[0] === cycle.at(-1)) cycle.pop();
    const [original, ...split] = splitFace(cycle);
    if (original) addWeldedFace(original);
    splitPolygons.push(...split);
  }
  // Original faces precede newly split faces when choosing which winding
  // survives duplicate removal.
  for (const polygon of splitPolygons) addWeldedFace(polygon);
  return result;
}
