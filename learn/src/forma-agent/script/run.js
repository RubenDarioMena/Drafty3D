import { unitsPerMeter } from '../units.js';
import { clearance } from '../clearance.js';
import { lint } from '../lint.js';
import * as selection from '../select/index.js';
import { modes } from '../select/evaluate.js';
import { distanceToEdge, readCage } from '../select/geometry.js';
import { closedPrimitiveCommands, compileStatement, operationSteps } from './compile.js';
import { compactStatement, FormaScriptFailure, ScriptMeasurements } from './checks.js';
import { FormaScriptError } from './errors.js';
import { evaluateExpression } from './evaluate.js';
import { readStatements } from './parser.js';
import { describeScriptError } from './result.js';

function cutterBounds({ positions }) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) {
    for (let axis = 0; axis < 3; axis++) {
      min[axis] = Math.min(min[axis], positions[i + axis]);
      max[axis] = Math.max(max[axis], positions[i + axis]);
    }
  }
  return { min, max };
}

function cuttersMeet(a, b) {
  if (a.bounds.min.some((min, axis) => min > b.bounds.max[axis] || b.bounds.min[axis] > a.bounds.max[axis])) {
    return false;
  }
  const { status } = clearance(a.mesh, b.mesh, { tolerance: 0 });
  return status === 'CONTACT' || status === 'INTERSECTING';
}

function scriptError(error, statement, source, tokens, index) {
  if (error instanceof FormaScriptError && error.col !== undefined) return error;
  const text = (start, end) => source.slice(start, end).trim().replace(/\n\s*/g, ' ');
  const caption = text(tokens[0].start, tokens.at(-1).end);
  const pipes = tokens.filter(token => token.text === '|');
  const step = index >= 0
    ? text(pipes[index].end, pipes[index + 1]?.start ?? tokens.at(-1).end)
    : text(tokens[0].start, pipes[0]?.start ?? tokens.at(-1).end);
  return new FormaScriptError({ line: statement.line, statement: caption, step, cause: error },
    error?.message ?? String(error));
}

function executeScript(runner, text) {
  const { ctx, env } = runner;
  for (const { statement, source, tokens, last } of readStatements(text)) {
    runner.line = statement.line;
    runner.statements.push(statement);
    let stepIndex = -1;
    try {
      runner.objectMode();
      if (statement.type === 'let') evaluateExpression(statement, env);
      const operations = compileStatement(statement, env, ctx);
      for (const operation of operations) {
        stepIndex = operationSteps.get(operation) ?? -1;
        runner.execute(operation);
      }
      runner.objectMode();
      if (runner.validate && (statement.type === 'expect' || statement.type === 'query')) {
        const scene = new ScriptMeasurements(runner.engine, ctx.unit);
        const caption = compactStatement(source.slice(tokens[0].start, tokens.at(-1).end));
        if (statement.type === 'expect') scene.expect(statement, caption, env, ctx.unit, runner.checks);
        else runner.queries.push(scene.query(statement, caption, env, ctx.unit));
      }
      if (last) runner.hideAuxiliaries();
    } catch (error) {
      if (error instanceof FormaScriptFailure) throw error;
      try {
        runner.objectMode();
      } catch {
        // Keep the failure that caused the script to stop.
      }
      throw scriptError(error, statement, source, tokens, error?.stepIndex ?? stepIndex);
    }
  }
  if (runner.validate) runner.requireSolids();
}

/** Execute in order. Report the exact calls and scene, or throw at the first failure. */
export function runScript(engine, text, { onCall, validate = true } = {}) {
  const runner = new Runner(engine, onCall, validate);
  executeScript(runner, text);
  const objects = engine.snapshot().objects.map(object => ({ ...object, open: runner.ctx.openObjects.has(object.name) }));
  return { objects, calls: runner.calls, statements: runner.statements };
}

/** Evaluate and return a serializable result, including any reported failure. */
export function evaluateScript(engine, text, { onCall } = {}) {
  return evaluateBatch(engine, text, { onCall }).result;
}

/** Shared evaluator. A session supplies private working state and project metadata. */
export function evaluateBatch(engine, text, { onCall, state, metadata = () => ({ formaScript: text }) } = {}) {
  const start = performance.now();
  const runner = new Runner(engine, onCall, true, state);
  let failure;
  try {
    executeScript(runner, text);
  } catch (error) {
    failure = error;
  }

  const unit = runner.ctx.unit;
  const scene = runner.finalScene ?? new ScriptMeasurements(engine, unit);
  const hiddenCutters = [];
  let hidden = 0;
  let warnings = [];
  let design;
  let sceneObjects = [];
  try {
    sceneObjects = engine.snapshot().objects;
  } catch (error) {
    failure ??= error;
  }
  for (const { name, visible } of sceneObjects) {
    if (visible) continue;
    hidden++;
    if (runner.cutters.has(name)) hiddenCutters.push(name);
  }
  const objects = summarizeObjects(sceneObjects, scene, (name, cause) => {
    failure ??= meshFailure(name, runner.closed.get(name) ?? runner.line, cause);
  });

  const nextState = { env: runner.env, openObjects: runner.ctx.openObjects, closed: new Set(runner.closed.keys()) };
  try {
    const visibleMeshes = new Map(objects.filter(({ diagnosis }) => diagnosis)
      .map(({ name }) => [name, scene.mesh(name)]));
    warnings = lint(visibleMeshes, { units: unit, expectShells: runner.expectedShells() });
    if (!failure) design = engine.saveDesign(metadata(nextState));
  } catch (error) {
    failure ??= error;
  }
  const error = failure ? describeScriptError(engine, failure, runner.line) : undefined;
  const status = error?.status ?? 'OK';
  const exitCode = error?.exitCode ?? 0;
  const result = {
    status, exitCode, ms: Math.round(performance.now() - start), unit, objects, hidden, hiddenCutters,
    checks: runner.checks, queries: runner.queries, lint: warnings,
    ...(error ? { error, line: error.line } : { design }),
  };
  return { result, scene, state: nextState };
}

export function summarizeObjects(objects, scene, onError) {
  return objects.filter(({ visible }) => visible).map(({ name, type }) => {
    try {
      return { name, type, diagnosis: type === 'MESH' ? scene.diagnosis(name) : null };
    } catch (cause) {
      onError?.(name, cause);
      return { name, type, diagnosis: null, error: cause.message };
    }
  });
}

function meshFailure(object, line, cause) {
  return new FormaScriptFailure({
    line, object, message: `FAIL line ${line} ${object}: cannot read evaluated mesh: ${cause.message}`,
  });
}

class Runner {
  constructor(engine, onCall, validate, state) {
    this.engine = engine;
    this.env = state?.env ?? Object.create(null);
    this.ctx = {
      unit: state ? engine.snapshot().units ?? 'm' : 'm',
      describeCommand: id => engine.describeCommand(id),
      describeModifier: type => engine.describeModifier(type),
      openObjects: state?.openObjects ?? new Set(),
    };
    this.onCall = onCall;
    this.validate = validate;
    this.calls = [];
    this.statements = [];
    this.checks = [];
    this.queries = [];
    this.closed = new Map(Array.from(state?.closed ?? [], name => [name, null]));
    this.validateHidden = state !== undefined;
    this.cutters = new Set();
    this.line = 1;
  }

  requireSolids() {
    this.finalScene = new ScriptMeasurements(this.engine, this.ctx.unit);
    for (const { name, visible, type, modifiers } of this.engine.snapshot().objects) {
      if (!this.closed.has(name) || (!visible && !this.validateHidden) ||
          type !== 'MESH' || this.ctx.openObjects.has(name)) continue;
      const line = this.closed.get(name) ?? this.line;
      try {
        this.finalScene.requireSolid(name, line, modifiers.some(({ type }) => type === 'BOOLEAN'));
      } catch (error) {
        if (error instanceof FormaScriptFailure) throw error;
        throw meshFailure(name, line, error);
      }
    }
  }

  expectedShells() {
    const expected = new Map();
    for (const result of this.checks) {
      for (const { type, expected: count, status } of result.checks) {
        if (type === 'shells' && status === 'PASS') expected.set(result.target, count);
      }
    }
    return Object.fromEntries(expected);
  }

  trackObjects(id, before) {
    const after = this.engine.snapshot();
    const { openObjects } = this.ctx;
    const { active } = before;
    if (closedPrimitiveCommands.has(id) && after.objects.length > before.objects.length) {
      this.closed.set(after.active, this.line);
    } else if (id === 'object.rename' && active !== after.active) {
      if (this.closed.delete(active)) this.closed.set(after.active, this.line);
      if (openObjects.delete(active)) openObjects.add(after.active);
      if (this.cutters.delete(active)) this.cutters.add(after.active);
    } else if (id === 'object.duplicate_move' && active !== after.active && this.closed.has(active)) {
      this.closed.set(after.active, this.line);
    }
    if (after.objects.length < before.objects.length) {
      const remaining = new Set(after.objects.map(({ name }) => name));
      for (const tracked of [this.closed, openObjects, this.cutters]) {
        for (const name of tracked.keys()) if (!remaining.has(name)) tracked.delete(name);
      }
    }
    if (!['object.select_set', 'object.mode_set', 'forma.select'].includes(id) && this.closed.has(after.active)) {
      this.closed.set(after.active, this.line);
    }
  }

  call(id, params = {}) {
    const call = { id, params };
    this.calls.push(call);
    const before = this.validate ? this.engine.snapshot() : null;
    const result = this.engine.execute(id, params);
    if (id === 'forma.set_units') this.ctx.unit = this.engine.snapshot().units ?? params.units;
    if (before) this.trackObjects(id, before);
    this.onCall?.(structuredClone(call));
    return result;
  }

  active() {
    return this.engine.snapshot().active;
  }

  activate(name) {
    this.call('object.select_set', { name });
  }

  objectMode() {
    if (this.engine.snapshot().mode !== 'OBJECT') this.call('object.mode_set', { mode: 'OBJECT' });
  }

  selectObjects(names, active = names[0]) {
    const snapshot = this.engine.snapshot();
    const has = new Map(snapshot.objects.map(object => [object.name, object]));
    const ids = [...new Set(names)];
    if (!ids.includes(active)) active = ids[0];
    if (ids.every(name => has.get(name)?.visible)) {
      this.call('forma.select', { domain: 'OBJECT', ids, operation: 'SET', active: active ?? null });
      return;
    }
    // forma.select filters hidden objects. Explicit object selection can reach them.
    const ordered = ids.filter(name => name !== active);
    ordered.push(active);
    this.activate(ordered[0]);
    for (const name of ordered.slice(1)) this.call('object.select_set', { name, toggle: true });
  }

  cageTransform() {
    const name = this.active();
    const mesh = this.engine.meshes().find(mesh => mesh.name === name);
    if (!mesh) throw new selection.FormaSelectError(`select: expected a visible mesh named '${name}'`);
    const { location, rotation, scale } = mesh;
    return { location, rotation: rotation.map(degrees => degrees * (Math.PI / 180)), scale };
  }

  execute(operation) {
    if (operation.id) return this.call(operation.id, operation.params);
    switch (operation.op) {
      case 'activate': return this.activate(operation.name);
      case 'select_objects': return this.selectObjects(operation.names);
      case 'rename': return this.call('object.rename', { name: operation.name });
      case 'z0': return this.placeBase(operation.value);
      case 'pattern': return this.pattern(operation.points);
      case 'boolean': return this.boolean(operation);
      case 'loopcut_edge': return this.loopcut(operation.point, operation.cuts);
      case 'select': return this.select(operation);
      case 'apply_modifiers': return this.applyModifiers();
      case 'open': return operation.names.forEach(name => this.ctx.openObjects.add(name));
      case 'tag': {
        if (!selection.tag) throw new Error('tag requires the Forma face-tag API (F2b)');
        // Route commands from the tag helper through the same trace.
        const tracedEngine = new Proxy(this.engine, {
          get: (engine, key) => {
            if (key === 'execute') return this.call.bind(this);
            const value = engine[key];
            return typeof value === 'function' ? value.bind(engine) : value;
          },
        });
        return selection.tag(tracedEngine, this.engine.snapshot().active, operation.name);
      }
      case 'material': return this.createMaterial(operation.params);
      case 'use_material': return this.useMaterial(operation.name);
      default: throw new TypeError(`Unknown Forma Script operation '${operation.op}'`);
    }
  }

  select({ domain, selector, operation }) {
    const cage = selection.selectorCage(this.engine, this.engine.snapshot().active);
    const ids = selection.evaluateSelector(cage, domain, selection.parseSelector(selector), {
      transform: this.cageTransform(),
      unitScale: unitsPerMeter[this.ctx.unit],
    });
    this.call('forma.select', { domain: modes[domain], ids, operation });
  }

  loopcut(point, cuts) {
    const cage = this.engine.editOverlay();
    const mesh = readCage(cage, this.cageTransform(), 1);
    const hidden = new Set(cage.hidden.edges);
    let best = Infinity;
    let closest;
    for (const [index, edge] of mesh.edges.entries()) {
      if (hidden.has(index)) continue;
      const distance = distanceToEdge(mesh, edge, point);
      if (distance < best) {
        closest = index;
        best = distance;
      }
    }
    if (closest === undefined) throw new selection.FormaSelectError('loopcut: no visible edges');
    this.call('mesh.loopcut_slide', { edge: closest, 'MESH_OT_loopcut.number_cuts': cuts });
  }

  placeBase(value) {
    const { positions } = this.engine.evaluatedMesh(this.active());
    if (positions.length === 0) throw new RangeError('z0 requires a nonempty mesh');
    let base = Infinity;
    for (let i = 2; i < positions.length; i += 3) base = Math.min(base, positions[i]);
    this.call('transform.translate', { value: [0, 0, value - base] });
  }

  duplicate(offset) {
    this.call('object.duplicate_move', { value: offset });
    return this.active();
  }

  pattern(points) {
    if (points.length === 1) return;
    const names = [this.active()];
    for (let i = 1; i < points.length; i++) {
      names.push(this.duplicate(points[i].map((value, axis) => value - points[i - 1][axis])));
    }
    this.selectObjects(names);
    this.call('object.join');
  }

  applyModifiers() {
    const { objects, active } = this.engine.snapshot();
    const object = objects.find(item => item.name === active);
    if (!object) throw new RangeError('applymods requires an active object');
    for (const { name } of object.modifiers) this.call('object.modifier_apply', { modifier: name });
  }

  boolean({ target, names, settings }) {
    const original = this.active();
    if (names.includes(original)) throw new RangeError('A boolean cutter must differ from its target');
    const objects = new Map(this.engine.snapshot().objects.map(object => [object.name, object]));
    for (const name of names) {
      if (objects.get(name)?.type !== 'MESH') throw new RangeError(`Expected a mesh cutter named '${name}'`);
    }

    const groups = [];
    if (names.length > 1) {
      let group = [];
      for (const name of names) {
        const mesh = this.engine.evaluatedMesh(name);
        const part = { name, mesh, bounds: cutterBounds(mesh) };
        // Start a new group on contact so no cutter moves ahead of an earlier one.
        if (group.some(other => cuttersMeet(part, other))) {
          groups.push(group.map(cutter => cutter.name));
          group = [];
        }
        group.push(part);
      }
      groups.push(group.map(cutter => cutter.name));
    } else groups.push(names);

    const toHide = new Set(names);
    let suffix = 1;
    for (const group of groups) {
      let [cutter] = group;
      if (group.length > 1) {
        while (objects.has(`_cut_${target}_${suffix}`)) suffix++;
        cutter = this.joinCutters(group, `_cut_${target}_${suffix++}`);
        toHide.add(cutter);
        this.activate(original);
      }
      this.call('object.modifier_add', { type: 'BOOLEAN' });
      this.call('object.modifier_set_property', { modifier: '', property: 'object', value: cutter });
      for (const setting of settings) this.call(setting.id, setting.params);
    }
    for (const name of toHide) this.cutters.add(name);
    this.hideObjects([...toHide]);
    this.activate(original);
  }

  joinCutters(names, auxiliary) {
    const copies = names.map(name => {
      this.activate(name);
      // Join reads the base meshes. Convert a copy of each evaluated cutter.
      this.call('object.convert', { target: 'MESH', keep_original: true });
      return this.active();
    });
    this.selectObjects(copies);
    this.call('object.join');
    this.call('object.rename', { name: auxiliary });
    return this.active();
  }

  hideObjects(names) {
    const visible = new Set(this.engine.snapshot().objects.filter(object => object.visible).map(object => object.name));
    const toHide = names.filter(name => visible.has(name));
    if (!toHide.length) return;
    this.selectObjects(toHide);
    this.call('object.hide_view_set');
  }

  hideAuxiliaries() {
    const { objects, active, selected } = this.engine.snapshot();
    const names = objects.filter(object => object.visible && object.name.startsWith('_')).map(object => object.name);
    if (!names.length) return;
    this.hideObjects(names);
    this.selectObjects(selected, active);
  }

  createMaterial(params) {
    const { active, selected } = this.engine.snapshot();
    // material.new requires an active mesh and fills a slot on it. The
    // document keeps the material after the temporary mesh is deleted.
    this.call('forma.mesh_from_data', { name: '_material', vertices: [], faces: [] });
    try {
      this.call('material.new', params);
    } finally {
      this.call('object.delete');
      if (selected.length) this.selectObjects(selected, active);
    }
  }

  useMaterial(name) {
    const { active, objects, materials } = this.engine.snapshot();
    if (!materials.some(material => material.name === name)) {
      throw new RangeError(`Unknown material '${name}'`);
    }
    const object = objects.find(object => object.name === active);
    if (object?.type !== 'MESH') throw new RangeError('use requires an active mesh');
    if (!object.materialSlots.length) this.call('object.material_slot_add');
    this.call('forma.material_slot_set', { material: name });
  }
}
