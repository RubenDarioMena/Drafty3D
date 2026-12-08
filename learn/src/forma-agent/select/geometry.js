import { objectMatrix } from '../diagnose.js';

export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const minus = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const length = a => Math.hypot(...a);
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const edgeKey = (a, b) => a < b ? `${a},${b}` : `${b},${a}`;

export function readCage(cage, transform, unitScale) {
  const matrix = objectMatrix(transform);
  const { positions, edgePairs, faceOffsets, faceIndices } = cage;
  const verts = [], edges = [], faces = [], spokes = [];
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) {
    const point = matrix.map(([x, y, z, t]) =>
      (x * positions[i] + y * positions[i + 1] + z * positions[i + 2] + t) * unitScale);
    verts.push(point);
    spokes.push([]);
    for (let axis = 0; axis < 3; axis++) {
      min[axis] = Math.min(min[axis], point[axis]);
      max[axis] = Math.max(max[axis], point[axis]);
    }
  }

  const edgeIds = new Map();
  for (let i = 0; i < edgePairs.length; i += 2) {
    const a = edgePairs[i], b = edgePairs[i + 1];
    const id = edges.length;
    const direction = minus(verts[b], verts[a]);
    const magnitude = length(direction);
    edges.push({ verts: [a, b], faces: [], direction, magnitude });
    edgeIds.set(edgeKey(a, b), id);
    spokes[a].push(id);
    spokes[b].push(id);
  }

  for (let id = 0; id + 1 < faceOffsets.length; id++) {
    const cycle = faceIndices.subarray(faceOffsets[id], faceOffsets[id + 1]);
    const origin = verts[cycle[0]];
    const sum = [0, 0, 0], areaVector = [0, 0, 0], perimeter = [];
    let previous = [0, 0, 0];
    for (let i = 0; i < cycle.length; i++) {
      const relative = minus(verts[cycle[i]], origin);
      const area = cross(previous, relative);
      previous = relative;
      for (let axis = 0; axis < 3; axis++) {
        sum[axis] += relative[axis];
        areaVector[axis] += area[axis];
      }
      const edge = edgeIds.get(edgeKey(cycle[i], cycle[(i + 1) % cycle.length]));
      perimeter.push(edge);
      edges[edge].faces.push(id);
    }
    const center = origin.map((value, axis) => value + sum[axis] / cycle.length);
    const magnitude = length(areaVector);
    const normal = magnitude ? areaVector.map(value => value / magnitude) : null;
    faces.push({ verts: cycle, edges: perimeter, center, normal, area: magnitude / 2 });
  }

  return { verts, edges, faces, spokes, min, max, diagonal: verts.length ? length(minus(max, min)) : 0 };
}

export function distanceToEdge(mesh, edge, point) {
  const fromStart = minus(point, mesh.verts[edge.verts[0]]);
  const fraction = edge.magnitude ? dot(fromStart, edge.direction) / edge.magnitude ** 2 : 0;
  const t = Math.min(1, Math.max(0, fraction));
  return length(fromStart.map((value, axis) => value - t * edge.direction[axis]));
}

export function walkLoop(mesh, seed) {
  const loop = new Set([seed]);
  for (const id of loop) {
    const edge = mesh.edges[id];
    for (const vertex of edge.verts) {
      const spokes = mesh.spokes[vertex];
      // At a regular quad vertex, the opposite spoke shares neither incident face.
      if (spokes.length !== 4 || !spokes.every(spoke => {
        const { faces } = mesh.edges[spoke];
        return faces.length === 2 && faces.every(face => mesh.faces[face].edges.length === 4);
      })) continue;
      const opposite = spokes.filter(spoke => mesh.edges[spoke].faces.every(face => !edge.faces.includes(face)));
      if (opposite.length === 1) loop.add(opposite[0]);
    }
  }
  return loop;
}

export function walkRing(mesh, seed) {
  const ring = new Set([seed]);
  for (const id of ring) {
    const { faces } = mesh.edges[id];
    if (faces.length > 2) continue;
    for (const face of faces) {
      const { edges } = mesh.faces[face];
      if (edges.length === 4) ring.add(edges[(edges.indexOf(id) + 2) % 4]);
    }
  }
  return ring;
}
