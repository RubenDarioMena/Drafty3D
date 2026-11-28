import { translate } from './transform.js';

const falloffs = {
  SMOOTH: t => t * t * (3 - 2 * t),
  SPHERE: t => Math.sqrt(t * (2 - t)),
  ROOT: Math.sqrt,
  SHARP: t => t * t,
  LINEAR: t => t,
  CONSTANT: () => 1,
};

export function proportionalTranslate(base, { value, radius = 1, falloff = 'SMOOTH',
  constraintAxis, enabled = true } = {}) {
  const mesh = translate(base, { value, constraintAxis });
  if (!enabled) return mesh;
  if (!Object.hasOwn(falloffs, falloff)) throw new RangeError('Unsupported proportional falloff');
  if (!Number.isFinite(radius) || radius <= 0) throw new RangeError('Invalid proportional radius');
  const selected = new Set(base.selection.verts);
  for (const kind of ['edges', 'faces']) {
    for (const id of base.selection[kind]) for (const v of base[kind].get(id)) selected.add(v);
  }
  if (!selected.size) return mesh;

  const first = selected.values().next().value;
  const offset = mesh.verts.get(first).map((x, i) => x - base.verts.get(first)[i]);
  const scale = base.transform?.scale ?? [1, 1, 1];
  for (const [v, point] of base.verts) {
    if (selected.has(v)) continue;
    let distance = Infinity;
    for (const source of selected) {
      const p = base.verts.get(source);
      distance = Math.min(distance, Math.hypot((point[0] - p[0]) * scale[0],
        (point[1] - p[1]) * scale[1], (point[2] - p[2]) * scale[2]));
    }
    if (distance > radius) continue;
    const weight = falloffs[falloff](1 - distance / radius);
    mesh.verts.get(v).set(point.map((x, i) => x + offset[i] * weight));
  }
  return mesh;
}
