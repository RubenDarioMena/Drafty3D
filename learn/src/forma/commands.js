import { registerObjectCommands } from './object-commands.js';
import { invoke } from '../operators.js';
import { Mesh, cornerNormals, fromEdit, toEdit } from '../mesh.js';
import { createMaterial } from '../materials/material.js';
import { ModifierStack, modifierTypes } from '../modifiers/stack.js';
import { bindMeshDeform } from '../modifiers/mesh-deform.js';
import * as shapeKeys from '../shape-keys.js';
import * as sceneOps from '../scene-ops.js';
import { sceneVertexGroupOperator } from '../vertex-groups.js';
import * as bevel from '../ops/bevel.js';
import * as bridge from '../ops/bridge.js';
import * as cleanup from '../ops/cleanup.js';
import * as connect from '../ops/connect.js';
import * as cut from '../ops/cut.js';
import * as deleteOps from '../ops/delete.js';
import * as dissolve from '../ops/dissolve.js';
import * as extrude from '../ops/extrude.js';
import * as fill from '../ops/fill.js';
import * as inset from '../ops/inset.js';
import * as knife from '../ops/knife.js';
import { loopCut } from '../ops/loopcut.js';
import * as merge from '../ops/merge.js';
import * as meshOperators from '../ops/mesh-operators.js';
import * as normals from '../ops/normals.js';
import * as poke from '../ops/poke.js';
import * as proportional from '../ops/proportional.js';
import * as select from '../ops/select.js';
import { flushSelection } from '../ops/select.js';
import * as shading from '../ops/shading.js';
import * as slide from '../ops/slide.js';
import * as smooth from '../ops/smooth.js';
import * as spin from '../ops/spin.js';
import * as subdivide from '../ops/subdivide.js';
import * as symmetrize from '../ops/symmetrize.js';
import * as transform from '../ops/transform.js';
import { runUVOperator, uvOperators } from '../uv/operators.js';
import { averageIslandsScale } from '../uv/average-scale.js';
import { followActiveQuads } from '../uv/follow-quads.js';
import { lightmapPack } from '../uv/lightmap.js';
import { packIslands } from '../uv/pack.js';
import { cubeProject, cylinderProject, resetUVs, sphereProject } from '../uv/project.js';
import { smartProject } from '../uv/smart-project.js';
import { minimizeStretch } from '../uv/stretch.js';
import { unwrap } from '../uv/unwrap-mesh.js';
import { applyEditTransform, applyModalTransform, transformEditPositions } from './transform-ops.js';
import { registerMeshTransformUVCommands } from './mesh-transform-uv-commands.js';

const commandMap = new Map();
const clone = value => structuredClone(value);
const integerParameter = /(^|[._])(active_face|edge|frame|index|iterations|major_segments|minor_segments|number|number_cuts|pref_pack_quality|quality|random_seed|repeat|ring_count|seed|segments|skip|span|steps|subdivisions|vertices|x_subdivisions|y_subdivisions)([._]|$)/i;
const vector = (params, name, fallback) => {
  if (Array.isArray(params[name])) return params[name];
  const candidates = [name, `TRANSFORM_OT_translate.${name}`, `TRANSFORM_OT_shrink_fatten.${name}`];
  for (const prefix of candidates) {
    const value = ['x', 'y', 'z'].map(axis => params[`${prefix}.${axis}`]);
    if (value.every(Number.isFinite)) return value;
  }
  return fallback;
};
const valueOf = (params, names, fallback) => {
  for (const name of names) if (params[name] !== undefined) return params[name];
  return fallback;
};

function invokeDefaults(id) {
  try {
    const fields = invoke(id, { confirmed: true });
    if (!fields) return {};
    const prefix = `redo.${id}.`;
    return Object.fromEntries(Object.entries(fields).filter(([key]) => key.startsWith(prefix))
      .map(([key, value]) => [key.slice(prefix.length), value]));
  } catch { return {}; }
}

function rangeFor(name, value, commandId) {
  const id = name.toLowerCase();
  if (commandId === 'mesh.select_nth') {
    if (id === 'skip') return { min: 0, max: null };
    if (id === 'nth') return { min: 1, max: null };
  }
  if (commandId === 'transform.vertex_random') {
    if (id === 'offset') return { min: null, max: null };
    if (id === 'seed') return { min: 0, max: 10000 };
    if (id === 'uniform' || id === 'normal') return { min: 0, max: 1 };
  }
  if (commandId === 'mesh.select_random') {
    if (id === 'ratio') return { min: 0, max: 1 };
    if (id === 'seed') return { min: 0, max: 0x7fffffff };
  }
  if (id === 'radius' && ['uv.cylinder_project', 'uv.sphere_project'].includes(commandId)) {
    return { min: 0, max: null, minExclusive: true };
  }
  // Bridge's default is one uncut bridge. Zero cuts is valid here, unlike the
  // similarly named subdivision counts on other mesh operators.
  if (id === 'number_cuts' && value === 0) return { min: 0, max: 0 };
  if (/^(segments|number_cuts|steps|repeat|iterations|span|vertices|subdivisions|ring_count|major_segments|minor_segments)$/.test(id)) {
    return { min: 1, max: null };
  }
  if (id === 'profile') return { min: 0.5, max: 1 };
  if (id === 'weight') return value > 1 ? { min: 1, max: 100 } : { min: 0, max: 1 };
  if (/^(factor|blend|merge_factor|lambda_factor|area_weight|smoothness)$/.test(id)) return { min: 0, max: 1 };
  if (id.includes('threshold') || id.includes('margin') || id === 'offset' || id === 'thickness') return { min: 0, max: null };
  if (id === 'radius' || id.endsWith('_radius') || id === 'size' || id === 'depth') return { min: 0, max: null };
  return { min: null, max: null };
}

const enumItems = {
  action: ['SELECT', 'DESELECT', 'INVERT', 'TOGGLE'], type: ['VERT', 'EDGE', 'FACE', 'ONLY_FACE', 'EDGE_FACE'],
  mode: ['VERT', 'EDGE', 'FACE'], select_mode: ['VERT', 'EDGE', 'FACE'],
  selectMode: ['VERT', 'EDGE', 'FACE'], orientation: ['GLOBAL', 'LOCAL', 'NORMAL', 'VIEW', 'CURSOR'],
  orient_type: ['GLOBAL', 'LOCAL', 'NORMAL', 'VIEW', 'CURSOR'], orient_axis: ['X', 'Y', 'Z'],
  pivot_point: ['BOUNDING_BOX_CENTER', 'CURSOR', 'INDIVIDUAL_ORIGINS', 'MEDIAN', 'CENTER'],
  axis: ['X', 'Y', 'Z'], direction: ['NEGATIVE_X', 'POSITIVE_X', 'NEGATIVE_Y', 'POSITIVE_Y', 'NEGATIVE_Z', 'POSITIVE_Z'],
  method: ['CONFORMAL', 'ANGLE_BASED', 'MINIMUM_STRETCH', 'AUTO', 'EVEN', 'LENGTH_AVERAGE'],
  margin_method: ['SCALED', 'ADD', 'FRACTION'], fill_type: ['NOTHING', 'NGON', 'TRIFAN'],
  end_fill_type: ['NOTHING', 'NGON', 'TRIFAN'], center_mode: ['MEDIAN_WEIGHTED', 'MEDIAN', 'BOUNDS'],
  compare: ['EQUAL', 'GREATER', 'LESS'], direction_type: ['ALIGN_TO_OBJECT', 'ALIGN_TO_NORMAL'],
  affect: ['EDGES', 'VERTICES'], offset_type: ['OFFSET', 'WIDTH', 'DEPTH', 'PERCENT', 'ABSOLUTE'],
  decimate_type: ['COLLAPSE', 'UNSUBDIV', 'DISSOLVE'], sticky_select_mode: ['DISABLED', 'SHARED_LOCATION', 'SHARED_VERTEX'],
  elements: ['VERT', 'EDGE', 'FACE'], average_type: ['CUSTOM_NORMAL', 'FACE_AREA', 'CORNER_ANGLE'],
  group_select_mode: ['ACTIVE', 'ALL', 'BONE_DEFORM'],
  uv_select_mode: ['VERTEX', 'EDGE', 'FACE', 'ISLAND'],
  operation: ['DIFFERENCE', 'UNION', 'INTERSECT'], solver: ['EXACT', 'FAST'],
  mode_set: ['OBJECT', 'EDIT'], name: [],
};

function schemaFor(defaults, customEnums = {}, commandId) {
  return Object.entries(defaults).sort(([a], [b]) => a.localeCompare(b)).map(([id, value]) => {
    const knownItems = customEnums[id] ?? enumItems[id] ?? enumItems[id.split('.').at(-1)];
    let type = value === null ? 'any' : typeof value;
    if (Array.isArray(value)) type = value.length === 3 && value.every(Number.isFinite) ? 'vector3' : 'array';
    if (type === 'number' && (integerParameter.test(id) || commandId === 'mesh.fill_grid' && id === 'offset' ||
        (commandId === 'mesh.select_nth' && ['nth', 'offset'].includes(id)))) type = 'integer';
    // Some parameters named "axis" are vectors (mesh.spin), so retain the
    // declared array shape instead of treating every matching name as an enum.
    if (knownItems?.length && !Array.isArray(value)) type = 'enum';
    const range = ['number', 'integer'].includes(type) ? rangeFor(id, value, commandId) : null;
    const defaultValue = type === 'enum' && !knownItems.includes(value) ? knownItems[0] : value;
    return { id, type, default: clone(defaultValue), range,
      enumItems: type === 'enum' ? [...knownItems] : [] };
  });
}

function register(id, label, mode, run, defaults = {}, customEnums = {}) {
  const params = { ...invokeDefaults(id), ...defaults };
  commandMap.set(id, { id, label, mode, params: schemaFor(params, customEnums, id), run,
    defaults: params });
}

function activeObject(engine) {
  const object = engine.state.objects.find(item => item.name === engine.state.active);
  if (!object) throw new RangeError('An active object is required');
  return object;
}

function collectionName(engine, params = {}) {
  const requested = params.collection ?? params.name ?? params.parent;
  if (typeof requested === 'string' && engine.state.collections.some(item => item.name === requested)) return requested;
  const uid = params.collection_uid;
  if (uid !== undefined && uid !== -1) {
    const found = engine.state.collections.find(item => item.uid === uid);
    if (found) return found.name;
    if (Number.isInteger(uid) && uid >= 0 && uid < engine.state.collections.length) return engine.state.collections[uid].name;
  }
  const index = params.collection_index;
  if (Number.isInteger(index) && engine.state.collections[index]) return engine.state.collections[index].name;
  if (requested !== undefined) throw new RangeError(`Unknown collection: ${requested}`);
  return null;
}

function selectedObjectNames(engine) {
  const names = engine.state.selected.filter(name => engine.state.objects.some(object => object.name === name));
  return names.length ? names : [activeObject(engine).name];
}

function simpleProportionalSpace(engine, params) {
  const object = engine.state.objects.find(item => item.name === engine.state.active);
  return (params.orient_type ?? 'GLOBAL') === 'GLOBAL' && ['MEDIAN', undefined].includes(params.pivot_point) &&
    object?.rotation.every(value => value === 0) && object?.scale.every(value => value === 1);
}

function simpleMeshTransformSpace(engine, params) {
  const object = engine.state.objects.find(item => item.name === engine.state.active);
  return (params.orient_type ?? 'GLOBAL') === 'GLOBAL' && ['MEDIAN', undefined].includes(params.pivot_point) &&
    object?.rotation.every(value => value === 0) && object?.scale.every(value => value === 1);
}

function uniqueMaterialName(materials, requested = 'Material') {
  const base = String(requested || 'Material').trim() || 'Material';
  const names = new Set(materials.map(material => material.name));
  if (!names.has(base)) return base;
  let suffix = 1;
  while (names.has(`${base}.${String(suffix).padStart(3, '0')}`)) suffix++;
  return `${base}.${String(suffix).padStart(3, '0')}`;
}

function materialSlotsFor(object) {
  return [...(object.materialSlots ?? object.mesh.materialSlots ?? [])];
}

function saveMaterialSlots(object, slots) {
  object.materialSlots = slots;
  object.mesh = { ...object.mesh, materialSlots: clone(slots) };
}

function faceMaterialIndex(mesh, face) {
  return mesh.materialIndices.get(face) ?? 0;
}

function setFaceMaterialIndex(mesh, face, index) {
  mesh.materialIndicesExplicit = true;
  mesh.materialIndices.set(face, index);
}

function editRun(fn) {
  return (engine, params, context = {}) => {
    if (engine.state.mode !== 'EDIT') throw new Error('Command requires EDIT mode');
    const object = activeObject(engine);
    const mesh = fromEdit(object.mesh);
    const result = fn(mesh, params, context, engine);
    if (result instanceof Mesh) object.mesh = toEdit(result);
    else if (result && result !== mesh && result.verts instanceof Map) object.mesh = toEdit(result);
    else if (result?.verts instanceof Set && result.edges instanceof Set && result.faces instanceof Set) {
      mesh.selection = result;
      mesh.activeElement = result.activeElement ?? null;
      object.mesh = toEdit(mesh);
    }
    return result instanceof Mesh ? undefined : result;
  };
}

function editMap(id, label, fn, defaults = {}, enums = {}) {
  register(id, label, 'EDIT', editRun(fn), defaults, enums);
}

function objectMap(id, label, fn, defaults = {}, enums = {}) {
  register(id, label, 'OBJECT', (engine, params, context) => fn(engine, params, context), defaults, enums);
}

const sceneOperator = (engine, id, params, context = {}) => {
  const fields = Object.fromEntries(Object.entries(params).map(([key, value]) => [`redo.${id}.${key}`, value]));
  engine.state = sceneOps.objectOperator(engine.state, id, fields, { cursor: engine.state.cursor, ...context });
};

// Object mode and document operations.
for (const [kind, label] of [['cube', 'Add Cube'], ['plane', 'Add Plane'], ['grid', 'Add Grid'],
  ['cylinder', 'Add Cylinder'], ['circle', 'Add Circle'], ['cone', 'Add Cone'], ['torus', 'Add Torus'],
  ['ico_sphere', 'Add Icosphere'], ['uv_sphere', 'Add UV Sphere']]) {
  const id = `mesh.primitive_${kind}_add`;
  objectMap(id, label, (engine, params) => {
    const location = vector(params, 'location', engine.state.cursor);
    // Blender's primitive-add operators take Euler radians; Forma stores object
    // rotations in degrees like the rest of its scene transform commands.
    const rotation = vector(params, 'rotation', [0, 0, 0]).map(value => value * 180 / Math.PI);
    const primitiveParams = { ...params, location, rotation };
    engine.state = sceneOps.addPrimitive(engine.state, kind, primitiveParams);
  }, { location: [0, 0, 0], rotation: [0, 0, 0], ...invokeDefaults(id) });
}
for (const [id, label, defaults] of [
  ['transform.translate', 'Translate Objects', { value: [0, 0, 0] }],
  ['transform.rotate', 'Rotate Objects', { value: 0, orient_axis: 'Z' }],
  ['transform.resize', 'Scale Objects', { value: [1, 1, 1] }],
  ['object.duplicate_move', 'Duplicate Objects', { value: [0, 0, 0] }],
  ['object.transform_apply', 'Apply Transform', { location: true, rotation: true, scale: true }],
  ['object.origin_set', 'Set Origin', { type: 'GEOMETRY_ORIGIN', center: 'MEDIAN' }],
  ['object.join', 'Join Objects', {}],
]) objectMap(id, label, (engine, params, context) => sceneOperator(engine, id, params, context), defaults,
  id === 'object.origin_set' ? { type: ['ORIGIN_GEOMETRY', 'GEOMETRY_ORIGIN', 'ORIGIN_CURSOR', 'ORIGIN_CENTER_OF_MASS', 'ORIGIN_CENTER_OF_VOLUME'],
    center: ['MEDIAN', 'BOUNDS'] } : {});

register('mesh.separate', 'Separate Mesh', 'EDIT', (engine, params) => {
  const object = activeObject(engine);
  const selectedFaces = params.selectedFaces ?? params.selected_faces ?? object.mesh.selection?.faces ?? [];
  engine.state = sceneOps.separate(engine.state, { ...params, selectedFaces });
}, { type: 'SELECTED' }, { type: ['SELECTED', 'LOOSE'] });

register('object.mode_set', 'Set Object Mode', 'ANY', (engine, params) => {
  const mode = params.mode ?? 'OBJECT';
  if (!['OBJECT', 'EDIT'].includes(mode)) throw new RangeError('Forma supports OBJECT and EDIT modes');
  if (mode === 'EDIT') {
    const object = activeObject(engine), mesh = fromEdit(object.mesh);
    if (!mesh.selection.verts.size && !mesh.selection.edges.size && !mesh.selection.faces.size) {
      mesh.selection = { verts: new Set(mesh.verts.keys()), edges: new Set(mesh.edges.keys()),
        faces: new Set(mesh.faces.keys()) };
      object.mesh = toEdit(mesh);
    }
  }
  engine.state.mode = mode;
}, { mode: 'OBJECT' }, { mode: ['OBJECT', 'EDIT'] });

register('mesh.select_mode', 'Set Mesh Selection Mode', 'EDIT', (engine, params) => {
  const value = params.type ?? params.mode ?? 'VERT';
  engine.state.selectMode = Array.isArray(value) ? value[0] : value;
  if (!['VERT', 'EDGE', 'FACE'].includes(engine.state.selectMode)) throw new RangeError('Unknown mesh selection mode');
}, { type: 'VERT', use_extend: false }, { type: ['VERT', 'EDGE', 'FACE'] });

objectMap('object.select_all', 'Select or Deselect Objects', (engine, params) => {
  const action = params.action ?? 'SELECT';
  if (action === 'SELECT') engine.state = sceneOps.selectAll(engine.state);
  else if (action === 'DESELECT') engine.state = sceneOps.deselect(engine.state);
  else if (action === 'INVERT' || action === 'TOGGLE') {
    const visible = engine.state.objects.filter(object => !object.hidden).map(object => object.name);
    const old = new Set(engine.state.selected);
    engine.state.selected = visible.filter(name => !old.has(name));
    engine.state.active = engine.state.selected.at(-1) ?? null;
  } else throw new RangeError('Unknown object selection action');
}, { action: 'SELECT' }, { action: ['SELECT', 'DESELECT', 'INVERT', 'TOGGLE'] });

register('object.select_set', 'Select Object', 'OBJECT', (engine, params) => {
  engine.state = params.name == null ? sceneOps.deselect(engine.state) :
    sceneOps.select(engine.state, params.name, Boolean(params.toggle));
}, { name: '', toggle: false });
objectMap('object.rename', 'Rename Object', (engine, params) => {
  engine.state = sceneOps.rename(engine.state, engine.state.active, params.name ?? 'Object');
}, { name: 'Object' });
objectMap('object.hide_view_set', 'Hide Objects', (engine, params) => {
  engine.state.objects = engine.state.objects.map(object => (engine.state.selected.includes(object.name) !== Boolean(params.unselected))
    ? { ...object, hidden: true } : object);
}, { unselected: false });
objectMap('object.hide_view_clear', 'Show Hidden Objects', engine => {
  engine.state.objects = engine.state.objects.map(object => ({ ...object, hidden: false }));
});
objectMap('object.hide_collection', 'Hide or Show Collection', (engine, params) => {
  const collection = engine.state.collections[params.collection_index ?? 0];
  if (!collection) throw new RangeError('Unknown collection index');
  engine.state = sceneOps.toggleCollection(engine.state, collection.name, params.toggle ? undefined : true);
}, { collection_index: 0, toggle: false });

objectMap('collection.create', 'Create Collection', (engine, params) => {
  engine.state = sceneOps.createCollection(engine.state, { name: params.name ?? 'Collection',
    parent: params.parent ?? null });
  const created = engine.state.collections.at(-1);
  engine.state = sceneOps.linkObjectsToCollection(engine.state, selectedObjectNames(engine), created.name);
}, { name: 'Collection', parent: null });

objectMap('object.move_to_collection', 'Move to Collection', (engine, params) => {
  const names = selectedObjectNames(engine);
  if (params.is_new) {
    const parent = collectionName(engine, { collection: params.parent, collection_uid: params.collection_uid });
    engine.state = sceneOps.createCollection(engine.state, { name: params.new_collection_name ?? 'Collection', parent });
    engine.state = sceneOps.moveObjectsToCollection(engine.state, names, engine.state.collections.at(-1).name);
    return;
  }
  const target = collectionName(engine, params);
  if (!target) throw new RangeError('A target collection is required');
  engine.state = sceneOps.moveObjectsToCollection(engine.state, names, target);
}, { collection_index: 0, is_new: false, new_collection_name: 'Collection', parent: null });

objectMap('object.link_to_collection', 'Link to Collection', (engine, params) => {
  const names = selectedObjectNames(engine);
  if (params.is_new) {
    const parent = collectionName(engine, { collection: params.parent, collection_uid: params.collection_uid });
    engine.state = sceneOps.createCollection(engine.state, { name: params.new_collection_name ?? 'Collection', parent });
    engine.state = sceneOps.linkObjectsToCollection(engine.state, names, engine.state.collections.at(-1).name);
    return;
  }
  const target = collectionName(engine, params);
  if (!target) throw new RangeError('A target collection is required');
  engine.state = sceneOps.linkObjectsToCollection(engine.state, names, target);
}, { collection_index: 0, is_new: false, new_collection_name: 'Collection', parent: null });

objectMap('object.collection_add', 'Add to New Collection', (engine, params) => {
  const object = activeObject(engine);
  engine.state = sceneOps.createCollection(engine.state, { name: params.name ?? 'Collection',
    parent: params.parent ?? null });
  engine.state = sceneOps.linkObjectsToCollection(engine.state, [object.name], engine.state.collections.at(-1).name);
}, { name: 'Collection', parent: null });

objectMap('object.collection_link', 'Link to Collection', (engine, params) => {
  const target = collectionName(engine, params);
  if (!target) throw new RangeError('A target collection is required');
  engine.state = sceneOps.linkObjectsToCollection(engine.state, [activeObject(engine).name], target);
}, { collection_index: 0 });

objectMap('object.collection_remove', 'Remove from Collection', (engine, params) => {
  const object = activeObject(engine);
  const target = collectionName(engine, params) ??
    (object.collections ?? []).find(name => name !== null) ?? null;
  if (target == null) return false;
  engine.state = sceneOps.unlinkObjectsFromCollection(engine.state, [object.name], target);
  return true;
}, { collection_index: 0 });

objectMap('object.collection_unlink', 'Unlink Collection from Objects', (engine, params) => {
  const target = collectionName(engine, params) ??
    (engine.state.objects.find(object => object.name === engine.state.active)?.collections ?? [])
      .find(name => name !== null) ?? null;
  if (target == null) return false;
  engine.state = sceneOps.unlinkCollection(engine.state, target);
  return true;
}, { collection_index: 0 });

objectMap('collection.objects_remove', 'Remove Selected Objects from Collection', (engine, params) => {
  const target = collectionName(engine, params);
  if (!target) throw new RangeError('A target collection is required');
  engine.state = sceneOps.unlinkObjectsFromCollection(engine.state, selectedObjectNames(engine), target);
}, { collection_index: 0 });

objectMap('collection.objects_remove_active', 'Remove Active Object from Collection', (engine, params) => {
  const target = collectionName(engine, params);
  if (!target) throw new RangeError('A target collection is required');
  engine.state = sceneOps.unlinkObjectsFromCollection(engine.state, [activeObject(engine).name], target);
}, { collection_index: 0 });

objectMap('collection.objects_remove_all', 'Remove Selected Objects from All Collections', engine => {
  engine.state = { ...engine.state, objects: engine.state.objects.map(object =>
    engine.state.selected.includes(object.name) ? { ...object, collections: [], collection: null } : object) };
});

objectMap('outliner.collection_hierarchy_delete', 'Delete Collection Hierarchy', (engine, params) => {
  const target = collectionName(engine, params);
  if (!target) throw new RangeError('A collection is required');
  engine.state = sceneOps.deleteCollectionHierarchy(engine.state, target);
}, { collection_index: 0 });

objectMap('outliner.collection_hide', 'Hide Collection', (engine, params) => {
  const name = collectionName(engine, params);
  if (!name) throw new RangeError('A collection is required');
  const collection = engine.state.collections.find(item => item.name === name);
  engine.state.collections = engine.state.collections.map(item => item.name === name
    ? { ...item, hidden: params.hide ?? !item.hidden } : item);
  return !collection.hidden;
}, { collection_index: 0 });

objectMap('outliner.collection_exclude_set', 'Exclude Collection', (engine, params) => {
  const name = collectionName(engine, params);
  if (!name) throw new RangeError('A collection is required');
  engine.state.collections = engine.state.collections.map(item => item.name === name ? { ...item, excluded: true } : item);
}, { collection_index: 0 });

objectMap('outliner.collection_exclude_clear', 'Include Collection', (engine, params) => {
  const name = collectionName(engine, params);
  if (!name) throw new RangeError('A collection is required');
  engine.state.collections = engine.state.collections.map(item => item.name === name ? { ...item, excluded: false } : item);
}, { collection_index: 0 });

for (const [id, label] of [
  ['object.material_slot_add', 'Add Material Slot'],
  ['object.material_slot_remove', 'Remove Material Slot'],
]) objectMap(id, label, (engine) => {
  const object = activeObject(engine), slots = materialSlotsFor(object);
  if (id === 'object.material_slot_add') {
    slots.push(null);
    object.activeMaterialIndex = slots.length - 1;
  } else {
    if (!slots.length) throw new RangeError('The active object has no material slots');
    const index = object.activeMaterialIndex;
    if (index < 0 || index >= slots.length) throw new RangeError('Unknown active material slot');
    slots.splice(index, 1);
    const mesh = fromEdit(object.mesh);
    for (const face of mesh.faces.keys()) {
      const old = faceMaterialIndex(mesh, face);
      setFaceMaterialIndex(mesh, face, old === index ? 0 : old > index ? old - 1 : old);
    }
    object.mesh = toEdit(mesh);
    object.activeMaterialIndex = slots.length ? Math.min(index, slots.length - 1) : 0;
  }
  saveMaterialSlots(object, slots);
});

objectMap('object.material_slot_move', 'Move Material Slot', (engine, params) => {
  const object = activeObject(engine), slots = materialSlotsFor(object);
  const from = object.activeMaterialIndex;
  if (from < 0 || from >= slots.length) throw new RangeError('Unknown active material slot');
  const to = from + (params.direction === 'DOWN' ? 1 : -1);
  if (to < 0 || to >= slots.length) return false;
  [slots[from], slots[to]] = [slots[to], slots[from]];
  const mesh = fromEdit(object.mesh);
  for (const face of mesh.faces.keys()) {
    const old = faceMaterialIndex(mesh, face);
    const next = old === from ? to : from < to && old > from && old <= to ? old - 1
      : to < from && old >= to && old < from ? old + 1 : old;
    setFaceMaterialIndex(mesh, face, next);
  }
  object.mesh = toEdit(mesh);
  object.activeMaterialIndex = to;
  saveMaterialSlots(object, slots);
  return true;
}, { direction: 'UP' }, { direction: ['UP', 'DOWN'] });

for (const [id, label] of [
  ['object.material_slot_assign', 'Assign Material to Selected Faces'],
  ['object.material_slot_select', 'Select Faces by Material'],
  ['object.material_slot_deselect', 'Deselect Faces by Material'],
]) register(id, label, 'EDIT', (engine) => {
  const object = activeObject(engine), slots = materialSlotsFor(object), index = object.activeMaterialIndex;
  if (index < 0 || index >= slots.length) throw new RangeError('Unknown active material slot');
  const mesh = fromEdit(object.mesh);
  const faces = [...mesh.faces.keys()];
  if (id === 'object.material_slot_assign') {
    for (const face of mesh.selection.faces) setFaceMaterialIndex(mesh, face, index);
  } else if (id === 'object.material_slot_select') {
    for (const face of faces) if (faceMaterialIndex(mesh, face) === index) mesh.selection.faces.add(face);
  } else {
    for (const face of faces) if (faceMaterialIndex(mesh, face) === index) mesh.selection.faces.delete(face);
  }
  object.mesh = toEdit(mesh);
}, {});

objectMap('material.new', 'Create Material', (engine, params) => {
  const object = activeObject(engine);
  const materials = engine.state.materials ?? [];
  const material = createMaterial({ ...params, name: uniqueMaterialName(materials, params.name ?? 'Material') });
  engine.state.materials = [...materials, material];
  const slots = materialSlotsFor(object);
  let index = object.activeMaterialIndex;
  if (index < 0 || index >= slots.length || slots[index] != null) {
    slots.push(null);
    index = slots.length - 1;
  }
  slots[index] = material;
  object.activeMaterialIndex = index;
  saveMaterialSlots(object, slots);
  return material.name;
}, { name: 'Material' });

// Editing mode mesh operations. Parameter keys follow Blender RNA operator names.
const V = (p, name = 'value', fallback = [0, 0, 0]) => vector(p, name, fallback);
const P = (p, ...names) => valueOf(p, names);
editMap('transform.translate', 'Translate Mesh Elements', (m, p) => transform.translate(m,
  { value: V(p), constraintAxis: P(p, 'constraint_axis') }));
editMap('transform.rotate', 'Rotate Mesh Elements', (m, p) => transform.rotate(m,
  { value: P(p, 'value', 0), axis: P(p, 'orient_axis', 'axis') ?? 'Z', constraintAxis: P(p, 'constraint_axis') }));
editMap('transform.resize', 'Scale Mesh Elements', (m, p) => transform.resize(m,
  { value: V(p, 'value', [1, 1, 1]), constraintAxis: P(p, 'constraint_axis') }));
editMap('transform.shrink_fatten', 'Shrink or Fatten', (m, p) => transform.shrinkFatten(m,
  { value: P(p, 'value', 'TRANSFORM_OT_shrink_fatten.value') ?? 0,
    useEvenOffset: P(p, 'use_even_offset', 'TRANSFORM_OT_shrink_fatten.use_even_offset') ?? false }));
editMap('transform.tosphere', 'To Sphere', (m, p) => transform.toSphere(m, { value: P(p, 'value', 0) }));
editMap('transform.edge_slide', 'Slide Edges', (m, p) => slide.edgeSlide(m,
  { factor: P(p, 'value', 'TRANSFORM_OT_edge_slide.value') ?? 0, even: p.use_even ?? false,
    flipped: p.flipped ?? false }), { value: 0, use_even: false, flipped: false });
editMap('transform.vertex_random', 'Randomize Vertices', (m, p) => transform.vertexRandom(m, p),
  { offset: 0, uniform: 0, normal: 0, seed: 0, wait_for_input: true });
editMap('transform.vert_slide', 'Slide Vertices', (m, p) => slide.vertSlide(m, { factor: p.value ?? 0 }), { value: 0 });

// Blender uses the same transform operator IDs in object and edit mode.
for (const [id, label, editFn, defaults] of [
  ['transform.translate', 'Translate', (m, p, context, engine) => context.editor === 'UV' || context.domain === 'UV'
    ? runUVOperator(m, 'transform.translate', p, { cursor: engine.state.cursor.slice(0, 2) })
    : p.use_proportional_edit && simpleProportionalSpace(engine, p)
    ? proportional.proportionalTranslate(m, { value: V(p), radius: p.proportional_size ?? 1,
      falloff: p.proportional_edit_falloff ?? 'SMOOTH', connected: p.use_proportional_connected ?? false,
      constraintAxis: p.constraint_axis,
      projected: p.use_proportional_projected ?? false })
    : simpleMeshTransformSpace(engine, p) ? transform.translate(m, { value: V(p), constraintAxis: p.constraint_axis })
    : applyEditTransform(m, engine.state.objects.find(object => object.name === engine.state.active),
      { kind: 'G', value: V(p), constraint_axis: p.constraint_axis, orient_type: p.orient_type ?? 'GLOBAL',
        pivot_point: p.pivot_point ?? 'MEDIAN', cursor: engine.state.cursor,
        select_mode: engine.state.selectMode, active_element: m.activeElement,
        pivot: p.pivot,
        use_proportional_edit: p.use_proportional_edit, proportional_size: p.proportional_size,
        proportional_edit_falloff: p.proportional_edit_falloff, use_proportional_connected: p.use_proportional_connected }),
    { value: [0, 0, 0], pivot_point: 'MEDIAN' }],
  ['transform.rotate', 'Rotate', (m, p, context, engine) => context.editor === 'UV' || context.domain === 'UV'
    ? runUVOperator(m, 'transform.rotate', p, { cursor: engine.state.cursor.slice(0, 2) })
    : simpleMeshTransformSpace(engine, p) ? transform.rotate(m, { value: p.value ?? 0,
      axis: p.orient_axis ?? p.axis ?? 'Z', constraintAxis: p.constraint_axis })
    : applyEditTransform(m, engine.state.objects.find(object => object.name === engine.state.active),
      { kind: 'R', value: p.value ?? 0, axis: p.orient_axis ?? p.axis ?? 'Z', constraint_axis: p.constraint_axis,
        orient_type: p.orient_type ?? 'GLOBAL', pivot_point: p.pivot_point ?? 'MEDIAN', cursor: engine.state.cursor,
        select_mode: engine.state.selectMode, active_element: m.activeElement, pivot: p.pivot }),
    { value: 0, orient_axis: 'Z', pivot_point: 'MEDIAN' }],
  ['transform.resize', 'Scale', (m, p, context, engine) => context.editor === 'UV' || context.domain === 'UV'
    ? runUVOperator(m, 'transform.resize', p, { cursor: engine.state.cursor.slice(0, 2) })
    : simpleMeshTransformSpace(engine, p) ? transform.resize(m, { value: V(p, 'value', [1, 1, 1]),
      constraintAxis: p.constraint_axis })
    : applyEditTransform(m, engine.state.objects.find(object => object.name === engine.state.active),
      { kind: 'S', value: V(p, 'value', [1, 1, 1]), constraint_axis: p.constraint_axis,
        orient_type: p.orient_type ?? 'GLOBAL', pivot_point: p.pivot_point ?? 'MEDIAN', cursor: engine.state.cursor,
        select_mode: engine.state.selectMode, active_element: m.activeElement, pivot: p.pivot }),
    { value: [1, 1, 1], pivot_point: 'MEDIAN' }],
]) register(id, label, ['OBJECT', 'EDIT'], (engine, params, context) => {
  if (engine.state.mode === 'OBJECT') return sceneOperator(engine, id, params, context);
  const object = activeObject(engine);
  const kind = id === 'transform.translate' ? 'G' : id === 'transform.rotate' ? 'R' : 'S';
  const value = kind === 'G' ? V(params) : kind === 'R' ? params.value ?? 0 : V(params, 'value', [1, 1, 1]);
  const positionOnly = context.editor !== 'UV' && context.domain !== 'UV'
    ? transformEditPositions(object.mesh, object, { kind, value,
      axis: params.orient_axis ?? params.axis ?? 'Z', constraint_axis: params.constraint_axis,
      orient_type: params.orient_type ?? 'GLOBAL', pivot_point: params.pivot_point ?? 'MEDIAN',
      use_proportional_edit: params.use_proportional_edit }) : null;
  if (positionOnly) { object.mesh = positionOnly; return; }
  const mesh = fromEdit(object.mesh);
  const result = editFn(mesh, params, context, engine);
  object.mesh = toEdit(result);
}, defaults);

register('forma.modal_transform', 'Modal Transform', 'ANY', (engine, params) =>
  applyModalTransform(engine.state, params), {
    kind: 'G', value: [0, 0, 0], orient_type: 'GLOBAL', pivot_point: 'MEDIAN', cursor: [0, 0, 0],
    axis: 'Z', constraint_axis: null, use_proportional_edit: false, proportional_size: 1,
    proportional_edit_falloff: 'SMOOTH', use_proportional_connected: false, view_quaternion: null,
    active_element: null, snap_offset: null,
  }, { kind: ['G', 'R', 'S'], orient_type: ['GLOBAL', 'LOCAL', 'NORMAL', 'VIEW'],
    pivot_point: ['MEDIAN', 'BOUNDING_BOX_CENTER', 'CURSOR', 'INDIVIDUAL_ORIGINS', 'ACTIVE_ELEMENT'],
    axis: ['X', 'Y', 'Z'] });

editMap('mesh.extrude_region_move', 'Extrude Region', (m, p) => extrude.extrudeRegion(m,
  { offset: V(p, 'TRANSFORM_OT_translate.value', [0, 0, 0]) }));
editMap('mesh.extrude_region_shrink_fatten', 'Extrude Region Along Normals', (m, p) =>
  extrude.extrudeRegionShrinkFatten(m, { value: p['TRANSFORM_OT_shrink_fatten.value'] ?? p.value ?? 0,
    use_even_offset: p['TRANSFORM_OT_shrink_fatten.use_even_offset'] ?? p.use_even_offset ?? false }));
editMap('mesh.extrude_edges_move', 'Extrude Edges', (m, p) => extrude.extrudeEdges(m,
  { offset: V(p, 'TRANSFORM_OT_translate.value') }));
editMap('mesh.extrude_vertices_move', 'Extrude Vertices', (m, p) => extrude.extrudeVertices(m,
  { offset: V(p, 'TRANSFORM_OT_translate.value') }));
editMap('mesh.extrude_faces_move', 'Extrude Faces', (m, p) => extrude.extrudeFaces(m,
  { value: p['TRANSFORM_OT_shrink_fatten.value'] ?? p.value ?? 0 }));
editMap('mesh.inset', 'Inset Faces', (m, p) => inset.insetRegion(m, {
  thickness: p.thickness ?? 0, depth: p.depth ?? 0,
  useIndividual: p.use_individual ?? false }));
editMap('mesh.bevel', 'Bevel Edges', (m, p) => bevel.bevelEdges(m, {
  offset: p.offset ?? 0, segments: p.segments ?? 1, profile: p.profile ?? 0.5,
  affect: p.affect ?? 'EDGES', offset_type: p.offset_type ?? 'OFFSET',
  clamp_overlap: p.clamp_overlap ?? false, loop_slide: p.loop_slide ?? true }));
editMap('mesh.subdivide', 'Subdivide', (m, p) => subdivide.subdivide(m, p));
editMap('mesh.bridge_edge_loops', 'Bridge Edge Loops', (m, p) => bridge.bridgeEdgeLoops(m, {
  ...p, selection: m.selection, numberCuts: p.number_cuts ?? 0 }),
  { number_cuts: 0, type: 'SINGLE' }, { type: ['SINGLE'] });
editMap('mesh.poke', 'Poke Faces', (m, p) => poke.poke(m, p), {},
  { center_mode: ['MEDIAN_WEIGHTED', 'BOUNDS'] });
editMap('mesh.vert_connect', 'Connect Vertices', m => connect.vertConnect(m));
editMap('mesh.vert_connect_path', 'Connect Vertex Path', m => connect.vertConnectPath(m));
editMap('mesh.edge_collapse', 'Collapse Edges', m => connect.edgeCollapse(m));
editMap('mesh.dissolve_degenerate', 'Dissolve Degenerate Geometry', (m, p) => connect.dissolveDegenerate(m, p));
editMap('mesh.face_make_planar', 'Make Faces Planar', (m, p) => connect.faceMakePlanar(m, p));
editMap('mesh.split', 'Split Selection', m => cut.split(m));
editMap('mesh.duplicate', 'Duplicate Mesh Elements', m => cut.duplicate(m));
editMap('mesh.edge_split', 'Split Edges', (m, p) => cut.edgeSplit(m, p),
  { type: 'EDGE' }, { type: ['EDGE', 'VERT'] });
editMap('mesh.bisect', 'Bisect Mesh', (m, p) => cut.bisect(m, p));
editMap('mesh.rip', 'Rip Vertices', (m, p) => cut.rip(m, { ...p, side: V(p, 'side', [1, 0, 0]) }));
editMap('mesh.delete', 'Delete Mesh Elements', (m, p) => deleteOps.deleteGeometry(m,
  { type: p.type ?? 'VERT' }), { type: 'VERT' }, { type: ['VERT', 'EDGE', 'FACE', 'ONLY_FACE', 'EDGE_FACE'] });
editMap('mesh.dissolve_faces', 'Dissolve Faces', m => dissolve.dissolveFaces(m));
editMap('mesh.dissolve_edges', 'Dissolve Edges', m => dissolve.dissolveEdges(m));
editMap('mesh.dissolve_verts', 'Dissolve Vertices', m => dissolve.dissolveVerts(m));
editMap('mesh.merge', 'Merge Vertices', (m, p, _c, engine) => merge.merge(m, {
  ...p, cursor: p.type === 'CURSOR' ? sceneOps.inverseTransformPoint(p.cursor ?? engine.state.cursor, activeObject(engine)).toArray()
    : undefined, selectMode: engine.state.selectMode }),
  { type: 'CENTER', uvs: false }, { type: ['CENTER', 'CURSOR', 'COLLAPSE', 'FIRST', 'LAST'] });
editMap('mesh.edge_face_add', 'Make Edge or Face', m => merge.edgeFaceAdd(m));
editMap('mesh.fill', 'Fill Boundary', (m, p) => fill.fill(m, { beauty: p.use_beauty ?? p.beauty ?? true }),
  { use_beauty: true });
editMap('mesh.fill_holes', 'Fill Holes', (m, p) => fill.fillHoles(m, p));
editMap('mesh.beautify_fill', 'Beautify Fill', (m, p) => fill.beautifyFill(m, p));
editMap('mesh.fill_grid', 'Grid Fill', (m, p) => fill.gridFill(m, p));
// Loop cut, bevel-adjacent tools, selection and cleanup are implemented in their own modules.
editMap('mesh.loopcut_slide', 'Loop Cut and Slide', (m, p) => {
  const edge = p.edge ?? [...m.selection.edges][0] ?? [...m.edges.keys()][0];
  return loopCut(m, { edge,
    numberCuts: p['MESH_OT_loopcut.number_cuts'] ?? p.number_cuts ?? 1,
    smoothness: p['MESH_OT_loopcut.smoothness'] ?? p.smoothness ?? 0,
    falloff: p['MESH_OT_loopcut.falloff'] ?? p.falloff ?? 'INVERSE_SQUARE',
    edgeSlide: p['TRANSFORM_OT_edge_slide.value'] ?? 0 });
}, { edge: 0, 'MESH_OT_loopcut.number_cuts': 1, 'MESH_OT_loopcut.smoothness': 0,
  'MESH_OT_loopcut.falloff': 'INVERSE_SQUARE', 'TRANSFORM_OT_edge_slide.value': 0 });
editMap('mesh.knife_tool', 'Knife Cut', (m, p) => knife.knifeCut(m, {
  points: p.points ?? [], view: p.view, confirmed: p.confirmed ?? true }),
  { points: [], view: null, confirmed: true });
editMap('mesh.offset_edge_loops_slide', 'Offset Edge Loops', (m, p) => slide.offsetEdgeLoopsSlide(m,
  { use_cap_endpoint: p['MESH_OT_offset_edge_loops.use_cap_endpoint'] ?? false,
    factor: p['TRANSFORM_OT_edge_slide.value'] ?? 0 }));
editMap('mesh.symmetrize', 'Symmetrize Mesh', (m, p) => symmetrize.symmetrize(m, p));
editMap('mesh.vertices_smooth', 'Smooth Vertices', (m, p) => smooth.verticesSmooth(m, p));
editMap('mesh.vertices_smooth_laplacian', 'Laplacian Smooth', (m, p) => meshOperators.smoothLaplacian(m, p));
editMap('mesh.spin', 'Spin Mesh', (m, p) => spin.spin(m, { ...p, angle: p.angle ?? 0,
  steps: p.steps ?? 9, autoMerge: p.use_auto_merge ?? p.autoMerge ?? false }),
  { steps: 9, angle: 0, center: [0, 0, 0], axis: [0, 0, 1], dupli: false, use_auto_merge: false });
for (const [id, label, defaults] of [
  ['object.vertex_group_add', 'Add Vertex Group', { name: 'Group' }],
  ['object.vertex_group_remove', 'Remove Vertex Group', { all: false, all_unlocked: false }],
  ['object.vertex_group_assign', 'Assign Vertex Weights', { weight: 1 }],
  ['object.vertex_group_remove_from', 'Remove Vertex Weights', { use_all_groups: false, use_all_verts: false }],
  ['object.vertex_group_select', 'Select Vertex Group', {}],
  ['object.vertex_group_deselect', 'Deselect Vertex Group', {}],
  ['object.vertex_group_normalize', 'Normalize Vertex Weights', {}],
  ['object.vertex_group_clean', 'Clean Vertex Weights', { group_select_mode: 'ACTIVE', limit: .01, keep_single: false }],
  ['object.vertex_group_invert', 'Invert Vertex Weights', { group_select_mode: 'ACTIVE', auto_assign: true, auto_remove: true }],
]) register(id, label, ['OBJECT', 'EDIT'], (engine, params) => {
  engine.state = sceneVertexGroupOperator(engine.state, id, params);
}, defaults);

editMap('mesh.select_all', 'Select Mesh Elements', (m, p) => merge.selectAll(m, p), { action: 'SELECT' },
  { action: ['SELECT', 'DESELECT', 'INVERT', 'TOGGLE'] });
register('forma.select', 'Select Forma Elements', 'ANY', (engine, params) => {
  const operation = String(params.operation ?? 'SET').toUpperCase();
  if (!['SET', 'EXTEND', 'SUBTRACT', 'TOGGLE'].includes(operation)) throw new RangeError('Unknown selection operation');
  if (engine.state.mode === 'OBJECT') {
    const available = engine.state.objects.filter(object => !object.hidden).map(object => object.name);
    const old = new Set(engine.state.selected);
    const ids = (params.ids ?? []).filter(name => available.includes(name));
    if (operation === 'SET') engine.state.selected = [...new Set(ids)];
    else {
      const selected = new Set(old);
      for (const name of ids) {
        if (operation === 'SUBTRACT' || operation === 'TOGGLE' && selected.has(name)) selected.delete(name);
        else selected.add(name);
      }
      engine.state.selected = available.filter(name => selected.has(name));
    }
    const active = params.active && engine.state.selected.includes(params.active) ? params.active : null;
    engine.state.active = active ?? engine.state.selected.at(-1) ?? null;
    return [...engine.state.selected];
  }
  const object = activeObject(engine), mesh = fromEdit(object.mesh);
  const mode = params.domain ?? engine.state.selectMode;
  const domain = { VERT: 'verts', EDGE: 'edges', FACE: 'faces' }[mode];
  if (!domain) throw new RangeError('Unknown mesh selection domain');
  const selected = { verts: new Set(mesh.selection.verts), edges: new Set(mesh.selection.edges), faces: new Set(mesh.selection.faces) };
  if (operation === 'SET') for (const key of Object.keys(selected)) selected[key].clear();
  const ids = (params.ids ?? []).map(index => mesh.indexMap[domain][index]).filter(id => id !== undefined);
  for (const id of ids) {
    if (operation === 'SUBTRACT' || operation === 'TOGGLE' && selected[domain].has(id)) selected[domain].delete(id);
    else selected[domain].add(id);
  }
  mesh.selection = flushSelection(mesh, selected, mode);
  if (ids.length && operation !== 'SUBTRACT') {
    const id = mesh.indexMap[domain][params.active] ?? ids[0];
    if (selected[domain].has(id)) mesh.activeElement = { domain, id };
  } else if (mesh.activeElement && !mesh.selection[mesh.activeElement.domain]?.has(mesh.activeElement.id)) {
    mesh.activeElement = null;
  }
  object.mesh = toEdit(mesh);
  return { verts: [...mesh.selection.verts], edges: [...mesh.selection.edges], faces: [...mesh.selection.faces] };
}, { domain: 'OBJECT', ids: [], operation: 'SET', active: null },
{ domain: ['OBJECT', 'VERT', 'EDGE', 'FACE'], operation: ['SET', 'EXTEND', 'SUBTRACT', 'TOGGLE'] });
editMap('mesh.select_random', 'Select Random', (m, p, _c, engine) => select.selectRandom(m, engine.state.selectMode, p),
  { ratio: 0.5, seed: 0, action: 'SELECT' }, { action: ['SELECT', 'DESELECT'] });
editMap('mesh.select_edge_loop_multi', 'Select Edge Loops', (m, p, _c, engine) => select.selectEdgeLoopMulti(m, engine.state.selectMode));
editMap('mesh.select_edge_ring_multi', 'Select Edge Rings', (m, p, _c, engine) => select.selectEdgeRingMulti(m, engine.state.selectMode));
editMap('mesh.select_more', 'Select More', (m, p, _c, engine) => select.selectMore(m, engine.state.selectMode, p),
  { use_face_step: true });
editMap('mesh.select_less', 'Select Less', (m, p, _c, engine) => select.selectLess(m, engine.state.selectMode, p),
  { use_face_step: true });
editMap('mesh.select_linked', 'Select Linked', (m, p, _c, engine) => select.selectLinked(m, engine.state.selectMode));
editMap('mesh.region_to_loop', 'Region to Loop', (m, p, _c, engine) => select.regionToLoop(m, engine.state.selectMode));
editMap('mesh.loop_to_region', 'Loop to Region', (m, p, _c, engine) => select.loopToRegion(m, engine.state.selectMode, p),
  { select_bigger: false });
editMap('mesh.select_interior_faces', 'Select Interior Faces', m => select.selectInteriorFaces(m));
editMap('mesh.select_nth', 'Select Every Nth Element', (m, p, _c, engine) => select.selectNth(m, engine.state.selectMode, p));
editMap('mesh.select_similar', 'Select Similar', (m, p, _c, engine) => select.selectSimilar(m, engine.state.selectMode, p),
  { type: 'FACE_AREA', compare: 'EQUAL', threshold: .01 },
  { type: ['FACE_AREA', 'FACE_SIDES', 'FACE_NORMAL', 'FACE_COPLANAR', 'EDGE_LENGTH', 'EDGE_DIR', 'EDGE_FACE_ANGLE'],
    compare: ['EQUAL', 'GREATER', 'LESS'] });
editMap('mesh.select_face_by_sides', 'Select Faces by Sides', (m, p) => select.selectFaceBySides(m, 'FACE', p),
  { number: 4, type: 'EQUAL', extend: true }, { type: ['EQUAL', 'GREATER', 'LESS'] });
editMap('mesh.select_non_manifold', 'Select Non-Manifold', (m, p) => select.selectNonManifold(m, 'EDGE', p));
editMap('mesh.select_loose', 'Select Loose Geometry', (m, p) => select.selectLoose(m, 'VERT', p));
editMap('mesh.shortest_path_select', 'Select Shortest Path', (m, p, _c, engine) => select.shortestPathSelect(m, engine.state.selectMode, p));
editMap('mesh.shortest_path_pick', 'Pick Shortest Path', (m, p, _c, engine) => select.shortestPathPick(m, engine.state.selectMode, p));
editMap('mesh.mark_seam', 'Mark or Clear Seams', (m, p) => select.markSeam(m, p));
editMap('mesh.mark_sharp', 'Mark or Clear Sharp Edges', (m, p) => select.markSharp(m, p));
editMap('mesh.tris_convert_to_quads', 'Tris to Quads', (m, p) => cleanup.trisConvertToQuads(m, p));
editMap('mesh.quads_convert_to_tris', 'Quads to Tris', (m, p) => cleanup.quadsConvertToTris(m, p));
editMap('mesh.dissolve_limited', 'Limited Dissolve', (m, p) => cleanup.dissolveLimited(m, p));
editMap('mesh.unsubdivide', 'Unsubdivide', (m, p) => cleanup.unsubdivide(m, p));
editMap('mesh.edge_rotate', 'Rotate Edge', (m, p) => cleanup.edgeRotate(m, p));
editMap('mesh.delete_loose', 'Delete Loose Geometry', (m, p) => cleanup.deleteLoose(m, p));
editMap('mesh.normals_make_consistent', 'Recalculate Normals', (m, p) => normals.recalcNormals(m, p));
editMap('mesh.flip_normals', 'Flip Normals', (m, p) => normals.flipNormals(m, p));
editMap('mesh.remove_doubles', 'Merge by Distance', (m, p) => meshOperators.removeDoubles(m, p));
editMap('mesh.sort_elements', 'Sort Elements', (m, p, _c, engine) => meshOperators.sortElements(m,
  { ...p, cursor: engine.state.cursor }), { type: 'VIEW_ZAXIS', elements: 'VERT', reverse: false, seed: 0 },
  { type: ['CURSOR_DISTANCE', 'MATERIAL', 'SELECTED', 'RANDOMIZE', 'RANDOM', 'REVERSE', 'VIEW_ZAXIS', 'VIEW_XAXIS'],
    elements: ['VERT', 'EDGE', 'FACE'] });
editMap('mesh.convex_hull', 'Convex Hull', (m, p) => meshOperators.meshOperator(m, 'mesh.convex_hull', p));
editMap('mesh.blend_from_shape', 'Blend from Shape', (m, p) => shapeKeys.blendFromShape(m, p),
  { shape: '', blend: 1, add: true });
editMap('mesh.shape_propagate_to_all', 'Propagate Shape to All', m => shapeKeys.shapePropagateToAll(m));

for (const [id, label, defaults] of [
  ['object.shape_key_add', 'Add Shape Key', { name: '', from_mix: false }],
  ['object.shape_key_remove', 'Remove Shape Key', { all: false, apply_mix: false }],
  ['object.shape_key_move', 'Move Shape Key', { type: 'UP' }],
  ['object.shape_key_clear', 'Clear Shape Keys', {}],
  ['object.shape_key_retime', 'Retime Shape Keys', {}],
  ['object.shape_key_mirror', 'Mirror Shape Key', { use_topology: false }],
]) objectMap(id, label, (engine, params, context) => sceneOperator(engine, id, params, context), defaults,
  id === 'object.shape_key_move' ? { type: ['UP', 'DOWN', 'TOP', 'BOTTOM'] }
    : id === 'object.shape_key_mirror' ? { use_topology: [false] } : {});

for (const [id, label, settings] of [
  ['object.shade_smooth', 'Shade Smooth', {}], ['object.shade_flat', 'Shade Flat', {}],
  ['object.shade_smooth_by_angle', 'Shade Smooth by Angle', { angle: Math.PI / 6, keep_sharp_edges: true }],
]) objectMap(id, label, (engine, params) => {
  const object = activeObject(engine), mesh = fromEdit(object.mesh);
  const result = shading.shadingOperator(mesh, id, params);
  object.mesh = toEdit(result);
}, settings);
objectMap('object.shade_auto_smooth', 'Shade Auto Smooth', (engine, params) => {
  const object = activeObject(engine);
  const stack = new ModifierStack(fromEdit(object.mesh));
  const modifier = shading.objectShadeAutoSmooth(stack, params);
  object.modifiers = [...(object.modifiers ?? []), { ...modifier, name: 'Smooth by Angle' }];
}, { angle: Math.PI / 6, keep_sharp_edges: true });
for (const [id, label, fn, defaults] of [
  ['mesh.faces_shade_smooth', 'Shade Selected Faces Smooth', (m, p) => shading.shadeSelectedFaces(m, true), {}],
  ['mesh.faces_shade_flat', 'Shade Selected Faces Flat', (m, p) => shading.shadeSelectedFaces(m, false), {}],
  ['mesh.set_normals_from_faces', 'Set Normals from Faces', (m, p) => shading.setNormalsFromFaces(m), {}],
  ['mesh.average_normals', 'Average Normals', (m, p) => shading.averageNormals(m, p), { average_type: 'CUSTOM_NORMAL', weight: 50, threshold: .01 }],
  ['mesh.customdata_custom_splitnormals_clear', 'Clear Custom Split Normals', (m, p) => shading.clearCustomSplitNormals(m), {}],
]) editMap(id, label, fn, defaults);

// UV commands use the existing UV dispatch plus the standalone implemented operators.
for (const id of Object.keys(uvOperators).sort()) {
  if (['transform.translate', 'transform.rotate', 'transform.resize'].includes(id)) continue;
  const defaults = {
    'uv.align': { axis: 'ALIGN_AUTO' },
    'uv.remove_doubles': { threshold: 0.01, use_unselected: false },
    'uv.snap_selected': { target: 'CURSOR', cursor: [0, 0] },
    'uv.pin': { clear: false },
    'uv.stitch': { use_limit: false, limit: 0.01, mode: 'VERTEX', snap_islands: true,
      midpoint_snap: false, clear_seams: true },
    'uv.rip': { location: null },
    'uv.align_rotation': { method: 'AUTO', axis: 'X', correct_aspect: true, aspect_y: 1 },
    'uv.randomize_uv_transform': { loc: [0, 0], random_seed: 0, rot: 0, scale: [1, 1],
      scale_even: false, use_loc: true, use_rot: true, use_scale: true },
    'uv.project_from_view': { camera_bounds: false, clip_to_bounds: false, correct_aspect: true,
      orthographic: true, scale_to_bounds: false },
    'uv.mark_seam': { clear: false },
    'uv.select_linked': { delimit: [], sticky_select_mode: 'DISABLED' },
    'uv.select_loop': { extend: false, sticky_select_mode: 'DISABLED', uv_select_mode: 'EDGE', location: null },
    'uv.select_edge_ring': { extend: false, sticky_select_mode: 'DISABLED', uv_select_mode: 'EDGE', location: null },
    'uv.select_more': { sticky_select_mode: 'DISABLED' },
    'uv.select_less': { sticky_select_mode: 'DISABLED' },
    'uv.select_overlap': { extend: false },
    'uv.select_similar': { type: 'AREA', compare: 'EQUAL', threshold: 0.01 },
  }[id] ?? {};
  const enums = {
    'uv.align': { axis: ['ALIGN_X', 'ALIGN_Y', 'ALIGN_AUTO', 'ALIGN_S'] },
    'uv.snap_selected': { target: ['CURSOR', 'ADJACENT_UNSELECTED'] },
    'uv.stitch': { mode: ['VERTEX', 'EDGE'] },
    'uv.align_rotation': { method: ['AUTO', 'EDGE', 'GEOMETRY'], axis: ['X', 'Y', 'Z'] },
    'uv.select_similar': { type: ['AREA', 'AREA_UV', 'AREA_3D', 'FACE', 'PIN', 'LENGTH_UV'],
      compare: ['EQUAL', 'GREATER', 'LESS'] },
  }[id] ?? {};
  editMap(id, id.replaceAll('.', ' '), (m, p, context, engine) => {
  const result = runUVOperator(m, id, p, { cursor: engine.state.cursor, clipboard: engine.state.uvClipboard,
    ...context });
  if (id === 'uv.copy') engine.state.uvClipboard = result;
  return result instanceof Mesh ? result : (id === 'uv.copy' || id === 'uv.paste' ? m : result);
  }, defaults, enums);
}
for (const [id, label, fn, defaults] of [
  ['uv.follow_active_quads', 'Follow Active Quads', (m, p) => followActiveQuads(m, {
    activeFace: p.active_face ?? p.activeFace ?? m.activeElement?.index ?? 0, mode: p.mode ?? 'EVEN' }), { mode: 'EVEN', active_face: 0 }],
  ['uv.average_islands_scale', 'Average Island Scale', (m, p) => averageIslandsScale(m, p), { scale_uv: false, shear: false }],
  ['uv.lightmap_pack', 'Lightmap Pack', (m, p) => lightmapPack(m, p), { share_tex_space: true,
    pref_new_uv_layer: false, pref_pack_quality: 12, pref_margin_div: .1, PREF_CONTEXT: 'ALL_FACES' }],
  ['uv.pack_islands', 'Pack Islands', (m, p) => packIslands(m, p), { margin: .001, margin_method: 'SCALED',
    rotate: true, rotate_method: 'ANY', scale: true, shape_method: 'CONCAVE', merge_overlap: false }],
  ['uv.smart_project', 'Smart UV Project', (m, p) => smartProject(m, p), { angle_limit: 1.1519173063162575,
    island_margin: 0, margin_method: 'SCALED', area_weight: 0, correct_aspect: true, scale_to_bounds: false }],
  ['uv.unwrap', 'Unwrap', (m, p) => unwrap(m, p), { method: 'CONFORMAL', margin: .001,
    margin_method: 'SCALED', fill_holes: false, correct_aspect: true, use_subsurf_data: false }],
  ['uv.cube_project', 'Cube Projection', (m, p) => cubeProject(m, p), { cube_size: 1, correct_aspect: true,
    clip_to_bounds: false, scale_to_bounds: false }],
  ['uv.cylinder_project', 'Cylinder Projection', (m, p) => cylinderProject(m, p), { direction: 'ALIGN_TO_OBJECT',
    align: 'POLAR_ZX', radius: 1, correct_aspect: true, clip_to_bounds: false, scale_to_bounds: false }],
  ['uv.sphere_project', 'Sphere Projection', (m, p) => sphereProject(m, p), { direction: 'ALIGN_TO_OBJECT',
    align: 'POLAR_ZX', radius: 1, correct_aspect: true, clip_to_bounds: false, scale_to_bounds: false }],
  ['uv.reset', 'Reset UVs', m => resetUVs(m), {}],
  ['uv.minimize_stretch', 'Minimize Stretch', (m, p) => minimizeStretch(m, p),
    { fill_holes: true, blend: 0, iterations: 0 }],
]) editMap(id, label, fn, defaults,
  id === 'uv.follow_active_quads' ? { mode: ['EVEN', 'LENGTH', 'LENGTH_AVERAGE'] } :
    id === 'uv.unwrap' ? { method: ['CONFORMAL', 'ANGLE_BASED', 'MINIMUM_STRETCH'] } :
    id === 'uv.pack_islands' ? { margin_method: ['SCALED', 'ADD', 'FRACTION'],
      rotate_method: ['ANY', 'CARDINAL', 'AXIS_ALIGNED'], shape_method: ['AABB', 'CONVEX', 'CONCAVE'] } :
    id === 'uv.smart_project' ? { margin_method: ['SCALED', 'ADD', 'FRACTION'] } :
    id === 'uv.lightmap_pack' ? { PREF_CONTEXT: ['ALL_FACES', 'SEL_FACES'] } :
    id === 'uv.cylinder_project' || id === 'uv.sphere_project' ? {
      direction: ['ALIGN_TO_OBJECT', 'ALIGN_TO_NORMAL'], align: ['POLAR_ZX', 'POLAR_YX'] } : {});

function modifiers(object) { return object.modifiers ?? (object.modifiers = []); }
function findModifier(object, params) {
  const stack = modifiers(object);
  const key = params.modifier ?? params.name ?? params.type;
  const item = stack.find(value => value.name === key || value.type === key) ?? (!key ? stack.find(m => m.name === object.activeModifier) ?? stack[0] : undefined);
  if (!item) throw new RangeError(`Unknown modifier ${String(key ?? '')}`);
  return item;
}
function cleanModifier(object, modifier) {
  const stack = new ModifierStack(fromEdit(object.mesh));
  for (const item of modifiers(object)) {
    const next = stack.add(item.type, item);
    next.name = item.name;
  }
  return stack;
}
objectMap('object.modifier_add', 'Add Modifier', (engine, p) => {
  const object = activeObject(engine), type = p.type ?? 'BEVEL';
  const stack = new ModifierStack(null);
  const modifier = stack.add(type, p.settings ?? {});
  modifier.name = p.name ?? type.replaceAll('_', ' ').toLowerCase().replace(/\b\w/g, x => x.toUpperCase());
  object.modifiers = [...modifiers(object), { ...modifier }];
}, { type: 'BEVEL', name: '', settings: {} }, { type: modifierTypes });
function modifierTransform(object) {
  return {
    location: [...(object.location ?? [0, 0, 0])],
    rotation: [...(object.rotation ?? [0, 0, 0])],
    scale: [...(object.scale ?? [1, 1, 1])],
  };
}
function meshDeformModifier(object, params) {
  const modifier = findModifier(object, params);
  if (modifier.type !== 'MESH_DEFORM') throw new RangeError('The selected modifier is not Mesh Deform');
  return modifier;
}
objectMap('object.meshdeform_bind', 'Bind Mesh Deform', (engine, params) => {
  const object = activeObject(engine), modifier = meshDeformModifier(object, params);
  const cage = engine.state.objects.find(item => item.name === modifier.object);
  if (!cage) throw new RangeError(`Missing Mesh Deform cage: ${String(modifier.object ?? '')}`);
  const sourceMesh = fromEdit(object.mesh), cageMesh = fromEdit(cage.mesh);
  sourceMesh.transform = modifierTransform(object);
  cageMesh.transform = modifierTransform(cage);
  modifier.bind_data = bindMeshDeform(sourceMesh, cageMesh, modifier);
  modifier.is_bound = true;
}, { modifier: '' });
objectMap('object.meshdeform_unbind', 'Unbind Mesh Deform', (engine, params) => {
  const modifier = meshDeformModifier(activeObject(engine), params);
  modifier.is_bound = false;
  modifier.bind_data = null;
}, { modifier: '' });
objectMap('object.modifier_remove', 'Remove Modifier', (engine, p) => {
  const object = activeObject(engine), modifier = findModifier(object, p);
  object.modifiers = modifiers(object).filter(value => value !== modifier);
}, { modifier: '' });
objectMap('object.modifier_move_up', 'Move Modifier Up', (engine, p) => {
  const object = activeObject(engine), stack = modifiers(object), item = findModifier(object, p), index = stack.indexOf(item);
  if (index > 0) [stack[index - 1], stack[index]] = [stack[index], stack[index - 1]];
}, { modifier: '' });
objectMap('object.modifier_move_down', 'Move Modifier Down', (engine, p) => {
  const object = activeObject(engine), stack = modifiers(object), item = findModifier(object, p), index = stack.indexOf(item);
  if (index + 1 < stack.length) [stack[index], stack[index + 1]] = [stack[index + 1], stack[index]];
}, { modifier: '' });
function applyModifier(engine, p, { applyAsShapeKey = p.apply_as_shape_key,
  saveAsShapeKey = p.save_as_shape_key } = {}) {
  const object = activeObject(engine), item = findModifier(object, p), stack = cleanModifier(object);
  const stackItem = stack.modifiers.find(modifier => modifier.name === item.name || modifier.type === item.type);
  stack.apply(stackItem, { frame: p.frame ?? 1, apply_as_shape_key: Boolean(applyAsShapeKey),
    save_as_shape_key: Boolean(saveAsShapeKey), keep_modifier: Boolean(p.keep_modifier) });
  object.mesh = toEdit(stack.base);
  if (!p.keep_modifier && !saveAsShapeKey) object.modifiers = modifiers(object).filter(value => value !== item);
}
objectMap('object.modifier_apply', 'Apply Modifier', (engine, p) => applyModifier(engine, p),
  { modifier: '', frame: 1, apply_as_shape_key: false, save_as_shape_key: false, keep_modifier: false });
objectMap('object.modifier_apply_as_shapekey', 'Apply Modifier as Shape Key', (engine, p) =>
  applyModifier(engine, p, { applyAsShapeKey: true }), { modifier: '', frame: 1, keep_modifier: false });
objectMap('object.modifier_toggle', 'Toggle Modifier Visibility', (engine, p) => {
  const item = findModifier(activeObject(engine), p);
  item.show_viewport = p.show_viewport ?? !item.show_viewport;
}, { modifier: '', show_viewport: null });
objectMap('object.modifier_set_property', 'Set Modifier Property', (engine, p) => {
  const item = findModifier(activeObject(engine), p), property = p.property;
  if (!property || !Object.hasOwn(item, property) || property === 'type') {
    throw new RangeError(`Unknown modifier property ${String(property ?? '')}`);
  }
  item[property] = clone(p.value);
}, { modifier: '', property: '', value: null });

register('object.shape_key_set_property', 'Set Shape Key Property', 'OBJECT', (engine, p) => {
  const object = activeObject(engine);
  const sourceMesh = object.mesh;
  const field = Array.isArray(sourceMesh.shapeKeys) ? 'shapeKeys'
    : Array.isArray(sourceMesh.shape_keys) ? 'shape_keys'
      : Array.isArray(sourceMesh.keyBlocks) ? 'keyBlocks' : 'shapeKeys';
  const keys = (sourceMesh[field] ?? []).map(item => ({ ...item }));
  if (!keys.length) throw new RangeError('The active object has no shape keys');
  const key = p.key ? keys.find(item => item.name === p.key) : null;
  const index = p.key ? keys.indexOf(key) : Number.isInteger(p.index) && p.index >= 0
    ? p.index : (sourceMesh.active_shape_key_index ?? sourceMesh.activeShapeKeyIndex ?? 0);
  const block = key ?? keys[index];
  if (!block) throw new RangeError('Unknown shape key');
  const property = p.property;
  const numeric = ['value', 'slider_min', 'slider_max'];
  if (numeric.includes(property)) {
    if (!Number.isFinite(p.value)) throw new RangeError(`${property} must be a finite number`);
  } else if (property === 'relative_key') {
    if (typeof p.value !== 'string' || !keys.some(item => item.name === p.value)) {
      throw new RangeError('relative_key must name an existing shape key');
    }
  } else if (property === 'vertex_group') {
    if (typeof p.value !== 'string') throw new RangeError('vertex_group must be a string');
  } else if (property === 'mute') {
    if (typeof p.value !== 'boolean') throw new RangeError('mute must be a boolean');
  } else if (property === 'interpolation') {
    if (!['KEY_LINEAR', 'KEY_CARDINAL', 'KEY_CATMULL_ROM', 'KEY_BSPLINE'].includes(p.value)) {
      throw new RangeError('Unknown shape key interpolation');
    }
  } else throw new RangeError(`Unknown shape key property ${String(property ?? '')}`);
  block[property] = clone(p.value);
  object.mesh = { ...sourceMesh, [field]: keys };
}, { key: '', index: -1, property: 'value', value: 0 }, {
  property: ['value', 'slider_min', 'slider_max', 'relative_key', 'vertex_group', 'mute', 'interpolation'],
  interpolation: ['KEY_LINEAR', 'KEY_CARDINAL', 'KEY_CATMULL_ROM', 'KEY_BSPLINE'],
});

registerMeshTransformUVCommands({ register, editMap, objectMap, activeObject, sceneOps });
registerObjectCommands(register, findCommand);

export const formaCommands = Object.freeze([...commandMap.values()].sort((a, b) => a.id.localeCompare(b.id)));

export function commandInfo(command) {
  const { id, label, mode, params } = command;
  return { id, label, params: clone(params), mode };
}

export function findCommand(id) { return commandMap.get(id); }

export function commandsMatching(filter) {
  const query = typeof filter === 'string' ? filter : filter?.query ?? filter?.search ?? '';
  const mode = typeof filter === 'object' ? filter.mode : undefined;
  const category = typeof filter === 'object' ? filter.category : undefined;
  const normalized = String(query).toLowerCase();
  return formaCommands.filter(command => (!mode || command.mode === mode || command.mode?.includes?.(mode)) &&
    (!category || command.id.split('.')[0] === category) &&
    (!normalized || `${command.id} ${command.label}`.toLowerCase().includes(normalized)));
}
