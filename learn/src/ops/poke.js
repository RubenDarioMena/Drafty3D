import { Mesh, averageVertexGroupWeights } from '../mesh.js';

const copy = base => Object.assign(new Mesh(), structuredClone(base));

function normalOf(mesh, cycle) {
  const normal = [0, 0, 0];
  cycle.forEach((id, i) => {
    const a = mesh.verts.get(id), b = mesh.verts.get(cycle[(i + 1) % cycle.length]);
    normal[0] += (a[1] - b[1]) * (a[2] + b[2]);
    normal[1] += (a[2] - b[2]) * (a[0] + b[0]);
    normal[2] += (a[0] - b[0]) * (a[1] + b[1]);
  });
  return normal;
}

function centerOf(mesh, cycle, mode) {
  const points = cycle.map(id => mesh.verts.get(id));
  if (mode === 'BOUNDS') return [0, 1, 2].map(axis =>
    (Math.min(...points.map(point => point[axis])) + Math.max(...points.map(point => point[axis]))) / 2);
  if (mode !== 'MEDIAN_WEIGHTED') throw new RangeError('Unknown poke center mode');
  const weighted = [0, 0, 0]; let total = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[(i + 1) % points.length];
    const length = Math.hypot(...a.map((value, axis) => value - b[axis]));
    for (let axis = 0; axis < 3; axis++) weighted[axis] += length * (a[axis] + b[axis]) / 2;
    total += length;
  }
  return weighted.map(value => value / total);
}

export function poke(baseMesh, { offset = 0, center_mode = 'MEDIAN_WEIGHTED' } = {}) {
  if (!Number.isFinite(offset)) throw new RangeError('Invalid poke offset');
  const mesh = copy(baseMesh), selected = [...mesh.selection.faces];
  const chosen = { verts: new Set(), edges: new Set(), faces: new Set() };
  for (const face of selected) {
    const cycle = mesh.faces.get(face), center = centerOf(mesh, cycle, center_mode);
    const normal = normalOf(mesh, cycle), length = Math.hypot(...normal);
    const vertex = mesh.addVert(center.map((value, axis) => value + (length ? normal[axis] / length * offset : 0)));
    averageVertexGroupWeights(mesh, cycle, vertex);
    const material = mesh.materialIndices.get(face) ?? 0;
    const smooth = mesh.smoothFaces.has(face);
    const uv = new Map([...mesh.uvLayers].map(([name, layer]) => [name, layer.get(face)]));
    mesh.removeFace(face);
    cycle.forEach((a, i) => {
      const b = cycle[(i + 1) % cycle.length];
      const child = mesh.addFace([a, b, vertex], material);
      if (smooth) mesh.smoothFaces.add(child);
      chosen.faces.add(child); chosen.edges.add(mesh.edgeBetween(a, b));
      chosen.edges.add(mesh.edgeBetween(b, vertex)); chosen.verts.add(a); chosen.verts.add(vertex);
      for (const [name, points] of uv) {
        if (!points) continue;
        const centerUV = [0, 1].map(axis => points.reduce((sum, point) => sum + point[axis], 0) / points.length);
        mesh.uvLayers.get(name)?.set(child, [points[i], points[(i + 1) % cycle.length], centerUV]);
      }
    });
  }
  mesh.selection = chosen;
  return mesh;
}
