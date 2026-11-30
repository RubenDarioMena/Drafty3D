import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { FormaEngine } from '../learn/src/forma/index.js';
import { smoothEvaluationBytes } from '../learn/src/modifiers/smooth.js';
import { solidifyEvaluationBytes } from '../learn/src/modifiers/solidify.js';

// The per-modifier evaluation cache must give the same display output as a fresh engine
// after any sequence of property edits and visibility toggles (including in-place SMOOTH).
function grid(n, withInfluenceGroup = false) {
  const verts = [], faces = [];
  for (let y = 0; y <= n; y++) for (let x = 0; x <= n; x++) verts.push([x / n, y / n, Math.sin(x * 0.7) * Math.cos(y * 0.4) * 0.1]);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const a = y * (n + 1) + x; faces.push([a, a + 1, a + n + 2, a + n + 1]); }
  return { verts, faces, selection: { verts: [], edges: [], faces: [] },
    ...(withInfluenceGroup ? { vertexGroups: ['Influence'],
      vertexGroupWeights: verts.map((_, index) => {
        const x = index % (n + 1), y = Math.floor(index / (n + 1));
        return { Influence: Math.min(1, 0.2 + 0.8 * (x + y) / (2 * n)) };
      }) } : {}) };
}
const modifiers = () => [
  { type: 'WAVE', name: 'Wave', height: 0.05, show_viewport: true },
  { type: 'SMOOTH', name: 'Sm', factor: 0.3, iterations: 2, show_viewport: true },
  { type: 'TRIANGULATE', name: 'Tri', quad_method: 'BEAUTY', ngon_method: 'BEAUTY', show_viewport: true },
  { type: 'SMOOTH', name: 'Sm2', factor: 0.2, iterations: 1, show_viewport: true },
  { type: 'SOLIDIFY', name: 'Shell', thickness: 0.02, offset: -1, show_viewport: true },
];
const editModifiers = () => [
  { type: 'SMOOTH', name: 'Surface Smooth', factor: 0.1, iterations: 1, show_viewport: true },
  { type: 'TRIANGULATE', name: 'Triangulate', quad_method: 'FIXED', ngon_method: 'BEAUTY', show_viewport: true },
  { type: 'WEIGHTED_NORMAL', name: 'Weighted Normals', weight: 50, show_viewport: true },
  { type: 'SOLIDIFY', name: 'Shell', thickness: 0.01, offset: -1, show_viewport: true },
];
const incrementalEditModifiers = ({ iterations, quadMethod = 'FIXED', factor = 0.5,
  vertexGroup = '', cast = false }) => [
  { type: 'SMOOTH', name: 'Surface Smooth', factor, iterations, vertex_group: vertexGroup, show_viewport: true },
  { type: 'TRIANGULATE', name: 'Triangulate', quad_method: quadMethod, ngon_method: 'BEAUTY', show_viewport: true },
  { type: 'WEIGHTED_NORMAL', name: 'Weighted Normals', weight: 50, show_viewport: true },
  { type: 'SOLIDIFY', name: 'Shell', thickness: 0.01, offset: -1, show_viewport: true },
  ...(cast ? [{ type: 'CAST', name: 'Cast', factor: 0.25, cast_type: 'SPHERE', show_viewport: true }] : []),
];
const engine = () => new FormaEngine({ objects: [{ name: 'G', mesh: grid(12), modifiers: modifiers(),
  collections: ['Main'], location: [0, 0, 0] }], collections: [{ name: 'Main' }], active: 'G', selected: ['G'] });
function hashValue(hash, value) {
  if (ArrayBuffer.isView(value)) {
    hash.update(`view:${value.constructor.name}:${value.length}:`);
    hash.update(new Uint8Array(value.buffer, value.byteOffset, value.byteLength));
  } else if (Array.isArray(value)) {
    hash.update(`array:${value.length}[`);
    for (const item of value) hashValue(hash, item);
    hash.update(']');
  } else if (value && typeof value === 'object') {
    const keys = Object.keys(value).filter(key => key !== 'material').sort();
    hash.update(`object:${keys.length}{`);
    for (const key of keys) { hash.update(`${key}:`); hashValue(hash, value[key]); }
    hash.update('}');
  } else hash.update(`${typeof value}:${JSON.stringify(value)}`);
}
const digest = e => {
  const hash = createHash('sha256');
  hashValue(hash, e.meshes());
  return hash.digest('hex');
};
const FLOAT32_RELATIVE_EPSILON = 2 ** -23;
function assertFloat32Equivalent(actual, expected, label, path = '$') {
  if (typeof actual === 'number' && typeof expected === 'number') {
    if (Number.isInteger(actual) && Number.isInteger(expected)) assert.equal(actual, expected, `${label} ${path}`);
    else assert.ok(Math.abs(actual - expected) <= FLOAT32_RELATIVE_EPSILON * Math.max(1, Math.abs(actual), Math.abs(expected)),
      `${label} ${path}: ${actual} differs from ${expected} by more than Float32 precision`);
  } else if (Array.isArray(actual) && Array.isArray(expected)) {
    assert.equal(actual.length, expected.length, `${label} ${path} length`);
    actual.forEach((value, index) => assertFloat32Equivalent(value, expected[index], label, `${path}[${index}]`));
  } else if (actual && expected && typeof actual === 'object' && typeof expected === 'object') {
    const actualKeys = Object.keys(actual).filter(key => key !== 'material').sort();
    const expectedKeys = Object.keys(expected).filter(key => key !== 'material').sort();
    assert.deepEqual(actualKeys, expectedKeys, `${label} ${path} keys`);
    for (const key of actualKeys) assertFloat32Equivalent(actual[key], expected[key], label, `${path}.${key}`);
  } else assert.equal(actual, expected, `${label} ${path}`);
}
const compareFloat32Meshes = (actual, expected, label) => assertFloat32Equivalent(
  JSON.parse(JSON.stringify(actual.meshes(), (key, value) => ArrayBuffer.isView(value) ? Array.from(value) : key === 'material' ? undefined : value)),
  JSON.parse(JSON.stringify(expected.meshes(), (key, value) => ArrayBuffer.isView(value) ? Array.from(value) : key === 'material' ? undefined : value)),
  label);
function reproGrid(n) {
  const verts = [], faces = [];
  for (let y = 0; y <= n; y++) for (let x = 0; x <= n; x++) {
    verts.push([x / n, y / n, Math.sin(x * 0.3) * 0.05]);
  }
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const a = y * (n + 1) + x;
    faces.push([a, a + 1, a + n + 2, a + n + 1]);
  }
  return { verts, faces, selection: { verts: [], edges: [], faces: [] } };
}
function vertexDigest(mesh) {
  const hash = createHash('sha256');
  for (const [id, point] of mesh.verts) {
    hash.update(`${id}:`);
    hash.update(new Uint8Array(point.buffer, point.byteOffset, point.byteLength));
  }
  return hash.digest('hex');
}
const stageLabels = ['SMOOTH', 'TRIANGULATE', 'WEIGHTED_NORMAL', 'SOLIDIFY'];
function assertStagesMatch(cached, fresh, label) {
  for (let index = 0; index < stageLabels.length; index++) {
    const slot = JSON.stringify(['G', index]);
    const actual = cached._modifierEvaluationCache.entries.get(slot)?.mesh;
    const expected = fresh._modifierEvaluationCache.entries.get(slot)?.mesh;
    assert.ok(actual && expected, `${label} ${stageLabels[index]} cache entry exists`);
    assert.equal(vertexDigest(actual), vertexDigest(expected), `${label} ${stageLabels[index]} stage`);
  }
}
const set = (e, [modifier, property, value]) => e.execute('object.modifier_set_property', { modifier, property, value });

test('incremental modifier bookkeeping is lazy in Object Mode, budgeted in Edit Mode and dropped on exit', () => {
  const cached = new FormaEngine({ objects: [{ name: 'G', mesh: grid(18), modifiers: editModifiers(),
    collections: ['Main'] }], collections: [{ name: 'Main' }], active: 'G', selected: ['G'] });
  cached.meshes();
  const smooth = cached._modifierEvaluationCache.entries.get(JSON.stringify(['G', 0]));
  const solidify = cached._modifierEvaluationCache.entries.get(JSON.stringify(['G', 3]));
  assert.equal(smoothEvaluationBytes(smooth.mesh), 0, 'cold Object Mode Smooth keeps no snapshots');
  assert.equal(solidifyEvaluationBytes(solidify.mesh), 0, 'cold Object Mode Solidify keeps no edit maps');
  assert.equal(smooth.stateBytes + solidify.stateBytes, 0);
  assert.equal(cached._modifierEvaluationCache.auxiliaryBytes.get('G') ?? 0, 0,
    'cold Object Mode display keeps no refresh maps');

  cached.state.mode = 'EDIT';
  cached.state.objects[0].mesh.selection.verts = [9 * 19 + 9];
  cached.meshes();
  const modal = cached.beginTransform('G', [400, 300], {
    view: cached.createView({ width: 800, height: 600 }), pivot_point: 'MEDIAN' });
  modal.update([403, 299]);
  cached.meshes();
  const editSmooth = cached._modifierEvaluationCache.entries.get(JSON.stringify(['G', 0]));
  const editSolidify = cached._modifierEvaluationCache.entries.get(JSON.stringify(['G', 3]));
  assert.ok(smoothEvaluationBytes(editSmooth.mesh) > 0, 'first incremental update retains Smooth snapshots');
  assert.ok(solidifyEvaluationBytes(editSolidify.mesh) > 0, 'first incremental update retains Solidify maps');
  assert.equal(editSmooth.stateBytes, smoothEvaluationBytes(editSmooth.mesh));
  assert.equal(editSolidify.stateBytes, solidifyEvaluationBytes(editSolidify.mesh));
  assert.ok(cached._modifierEvaluationCache.auxiliaryBytes.get('G') > 0,
    'Edit Mode display refresh maps count against the same cache budget');
  assert.ok(cached._modifierEvaluationCache.memoryBytes <= cached.modifierCacheBudgetBytes);

  const fresh = new FormaEngine(structuredClone(cached.state));
  assert.equal(digest(cached), digest(fresh), 'first incremental update stays byte-exact');
  modal.update([406, 298]);
  assert.equal(digest(cached), digest(new FormaEngine(structuredClone(cached.state))),
    'retained incremental state stays byte-exact');
  modal.cancel();
  cached.execute('object.mode_set', { mode: 'OBJECT' });
  assert.equal(smoothEvaluationBytes(editSmooth.mesh), 0, 'Smooth snapshots are released on mode exit');
  assert.equal(solidifyEvaluationBytes(editSolidify.mesh), 0, 'Solidify maps are released on mode exit');
  const exitedSmooth = cached._modifierEvaluationCache.entries.get(JSON.stringify(['G', 0]));
  const exitedSolidify = cached._modifierEvaluationCache.entries.get(JSON.stringify(['G', 3]));
  assert.equal(exitedSmooth.stateBytes + exitedSolidify.stateBytes, 0);
  assert.equal(cached._modifierEvaluationCache.auxiliaryBytes.get('G') ?? 0, 0);
  assert.ok(cached._modifierEvaluationCache.memoryBytes <= cached.modifierCacheBudgetBytes);
});

test('modifier evaluation cache matches a fresh engine after edits and toggles', () => {
  const steps = [['Sm', 'factor', 0.6], ['Sm2', 'iterations', 3], ['Wave', 'height', 0.2],
    ['Sm', 'factor', 0.3], ['Sm2', 'iterations', 1], ['Wave', 'height', 0.05]];
  const cached = engine();
  const initial = digest(cached);
  steps.forEach((step, index) => {
    set(cached, step);
    const fresh = engine();
    for (const previous of steps.slice(0, index + 1)) set(fresh, previous);
    assert.equal(digest(cached), digest(fresh), `after step ${index}`);
  });
  cached.execute('object.modifier_toggle', { modifier: 'Sm', show_viewport: false });
  cached.meshes();
  cached.execute('object.modifier_toggle', { modifier: 'Sm', show_viewport: true });
  assert.equal(digest(cached), initial);
});

test('incremental Edit Mode moves match fresh modifier evaluation through undo, redo, multi-vertex and extrude', () => {
  const cached = new FormaEngine({ objects: [{ name: 'G', mesh: grid(12), modifiers: editModifiers(),
    collections: ['Main'] }], collections: [{ name: 'Main' }], active: 'G', selected: ['G'], mode: 'EDIT' });
  cached.state.objects[0].mesh.selection.verts = [0];
  const compareFresh = label => {
    const fresh = new FormaEngine(structuredClone(cached.state));
    assert.equal(digest(cached), digest(fresh), label);
  };

  compareFresh('initial');
  cached.execute('transform.translate', { value: [0.2, -0.1, 0.15] });
  compareFresh('move one vertex');
  assert.equal(cached.undo(), true);
  compareFresh('undo');
  assert.equal(cached.redo(), true);
  compareFresh('redo');

  cached.state.objects[0].mesh.selection = { verts: [0, 1, 14], edges: [], faces: [] };
  cached.execute('transform.translate', { value: [-0.07, 0.03, 0.11] });
  compareFresh('move several vertices');

  const view = cached.createView({ width: 800, height: 600 });
  const modal = cached.beginTransform('G', [400, 300], { view, pivot_point: 'MEDIAN' });
  modal.update([402, 301]);
  compareFresh('modal move');
  modal.cancel();
  compareFresh('modal cancel');

  cached.state.objects[0].mesh.selection = { verts: [], edges: [], faces: [0] };
  cached.execute('mesh.extrude_region_move', { 'TRANSFORM_OT_translate.value': [0, 0, 0.04] });
  compareFresh('extrude topology change');
  cached.execute('transform.translate', { value: [0.025, 0.01, -0.02] });
  compareFresh('move after topology change');
});

for (const [iterations, quadMethod] of [[1, 'FIXED'], [2, 'FIXED_ALTERNATE'], [3, 'BEAUTY']]) {
  test(`incremental ${iterations}-iteration SMOOTH modal moves match fresh evaluation with ${quadMethod} triangulation`, () => {
    const cached = new FormaEngine({ objects: [{ name: 'G', mesh: grid(48),
      modifiers: incrementalEditModifiers({ iterations, quadMethod }), collections: ['Main'] }],
      collections: [{ name: 'Main' }], active: 'G', selected: ['G'], mode: 'EDIT' });
    cached.state.objects[0].mesh.selection.verts = [24 * 49 + 24, 24 * 49 + 25, 20 * 49 + 19];
    cached.meshes();
    const compareFresh = label => compareFloat32Meshes(cached,
      new FormaEngine(structuredClone(cached.state)), label);
    const view = cached.createView({ width: 800, height: 600 });
    const modal = cached.beginTransform('G', [400, 300], { view, pivot_point: 'MEDIAN' });
    for (let step = 1; step <= 6; step++) {
      modal.update([400 + step * 3, 300 - step]);
      compareFresh(`modal step ${step}`);
    }
    modal.confirm();
    compareFresh('confirmed modal move');
  });
}

test('120x120 incremental SMOOTH repro cases match fresh stage bytes at iterations 1-6 and boundaries', () => {
  const cases = [
    { iterations: 5, selection: [7300, 7301, 500], steps: 6, label: 'five iterations, multi-vertex interior' },
    { iterations: 4, selection: [7300], steps: 6, label: 'four iterations, interior' },
    { iterations: 3, selection: [0], steps: 6, label: 'three iterations, corner' },
    { iterations: 3, selection: [0, 120, 14640], steps: 6, label: 'three iterations, mixed corners and edge' },
    { iterations: 1, selection: [7300], steps: 1, label: 'one iteration, interior' },
    { iterations: 2, selection: [7300], steps: 1, label: 'two iterations, interior' },
    { iterations: 6, selection: [7300], steps: 1, label: 'six iterations, interior' },
    { iterations: 3, selection: [120], steps: 1, label: 'three iterations, edge' },
  ];
  for (const scenario of cases) {
    const cached = new FormaEngine({ objects: [{ name: 'G', mesh: reproGrid(120),
      modifiers: incrementalEditModifiers({ iterations: scenario.iterations, quadMethod: 'BEAUTY' }),
      collections: ['Main'] }], collections: [{ name: 'Main' }], active: 'G', selected: ['G'], mode: 'EDIT' });
    cached.state.objects[0].mesh.selection.verts = scenario.selection;
    cached.meshes();
    const modal = cached.beginTransform('G', [400, 300], {
      view: cached.createView({ width: 800, height: 600 }), pivot_point: 'MEDIAN' });
    for (let step = 1; step <= scenario.steps; step++) {
      modal.update([400 + step * 3, 300 - step]);
      const fresh = new FormaEngine(structuredClone(cached.state));
      assert.equal(digest(cached), digest(fresh), `${scenario.label} display byte digest at step ${step}`);
      assertStagesMatch(cached, fresh, `${scenario.label} step ${step}`);
    }
    modal.cancel();
  }
});

test('incremental SMOOTH handles grouped boundary moves, CAST fallback and undo while a modal move is active', () => {
  const cached = new FormaEngine({ objects: [{ name: 'G', mesh: grid(24, true),
    modifiers: incrementalEditModifiers({ iterations: 3, factor: 0.73, vertexGroup: 'Influence', cast: true }),
    collections: ['Main'] }], collections: [{ name: 'Main' }], active: 'G', selected: ['G'], mode: 'EDIT' });
  cached.state.objects[0].mesh.selection.verts = [0, 1, 25];
  cached.meshes();
  const compareFresh = label => compareFloat32Meshes(cached,
    new FormaEngine(structuredClone(cached.state)), label);

  cached.execute('transform.translate', { value: [0.025, -0.01, 0.035] });
  compareFresh('committed boundary move');
  const view = cached.createView({ width: 800, height: 600 });
  const modal = cached.beginTransform('G', [400, 300], { view, pivot_point: 'MEDIAN' });
  modal.update([406, 298]);
  compareFresh('boundary move during modal');
  assert.equal(cached.undo(), true);
  compareFresh('undo during modal');
});

test('broad SMOOTH dirty regions fall back to full evaluation and retain a correct modal baseline', () => {
  const cached = new FormaEngine({ objects: [{ name: 'G', mesh: grid(24),
    modifiers: incrementalEditModifiers({ iterations: 3 }), collections: ['Main'] }],
    collections: [{ name: 'Main' }], active: 'G', selected: ['G'], mode: 'EDIT' });
  cached.state.objects[0].mesh.selection.verts = Array.from({ length: 300 }, (_, index) => index);
  cached.meshes();
  const compareFresh = label => compareFloat32Meshes(cached,
    new FormaEngine(structuredClone(cached.state)), label);
  const modal = cached.beginTransform('G', [400, 300], {
    view: cached.createView({ width: 800, height: 600 }), pivot_point: 'MEDIAN' });
  modal.update([402, 301]);
  compareFresh('broad modal update');
  modal.update([405, 302]);
  compareFresh('second broad modal update after full fallback');
});
