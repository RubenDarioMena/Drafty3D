// The contract between FlashCraft's CAD editor and the SolidCraft engine: every command, field
// and result shape the app relies on. Run after every SolidCraft tag bump (UPSTREAM.md); a failure
// here names what changed upstream before a person ever sees it on a phone.
//   node --test cad/engine/contract.test.mjs        (after cad/engine/build.sh)
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';

const require = createRequire(import.meta.url);
const { CadEngine } = require('./pkg-node/flashcraft_cad_engine.js');

const near = (a, b, tol = 1e-3) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} != ${b}`);
const timings = [];

function session() {
  const engine = new CadEngine();
  const run = (id, params = {}) => {
    const started = performance.now();
    const result = JSON.parse(engine.execute(id, JSON.stringify(params)));
    timings.push([id, performance.now() - started]);
    return result;
  };
  const volume = () => run('inspect.measure').total?.volume_mm3 ?? 0;
  const inspect = () => run('document.inspect', { timeline: 'summary', bodies: 'names', sketch_counts: true });
  return { engine, run, volume, inspect };
}

// The reference part: 60 x 40 x 10 plate driven by W, four vertical edges rounded r3, a Ø5 hole.
function referencePart(s) {
  s.run('parameters.add', { name: 'W', expression: '60' });
  const sketch = s.run('sketch.create', { plane: 'XY' });
  const rect = s.run('sketch.rectangle.two_point', { p0: [0, 0], p1: ['W', 40] });
  s.run('sketch.finish');
  const extrude = s.run('solid.extrude', { distance: '10', operation: 'auto', sketch: sketch.name });
  const fillet = s.run('solid.fillet', { edges: [[0, 0, 5], [60, 0, 5], [60, 40, 5], [0, 40, 5]], radius: '3' });
  const hole = s.run('solid.hole', { position: ['W/2', 20, 10], diameter: '5' });
  return { sketch, rect, extrude, fillet, hole };
}

const plate = (w) => w * 40 * 10 - 4 * (9 - Math.PI * 9 / 4) * 10 - Math.PI * 2.5 * 2.5 * 10;

test('command registry has every command the editor sends', () => {
  const ids = new Set(JSON.parse(new CadEngine().listCommands()).map(c => c.id));
  for (const id of [
    'parameters.add', 'parameters.change', 'parameters.list',
    'sketch.create', 'sketch.rectangle.two_point', 'sketch.circle.center', 'sketch.finish', 'sketch.cancel',
    'solid.extrude', 'solid.fillet', 'solid.hole',
    'timeline.inspect', 'timeline.suppress', 'timeline.roll_to', 'timeline.delete',
    'document.inspect', 'inspect.measure', 'edit.checkpoint', 'edit.restore_checkpoint', 'edit.undo', 'edit.redo',
  ]) assert.ok(ids.has(id), `missing command ${id}`);
});

test('reference part builds with the expected volume and follows W', () => {
  const s = session();
  const part = referencePart(s);
  assert.equal(part.extrude.name, 'Extrude1');
  assert.ok(Array.isArray(part.rect.created.curves) && part.rect.created.curves.length === 4, 'rectangle reports its curves');
  near(s.volume(), plate(60), 2e-3);
  s.run('parameters.change', { name: 'W', expression: '80' });
  near(s.volume(), plate(80), 2e-3);
});

test('document.inspect gives the state the editor shows', () => {
  const s = session();
  referencePart(s);
  const state = s.inspect();
  const types = state.timeline.map(f => f.type.toLowerCase());
  ['sketch', 'extrude', 'fillet', 'hole'].forEach((t, i) => assert.ok(types[i]?.startsWith(t), `timeline[${i}] is ${types[i]}, expected ${t}`));
  for (const f of state.timeline) assert.ok(f.id !== undefined && f.name && f.type, 'timeline entries have id, name and type');
  assert.equal(typeof state.undo, 'number');
  assert.equal(typeof state.redo, 'number');
  assert.equal(state.marker, state.timeline.length);
  const sk = state.sketches[0];
  assert.deepEqual(sk.plane.origin, [0, 0, 0]);
  assert.deepEqual(sk.plane.x_dir, [1, 0, 0]);
  assert.deepEqual(sk.plane.y_dir, [0, 1, 0]);
  assert.ok(state.bodies.includes('Body1'));
});

test('feature inputs are editable through parameters.change (the Adjust panel)', () => {
  const s = session();
  const { extrude } = referencePart(s);
  const info = s.run('timeline.inspect', { feature: extrude.name });
  const distance = info.inputs.find(i => i.label === 'Distance');
  assert.ok(distance?.param, 'extrude exposes a Distance input with a parameter name');
  s.run('parameters.change', { name: distance.param, expression: '20' });
  near(s.volume(), plate(60) * 2, 2e-3);
});

test('checkpoint restore cancels an operation, forget keeps it', () => {
  const s = session();
  referencePart(s);
  const before = s.volume();
  let { checkpoint } = s.run('edit.checkpoint');
  s.run('solid.hole', { position: [10, 10, 10], diameter: '4' });
  assert.ok(s.volume() < before);
  s.run('edit.restore_checkpoint', { checkpoint });
  near(s.volume(), before);
  ({ checkpoint } = s.run('edit.checkpoint'));
  s.run('solid.hole', { position: [10, 10, 10], diameter: '4' });
  s.run('edit.restore_checkpoint', { checkpoint, forget: true });
  assert.ok(s.volume() < before);
});

test('history: suppress, roll back and delete', () => {
  const s = session();
  const { hole, fillet } = referencePart(s);
  const full = s.volume();
  s.run('timeline.suppress', { feature: hole.name });
  assert.ok(s.volume() > full);
  s.run('timeline.suppress', { feature: hole.name });
  near(s.volume(), full);
  s.run('timeline.roll_to', { feature: fillet.name });
  assert.equal(s.inspect().marker, 3);
  s.run('timeline.roll_to', { position: 'end' });
  const deleted = s.run('timeline.delete', { feature: hole.name });
  assert.ok(deleted.deleted.length >= 1);
});

test('undo and redo', () => {
  const s = session();
  referencePart(s);
  const full = s.volume();
  s.engine.undo();
  assert.ok(s.volume() > full, 'undo removes the hole');
  s.engine.redo();
  near(s.volume(), full);
});

test('sketch on a face, a circle and a profile-limited cut', () => {
  const s = session();
  referencePart(s);
  const before = s.volume();
  s.run('sketch.create', { plane: { face: [15, 10, 10] } });
  const state = s.inspect();
  near(state.sketches.at(-1).plane.origin[2], 10);
  const circle = s.run('sketch.circle.center', { center: [15, 10], diameter: '6' });
  const curves = circle.created?.curves ?? circle.curves;
  assert.ok(curves?.length, 'circle reports its curves');
  s.run('sketch.finish');
  // A face sketch's normal points out of the material: a cut goes the negative way.
  const cut = s.run('solid.extrude', { distance: '3', operation: 'cut', direction: 'negative', profiles: [{ curves }] });
  assert.equal(cut.warning, null);
  near(before - s.volume(), Math.PI * 9 * 3, 1e-2);
  s.run('sketch.create', { plane: 'XZ' });
  s.run('sketch.cancel');
});

test('display meshes have the shape the viewport reads', () => {
  const s = session();
  referencePart(s);
  const meshes = Array.from(s.engine.displayMeshes());
  assert.equal(meshes.length, 1);
  const [m] = meshes;
  assert.equal(m.name, 'Body1');
  assert.ok(m.positions instanceof Float32Array && m.normals instanceof Float32Array && m.indices instanceof Uint32Array);
  assert.equal(m.positions.length, m.normals.length);
  assert.equal(m.indices.length % 3, 0);
});

test('export STEP and STL, save and load', () => {
  const s = session();
  referencePart(s);
  const step = Buffer.from(s.engine.exportBytes('step')).toString('latin1');
  assert.ok(step.startsWith('ISO-10303-21;'));
  assert.match(step, /MANIFOLD_SOLID_BREP|BREP_WITH_VOIDS/);
  const stl = Buffer.from(s.engine.exportBytes('stl'));
  assert.equal(stl.length, 84 + 50 * stl.readUInt32LE(80));
  const saved = s.engine.saveDesign();
  const other = new CadEngine();
  other.loadDesign(saved);
  near(JSON.parse(other.execute('inspect.measure', '{}')).total.volume_mm3, s.volume());
});

test('report size and timings', async () => {
  const wasm = await readFile(new URL('./pkg/flashcraft_cad_engine_bg.wasm', import.meta.url)).catch(() => null);
  if (wasm) console.log(`wasm: ${(wasm.length / 1048576).toFixed(1)} MB raw, ${(gzipSync(wasm, { level: 9 }).length / 1048576).toFixed(1)} MB gzip`);
  const slow = timings.filter(([, ms]) => ms > 50).map(([id, ms]) => `${id} ${ms.toFixed(0)} ms`);
  console.log(`slowest commands: ${slow.sort((a, b) => parseFloat(b.split(' ')[1]) - parseFloat(a.split(' ')[1])).slice(0, 8).join(', ')}`);
});
