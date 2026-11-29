import { Mesh } from '../mesh.js';

const copy = base => Object.assign(new Mesh(), structuredClone(base));

export function verticesSmooth(baseMesh, { factor = 0.0, repeat = 1, xaxis = true, yaxis = true,
  zaxis = true } = {}) {
  if (!Number.isFinite(factor) || !Number.isInteger(repeat) || repeat < 0) {
    throw new RangeError('Invalid smooth settings');
  }
  if (![xaxis, yaxis, zaxis].every(value => typeof value === 'boolean')) {
    throw new RangeError('Axis flags must be booleans');
  }
  const mesh = copy(baseMesh), selected = new Set(mesh.selection.verts);
  const axes = [xaxis, yaxis, zaxis];
  for (let iteration = 0; iteration < repeat; iteration++) {
    const previous = new Map([...mesh.verts].map(([id, point]) => [id, Array.from(point)]));
    for (const vert of selected) {
      const neighbors = [...mesh.vertexEdges.get(vert)].map(edge => mesh.edges.get(edge).find(id => id !== vert));
      if (!neighbors.length) continue;
      const point = mesh.verts.get(vert), average = [0, 1, 2].map(axis =>
        neighbors.reduce((sum, neighbor) => sum + previous.get(neighbor)[axis], 0) / neighbors.length);
      for (let axis = 0; axis < 3; axis++) if (axes[axis]) {
        point[axis] = previous.get(vert)[axis] + factor * (average[axis] - previous.get(vert)[axis]);
      }
    }
  }
  return mesh;
}
