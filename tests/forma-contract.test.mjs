import test from 'node:test';
import assert from 'node:assert/strict';
import * as forma from '../learn/src/forma/index.js';
import { findCommand } from '../learn/src/forma/commands.js';
import { validateCommandParams } from '../learn/src/forma/command-validation.js';
import { cube } from '../learn/src/primitives.js';
import { diagnose } from '../learn/src/forma-agent/diagnose.js';

const { FormaEngine, FormaCommandError, FormaParameterError, TransformSession, SculptStrokeSession } = forma;
const methods = type => Object.entries(Object.getOwnPropertyDescriptors(type.prototype))
  .filter(([name, descriptor]) => name !== 'constructor' && !name.startsWith('_') && typeof descriptor.value === 'function')
  .map(([name]) => name).sort();

test('Forma section 2 freezes the public exports and methods', () => {
  assert.deepEqual(Object.keys(forma).sort(), [
    'FormaAutosave', 'FormaCommandError', 'FormaEngine', 'FormaLibrary', 'FormaParameterError', 'FormaProjectLibrary',
    'FormaView', 'MASK_ATTRIBUTE', 'MemoryStorageAdapter', 'SCULPT_BRUSHES', 'SCULPT_BRUSH_NAMES', 'SculptStrokeSession',
    'TransformSession', 'gestureView', 'createCapacitorFilesystemAdapter', 'formaCommands',
    'loadCapacitorFilesystemAdapter', 'projectCounts', 'sniffImportFormat', 'viewAll', 'viewSelected',
  ].sort());
  assert.deepEqual(methods(FormaEngine), [
    'beginSculptStroke', 'beginTransform', 'createView', 'describeCommand', 'describeModifier', 'editOverlay', 'evaluatedMesh', 'execute', 'exportBytes', 'importBytes',
    'listCommands', 'loadDesign', 'meshes', 'onChange', 'pick', 'redo', 'redoLast', 'saveDesign',
    'sculptOverlay', 'selectAll', 'selectBox', 'selectCircle', 'selectLasso', 'snapshot', 'undo', 'viewAll', 'viewSelected',
  ].sort());
  assert.deepEqual(methods(TransformSession), ['cancel', 'confirm', 'inputNumber', 'update']);
  assert.deepEqual(methods(SculptStrokeSession), ['add', 'cancel', 'confirm']);
});

test('Forma section 2 exposes snapshot()', () => {
  assert.equal(typeof new FormaEngine().snapshot(), 'object');
});

const paramFields = [
  'id', 'label', 'description', 'type', 'subtype', 'unit', 'default',
  'hardMin', 'hardMax', 'softMin', 'softMax', 'step', 'precision', 'size', 'enumItems', 'hidden',
];
const paramTypes = new Set(['boolean', 'integer', 'number', 'enum', 'enum-flag', 'vector', 'string']);
const enumIds = parameter => parameter.enumItems.map(item => item.id);

test('Forma section 5 describes properties of every available modifier type', () => {
  const engine = new FormaEngine();
  const types = engine.describeCommand('object.modifier_add').params.find(parameter => parameter.id === 'type');
  for (const type of enumIds(types)) {
    const properties = engine.describeModifier(type);
    assert.ok(properties.length > 0, type);
    assert.equal(new Set(properties.map(p => p.id)).size, properties.length, type);
    for (const property of properties) {
      assert.ok(paramFields.every(key => Object.hasOwn(property, key)), type + '.' + property.id);
      assert.ok(paramTypes.has(property.type), type + '.' + property.id);
    }
    properties[0].label = 'Changed by caller';
    assert.notEqual(engine.describeModifier(type)[0].label, properties[0].label);
  }
});

test('Forma section 5 describes every command and supplies valid defaults', () => {
  const engine = new FormaEngine();
  const catalog = engine.listCommands();
  assert.ok(catalog.length > 0);
  assert.equal(new Set(catalog.map(command => command.id)).size, catalog.length);
  for (const command of catalog) {
    assert.deepEqual(engine.describeCommand(command.id), command);
    assert.ok(command.id && command.label && command.category && command.mode);
    assert.equal(command.category, command.id.split('.')[0]);
    assert.equal(typeof command.description, 'string');
    assert.equal(new Set(command.params.map(parameter => parameter.id)).size, command.params.length, command.id);
    for (const parameter of command.params) {
      const name = `${command.id}.${parameter.id}`;
      assert.ok(paramFields.every(key => Object.hasOwn(parameter, key)), name);
      assert.ok(parameter.id && parameter.label && parameter.unit, name);
      assert.equal(typeof parameter.description, 'string', name);
      assert.equal(typeof parameter.hidden, 'boolean', name);
      assert.ok(parameter.subtype === null || typeof parameter.subtype === 'string', name);
      assert.ok(paramTypes.has(parameter.type), name);
      for (const field of ['hardMin', 'hardMax', 'softMin', 'softMax', 'step', 'precision', 'size']) {
        assert.ok(parameter[field] === null || Number.isFinite(parameter[field]), `${name}.${field}`);
      }
      const { hardMin, hardMax, softMin, softMax } = parameter;
      assert.ok((hardMin ?? -Infinity) <= (softMin ?? Infinity) && (softMin ?? -Infinity) <= (softMax ?? Infinity) &&
        (softMax ?? -Infinity) <= (hardMax ?? Infinity), name);
      const choices = enumIds(parameter);
      assert.equal(choices.length, new Set(choices).size, name);
      for (const item of [...parameter.enumItems, ...(parameter.unsupportedEnumItems ?? [])]) {
        assert.equal(typeof item.id, 'string', name);
        assert.ok(item.label, name);
        assert.equal(typeof item.description, 'string', name);
      }
      assert.ok(parameter.unsupportedEnumItems?.every(item => !choices.includes(item.id)) ?? true, name);
      const values = { [parameter.id]: parameter.default };
      assert.deepEqual(validateCommandParams(findCommand(command.id), values, engine.state), values, name);
    }
  }

  const parameter = (id, name) => engine.describeCommand(id).params.find(item => item.id === name);
  const offset = parameter('mesh.bevel', 'offset');
  assert.equal(offset.label, 'Width');
  assert.equal(offset.unit, 'LENGTH');
  assert.ok(offset.step > 0 && offset.precision >= 0);
  assert.equal(parameter('mesh.spin', 'axis').size, 3);
  assert.equal(parameter('mesh.select_mirror', 'axis').type, 'enum-flag');
  const solver = parameter('mesh.intersect_boolean', 'solver');
  assert.deepEqual(enumIds(solver), ['EXACT']);
  assert.ok(solver.unsupportedEnumItems.some(item => item.id === 'FLOAT'));
  assert.equal(parameter('mesh.bridge_edge_loops', 'number_cuts').hardMax, 0);
  assert.deepEqual(enumIds(parameter('mesh.separate', 'type')), ['SELECTED', 'LOOSE']);
});

function engineWithCube(config) {
  return new FormaEngine({ objects: [{ name: 'Cube', mesh: cube() }],
    collections: [{ name: 'Collection' }], selected: ['Cube'], active: 'Cube' }, config);
}

test('object rotation sends a quarter turn in radians through execute and redoLast', () => {
  const engine = new FormaEngine();
  engine.execute('mesh.primitive_cube_add', { size: 1 });
  engine.execute('transform.resize', { value: [2, 4, 6] });
  engine.execute('transform.rotate', { value: Math.PI / 2, orient_axis: 'Y' });
  const size = () => diagnose(engine.evaluatedMesh('Cube')).size.map(Math.round);
  assert.deepEqual(size(), [6, 4, 2]);
  engine.redoLast({ value: Math.PI });
  assert.deepEqual(size(), [2, 4, 6]);
});

test('object resize uses the chosen orientation for both dimensions and spacing', () => {
  for (const [orient_type, positions, rotatedSize] of [
    ['LOCAL', [-2, 6], [6, 4, 2]],
    ['GLOBAL', [-2, 2], [2, 4, 6]],
  ]) {
    const engine = new FormaEngine();
    engine.execute('mesh.primitive_cube_add', { size: 1, location: [-1, 0, 0] });
    engine.execute('mesh.primitive_cube_add', { size: 1, location: [1, 0, 0], rotation: [0, Math.PI / 2, 0] });
    engine.execute('object.select_all', { action: 'SELECT' });
    engine.execute('transform.resize', { value: [2, 4, 6], orient_type });
    assert.deepEqual(engine.meshes().map(({ location }) => Math.round(location[0])), positions, orient_type);
    assert.deepEqual(diagnose(engine.evaluatedMesh('Cube.001')).size.map(Math.round), rotatedSize, orient_type);
  }
});

test('evaluatedMesh exposes dense world-space polygons for any mesh in either mode', () => {
  const engine = engineWithCube();
  const read = () => engine.evaluatedMesh('Cube');
  const counts = mesh => [mesh.positions.length / 3, mesh.faceOffsets.length - 1, mesh.edgePairs.length / 2];
  const base = read();
  assert.equal(base.object, 'Cube');
  assert.ok(base.positions instanceof Float64Array);
  for (const key of ['faceOffsets', 'faceIndices', 'edgePairs']) assert.ok(base[key] instanceof Uint32Array);
  assert.deepEqual(counts(base), [8, 6, 12]);
  assert.deepEqual([...base.faceOffsets], [0, 4, 8, 12, 16, 20, 24]);
  assert.ok([...base.faceIndices, ...base.edgePairs].every(index => index < 8));
  const translation = [2, -3, 4];
  engine.execute('transform.translate', { value: translation });
  assert.deepEqual(read().positions, base.positions.map((value, i) => value + translation[i % 3]));

  engine.execute('object.modifier_add', { type: 'SUBSURF', settings: { levels: 1 } });
  assert.deepEqual(counts(read()), [26, 24, 48]);
  engine.execute('object.modifier_add', { type: 'MIRROR' });
  const mirrored = read();
  assert.ok(mirrored.positions.length > 26 * 3);
  assert.ok(mirrored.faceOffsets.length > 24 + 1);
  engine.execute('object.mode_set', { mode: 'EDIT' });
  const snapshot = engine.snapshot();
  assert.deepEqual(read(), mirrored);
  assert.equal(engine.snapshot().history, snapshot.history);
  assert.equal(engine.snapshot(), snapshot);
  engine.execute('transform.translate', { value: [0, 0, 2] });
  assert.notDeepEqual(read().positions, mirrored.positions);
  engine.execute('object.mode_set', { mode: 'OBJECT' });

  engine.execute('object.empty_add');
  assert.throws(() => engine.evaluatedMesh(engine.snapshot().active), { name: 'RangeError', message: /not a mesh/ });
  assert.throws(() => engine.evaluatedMesh('Missing'), { name: 'RangeError', message: /Unknown Forma object: Missing/ });
  engine.execute('mesh.primitive_plane_add');
  engine.execute('object.mode_set', { mode: 'EDIT' });
  assert.equal(engine.snapshot().active, 'Plane');
  assert.deepEqual(counts(read()), counts(mirrored));
});

test('evaluatedMesh matches welded display bounds and volume, reusing the modifier stage', t => {
  const engine = engineWithCube();
  engine.execute('object.modifier_add', { type: 'SUBSURF', settings: { levels: 1 } });
  engine.execute('transform.rotate', { orient_axis: 'Z', value: 0.3 * Math.PI / 180 });
  engine.execute('transform.resize', { value: [2, 1, 1] });
  engine.execute('transform.translate', { value: [2, 3, 4] });
  const [display] = engine.meshes();
  const storeStage = t.mock.method(engine._modifierEvaluationCache, 'set');
  const topology = diagnose(engine.evaluatedMesh('Cube'));
  assert.equal(storeStage.mock.callCount(), 0);
  const welded = diagnose(display, { transform: {
    location: display.location, rotation: display.rotation.map(value => value * Math.PI / 180), scale: display.scale,
  } });
  assert.equal(topology.verts, welded.verts);
  assert.ok(Math.abs(topology.volume - welded.volume) < 1e-6);
  for (const bound of ['min', 'max']) for (let axis = 0; axis < 3; axis++) {
    assert.ok(Math.abs(topology.bbox[bound][axis] - welded.bbox[bound][axis]) < 1e-6);
  }
});

test('evaluatedMesh keeps loose edges and uses the requested frame', () => {
  const mesh = { verts: [[1, 0, 0], [2, 1, 0]], edges: [[0, 1]], faces: [] };
  const engine = new FormaEngine({ objects: [{ name: 'Wire', mesh, modifiers: [{ type: 'MIRROR' }, { type: 'WAVE' }] }] });
  engine.meshes();
  const first = engine.evaluatedMesh('Wire');
  assert.deepEqual(Array.from(first.edgePairs), [0, 2, 1, 3]);
  assert.deepEqual(first.faceOffsets, Uint32Array.of(0));
  assert.notDeepEqual(engine.evaluatedMesh('Wire', { frame: 5 }).positions, first.positions);
});

test('document units are observable, undoable and persisted with a legacy default', () => {
  const engine = engineWithCube();
  const before = engine.evaluatedMesh('Cube');
  assert.equal(engine.snapshot().units, 'm');
  const descriptor = engine.describeCommand('forma.set_units');
  assert.deepEqual(enumIds(descriptor.params[0]), ['m', 'cm', 'mm']);
  const events = [];
  engine.onChange(event => events.push([event.type, event.changes.has('units')]));
  engine.execute('forma.set_units', { units: 'cm' });
  assert.equal(engine.snapshot().units, 'cm');
  assert.equal(engine.snapshot().history.lastCommand.id, 'forma.set_units');
  assert.ok(engine.undo());
  assert.equal(engine.snapshot().units, 'm');
  assert.ok(engine.redo());
  assert.equal(engine.snapshot().units, 'cm');
  assert.deepEqual(engine.evaluatedMesh('Cube'), before);
  const saved = engine.saveDesign();
  const project = JSON.parse(saved);
  assert.equal(project.scene.units, 'cm');
  const reloaded = new FormaEngine();
  reloaded.loadDesign(saved);
  assert.equal(reloaded.snapshot().units, 'cm');
  assert.equal(reloaded.saveDesign(), saved);
  delete project.scene.units;
  delete project.version;
  engine.loadDesign(JSON.stringify(project));
  assert.equal(engine.snapshot().units, 'm');
  assert.deepEqual(events, [['execute', true], ['undo', true], ['redo', true], ['load', true]]);
});

function readSTL(bytes, triangleCount) {
  assert.ok(bytes instanceof Uint8Array);
  assert.equal(bytes.length, 84 + 50 * triangleCount);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  assert.equal(view.getUint32(80, true), triangleCount);
  return Array.from({ length: triangleCount }, (_, triangle) =>
    Array.from({ length: 12 }, (_, i) => view.getFloat32(84 + triangle * 50 + 4 * i, true)));
}

test('binary STL scales the world mesh to document units and skips invisible and non-mesh objects', () => {
  const engine = new FormaEngine({ objects: [
    { name: 'Cube', mesh: cube(), scale: [-1, 1, 1] },
    { name: 'Hidden', mesh: cube(), hidden: true },
    { name: 'Excluded', mesh: cube(), collection: 'Excluded Collection' },
    { name: 'Non-mesh', type: 'EMPTY', mesh: cube() },
  ], collections: [{ name: 'Excluded Collection', excluded: true }] });
  engine.execute('forma.set_units', { units: 'mm' });
  const bytes = engine.exportBytes('stl');
  const header = new TextDecoder().decode(bytes.subarray(0, 80)).replace(/\0+$/, '');
  assert.equal(header, 'Forma STL units=mm');
  for (const triangle of readSTL(bytes, 12)) {
    const normal = triangle.slice(0, 3);
    const coordinates = triangle.slice(3);
    assert.ok(coordinates.every(value => Math.abs(value) === 1000));
    assert.equal(Math.hypot(...normal), 1);
    for (let i = 0; i < coordinates.length; i += 3) {
      assert.equal(normal.reduce((dot, value, axis) => dot + value * coordinates[i + axis], 0), 1000);
    }
  }
  readSTL(engine.exportBytes('stl', ['Hidden', 'Excluded', 'Non-mesh']), 0);
  assert.equal(engine.evaluatedMesh('Hidden').faceOffsets.length - 1, 6);
  assert.deepEqual(engine.exportBytes('stl', ['Cube']), bytes);
  engine.execute('forma.set_units', { units: 'cm' });
  for (const triangle of readSTL(engine.exportBytes('stl'), 12)) {
    assert.ok(triangle.slice(3).every(value => Math.abs(value) === 100));
  }
});

test('binary STL exports the modifier stack in world space', () => {
  const engine = engineWithCube();
  engine.execute('object.modifier_add', { type: 'SUBSURF', settings: { levels: 1 } });
  engine.execute('transform.translate', { value: [4, 0, 0] });
  for (const triangle of readSTL(engine.exportBytes('stl'), 48)) {
    assert.ok([triangle[3], triangle[6], triangle[9]].every(x => x > 3 && x < 5));
  }
});

test('binary STL triangulates a concave polygon with coherent winding', () => {
  const mesh = { verts: [[0, 0, 0], [2, 0, 0], [2, 2, 0], [1, 0.5, 0], [0, 2, 0]],
    faces: [[0, 1, 2, 3, 4]] };
  const engine = new FormaEngine({ objects: [{ name: 'Concave', mesh, location: [7, 3, 2] }] });
  let area = 0;
  for (const [nx, ny, nz, ax, ay, az, bx, by, bz, cx, cy, cz] of readSTL(engine.exportBytes('stl'), 3)) {
    assert.deepEqual([nx + 0, ny + 0, nz], [0, 0, 1]);
    assert.ok([ax, bx, cx].every(x => x >= 7 && x <= 9));
    assert.deepEqual([az, bz, cz], [2, 2, 2]);
    const doubleArea = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    assert.ok(doubleArea > 0);
    area += doubleArea / 2;
  }
  assert.equal(area, 2.5);
});

function stateOf(engine) {
  return {
    document: engine.saveDesign(), snapshot: engine.snapshot(),
    undo: structuredClone(engine.undoStack), redo: structuredClone(engine.redoStack),
    last: structuredClone(engine.lastCommand), memory: engine.historyMemoryBytes,
  };
}

function expectParameterError(action, commandId, paramId, reason) {
  assert.throws(action, error => {
    assert.ok(error instanceof FormaParameterError, `${commandId}.${paramId}: ${error}`);
    assert.deepEqual([error.commandId, error.paramId, error.reason], [commandId, paramId, reason]);
    return true;
  });
}

test('Forma section 6 rejects invalid input for every command without changing state', () => {
  const engine = engineWithCube();
  engine.execute('object.rename', { name: 'Test' });
  engine.undo();
  const before = stateOf(engine);
  let changes = 0;
  engine.onChange(() => changes++);
  for (const command of engine.listCommands()) {
    const run = params => () => engine.execute(command.id, params);
    const reject = (key, value, reason) => {
      expectParameterError(run({ [key]: value }), command.id, key, reason);
      assert.deepEqual(stateOf(engine), before, command.id + '.' + key);
    };
    reject('__unknown_parameter__', 0, 'unknown-parameter');
    for (const parameter of command.params) {
      reject(parameter.id, Symbol('wrong type'), 'wrong-type');
      if (parameter.type === 'enum' || parameter.type === 'enum-flag') {
        const invalid = '__unknown_enum_item__';
        reject(parameter.id, parameter.type === 'enum' ? invalid : [invalid], 'unknown-enum-value');
      }
    }
  }
  assert.equal(changes, 0);
});

test('Forma section 6 clamps each bounded numeric descriptor at both hard limits', () => {
  const engine = new FormaEngine();
  for (const { id, params } of engine.listCommands()) {
    const command = findCommand(id);
    for (const parameter of params) {
      const { id: key, type, elementType, size, hardMin, hardMax } = parameter;
      const numericVector = type === 'vector' && ['integer', 'number'].includes(elementType);
      if (!numericVector && type !== 'integer' && type !== 'number') continue;
      // Clamp at the validation entry point. Some hard bounds request very large meshes.
      const value = number => numericVector ? Array(size).fill(number) : number;
      for (const [bound, direction] of [[hardMin, -1], [hardMax, 1]]) {
        if (bound === null) continue;
        for (const distance of [1, Math.max(1, Math.abs(bound))]) {
          const passed = value(bound + direction * distance);
          assert.deepEqual(validateCommandParams(command, { [key]: passed }, engine.state)[key],
            value(bound), `${id}.${key}`);
        }
      }
    }
  }
});

test('Forma clamps before execute and redoLast, and preserves history on failed adjustments', () => {
  for (const historyLimit of [0, 20]) {
    const engine = engineWithCube({ historyLimit });
    engine.execute('object.mode_set', { mode: 'EDIT' });
    engine.execute('mesh.decimate', { ratio: -1 });
    assert.equal(engine.lastCommand.params.ratio, 0);
    engine.redoLast({ ratio: 2 });
    assert.equal(engine.lastCommand.params.ratio, 1);
    assert.equal(engine.snapshot().history.lastCommand.params.ratio, 1);
    if (historyLimit) assert.ok(engine.undo());
    const before = stateOf(engine);
    let changes = 0;
    engine.onChange(() => changes++);
    expectParameterError(() => engine.redoLast({ ratio: '0' }), 'mesh.decimate', 'ratio', 'wrong-type');
    expectParameterError(() => engine.redoLast({ extra: true }), 'mesh.decimate', 'extra', 'unknown-parameter');
    assert.deepEqual(stateOf(engine), before);
    assert.equal(changes, 0);
  }

  const engine = engineWithCube();
  engine.execute('collection.create', { name: 'Destination' });
  engine.execute('object.move_to_collection', { collection: 'Destination' });
  const before = stateOf(engine);
  let changes = 0;
  engine.onChange(() => changes++);
  assert.throws(() => engine.redoLast({ collection: '', collection_index: 999 }), FormaCommandError);
  assert.deepEqual(stateOf(engine), before);
  assert.throws(() => engine.execute('mesh.bevel'), FormaCommandError);
  assert.throws(() => engine.execute('unknown.operator'), FormaCommandError);
  assert.deepEqual(stateOf(engine), before);
  assert.equal(changes, 0);
});

test('Forma resolves scene choices for the current document and the redo input', () => {
  const engine = engineWithCube();
  const items = () => enumIds(engine.describeCommand('object.move_to_collection').params.find(p => p.id === 'collection'));
  assert.deepEqual(items(), ['', 'Collection']);
  engine.execute('collection.create', { name: 'New Destination' });
  assert.deepEqual(items(), ['', 'Collection', 'New Destination']);
  engine.undo();
  assert.deepEqual(items(), ['', 'Collection']);

  engine.redo();
  engine.execute('outliner.collection_hierarchy_delete', { collection: 'New Destination' });
  assert.deepEqual(items(), ['', 'Collection']);
  engine.redoLast({ collection: 'New Destination' });
  const before = stateOf(engine);
  expectParameterError(() => engine.redoLast({ collection: 'Missing' }),
    'outliner.collection_hierarchy_delete', 'collection', 'unknown-enum-value');
  assert.deepEqual(stateOf(engine), before);
});
