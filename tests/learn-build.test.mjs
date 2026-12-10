// Level 1's free build: goals are judged on the scene, whatever order and tools built it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FormaEngine } from '../learn/src/forma/index.js';
import { BENCH, judgeBench, partsOf } from '../learn/src/build/goals.js';

const judge = engine => Object.fromEntries(judgeBench(partsOf(engine)).map(goal => [goal.id, goal]));

function seat(engine) {
  engine.execute('mesh.primitive_cube_add', {});
  engine.execute('transform.resize', { value: [0.8, 0.2, 0.03] });
  engine.execute('transform.translate', { value: [0, 0, 0.42] });
}

test('an empty scene says where to start, and every goal has a hint ladder', () => {
  const goals = judge(new FormaEngine());
  assert.equal(goals.seat.detail, 'Nothing in the scene yet.');
  assert.match(goals.legs.detail, /make the seat first/);
  for (const id of Object.keys(goals)) assert.equal(BENCH.hints[id]?.length, 2, id);
});

test('the bench passes when built from copies, and when built from new cubes in another order', () => {
  const copies = new FormaEngine();
  seat(copies);
  copies.execute('object.duplicate_move', { value: [0.7, 0, 0] });
  copies.execute('transform.resize', { value: [0.0375, 1, 6.5] });
  copies.execute('transform.translate', { value: [0, 0, -0.225] });
  copies.execute('object.duplicate_move', { value: [-1.4, 0, 0] });
  copies.execute('object.select_set', { name: 'Cube' });
  copies.execute('object.duplicate_move', { value: [0, 0.18, 0.18] });
  copies.execute('transform.resize', { value: [1, 0.1, 5] });
  copies.execute('transform.rotate', { value: 15 * Math.PI / 180, orient_axis: 'X', orient_type: 'GLOBAL' });
  copies.execute('object.select_set', { name: 'Cube' });
  copies.execute('object.rename', { name: 'Seat' });
  assert.deepEqual(Object.values(judge(copies)).map(goal => goal.done), [true, true, true, true]);

  // Legs first, from new cubes placed with the add operator's own Location, backrest tilted the other way.
  const fresh = new FormaEngine();
  for (const x of [-0.7, 0.7]) {
    fresh.execute('mesh.primitive_cube_add', { location: [x, 0, 0.195] });
    fresh.execute('transform.resize', { value: [0.03, 0.2, 0.195] });
  }
  assert.equal(judge(fresh).legs.done, false);
  fresh.execute('mesh.primitive_cube_add', { location: [0, -0.18, 0.6] });
  fresh.execute('transform.resize', { value: [0.8, 0.02, 0.15] });
  fresh.execute('transform.rotate', { value: -12 * Math.PI / 180, orient_axis: 'X', orient_type: 'GLOBAL' });
  seat(fresh);
  fresh.execute('object.rename', { name: 'Seat' });
  assert.deepEqual(Object.values(judge(fresh)).map(goal => goal.done), [true, true, true, true]);
});

test('a near miss says what is off, in numbers', () => {
  const engine = new FormaEngine();
  engine.execute('mesh.primitive_cube_add', {});
  engine.execute('transform.resize', { value: [0.8, 0.2, 0.03] });
  engine.execute('transform.translate', { value: [0, 0, 0.4] });
  assert.equal(judge(engine).seat.detail, 'Closest part is 1.6 m × 0.4 m × 0.06 m, top at 0.43 m.');
  engine.redoLast({ value: [0, 0, 0.42] });
  assert.equal(judge(engine).seat.done, true);
  engine.execute('object.duplicate_move', { value: [0, 0.18, 0.18] });
  engine.execute('transform.resize', { value: [1, 0.1, 5] });
  engine.execute('transform.rotate', { value: 30 * Math.PI / 180, orient_axis: 'X', orient_type: 'GLOBAL' });
  assert.match(judge(engine).back.detail, /^The backrest is tilted 30° around X/);
  engine.execute('object.rename', { name: 'Seat' });
  assert.equal(judge(engine).name.detail, 'Something is called “Seat”, but it is not the seat.');
});
