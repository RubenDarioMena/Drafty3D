import test from 'node:test';
import assert from 'node:assert/strict';
import * as forma from '../learn/src/forma/index.js';
import { findCommand } from '../learn/src/forma/commands.js';
import { validateCommandParams } from '../learn/src/forma/command-validation.js';
import { cube } from '../learn/src/primitives.js';

const { FormaEngine, FormaCommandError, FormaParameterError, TransformSession } = forma;
const methods = type => Object.entries(Object.getOwnPropertyDescriptors(type.prototype))
  .filter(([name, descriptor]) => name !== 'constructor' && !name.startsWith('_') && typeof descriptor.value === 'function')
  .map(([name]) => name).sort();

test('Forma section 2 freezes the public exports and methods', () => {
  assert.deepEqual(Object.keys(forma).sort(), [
    'FormaAutosave', 'FormaCommandError', 'FormaEngine', 'FormaLibrary', 'FormaParameterError', 'FormaProjectLibrary',
    'FormaView', 'MemoryStorageAdapter', 'TransformSession', 'createCapacitorFilesystemAdapter', 'formaCommands',
    'loadCapacitorFilesystemAdapter', 'projectCounts', 'sniffImportFormat', 'viewAll', 'viewSelected',
  ].sort());
  assert.deepEqual(methods(FormaEngine), [
    'beginTransform', 'createView', 'describeCommand', 'describeModifier', 'editOverlay', 'execute', 'exportBytes', 'importBytes',
    'listCommands', 'loadDesign', 'meshes', 'onChange', 'pick', 'redo', 'redoLast', 'saveDesign',
    'selectAll', 'selectBox', 'selectCircle', 'selectLasso', 'snapshot', 'undo', 'viewAll', 'viewSelected',
  ].sort());
  assert.deepEqual(methods(TransformSession), ['cancel', 'confirm', 'inputNumber', 'update']);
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
