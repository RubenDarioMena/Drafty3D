import { Mesh, cornerNormals, setCustomNormals } from '../mesh.js';

const copy = base => Object.assign(new Mesh(), structuredClone(base));

function flipCycle(cycle) {
  return [cycle[0], ...cycle.slice(1).reverse()];
}

function flipFace(mesh, face) {
  const cycle = mesh.faces.get(face);
  const order = [0, ...cycle.map((_, index) => index).slice(1).reverse()];
  mesh.faces.set(face, order.map(index => cycle[index]));
  for (const layer of mesh.uvLayers.values()) {
    const values = layer.get(face);
    if (values) layer.set(face, order.map(index => values[index]));
  }
  for (const layer of mesh.colorAttributes.values()) {
    if (layer.domain !== 'CORNER') continue;
    const values = layer.data.get(face);
    if (values) layer.data.set(face, order.map(index => values[index]));
  }
  for (const flags of [mesh.uvSelection, mesh.uvPins]) {
    const values = flags.get(face);
    if (values) flags.set(face, order.map(index => values[index]));
  }
  const custom = mesh.customNormals.get(face);
  if (custom) mesh.customNormals.set(face, order.map(index => custom[index]));
}

export function flipNormals(baseMesh, { only_clnors = false } = {}) {
  const mesh = copy(baseMesh);
  const originalNormals = mesh.customNormals.size ? cornerNormals(baseMesh) : null;
  for (const face of mesh.selection.faces) {
    const cycle = mesh.faces.get(face);
    if (!cycle) throw new RangeError('Unknown selected face');
    if (!only_clnors) flipFace(mesh, face);
  }
  if (originalNormals && mesh.selection.faces.size) {
    const values = new Map();
    for (const face of mesh.selection.faces) {
      if (!originalNormals.has(face)) continue;
      const oldCycle = baseMesh.faces.get(face), newCycle = mesh.faces.get(face);
      values.set(face, newCycle.map(vertex => {
        const normal = originalNormals.get(face)[oldCycle.indexOf(vertex)];
        return normal.map(value => -value);
      }));
    }
    if (values.size) setCustomNormals(mesh, values);
  }
  return mesh;
}

function edgeDirection(cycle, edge) {
  const [a, b] = edge;
  for (let i = 0; i < cycle.length; i++) {
    const from = cycle[i], to = cycle[(i + 1) % cycle.length];
    if (from === a && to === b) return 1;
    if (from === b && to === a) return -1;
  }
  return 0;
}

function connectedRegions(mesh, selected) {
  const remaining = new Set(selected), regions = [];
  while (remaining.size) {
    const region = new Set([remaining.values().next().value]);
    for (const face of region) {
      remaining.delete(face);
      for (const [a, b] of mesh.faces.get(face).map((v, i, cycle) => [v, cycle[(i + 1) % cycle.length]])) {
        const edge = mesh.edgeBetween(a, b);
        for (const neighbor of mesh.facesOfEdge(edge) ?? []) if (remaining.has(neighbor)) region.add(neighbor);
      }
    }
    regions.push(region);
  }
  return regions;
}

function orientConsistently(mesh, region) {
  const flips = new Map();
  const pending = [region.values().next().value];
  flips.set(pending[0], false);
  while (pending.length) {
    const face = pending.pop();
    const cycle = mesh.faces.get(face);
    for (let i = 0; i < cycle.length; i++) {
      const a = cycle[i], b = cycle[(i + 1) % cycle.length];
      const edgeId = mesh.edgeBetween(a, b);
      const adjacent = [...mesh.facesOfEdge(edgeId)].filter(other => other !== face && region.has(other));
      for (const other of adjacent) {
        const otherCycle = mesh.faces.get(other);
        const sameDirection = edgeDirection(cycle, mesh.edges.get(edgeId)) * edgeDirection(otherCycle, mesh.edges.get(edgeId)) > 0;
        const requiredFlip = flips.get(face) !== sameDirection;
        if (!flips.has(other)) {
          flips.set(other, requiredFlip);
          pending.push(other);
        }
      }
    }
  }
  for (const [face, shouldFlip] of flips) if (shouldFlip) flipFace(mesh, face);
}

function signedVolume(mesh, region) {
  let volume = 0;
  for (const face of region) {
    const cycle = mesh.faces.get(face);
    const a = mesh.verts.get(cycle[0]);
    for (let i = 1; i + 1 < cycle.length; i++) {
      const b = mesh.verts.get(cycle[i]), c = mesh.verts.get(cycle[i + 1]);
      volume += (a[0] * (b[1] * c[2] - b[2] * c[1]) +
        a[1] * (b[2] * c[0] - b[0] * c[2]) +
        a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
    }
  }
  return volume;
}

function isClosed(mesh, region) {
  const uses = new Map();
  for (const face of region) {
    const cycle = mesh.faces.get(face);
    for (let i = 0; i < cycle.length; i++) {
      const edge = mesh.edgeBetween(cycle[i], cycle[(i + 1) % cycle.length]);
      uses.set(edge, (uses.get(edge) ?? 0) + 1);
    }
  }
  return [...uses].every(([edge, count]) => count === 2 && [...mesh.facesOfEdge(edge)].every(face => region.has(face)));
}

export function recalcNormals(baseMesh, { inside = false } = {}) {
  const mesh = copy(baseMesh);
  const selected = [...mesh.selection.faces];
  for (const face of selected) if (!mesh.faces.has(face)) throw new RangeError('Unknown selected face');
  for (const region of connectedRegions(mesh, selected)) {
    orientConsistently(mesh, region);
    // A closed component has an unambiguous outward direction from its signed volume.
    // On an open patch, retain the first face's direction after fixing local consistency.
    if (isClosed(mesh, region)) {
      const volume = signedVolume(mesh, region);
      if (Math.abs(volume) > Number.EPSILON && ((volume < 0) !== inside)) {
        for (const face of region) flipFace(mesh, face);
      }
    } else if (inside) {
      for (const face of region) flipFace(mesh, face);
    }
  }
  return mesh;
}
