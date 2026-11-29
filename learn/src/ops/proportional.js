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
  constraintAxis, enabled = true, connected = false, connectedOnly = connected } = {}) {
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
  const topologicalDistance = new Map([...base.verts.keys()].map(vertex => [vertex, Infinity]));
  if (connectedOnly) {
    const queue = [];
    for (const vertex of selected) { topologicalDistance.set(vertex, 0); queue.push(vertex); }
    while (queue.length) {
      queue.sort((a, b) => topologicalDistance.get(a) - topologicalDistance.get(b));
      const current = queue.shift();
      const distance = topologicalDistance.get(current);
      const neighbors = new Map();
      for (const edge of base.vertexEdges.get(current) ?? []) {
        const [a, b] = base.edges.get(edge), next = a === current ? b : a;
        const p = base.verts.get(current), q = base.verts.get(next);
        const length = Math.hypot((q[0] - p[0]) * scale[0], (q[1] - p[1]) * scale[1], (q[2] - p[2]) * scale[2]);
        neighbors.set(next, length);
      }
      // A face is a continuous surface: its interior points are reachable
      // directly, even when its corners do not share a mesh edge.
      for (const cycle of base.faces.values()) if (cycle.includes(current)) for (const next of cycle) {
        if (next === current) continue;
        const p = base.verts.get(current), q = base.verts.get(next);
        const length = Math.hypot((q[0] - p[0]) * scale[0], (q[1] - p[1]) * scale[1], (q[2] - p[2]) * scale[2]);
        neighbors.set(next, Math.min(neighbors.get(next) ?? Infinity, length));
      }
      for (const [next, length] of neighbors) if (distance + length < topologicalDistance.get(next)) {
        topologicalDistance.set(next, distance + length);
        queue.push(next);
      }
    }
  }
  for (const [v, point] of base.verts) {
    if (selected.has(v)) continue;
    let distance = connectedOnly ? topologicalDistance.get(v) : Infinity;
    if (!connectedOnly) for (const source of selected) {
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
