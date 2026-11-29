import { Mesh } from '../mesh.js';
import { cross, unit } from '../ops/geometry.js';

export const wireframeDefaults = Object.freeze({
  thickness: 0.02,
  offset: 0,
  use_even_offset: false,
  use_relative_offset: false,
  use_boundary: false,
  use_replace: true,
  use_crease: false,
});

export function evaluateWireframe(mesh, {
  thickness, offset, use_even_offset, use_relative_offset, use_boundary, use_replace, use_crease,
}) {
  if (!Number.isFinite(thickness) || thickness < 0 || !Number.isFinite(offset) ||
      [use_even_offset, use_relative_offset, use_boundary, use_replace, use_crease].some(value => typeof value !== 'boolean')) {
    throw new RangeError('Invalid Wireframe settings');
  }
  if (!thickness) return use_replace ? new Mesh() : mesh;
  const result = new Mesh();
  result.object = mesh.object;
  result.transform = mesh.transform;
  result.materialIndicesExplicit = mesh.materialIndicesExplicit;
  if (!use_replace) {
    const original = new Map();
    for (const [id, point] of mesh.verts) original.set(id, result.addVert(point));
    for (const [a, b] of mesh.edges.values()) result.addEdge(original.get(a), original.get(b));
    for (const [face, cycle] of mesh.faces) result.addFace(cycle.map(id => original.get(id)), mesh.materialIndices.get(face) ?? 0);
  }

  for (const [edgeId, [a, b]] of mesh.edges) {
    const faces = mesh.facesOfEdge(edgeId);
    if (!faces.size || (faces.size === 1 && !use_boundary)) continue;
    const p = mesh.verts.get(a), q = mesh.verts.get(b);
    const tangent = unit(q.map((value, axis) => value - p[axis]));
    const seed = Math.abs(tangent[0]) < 0.8 ? [1, 0, 0] : [0, 1, 0];
    const u = unit(cross(tangent, seed));
    const v = unit(cross(tangent, u));
    let width = thickness;
    if (use_relative_offset) width *= Math.hypot(...q.map((value, axis) => value - p[axis]));
    const centerShift = offset * width;
    const corners = [
      [u, v], [u.map(x => -x), v], [u.map(x => -x), v.map(x => -x)], [u, v.map(x => -x)],
    ];
    const ids = [p, q].map(point => corners.map(([x, y]) => result.addVert(point.map((value, axis) =>
      value + centerShift * (x[axis] + y[axis]) + width * 0.5 * (x[axis] + y[axis])))));
    for (let i = 0; i < 4; i++) result.addFace([ids[0][i], ids[1][i], ids[1][(i + 1) % 4], ids[0][(i + 1) % 4]]);
  }
  return result;
}
