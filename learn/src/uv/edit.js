function activeLayer(mesh) {
  return mesh.activeUVLayer ? mesh.uvLayers?.get(mesh.activeUVLayer) : null;
}

function faceCorners(mesh, layer) {
  const refs = [];
  for (const [faceId, cycle] of mesh.faces) {
    const values = layer?.get(faceId);
    if (!values || values.length !== cycle.length) continue;
    for (let corner = 0; corner < cycle.length; corner++) {
      refs.push({ faceId, corner, vertex: cycle[corner], uv: values[corner] });
    }
  }
  return refs;
}

function selectedCorners(mesh, refs = faceCorners(mesh, activeLayer(mesh))) {
  return refs.filter(({ faceId, corner }) => mesh.uvSelection?.get(faceId)?.[corner]);
}

function ensureFlags(mesh, property, faceId, length) {
  if (!(mesh[property] instanceof Map)) mesh[property] = new Map();
  let flags = mesh[property].get(faceId);
  if (!flags || flags.length !== length) {
    flags = Array.from({ length }, (_, i) => Boolean(flags?.[i]));
    mesh[property].set(faceId, flags);
  }
  mesh[property + 'Explicit'] = true;
  return flags;
}

function writeUV(ref, value) {
  ref.uv[0] = value[0];
  ref.uv[1] = value[1];
}

function average(points) {
  if (!points.length) return null;
  return [0, 1].map(axis => points.reduce((sum, point) => sum + point[axis], 0) / points.length);
}

function vertexKey(ref) {
  return `${ref.vertex}|${ref.uv[0].toPrecision(14)},${ref.uv[1].toPrecision(14)}`;
}

function selectedNodes(mesh, refs) {
  const nodes = new Map();
  for (const ref of refs) {
    const key = vertexKey(ref);
    let node = nodes.get(key);
    if (!node) nodes.set(key, node = { key, vertex: ref.vertex, uv: ref.uv.slice(), refs: [], neighbors: new Set() });
    node.refs.push(ref);
  }

  for (const [faceId, cycle] of mesh.faces) {
    const values = activeLayer(mesh)?.get(faceId);
    if (!values || values.length !== cycle.length) continue;
    const selected = mesh.uvSelection?.get(faceId) ?? [];
    for (let i = 0; i < cycle.length; i++) {
      const j = (i + 1) % cycle.length;
      if (!selected[i] || !selected[j]) continue;
      const a = nodes.get(vertexKey({ vertex: cycle[i], uv: values[i] }));
      const b = nodes.get(vertexKey({ vertex: cycle[j], uv: values[j] }));
      if (a && b && a !== b) {
        a.neighbors.add(b.key);
        b.neighbors.add(a.key);
      }
    }
  }
  return nodes;
}

function straighten(mesh, refs) {
  const nodes = selectedNodes(mesh, refs);
  const visited = new Set();
  for (const start of nodes.values()) {
    if (visited.has(start.key)) continue;
    const component = [];
    const queue = [start.key];
    visited.add(start.key);
    while (queue.length) {
      const node = nodes.get(queue.shift());
      component.push(node);
      for (const key of node.neighbors) if (!visited.has(key)) {
        visited.add(key);
        queue.push(key);
      }
    }
    if (component.length < 3) continue;
    const ends = component.filter(node => node.neighbors.size <= 1);
    if (ends.length < 2) continue;
    let current = ends[0], previous = null;
    const ordered = [];
    while (current) {
      ordered.push(current);
      const nextKey = [...current.neighbors].find(key => key !== previous && !ordered.some(node => node.key === key));
      previous = current.key;
      current = nextKey ? nodes.get(nextKey) : null;
    }
    if (ordered.length < 3 || ordered[ordered.length - 1].key !== ends[1].key) continue;
    const first = ordered[0].uv, last = ordered.at(-1).uv;
    const line = [last[0] - first[0], last[1] - first[1]];
    const length2 = line[0] * line[0] + line[1] * line[1];
    if (length2 <= 1e-24) continue;
    for (const node of ordered.slice(1, -1)) {
      const offset = [node.uv[0] - first[0], node.uv[1] - first[1]];
      const t = (offset[0] * line[0] + offset[1] * line[1]) / length2;
      const point = [first[0] + t * line[0], first[1] + t * line[1]];
      for (const ref of node.refs) writeUV(ref, point);
    }
  }
}

/** Align selected UV corners like Blender's UV > Align tools. */
export function alignUV(mesh, axis = 'ALIGN_AUTO') {
  axis = String(axis).toUpperCase();
  if (!['ALIGN_X', 'ALIGN_Y', 'ALIGN_AUTO', 'ALIGN_S'].includes(axis)) {
    throw new RangeError(`Unknown UV alignment axis: ${axis}`);
  }
  const refs = selectedCorners(mesh);
  if (!refs.length) return mesh;
  if (axis === 'ALIGN_S') {
    straighten(mesh, refs);
    return mesh;
  }
  const min = [Infinity, Infinity], max = [-Infinity, -Infinity], sums = [0, 0];
  for (const { uv } of refs) for (let i = 0; i < 2; i++) {
    min[i] = Math.min(min[i], uv[i]);
    max[i] = Math.max(max[i], uv[i]);
    sums[i] += uv[i];
  }
  const coordinate = axis === 'ALIGN_X' ? 0 : axis === 'ALIGN_Y' ? 1
    : max[0] - min[0] > max[1] - min[1] ? 1 : 0;
  const value = sums[coordinate] / refs.length;
  for (const ref of refs) ref.uv[coordinate] = value;
  return mesh;
}

/** Move all selected UV corners to their common center. */
export function weldUV(mesh) {
  const refs = selectedCorners(mesh);
  if (!refs.length) return mesh;
  const nodes = [...selectedNodes(mesh, refs).values()];
  const center = average(nodes.map(node => node.uv));
  for (const ref of refs) writeUV(ref, center);
  return mesh;
}

function distance(a, b) { return Math.hypot(a[0] - b[0], a[1] - b[1]); }

/** Merge near selected UVs, optionally moving them onto the closest unselected UV. */
export function mergeUVByDistance(mesh, { threshold = 0.01, useUnselected = false,
  use_unselected } = {}) {
  if (use_unselected !== undefined) useUnselected = use_unselected;
  if (!(threshold >= 0) || !Number.isFinite(threshold)) throw new RangeError('UV merge threshold must be non-negative');
  const layer = activeLayer(mesh);
  const refs = selectedCorners(mesh, faceCorners(mesh, layer));
  if (!refs.length) return mesh;
  const nodes = [...selectedNodes(mesh, refs).values()];
  if (useUnselected) {
    const all = faceCorners(mesh, layer);
    const unselected = new Map();
    for (const ref of all) {
      if (mesh.uvSelection?.get(ref.faceId)?.[ref.corner]) continue;
      const key = vertexKey(ref);
      if (!unselected.has(key)) unselected.set(key, { key, uv: ref.uv.slice(), refs: [] });
      unselected.get(key).refs.push(ref);
    }
    for (const node of nodes) {
      const target = [...unselected.values()].filter(point => point.key !== node.key &&
        distance(node.uv, point.uv) <= threshold).sort((a, b) => distance(node.uv, a.uv) - distance(node.uv, b.uv))[0];
      if (target) for (const ref of node.refs) writeUV(ref, target.uv);
    }
    return mesh;
  }

  const parent = nodes.map((_, i) => i);
  const root = i => parent[i] === i ? i : (parent[i] = root(parent[i]));
  for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) {
    if (distance(nodes[i].uv, nodes[j].uv) <= threshold) parent[root(j)] = root(i);
  }
  const groups = new Map();
  nodes.forEach((node, i) => {
    const key = root(i);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(node);
  });
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const center = average(group.map(node => node.uv));
    for (const node of group) for (const ref of node.refs) writeUV(ref, center);
  }
  return mesh;
}

/** Snap selected UV corners to the UV cursor or adjacent unselected corners. */
export function snapSelected(mesh, { target = 'CURSOR', cursor = [0, 0] } = {}) {
  target = String(target).toUpperCase();
  if (!['CURSOR', 'ADJACENT_UNSELECTED'].includes(target)) {
    throw new RangeError(`Unknown UV snap target: ${target}`);
  }
  const layer = activeLayer(mesh);
  const all = faceCorners(mesh, layer);
  const selected = selectedCorners(mesh, all);
  if (target === 'CURSOR') {
    if (!Array.isArray(cursor) || cursor.length < 2 || !cursor.slice(0, 2).every(Number.isFinite)) {
      throw new RangeError('UV cursor must contain two finite coordinates');
    }
    for (const ref of selected) writeUV(ref, cursor);
    return mesh;
  }

  const unselectedAtVertex = new Map();
  for (const ref of all) {
    if (mesh.uvSelection?.get(ref.faceId)?.[ref.corner]) continue;
    if (!unselectedAtVertex.has(ref.vertex)) unselectedAtVertex.set(ref.vertex, []);
    unselectedAtVertex.get(ref.vertex).push(ref.uv.slice());
  }
  for (const ref of selected) {
    const targets = unselectedAtVertex.get(ref.vertex) ?? [];
    const point = average(targets);
    if (point) writeUV(ref, point);
  }
  return mesh;
}

/** Return the mean selected UV coordinate to place the UV cursor. */
export function snapCursorToSelected(mesh) {
  const refs = selectedCorners(mesh);
  return average(refs.map(ref => ref.uv));
}

/** Blender's Select Split command clears the current UV vertex selection. */
export function selectSplit(mesh) {
  if (!(mesh.uvSelection instanceof Map)) mesh.uvSelection = new Map();
  for (const [faceId, cycle] of mesh.faces) mesh.uvSelection.set(faceId, Array(cycle.length).fill(false));
  mesh.uvSelectionExplicit = true;
  return mesh;
}

/** Pin selected UV corners. */
export function pinUV(mesh) {
  for (const [faceId, cycle] of mesh.faces) {
    const selection = mesh.uvSelection?.get(faceId) ?? [];
    const pins = ensureFlags(mesh, 'uvPins', faceId, cycle.length);
    for (let i = 0; i < cycle.length; i++) if (selection[i]) pins[i] = true;
  }
  return mesh;
}

/** Clear pins on selected UV corners. */
export function clearPin(mesh) {
  for (const [faceId, cycle] of mesh.faces) {
    const selection = mesh.uvSelection?.get(faceId) ?? [];
    const pins = ensureFlags(mesh, 'uvPins', faceId, cycle.length);
    for (let i = 0; i < cycle.length; i++) if (selection[i]) pins[i] = false;
  }
  return mesh;
}

export const pin = pinUV;
