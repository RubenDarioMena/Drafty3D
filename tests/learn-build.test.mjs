// Level 1's free build: goals are judged on the scene, whatever order and tools built it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FormaEngine } from '../learn/src/forma/index.js';
import { BENCH, judgeBench, partsOf } from '../learn/src/build/goals.js';
import { angleParam } from '../learn/src/build/angles.js';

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
  copies.execute('transform.rotate', { value: angleParam(15), orient_axis: 'X', orient_type: 'GLOBAL' });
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
  fresh.execute('transform.rotate', { value: angleParam(-12), orient_axis: 'X', orient_type: 'GLOBAL' });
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
  engine.execute('transform.rotate', { value: angleParam(30), orient_axis: 'X', orient_type: 'GLOBAL' });
  assert.match(judge(engine).back.detail, /^The backrest is tilted 30° around X/);
  engine.execute('object.rename', { name: 'Seat' });
  assert.equal(judge(engine).name.detail, 'Something is called “Seat”, but it is not the seat.');
});

test('"Where is it?" asks level 1 items from Object Mode\'s header; a miss says what was picked and comes back', async () => {
  const { readFile } = await import('node:fs/promises');
  const { DRILL_ITEMS, DrillRound, answerKey, answerWhere, makeRound, pathText } = await import('../learn/src/drill/drill.js');
  const ui = JSON.parse(await readFile(new URL('../learn/public/examples/blender-ui.json', import.meta.url), 'utf8'));
  const headers = new Set(ui.view3d.header.OBJECT.map(entry => entry.label));
  for (const id of DRILL_ITEMS) assert.ok(headers.has(pathText(ui, id).split(' ▸ ')[0]), id);
  assert.equal(pathText(ui, 'menu.transform_object.move'), 'Object ▸ Transform ▸ Move');

  const round = makeRound(ui, { random: () => 0.3 });
  assert.equal(round.length, 8);
  assert.ok(round.every(question => question.kind === 'where' || question.shortcut), 'a key question has keys');
  assert.ok(round.some(question => question.kind === 'key') && round.some(question => question.kind === 'where'));

  const duplicate = { id: 'menu.object.duplicate_objects', label: 'Duplicate Objects', shortcut: ['Shift', 'D'] };
  assert.equal(answerKey(ui, duplicate, ['Alt', 'D']).text, 'Alt D is Duplicate Linked. Try again.');
  assert.equal(answerKey(ui, duplicate, ['Shift', 'A']).text, 'Shift A is Add (a menu). Try again.');
  assert.equal(answerKey(ui, duplicate, ['Shift', 'D']).right, true);
  assert.equal(answerWhere(ui, duplicate, 'menu.object.duplicate_linked').text,
    'Duplicate Linked (Alt D) is a different item. Right menu, another item in it.');
  assert.equal(answerWhere(ui, duplicate, 'menu.object.duplicate_objects').text, '✓ Object ▸ Duplicate Objects · keys: Shift D');

  const state = new DrillRound(round.slice(0, 3));
  assert.equal(state.record(false), false);
  assert.equal(state.record(true), true);
  state.reveal();
  assert.equal(state.queue.length, 2, 'the revealed question comes back');
  assert.equal(state.queue[1].again, true);
  while (!state.done) state.record(true);
  assert.equal(state.firstTry, 1);
  assert.equal(state.missed.length, 2);
});

test('the skill map reads saved progress: not yet, seen, with help, on your own, each with its next lesson', async () => {
  const { SKILLS, skillMap } = await import('../learn/src/skills.js');
  const { readFile } = await import('node:fs/promises');
  const catalog = JSON.parse(await readFile(new URL('../learn/public/examples/index.json', import.meta.url), 'utf8'));
  const keys = new Set(catalog.lessons.map(lesson => `${lesson.module}/${lesson.example}`));
  for (const skill of SKILLS) for (const key of [skill.watch, skill.practice]) if (key) assert.ok(keys.has(key), key);

  const saved = {
    'basics/look-around': { completed: true },
    'basics/add-objects': { completed: true },
    'basics/add-shapes': { completed: true, levels: [0, 0, 0, 0, 1] },
    'basics/arrange-blocks': { completed: true, levels: [0, 0, 3, 3, 0, 0, 0, 0] },
    'basics/project-desk': { completed: true, levels: [0, 0, 0, 0, 0] },
    'basics/drill': { best: 5 },
  };
  const map = Object.fromEntries(skillMap(key => saved[key] ?? {}).map(skill => [skill.id, skill]));
  assert.deepEqual(map.view.next, { href: '#/lesson/basics/tower-tour', label: 'Practice' });
  assert.equal(map.view.text, 'Seen');
  assert.equal(map.add.text, 'On your own');
  assert.equal(map.add.next, null);
  assert.equal(map.transform.text, 'With help');
  assert.deepEqual(map.transform.next, { href: '#/lesson/basics/arrange-blocks', label: 'Practice again' });
  assert.equal(map.organize.text, 'Not yet');
  assert.deepEqual(map.organize.next, { href: '#/lesson/basics/fence', label: 'Watch' });
  assert.equal(map.project.text, 'On your own');
  assert.deepEqual(map.project.next, { href: 'forma.html?challenge=bench', label: 'Free build' });
  assert.equal(map.recall.text, 'With help');
  assert.deepEqual(map.recall.next, { href: '#/drill/basics', label: 'Drill again' });
});
