import { Euler, Quaternion, Vector3 } from 'three';
import { createBlenderRngRaw } from '../modifiers/blender-rng.js';
import { Mesh, polygonCornerAngle, polygonNormal } from '../mesh.js';
import { evenNormalOffset, vertexNormal } from './geometry.js';

function selectedVertices(mesh) {
  const selected = new Set(mesh.selection.verts);
  for (const edge of mesh.selection.edges) for (const vertex of mesh.edges.get(edge)) selected.add(vertex);
  for (const face of mesh.selection.faces) for (const vertex of mesh.faces.get(face)) selected.add(vertex);
  return selected;
}

function transformSelection(base, apply) {
  const mesh = Object.assign(new Mesh(), structuredClone(base));
  const selected = new Set(mesh.selection.verts);
  for (const edge of mesh.selection.edges) for (const v of mesh.edges.get(edge)) selected.add(v);
  for (const face of mesh.selection.faces) for (const v of mesh.faces.get(face)) selected.add(v);
  if (!selected.size) return mesh;

  const { rotation = [0, 0, 0], scale = [1, 1, 1] } = mesh.transform ?? {};
  if (scale.includes(0)) throw new RangeError('Cannot invert zero scale');
  const stretch = new Vector3(...scale);
  const orient = new Quaternion().setFromEuler(new Euler(...rotation.map(d => d * Math.PI / 180), 'ZYX'));
  const inverse = orient.clone().invert();
  // Working relative to the pivot cancels object translation.
  const pivot = new Vector3();
  for (const v of selected) pivot.add(new Vector3(...mesh.verts.get(v)));
  pivot.divideScalar(selected.size);
  const point = new Vector3();
  for (const v of selected) {
    const local = mesh.verts.get(v);
    point.fromArray(local).sub(pivot).multiply(stretch).applyQuaternion(orient);
    apply(point).applyQuaternion(inverse).divide(stretch).add(pivot).toArray(local);
  }
  return mesh;
}

// Blender's constraint_axis mask enables global components. All false is free.
function components(value, constraintAxis, neutral) {
  const values = typeof value === 'number' ? [value, value, value] : value;
  if (values?.length !== 3 || !values.every(Number.isFinite)) throw new RangeError('Invalid transform value');
  if (constraintAxis && (constraintAxis.length !== 3 || !constraintAxis.every(x => typeof x === 'boolean'))) {
    throw new RangeError('Invalid axis constraint');
  }
  const constrained = constraintAxis?.some(Boolean);
  return new Vector3(...values.map((x, i) => constrained && !constraintAxis[i] ? neutral : x));
}

export function translate(base, { value, constraintAxis }) {
  const offset = components(value, constraintAxis, 0);
  return transformSelection(base, p => p.add(offset));
}

export function resize(base, { value, constraintAxis }) {
  const factors = components(value, constraintAxis, 1);
  return transformSelection(base, p => p.multiply(factors));
}

// The rotation value is a right-handed angle in radians about the global axis.
export function rotate(base, { value, axis = 'Z', constraintAxis }) {
  if (!Number.isFinite(value)) throw new RangeError('Invalid rotation angle');
  let index = ['X', 'Y', 'Z'].indexOf(axis);
  if (constraintAxis?.some(Boolean)) {
    const mask = components(1, constraintAxis, 0).toArray();
    const count = mask.reduce((a, b) => a + b);
    index = count === 1 ? mask.indexOf(1) : mask.indexOf(0);
  }
  if (index < 0) throw new RangeError('Invalid rotation axis');
  const direction = new Vector3().setComponent(index, 1);
  return transformSelection(base, p => p.applyAxisAngle(direction, value));
}

export function shrinkFatten(base, { value, useEvenOffset = false }) {
  if (!Number.isFinite(value)) throw new RangeError('Invalid shrink/fatten distance');
  const mesh = Object.assign(new Mesh(), structuredClone(base));
  const selected = selectedVertices(mesh);
  const faces = [...mesh.faces.keys()];
  const selectedFaces = [...mesh.selection.faces];
  const offsets = new Map();
  for (const vertex of selected) {
    const normal = vertexNormal(mesh, vertex, faces);
    const selectedFan = selectedFaces.filter(face => mesh.faces.get(face).includes(vertex));
    offsets.set(vertex, useEvenOffset
      ? evenNormalOffset(mesh, vertex, normal, selectedFan.length ? selectedFan : faces, value)
      : normal.map(x => x * value));
  }
  for (const [vertex, offset] of offsets) {
    const point = mesh.verts.get(vertex);
    offset.forEach((x, axis) => { point[axis] += x; });
  }
  return mesh;
}

// Blender's To Sphere uses the selection bounds center and the mean radius.
export function toSphere(base, { value }) {
  if (!Number.isFinite(value) || value < 0 || value > 1) throw new RangeError('Invalid To Sphere value');
  const mesh = Object.assign(new Mesh(), structuredClone(base));
  const selected = [...selectedVertices(mesh)];
  if (!selected.length || value === 0) return mesh;
  const points = selected.map(vertex => mesh.verts.get(vertex));
  const center = [0, 1, 2].map(axis =>
    (Math.min(...points.map(point => point[axis])) + Math.max(...points.map(point => point[axis]))) / 2);
  const radii = points.map(point => Math.hypot(...point.map((x, axis) => x - center[axis])));
  const radius = radii.reduce((sum, x) => sum + x, 0) / radii.length;
  for (const [index, vertex] of selected.entries()) {
    const point = mesh.verts.get(vertex);
    const direction = point.map((x, axis) => x - center[axis]);
    const length = radii[index];
    if (!length) continue;
    for (let axis = 0; axis < 3; axis++) {
      const sphere = center[axis] + direction[axis] * radius / length;
      point[axis] += value * (sphere - point[axis]);
    }
  }
  return mesh;
}

export function vertexRandom(base, { offset = 0, uniform = 0, normal = 0, seed = 0 } = {}) {
  const mesh = Object.assign(new Mesh(), structuredClone(base));
  const selected = selectedVertices(base);
  const rng = createBlenderRngRaw(seed);
  const f = Math.fround;
  for (const [vertex, point] of mesh.verts) {
    if (!selected.has(vertex)) continue;
    const radius = rng.getFloat();
    const z = f(2 * rng.getFloat() - 1);
    const angle = f(f(2 * Math.PI) * rng.getFloat());
    const xy = f(Math.sqrt(f(1 - f(z * z))));
    const direction = new Vector3(f(xy * f(Math.cos(angle))), f(xy * f(Math.sin(angle))), z);
    if (normal) {
      const faces = new Set([...base.vertexEdges.get(vertex)].flatMap(edge => [...base.facesOfEdge(edge)]));
      const target = new Vector3();
      for (const face of faces) {
        const cycle = base.faces.get(face);
        target.addScaledVector(new Vector3(...polygonNormal(base, cycle)), polygonCornerAngle(base, cycle, cycle.indexOf(vertex)));
      }
      if (!target.lengthSq()) target.fromArray(point);
      target.normalize();
      if (direction.dot(target) < 0) target.negate();
      const arc = direction.angleTo(target);
      if (arc) {
        direction.multiplyScalar(Math.sin((1 - normal) * arc) / Math.sin(arc))
          .addScaledVector(target, Math.sin(normal * arc) / Math.sin(arc));
      }
    }
    const magnitude = f(offset * f(radius + uniform * (1 - radius)));
    direction.toArray().forEach((v, axis) => { point[axis] = f(point[axis] + f(v * magnitude)); });
  }
  return mesh;
}
