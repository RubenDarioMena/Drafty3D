// Drafty3D Learn's teaching layer (learn/src/coach): the data stays pinned to the lessons Blender
// recorded, the feedback explains with Blender's own labels, and the keymap is Blender's.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { COACH, blueprintPart, predictAt, stepText } from '../learn/src/coach/lessons.js';
import { locate, wrongMenuItem, wrongMode, wrongObject, wrongValue } from '../learn/src/coach/feedback.js';
import { buildKeymap, comboOf, keyName, modalKey } from '../learn/src/coach/keyboard.js';
import { tally, tallyText } from '../learn/src/coach/pointer.js';

const examples = new URL('../learn/public/examples/', import.meta.url);
const json = async path => JSON.parse(await readFile(new URL(path, examples), 'utf8'));
const ui = await json('blender-ui.json');
const timeline = key => json(`${key}/timeline.json`);

test('coach entries stay pinned to the recorded steps (action and control id)', async () => {
  for (const [key, coach] of Object.entries(COACH)) {
    const { steps } = await timeline(key);
    if (coach.steps) {
      assert.equal(coach.steps.length, steps.length, `${key}: one entry per step`);
      coach.steps.forEach(([action, id], index) => {
        assert.equal(steps[index].action, action, `${key} step ${index}`);
        assert.equal(steps[index].id, id, `${key} step ${index}`);
      });
    }
    for (const [index, id] of coach.predict ?? []) assert.equal(steps[index].id, id, `${key} guess at ${index}`);
    for (const part of coach.blueprint?.parts ?? []) assert.ok(part.from <= part.to && part.to < steps.length, `${key} ${part.label}`);
  }
});

test('every Level 1 Watch lesson asks for at least two guesses, only on steps with a place to click', async () => {
  const { lessons } = await json('index.json');
  for (const lesson of lessons.filter(entry => entry.module === 'basics' && entry.mode === 'watch')) {
    const key = `basics/${lesson.example}`;
    const guesses = COACH[key]?.predict ?? [];
    assert.ok(guesses.length >= 2, `${key} has guesses`);
    const { steps } = await timeline(key);
    for (const [index] of guesses) assert.ok(!['orbit', 'zoom', 'pan'].includes(steps[index].action), `${key} ${index}`);
  }
});

test('the project blueprint covers every step once, and goal texts drop the menu paths', async () => {
  const coach = COACH['basics/project-desk'];
  const { steps } = await timeline('basics/project-desk');
  const covered = coach.blueprint.parts.flatMap(part => Array.from({ length: part.to - part.from + 1 }, (_, i) => part.from + i));
  assert.deepEqual(covered, steps.map((_, index) => index));
  steps.forEach((step, index) => assert.doesNotMatch(stepText(coach, index, step), /▸/, `step ${index} names a goal, not a path`));
  assert.equal(blueprintPart(coach, 19).label, 'Stool');
  assert.equal(predictAt(COACH['basics/add-objects'], 0).id, 'menu.mesh_add.cube');
  assert.equal(predictAt(COACH['basics/add-objects'], 2), null);
});

test('feedback names what was picked and how close it was', () => {
  const move = { action: 'menu', id: 'menu.transform_object.move', text: 'Move it up.' };
  assert.deepEqual(locate(ui, 'menu.transform_object.rotate').chain, ['object', 'transform_object']);
  assert.equal(wrongMenuItem(ui, 'menu.transform_object.rotate', move), 'Rotate turns the selection around an axis. Right menu: this step needs another item in it.');
  assert.equal(wrongMenuItem(ui, 'menu.object.duplicate_objects', move), 'Duplicate Objects makes a copy and starts moving it. Right menu (Object), another part of it.');
  assert.equal(wrongMenuItem(ui, 'menu.select_object.all', move), 'Select ▸ All selects every object in the scene. This step is in another header menu.');
  assert.equal(wrongMode('SCULPT'), 'Sculpt Mode shapes the surface like clay. Not this one yet.');
  assert.equal(wrongObject('Marble', { text: 'Select the block.' }, true), "That's Marble. Select the block.");
  assert.equal(wrongObject(null, { text: 'Select the block.' }, true), 'Click right on the object. Select the block.');
  const field = { id: 'redo.transform.translate.value.z', title: 'Move Z' };
  assert.equal(wrongValue({ field, value: 0.3, wanted: 0.5, wantedField: field, formatted: '0.3 m', wantedText: '0.5 m' }), 'Move Z is 0.3 m now. The step asks for 0.5 m.');
  assert.equal(wrongValue({ field: { id: 'x', title: 'Move X' }, value: 1, wanted: 1, wantedField: field }), 'Move X changed. This step is about Move Z.');
});

test('the keymap is Blender\'s: menu shortcuts, Shift A, Tab, 1 2 3 in Edit Mode, the numpad views', () => {
  const object = buildKeymap(ui, 'OBJECT');
  assert.equal(object.get('G').id, 'menu.transform_object.move');
  assert.equal(object.get('G').operator, 'transform.translate');
  assert.equal(object.get('Shift D').id, 'menu.object.duplicate_objects');
  assert.equal(object.get('Shift A').type, 'open');
  assert.equal(object.get('Numpad 1').id, 'menu.view_viewpoint.front');
  assert.equal(object.get('Home').id, 'menu.view.frame_all');
  assert.equal(object.get('Tab').type, 'toggleEdit');
  assert.equal(object.get('3'), undefined);
  const edit = buildKeymap(ui, 'EDIT');
  assert.equal(edit.get('G').id, 'menu.transform.move');
  assert.equal(edit.get('3').value, 'FACE');
  assert.deepEqual(comboOf({ code: 'KeyD', key: 'D', shiftKey: true }), ['Shift', 'D']);
  assert.deepEqual(comboOf({ code: 'Numpad7', key: '7' }), ['Numpad 7']);
  assert.equal(comboOf({ code: 'ShiftLeft', key: 'Shift', shiftKey: true }), null);
  assert.equal(keyName({ code: 'NumpadDecimal', key: '.' }), 'Numpad Period');
});

test('a typed transform: G, an axis, a number, Enter; Scale without an axis is uniform', () => {
  const type = (operator, keys) => keys.reduce((state, key) => (state.done || state.cancel ? state : modalKey(state, key)), { operator, axis: null, text: '' });
  assert.deepEqual(type('transform.translate', ['Z', '0', '.', '5', 'Enter']).done, {
    'redo.transform.translate.value.x': 0, 'redo.transform.translate.value.y': 0, 'redo.transform.translate.value.z': 0.5,
  });
  assert.equal(type('transform.translate', ['1', 'Enter']).error, 'Press X, Y or Z to pick an axis');
  assert.deepEqual(type('transform.resize', ['2', 'Enter']).done, {
    'redo.transform.resize.value.x': 2, 'redo.transform.resize.value.y': 2, 'redo.transform.resize.value.z': 2,
  });
  assert.deepEqual(type('transform.rotate', ['X', '-', '4', '5', 'Enter']).done, { 'redo.transform.rotate.value': -45, 'redo.transform.rotate.orient_axis': 'X' });
  assert.equal(type('object.duplicate_move', ['X', '1', 'Backspace', '2', 'Enter']).done['redo.object.duplicate_move.TRANSFORM_OT_translate.value.x'], 2);
  assert.equal(type('transform.translate', ['Esc']).cancel, true);
});

test('the finish line counts how each step was solved', () => {
  assert.deepEqual(tally([0, 0, 1, 2, 3, null]), { alone: 2, hinted: 2, shown: 1 });
  assert.equal(tallyText([0, 1, 3]), '1 on your own · 1 with a hint · 1 shown');
  assert.equal(tallyText([]), '');
});
