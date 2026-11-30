import { Euler, Matrix4, Quaternion, Vector3 } from 'three';
import { fromEdit, toEdit } from '../mesh.js';
import { Mesh } from '../mesh.js';

const radians = value => value * Math.PI / 180;
const cloneMesh = mesh => Object.assign(new Mesh(), structuredClone(mesh));
const kinds = { VERT: 'verts', EDGE: 'edges', FACE: 'faces' };
const falloffs = {
  SMOOTH: t => t * t * (3 - 2 * t), SPHERE: t => Math.sqrt(t * (2 - t)), ROOT: Math.sqrt,
  SHARP: t => t * t, LINEAR: t => t, CONSTANT: () => 1,
};

function selectionVertices(mesh) {
  const selected = new Set(mesh.selection.verts);
  for (const edge of mesh.selection.edges) mesh.edges.get(edge)?.forEach(id => selected.add(id));
  for (const face of mesh.selection.faces) mesh.faces.get(face)?.forEach(id => selected.add(id));
  return selected;
}

function localNormal(mesh, vertices) {
  const normal = new Vector3();
  const faces = [...mesh.faces].filter(([, cycle]) => cycle.some(id => vertices.has(id)));
  for (const [, cycle] of faces) {
    const a = new Vector3(...mesh.verts.get(cycle[0]));
    for (let i = 1; i < cycle.length - 1; i++) {
      const b = new Vector3(...mesh.verts.get(cycle[i]));
      const c = new Vector3(...mesh.verts.get(cycle[i + 1]));
      normal.add(b.sub(a).cross(c.sub(a)));
    }
  }
  return normal.lengthSq() ? normal.normalize() : new Vector3(0, 0, 1);
}

function orientationQuaternion(mesh, object, orientType, viewQuaternion, selected) {
  if (orientType === 'LOCAL') return new Quaternion().setFromEuler(new Euler(...object.rotation.map(radians), 'ZYX'));
  if (orientType === 'NORMAL') {
    const normal = localNormal(mesh, selected).applyQuaternion(
      new Quaternion().setFromEuler(new Euler(...object.rotation.map(radians), 'ZYX'))).normalize();
    return new Quaternion().setFromUnitVectors(new Vector3(0, 0, 1), normal);
  }
  if (orientType === 'VIEW' && viewQuaternion) return new Quaternion(...viewQuaternion).normalize();
  return new Quaternion();
}

function edgeDistances(mesh, seeds, world, { connected = false } = {}) {
  const distances = new Map([...mesh.verts.keys()].map(id => [id, Infinity]));
  if (connected) {
    const queue = [];
    for (const id of seeds) { distances.set(id, 0); queue.push(id); }
    while (queue.length) {
      queue.sort((a, b) => distances.get(a) - distances.get(b));
      const current = queue.shift(), base = distances.get(current);
      for (const edge of mesh.vertexEdges.get(current) ?? []) {
        const [a, b] = mesh.edges.get(edge), next = a === current ? b : a;
        const length = world.get(current).distanceTo(world.get(next));
        if (base + length < distances.get(next)) { distances.set(next, base + length); queue.push(next); }
      }
      for (const cycle of mesh.faces.values()) if (cycle.includes(current)) for (const next of cycle) {
        if (next === current) continue;
        const length = world.get(current).distanceTo(world.get(next));
        if (base + length < distances.get(next)) { distances.set(next, base + length); queue.push(next); }
      }
    }
  } else {
    for (const [id, point] of world) {
      distances.set(id, Math.min(...[...seeds].map(seed => point.distanceTo(world.get(seed)))));
    }
  }
  return distances;
}

function activeCenter(mesh, object, active) {
  if (!active) return null;
  const domain = kinds[active.domain?.toUpperCase()] ?? active.domain;
  const element = domain === 'verts' ? [active.id] : domain === 'edges' ? mesh.edges.get(active.id)
    : domain === 'faces' ? mesh.faces.get(active.id) : null;
  if (!element?.length) return null;
  const matrix = new Matrix4().compose(new Vector3(...object.location),
    new Quaternion().setFromEuler(new Euler(...object.rotation.map(radians), 'ZYX')),
    new Vector3(...object.scale));
  const center = element.reduce((sum, id) => sum.add(new Vector3(...mesh.verts.get(id)).applyMatrix4(matrix)), new Vector3())
    .divideScalar(element.length);
  return center;
}

function pivotFor(mesh, object, world, selected, params, matrix) {
  if (Array.isArray(params.pivot)) return new Vector3(...params.pivot);
  const type = params.pivot_point ?? 'MEDIAN';
  const points = [...selected].map(id => world.get(id));
  if (type === 'CURSOR') return new Vector3(...(params.cursor ?? [0, 0, 0]));
  if (type === 'ACTIVE_ELEMENT' || type === 'ACTIVE') return activeCenter(mesh, object, params.active_element ?? mesh.activeElement) ??
    (points.length ? points.reduce((sum, point) => sum.add(point), new Vector3()).divideScalar(points.length) : new Vector3());
  if (!points.length) return new Vector3();
  if (type === 'BOUNDING_BOX_CENTER' || type === 'BOUNDS') {
    const min = new Vector3(Infinity, Infinity, Infinity), max = new Vector3(-Infinity, -Infinity, -Infinity);
    for (const point of points) { min.min(point); max.max(point); }
    return min.add(max).multiplyScalar(0.5);
  }
  return points.reduce((sum, point) => sum.add(point), new Vector3()).divideScalar(points.length);
}

function individualPivots(mesh, selected, world, mode) {
  const result = new Map();
  const counts = new Map();
  const add = (ids, center) => {
    for (const id of ids) {
      result.set(id, (result.get(id) ?? new Vector3()).add(center));
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }
  };
  const selectedFaces = [...mesh.selection.faces];
  const selectedEdges = [...mesh.selection.edges];
  if (mode === 'FACE') {
    for (const face of selectedFaces) {
      const ids = mesh.faces.get(face) ?? [];
      if (!ids.length) continue;
      const center = ids.reduce((sum, id) => sum.add(world.get(id)), new Vector3()).divideScalar(ids.length);
      add(ids, center);
    }
  } else if (mode === 'EDGE') {
    for (const edge of selectedEdges) {
      const ids = mesh.edges.get(edge) ?? [];
      if (ids.length !== 2) continue;
      const center = world.get(ids[0]).clone().add(world.get(ids[1])).multiplyScalar(0.5);
      add(ids, center);
    }
  }
  for (const id of selected) {
    const count = counts.get(id) ?? 0;
    if (count) result.set(id, result.get(id).divideScalar(count));
    else result.set(id, world.get(id).clone());
  }
  return result;
}

export function applyEditTransform(mesh, object, params) {
  const clone = cloneMesh(mesh);
  const selected = selectionVertices(clone);
  if (!selected.size) return clone;
  const objectMatrix = new Matrix4().compose(new Vector3(...object.location),
    new Quaternion().setFromEuler(new Euler(...object.rotation.map(radians), 'ZYX')),
    new Vector3(...object.scale));
  if (object.scale.includes(0)) throw new RangeError('Cannot invert zero scale');
  const inverseObject = objectMatrix.clone().invert();
  const world = new Map([...clone.verts].map(([id, point]) => [id, new Vector3(...point).applyMatrix4(objectMatrix)]));
  const orient = orientationQuaternion(clone, object, params.orient_type ?? 'GLOBAL', params.view_quaternion, selected);
  const inverseOrient = orient.clone().invert();
  const pivot = pivotFor(clone, object, world, selected, params, objectMatrix);
  const individual = ['INDIVIDUAL_ORIGINS', 'INDIVIDUAL'].includes(params.pivot_point);
  const perVertexPivot = individual ? individualPivots(clone, selected, world, params.select_mode) : null;
  const value = params.value ?? (params.kind === 'S' ? [1, 1, 1] : [0, 0, 0]);
  const vectorValue = Array.isArray(value) ? value : [value, value, value];
  const kind = String(params.kind).toUpperCase();
  const enabledFalloff = Boolean(params.use_proportional_edit) && kind !== 'R' && kind !== 'S' ? true : Boolean(params.use_proportional_edit);
  const distances = enabledFalloff ? edgeDistances(clone, selected, world, { connected: params.use_proportional_connected }) : null;
  const falloff = falloffs[params.proportional_edit_falloff ?? 'SMOOTH'];
  if (enabledFalloff && !falloff) throw new RangeError('Unsupported proportional falloff');
  const radius = params.proportional_size ?? 1;
  if (enabledFalloff && (!Number.isFinite(radius) || radius <= 0)) throw new RangeError('Invalid proportional size');
  const axes = params.constraint_axis;
  const axisIndex = ['X', 'Y', 'Z'].indexOf(params.axis ?? params.orient_axis ?? 'Z');
  const vector = new Vector3(...vectorValue);
  for (const [id, localPoint] of clone.verts) {
    const weight = selected.has(id) ? 1 : enabledFalloff
      ? Math.max(0, Math.min(1, 1 - distances.get(id) / radius)) : 0;
    const weighted = selected.has(id) || weight > 0 ? (selected.has(id) ? 1 : falloff(weight)) : 0;
    if (!weighted) continue;
    const point = world.get(id), center = individual ? perVertexPivot.get(id) ?? point.clone() : pivot.clone();
    const relative = point.clone().sub(center).applyQuaternion(inverseOrient);
    if (kind === 'G') {
      const delta = vector.clone();
      if (axes?.some(Boolean)) for (let i = 0; i < 3; i++) if (!axes[i]) delta.setComponent(i, 0);
      relative.addScaledVector(delta, weighted);
    } else if (kind === 'R') {
      let index = axisIndex < 0 ? 2 : axisIndex;
      if (axes?.some(Boolean)) index = axes.filter(Boolean).length === 1 ? axes.indexOf(true) : axes.indexOf(false);
      if (index < 0) index = 2;
      const direction = new Vector3().setComponent(index, 1);
      relative.applyAxisAngle(direction, Number(value) * weighted);
    } else if (kind === 'S') {
      for (let axis = 0; axis < 3; axis++) {
        const active = !axes?.some(Boolean) || axes[axis];
        const factor = active ? 1 + (vectorValue[axis] - 1) * weighted : 1;
        relative.setComponent(axis, relative.getComponent(axis) * factor);
      }
    } else throw new RangeError('Transform kind must be G, R, or S');
    point.copy(relative.applyQuaternion(orient).add(center));
    if (params.snap_offset) point.add(new Vector3(...params.snap_offset).multiplyScalar(weighted));
    point.applyMatrix4(inverseObject).toArray(localPoint);
  }
  return clone;
}

// The common Edit Mode transform path only changes coordinates. Keep the edit
// arrays for topology and attributes shared with the previous document state,
// and copy just the outer coordinate list plus the selected points. This lets
// the evaluator recognize a position-only update without rebuilding a Mesh.
export function transformEditPositions(edit, object, params) {
  const kind = String(params.kind).toUpperCase();
  const simple = ['G', 'R', 'S'].includes(kind) &&
    (params.orient_type ?? 'GLOBAL') === 'GLOBAL' &&
    ['MEDIAN', undefined].includes(params.pivot_point) &&
    !params.snap_offset && !params.pivot &&
    !params.use_proportional_edit && object.rotation.every(value => value === 0) &&
    object.scale.every(value => value === 1);
  if (!simple) return null;

  const selection = edit.selection ?? { verts: [], edges: [], faces: [] };
  const selected = new Set(selection.verts ?? []);
  for (const index of selection.edges ?? []) for (const vertex of edit.edges[index] ?? []) selected.add(vertex);
  for (const index of selection.faces ?? []) for (const vertex of edit.faces[index] ?? []) selected.add(vertex);
  if (!selected.size) return edit;

  const point = new Vector3();
  const pivot = new Vector3();
  for (const id of selected) pivot.add(point.fromArray(edit.verts[id]));
  pivot.divideScalar(selected.size);

  const axes = params.constraint_axis;
  const values = params.value ?? (kind === 'S' ? [1, 1, 1] : [0, 0, 0]);
  const vector = new Vector3(...(Array.isArray(values) ? values : [values, values, values]));
  if (kind === 'G' && axes?.some(Boolean)) {
    for (let axis = 0; axis < 3; axis++) if (!axes[axis]) vector.setComponent(axis, 0);
  }
  let rotationAxis = ['X', 'Y', 'Z'].indexOf(params.axis ?? params.orient_axis ?? 'Z');
  if (kind === 'R' && axes?.some(Boolean)) {
    rotationAxis = axes.filter(Boolean).length === 1 ? axes.indexOf(true) : axes.indexOf(false);
  }
  if (rotationAxis < 0) rotationAxis = 2;
  const direction = new Vector3().setComponent(rotationAxis, 1);
  const angle = Number(values);
  const verts = edit.verts.slice();
  for (const id of selected) {
    const local = new Vector3(...edit.verts[id]).sub(pivot);
    if (kind === 'G') local.add(vector);
    else if (kind === 'R') local.applyAxisAngle(direction, angle);
    else if (kind === 'S') {
      for (let axis = 0; axis < 3; axis++) {
        if (!axes?.some(Boolean) || axes[axis]) local.setComponent(axis, local.getComponent(axis) * vector.getComponent(axis));
      }
    }
    verts[id] = local.add(pivot).toArray();
  }
  return { ...edit, verts };
}

export function applyModalTransform(scene, params) {
  const kind = String(params.kind).toUpperCase();
  if (!['G', 'R', 'S'].includes(kind)) throw new RangeError('Transform kind must be G, R, or S');
  if (scene.mode !== 'OBJECT') {
    const object = scene.objects.find(item => item.name === scene.active);
    if (!object) throw new RangeError('An active object is required');
    const positionOnly = transformEditPositions(object.mesh, object, params);
    if (positionOnly) { object.mesh = positionOnly; return scene; }
    const mesh = applyEditTransform(fromEdit(object.mesh), object, params);
    object.mesh = toEdit(mesh);
    return scene;
  }
  const selected = scene.objects.filter(object => scene.selected.includes(object.name));
  if (!selected.length) return scene;
  const values = params.value ?? (kind === 'S' ? [1, 1, 1] : [0, 0, 0]);
  const vec = new Vector3(...(Array.isArray(values) ? values : [values, values, values]));
  const orient = orientationQuaternion(new Mesh(), selected.find(object => object.name === scene.active) ?? selected[0],
    params.orient_type ?? 'GLOBAL', params.view_quaternion, new Set());
  const axes = params.constraint_axis;
  const pivotType = params.pivot_point ?? 'MEDIAN';
  const locations = selected.map(object => new Vector3(...object.location));
  const pivot = Array.isArray(params.pivot) ? new Vector3(...params.pivot)
    : pivotType === 'CURSOR' ? new Vector3(...(params.cursor ?? scene.cursor ?? [0, 0, 0]))
    : locations.reduce((sum, point) => sum.add(point), new Vector3()).divideScalar(locations.length);
  for (const object of selected) {
    const location = new Vector3(...object.location);
    const center = pivotType === 'INDIVIDUAL_ORIGINS' ? location.clone() : pivot;
    const relative = location.clone().sub(center).applyQuaternion(orient.clone().invert());
    if (kind === 'G') {
      if (axes?.some(Boolean)) for (let i = 0; i < 3; i++) if (!axes[i]) vec.setComponent(i, 0);
      relative.add(vec);
      object.location = relative.applyQuaternion(orient).add(pivot).toArray();
    } else if (kind === 'R') {
      const direction = new Vector3().setComponent(['X', 'Y', 'Z'].indexOf(params.axis ?? 'Z') < 0 ? 2 : ['X', 'Y', 'Z'].indexOf(params.axis ?? 'Z'), 1);
      relative.applyAxisAngle(direction, params.value ?? 0);
      object.location = relative.applyQuaternion(orient).add(center).toArray();
      const objectRotation = new Quaternion().setFromEuler(new Euler(...object.rotation.map(radians), 'ZYX'));
      const turn = new Quaternion().setFromAxisAngle(direction, params.value ?? 0);
      object.rotation = new Euler().setFromQuaternion(orient.clone().multiply(turn).multiply(orient.clone().invert()).multiply(objectRotation), 'ZYX')
        .toArray().slice(0, 3).map(value => value * 180 / Math.PI);
    } else {
      const factors = Array.isArray(values) ? [...values] : [values, values, values];
      for (let i = 0; i < 3; i++) if (axes?.some(Boolean) && !axes[i]) factors[i] = 1;
      relative.multiply(new Vector3(...factors));
      object.location = relative.applyQuaternion(orient).add(center).toArray();
      object.scale = object.scale.map((value, axis) => value * factors[axis]);
    }
    if (kind !== 'G' && params.snap_offset) object.location = new Vector3(...object.location)
      .add(new Vector3(...params.snap_offset)).toArray();
  }
  return scene;
}
