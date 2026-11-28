import { Mesh } from '../mesh.js';

export const screwDefaults = Object.freeze({
  steps: 16,
  render_steps: 16,
  angle: Math.PI * 2,
  screw_offset: 0,
  iterations: 1,
  axis: 'Z',
  use_merge_vertices: false,
  merge_threshold: 0.01,
});

function rotate(point, axis, angle, offset) {
  const [x, y, z] = point;
  const c = Math.cos(angle), s = Math.sin(angle);
  let rotated;
  if (axis === 'X') rotated = [x, c * y - s * z, s * y + c * z];
  else if (axis === 'Y') rotated = [c * x + s * z, y, -s * x + c * z];
  else rotated = [c * x - s * y, s * x + c * y, z];
  rotated[axis === 'X' ? 0 : axis === 'Y' ? 1 : 2] += offset;
  return rotated;
}

function radialDistance(point, axis) {
  if (axis === 'X') return Math.hypot(point[1], point[2]);
  if (axis === 'Y') return Math.hypot(point[0], point[2]);
  return Math.hypot(point[0], point[1]);
}

export function evaluateScrew(mesh, {
  steps, angle, screw_offset, iterations, axis, use_merge_vertices, merge_threshold,
}) {
  if (!Number.isInteger(steps) || steps < 1 || !Number.isInteger(iterations) || iterations < 1) {
    throw new RangeError('Invalid Screw steps or iterations');
  }
  if (!Number.isFinite(angle) || !Number.isFinite(screw_offset) ||
      !Number.isFinite(merge_threshold) || merge_threshold < 0 || !['X', 'Y', 'Z'].includes(axis)) {
    throw new RangeError('Invalid Screw settings');
  }

  const result = new Mesh();
  result.object = mesh.object;
  result.transform = mesh.transform;
  const turns = steps * iterations;
  const fullTurn = Math.abs(Math.abs(angle) - Math.PI * 2) <= 1e-9;
  const closeSeam = fullTurn && screw_offset === 0;
  const ringCount = closeSeam ? turns : turns + 1;
  const rings = [];
  const mergeAxis = new Map();
  for (let step = 0; step < ringCount; step++) {
    const progress = step / steps;
    const theta = angle * progress;
    const rise = screw_offset * progress;
    const ring = new Map();
    for (const [id, point] of mesh.verts) {
      const onAxis = radialDistance(point, axis) <= merge_threshold && Math.abs(rise) <= merge_threshold;
      if (use_merge_vertices && onAxis && mergeAxis.has(id)) {
        ring.set(id, mergeAxis.get(id));
        continue;
      }
      const vertex = result.addVert(rotate(point, axis, theta, rise));
      ring.set(id, vertex);
      if (use_merge_vertices && onAxis) mergeAxis.set(id, vertex);
    }
    rings.push(ring);
  }

  const first = rings[0];
  for (let step = 0; step < turns; step++) {
    const current = rings[step];
    const next = step + 1 < ringCount ? rings[step + 1] : first;
    for (const [a, b] of mesh.edges.values()) {
      const p = current.get(a), q = current.get(b), r = next.get(b), s = next.get(a);
      if (p !== q && q !== r && r !== s && s !== p && new Set([p, q, r, s]).size === 4) {
        result.addFace([p, q, r, s]);
      } else {
        const cycle = [p, q, r, s].filter((id, i, values) => id !== values[(i + values.length - 1) % values.length]);
        if (cycle.length >= 3 && new Set(cycle).size === cycle.length) result.addFace(cycle);
      }
    }
    if (step + 1 < ringCount) {
      for (const [id, [a, b]] of mesh.edges) {
        const p = current.get(a), q = current.get(b), r = next.get(b), s = next.get(a);
        if (p !== s) result.addEdge(p, s);
        if (q !== r) result.addEdge(q, r);
      }
    }
  }
  return result;
}
