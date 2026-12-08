import { unitsPerMeter } from '../units.js';
import { clearance } from '../clearance.js';
import * as selection from '../select/index.js';
import { modes } from '../select/evaluate.js';
import { distanceToEdge, readCage } from '../select/geometry.js';
import { compileStatement, operationSteps } from './compile.js';
import { FormaScriptError } from './errors.js';
import { evaluateExpression } from './evaluate.js';
import { readStatements } from './parser.js';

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
  return new FormaScriptError({ line: statement.line, statement: caption, step, cause: error }, error.message);
}

/** Execute a Forma Script in order. Report the exact calls and the resulting scene. */
export function runScript(engine, text, { onCall } = {}) {
  const statements = [];
  const env = Object.create(null);
  const ctx = {
    unit: 'm',
    describeCommand: id => engine.describeCommand(id),
    describeModifier: type => engine.describeModifier(type),
    openObjects: new Set(),
  };
  const runner = new Runner(engine, ctx, onCall);
  for (const { statement, source, tokens, last } of readStatements(text)) {
    statements.push(statement);
    let stepIndex = -1;
    try {
      runner.objectMode();
      if (statement.type === 'let') evaluateExpression(statement, env);
      for (const operation of compileStatement(statement, env, ctx)) {
        stepIndex = operationSteps.get(operation) ?? -1;
        runner.execute(operation);
      }
      if (statement.type === 'units') ctx.unit = statement.unit;
      runner.objectMode();
      if (last) runner.hideAuxiliaries();
    } catch (error) {
      try {
        runner.objectMode();
      } catch {
        // Keep the failure that caused the script to stop.
      }
      throw scriptError(error, statement, source, tokens, error.stepIndex ?? stepIndex);
    }
  }

  const objects = engine.snapshot().objects.map(object => ({ ...object, open: ctx.openObjects.has(object.name) }));
  return { objects, calls: runner.calls, statements };
}

class Runner {
  constructor(engine, ctx, onCall) {
    this.engine = engine;
    this.ctx = ctx;
    this.onCall = onCall;
    this.calls = [];
  }

  call(id, params = {}) {
    const call = { id, params };
    this.calls.push(call);
    const result = this.engine.execute(id, params);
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
