import { invoke, adjust } from './operators.js';
import { sceneVertexGroupOperator } from './vertex-groups.js';
import { Euler, Matrix3, Matrix4, Quaternion, Vector3 } from 'three';
import { circle, cone, cube, cylinder, grid, icoSphere, plane, quadSphere, torus, uvSphere } from './primitives.js';
import { ModifierStack } from './modifiers/stack.js';
import { fromEdit, Mesh, toEdit } from './mesh.js';
import { meshOperator } from './ops/mesh-operators.js';
import { blendFromShape, editActiveShape, shapeKeyAdd, shapeKeyClear, shapeKeyMirror,
  shapeKeyMove, shapeKeyRemove, shapeKeyRetime, shapePropagateToAll } from './shape-keys.js';

const rad = Math.PI / 180;
const axes = ['X', 'Y', 'Z'];
const unit = i => new Vector3().setComponent(i, 1);
const orientation = angles => new Quaternion().setFromEuler(new Euler(...angles.map(a => a * rad), 'ZYX'));
const vector = a => a?.isVector3 ? a.clone() : new Vector3().fromArray(a);
export const objectMatrix = object => new Matrix4().compose(vector(object.location), orientation(object.rotation), vector(object.scale));
function transformedMeshNormals(mesh, from, to) {
  if (!mesh.customNormals) return mesh.customNormals;
  const factor = objectMatrix(to).invert().multiply(objectMatrix(from));
  const normalMatrix = new Matrix3().getNormalMatrix(factor);
  return mesh.customNormals.map(face => face?.map(normal => {
    const n = new Vector3(...normal).applyMatrix3(normalMatrix).normalize();
    return n.toArray();
  }));
}

function transformMeshPoints(mesh, apply) {
  const shapeKeys = mesh.shapeKeys ?? mesh.shape_keys;
  const transformedKeys = Array.isArray(shapeKeys) ? shapeKeys.map(key => ({
    ...key, coordinates: (key.coordinates ?? key.coords ?? []).map(point => apply(point).toArray()),
  })) : shapeKeys;
  return { ...mesh, verts: mesh.verts.map(point => apply(point).toArray()),
    ...(Array.isArray(shapeKeys) ? { shapeKeys: transformedKeys } : {}) };
}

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

export function available(objects, name) {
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
  return { ...scene, objects: scene.objects.map(o => o.name === target ? { ...o, name } : o.parent === target ? { ...o, parent: name } : o),
    active: scene.active === target ? name : scene.active, selected: scene.selected.map(n => n === target ? name : n) };
}

export function toggleCollection(scene, name, hidden) {
  return { ...scene, collections: scene.collections.map(c => c.name === name ? { ...c, hidden: hidden ?? !c.hidden } : c) };
}

function uniqueCollectionName(collections, requested = 'Collection') {
  const base = String(requested || 'Collection').trim() || 'Collection';
  const names = new Set(collections.map(collection => collection.name));
  if (!names.has(base)) return base;
  let suffix = 1;
  while (names.has(`${base}.${String(suffix).padStart(3, '0')}`)) suffix++;
  return `${base}.${String(suffix).padStart(3, '0')}`;
}

export function createCollection(scene, { name = 'Collection', parent = null } = {}) {
  if (parent != null && !scene.collections.some(collection => collection.name === parent)) {
    throw new RangeError(`Unknown parent collection: ${parent}`);
  }
  const collection = { name: uniqueCollectionName(scene.collections, name), parent,
    hidden: false, excluded: false };
  return { ...scene, collections: [...scene.collections, collection] };
}

function withObjectCollections(object, collections) {
  const links = [...new Set(collections)];
  return { ...object, collections: links, collection: links.find(name => name !== null) ?? null };
}

export function moveObjectsToCollection(scene, names, collectionName) {
  if (!scene.collections.some(collection => collection.name === collectionName)) {
    throw new RangeError(`Unknown collection: ${collectionName}`);
  }
  const selected = new Set(names);
  return { ...scene, objects: scene.objects.map(object => selected.has(object.name)
    ? withObjectCollections(object, [collectionName]) : object) };
}

export function linkObjectsToCollection(scene, names, collectionName) {
  if (!scene.collections.some(collection => collection.name === collectionName)) {
    throw new RangeError(`Unknown collection: ${collectionName}`);
  }
  const selected = new Set(names);
  return { ...scene, objects: scene.objects.map(object => selected.has(object.name)
    ? withObjectCollections(object, [...(object.collections ?? [object.collection ?? null]), collectionName]) : object) };
}

export function unlinkObjectsFromCollection(scene, names, collectionName) {
  const selected = new Set(names);
  return { ...scene, objects: scene.objects.map(object => selected.has(object.name)
    ? withObjectCollections(object, (object.collections ?? [object.collection ?? null])
      .filter(name => name !== collectionName)) : object) };
}

export function deleteCollectionHierarchy(scene, name) {
  if (!scene.collections.some(collection => collection.name === name)) throw new RangeError(`Unknown collection: ${name}`);
  const removed = new Set([name]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const collection of scene.collections) if (removed.has(collection.parent) && !removed.has(collection.name)) {
      removed.add(collection.name);
      changed = true;
    }
  }
  const collections = scene.collections.filter(collection => !removed.has(collection.name))
    .map(collection => removed.has(collection.parent) ? { ...collection, parent: null } : collection);
  const objects = scene.objects.map(object => withObjectCollections(object,
    (object.collections ?? [object.collection ?? null]).filter(collection => !removed.has(collection))));
  return { ...scene, collections, objects };
}

export function unlinkCollection(scene, name) {
  const collection = scene.collections.find(item => item.name === name);
  if (!collection) throw new RangeError(`Unknown collection: ${name}`);
  const collections = scene.collections.filter(item => item.name !== name).map(item =>
    item.parent === name ? { ...item, parent: collection.parent ?? null } : item);
  const objects = scene.objects.map(object => withObjectCollections(object,
    (object.collections ?? [object.collection ?? null]).filter(link => link !== name)));
  return { ...scene, collections, objects };
}

const primitives = { cube: ['Cube', cube], cylinder: ['Cylinder', cylinder], circle: ['Circle', circle],
  cone: ['Cone', cone], torus: ['Torus', torus], ico_sphere: ['Icosphere', icoSphere],
  uv_sphere: ['Sphere', uvSphere], quad_sphere: ['Quadsphere', quadSphere], plane: ['Plane', plane], grid: ['Grid', grid] };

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

export function inverseTransformPoint(point, object) {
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
  if (mesh.selection) {
    const selected = mesh.selection;
    result.selection = {
      verts: ids.flatMap((id, index) => selected.verts?.includes(id) ? [index] : []),
      edges: edgeIds.flatMap((id, index) => selected.edges?.includes(id) ? [index] : []),
      faces: faceIds.flatMap((id, index) => selected.faces?.includes(id) ? [index] : []),
    };
  }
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

function reverseCycle(cycle) { return [cycle[0], ...cycle.slice(1).reverse()]; }

function reverseCorners(values) {
  return values ? [values[0], ...values.slice(1).reverse()] : values;
}

function objectMirror(object) {
  return object.scale.reduce((product, value) => product * value, 1) < 0;
}

function joinMeshAttributes(objects, vertexOffsets, faceOffsets) {
  const vertexGroups = [];
  for (const object of objects) for (const name of object.mesh.vertexGroups ?? []) {
    if (!vertexGroups.includes(name)) vertexGroups.push(name);
  }
  const vertexGroupWeights = [];
  for (const object of objects) for (const [index, vertex] of object.mesh.verts.entries()) {
    const source = object.mesh.vertexGroupWeights?.[index] ?? {};
    vertexGroupWeights[vertexOffsets.get(object) + index] = Object.fromEntries(vertexGroups
      .filter(name => source[name] !== undefined).map(name => [name, source[name]]));
  }
  const smoothFaces = [], materialIndices = [], uvNames = new Set(), colorNames = new Set();
  const materialSlots = [];
  for (const object of objects) {
    for (const name of Object.keys(object.mesh.uvLayers ?? {})) uvNames.add(name);
    for (const name of Object.keys(object.mesh.colorAttributes ?? {})) colorNames.add(name);
    for (const material of object.mesh.materialSlots ?? object.materialSlots ?? []) {
      const key = typeof material === 'string' ? material : material?.name;
      if (!materialSlots.some(value => (typeof value === 'string' ? value : value?.name) === key)) materialSlots.push(material);
    }
  }
  const materialIndex = new Map(materialSlots.map((material, index) =>
    [typeof material === 'string' ? material : material?.name, index]));
  const uvLayers = Object.fromEntries([...uvNames].map(name => [name, []]));
  const colorAttributes = Object.fromEntries([...colorNames].map(name => {
    const source = objects.map(object => object.mesh.colorAttributes?.[name]).find(Boolean);
    return [name, { domain: source.domain, dataType: source.dataType,
      values: source.domain === 'POINT' ? [] : [] }];
  }));
  const seams = [], sharpEdges = [];
  const reverseFaceByObject = new Map(objects.map(object => [object, objectMirror(object) !== objectMirror(objects[0])]));
  for (const object of objects) {
    const mesh = object.mesh, vertexOffset = vertexOffsets.get(object);
    const faceOffset = faceOffsets.get(object);
    for (let face = 0; face < mesh.faces.length; face++) {
      smoothFaces.push(Boolean(mesh.smoothFaces?.[face]));
      const sourceIndex = mesh.materialIndices?.[face] ?? 0;
      const sourceMaterial = (mesh.materialSlots ?? object.materialSlots ?? [])[sourceIndex];
      materialIndices.push(sourceMaterial === undefined ? sourceIndex :
        materialIndex.get(typeof sourceMaterial === 'string' ? sourceMaterial : sourceMaterial?.name) ?? sourceIndex);
      for (const name of uvNames) {
        const values = mesh.uvLayers?.[name]?.[face] ?? mesh.uv?.[face];
        uvLayers[name].push(reverseFaceByObject.get(object) ? reverseCorners(values) : values?.map(value => value.slice()));
      }
      for (const name of colorNames) {
        const attribute = colorAttributes[name], source = mesh.colorAttributes?.[name];
        if (attribute.domain !== 'CORNER') continue;
        const values = source?.values?.[face];
        attribute.values.push(reverseFaceByObject.get(object) ? reverseCorners(values) : values?.map(value => value?.slice()));
      }
    }
    for (const name of colorNames) {
      const attribute = colorAttributes[name], source = mesh.colorAttributes?.[name];
      if (attribute.domain !== 'POINT') continue;
      for (let vertex = 0; vertex < mesh.verts.length; vertex++) {
        attribute.values[vertexOffset + vertex] = source?.values?.[vertex]?.slice();
      }
    }
    for (const edge of mesh.seams ?? []) seams.push(edge.map(vertex => vertex + vertexOffset));
    for (const edge of mesh.sharpEdges ?? []) sharpEdges.push(edge.map(vertex => vertex + vertexOffset));
  }
  const customNormals = [];
  for (const object of objects) for (let face = 0; face < object.mesh.faces.length; face++) {
    const values = object.mesh.customNormals?.[face];
    customNormals.push(reverseFaceByObject.get(object) ? reverseCorners(values) : values?.map(value => value?.slice()));
  }
  const uvSelection = [], uvPins = [];
  for (const object of objects) for (let face = 0; face < object.mesh.faces.length; face++) {
    uvSelection.push(object.mesh.uvSelection?.[face]?.slice());
    uvPins.push(object.mesh.uvPins?.[face]?.slice());
  }
  return {
    vertexGroups, vertexGroupWeights,
    smoothFaces: smoothFaces.some(Boolean) ? smoothFaces : undefined,
    materialIndices: materialIndices.some(Boolean) ? materialIndices : undefined,
    uvLayers: uvNames.size ? uvLayers : undefined,
    activeUVLayer: objects[0].mesh.activeUVLayer ?? [...uvNames][0],
    colorAttributes: colorNames.size ? colorAttributes : undefined,
    activeColorAttribute: objects[0].mesh.activeColorAttribute,
    renderColorAttribute: objects[0].mesh.renderColorAttribute,
    seams: seams.length ? seams : undefined, sharpEdges: sharpEdges.length ? sharpEdges : undefined,
    customNormals: customNormals.some(Boolean) ? customNormals : undefined,
    uvSelection: uvSelection.some(Boolean) ? uvSelection : undefined,
    uvPins: uvPins.some(Boolean) ? uvPins : undefined,
    materialSlots: materialSlots.length ? materialSlots : undefined,
  };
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
  const objects = [active, ...joining];
  const vertexOffsets = new Map(), faceOffsets = new Map();
  let vertexCount = 0, faceCount = 0;
  for (const object of objects) {
    vertexOffsets.set(object, vertexCount); faceOffsets.set(object, faceCount);
    vertexCount += object.mesh.verts.length; faceCount += object.mesh.faces.length;
  }
  const verts = active.mesh.verts.map(v => v.slice());
  const faces = active.mesh.faces.map(f => f.slice());
  const hasEdges = active.mesh.edges || joining.some(o => o.mesh.edges);
  const edges = hasEdges ? (active.mesh.edges ?? faceEdges(active.mesh.faces)).map(e => e.slice()) : undefined;
  for (const object of joining) {
    const offset = verts.length;
    verts.push(...object.mesh.verts.map(v => inverseTransformPoint(transformPoint(v, object), active).toArray()));
    const flipped = objectMirror(object) !== objectMirror(active);
    faces.push(...object.mesh.faces.map(face => (flipped ? reverseCycle(face) : face).map(v => v + offset)));
    if (edges) edges.push(...(object.mesh.edges ?? faceEdges(object.mesh.faces)).map(edge => edge.map(v => v + offset)));
  }
  const attrs = joinMeshAttributes(objects, vertexOffsets, faceOffsets);
  const customNormals = joinMeshAttributes(objects, vertexOffsets, faceOffsets).customNormals;
  if (customNormals) {
    let offset = 0;
    const transformed = [];
    for (const object of objects) {
      const values = transformedMeshNormals(object.mesh, object, active);
      transformed.push(...(values ?? object.mesh.faces.map(() => undefined)).map((face, i) =>
        object !== active && objectMirror(object) !== objectMirror(active) ? reverseCorners(face) : face));
      offset += object.mesh.faces.length;
    }
    for (let i = 0; i < transformed.length; i++) customNormals[i] = transformed[i];
  }
  const mesh = { ...active.mesh, verts, faces, ...(edges ? { edges } : {}) };
  mesh.selection = { verts: verts.map((_, index) => index),
    edges: (edges ?? faceEdges(faces)).map((_, index) => index),
    faces: faces.map((_, index) => index) };
  for (const [field, value] of Object.entries(attrs)) {
    if (value !== undefined) mesh[field] = value;
    else delete mesh[field];
  }
  const materials = [];
  for (const object of objects) for (const material of object.materials ?? []) {
    if (!materials.some(item => item.name === material.name)) materials.push(material);
  }
  const joined = { ...active, ...(materials.length ? { materials } : {}),
    ...(attrs.materialSlots ? { materialSlots: attrs.materialSlots } : {}), mesh };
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

export function applyTransform(scene, { location = false, rotation = false, scale = false,
  corrective_flip_normals = true } = {}) {
  if (!location && !rotation && !scale) return scene;
  const selected = new Set(scene.selected);
  return { ...scene, objects: scene.objects.map(object => {
    if (!selected.has(object.name)) return object;
    const next = { ...object,
      location: location ? [0, 0, 0] : object.location.slice(),
      rotation: rotation ? [0, 0, 0] : object.rotation.slice(),
      scale: scale ? [1, 1, 1] : object.scale.slice() };
    const customNormals = transformedMeshNormals(object.mesh, object, next);
    const mesh = transformMeshPoints(object.mesh, vertex => inverseTransformPoint(transformPoint(vertex, object), next));
    if (customNormals) mesh.customNormals = customNormals;
    const determinant = object.scale.reduce((product, value) => product * value, 1) /
      next.scale.reduce((product, value) => product * value, 1);
    if (corrective_flip_normals && determinant < 0) {
      mesh.faces = mesh.faces.map(reverseCycle);
      for (const name of Object.keys(mesh.uvLayers ?? {})) mesh.uvLayers[name] = mesh.uvLayers[name].map(reverseCorners);
      for (const attribute of Object.values(mesh.colorAttributes ?? {})) if (attribute.domain === 'CORNER') {
        attribute.values = attribute.values.map(reverseCorners);
      }
      if (mesh.customNormals) mesh.customNormals = mesh.customNormals.map(reverseCorners);
      if (mesh.smoothFaces) mesh.smoothFaces = mesh.smoothFaces.slice();
    }
    return { ...next, mesh };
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

// Signed triangle areas account for concave polygons. Volume is accumulated
// around the mean of face corners, so loose vertices do not shift an open shell.
function massCenter(mesh, volume) {
  const surface = new Vector3(), fallback = new Vector3();
  let area = 0, corners = 0;
  for (const face of mesh.faces) {
    const a = vector(mesh.verts[face[0]]), normal = new Vector3();
    const moment = new Vector3();
    for (const v of face) { fallback.add(vector(mesh.verts[v])); corners++; }
    for (let i = 1; i + 1 < face.length; i++) {
      const b = vector(mesh.verts[face[i]]), c = vector(mesh.verts[face[i + 1]]);
      normal.add(b.sub(a).cross(c.sub(a)));
    }
    normal.normalize();
    for (let i = 1; i + 1 < face.length; i++) {
      const b = vector(mesh.verts[face[i]]), c = vector(mesh.verts[face[i + 1]]);
      const weight = b.clone().sub(a).cross(c.clone().sub(a)).dot(normal);
      moment.addScaledVector(b.add(c).add(a), weight / 3);
      area += weight;
    }
    surface.add(moment);
  }
  if (!area) return fallback.divideScalar(corners || 1);
  surface.divideScalar(area);
  if (!volume) return surface;
  const reference = fallback.divideScalar(corners);
  const moment = new Vector3();
  let total = 0;
  for (const face of mesh.faces) {
    const a = vector(mesh.verts[face[0]]).sub(reference);
    for (let i = 1; i + 1 < face.length; i++) {
      const b = vector(mesh.verts[face[i]]).sub(reference), c = vector(mesh.verts[face[i + 1]]).sub(reference);
      const weight = a.dot(b.clone().cross(c));
      moment.addScaledVector(b.add(c).add(a), weight / 4);
      total += weight;
    }
  }
  return total ? reference.add(moment.divideScalar(total)) : reference;
}

export function setOrigin(scene, { type = 'ORIGIN_GEOMETRY', center = 'MEDIAN' } = {}, cursor = [0, 0, 0]) {
  if (!['ORIGIN_GEOMETRY', 'GEOMETRY_ORIGIN', 'ORIGIN_CURSOR', 'ORIGIN_CENTER_OF_MASS', 'ORIGIN_CENTER_OF_VOLUME'].includes(type)) throw new RangeError('Unknown origin type ' + type);
  if (!['MEDIAN', 'BOUNDS'].includes(center)) throw new RangeError('Unknown geometry center ' + center);
  const selected = new Set(scene.selected);
  return { ...scene, objects: scene.objects.map(object => {
    if (!selected.has(object.name)) return object;
    const pivot = type === 'ORIGIN_CURSOR' ? vector(cursor) : type.startsWith('ORIGIN_CENTER_OF_')
      ? massCenter(object.mesh, type === 'ORIGIN_CENTER_OF_VOLUME') : vector(geometryCenter(object.mesh, center));
    if (type === 'GEOMETRY_ORIGIN') {
      return { ...object, mesh: transformMeshPoints(object.mesh, v => vector(v).sub(pivot)) };
    }
    if (type !== 'ORIGIN_CURSOR') {
      const worldPivot = transformPoint(pivot.toArray(), object);
      return { ...object, location: worldPivot.toArray(),
        mesh: transformMeshPoints(object.mesh, v => vector(v).sub(pivot)) };
    }
    // The difference of these inverse points is S^-1 R^-1 (old location - cursor).
    const delta = inverseTransformPoint(object.location, object).sub(inverseTransformPoint(cursor, object));
    return { ...object, location: pivot.toArray(),
      mesh: transformMeshPoints(object.mesh, v => vector(v).add(delta)) };
  }) };
}

function activeObject(scene) {
  return scene.objects.find(object => object.name === scene.active);
}

function objectShapeKeyOperator(scene, operator, params) {
  const object = activeObject(scene);
  if (!object) throw new RangeError('Shape key operation requires an active object');
  const isMesh = object.mesh instanceof Mesh;
  const mesh = isMesh ? object.mesh : fromEdit({ ...object.mesh,
    edges: object.mesh.edges ?? faceEdges(object.mesh.faces),
    selection: object.mesh.selection ?? { verts: [], edges: [], faces: [] } });
  const operations = {
    'object.shape_key_add': () => shapeKeyAdd(mesh, params),
    'object.shape_key_remove': () => shapeKeyRemove(mesh, params),
    'object.shape_key_move': () => shapeKeyMove(mesh, params),
    'object.shape_key_clear': () => shapeKeyClear(mesh),
    'object.shape_key_retime': () => shapeKeyRetime(mesh),
    'object.shape_key_mirror': () => shapeKeyMirror(mesh, params),
  };
  const result = operations[operator]();
  return { ...scene, objects: scene.objects.map(item => item === object
    ? { ...item, mesh: isMesh ? result : toEdit(result) } : item) };
}

function meshShapeKeyOperator(scene, operator, params) {
  const object = activeObject(scene);
  if (!object) throw new RangeError('Shape key operation requires an active object');
  const isMesh = object.mesh instanceof Mesh;
  const mesh = isMesh ? object.mesh : fromEdit({ ...object.mesh,
    edges: object.mesh.edges ?? faceEdges(object.mesh.faces),
    selection: object.mesh.selection ?? { verts: [], edges: [], faces: [] } });
  const result = operator === 'mesh.blend_from_shape'
    ? blendFromShape(mesh, params) : shapePropagateToAll(mesh);
  return { ...scene, objects: scene.objects.map(item => item === object
    ? { ...item, mesh: isMesh ? result : toEdit(result) } : item) };
}

function modifierFor(stack, name) {
  if (name && typeof name === 'object' && stack.modifiers.includes(name)) return name;
  const found = stack.modifiers.find(modifier => modifier.name === name || modifier.type === name);
  return found ?? (!name ? stack.modifiers[0] : undefined);
}

function applyObjectModifier(object, settings, frame) {
  let stack = object.modifierStack instanceof ModifierStack ? object.modifierStack :
    object.modifiers instanceof ModifierStack ? object.modifiers : null;
  let stored = object.modifiers;
  let mesh = object.mesh;
  if (!stack && Array.isArray(stored)) {
    const base = mesh instanceof Mesh ? mesh : fromEdit({ ...mesh,
      edges: mesh.edges ?? faceEdges(mesh.faces), selection: mesh.selection ?? { verts: [], edges: [], faces: [] } });
    stack = new ModifierStack(base);
    for (const entry of stored) {
      const modifier = stack.add(entry.type, { ...(entry.settings ?? {}), ...(entry.values ?? {}), ...entry });
      modifier.name = entry.name;
    }
  }
  if (!stack) throw new RangeError('The object has no modifier stack');
  const modifier = modifierFor(stack, settings.modifier);
  if (!modifier) throw new RangeError('Unknown modifier ' + settings.modifier);
  stack.apply(modifier, { frame,
    apply_as_shape_key: Boolean(settings.apply_as_shape_key),
    save_as_shape_key: Boolean(settings.save_as_shape_key),
    keep_modifier: Boolean(settings.keep_modifier) });
  const nextMesh = mesh instanceof Mesh ? stack.base : toEdit(stack.base);
  return { ...object, mesh: nextMesh,
    ...(Array.isArray(stored) && !(settings.keep_modifier || settings.save_as_shape_key)
      ? { modifiers: stored.filter(entry => entry.name !== modifier.name && entry.type !== modifier.type) } : {}) };
}

/** Apply the named modifier using the same stack evaluator used by the UI. */
export function modifierApply(target, settings = {}, { frame = 1 } = {}) {
  if (target instanceof ModifierStack) {
    const modifier = modifierFor(target, settings.modifier);
    if (!modifier) throw new RangeError('Unknown modifier ' + settings.modifier);
    target.apply(modifier, { frame, apply_as_shape_key: Boolean(settings.apply_as_shape_key),
      save_as_shape_key: Boolean(settings.save_as_shape_key), keep_modifier: Boolean(settings.keep_modifier) });
    return target;
  }
  if (!target?.objects) throw new TypeError('Modifier apply requires a scene or ModifierStack');
  const names = settings.use_selected_objects ? target.selected : [target.active];
  const selected = new Set(names);
  const objects = target.objects.map(object => selected.has(object.name)
    ? applyObjectModifier(object, settings, frame) : object);
  return { ...target, objects };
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
export function objectOperator(base, operator, values, context = {}) {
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
    case 'object.transform_apply': return applyTransform(base, params);
    case 'object.origin_set': return setOrigin(base, params, context.cursor ?? params.cursor ?? [0, 0, 0]);
    case 'object.join': return joinObjects(base);
    case 'object.modifier_apply': return modifierApply(base, params, { frame: params.frame ?? 1 });
    case 'object.modifier_apply_as_shapekey': return modifierApply(base,
      { ...params, apply_as_shape_key: true }, { frame: params.frame ?? 1 });
    case 'object.shape_key_add':
    case 'object.shape_key_remove':
    case 'object.shape_key_move':
    case 'object.shape_key_clear':
    case 'object.shape_key_retime':
    case 'object.shape_key_mirror': return objectShapeKeyOperator(base, operator, params);
    case 'transform.translate': return translate(base, params.value);
    case 'transform.rotate': return rotate(base, params.orient_axis, params.value);
    case 'transform.resize': return resize(base, params.value);
    case 'object.duplicate_move': return duplicate(base, params.value);
    case 'object.select_all': return selectAll(base);
    default: {
      if (operator.startsWith('mesh.') && !operator.startsWith('mesh.primitive_')) {
        if (operator === 'mesh.blend_from_shape' || operator === 'mesh.shape_propagate_to_all') {
          return meshShapeKeyOperator(base, operator, params);
        }
        const object = activeObject(base);
        if (!object) throw new RangeError('Mesh operation requires an active object');
        const editable = object.mesh instanceof Mesh ? object.mesh : fromEdit({ ...object.mesh,
          edges: object.mesh.edges ?? faceEdges(object.mesh.faces), selection: object.mesh.selection ?? { verts: [], edges: [], faces: [] } });
        const result = editActiveShape(editable, input => meshOperator(input, operator, { ...params,
          ...(operator === 'mesh.sort_elements' && context.cursor ? { cursor: context.cursor } : {}) }));
        const mesh = object.mesh instanceof Mesh ? result : toEdit(result);
        return { ...base, objects: base.objects.map(item => item === object ? { ...item, mesh } : item) };
      }
      const kind = /^mesh\.primitive_(.+)_add$/.exec(operator)?.[1];
      if (!primitives[kind]) throw new Error('Unsupported operator ' + operator);
      return addPrimitive(base, kind, params);
    }
  }
}

export function beginOperator(scene, operator, context) {
  function evaluate(fields) {
    return { scene: objectOperator(scene, operator, fields, context), redo: (id, value) => evaluate(adjust(fields, id, value)) };
  }
  return evaluate(invoke(operator, context));
}
