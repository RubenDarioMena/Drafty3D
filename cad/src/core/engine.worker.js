// The SolidCraft engine runs here, off the UI thread: a 100 MB module and 100-500 ms rebuilds must
// never freeze touch input. One request at a time; the client queues and numbers them.
import init, { CadEngine } from '../../engine/pkg/flashcraft_cad_engine.js';
import wasmUrl from '../../engine/pkg/flashcraft_cad_engine_bg.wasm?url';

let engine;

// Commands that only read the design: no snapshot is sent back after them.
const READ_ONLY = /^(inspect|model|engine|expr)\.|^(document\.inspect|parameters\.list|parameters\.users|parameters\.graph|timeline\.inspect|timeline\.dependents|selection\.get|doc\.info|edit\.checkpoint|sketch\.inspect|sketch\.glyphs|sketch\.solve|sketch\.snap)$/;

const ready = (async () => {
  const started = performance.now();
  await init({ module_or_path: wasmUrl });
  const compiled = performance.now();
  engine = new CadEngine();
  postMessage({ type: 'ready', compileMs: compiled - started, startMs: performance.now() - compiled });
})().catch(error => {
  postMessage({ type: 'fatal', error: String(error?.message ?? error) });
  throw error;
});

function execute(id, params = {}) {
  return JSON.parse(engine.execute(id, JSON.stringify(params)));
}

// Everything a UI needs after an edit: the design's state and the display meshes. The mesh
// buffers are transferred, not copied.
function snapshot() {
  const started = performance.now();
  const state = execute('document.inspect', { timeline: 'summary', bodies: 'names' });
  const meshes = Array.from(engine.displayMeshes());
  const transfer = [];
  for (const mesh of meshes) transfer.push(mesh.positions.buffer, mesh.normals.buffer, mesh.indices.buffer);
  return { value: { state, meshes, snapshotMs: performance.now() - started }, transfer };
}

const handlers = {
  run(id, params) {
    const started = performance.now();
    const result = execute(id, params);
    const ms = performance.now() - started;
    if (READ_ONLY.test(id)) return { value: { result, ms } };
    const shot = snapshot();
    return { value: { result, ms, ...shot.value }, transfer: shot.transfer };
  },
  // Several commands as one step for the UI (one snapshot at the end). Stops at the first error
  // and reports how many ran, so the caller can undo them.
  batch(steps) {
    const results = [];
    for (const [id, params] of steps) {
      try { results.push(execute(id, params)); }
      // The engine throws plain strings; wrap them so the count can travel with the message.
      catch (error) { throw Object.assign(new Error(String(error?.message ?? error)), { ran: results.length }); }
    }
    const shot = snapshot();
    return { value: { results, ...shot.value }, transfer: shot.transfer };
  },
  undo() { engine.undo(); return snapshot(); },
  redo() { engine.redo(); return snapshot(); },
  snapshot,
  listCommands(filter) { return { value: JSON.parse(engine.listCommands(filter)) }; },
  exportBytes(format, bodies) {
    const bytes = engine.exportBytes(format, bodies);
    return { value: bytes, transfer: [bytes.buffer] };
  },
  save() { return { value: engine.saveDesign() }; },
  load(json) { engine.loadDesign(json); return snapshot(); },
  reset() { engine = new CadEngine(); return snapshot(); },
};

onmessage = async ({ data }) => {
  const { id, method, args = [] } = data;
  try {
    await ready;
    const handler = handlers[method];
    if (!handler) throw new Error(`unknown method ${method}`);
    const { value, transfer = [] } = handler(...args);
    postMessage({ id, ok: true, value }, transfer);
  } catch (error) {
    postMessage({ id, ok: false, error: String(error?.message ?? error), ran: error?.ran });
  }
};
