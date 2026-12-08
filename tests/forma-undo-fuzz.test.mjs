import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { FormaEngine } from '../learn/src/forma/engine.js';
import { Mesh, fromEdit, toEdit } from '../learn/src/mesh.js';
import { createMaterial } from '../learn/src/materials/material.js';
import { edgeCollapse } from '../learn/src/ops/connect.js';
import { edgeRotate } from '../learn/src/ops/cleanup.js';
import { dissolveFaces } from '../learn/src/ops/dissolve.js';
import { offsetEdgeLoopsSlide } from '../learn/src/ops/slide.js';
import { edgeSplit } from '../learn/src/ops/cut.js';
import { subdivide as subdivideMesh } from '../learn/src/ops/subdivide.js';
import { symmetrize as symmetrizeMesh } from '../learn/src/ops/symmetrize.js';
import { cube, grid } from '../learn/src/primitives.js';
import { shapeKeyAdd } from '../learn/src/shape-keys.js';

const LONG_STEPS = Math.max(0, Number(process.env.FORMA_FUZZ_STEPS) || 0);
const STEPS = LONG_STEPS || (process.env.FORMA_FUZZ_LONG ? 36 : 20);
const SEEDS = [0x4f524d41, 0x5eedc0de, 0x13579bdf];
const HISTORY_BUDGET = 256 * 1024 * 1024;
// Keep chained topology operations on interactive-sized meshes.
const FACE_BUDGET = 1024;

function randomFor(seed) {
  let state = seed >>> 0;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 0x100000000;
  };
}

function choose(random, values) { return values[Math.floor(random() * values.length)]; }
function sample(random, values, minimum = 1) {
  const shuffled = values.slice();
  for (let index = shuffled.length - 1; index > 0; index--) {
    const other = Math.floor(random() * (index + 1));
    [shuffled[index], shuffled[other]] = [shuffled[other], shuffled[index]];
  }
  return shuffled.slice(0, Math.max(minimum, 1 + Math.floor(random() * shuffled.length)));
}
function hash(text) { return createHash('sha256').update(text).digest('hex'); }

function shapeKeyMesh(source) {
  let mesh = fromEdit(source);
  mesh = shapeKeyAdd(mesh, { name: 'Basis' });
  mesh = shapeKeyAdd(mesh, { name: 'Lift' });
  mesh = shapeKeyAdd(mesh, { name: 'Accent' });
  const key = mesh.shapeKeys[1];
  const first = mesh.indexMap.verts[0];
  key.coordinates.get(first)[2] += 0.125;
  key.value = 0.25;
  mesh.shapeKeys[2].coordinates.get(first)[1] += 0.0625;
  mesh.activeShapeKeyIndex = 1;
  mesh.vertexGroups = ['Group'];
  mesh.activeVertexGroupIndex = 0;
  return toEdit(mesh);
}

function startingDocuments() {
  const cubeMesh = cube();
  const gridMesh = grid({ x_subdivisions: 3, y_subdivisions: 3, size: 2 });
  const paint = createMaterial({ name: 'Paint', baseColor: [0.7, 0.2, 0.1, 1] });
  const trim = createMaterial({ name: 'Trim', baseColor: [0.1, 0.25, 0.75, 1], metallic: 0.4 });
  const character = shapeKeyMesh(cube());
  character.materialSlots = [paint, trim];
  character.materialIndices = [0, 1, 0, 1, 0, 1];
  const cage = shapeKeyMesh(cube({ size: 3 }));
  cage.materialSlots = [trim];
  return [
    {
      label: 'cube', seed: { objects: [{ name: 'Cube', collection: 'Collection', mesh: cubeMesh }],
        collections: [{ name: 'Collection' }], active: 'Cube', selected: ['Cube'], mode: 'OBJECT' },
    },
    {
      label: 'grid-with-modifiers', seed: { objects: [{ name: 'Grid', collection: 'Collection', mesh: gridMesh,
        modifiers: [{ type: 'SOLIDIFY', name: 'Shell', thickness: 0.05, offset: 0 },
          { type: 'BEVEL', name: 'Soft Edges', width: 0.025, segments: 1 }] }],
        collections: [{ name: 'Collection' }], active: 'Grid', selected: ['Grid'], mode: 'OBJECT' },
    },
    {
      label: 'collections-materials-shape-keys', seed: { materials: [paint, trim],
        collections: [{ name: 'Assembly' }, { name: 'Details', parent: 'Assembly' }],
        objects: [
          { name: 'Character', collections: ['Assembly'], mesh: character, materialSlots: [paint, trim],
            activeMaterialIndex: 1, modifiers: [
              { type: 'BEVEL', name: 'Fuzz Bevel', amount: 0.1, segments: 1, angle: 30, clamp_overlap: true },
              { type: 'SIMPLE_DEFORM', name: 'Fuzz Twist', mode: 'TWIST', angle: 25, axis: 'X' },
              { type: 'MESH_DEFORM', name: 'Cage Deform', object: 'Cage', precision: 3,
                is_bound: false, bind_data: null },
            ] },
          { name: 'Cage', collections: ['Details'], mesh: cage, materialSlots: [trim], activeMaterialIndex: 0 },
        ], active: 'Character', selected: ['Character'], mode: 'OBJECT' },
    },
  ];
}

function perturbNumber(random, parameter, value = parameter.default) {
  const integer = parameter.type === 'integer' || parameter.elementType === 'integer';
  const perturbation = integer ? Math.floor(random() * 3) - 1
    : (random() * 2 - 1) * Math.min(Math.max(Math.abs(value), 0.1) * 0.1, 0.2);
  return Math.max(parameter.softMin ?? -Infinity, Math.min(parameter.softMax ?? Infinity, value + perturbation));
}

function visibleObjects(engine) { return engine.state.objects.filter(object => !object.hidden); }
function activeObject(engine) { return engine.state.objects.find(object => object.name === engine.state.active); }
function shapeKeysOf(object) {
  return object?.mesh?.shapeKeys ?? object?.mesh?.shape_keys ?? object?.mesh?.keyBlocks ?? [];
}
function modifierFor(object, random) { return choose(random, object?.modifiers ?? []); }

const CONTEXT_COMMANDS = [
  'forma.material_slot_set',
  'object.material_slot_move', 'object.meshdeform_bind', 'object.meshdeform_unbind',
  'object.modifier_toggle', 'object.modifier_set_property', 'object.modifier_move_down',
  'object.modifier_apply_as_shapekey', 'object.shape_key_mirror', 'object.shape_key_move',
  'object.shape_key_set_property', 'object.material_slot_remove', 'object.modifier_remove',
  'object.shape_key_remove', 'object.material_slot_assign', 'object.material_slot_select',
  'object.material_slot_deselect', 'mesh.blend_from_shape', 'mesh.shape_propagate_to_all',
  'mesh.shortest_path_pick', 'mesh.shortest_path_select', 'mesh.bridge_edge_loops',
  ...`mesh.attribute_set mesh.circularize mesh.colors_reverse mesh.colors_rotate mesh.curve_edge_loops_between_selected mesh.customdata_custom_splitnormals_add mesh.customdata_skin_add mesh.customdata_skin_clear mesh.decimate mesh.delete_edgeloop mesh.dissolve_mode mesh.duplicate_move mesh.edges_select_sharp mesh.extrude_context mesh.extrude_context_move mesh.extrude_edges_indiv mesh.extrude_faces_indiv mesh.extrude_manifold mesh.extrude_region mesh.extrude_repeat mesh.extrude_verts_indiv mesh.face_split_by_edges mesh.faces_select_linked_flat mesh.flatten mesh.flip_quad_tessellation mesh.hide mesh.intersect mesh.intersect_boolean mesh.knife_project mesh.loopcut mesh.merge_normals mesh.mod_weighted_strength mesh.offset_edge_loops mesh.primitive_monkey_add mesh.primitive_quad_sphere_add mesh.relax_edge_loops mesh.reorder_vertices_spatial mesh.reveal mesh.rip_edge mesh.rip_edge_move mesh.rip_move mesh.screw mesh.select_axis mesh.select_boundary_loop_multi mesh.select_by_attribute mesh.select_by_pole_count mesh.select_mirror mesh.select_next_item mesh.select_prev_item mesh.select_similar_region mesh.select_ungrouped mesh.set_sharpness_by_angle mesh.smooth_normals mesh.solidify mesh.space_edge_loops_evenly mesh.split_normals mesh.subdivide_edgering mesh.symmetry_snap mesh.uv_texture_add mesh.uv_texture_remove mesh.uvs_reverse mesh.uvs_rotate mesh.vert_connect_concave mesh.vert_connect_nonplanar transform.bend transform.create_orientation transform.delete_orientation transform.edge_bevelweight transform.edge_crease transform.mirror transform.push_pull transform.rotate_normal transform.select_orientation transform.shear transform.skin_resize transform.transform transform.vert_crease transform.vertex_warp uv.arrange_islands uv.copy_mirrored_faces uv.hide uv.move_on_axis uv.reveal uv.rip_move uv.select_all uv.select_by_winding uv.select_mode uv.shortest_path_select`.split(/\s+/),
];

const MODIFIER_PROPERTY_RANGES = {
  BEVEL: { amount: [0, 1], segments: [1, 4], angle: [0, 180] },
  SIMPLE_DEFORM: { angle: [-180, 180] },
  SOLIDIFY: { thickness: [0, 0.2], offset: [-1, 1], thickness_vertex_group: [0, 1] },
};

function materialSlotsOf(object) { return object?.materialSlots ?? object?.mesh?.materialSlots ?? []; }
function modifierProperty(object, random) {
  for (const item of object?.modifiers ?? []) {
    const ranges = MODIFIER_PROPERTY_RANGES[item.type] ?? {};
    const properties = Object.entries(ranges).filter(([property]) => Number.isFinite(item[property]));
    if (properties.length) {
      const [property, [min, max]] = choose(random, properties);
      const value = property === 'segments'
        ? min + Math.floor(random() * (max - min + 1)) : min + random() * (max - min);
      return { item, property, value };
    }
  }
  return null;
}

function contextObjectMatches(engine, object, id) {
  const keys = shapeKeysOf(object);
  const modifiers = object?.modifiers ?? [];
  if (id === 'forma.material_slot_set') return (object?.type ?? 'MESH') === 'MESH' &&
    materialSlotsOf(object).length > (object?.activeMaterialIndex ?? 0) && engine.state.materials.length > 0;
  if (id.startsWith('object.material_slot_')) return id === 'object.material_slot_move'
    ? materialSlotsOf(object).length > 1 : materialSlotsOf(object).length > 0;
  if (id === 'object.meshdeform_bind' || id === 'object.meshdeform_unbind') return modifiers.some(item =>
    item.type === 'MESH_DEFORM' && engine.state.objects.some(candidate => candidate.name === item.object) &&
    (id.endsWith('_bind') ? !item.is_bound : item.is_bound));
  if (id === 'object.modifier_apply_as_shapekey') return modifiers.some(item => item.type === 'SIMPLE_DEFORM');
  if (id === 'object.modifier_set_property') return Boolean(modifierProperty(object, () => 0.5));
  if (id.startsWith('object.modifier_')) return modifiers.length > 0;
  if (id === 'object.shape_key_remove') return keys.length > 1;
  if (id === 'object.shape_key_mirror' || id === 'object.shape_key_move' ||
      id === 'object.shape_key_set_property' || id === 'mesh.blend_from_shape' ||
      id === 'mesh.shape_propagate_to_all') return keys.length > 1;
  if (id === 'mesh.bridge_edge_loops') {
    const mesh = fromEdit(object.mesh), faces = [...mesh.faces.values()];
    return faces.some((a, i) => faces.slice(i + 1).some(b => a.length === b.length &&
      a.every(vertex => !b.includes(vertex))));
  }
  if (id === 'mesh.shortest_path_pick' || id === 'mesh.shortest_path_select') return fromEdit(object.mesh).edges.size > 0;
  return true;
}

function contextObjectFor(engine, id, random) {
  const candidates = engine.state.objects.filter(object => !object.hidden && contextObjectMatches(engine, object, id));
  if (!candidates.length) return null;
  const active = activeObject(engine);
  return candidates.includes(active) ? active : choose(random, candidates);
}

function selectObjectSetup(engine, object) {
  if (activeObject(engine)?.name === object.name) return [];
  const setup = [];
  if (engine.state.mode === 'EDIT') setup.push({ id: 'object.mode_set', params: { mode: 'OBJECT' } });
  setup.push({ id: 'forma.select', params: { domain: 'OBJECT', ids: [object.name], active: object.name, operation: 'SET' } });
  if (engine.state.mode === 'EDIT') setup.push({ id: 'object.mode_set', params: { mode: 'EDIT' } });
  return setup;
}

function selectElementsSetup(object, domain, indices) {
  return [
    { id: 'mesh.select_mode', params: { type: domain } },
    { id: 'forma.select', params: { domain, ids: indices, active: indices.at(-1), operation: 'SET' } },
  ];
}

function schemaItems(command, id) {
  return command.params.find(parameter => parameter.id === id).enumItems.map(item => item.id);
}

function paramsFor(engine, command, random, serial) {
  let object = activeObject(engine);
  const setup = [];
  if (CONTEXT_COMMANDS.includes(command.id)) {
    const contextual = contextObjectFor(engine, command.id, random);
    if (!contextual) return { skip: 'no object has the required context' };
    object = contextual;
    setup.push(...selectObjectSetup(engine, object));
  }
  const params = {};
  for (const parameter of command.params) {
    if (parameter.hidden || parameter.optional || parameter.default === null) continue;
    const { id, type, default: value, enumItems, allowedValues } = parameter;
    const itemIds = enumItems.map(item => item.id);
    if (allowedValues) params[id] = choose(random, allowedValues);
    else if (type === 'enum') {
      const choices = itemIds.filter(item => item !== '');
      if (choices.length) params[id] = choose(random, choices);
    } else if (type === 'enum-flag') {
      params[id] = itemIds.filter(() => random() < 0.5);
    } else if (type === 'number' || type === 'integer') {
      params[id] = perturbNumber(random, parameter);
    } else if (type === 'boolean') {
      params[id] = random() < 0.5;
    } else if (type === 'vector' && ['number', 'integer'].includes(parameter.elementType)) {
      params[id] = value.map(item => perturbNumber(random, parameter, item));
    } else if (type === 'string' && ['name', 'new_collection_name'].includes(id)) {
      params[id] = `Fuzz${serial}`;
    } else {
      params[id] = structuredClone(value);
    }
  }

  const collections = engine.state.collections;
  if ('collection_index' in params && !collections.length) return { skip: 'document has no collections' };
  if ('collection_index' in params) params.collection_index = Math.floor(random() * collections.length);
  if (command.params.some(parameter => parameter.id === 'collection') && collections.length) {
    params.collection = choose(random, collections).name;
  }
  if ('parent' in params && collections.length && random() < 0.5) params.parent = choose(random, collections).name;
  if ('name' in params && command.id === 'object.select_set') {
    params.name = choose(random, visibleObjects(engine)).name;
  }
  if (command.id === 'object.vertex_group_assign') params.weight = Math.max(0, Math.min(1, params.weight));
  if (command.id === 'forma.mesh_from_data') {
    const { verts, faces } = cube({ size: 0.5 });
    Object.assign(params, { vertices: verts, faces });
  }
  if (command.id === 'forma.material_slot_set') params.material = choose(random, engine.state.materials).name;
  if (command.id === 'forma.select') {
    if (engine.state.mode === 'OBJECT') {
      params.domain = 'OBJECT';
      params.ids = sample(random, visibleObjects(engine).map(item => item.name));
      params.active = params.ids.at(-1);
    } else {
      const domain = choose(random, ['VERT', 'EDGE', 'FACE']);
      const list = object?.mesh?.[domain === 'VERT' ? 'verts' : domain === 'EDGE' ? 'edges' : 'faces'] ?? [];
      const length = Array.isArray(list) ? list.length : list.length;
      params.domain = domain;
      params.ids = sample(random, Array.from({ length }, (_, index) => index));
      params.active = params.ids.at(-1);
    }
  }
  if (command.id === 'object.move_to_collection' || command.id === 'object.link_to_collection') {
    if (params.is_new) params.new_collection_name = `Fuzz${serial}Collection`;
  }
  if (command.id === 'object.rename') params.name = `FuzzObject${serial}`;
  if (command.id === 'object.modifier_add') {
    params.name = `FuzzModifier${serial}`;
    params.settings = {};
  }
  if ((command.id.startsWith('object.modifier_') && command.id !== 'object.modifier_add') ||
      command.id.startsWith('object.meshdeform_')) {
    const stack = object?.modifiers ?? [];
    const item = command.id.startsWith('object.meshdeform_')
      ? choose(random, stack.filter(value => value.type === 'MESH_DEFORM')) : modifierFor(object, random);
    if (!item) return { skip: 'active object has no modifier' };
    params.modifier = item.name;
    if ('property' in params) {
      const editable = modifierProperty(object, random);
      if (!editable) return { skip: 'active modifier has no ranged editable property' };
      params.modifier = editable.item.name;
      params.property = editable.property;
      params.value = editable.value;
    }
    if (command.id === 'object.modifier_toggle') params.show_viewport = !item.show_viewport;
    if (command.id === 'object.modifier_apply_as_shapekey') {
      const applicable = stack.filter(value => value.type === 'SIMPLE_DEFORM');
      if (!applicable.length) return { skip: 'active object has no shape-key-compatible modifier' };
      params.modifier = choose(random, applicable).name;
    }
    if (command.id === 'object.meshdeform_bind' && (item.type !== 'MESH_DEFORM' ||
      !engine.state.objects.some(candidate => candidate.name === item.object))) {
      return { skip: 'Mesh Deform modifier has no cage object' };
    }
  }
  if (command.id === 'object.shape_key_set_property') {
    const keys = shapeKeysOf(object);
    if (!keys.length) return { skip: 'active object has no shape keys' };
    const key = choose(random, keys.slice(1));
    params.key = key.name;
    params.property = choose(random, schemaItems(command, 'property'));
    switch (params.property) {
      case 'relative_key': params.value = choose(random, keys).name; break;
      case 'vertex_group': params.value = choose(random, ['', ...(object.mesh.vertexGroups ?? []).map(group => typeof group === 'string' ? group : group.name)]); break;
      case 'mute': params.value = !key.mute; break;
      case 'interpolation': params.value = choose(random, ['KEY_LINEAR', 'KEY_CARDINAL', 'KEY_CATMULL_ROM', 'KEY_BSPLINE']); break;
      case 'value': params.value = key.slider_min + random() * (key.slider_max - key.slider_min); break;
      case 'slider_min': params.value = Math.min(key.slider_max ?? 1,
        (key.slider_min ?? 0) + (random() * 2 - 1) * 0.1); break;
      case 'slider_max': params.value = Math.max(key.slider_min ?? 0,
        (key.slider_max ?? 1) + (random() * 2 - 1) * 0.1); break;
    }
  }
  if (command.id === 'mesh.blend_from_shape') {
    const keys = shapeKeysOf(object).slice(1);
    if (!keys.length) return { skip: 'active object has no non-basis shape key' };
    params.shape = choose(random, keys).name;
  }
  if (['mesh.shape_propagate_to_all', 'object.shape_key_mirror'].includes(command.id) && shapeKeysOf(object).length < 2) {
    return { skip: 'active object has no non-basis shape key' };
  }
  if (command.id.startsWith('object.material_slot_') && command.id !== 'object.material_slot_add' &&
      command.id !== 'object.material_slot_move' && command.id !== 'object.material_slot_remove' &&
      !object?.materialSlots?.length) return { skip: 'active object has no material slots' };
  if (['object.material_slot_remove', 'object.material_slot_move'].includes(command.id) && !object?.materialSlots?.length) {
    return { skip: 'active object has no material slots' };
  }
  if (command.id === 'mesh.shortest_path_select' || command.id === 'mesh.shortest_path_pick') {
    const mesh = fromEdit(object.mesh), edge = choose(random, [...mesh.edges.values()]);
    const indices = edge.map(id => mesh.indexMap.verts.indexOf(id));
    setup.push(...selectElementsSetup(object, 'VERT', indices));
  }
  if (command.id === 'mesh.loopcut_slide') {
    const edges = fromEdit(object.mesh).edges;
    if (!edges.size) return { skip: 'active mesh has no edges' };
    params.edge = Math.floor(random() * edges.size);
    params['MESH_OT_loopcut.number_cuts'] = 1;
  }
  if (command.id === 'mesh.select_similar') {
    if (engine.state.selectMode === 'VERT') {
      setup.push({ id: 'mesh.select_mode', params: { type: 'EDGE' } });
      params.type = choose(random, ['EDGE_LENGTH', 'EDGE_DIR', 'EDGE_FACE_ANGLE']);
    } else if (engine.state.selectMode === 'FACE') {
      params.type = choose(random, ['FACE_AREA', 'FACE_SIDES', 'FACE_NORMAL', 'FACE_COPLANAR']);
    } else {
      params.type = choose(random, ['EDGE_LENGTH', 'EDGE_DIR', 'EDGE_FACE_ANGLE']);
    }
  }
  if (command.id === 'uv.follow_active_quads') {
    const mesh = fromEdit(object.mesh);
    const layer = mesh.uvLayers.get(mesh.activeUVLayer);
    const candidates = [...mesh.faces].map(([id], index) => ({ id, index }))
      .filter(({ id }) => mesh.faces.get(id)?.length === 4 && layer?.get(id)?.length === 4);
    if (!candidates.length) return { skip: 'active mesh has no UV-mapped quad face' };
    params.active_face = choose(random, candidates).index;
  }
  if (command.id === 'uv.pack_islands') {
    params.margin = 0;
    params.scale = true;
    params.merge_overlap = false;
  }
  if (command.id === 'mesh.subdivide') {
    const mesh = fromEdit(object.mesh);
    if ([...mesh.selection.faces].some(face => mesh.faces.get(face)?.length > 4)) {
      return { skip: 'engine documents selected n-gons as unsupported for subdivision' };
    }
  }
  if (command.id === 'mesh.bridge_edge_loops') {
    const mesh = fromEdit(object.mesh), faces = [...mesh.faces.values()].map((vertices, index) => ({ vertices, index }));
    const pairs = [];
    for (let first = 0; first < faces.length; first++) for (let second = first + 1; second < faces.length; second++) {
      const a = faces[first].vertices, b = faces[second].vertices;
      if (a.length === b.length && a.every(vertex => !b.includes(vertex))) pairs.push([faces[first].index, faces[second].index]);
    }
    if (!pairs.length) return { skip: 'active mesh has no disjoint matching face loops' };
    const loops = choose(random, pairs).map(index => faces[index].vertices);
    const edges = loops.flatMap(cycle => cycle.map((vertex, index) => mesh.indexMap.edges.indexOf(
      mesh.edgeBetween(vertex, cycle[(index + 1) % cycle.length]))));
    setup.push(...selectElementsSetup(object, 'EDGE', edges));
  }
  if (command.id === 'object.meshdeform_unbind' && object?.modifiers?.find(item => item.name === params.modifier)?.type !== 'MESH_DEFORM') {
    return { skip: 'active modifier is not Mesh Deform' };
  }
  if (command.id === 'object.shape_key_move' && shapeKeysOf(object).length < 2) {
    return { skip: 'active object has no movable shape key' };
  }
  if (command.id === 'object.shape_key_remove' || command.id === 'object.shape_key_clear') {
    if (!shapeKeysOf(object).length) return { skip: 'active object has no shape keys' };
    if (command.id === 'object.shape_key_remove') params.all = false;
  }
  if (command.id === 'mesh.blend_from_shape' || command.id === 'mesh.shape_propagate_to_all') {
    const mesh = fromEdit(object.mesh);
    const selected = mesh.indexMap.verts.findIndex(id => !mesh.selection.verts.has(id));
    if (selected >= 0) setup.push(...selectElementsSetup(object, 'VERT', [selected]));
  }
  return { params, setup };
}

function recordSkip(skipped, id, reason) {
  skipped.set(id, reason);
}

function observeStep(engine, action, label) {
  const inspect = () => {
    const { objects, collections, active, selected, mode, selectMode } = engine.state;
    const meshes = engine.meshes();
    return structuredClone({
      geometry: meshes.map(({ name, positions, normals, indices, uv, groups }) =>
        ({ name, positions, normals, indices, uv, groups })),
      selection: [active, selected, Object.fromEntries(objects.filter(({ mesh }) =>
        Object.values(mesh.selection ?? {}).some(indices => indices.length) || mesh.activeElement)
        .map(({ name, mesh }) => [name, [mesh.selection, mesh.activeElement]]))],
      mode: [mode, selectMode],
      units: engine.snapshot().units,
      objects: [engine.snapshot().objects, collections, objects.map(object =>
        (object.modifiers ?? []).map(({ name, type }) => [name, type]))],
      transform: Object.fromEntries(meshes.map(({ name, location, rotation, scale }) =>
        [name, [location, rotation, scale]])),
      history: [engine.snapshot().history, engine.undoStack.length, engine.redoStack.length],
    });
  };
  const revision = engine.snapshot().revision;
  const before = inspect();
  const events = [];
  const unsubscribe = engine.onChange(event => events.push(event));
  let result;
  try {
    result = action();
  } finally {
    unsubscribe();
  }
  const after = inspect();
  const beforeTransforms = before.transform, afterTransforms = after.transform;
  for (const name of Object.keys(beforeTransforms)) if (!Object.hasOwn(afterTransforms, name)) delete beforeTransforms[name];
  for (const name of Object.keys(afterTransforms)) if (!Object.hasOwn(beforeTransforms, name)) delete afterTransforms[name];
  const expected = Object.keys(before).filter(area => !isDeepStrictEqual(before[area], after[area]));
  assert.ok(events.length <= 1, `${label}: emitted ${events.length} events`);
  assert.equal(engine.snapshot().revision, revision + events.length, `${label}: revision`);
  if (events.length) assert.equal(events[0].revision, revision + 1, `${label}: event revision`);
  for (const area of expected) assert.ok(events[0]?.changes.has(area),
    `${label}: missing ${area} in [${[...(events[0]?.changes ?? [])]}]`);
  return result;
}

function executeChecked(engine, id, params, context, label) {
  const before = engine.saveDesign();
  const historyLength = engine.undoStack.length;
  observeStep(engine, () =>
    assert.doesNotThrow(() => engine.execute(id, params, context), `${label}: ${id} ${JSON.stringify(params)}`), label);
  assert.ok(engine.historyMemoryBytes <= engine.historyBudgetBytes,
    `${label}: history ${engine.historyMemoryBytes} exceeds ${engine.historyBudgetBytes}`);
  const editOverlay = engine.editOverlay();
  assert.ok(editOverlay === null || (Array.isArray(editOverlay.vertices) && Array.isArray(editOverlay.edges) &&
    Array.isArray(editOverlay.faces)), `${label}: editOverlay shape`);
  assert.doesNotThrow(() => engine.meshes(), `${label}: meshes()`);
  const saved = engine.saveDesign();
  if (engine.undoStack.length > historyLength) engine._fuzzSnapshots?.push(saved);
  else assert.equal(saved, before, `${label}: document changed without an undo entry`);
  const restored = new FormaEngine({ historyLimit: STEPS * 5 + 30, historyBudgetBytes: HISTORY_BUDGET });
  restored.loadDesign(saved);
  assert.equal(hash(restored.saveDesign()), hash(saved), `${label}: save/load digest round-trip`);
  assert.equal(restored.saveDesign(), saved, `${label}: save/load bytes round-trip`);
  assert.doesNotThrow(() => restored.meshes(), `${label}: restored meshes()`);
  assert.doesNotThrow(() => restored.editOverlay(), `${label}: restored editOverlay()`);
}

function randomSelection(engine, random, label) {
  if (engine.state.mode === 'OBJECT') {
    let visible = visibleObjects(engine);
    if (!visible.length) {
      executeChecked(engine, 'object.hide_view_clear', {}, {}, `${label}/unhide`);
      visible = visibleObjects(engine);
    }
    if (!visible.length) return;
    const ids = sample(random, visible.map(object => object.name));
    executeChecked(engine, 'forma.select', { domain: 'OBJECT', ids, operation: 'SET', active: ids.at(-1) }, {}, `${label}/object-selection`);
    return;
  }
  const object = activeObject(engine);
  const mesh = fromEdit(object.mesh);
  const domains = [
    ['VERT', mesh.verts.size], ['EDGE', mesh.edges.size], ['FACE', mesh.faces.size],
  ].filter(([, length]) => length > 0);
  if (!domains.length) {
    executeChecked(engine, 'object.mode_set', { mode: 'OBJECT' }, {}, `${label}/empty-to-object`);
    executeChecked(engine, 'mesh.primitive_cube_add', { location: [0, 0, 0], rotation: [0, 0, 0], size: 0.5 }, {}, `${label}/restore-mesh`);
    executeChecked(engine, 'object.mode_set', { mode: 'EDIT' }, {}, `${label}/restore-edit`);
    return randomSelection(engine, random, label);
  }
  const [domain, length] = choose(random, domains);
  executeChecked(engine, 'mesh.select_mode', { type: domain }, {}, `${label}/mesh-select-mode`);
  const ids = sample(random, Array.from({ length }, (_, index) => index));
  executeChecked(engine, 'forma.select', { domain, ids, operation: 'SET', active: ids.at(-1) }, {}, `${label}/mesh-selection`);
}

function hasActiveObject(engine) { return Boolean(activeObject(engine)); }

function preconditionAllows(engine, command) {
  if (['object.select_all', 'object.select_set', 'forma.select', 'object.mode_set',
    'mesh.primitive_cube_add', 'mesh.primitive_plane_add', 'mesh.primitive_grid_add',
    'mesh.primitive_circle_add', 'mesh.primitive_cone_add', 'mesh.primitive_cylinder_add',
    'mesh.primitive_ico_sphere_add', 'mesh.primitive_torus_add', 'mesh.primitive_uv_sphere_add'].includes(command.id)) return true;
  if (command.id === 'object.join') return engine.state.selected.length > 0;
  return hasActiveObject(engine);
}

function invariantDigest(engine, label) {
  assert.ok(engine.historyMemoryBytes <= engine.historyBudgetBytes, `${label}: history budget`);
  assert.doesNotThrow(() => engine.meshes(), `${label}: meshes()`);
  assert.doesNotThrow(() => engine.editOverlay(), `${label}: editOverlay()`);
  return hash(engine.saveDesign());
}

test('Forma seeded command fuzz keeps snapshots, undo/redo, caches, and history in sync', () => {
  const catalogSource = new FormaEngine().listCommands();
  const skipped = new Map();
  const exercisedContextCommands = new Set();

  for (const document of startingDocuments()) {
    for (const seed of SEEDS) {
      const random = randomFor(seed);
      const engine = new FormaEngine(document.seed, { historyLimit: STEPS * 5 + 30,
        historyBudgetBytes: HISTORY_BUDGET, modifierCacheBudgetBytes: 8 * 1024 * 1024 });
      const initial = hash(engine.saveDesign());
      engine._fuzzSnapshots = [engine.saveDesign()];
      const steps = [];
      const scenario = `${document.label}/seed-${seed.toString(16)}`;

      for (let index = 0; index < STEPS; index++) {
        const wantedMode = index < Math.floor(STEPS / 2) ? 'OBJECT' : 'EDIT';
        if (!hasActiveObject(engine) || activeObject(engine).mesh.faces.length > FACE_BUDGET) {
          if (engine.state.mode === 'EDIT') {
            executeChecked(engine, 'object.mode_set', { mode: 'OBJECT' }, {}, `${scenario}/recover-object-mode`);
            steps.push(['object.mode_set', { mode: 'OBJECT' }, {}]);
          }
          executeChecked(engine, 'mesh.primitive_cube_add', { location: [0, 0, 0], rotation: [0, 0, 0], size: 0.5 }, {}, `${scenario}/recover-active`);
          steps.push(['mesh.primitive_cube_add', { location: [0, 0, 0], rotation: [0, 0, 0], size: 0.5 }, {}]);
        }
        if (engine.state.mode !== wantedMode) {
          executeChecked(engine, 'object.mode_set', { mode: wantedMode }, {}, `${scenario}/mode-${wantedMode}`);
          steps.push(['object.mode_set', { mode: wantedMode }, {}]);
        }
        randomSelection(engine, random, `${scenario}/selection-${index}`);
        const eligible = catalogSource.filter(command => {
          const modes = Array.isArray(command.mode) ? command.mode : [command.mode];
          return modes.includes('ANY') || modes.includes(engine.state.mode);
        });
        const required = eligible.filter(command => CONTEXT_COMMANDS.includes(command.id) &&
          !exercisedContextCommands.has(command.id));
        const ordinary = eligible.filter(command => !required.includes(command));
        for (let cursor = ordinary.length - 1; cursor > 0; cursor--) {
          const other = Math.floor(random() * (cursor + 1));
          [ordinary[cursor], ordinary[other]] = [ordinary[other], ordinary[cursor]];
        }
        const candidates = required.concat(ordinary);
        let chosen = null;
        while (candidates.length) {
          const command = candidates.shift();
          if (!preconditionAllows(engine, command)) continue;
          const generated = paramsFor(engine, engine.describeCommand(command.id), random,
            `${seed.toString(16)}-${index}`);
          if (generated.skip) {
            if (!CONTEXT_COMMANDS.includes(command.id)) recordSkip(skipped, command.id, generated.skip);
            continue;
          }
          chosen = { command, params: generated.params, setup: generated.setup ?? [] };
          break;
        }
        assert.ok(chosen, `${scenario}/step-${index}: no command had generatable params`);
        const { command, params, setup } = chosen;
        for (const [setupIndex, action] of setup.entries()) {
          executeChecked(engine, action.id, action.params, {},
            `${scenario}/step-${index}/setup-${setupIndex}/${action.id}`);
          steps.push([action.id, action.params, {}]);
        }
        const context = command.id === 'uv.project_from_view' ? { editor: 'UV' }
          : command.id === 'object.origin_set' ? { cursor: [1.25, -0.75, 0.5] } : {};
        executeChecked(engine, command.id, params, context,
          `${scenario}/step-${index}/${command.id}/${JSON.stringify(params)}`);
        steps.push([command.id, params, context]);
        if (CONTEXT_COMMANDS.includes(command.id)) exercisedContextCommands.add(command.id);
        assert.ok(invariantDigest(engine, `${scenario}/step-${index}`));
      }

      const final = invariantDigest(engine, `${scenario}/final`);
      assert.equal(engine.undoStack.length, engine._fuzzSnapshots.length - 1,
        `${scenario}: history retains every document change within the configured budget`);
      if (engine.lastCommand) {
        observeStep(engine, () => engine.redoLast(), `${scenario}/redoLast`);
        assert.equal(invariantDigest(engine, `${scenario}/redoLast`), final,
          `${scenario}: redoLast with original params and context preserves the state`);
      }
      let undoIndex = engine._fuzzSnapshots.length - 1;
      while (observeStep(engine, () => engine.undo(), `${scenario}/undo-${undoIndex}`)) {
        undoIndex--;
        assert.equal(engine.saveDesign(), engine._fuzzSnapshots[undoIndex],
          `${scenario}: undo matches state after command ${undoIndex}`);
        invariantDigest(engine, `${scenario}/undo-${engine.undoStack.length}`);
      }
      assert.equal(undoIndex, 0, `${scenario}: entire command sequence remained undoable`);
      assert.equal(hash(engine.saveDesign()), initial, `${scenario}: undo restores the exact initial digest`);
      while (observeStep(engine, () => engine.redo(), `${scenario}/redo-${engine.redoStack.length}`)) {
        invariantDigest(engine, `${scenario}/redo-${engine.redoStack.length}`);
      }
      assert.equal(hash(engine.saveDesign()), final, `${scenario}: redo restores the exact final digest`);
    }
  }

  assert.deepEqual([...exercisedContextCommands].sort(), [...CONTEXT_COMMANDS].sort(),
    'every context-dependent Forma command executes in the seeded undo/redo fuzz');

  const listed = [...skipped].sort(([a], [b]) => a.localeCompare(b)).map(([id, reason]) => `${id}: ${reason}`);
  if (listed.length) console.info(`Forma fuzz skipped commands (schema/context limits):\n${listed.join('\n')}`);
});

test('Forma redoLast reuses the original operator context', () => {
  const engine = new FormaEngine({ objects: [{ name: 'Cube', mesh: cube() }],
    collections: [{ name: 'Collection' }], active: 'Cube', selected: ['Cube'] });
  engine.execute('object.origin_set', { type: 'ORIGIN_CURSOR', center: 'MEDIAN' }, { cursor: [3, -2, 1] });
  const expected = engine.saveDesign();
  engine.redoLast();
  assert.equal(engine.saveDesign(), expected);
});

test('Forma history stores persistent object edits made with an object-list splice', () => {
  const engine = new FormaEngine({ objects: [
    { name: 'A', mesh: cube() }, { name: 'B', location: [3, 0, 0], mesh: cube() },
  ], active: 'A', selected: ['A', 'B'] });
  const before = engine.saveDesign();
  engine.execute('object.join');
  const after = engine.saveDesign();
  assert.notEqual(after, before);
  assert.equal(engine.undo(), true);
  assert.equal(engine.saveDesign(), before);
  assert.equal(engine.redo(), true);
  assert.equal(engine.saveDesign(), after);
});

test('edge collapse does not serialize a selection for an edge whose endpoints merged', () => {
  const mesh = fromEdit(cube());
  mesh.selection.edges.add(mesh.indexMap.edges[0]);
  const collapsed = edgeCollapse(mesh);
  assert.doesNotThrow(() => fromEdit(toEdit(collapsed)));
});

test('edge collapse drops a face that folds onto repeated nonconsecutive vertices', () => {
  const mesh = fromEdit(cube());
  mesh.selection.edges = new Set([0, 3, 6, 10].map(index => mesh.indexMap.edges[index]));
  const collapsed = edgeCollapse(mesh);
  assert.doesNotThrow(() => fromEdit(toEdit(collapsed)));
});

test('edge rotation skips a shared edge that would create duplicate face vertices', () => {
  const mesh = fromEdit({ verts: [[0, 0, 0], [1, 0, 0], [0, 1, 0]], edges: [],
    faces: [[0, 1, 2], [1, 0, 2]] });
  mesh.selection.edges.add(mesh.edgeBetween(mesh.indexMap.verts[0], mesh.indexMap.verts[1]));
  const before = toEdit(mesh);
  assert.deepEqual(toEdit(edgeRotate(mesh)), before);
});

test('dissolve skips a pinched region boundary instead of creating a repeated-vertex face', () => {
  const mesh = fromEdit({ verts: [[0, 2, 0], [1, 1, 0], [2, 1, 0], [3, 1, 0], [4, 2, 0], [5, 1, 0]],
    edges: [], faces: [[0, 4, 1], [4, 0, 3, 5, 2], [3, 1, 4]] });
  mesh.selection.faces = new Set(mesh.faces.keys());
  assert.doesNotThrow(() => dissolveFaces(mesh));
});

test('offset edge loop slide inserts a shared offset vertex only once per face', () => {
  const mesh = fromEdit(grid({ x_subdivisions: 2, y_subdivisions: 2, size: 2 }));
  mesh.selection.edges = new Set([mesh.indexMap.edges[1], mesh.indexMap.edges[6]]);
  const result = offsetEdgeLoopsSlide(mesh, { factor: -1 });
  assert.doesNotThrow(() => fromEdit(toEdit(result)));
});

test('edge split ignores selected edges removed by an earlier selected-edge split', () => {
  const mesh = fromEdit(cube());
  mesh.selection.edges = new Set([mesh.indexMap.edges[0], mesh.indexMap.edges[3]]);
  const result = edgeSplit(mesh, { type: 'EDGE' });
  assert.ok([...result.selection.edges].every(edge => result.edges.has(edge)));
  assert.doesNotThrow(() => fromEdit(toEdit(result)));
});

test('subdivide expands adjacent ngons along split edges without treating them as quads', () => {
  const mesh = new Mesh();
  const points = [[-1, -1, 0], [0, -1, 0], [0, 1, 0], [-1, 1, 0],
    [1, -1, 0], [2, -1, 0], [2, 1, 0]];
  const vertices = points.map(point => mesh.addVert(point));
  const quad = mesh.addFace([vertices[0], vertices[1], vertices[2], vertices[3]]);
  mesh.addFace([vertices[1], vertices[4], vertices[5], vertices[6], vertices[2]]);
  mesh.selection.faces.add(quad);

  const result = subdivideMesh(mesh, { cuts: 1 });

  assert.ok([...result.faces.values()].some(cycle => cycle.length === 6));
  for (const cycle of result.faces.values()) assert.equal(new Set(cycle).size, cycle.length);
});

test('symmetrize skips incomplete UV loops when copying clipped faces', () => {
  const mesh = new Mesh();
  const vertices = [[-1, 0, 0], [1, 0, 0], [1, 1, 0], [-1, 1, 0]].map(point => mesh.addVert(point));
  const face = mesh.addFace(vertices);
  mesh.uvLayers.set('UVMap', new Map([[face, [[0, 0], null, [1, 1], [0, 1]]]]));
  mesh.activeUVLayer = 'UVMap';

  const result = symmetrizeMesh(mesh, { direction: 'NEGATIVE_X', threshold: 0 });

  assert.ok(result.faces.size > 0);
  assert.equal(result.uvLayers.get('UVMap').size, 0);
});

test('Forma schemas describe enum choices, vectors, and operator-specific numeric ranges', () => {
  const engine = new FormaEngine();
  const parameter = (id, name) => engine.describeCommand(id).params.find(item => item.id === name);
  const choices = (id, name) => parameter(id, name).enumItems.map(item => item.id);
  const bounds = (id, name) => {
    const { hardMin, hardMax } = parameter(id, name);
    return [hardMin, hardMax];
  };
  assert.deepEqual(choices('mesh.bridge_edge_loops', 'type'), ['SINGLE']);
  assert.deepEqual(bounds('mesh.bridge_edge_loops', 'number_cuts'), [0, 0]);
  assert.deepEqual(choices('object.origin_set', 'type'),
    ['ORIGIN_GEOMETRY', 'GEOMETRY_ORIGIN', 'ORIGIN_CURSOR', 'ORIGIN_CENTER_OF_MASS', 'ORIGIN_CENTER_OF_VOLUME']);
  assert.deepEqual(choices('object.origin_set', 'center'), ['MEDIAN', 'BOUNDS']);
  assert.deepEqual(choices('mesh.separate', 'type'), ['SELECTED', 'LOOSE']);
  const axis = parameter('mesh.spin', 'axis');
  assert.equal(axis.type, 'vector');
  assert.equal(axis.size, 3);
  const [profileMin, profileMax] = bounds('mesh.bevel', 'profile');
  assert.equal(profileMin, 0.5);
  assert.ok(profileMax > profileMin && profileMax < 1);
  assert.deepEqual(bounds('mesh.subdivide', 'smoothness'), [0, 1000]);
  assert.deepEqual(bounds('mesh.average_normals', 'weight'), [1, 100]);
  assert.deepEqual(bounds('uv.minimize_stretch', 'blend'), [0, 1]);
  assert.ok(parameter('uv.sphere_project', 'radius').hardMin > 0);
  assert.equal(parameter('mesh.select_nth', 'skip').type, 'integer');
  assert.equal(parameter('mesh.select_nth', 'skip').hardMin, 1);
  assert.equal(parameter('mesh.select_nth', 'nth').hardMin, 1);
  assert.equal(parameter('mesh.select_nth', 'offset').type, 'integer');
  assert.deepEqual(parameter('object.shape_key_mirror', 'use_topology').allowedValues, [false]);
  assert.deepEqual(choices('uv.lightmap_pack', 'PREF_CONTEXT'), ['ALL_FACES', 'SEL_FACES']);
  assert.deepEqual(choices('mesh.poke', 'center_mode'), ['MEDIAN_WEIGHTED', 'BOUNDS']);
});

test('each object release operator survives seeded undo, redo and repeat from its Blender context', async () => {
  const { fixture, objectCase } = await import('./helpers/forma-object-release.mjs');
  const random = randomFor(0x5b3);
  for (const [name, c] of Object.entries(fixture.cases)) {
    const engine = objectCase(c);
    const snapshots = [engine.saveDesign()];
    for (let i = 0; i < 3; i++) {
      const step = (action, label) => observeStep(engine, action, `${name}/${i}/${label}`);
      step(() => engine.execute('object.' + name, c.params, c.context), 'execute');
      snapshots.push(engine.saveDesign());
      if (random() < .5) step(() => engine.redoLast(), 'redoLast');
      assert.equal(engine.saveDesign(), snapshots.at(-1), name);
      const restored = new FormaEngine();
      restored.loadDesign(engine.saveDesign());
      assert.equal(restored.saveDesign(), engine.saveDesign(), name + ' save/load');
      assert.doesNotThrow(() => restored.meshes(), name + ' evaluated meshes');
      // Undo before repeating mode-sensitive operators (and destructive operators
      // whose input no longer exists), with a seeded number of redo cycles.
      assert.ok(step(() => engine.undo(), 'undo'), name);
      assert.equal(engine.saveDesign(), snapshots[0], name);
      for (let j = Math.floor(random() * 4); j > 0; j--) {
        assert.ok(step(() => engine.redo(), 'redo'), name);
        assert.equal(engine.saveDesign(), snapshots.at(-1), name);
        assert.ok(step(() => engine.undo(), 'undo after redo'), name);
        assert.equal(engine.saveDesign(), snapshots[0], name);
      }
    }
  }
});
