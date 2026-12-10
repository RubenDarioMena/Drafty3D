// "Where is it?": Object Mode's real header menus (blender-ui.json) and keys, asked from memory.
import { comboOf } from '../coach/keyboard.js';
import { lessonProgress, saveLessonProgress } from '../progress.js';
import { DrillRound, answerKey, answerWhere, makeRound, pathText } from './drill.js';

const $ = id => document.getElementById(id);
export const DRILL_KEY = 'basics/drill';

export class DrillMode {
  constructor({ ui, toast }) {
    this.ui = ui;
    this.toast = toast;
    this.dom = { root: $('drill'), header: $('drill-header'), prompt: $('drill-prompt'), count: $('drill-count'),
      feedback: $('drill-feedback'), layer: $('drill-menu-layer'), reveal: $('drill-reveal'), summary: $('drill-summary'),
      question: $('drill-question') };
  }

  start() {
    this.dom.root.hidden = false;
    this.abort = new AbortController();
    const { signal } = this.abort;
    window.addEventListener('keydown', event => this.onKey(event), { signal });
    this.dom.layer.addEventListener('pointerdown', event => { if (event.target === this.dom.layer) this.closeMenus(); }, { signal });
    this.dom.reveal.addEventListener('click', () => this.reveal(), { signal });
    $('drill-again').addEventListener('click', () => this.newRound(), { signal });
    this.newRound();
  }

  stop() {
    this.abort?.abort();
    this.closeMenus();
    this.dom.root.hidden = true;
  }

  newRound() {
    this.round = new DrillRound(makeRound(this.ui));
    this.dom.summary.hidden = true;
    this.dom.question.hidden = false;
    this.ask();
  }

  ask() {
    this.closeMenus();
    const question = this.round.current;
    if (!question) return this.finish();
    this.dom.count.textContent = question.again ? 'Again, from memory' : `Question ${this.round.position} of ${this.round.total}`;
    this.dom.prompt.textContent = question.prompt;
    this.dom.prompt.dataset.item = question.id;
    this.dom.feedback.textContent = '';
    this.dom.feedback.className = 'drill-feedback';
    this.dom.root.dataset.kind = question.kind;
    this.renderHeader();
  }

  answer(result) {
    const moved = this.round.record(result.right);
    this.dom.feedback.textContent = result.text;
    this.dom.feedback.className = `drill-feedback ${result.right ? 'right' : 'wrong'}`;
    // A click on a menu item closes the menus, as in Blender, right or wrong.
    this.closeMenus();
    if (moved) {
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.ask(), 1100);
    }
  }

  reveal() {
    const question = this.round.reveal();
    const keys = question.shortcut ? ` · keys: ${question.shortcut.join(' ')}` : '';
    this.toast(`${question.label}: ${pathText(this.ui, question.id)}${keys}. It comes back in a moment.`);
    this.ask();
  }

  finish() {
    const { firstTry, total, missed } = this.round;
    const best = Math.max(firstTry, lessonProgress(DRILL_KEY).best ?? 0);
    saveLessonProgress(DRILL_KEY, { best, completed: true });
    this.dom.question.hidden = true;
    this.dom.summary.hidden = false;
    $('drill-score').textContent = `${firstTry} of ${total} on the first try.`;
    $('drill-missed').textContent = missed.length ? `Worth another look: ${[...new Set(missed)].join(', ')}.` : 'Nothing missed.';
  }

  // ---------- the header and its cascading menus ----------
  renderHeader() {
    const keyQuestion = this.round.current?.kind === 'key';
    this.dom.header.replaceChildren(...this.ui.view3d.header.OBJECT.map(entry => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'header-menu-button';
      button.textContent = entry.label;
      button.disabled = keyQuestion;
      button.addEventListener('click', () => {
        const rect = button.getBoundingClientRect();
        this.openMenu(entry.menu, rect.left, rect.bottom + 2, 0);
      });
      button.addEventListener('pointerenter', () => {
        if (!this.menus?.length || this.menus[0].key === entry.menu) return;
        const rect = button.getBoundingClientRect();
        this.openMenu(entry.menu, rect.left, rect.bottom + 2, 0);
      });
      return button;
    }));
  }

  openMenu(key, x, y, depth) {
    const data = this.ui.view3d.menus[key];
    if (!data) return;
    this.menus ??= [];
    for (const open of this.menus.splice(depth)) open.node.remove();
    const menu = document.createElement('div');
    menu.className = 'menu header-menu drill-menu';
    menu.setAttribute('role', 'menu');
    for (const item of data.items) {
      if (item.separator) {
        const line = document.createElement('div');
        line.className = 'menu-sep';
        menu.append(line);
        continue;
      }
      const button = document.createElement('button');
      button.type = 'button';
      button.setAttribute('role', 'menuitem');
      const label = document.createElement('span');
      label.textContent = item.label;
      const side = document.createElement('span');
      side.className = 'item-shortcut';
      side.textContent = item.kind === 'menu' ? '▸' : item.shortcut?.keys.join(' ') ?? '';
      button.append(label, side);
      const submenu = item.kind === 'menu' && this.ui.view3d.menus[item.menu];
      if (item.kind === 'menu' && !submenu) button.disabled = true;
      if (item.kind === 'toggle') button.disabled = true;
      const openSubmenu = () => {
        const rect = button.getBoundingClientRect();
        this.openMenu(item.menu, rect.right - 2, rect.top - 4, depth + 1);
      };
      if (submenu) {
        button.addEventListener('pointerenter', openSubmenu);
        button.addEventListener('click', openSubmenu);
      } else {
        button.addEventListener('pointerenter', () => { for (const open of this.menus.splice(depth + 1)) open.node.remove(); });
        button.addEventListener('click', () => this.answer(answerWhere(this.ui, this.round.current, item.id)));
      }
      menu.append(button);
    }
    this.dom.layer.append(menu);
    this.dom.layer.classList.add('open');
    menu.style.left = `${Math.max(8, Math.min(x, window.innerWidth - menu.offsetWidth - 8))}px`;
    menu.style.top = `${Math.max(8, Math.min(y, window.innerHeight - menu.offsetHeight - 8))}px`;
    this.menus.push({ key, node: menu });
  }

  closeMenus() {
    for (const open of this.menus ?? []) open.node.remove();
    this.menus = [];
    this.dom.layer.classList.remove('open');
  }

  onKey(event) {
    if (event.key === 'Escape') { this.closeMenus(); return; }
    const question = this.round?.current;
    if (!question || question.kind !== 'key') return;
    const combo = comboOf(event);
    if (!combo) return;
    event.preventDefault();
    this.answer(answerKey(this.ui, question, combo));
  }
}
