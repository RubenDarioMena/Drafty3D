import { FormaEngine } from '../learn/src/forma/index.js';

const now = () => performance.now();
const options = { iterations: 3, warmup: 1, rounds: 3, focus: null };
for (const arg of process.argv.slice(2)) {
  const [key, value] = arg.replace(/^--/, '').split('=');
  if (key === 'iterations') options.iterations = Math.max(1, Number(value) || 1);
  if (key === 'warmup') options.warmup = Math.max(0, Number(value) || 0);
  if (key === 'rounds') options.rounds = Math.max(1, Number(value) || 1);
  if (key === 'focus') options.focus = value;
}

function gridMesh(width, height) {
  const verts = [];
  const faces = [];
  for (let y = 0; y <= height; y++) for (let x = 0; x <= width; x++) {
    verts.push([x / width - 0.5, y / height - 0.5, Math.sin(x * 0.07) * Math.cos(y * 0.05) * 0.015]);
  }
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const a = y * (width + 1) + x;
    faces.push([a, a + 1, a + width + 2, a + width + 1]);
  }
  return { verts, faces, selection: { verts: [], edges: [], faces: [] } };
}

const largeMesh = gridMesh(224, 224); // 50,176 quad faces, 50,625 vertices.
const smallMesh = gridMesh(16, 16);
const modifierStack = [
  { type: 'SMOOTH', name: 'Surface Smooth', factor: 0.1, iterations: 1, show_viewport: true },
  { type: 'TRIANGULATE', name: 'Triangulate', quad_method: 'FIXED', ngon_method: 'BEAUTY', show_viewport: true },
  { type: 'WEIGHTED_NORMAL', name: 'Weighted Normals', weight: 50, show_viewport: true },
  { type: 'SOLIDIFY', name: 'Shell', thickness: 0.01, offset: -1, show_viewport: true },
];

function largeEngine(withModifiers = true) {
  return new FormaEngine({ objects: [{ name: 'Grid50k', mesh: largeMesh, modifiers: withModifiers ? modifierStack : [],
    collections: ['Main'], location: [0, 0, 0] }], collections: [{ name: 'Main' }], active: 'Grid50k',
    selected: ['Grid50k'] });
}

function scene20Engine() {
  const objects = Array.from({ length: 20 }, (_, index) => ({ name: `Object${index + 1}`,
    mesh: smallMesh, location: [index % 5 * 1.5, Math.floor(index / 5) * 1.5, 0],
    collections: ['Main'], modifiers: index === 0 ? modifierStack : [] }));
  return new FormaEngine({ objects, collections: [{ name: 'Main' }], active: 'Object1',
    selected: objects.map(object => object.name) });
}

function largeEditEngine(withModifiers = true) {
  const engine = largeEngine(withModifiers);
  engine.state.mode = 'EDIT';
  engine.state.objects[0].mesh.selection = { verts: [0], edges: [], faces: [] };
  return engine;
}

function summarizeHeap() {
  if (globalThis.gc) globalThis.gc();
  const { heapUsed, rss } = process.memoryUsage();
  return { heapUsedMiB: +(heapUsed / 1048576).toFixed(1), rssMiB: +(rss / 1048576).toFixed(1) };
}

function time(label, operation, { iterations = options.iterations, warmup = options.warmup, gcBefore = false } = {}) {
  for (let i = 0; i < warmup; i++) {
    if (gcBefore) globalThis.gc?.();
    operation();
  }
  const values = [];
  for (let i = 0; i < iterations; i++) {
    if (gcBefore) globalThis.gc?.();
    const start = now();
    operation();
    values.push(now() - start);
  }
  values.sort((a, b) => a - b);
  const median = values[Math.floor(values.length / 2)];
  return { label, medianMs: +median.toFixed(3), minMs: +values[0].toFixed(3), samples: values.length };
}

if (options.focus === 'modifier-cache') {
  const coldSamples = [], editSamples = [];
  for (let round = 0; round < options.rounds; round++) {
    globalThis.gc?.();
    const cold = largeEngine();
    let start = now();
    cold.meshes();
    coldSamples.push(now() - start);

    const engine = largeEditEngine(true);
    engine.meshes();
    engine.createView({ width: 800, height: 600 });
    const modal = engine.beginTransform('G', [400, 300], { pivot_point: 'MEDIAN' });
    for (let sample = 0; sample < 3; sample++) {
      start = now();
      modal.update([401 + sample, 300]);
      engine.meshes();
      editSamples.push(now() - start);
    }
    modal.cancel();
  }
  const summarize = (label, samples) => {
    const values = [...samples].sort((a, b) => a - b);
    return { label, medianMs: +values[Math.floor(values.length / 2)].toFixed(3),
      minMs: +values[0].toFixed(3), samples: values.length };
  };
  console.log(JSON.stringify({ node: process.version, faces: largeMesh.faces.length,
    rounds: options.rounds, results: [summarize('meshes cold (50k faces, 4 modifiers)', coldSamples),
      summarize('Edit Mode vertex move + display (50k faces, 4 modifiers)', editSamples)] }, null, 2));
} else {
const results = [];
let engine = largeEngine();
results.push(time('meshes (50k faces, 4 modifiers)', () => engine.meshes(), { iterations: 1, warmup: 0 }));
results.push(time('meshes cached (50k faces, 4 modifiers)', () => engine.meshes(), { iterations: 3, warmup: 1 }));
engine.execute('transform.translate', { value: [0.01, 0, 0] });
results.push(time('meshes warm after single-object transform (50k faces)', () => engine.meshes(),
  { iterations: 3, warmup: 1 }));
engine = largeEngine();
results.push(time('execute transform.translate (50k faces)', () => {
  engine.execute('transform.translate', { value: [0.001, 0, 0] });
  engine.undo();
}, { iterations: 2, warmup: 0 }));
engine = largeEngine();
engine.meshes();
let lastThickness = 0.011;
results.push(time('change last modifier thickness + meshes (50k faces)', () => {
  engine.state.objects[0].modifiers.at(-1).thickness = lastThickness;
  lastThickness = lastThickness === 0.011 ? 0.012 : 0.011;
  engine.meshes();
}, { iterations: options.iterations, warmup: 0 }));
engine = largeEngine();
engine.meshes();
let firstFactor = 0.11;
results.push(time('change first modifier factor + meshes (50k faces)', () => {
  engine.state.objects[0].modifiers[0].factor = firstFactor;
  firstFactor = firstFactor === 0.11 ? 0.12 : 0.11;
  engine.meshes();
}, { iterations: options.iterations, warmup: 0 }));
engine = largeEngine();
engine.meshes();
results.push(time('toggle last modifier show_viewport + meshes (50k faces)', () => {
  const last = engine.state.objects[0].modifiers.at(-1);
  last.show_viewport = !last.show_viewport;
  engine.meshes();
}, { iterations: options.iterations, warmup: 0 }));
engine = largeEditEngine(false);
engine.meshes();
engine.createView({ width: 800, height: 600 });
let pointerStep = 0;
let editMove = engine.beginTransform('G', [400, 300], { pivot_point: 'MEDIAN' });
results.push(time('Edit Mode vertex move + display (50k faces, no modifiers)', () => {
  editMove.update([400 + (++pointerStep % 15), 300]);
  engine.meshes();
}, { iterations: options.iterations, warmup: 0 }));
editMove.cancel();

engine = largeEditEngine(true);
engine.meshes();
engine.createView({ width: 800, height: 600 });
pointerStep = 0;
editMove = engine.beginTransform('G', [400, 300], { pivot_point: 'MEDIAN' });
results.push(time('Edit Mode vertex move + display (50k faces, 4 modifiers)', () => {
  editMove.update([400 + (++pointerStep % 15), 300]);
  engine.meshes();
}, { iterations: options.iterations, warmup: 0 }));
editMove.cancel();

engine = largeEngine();
engine.state.mode = 'EDIT';
engine.editOverlay();
results.push(time('editOverlay cached (50k faces)', () => engine.editOverlay(), { iterations: 10, warmup: 0 }));

engine = scene20Engine();
results.push(time('execute transform.translate (20 objects)', () => engine.execute('transform.translate', { value: [0.01, 0, 0] })));
results.push(time('undo + redo (20 objects)', () => { engine.undo(); engine.redo(); }));
results.push(time('redoLast (20 objects)', () => engine.redoLast({ value: [0.01, 0, 0] })));
results.push(time('meshes cold (20 objects)', () => {
  for (const object of engine.state.objects) object.mesh = { ...object.mesh };
  engine.meshes();
}));
results.push(time('meshes cached (20 objects)', () => engine.meshes()));
engine = scene20Engine();
engine.createView({ width: 800, height: 600 });
const modal = engine.beginTransform('G', [400, 300], { pivot_point: 'CURSOR' });
let update = 0;
results.push(time('modal transform update x60 (20 objects)', () => {
  for (let index = 0; index < 60; index++) modal.update([400 + (++update % 50), 300], {});
}, { iterations: 1, warmup: 0 }));
modal.cancel();

const saveEngine = largeEngine();
const saved = saveEngine.saveDesign();
results.push(time('saveDesign (50k faces)', () => saveEngine.saveDesign(), { iterations: 2, warmup: 0 }));
results.push(time('loadDesign (50k faces)', () => saveEngine.loadDesign(saved),
  { iterations: 3, warmup: 0, gcBefore: true }));

console.log(JSON.stringify({ node: process.version, faces: largeMesh.faces.length, objects: 20,
  iterations: { warmup: options.warmup, default: options.iterations }, heapAfter: summarizeHeap(), results }, null, 2));
}
