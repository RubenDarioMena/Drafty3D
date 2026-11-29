import { vertexGroupInfluence } from './influence.js';

export const displaceDefaults = Object.freeze({
  direction: 'NORMAL',
  strength: 1,
  mid_level: 0.5,
  space: 'LOCAL',
  vertex_group: '',
  invert_vertex_group: false,
});

const subtract = (a, b) => a.map((value, axis) => value - b[axis]);
const cross = (a, b) => [a[1]*b[2] - a[2]*b[1], a[2]*b[0] - a[0]*b[2], a[0]*b[1] - a[1]*b[0]];
const normalize = vector => {
  const length = Math.hypot(...vector);
  return length ? vector.map(value => value / length) : [0, 0, 0];
};

function vertexNormals(mesh) {
  const normals = new Map([...mesh.verts.keys()].map(id => [id, [0, 0, 0]]));
  for (const face of mesh.faces.values()) {
    const points = face.map(id => mesh.verts.get(id));
    const areaNormal = [0, 1, 2].map(axis => {
      let sum = 0;
      for (let i = 0; i < points.length; i++) {
        const a = points[i], b = points[(i + 1) % points.length];
        const u = (axis + 1) % 3, v = (axis + 2) % 3;
        sum += a[u] * b[v] - b[u] * a[v];
      }
      return sum;
    });
    const faceNormal = normalize(areaNormal);
    for (let corner = 0; corner < face.length; corner++) {
      const id = face[corner];
      const point = points[corner];
      const previous = subtract(points[(corner + face.length - 1) % face.length], point);
      const next = subtract(points[(corner + 1) % face.length], point);
      const previousLength = Math.hypot(...previous), nextLength = Math.hypot(...next);
      if (!previousLength || !nextLength) continue;
      const cosine = Math.max(-1, Math.min(1, previous.reduce((sum, value, axis) => sum + value*next[axis], 0) / (previousLength*nextLength)));
      const angle = Math.acos(cosine);
      const current = normals.get(id);
      for (let axis = 0; axis < 3; axis++) current[axis] += faceNormal[axis] * angle;
    }
  }
  return new Map([...normals].map(([id, normal]) => [id, normalize(normal)]));
}

export function evaluateDisplace(mesh, settings) {
  const { direction, strength, mid_level, space, vertex_group, invert_vertex_group } = { ...displaceDefaults, ...settings };
  if (!['NORMAL', 'X', 'Y', 'Z'].includes(direction) || !Number.isFinite(strength) ||
      !Number.isFinite(mid_level) || mid_level < 0 || mid_level > 1 || space !== 'LOCAL' || typeof invert_vertex_group !== 'boolean') {
    throw new RangeError('Invalid Displace settings');
  }
  if (!mesh.verts.size || !strength || mid_level === 1) return mesh;
  const amount = strength * (1 - mid_level);
  const normals = direction === 'NORMAL' ? vertexNormals(mesh) : null;
  const axis = { X: 0, Y: 1, Z: 2 }[direction];
  const result = Object.assign(Object.create(Object.getPrototypeOf(mesh)), structuredClone(mesh));
  for (const [id, point] of mesh.verts) {
    const vector = normals?.get(id) ?? [0, 0, 0];
    const influence = vertexGroupInfluence(mesh, id, vertex_group, invert_vertex_group);
    result.verts.set(id, new Float64Array(Array.from(point, (value, i) =>
      value + amount * influence * (normals ? vector[i] : Number(i === axis)))));
  }
  return result;
}
