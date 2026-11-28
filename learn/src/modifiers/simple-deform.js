export const simpleDeformDefaults = Object.freeze({ mode: 'TWIST', axis: 'X', angle: 45 });

// Deform modifiers keep vertex IDs and topology, including selection and loose edges.
export function mapPositions(mesh, transform) {
  const result = Object.assign(Object.create(Object.getPrototypeOf(mesh)), structuredClone(mesh));
  for (const [id, point] of result.verts) result.verts.set(id, transform(point));
  return result;
}

export function evaluateSimpleDeform(mesh, { mode, axis, angle }) {
  const k = ['X', 'Y', 'Z'].indexOf(axis);
  if (mode !== 'TWIST' || k < 0) throw new RangeError('Unsupported Simple Deform settings');
  let min = Infinity, max = -Infinity;
  for (const point of mesh.verts.values()) {
    min = Math.min(min, point[k]);
    max = Math.max(max, point[k]);
  }
  const rate = max > min ? angle * Math.PI / (180 * (max - min)) : 0;
  const a = (k + 1) % 3, b = (k + 2) % 3;
  return mapPositions(mesh, point => {
    const theta = point[k] * rate;
    const c = Math.cos(theta), s = Math.sin(theta);
    const x = point[a], y = point[b];
    point[a] = c * x - s * y;
    point[b] = s * x + c * y;
    return point;
  });
}
