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

export function evaluateWeld(mesh, { merge_threshold, mode }) {
  if (!Number.isFinite(merge_threshold) || merge_threshold < 0) {
    throw new RangeError('Invalid Weld merge threshold');
  }
  if (mode !== 'ALL' && mode !== 'CONNECTED') throw new RangeError('Invalid Weld mode');

  const ids = [...mesh.verts.keys()];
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
  const component = mode === 'CONNECTED' ? connectedComponents(mesh) : null;
  const thresholdSq = merge_threshold * merge_threshold;
  for (let i = 0; i < ids.length; i++) {
    const a = ids[i], pa = mesh.verts.get(a);
    for (let j = i + 1; j < ids.length; j++) {
      const b = ids[j], pb = mesh.verts.get(b);
      if (component && component.get(a) !== component.get(b)) continue;
      const distanceSq = pa.reduce((sum, value, axis) => sum + (value - pb[axis]) ** 2, 0);
      if (distanceSq <= thresholdSq) {
        const ra = root(a), rb = root(b);
        if (ra !== rb) parents.set(rb, ra);
      }
    }
  }

  const members = new Map();
  for (const id of ids) {
    const representative = root(id);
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
  const map = id => remap.get(root(id));
  for (const [a, b] of mesh.edges.values()) {
    const from = map(a), to = map(b);
    if (from !== to) result.addEdge(from, to);
  }
  for (const face of mesh.faces.values()) {
    const cycle = [];
    for (const id of face) {
      const mapped = map(id);
      if (cycle.at(-1) !== mapped) cycle.push(mapped);
    }
    if (cycle.length > 1 && cycle[0] === cycle.at(-1)) cycle.pop();
    if (cycle.length >= 3 && new Set(cycle).size === cycle.length) result.addFace(cycle);
  }
  return result;
}
