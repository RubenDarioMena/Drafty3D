import test from 'node:test';
import assert from 'node:assert/strict';
import { FormaEngine, FormaLibrary, FormaView, MemoryStorageAdapter, formaCommands } from '../learn/src/forma/index.js';
import { cube } from '../learn/src/primitives.js';
import { commandEngine } from './helpers/forma-command-engine.mjs';

function scene(config) {
  return new FormaEngine({
    objects: [{ name: 'A', mesh: cube(), collections: ['Main'] },
      { name: 'B', mesh: cube(), location: [8, 0, 0], collections: ['Main'] }],
    collections: [{ name: 'Main' }], active: 'A', selected: ['A'],
  }, config);
}

function eventLog(engine) {
  const events = [];
  engine.onChange(event => events.push({ event, snapshot: event.engine.snapshot() }));
  return (type, areas, action) => {
    const revision = engine.snapshot().revision, start = events.length;
    const result = action();
    assert.equal(events.length - start, type ? 1 : 0, type ?? 'unchanged operation');
    assert.equal(engine.snapshot().revision, revision + (type ? 1 : 0));
    if (type) {
      const { event, snapshot } = events.at(-1);
      assert.deepEqual(event, { type, changes: new Set(areas), engine, revision: revision + 1 });
      assert.equal(snapshot, engine.snapshot(), 'listeners see the completed snapshot');
    }
    return result;
  };
}

test('snapshot is frozen and contains only UI state, including the adjust operation', () => {
  const engine = scene();
  const initial = engine.snapshot();
  assert.deepEqual(initial, {
    revision: 0, mode: 'OBJECT', selectMode: 'VERT', units: 'm', active: 'A', selected: ['A'],
    objects: [
      { name: 'A', type: 'MESH', visible: true, collections: ['Main'], modifierCount: 0, modifiers: [], materialSlots: [] },
      { name: 'B', type: 'MESH', visible: true, collections: ['Main'], modifierCount: 0, modifiers: [], materialSlots: [] },
    ],
    materials: [], edit: null,
    history: { canUndo: false, canRedo: false, undoLabel: null, redoLabel: null, lastCommand: null },
    cursor: [0, 0, 0], transform: null,
  });
  const check = eventLog(engine);
  const params = { value: [1, 0, 0] };
  check('execute', ['transform', 'history'], () => engine.execute('transform.translate', params));
  params.value[0] = 99;
  const snapshot = engine.snapshot();
  const last = snapshot.history.lastCommand;
  assert.deepEqual(last.params.value, [1, 0, 0]);
  assert.equal(last.id, 'transform.translate');
  assert.equal(last.label, engine.describeCommand(last.id).label);
  assert.equal(snapshot.history.undoLabel, last.label);
  assert.throws(() => { snapshot.objects[0].name = 'Other'; }, TypeError);
  assert.throws(() => snapshot.selected.push('B'), TypeError);
  assert.throws(() => { snapshot.objects[0].collections[0] = 'Other'; }, TypeError);
  assert.throws(() => { snapshot.cursor[0] = 3; }, TypeError);
  assert.throws(() => { last.params.value[0] = 3; }, TypeError);
  assert.throws(() => { snapshot.history.canUndo = false; }, TypeError);
  check('redoLast', ['transform', 'history'], () => engine.redoLast({ ...last.params, value: [2, 0, 0] }));
  assert.deepEqual(engine.meshes()[0].location, [2, 0, 0]);
  assert.deepEqual(last.params.value, [1, 0, 0]);
  check(null, [], () => engine.redoLast());
  check('undo', ['transform', 'history'], () => engine.undo());
  assert.equal(engine.snapshot().history.redoLabel, last.label);
  assert.equal(engine.snapshot().history.undoLabel, null);
  check(null, [], () => assert.equal(engine.undo(), false));
  check('redo', ['transform', 'history'], () => engine.redo());
  check(null, [], () => assert.equal(engine.redo(), false));

  check('mode', ['selection', 'mode', 'history'], () => engine.execute('object.mode_set', { mode: 'EDIT' }));
  assert.deepEqual(engine.snapshot().edit,
    { verts: 8, edges: 12, faces: 6, selectedVerts: 8, selectedEdges: 12, selectedFaces: 6 });
  assert.ok(Object.isFrozen(engine.snapshot().edit));
  check('mode', ['mode', 'history'], () => engine.execute('mesh.select_mode', { type: 'EDGE' }));
  check(null, [], () => engine.execute('mesh.select_mode', { type: 'EDGE' }));
  assert.equal(initial.revision, 0);
  assert.equal(initial.mode, 'OBJECT');
});

test('selection entry points report one completed selection and skip repeated selections', () => {
  const engine = scene();
  const view = engine.createView({ width: 200, height: 200, projection: 'ORTHO', orthoScale: 6 });
  view.setView('TOP');
  const check = eventLog(engine);
  const select = action => check('select', ['selection', 'history'], action);
  for (const action of [
    () => engine.pick([100, 100]),
    () => engine.selectBox([50, 50, 150, 150], { xray: true }),
    () => engine.selectCircle([100, 100], 50, { xray: true }),
    () => engine.selectLasso([[50, 50], [150, 50], [150, 150], [50, 150]], { xray: true }),
    () => engine.selectAll(),
  ]) {
    select(() => engine.selectAll('DESELECT'));
    select(action);
    assert.ok(engine.snapshot().selected.includes('A'));
    check(null, [], action);
  }
  let called = 0;
  const stop = engine.onChange(({ changes }) => {
    changes.clear();
    throw new Error('listener failure');
  });
  const stopCounting = engine.onChange(({ changes }) => {
    called += Number(changes.has('selection'));
  });
  select(() => engine.selectAll('DESELECT'));
  stop();
  stopCounting();
  select(() => engine.selectAll());
  assert.equal(called, 1);
});

test('view events never affect history and repeated operations stay quiet', () => {
  const engine = scene();
  const check = eventLog(engine);
  const change = action => check('view', ['view'], action);
  const view = change(() => engine.createView({ width: 200, height: 200 }));
  change(() => view.setView('TOP'));
  change(() => view.orbit(4, -5));
  change(() => view.pan(5, 10));
  change(() => view.dolly(0.5));
  change(() => view.setProjection('ORTHO'));
  change(() => view.updateViewport(250, 200, 2));
  check(null, [], () => view.updateViewport(250, 200, 2));
  check(null, [], () => view.setProjection('ORTHO'));
  change(() => engine.viewAll());
  check(null, [], () => engine.viewAll());
  change(() => engine.viewSelected());
  const external = new FormaView();
  change(() => engine.viewSelected(external));
  check(null, [], () => engine.viewSelected(external));
  assert.equal(engine.snapshot().history.canUndo, false);
  assert.equal(engine.snapshot().history.lastCommand, null);
});

test('transform previews, numeric input, confirmation and cancellation each publish one settled event', () => {
  const engine = scene();
  const view = engine.createView({ width: 200, height: 200, projection: 'ORTHO', orthoScale: 10 });
  view.setView('TOP');
  const check = eventLog(engine);
  const change = (areas, action) => check('transform', areas, action);
  const start = () => change(['transform'], () => engine.beginTransform('G', [100, 100], { axis: 'X' }));

  const canceled = start();
  assert.deepEqual(engine.snapshot().transform, { kind: 'G', value: null, constraint: 'X' });
  const preview = change(['transform'], () => canceled.update([120, 100]));
  assert.deepEqual(engine.snapshot().transform, { kind: 'G', value: preview.value, constraint: 'X' });
  check(null, [], () => canceled.update([120, 100]));
  check(null, [], () => assert.equal(canceled.inputNumber(''), false));
  assert.equal(engine.snapshot().history.canUndo, false);
  change(['transform'], () => canceled.cancel());
  assert.deepEqual(engine.meshes()[0].location, [0, 0, 0]);

  const committed = start();
  change(['transform'], () => committed.inputNumber('2'));
  change(['history', 'transform'], () => committed.confirm());
  assert.equal(engine.snapshot().transform, null);
  assert.deepEqual(engine.meshes()[0].location, [2, 0, 0]);
  assert.equal(engine.snapshot().history.lastCommand.id, 'forma.modal_transform');
  check(null, [], () => assert.equal(committed.confirm(), false));

  check('mode', ['mode', 'selection', 'history'], () => engine.execute('object.mode_set', { mode: 'EDIT' }));
  const edit = start();
  change(['geometry', 'transform'], () => edit.inputNumber('3'));
  change(['geometry', 'transform'], () => edit.cancel());
  const unchanged = start();
  change(['transform'], () => unchanged.confirm());
  assert.equal(engine.snapshot().history.lastCommand.id, 'object.mode_set');
});

test('library autosave reacts to committed transforms', async () => {
  let writes = 0;
  const storage = new MemoryStorageAdapter({ onWriteStep(step) {
    if (step === 'beforeWrite') writes++;
  } });
  const library = new FormaLibrary({ storage, autosaveEveryEdits: 100, autosaveIntervalMs: 0 });
  const { id, engine } = await library.create('Transform', scene({ historyLimit: 0, historyBudgetBytes: 0 }));
  const recovery = `forma/recovery/${id}.autosave`;
  const initialWrites = writes;
  engine.createView();
  const preview = engine.beginTransform('G', [0, 0], { axis: 'X' });
  preview.inputNumber('2');
  assert.equal(await library.flushAutosave(id), false);
  assert.equal(writes, initialWrites);
  preview.cancel();
  assert.equal(await library.flushAutosave(id), true);
  assert.equal(writes, initialWrites);
  const committed = engine.beginTransform('G', [0, 0], { axis: 'X' });
  committed.inputNumber('2');
  committed.confirm();
  assert.equal(await library.flushAutosave(id), true);
  const saved = await storage.read(`forma/projects/${id}.forma`);
  assert.deepEqual(JSON.parse(saved).scene.objects[0].location, [2, 0, 0]);
  assert.equal(JSON.parse(await storage.read(recovery)).lastGood, saved);
  await library.close(id);
});

test('load and import report actual document and history changes', () => {
  const engine = scene();
  const check = eventLog(engine);
  const initial = engine.saveDesign();
  check(null, [], () => engine.loadDesign(initial));
  const bytes = new TextEncoder().encode('o Triangle\nv 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n');
  check('import', ['objects', 'geometry', 'selection', 'history'], () => engine.importBytes('obj', bytes));
  assert.equal(engine.snapshot().history.undoLabel, 'Import');
  assert.equal(engine.snapshot().history.lastCommand, null);
  const imported = engine.saveDesign();
  check('load', ['history'], () => engine.loadDesign(imported));
  check('load', ['objects', 'geometry', 'selection'], () => engine.loadDesign(initial));
  const extended = { ...JSON.parse(initial), metadata: { name: 'Extended' }, extension: { value: 1 } };
  const extendedText = JSON.stringify(extended);
  check('load', [], () => engine.loadDesign(extendedText));
  assert.deepEqual(JSON.parse(engine.saveDesign()), extended);
  check(null, [], () => engine.loadDesign(extendedText));
  check(null, [], () => assert.throws(() => engine.loadDesign('not a project')));
  assert.deepEqual(JSON.parse(engine.saveDesign()), extended);
});

test('a collection instance keeps its render arrays until one of its inputs changes', () => {
  const engine = new FormaEngine({
    objects: [{ name: 'Source', mesh: cube(), collections: ['Source Collection'] },
      { name: 'Instance', type: 'EMPTY', mesh: { verts: [], faces: [] }, instanceCollection: 'Source Collection' },
      { name: 'Other', mesh: cube() }],
    collections: [{ name: 'Source Collection' }], active: 'Other', selected: ['Other'],
  });
  const check = eventLog(engine);
  const instance = () => engine.meshes().find(mesh => mesh.name === 'Instance');
  const initial = instance().positions;
  assert.equal(instance().positions, initial);
  check('execute', ['transform', 'history'], () => engine.execute('transform.translate', { value: [1, 0, 0] }));
  assert.equal(instance().positions, initial);
  check('execute', ['selection', 'history'], () => engine.execute('object.select_set', { name: 'Source' }));
  assert.equal(instance().positions, initial);
  check('execute', ['geometry', 'transform', 'history'], () =>
    engine.execute('transform.translate', { value: [1, 0, 0] }));
  assert.notDeepEqual(instance().positions, initial);
});

test('the adjust operation still works with no undo slots', () => {
  const engine = new FormaEngine({ historyLimit: 0 });
  const check = eventLog(engine);
  check('execute', ['geometry', 'objects', 'selection', 'history'], () =>
    engine.execute('mesh.primitive_cube_add', { size: 2 }));
  assert.equal(engine.snapshot().history.canUndo, false);
  assert.equal(engine.snapshot().history.lastCommand.id, 'mesh.primitive_cube_add');
  check('redoLast', ['geometry', 'history'], () => engine.redoLast({ size: 4 }));
  assert.equal(engine.snapshot().objects.length, 1);
  check(null, [], () => engine.redoLast());
});

test('a forced failure after running any command preserves the design, snapshot and history', () => {
  for (const command of formaCommands) {
    const { engine, params } = commandEngine(command);
    const context = command.id === 'uv.project_from_view' ? { editor: 'UV' } : {};
    if (engine.state.mode === 'EDIT') {
      engine.execute('mesh.select_mode', { type: engine.state.selectMode === 'FACE' ? 'VERT' : 'FACE' });
    } else if (engine.state.mode === 'SCULPT') {
      engine.execute('paint.mask_flood_fill', { mode: 'VALUE', value: 1 });
    } else {
      engine.selectAll('DESELECT');
    }
    assert.ok(engine.undo(), command.id);
    const before = engine.saveDesign(), snapshot = engine.snapshot();
    const redo = engine.redoStack.slice(), undo = engine.undoStack.slice();
    const historyBytes = engine.historyMemoryBytes;
    const check = eventLog(engine);
    const original = command.run;
    let ran = false;
    command.run = function (...args) {
      original.apply(this, args);
      ran = true;
      throw new Error('forced failure after the command ran');
    };
    try {
      check(null, [], () => assert.throws(() => engine.execute(command.id, params, context), command.id));
      assert.ok(ran, command.id);
      assert.equal(engine.saveDesign(), before, command.id);
      assert.deepEqual(engine.snapshot(), snapshot, command.id);
      assert.deepEqual(engine.undoStack, undo, command.id);
      assert.deepEqual(engine.redoStack, redo, command.id);
      assert.equal(engine.historyMemoryBytes, historyBytes, command.id);
    } finally {
      command.run = original;
    }
  }
});

test('failed redoLast leaves the applied or undone operation intact', () => {
  for (const undoFirst of [false, true]) {
    const engine = scene();
    engine.execute('object.mode_set', { mode: 'EDIT' });
    if (undoFirst) engine.undo();
    const before = engine.saveDesign(), snapshot = engine.snapshot(), bytes = engine.historyMemoryBytes;
    const check = eventLog(engine);
    check(null, [], () => assert.throws(() => engine.redoLast({ mode: 'invalid' })));
    assert.equal(engine.saveDesign(), before);
    assert.deepEqual(engine.snapshot(), snapshot);
    assert.equal(engine.historyMemoryBytes, bytes);
    check(undoFirst ? 'redo' : 'undo', ['mode', 'selection', 'history'],
      () => assert.ok(undoFirst ? engine.redo() : engine.undo()));
  }
});

test('replaying commands saves identical bytes and preserves arrays for untouched objects', () => {
  function run(engine) {
    engine.execute('object.modifier_add', { type: 'BEVEL' });
    engine.execute('object.mode_set', { mode: 'EDIT' });
    engine.execute('mesh.select_random', { ratio: 0.4, seed: 29, action: 'DESELECT' });
    engine.execute('transform.translate', { value: [1, -0.5, 0.25] });
    engine.redoLast({ value: [2, -0.5, 0.25] });
    engine.undo();
    engine.redo();
    return engine.saveDesign();
  }
  const engine = scene();
  const meshB = () => engine.meshes().find(mesh => mesh.name === 'B');
  const before = meshB();
  const saved = run(engine);
  assert.equal(saved, run(scene()));
  const edited = meshB();
  for (const key of ['positions', 'normals', 'indices']) assert.equal(edited[key], before[key], key);
  engine.loadDesign(saved);
  const after = meshB();
  for (const key of ['positions', 'normals', 'indices']) {
    assert.notEqual(after[key], edited[key], key);
    assert.deepEqual(after[key], edited[key], key);
  }
  const positions = engine.meshes()[0].positions;
  engine.selectAll('DESELECT');
  assert.equal(engine.meshes()[0].positions, positions, 'edit selection preserves render geometry');
});

test('modifier stack changes publish objects and preserve frozen snapshots', () => {
  const engine = scene(), check = eventLog(engine);
  const stack = () => engine.snapshot().objects[0].modifiers;
  const edit = (id, params, areas) => check('execute', [...areas, 'history'], () => engine.execute(id, params));
  edit('object.modifier_add', { type: 'BEVEL', name: 'Edges' }, ['objects', 'geometry']);
  const initial = stack();
  assert.deepEqual(initial, [{ name: 'Edges', type: 'BEVEL', show_viewport: true, show_render: true, active: true }]);
  assert.ok(Object.isFrozen(initial) && Object.isFrozen(initial[0]));
  edit('object.modifier_add', { type: 'SMOOTH', name: 'Smooth' }, ['objects', 'geometry']);
  // As in Blender, a new modifier becomes the active one.
  assert.deepEqual(stack().map(item => item.active), [false, true]);
  edit('object.modifier_set_active', { modifier: 'Edges' }, ['objects']);
  edit('object.modifier_set_active', { modifier: 'Smooth' }, ['objects']);
  edit('object.modifier_move_up', { modifier: 'Smooth' }, ['objects', 'geometry']);
  edit('object.modifier_set_property', { modifier: 'Smooth', property: 'show_render', value: false }, ['objects']);
  edit('object.modifier_toggle', { modifier: 'Smooth', show_viewport: false }, ['objects', 'geometry']);
  assert.deepEqual(stack()[0], { name: 'Smooth', type: 'SMOOTH', active: true, show_viewport: false, show_render: false });
  assert.equal(stack()[1].active, false);
  check('undo', ['objects', 'geometry', 'history'], () => engine.undo());
  assert.equal(stack()[0].show_viewport, true);
  check('undo', ['objects', 'history'], () => engine.undo());
  assert.equal(stack()[0].show_render, true);
  assert.equal(initial[0].active, true);
});

test('modifier_add names new modifiers uniquely and makes them active', () => {
  const engine = scene();
  for (const type of ['BEVEL', 'BEVEL', 'SUBSURF']) engine.execute('object.modifier_add', { type });
  assert.deepEqual(engine.snapshot().objects[0].modifiers.map(item => [item.name, item.active]),
    [['Bevel', false], ['Bevel.001', false], ['Subsurf', true]]);
});

test('material summaries resolve ordered slots and stay immutable across edits', () => {
  const paint = { name: 'Paint', baseColor: [1, 0, 0, 1], metallic: 0.25, roughness: 0.75 };
  const engine = new FormaEngine({ active: 'A', selected: ['A'], materials: [paint], objects: [
    { name: 'A', mesh: cube(), materialSlots: [0, 'Paint', paint, null], activeMaterialIndex: 3 },
  ] });
  const before = engine.snapshot();
  assert.deepEqual(before.materials, [paint]);
  assert.deepEqual(before.objects[0].materialSlots, ['Paint', 'Paint', 'Paint', null]);
  for (const field of [before.materials, before.materials[0], before.materials[0].baseColor, before.objects[0].materialSlots]) {
    assert.ok(Object.isFrozen(field));
  }
  const check = eventLog(engine);
  check('execute', ['objects', 'geometry', 'history'], () => engine.execute('material.new', { name: 'Trim' }));
  assert.deepEqual(engine.snapshot().objects[0].materialSlots, ['Paint', 'Paint', 'Paint', 'Trim']);
  assert.deepEqual(engine.snapshot().materials.map(m => m.name), ['Paint', 'Trim']);
  check('undo', ['objects', 'geometry', 'history'], () => engine.undo());
  assert.deepEqual(engine.snapshot().materials, before.materials);
  assert.deepEqual(engine.snapshot().objects, before.objects);
});
