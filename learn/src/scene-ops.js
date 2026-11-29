import { invoke, adjust } from './operators.js';
import { sceneVertexGroupOperator } from './vertex-groups.js';
import { Euler, Quaternion, Vector3 } from 'three';
import { circle, cone, cube, cylinder, grid, icoSphere, plane, torus, uvSphere } from './primitives.js';

const rad = Math.PI / 180;
const axes = ['X', 'Y', 'Z'];
const unit = i => new Vector3().setComponent(i, 1);
const orientation = angles => new Quaternion().setFromEuler(new Euler(...angles.map(a => a * rad), 'ZYX'));
const vector = a => a?.isVector3 ? a.clone() : new Vector3().fromArray(a);

export function createScene(scene = { objects: [], collections: [], active: null, selected: [] }) {
  return structuredClone(scene);
}

// Use copy-on-write so the previous scene can also serve as the redo base.
function transform(scene, apply) {
  const selected = scene.objects.filter(o => scene.selected.includes(o.name));
  const pivot = new Vector3();
  for (const o of selected) pivot.add(vector(o.location));
  pivot.divideScalar(selected.length || 1);
  return { ...scene, objects: scene.objects.map(o => selected.includes(o) ? apply(o, pivot) : o) };
}

export function translate(scene, delta) {
  return transform(scene, o => ({ ...o, location: vector(o.location).add(vector(delta)).toArray() }));
}

export function rotate(scene, axis, degrees) {
  const direction = typeof axis === 'string' ? unit(axes.indexOf(axis.toUpperCase())) : vector(axis).normalize();
  const turn = new Quaternion().setFromAxisAngle(direction, degrees * rad);
  return transform(scene, (o, pivot) => {
    const angles = new Euler().setFromQuaternion(turn.clone().multiply(orientation(o.rotation)), 'ZYX');
    return { ...o, rotation: [angles.x, angles.y, angles.z].map(a => a / rad),
      location: vector(o.location).sub(pivot).applyQuaternion(turn).add(pivot).toArray() };
  });
}

export function resize(scene, factors) {
  const scale = vector(factors);
  return transform(scene, (o, pivot) => {
    const rotation = orientation(o.rotation);
    const localScale = o.scale.map((s, i) => {
      const basis = unit(i).applyQuaternion(rotation);
      const stretched = basis.clone().multiply(scale);
      return s * stretched.length() * (basis.dot(stretched) < 0 ? -1 : 1);
    });
    return { ...o, scale: localScale, location: vector(o.location).sub(pivot).multiply(scale).add(pivot).toArray() };
  });
}

function available(objects, name) {
  const names = new Set(objects.map(o => o.name));
  if (!names.has(name)) return name;
  const base = name.replace(/\.\d+$/, '');
  let suffix = 1;
  while (names.has(base + '.' + String(suffix).padStart(3, '0'))) suffix++;
  return base + '.' + String(suffix).padStart(3, '0');
}

export function duplicate(scene, delta = [0, 0, 0]) {
  const objects = [...scene.objects], selected = [];
  let active = scene.active;
  for (const o of scene.objects.filter(o => scene.selected.includes(o.name))) {
    const name = available(objects, o.name);
    objects.push({ ...structuredClone(o), name });
    selected.push(name);
    if (o.name === active) active = name;
  }
  return translate({ ...scene, objects, selected, active }, delta);
}

export function deselect(scene, name) {
  return { ...scene, selected: name === undefined ? [] : scene.selected.filter(n => n !== name) };
}

export function select(scene, name, toggle = false) {
  if (!scene.objects.some(o => o.name === name)) throw new Error('Unknown object ' + name);
  if (toggle && scene.selected.includes(name)) return deselect(scene, name);
  return { ...scene, active: name, selected: toggle ? [...scene.selected, name] : [name] };
}

export function selectAll(scene) {
  const collections = new Map(scene.collections.map(c => [c.name, c]));
  const visible = scene.objects.filter(o => {
    for (let c = collections.get(o.collection); c; c = collections.get(c.parent)) if (c.hidden) return false;
    return !o.hidden;
  });
  return { ...scene, selected: visible.map(o => o.name) };
}

export function rename(scene, target, requested) {
  const name = available(scene.objects.filter(o => o.name !== target), requested);
  return { ...scene, objects: scene.objects.map(o => o.name === target ? { ...o, name } : o),
    active: scene.active === target ? name : scene.active, selected: scene.selected.map(n => n === target ? name : n) };
}

export function toggleCollection(scene, name, hidden) {
  return { ...scene, collections: scene.collections.map(c => c.name === name ? { ...c, hidden: hidden ?? !c.hidden } : c) };
}

const primitives = { cube: ['Cube', cube], cylinder: ['Cylinder', cylinder], circle: ['Circle', circle],
  cone: ['Cone', cone], torus: ['Torus', torus], ico_sphere: ['Icosphere', icoSphere],
  uv_sphere: ['Sphere', uvSphere], plane: ['Plane', plane], grid: ['Grid', grid] };

export function addPrimitive(scene, kind, params = {}) {
  const [base, generate] = primitives[kind];
  const name = available(scene.objects, base);
  const object = { name, collection: null, location: params.location ?? [0,0,0], rotation: params.rotation ?? [0,0,0],
    scale: [1,1,1], hidden: false, mesh: generate(params) };
  return { ...scene, objects: [...scene.objects, object], active: name, selected: [name] };
}

function transformPoint(point, object) {
  return vector(point).multiply(vector(object.scale))
    .applyQuaternion(orientation(object.rotation)).add(vector(object.location));
}

function inverseTransformPoint(point, object) {
  if (object.scale.includes(0)) throw new RangeError('Cannot invert zero scale');
  return vector(point).sub(vector(object.location))
    .applyQuaternion(orientation(object.rotation).invert()).divide(vector(object.scale));
}

function reindexMesh(mesh, vertexIds, faceIds, edgeIds) {
  const ids = [...vertexIds].sort((a, b) => a - b);
  const remap = new Map(ids.map((id, i) => [id, i]));
  const result = { ...mesh, verts: ids.map(i => mesh.verts[i].slice()),
    faces: faceIds.map(i => mesh.faces[i].map(v => remap.get(v))) };
  if (mesh.edges) result.edges = edgeIds.map(i => mesh.edges[i].map(v => remap.get(v)));
  return result;
}

function faceEdges(faces) {
  const edges = [], seen = new Set();
  for (const face of faces) face.forEach((a, i) => {
    const b = face[(i + 1) % face.length];
    const key = a < b ? `${a},${b}` : `${b},${a}`;
    if (!seen.has(key)) { seen.add(key); edges.push([a, b]); }
  });
  return edges;
}

function meshWithFaces(mesh, faceIds, preserveLooseGeometry = true) {
  const faces = faceIds.map(i => mesh.faces[i]);
  const verts = new Set(faces.flat());
  const edgeIds = [];
  if (mesh.edges) {
    const wanted = new Set(faceEdges(faces).map(([a, b]) => a < b ? `${a},${b}` : `${b},${a}`));
    const surface = new Set(faceEdges(mesh.faces).map(([a, b]) => a < b ? `${a},${b}` : `${b},${a}`));
    mesh.edges.forEach((edge, i) => {
      const [a, b] = edge, key = a < b ? `${a},${b}` : `${b},${a}`;
      if (wanted.has(key) || (preserveLooseGeometry && !surface.has(key))) edgeIds.push(i);
      if (wanted.has(key) || (preserveLooseGeometry && !surface.has(key))) { verts.add(a); verts.add(b); }
    });
  }
  if (preserveLooseGeometry) {
    const incident = new Set([...mesh.faces.flat(), ...(mesh.edges ?? []).flat()]);
    mesh.verts.forEach((_, i) => { if (!incident.has(i)) verts.add(i); });
  }
  return reindexMesh(mesh, verts, faceIds, edgeIds);
}

function connectedComponents(mesh) {
  const adjacency = mesh.verts.map(() => new Set());
  const edges = mesh.edges ?? faceEdges(mesh.faces);
  for (const [a, b] of edges) { adjacency[a].add(b); adjacency[b].add(a); }
  const seen = new Set(), result = [];
  for (let start = 0; start < mesh.verts.length; start++) {
    if (seen.has(start)) continue;
    const component = new Set([start]), queue = [start]; seen.add(start);
    while (queue.length) for (const next of adjacency[queue.pop()]) if (!seen.has(next)) {
      seen.add(next); component.add(next); queue.push(next);
    }
    result.push(component);
  }
  return result;
}

function availableObjectName(objects, requested) {
  const names = new Set(objects.map(o => o.name));
  if (!names.has(requested)) return requested;
  const base = requested.replace(/\.\d+$/, '');
  let suffix = 1;
  while (names.has(base + '.' + String(suffix).padStart(3, '0'))) suffix++;
  return base + '.' + String(suffix).padStart(3, '0');
}

export function joinObjects(scene) {
  const active = scene.objects.find(o => o.name === scene.active);
  if (!active) throw new Error('Join requires an active object');
  const joining = scene.objects.filter(o => o.name !== active.name && scene.selected.includes(o.name));
  if (!scene.selected.includes(active.name) || !joining.length) return scene;
  const verts = active.mesh.verts.map(v => v.slice());
  const faces = active.mesh.faces.map(f => f.slice());
  const hasEdges = active.mesh.edges || joining.some(o => o.mesh.edges);
  const edges = hasEdges ? (active.mesh.edges ?? faceEdges(active.mesh.faces)).map(e => e.slice()) : undefined;
  for (const object of joining) {
    const offset = verts.length;
    verts.push(...object.mesh.verts.map(v => inverseTransformPoint(transformPoint(v, object), active).toArray()));
    faces.push(...object.mesh.faces.map(face => face.map(v => v + offset)));
    if (edges) edges.push(...(object.mesh.edges ?? faceEdges(object.mesh.faces)).map(edge => edge.map(v => v + offset)));
  }
  const joined = { ...active, mesh: { ...active.mesh, verts, faces, ...(edges ? { edges } : {}) } };
  return { ...scene, objects: scene.objects.filter(o => o === active || !joining.includes(o))
    .map(o => o === active ? joined : o), active: active.name, selected: [active.name] };
}

export function separate(scene, { type = 'SELECTED', selectedFaces = [] } = {}) {
  const active = scene.objects.find(o => o.name === scene.active);
  if (!active) throw new Error('Separate requires an active object');
  const mesh = active.mesh;
  let pieces;
  if (type === 'SELECTED') {
    const selected = new Set(selectedFaces);
    if ([...selected].some(i => !Number.isInteger(i) || i < 0 || i >= mesh.faces.length)) {
      throw new RangeError('Unknown selected face');
    }
    const moved = meshWithFaces(mesh, [...selected].sort((a, b) => a - b), false);
    const remaining = meshWithFaces(mesh, mesh.faces.map((_, i) => i).filter(i => !selected.has(i)));
    pieces = selected.size ? [remaining, moved] : [mesh];
  } else if (type === 'LOOSE') {
    const components = connectedComponents(mesh);
    const componentOf = new Map();
    components.forEach((component, i) => component.forEach(v => componentOf.set(v, i)));
    const groups = components.map(vertices => ({ vertices: new Set(vertices), faces: [], edges: [] }));
    mesh.faces.forEach((face, i) => {
      const group = groups[componentOf.get(face[0])];
      group.faces.push(i); face.forEach(v => group.vertices.add(v));
    });
    if (mesh.edges) mesh.edges.forEach((edge, i) => {
      const group = groups[componentOf.get(edge[0])]; group.edges.push(i); edge.forEach(v => group.vertices.add(v));
    });
    pieces = groups.map(group => reindexMesh(mesh, group.vertices, group.faces, group.edges));
    if (pieces.length < 2) return scene;
  } else throw new RangeError('Unknown separation type ' + type);

  if (pieces.length < 2) return scene;
  const retained = { ...active, mesh: pieces[0] };
  const objects = scene.objects.map(o => o === active ? retained : o);
  const names = [];
  for (const piece of pieces.slice(1)) {
    const name = availableObjectName(objects, active.name);
    names.push(name);
    objects.push({ ...structuredClone(active), name, mesh: piece });
  }
  return { ...scene, objects, active: active.name, selected: [active.name, ...names] };
}

export function applyTransform(scene, { location = false, rotation = false, scale = false } = {}) {
  if (!location && !rotation && !scale) return scene;
  const selected = new Set(scene.selected);
  return { ...scene, objects: scene.objects.map(object => {
    if (!selected.has(object.name)) return object;
    const next = { ...object,
      location: location ? [0, 0, 0] : object.location.slice(),
      rotation: rotation ? [0, 0, 0] : object.rotation.slice(),
      scale: scale ? [1, 1, 1] : object.scale.slice() };
    const verts = object.mesh.verts.map(vertex => inverseTransformPoint(transformPoint(vertex, object), next).toArray());
    return { ...next, mesh: { ...object.mesh, verts } };
  }) };
}

function geometryCenter(mesh, type) {
  if (!mesh.verts.length) return [0, 0, 0];
  if (type === 'BOUNDS') {
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (const point of mesh.verts) for (let i = 0; i < 3; i++) {
      min[i] = Math.min(min[i], point[i]); max[i] = Math.max(max[i], point[i]);
    }
    return min.map((v, i) => (v + max[i]) / 2);
  }
  const center = [0, 0, 0];
  for (const point of mesh.verts) for (let i = 0; i < 3; i++) center[i] += point[i] / mesh.verts.length;
  return center;
}

export function setOrigin(scene, { type = 'ORIGIN_GEOMETRY', center = 'MEDIAN' } = {}, cursor = [0, 0, 0]) {
  if (!['ORIGIN_GEOMETRY', 'GEOMETRY_ORIGIN', 'ORIGIN_CURSOR'].includes(type)) throw new RangeError('Unknown origin type ' + type);
  if (!['MEDIAN', 'BOUNDS'].includes(center)) throw new RangeError('Unknown geometry center ' + center);
  const selected = new Set(scene.selected);
  return { ...scene, objects: scene.objects.map(object => {
    if (!selected.has(object.name)) return object;
    const pivot = type === 'ORIGIN_CURSOR' ? vector(cursor) : vector(geometryCenter(object.mesh, center));
    if (type === 'GEOMETRY_ORIGIN') {
      return { ...object, mesh: { ...object.mesh, verts: object.mesh.verts.map(v => vector(v).sub(pivot).toArray()) } };
    }
    if (type === 'ORIGIN_GEOMETRY') {
      const worldPivot = transformPoint(pivot.toArray(), object);
      return { ...object, location: worldPivot.toArray(),
        mesh: { ...object.mesh, verts: object.mesh.verts.map(v => vector(v).sub(pivot).toArray()) } };
    }
    // The difference of these inverse points is S^-1 R^-1 (old location - cursor).
    const delta = inverseTransformPoint(object.location, object).sub(inverseTransformPoint(cursor, object));
    return { ...object, location: pivot.toArray(),
      mesh: { ...object.mesh, verts: object.mesh.verts.map(v => vector(v).add(delta).toArray()) } };
  }) };
}

export function compareScene(actual, expected, { tol = 1e-4 } = {}) {
  const fail = reason => ({ ok: false, reason });
  if (actual.active !== expected.active) return fail('Different active object');
  if (JSON.stringify([...actual.selected].sort()) !== JSON.stringify([...expected.selected].sort())) return fail('Different selection');
  for (const group of ['objects', 'collections']) {
    const entries = new Map(actual[group].map(o => [o.name, o]));
    if (entries.size !== actual[group].length || entries.size !== expected[group].length) return fail('Different ' + group);
    for (const ref of expected[group]) {
      const o = entries.get(ref.name);
      if (!o) return fail('Missing ' + ref.name);
      for (const key of ['hidden', 'collection', 'parent']) if (o[key] !== ref[key]) return fail(ref.name + '.' + key);
      if (group === 'collections') continue;
      for (const key of ['location', 'scale']) {
        if (!ref[key].every((v, i) => Math.abs(v - o[key][i]) <= tol)) return fail(ref.name + '.' + key);
      }
      if (!(orientation(o.rotation).angleTo(orientation(ref.rotation)) <= tol)) return fail(ref.name + '.rotation');
    }
  }
  return { ok: true, reason: null };
}

// Record the effective drag parameters once. Each panel edit replaces one field
// and re-executes the operator on its original scene.
export function objectOperator(base, operator, values) {
  const params = {};
  const prefix = 'redo.' + operator + '.';
  for (const [id, value] of Object.entries(values ?? {})) {
    const path = id.slice(prefix.length).replace(/^TRANSFORM_OT_translate\./, '');
    const [key, axis] = path.split('.');
    if (axis && 'xyz'.includes(axis) && axis.length === 1) {
      (params[key] ??= [0,0,0])['xyz'.indexOf(axis)] = value;
    } else params[path] = value;
  }
  switch (operator) {
    case 'object.vertex_group_add':
    case 'object.vertex_group_remove':
    case 'object.vertex_group_assign':
    case 'object.vertex_group_remove_from':
    case 'object.vertex_group_select':
    case 'object.vertex_group_deselect':
    case 'object.vertex_group_normalize':
    case 'object.vertex_group_clean':
    case 'object.vertex_group_invert':
      return sceneVertexGroupOperator(base, operator, params);
    case 'transform.translate': return translate(base, params.value);
    case 'transform.rotate': return rotate(base, params.orient_axis, params.value);
    case 'transform.resize': return resize(base, params.value);
    case 'object.duplicate_move': return duplicate(base, params.value);
    case 'object.select_all': return selectAll(base);
    default: {
      const kind = /^mesh\.primitive_(.+)_add$/.exec(operator)?.[1];
      if (!primitives[kind]) throw new Error('Unsupported operator ' + operator);
      return addPrimitive(base, kind, params);
    }
  }
}

export function beginOperator(scene, operator, context) {
  function evaluate(fields) {
    return { scene: objectOperator(scene, operator, fields), redo: (id, value) => evaluate(adjust(fields, id, value)) };
  }
  return evaluate(invoke(operator, context));
}
