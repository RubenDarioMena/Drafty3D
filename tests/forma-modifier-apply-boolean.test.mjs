import assert from 'node:assert/strict';
import test from 'node:test';
import { FormaEngine } from '../learn/src/forma/index.js';
import { diagnose, runScript } from '../learn/src/forma-agent/index.js';

function summary(engine, name) {
  const { solid, genus, shells, volume, bbox } = diagnose(engine.evaluatedMesh(name));
  const round = values => values.map(value => Math.round(value * 1e9) / 1e9);
  return { solid, genus, shells, volume: Math.round(volume * 1e15) / 1e15, min: round(bbox.min), max: round(bbox.max) };
}

test('applying a Boolean modifier bakes the evaluated result', () => {
  const setup = `units mm
a = box size=(10, 10, 10) at=(5, 0, 0) rot=(0, 0, 30)
b = cylinder r=2 h=20 at=(6, 1, 0) rot=(10, 0, 0)
a | +boolean difference b`;
  const live = new FormaEngine();
  runScript(live, setup);
  const applied = new FormaEngine();
  runScript(applied, `${setup}\na | applymods`);
  assert.equal(applied.snapshot().objects.find(object => object.name === 'a').modifiers.length, 0);
  assert.deepEqual(summary(applied, 'a'), summary(live, 'a'));
  assert.equal(summary(applied, 'a').genus, 1);
});

test('applying a Boolean modifier uses the evaluated cutter', () => {
  const setup = `units mm
a = box size=(20, 20, 4)
b = cylinder r=2 h=10 at=(-6, 0, 0) | +array count=3 offset=(1.5, 0, 0)
a | +boolean difference b`;
  const live = new FormaEngine();
  runScript(live, setup);
  const applied = new FormaEngine();
  runScript(applied, `${setup}\na | applymods`);
  assert.deepEqual(summary(applied, 'a'), summary(live, 'a'));
  assert.equal(summary(applied, 'a').genus, 3);
});
