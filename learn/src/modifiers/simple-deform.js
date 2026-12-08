import { vertexGroupInfluence } from './influence.js';

export const simpleDeformDefaults = Object.freeze({ mode: 'TWIST', axis: 'X', angle: 45, vertex_group: '', invert_vertex_group: false });

// Deform modifiers keep vertex IDs and topology, including selection and loose edges.
export function mapPositions(mesh, transform) {
  const result = Object.assign(Object.create(Object.getPrototypeOf(mesh)), structuredClone(mesh));
  for (const [id, point] of result.verts) result.verts.set(id, transform(point, id));
  return result;
}

export function evaluateSimpleDeform(mesh, settings) {
  const { mode, axis, angle, vertex_group, invert_vertex_group } = { ...simpleDeformDefaults, ...settings };
  if (typeof invert_vertex_group !== 'boolean') throw new RangeError('Invalid Simple Deform vertex group setting');
  const k = ['X', 'Y', 'Z'].indexOf(axis);
  if (mode !== 'TWIST' || k < 0) throw new RangeError('Unsupported Simple Deform settings');
  let min = Infinity, max = -Infinity;
  for (const point of mesh.verts.values()) {
    min = Math.min(min, point[k]);
    max = Math.max(max, point[k]);
  }
  const rate = max > min ? angle * Math.PI / (180 * (max - min)) : 0;
  const a = (k + 1) % 3, b = (k + 2) % 3;
  return mapPositions(mesh, (point, id) => {
    const theta = point[k] * rate;
    const c = Math.cos(theta), s = Math.sin(theta);
    const x = point[a], y = point[b];
    const influence = vertexGroupInfluence(mesh, id, vertex_group, invert_vertex_group);
    const deformedX = c * x - s * y;
    const deformedY = s * x + c * y;
    point[a] = x + (deformedX - x) * influence;
    point[b] = y + (deformedY - y) * influence;
    return point;
  });
}
