import { FormaEngine } from '../forma/index.js';
import { readTopology } from './diagnose.js';
import { compactStatement, ScriptMeasurements } from './script/checks.js';
import { FormaScriptError } from './script/errors.js';
import { readStatements } from './script/parser.js';
import { describeScriptError } from './script/result.js';
import { evaluateBatch, summarizeObjects } from './script/run.js';

function scriptContext(design) {
  const { formaScript, formaScriptState } = JSON.parse(design).metadata ?? {};
  const { bindings, openObjects, closed } = formaScriptState ?? {};
  return {
    source: typeof formaScript === 'string' ? formaScript : '',
    state: {
      env: bindings === undefined ? Object.create(null)
        : JSON.parse(bindings, (_, value) => typeof value === 'string' ? Number(value) : value),
      openObjects: new Set(openObjects),
      closed: new Set(closed),
    },
  };
}

function scriptMetadata(formaScript, { env, openObjects, closed }) {
  // Script bindings contain only numbers, booleans and lists. Spell out
  // special numbers so a saved binding has the same value when resumed.
  const bindings = JSON.stringify(env, (_, value) => {
    if (typeof value !== 'number') return value;
    if (Object.is(value, -0)) return '-0';
    return Number.isFinite(value) ? value : String(value);
  });
  return { formaScript, formaScriptState: { bindings, openObjects: [...openObjects], closed: [...closed] } };
}

function geometryFingerprint(mesh) {
  const { positions, offsets, corners } = readTopology(mesh, false);
  const edges = mesh.edgePairs ?? Uint32Array.from(mesh.edges?.flat() ?? []);
  // Hash packed bytes without allocating a string or copying the mesh.
  let hash = 0x811c9dc5;
  const arrays = [positions, offsets, corners, edges];
  for (const array of arrays) {
    const view = ArrayBuffer.isView(array) ? array : Uint32Array.from(array);
    const bytes = new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
    for (const byte of bytes) hash = Math.imul(hash ^ byte, 0x01000193);
  }
  return [hash, ...arrays.map(array => array.length)];
}

function objectFingerprints(objects, design, scene) {
  const savedObjects = new Map(JSON.parse(design).scene.objects.map(object => [object.name, object]));
  return new Map(objects.map(({ name, type, visible }) => {
    const { location, rotation, scale, parent, parentInverse, parentVertices, modifiers } = savedObjects.get(name);
    const geometry = visible && type === 'MESH' ? geometryFingerprint(scene.mesh(name)) : null;
    const fingerprint = JSON.stringify([
      type, visible, location, rotation, scale, parent, parentInverse, parentVertices, modifiers, geometry,
    ]);
    return [name, { visible, fingerprint }];
  }));
}

function objectChanges(before, after, cutters) {
  const changed = [];
  const hiddenObjects = [];
  const hiddenCutters = new Set(cutters.filter(name => !before.has(name) || before.get(name).visible));
  let unchanged = 0;
  for (const [name, { visible, fingerprint }] of after) {
    const previous = before.get(name);
    if (visible) {
      if (previous?.fingerprint === fingerprint) unchanged++;
      else changed.push(name);
    } else if (previous?.visible && !hiddenCutters.has(name)) {
      hiddenObjects.push(name);
    }
  }
  const deleted = [...before.keys()].filter(name => !after.has(name));
  return { changed, unchanged, deleted, hiddenObjects, hiddenCutters: [...hiddenCutters] };
}

/** Stateful Forma Script transactions for the CLI and MCP. */
export function createSession({ engine = new FormaEngine({ historyLimit: 0 }) } = {}) {
  const emptyDesign = new FormaEngine().saveDesign();
  let current = { rev: 0, ...scriptContext(engine.saveDesign()) };
  let renderMark = null;
  let exportMark = null;
  const undo = [];
  const redo = [];
  const checkpoints = new Map();

  function status() {
    const { rev } = current;
    const render = renderMark && { rev: renderMark.rev, stale: renderMark !== current };
    const exported = exportMark && {
      rev: exportMark.point.rev, format: exportMark.format, stale: exportMark.point !== current,
    };
    const label = mark => mark ? `r${mark.rev}${mark.stale ? '(stale)' : ''}` : 'none';
    return { rev, render, export: exported, sync: `sync: rev=${rev} render=${label(render)} export=${label(exported)}` };
  }

  function snapshot(design = engine.saveDesign()) {
    return { design, point: current };
  }

  function restore({ design, point }) {
    engine.loadDesign(design);
    current = point;
  }

  function withStatus(result, start) {
    const { rev, render, export: exported, sync } = status();
    return { ...result, rev, ms: Math.round(performance.now() - start),
      ...(render?.stale || exported?.stale ? { sync } : {}) };
  }

  function evaluate(text) {
    const start = performance.now();
    const previous = snapshot();
    const { units = 'm', objects } = engine.snapshot();
    const beforeScene = new ScriptMeasurements(engine, units);
    let result;
    try {
      const before = objectFingerprints(objects, previous.design, beforeScene);
      const separator = current.source && !current.source.endsWith('\n') ? '\n' : '';
      const source = current.source + separator + text;
      const batch = evaluateBatch(engine, text, {
        state: structuredClone(current.state),
        metadata: state => scriptMetadata(source, state),
      });
      result = batch.result;
      if (result.status === 'OK') {
        const after = objectFingerprints(engine.snapshot().objects, result.design, batch.scene);
        const changes = objectChanges(before, after, result.hiddenCutters);
        undo.push(previous);
        redo.length = 0;
        current = { rev: current.rev + 1, source, state: batch.state };
        return withStatus({ ...result, ...changes }, start);
      }
    } catch (cause) {
      const error = describeScriptError(engine, cause, result?.line ?? 1);
      result = { checks: [], queries: [], lint: [], ...result,
        status: error.status, exitCode: error.exitCode, line: error.line, error };
    }

    restore(previous);
    const reports = summarizeObjects(objects, beforeScene);
    const { design, ...failure } = result;
    return withStatus({ ...failure, unit: units, objects: reports, hidden: objects.length - reports.length,
      changed: [], unchanged: reports.length, deleted: [], hiddenObjects: [], hiddenCutters: [],
      rolledBackTo: current.rev }, start);
  }

  function reset(name) {
    const target = name === undefined ? { design: emptyDesign, point: { rev: 0, ...scriptContext(emptyDesign) } }
      : checkpoints.get(name);
    if (!target) throw new RangeError(`Unknown checkpoint: ${name}`);
    restore(target);
    undo.length = 0;
    redo.length = 0;
    return `Reset${name === undefined ? '' : ` to checkpoint ${name}`} (rev=${current.rev}).`;
  }

  function history(action, name) {
    switch (action) {
      case 'checkpoint': {
        const label = name ?? 'default';
        checkpoints.set(label, snapshot());
        return `Checkpoint ${label} at rev=${current.rev}.`;
      }
      case 'undo':
      case 'redo': {
        const [from, to] = action === 'undo' ? [undo, redo] : [redo, undo];
        if (!from.length) return `Nothing to ${action} (rev=${current.rev}).`;
        const previous = snapshot();
        restore(from.at(-1));
        from.pop();
        to.push(previous);
        return `${action === 'undo' ? 'Undid' : 'Redid'} eval (rev=${current.rev}).`;
      }
      case 'reset': return reset(name);
      default: throw new RangeError(`Unknown history action: ${action}`);
    }
  }

  function load(design) {
    const point = { rev: 0, ...scriptContext(design) };
    restore({ design, point });
    undo.length = 0;
    redo.length = 0;
    checkpoints.clear();
  }

  function markExport(format) {
    exportMark = { point: current, format };
  }

  function inspectQuery(query) {
    const [entry, extra] = readStatements(`query ${query}`);
    if (entry?.statement.type !== 'query' || extra) {
      throw new FormaScriptError({ line: 1, col: 1 }, 'expected one inspection query');
    }
    const { statement, source, tokens } = entry;
    const label = compactStatement(source.slice(tokens[0].start, tokens.at(-1).end));
    const { units = 'm' } = engine.snapshot();
    return new ScriptMeasurements(engine, units).query(statement, label, current.state.env, units);
  }

  return {
    engine,
    eval: evaluate,
    inspectQuery,
    status,
    markRender() { renderMark = current; },
    markExport,
    export(format, { objects } = {}) {
      const bytes = engine.exportBytes(format, objects);
      markExport(format);
      return bytes;
    },
    history,
    reset,
    load,
    save() { return engine.saveDesign(scriptMetadata(current.source, current.state)); },
  };
}
