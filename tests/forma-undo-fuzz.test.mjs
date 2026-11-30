import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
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
const STEPS = LONG_STEPS || (process.env.FORMA_FUZZ_LONG ? 36 : 12);
const SEEDS = [0x4f524d41, 0x5eedc0de, 0x13579bdf];
const HISTORY_BUDGET = 256 * 1024 * 1024;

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
  const key = mesh.shapeKeys[1];
  const first = mesh.indexMap.verts[0];
  key.coordinates.get(first)[2] += 0.125;
  key.value = 0.25;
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
            activeMaterialIndex: 1, modifiers: [{ type: 'MESH_DEFORM', name: 'Cage Deform', object: 'Cage',
              precision: 2, is_bound: false, bind_data: null }] },
          { name: 'Cage', collections: ['Details'], mesh: cage, materialSlots: [trim], activeMaterialIndex: 0 },
        ], active: 'Character', selected: ['Character'], mode: 'OBJECT' },
    },
  ];
}

const INTEGER_PARAMETER = /(^|[._])(active_face|edge|frame|index|iterations|major_segments|minor_segments|number|number_cuts|pref_pack_quality|quality|random_seed|repeat|ring_count|seed|segments|skip|span|steps|subdivisions|vertices|x_subdivisions|y_subdivisions)([._]|$)/i;

function perturbNumber(random, parameter) {
  const { default: value, range } = parameter;
  let low = range?.min ?? -Infinity, high = range?.max ?? Infinity;
  let result;
  const integer = parameter.type === 'integer' || INTEGER_PARAMETER.test(parameter.id);
  if (integer) {
    const radius = parameter.id.toLowerCase().includes('seed') ? 3 : 1;
    result = value + Math.floor(random() * (radius * 2 + 1)) - radius;
  } else {
    const scale = Math.max(Math.abs(value), 0.1);
    result = value + (random() * 2 - 1) * Math.min(scale * 0.1, 0.2);
  }
  if (Number.isFinite(low)) result = Math.max(low, result);
  if (Number.isFinite(high)) result = Math.min(high, result);
  if (integer) result = Math.round(result);
  if (range?.minExclusive && result <= low) result = low === 0 ? Number.MIN_VALUE : low + Number.EPSILON;
  return result;
}

function visibleObjects(engine) { return engine.state.objects.filter(object => !object.hidden); }
function activeObject(engine) { return engine.state.objects.find(object => object.name === engine.state.active); }
function shapeKeysOf(object) {
  return object?.mesh?.shapeKeys ?? object?.mesh?.shape_keys ?? object?.mesh?.keyBlocks ?? [];
}
function modifierFor(object, random) { return choose(random, object?.modifiers ?? []); }

function paramsFor(engine, command, random, serial) {
  const object = activeObject(engine);
  const schema = command.params;
  const params = Object.fromEntries(schema.map(parameter => [parameter.id, structuredClone(parameter.default)]));
  for (const parameter of schema) {
    if (parameter.type === 'enum') {
      if (!parameter.enumItems.length) return { skip: `enum ${parameter.id} has no items` };
      params[parameter.id] = choose(random, parameter.enumItems);
    } else if (parameter.type === 'number' || parameter.type === 'integer') {
      params[parameter.id] = perturbNumber(random, parameter);
    } else if (parameter.type === 'boolean') {
      params[parameter.id] = random() < 0.5;
    } else if (parameter.type === 'vector3') {
      params[parameter.id] = parameter.default.map(value => value + (random() * 2 - 1) * 0.08);
    } else if (parameter.type === 'array') {
      params[parameter.id] = structuredClone(parameter.default);
    } else if (parameter.type === 'string' && ['name', 'new_collection_name'].includes(parameter.id)) {
      params[parameter.id] = `Fuzz${serial}`;
    } else if (parameter.type === 'object') {
      params[parameter.id] = {};
    }
  }

  const collections = engine.state.collections;
  if ('collection_index' in params && !collections.length) return { skip: 'document has no collections' };
  if ('collection_index' in params) params.collection_index = Math.floor(random() * collections.length);
  if ('collection' in params) params.collection = choose(random, collections).name;
  if ('parent' in params && collections.length && random() < 0.5) params.parent = choose(random, collections).name;
  if ('name' in params && command.id === 'object.select_set') {
    params.name = choose(random, visibleObjects(engine)).name;
  }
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
      const properties = Object.keys(item).filter(key => key !== 'type' && key !== 'name' &&
        key !== 'is_bound' && key !== 'bind_data');
      if (!properties.length) return { skip: 'active modifier has no editable property' };
      params.property = choose(random, properties);
      params.value = structuredClone(item[params.property]);
    }
    if (command.id === 'object.modifier_toggle') params.show_viewport = !item.show_viewport;
    if (command.id === 'object.meshdeform_bind' && (item.type !== 'MESH_DEFORM' ||
      !engine.state.objects.some(candidate => candidate.name === item.object))) {
      return { skip: 'Mesh Deform modifier has no cage object' };
    }
  }
  if (command.id === 'object.shape_key_set_property') {
    const keys = shapeKeysOf(object);
    if (!keys.length) return { skip: 'active object has no shape keys' };
    params.index = Math.min(object.mesh.active_shape_key_index ?? object.mesh.activeShapeKeyIndex ?? 0, keys.length - 1);
    const key = keys[params.index];
    switch (params.property) {
      case 'relative_key': params.value = choose(random, keys).name; break;
      case 'vertex_group': params.value = choose(random, ['', ...(object.mesh.vertexGroups ?? []).map(group => group.name)]); break;
      case 'mute': params.value = !key.mute; break;
      case 'interpolation': params.value = choose(random, ['KEY_LINEAR', 'KEY_CARDINAL', 'KEY_CATMULL_ROM', 'KEY_BSPLINE']); break;
      default: params.value = perturbNumber(random, { default: key[params.property] ?? 0, range: { min: null, max: null } });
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
    return { skip: 'endpoint parameters are absent from describeCommand' };
  }
  if (command.id === 'mesh.loopcut_slide') {
    const edges = fromEdit(object.mesh).edges;
    if (!edges.size) return { skip: 'active mesh has no edges' };
    params.edge = Math.floor(random() * edges.size);
    params['MESH_OT_loopcut.number_cuts'] = 1;
  }
  if (command.id === 'uv.follow_active_quads') {
    const mesh = fromEdit(object.mesh);
    const layer = mesh.uvLayers.get(mesh.activeUVLayer);
    const candidates = [...mesh.faces].map(([id], index) => ({ id, index }))
      .filter(({ id }) => mesh.faces.get(id)?.length === 4 && layer?.get(id)?.length === 4);
    if (!candidates.length) return { skip: 'active mesh has no UV-mapped quad face' };
    params.active_face = choose(random, candidates).index;
  }
  if (command.id === 'mesh.subdivide') {
    const mesh = fromEdit(object.mesh);
    if ([...mesh.selection.faces].some(face => mesh.faces.get(face)?.length > 4)) {
      return { skip: 'engine documents selected n-gons as unsupported for subdivision' };
    }
  }
  if (command.id === 'mesh.bridge_edge_loops') return { skip: 'requires two matching selected boundary loops' };
  if (command.id === 'mesh.spin') {
    params.axis = [random() * 0.2, random() * 0.2, 1];
    params.steps = 1 + Math.floor(random() * 3);
  }
  if (command.id === 'object.meshdeform_unbind' && object?.modifiers?.find(item => item.name === params.modifier)?.type !== 'MESH_DEFORM') {
    return { skip: 'active modifier is not Mesh Deform' };
  }
  if (command.id === 'object.shape_key_move' && shapeKeysOf(object).length < 2) {
    return { skip: 'active object has no movable shape key' };
  }
  if (command.id === 'object.shape_key_remove' || command.id === 'object.shape_key_clear') {
    if (!shapeKeysOf(object).length) return { skip: 'active object has no shape keys' };
  }
  return { params };
}

function recordSkip(skipped, id, reason) {
  skipped.set(id, reason);
}

function executeChecked(engine, id, params, context, label) {
  assert.doesNotThrow(() => engine.execute(id, params, context), `${label}: ${id} ${JSON.stringify(params)}`);
  assert.ok(engine.historyMemoryBytes <= engine.historyBudgetBytes,
    `${label}: history ${engine.historyMemoryBytes} exceeds ${engine.historyBudgetBytes}`);
  const editOverlay = engine.editOverlay();
  assert.ok(editOverlay === null || (Array.isArray(editOverlay.vertices) && Array.isArray(editOverlay.edges) &&
    Array.isArray(editOverlay.faces)), `${label}: editOverlay shape`);
  assert.doesNotThrow(() => engine.meshes(), `${label}: meshes()`);
  const saved = engine.saveDesign();
  engine._fuzzSnapshots?.push(saved);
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
  recordSkip(skipped, 'mesh.shortest_path_pick', 'describeCommand omits its required path endpoints');
  recordSkip(skipped, 'mesh.shortest_path_select', 'describeCommand omits its required path endpoints');
  recordSkip(skipped, 'mesh.bridge_edge_loops', 'requires two matching selected boundary loops');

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
        if (engine.state.mode !== wantedMode) {
          executeChecked(engine, 'object.mode_set', { mode: wantedMode }, {}, `${scenario}/mode-${wantedMode}`);
          steps.push(['object.mode_set', { mode: wantedMode }, {}]);
        }
        if (!hasActiveObject(engine)) {
          if (engine.state.mode === 'EDIT') {
            executeChecked(engine, 'object.mode_set', { mode: 'OBJECT' }, {}, `${scenario}/recover-object-mode`);
            steps.push(['object.mode_set', { mode: 'OBJECT' }, {}]);
          }
          executeChecked(engine, 'mesh.primitive_cube_add', { location: [0, 0, 0], rotation: [0, 0, 0], size: 0.5 }, {}, `${scenario}/recover-active`);
          steps.push(['mesh.primitive_cube_add', { location: [0, 0, 0], rotation: [0, 0, 0], size: 0.5 }, {}]);
          if (wantedMode === 'EDIT') {
            executeChecked(engine, 'object.mode_set', { mode: 'EDIT' }, {}, `${scenario}/recover-edit-mode`);
            steps.push(['object.mode_set', { mode: 'EDIT' }, {}]);
          }
        }
        randomSelection(engine, random, `${scenario}/selection-${index}`);
        const eligible = catalogSource.filter(command => {
          const modes = Array.isArray(command.mode) ? command.mode : [command.mode];
          return modes.includes('ANY') || modes.includes(engine.state.mode);
        });
        const candidates = eligible.slice();
        let chosen = null;
        while (candidates.length) {
          const command = candidates.splice(Math.floor(random() * candidates.length), 1)[0];
          if (!preconditionAllows(engine, command)) continue;
          const generated = paramsFor(engine, engine.describeCommand(command.id), random,
            `${seed.toString(16)}-${index}`);
          if (generated.skip) {
            recordSkip(skipped, command.id, generated.skip);
            continue;
          }
          chosen = { command, params: generated.params };
          break;
        }
        assert.ok(chosen, `${scenario}/step-${index}: no command had generatable params`);
        const { command, params } = chosen;
        const context = command.id === 'uv.project_from_view' ? { editor: 'UV' }
          : command.id === 'object.origin_set' ? { cursor: [1.25, -0.75, 0.5] } : {};
        executeChecked(engine, command.id, params, context,
          `${scenario}/step-${index}/${command.id}/${JSON.stringify(params)}`);
        steps.push([command.id, params, context]);
        assert.ok(invariantDigest(engine, `${scenario}/step-${index}`));
      }

      const final = invariantDigest(engine, `${scenario}/final`);
      assert.equal(engine.undoStack.length, engine._fuzzSnapshots.length - 1,
        `${scenario}: history retains every command within the configured budget (${engine.undoStack.length} entries, ${engine._fuzzSnapshots.length - 1} states)`);
      if (engine.lastCommand) {
        engine.redoLast();
        assert.equal(invariantDigest(engine, `${scenario}/redoLast`), final,
          `${scenario}: redoLast with original params and context preserves the state`);
      }
      let undoIndex = engine._fuzzSnapshots.length - 1;
      while (engine.undo()) {
        undoIndex--;
        assert.equal(engine.saveDesign(), engine._fuzzSnapshots[undoIndex],
          `${scenario}: undo matches state after command ${undoIndex}`);
        invariantDigest(engine, `${scenario}/undo-${engine.undoStack.length}`);
      }
      assert.equal(undoIndex, 0, `${scenario}: entire command sequence remained undoable`);
      assert.equal(hash(engine.saveDesign()), initial, `${scenario}: undo restores the exact initial digest`);
      while (engine.redo()) invariantDigest(engine, `${scenario}/redo-${engine.redoStack.length}`);
      assert.equal(hash(engine.saveDesign()), final, `${scenario}: redo restores the exact final digest`);
    }
  }

  const listed = [...skipped].sort(([a], [b]) => a.localeCompare(b)).map(([id, reason]) => `${id}: ${reason}`);
  assert.ok(listed.length > 0, 'un-generatable commands are collected and listed');
  console.info(`Forma fuzz skipped commands (schema/context limits):\n${listed.join('\n')}`);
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
  const bridgeType = parameter('mesh.bridge_edge_loops', 'type');
  assert.deepEqual(bridgeType.enumItems, ['SINGLE']);
  assert.equal(parameter('mesh.bridge_edge_loops', 'number_cuts').range.min, 0);
  assert.equal(parameter('mesh.bridge_edge_loops', 'number_cuts').range.max, 0);
  assert.deepEqual(parameter('object.origin_set', 'type').enumItems,
    ['ORIGIN_GEOMETRY', 'GEOMETRY_ORIGIN', 'ORIGIN_CURSOR']);
  assert.deepEqual(parameter('object.origin_set', 'center').enumItems, ['MEDIAN', 'BOUNDS']);
  assert.deepEqual(parameter('mesh.separate', 'type').enumItems, ['SELECTED', 'LOOSE']);
  assert.equal(parameter('mesh.spin', 'axis').type, 'vector3');
  assert.deepEqual(parameter('mesh.bevel', 'profile').range, { min: 0.5, max: 1 });
  assert.deepEqual(parameter('mesh.subdivide', 'smoothness').range, { min: 0, max: 1 });
  assert.deepEqual(parameter('mesh.average_normals', 'weight').range, { min: 1, max: 100 });
  assert.deepEqual(parameter('uv.minimize_stretch', 'blend').range, { min: 0, max: 1 });
  assert.equal(parameter('uv.sphere_project', 'radius').range.minExclusive, true);
  assert.equal(parameter('mesh.select_nth', 'skip').type, 'integer');
  assert.equal(parameter('mesh.select_nth', 'skip').range.min, 0);
  assert.equal(parameter('mesh.select_nth', 'nth').range.min, 1);
  assert.equal(parameter('mesh.select_nth', 'offset').type, 'integer');
  assert.deepEqual(parameter('object.shape_key_mirror', 'use_topology').enumItems, [false]);
  assert.deepEqual(parameter('uv.lightmap_pack', 'PREF_CONTEXT').enumItems, ['ALL_FACES', 'SEL_FACES']);
  assert.deepEqual(parameter('mesh.poke', 'center_mode').enumItems, ['MEDIAN_WEIGHTED', 'BOUNDS']);
});
