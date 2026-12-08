import { Mesh } from '../mesh.js';

function selectedEdgeLoops(mesh, selected) {
  if (!selected.size) return null;
  const adjacent = new Map();
  for (const edge of selected) {
    const pair = mesh.edges.get(edge);
    if (!pair) return null;
    for (const vertex of pair) {
      if (!adjacent.has(vertex)) adjacent.set(vertex, new Set());
      adjacent.get(vertex).add(pair[0] === vertex ? pair[1] : pair[0]);
    }
  }
  if ([...adjacent.values()].some(neighbors => neighbors.size !== 2)) return null;

  const remaining = new Set(adjacent.keys()), loops = [];
  while (remaining.size) {
    let start;
    for (const vertex of remaining) if (start === undefined || vertex < start) start = vertex;
    const loop = [start], visited = new Set(loop);
    let previous = null, current = start;
    while (true) {
      const neighbors = [...adjacent.get(current)].sort((a, b) => a - b);
      const next = neighbors.find(vertex => vertex !== previous);
      if (next === start) break;
      if (next === undefined || visited.has(next)) return null;
      loop.push(next);
      visited.add(next);
      previous = current;
      current = next;
      if (loop.length > adjacent.size) return null;
    }
    if (loop.length < 3) return null;
    loop.forEach(vertex => remaining.delete(vertex));
    loops.push(loop);
  }
  return loops;
}

// Bridge two disjoint selected face caps or two selected closed edge loops.
export function bridgeEdgeLoops(baseMesh, { selection = baseMesh.selection, numberCuts = 0,
  twist = 0, type = 'SINGLE', useMerge = false } = {}) {
  if (type !== 'SINGLE' || useMerge || numberCuts !== 0 || !Number.isSafeInteger(twist)) {
    throw new RangeError('Expected a single uncut bridge with integer twist');
  }
  let caps = [...selection.faces], first, second;
  if (caps.length === 2) {
    [first, second] = caps.map(id => baseMesh.faces.get(id));
    if (!first || !second || first.length !== second.length || first.some(v => second.includes(v))) {
      throw new RangeError('Expected two disjoint matching caps');
    }
  } else if (!caps.length) {
    const loops = selectedEdgeLoops(baseMesh, selection.edges);
    if (!loops || loops.length !== 2 || loops[0].length !== loops[1].length ||
        loops[0].some(vertex => loops[1].includes(vertex))) {
      throw new RangeError('Expected two disjoint matching selected edge loops');
    }
    [first, second] = loops;
    const capFor = loop => {
      const vertices = new Set(loop);
      return [...baseMesh.faces].find(([, cycle]) => cycle.length === loop.length &&
      cycle.every(vertex => vertices.has(vertex)) && cycle.every((vertex, index) =>
        selection.edges.has(baseMesh.edgeBetween(vertex, cycle[(index + 1) % cycle.length]))));
    };
    const edgeCaps = loops.map(capFor);
    if (edgeCaps.some(Boolean) && edgeCaps.some(cap => !cap)) {
      throw new RangeError('Selected edge loops must both be open boundaries or both be face caps');
    }
    caps = edgeCaps.filter(Boolean).map(([id]) => id);
    if (caps.length === 2) {
      first = baseMesh.faces.get(caps[0]);
      second = baseMesh.faces.get(caps[1]);
    }
  } else {
    throw new RangeError('Expected two disjoint matching caps or selected edge loops');
  }

  // Reverse the second loop so both seams inherit the winding of the removed caps.
  // Minimize total rail length over cyclic alignments, then apply the user twist.
  const n = first.length;
  const opposite = second.toReversed();
  let best = Infinity, start = 0;
  for (let shift = 0; shift < n; shift++) {
    let length = 0;
    for (const [i, v] of first.entries()) {
      const a = baseMesh.verts.get(v), b = baseMesh.verts.get(opposite[(i + shift) % n]);
      length += Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    }
    if (length < best) {
      best = length;
      start = shift;
    }
  }

  const mesh = Object.assign(new Mesh(), structuredClone(baseMesh));
  const smooth = caps.every(id => baseMesh.smoothFaces.has(id));
  for (const id of caps) mesh.removeFace(id);
  mesh.selection = { verts: new Set([...first, ...second]), edges: new Set(), faces: new Set() };
  const offset = (start + twist % n + n) % n;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const cycle = [first[i], first[j], opposite[(j + offset) % n], opposite[(i + offset) % n]];
    const face = mesh.addFace(cycle);
    if (smooth) mesh.smoothFaces.add(face);
    mesh.selection.faces.add(face);
    cycle.forEach((v, k) => mesh.selection.edges.add(mesh.edgeBetween(v, cycle[(k + 1) % 4])));
  }
  return mesh;
}
