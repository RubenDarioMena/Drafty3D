import { Mesh } from '../mesh.js';

// Bridge two disjoint selected face caps with equal vertex counts.
export function bridgeEdgeLoops(baseMesh, { selection = baseMesh.selection, numberCuts = 0,
  twist = 0, type = 'SINGLE', useMerge = false } = {}) {
  if (type !== 'SINGLE' || useMerge || numberCuts !== 0 || !Number.isSafeInteger(twist)) {
    throw new RangeError('Expected a single uncut bridge with integer twist');
  }
  const caps = [...selection.faces];
  const [first, second] = caps.map(id => baseMesh.faces.get(id));
  if (caps.length !== 2 || !first || !second || first.length !== second.length ||
      first.some(v => second.includes(v))) throw new RangeError('Expected two disjoint matching caps');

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
