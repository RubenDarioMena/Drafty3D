// "Where is it?": a short round of retrieval practice on level 1's menus and keys. Pure, tested in
// tests/learn-build.test.mjs; the page is drill-mode.js.
import { locate, wrongMenuItem } from '../coach/feedback.js';
import { buildKeymap, comboText } from '../coach/keyboard.js';

/** Level 1's items, all in Object Mode's header: what the lessons use and the free build needs. */
export const DRILL_ITEMS = [
  'menu.mesh_add.cube', 'menu.mesh_add.cylinder', 'menu.mesh_add.uv_sphere',
  'menu.transform_object.move', 'menu.transform_object.rotate', 'menu.transform_object.scale',
  'menu.object.duplicate_objects', 'menu.object.delete', 'menu.select_object.all',
  'menu.view.frame_all', 'menu.view_viewpoint.front', 'menu.view_viewpoint.top', 'menu.view_viewpoint.right',
];

// Menu labels that need their menu to make sense alone.
const NAMES = { 'menu.select_object.all': 'Select All', 'menu.view_viewpoint.front': 'Front view',
  'menu.view_viewpoint.top': 'Top view', 'menu.view_viewpoint.right': 'Right view' };

const shuffle = (items, random) => {
  const list = [...items];
  for (let index = list.length - 1; index > 0; index--) {
    const other = Math.floor(random() * (index + 1));
    [list[index], list[other]] = [list[other], list[index]];
  }
  return list;
};

/** A round: some "find it in the menus", some "press its keys"; an item with keys is asked one way. */
export function makeRound(ui, { size = 8, random = Math.random } = {}) {
  return shuffle(DRILL_ITEMS, random).slice(0, size).map((id, index) => {
    const place = locate(ui, id);
    const kind = place.shortcut && index % 2 ? 'key' : 'where';
    const label = NAMES[id] ?? place.label;
    return { kind, id, label, shortcut: place.shortcut, header: place.header,
      prompt: kind === 'key' ? `Press the keys for ${label}.` : `Find ${label} in the header menus.` };
  });
}

/** The path a learner follows to an item: "Object ▸ Transform ▸ Move". */
export function pathText(ui, id) {
  const place = locate(ui, id);
  const names = place.chain.slice(1).map(key => {
    for (const menu of Object.values(ui.view3d.menus)) {
      const item = menu.items.find(candidate => candidate.kind === 'menu' && candidate.menu === key);
      if (item) return item.label;
    }
    return key;
  });
  return [place.header, ...names, place.label].join(' ▸ ');
}

export function answerWhere(ui, question, pickedId) {
  if (pickedId === question.id) return { right: true, text: `✓ ${pathText(ui, question.id)}${question.shortcut ? ` · keys: ${comboText(question.shortcut)}` : ''}` };
  const text = wrongMenuItem(ui, pickedId, { action: 'menu', id: question.id })
    .replace('is not this step.', 'is a different item.').replace('Right menu: this step needs another item in it.', 'Right menu, another item in it.')
    .replace('This step is in another header menu.', 'It is in another header menu.');
  return { right: false, text };
}

export function answerKey(ui, question, combo) {
  const pressed = comboText(combo);
  if (pressed === comboText(question.shortcut)) return { right: true, text: `✓ ${pressed}: ${question.label}.` };
  const action = buildKeymap(ui, 'OBJECT').get(pressed);
  const did = action ? `${pressed} is ${action.label}${action.type === 'open' ? ' (a menu)' : ''}.` : `${pressed} does nothing in Object Mode.`;
  return { right: false, text: `${did} Try again.` };
}

/** Round state: a miss comes back two questions later, once; the score counts first tries. */
export class DrillRound {
  constructor(questions) {
    this.queue = questions.map(question => ({ ...question, tries: 0 }));
    this.total = questions.length;
    this.firstTry = 0;
    this.missed = [];
  }

  get current() { return this.queue[0] ?? null; }
  get done() { return !this.queue.length; }
  get position() { return this.total - this.queue.filter(question => !question.again).length + 1; }

  /** Record an answer; returns true when the round moves to the next question. */
  record(right) {
    const question = this.current;
    question.tries++;
    if (right) {
      if (question.tries === 1 && !question.again) this.firstTry++;
      this.queue.shift();
      return true;
    }
    if (question.tries === 1 && !question.again) this.missed.push(question.label);
    return false;
  }

  /** "Show me": the answer is shown and the question comes back later in the round. */
  reveal() {
    const question = this.queue.shift();
    if (question.tries === 0 && !question.again) this.missed.push(question.label);
    if (!question.again) this.queue.splice(Math.min(2, this.queue.length), 0, { ...question, tries: 0, again: true });
    return question;
  }
}
