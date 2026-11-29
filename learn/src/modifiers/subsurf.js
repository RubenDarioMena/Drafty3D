import { Mesh } from '../mesh.js';
import { faceCenter } from '../ops/geometry.js';

export const subsurfDefaults = Object.freeze({ levels: 1, use_limit_surface: true, boundary_smooth: 'ALL' });

function refine(mesh, preserveCorners, project = false) {
  const result = new Mesh();
  result.object = mesh.object;
  result.transform = mesh.transform;
  const centers = new Map(), corners = new Map(), midpoints = new Map();
  for (const id of mesh.faces.keys()) centers.set(id, faceCenter(mesh, id));
  for (const [id, p] of mesh.verts) {
    const neighbors = [], boundary = [], incident = new Set();
    for (const edge of mesh.vertexEdges.get(id)) {
      const other = mesh.verts.get(mesh.edges.get(edge).find(v => v !== id));
      neighbors.push(other);
      const adjacent = mesh.facesOfEdge(edge);
      if (adjacent.size < 2) boundary.push(other);
      for (const f of adjacent) incident.add(f);
    }
    const n = neighbors.length;
    const sum = (points, axis) => points.reduce((total, point) => total + point[axis], 0);
    let point = p;
    if (boundary.length === 2 && incident.size && !(preserveCorners && incident.size === 1)) {
      const divisor = project ? 6 : 8;
      point = p.map((x, i) => ((divisor - 2) * x + sum(boundary, i)) / divisor);
    } else if (!boundary.length && n) {
      const facePoints = Array.from(incident, f => centers.get(f));
      // On an all-quad refined cage, four times the face-center sum
      // contains every diagonal neighbor once and each edge neighbor twice.
      point = p.map((x, i) => project
        ? ((n * n - n) * x + 2 * sum(neighbors, i) + 4 * sum(facePoints, i)) / (n * (n + 5))
        : (n * (n - 2) * x + sum(neighbors, i) + sum(facePoints, i)) / (n * n));
    }
    corners.set(id, result.addVert(point));
  }
  if (project) {
    for (const [face, cycle] of mesh.faces) {
      const outputFace = result.addFace(cycle.map(v => corners.get(v)), mesh.materialIndices.get(face) ?? 0);
      if (mesh.smoothFaces.has(face)) result.smoothFaces.add(outputFace);
    }
    for (const [id, [a, b]] of mesh.edges) {
      if (!mesh.facesOfEdge(id).size) result.addEdge(corners.get(a), corners.get(b));
    }
    return result;
  }
  for (const [id, [a, b]] of mesh.edges) {
    const points = [mesh.verts.get(a), mesh.verts.get(b)];
    const adjacent = mesh.facesOfEdge(id);
    if (adjacent.size === 2) for (const f of adjacent) points.push(centers.get(f));
    midpoints.set(id, result.addVert([0, 1, 2].map(i =>
      points.reduce((s, p) => s + p[i], 0) / points.length)));
    if (!adjacent.size) {
      result.addEdge(corners.get(a), midpoints.get(id));
      result.addEdge(midpoints.get(id), corners.get(b));
    }
  }
  for (const [id, cycle] of mesh.faces) {
    const center = result.addVert(centers.get(id));
    const edges = cycle.map((v, i) => midpoints.get(mesh.edgeBetween(v, cycle[(i + 1) % cycle.length])));
    cycle.forEach((v, i) => {
      const quad = [corners.get(v), edges[i], center, edges.at(i - 1)];
      // Preserve the parent quad's grid orientation and tessellation diagonal.
      const start = cycle.length === 4 ? (4 - i) % 4 : 0;
      const child = result.addFace([...quad.slice(start), ...quad.slice(0, start)], mesh.materialIndices.get(id) ?? 0);
      if (mesh.smoothFaces.has(id)) result.smoothFaces.add(child);
    });
  }
  return result;
}

export function evaluateSubsurf(mesh, { levels, use_limit_surface, boundary_smooth }) {
  if (!Number.isInteger(levels) || levels < 0 || levels > 6) throw new RangeError('Invalid viewport level');
  const preserveCorners = boundary_smooth === 'PRESERVE_CORNERS';
  for (let i = 0; i < levels; i++) mesh = refine(mesh, preserveCorners);
  return levels && use_limit_surface ? refine(mesh, preserveCorners, true) : mesh;
}
