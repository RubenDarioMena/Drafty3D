// Course lessons inside the Blender-like UI (forma-blender.html#/lesson/<module>/<example>).
// The scene is a live Forma document. Watch replays every recorded step through the real menus,
// panels and Outliner of this UI; Your turn compares what the learner does with the same replay.
// The translation from Blender's recording to Forma commands lives in ../forma-course/
// (docs/learn/forma-course.md).
import { gsap } from 'gsap';
import { createLoader } from '../viewer.js';
import { Narrator } from '../narrator.js';
import { Cursor, wait } from '../cursor.js';
import { lessonProgress, saveLastLesson, saveLessonProgress } from '../progress.js';
import { applyPlan, menuIndex, mergeRedo } from '../forma-course/steps.js';
import { engineDifferences } from '../forma-course/compare.js';
import { applyViewState, blendViews, currentViewState, viewState } from '../forma-course/camera.js';
import { formaLessonHref, isFormaLesson } from '../forma-course/lessons.js';
import { ReferenceStates, replayLesson, seekStep } from '../forma-course/replay.js';
import { el, button } from './ui.js';

const LEVELS = { basics: 1, modeling: 2, modifiers: 3 };
const keyOf = lesson => `${lesson.module}/${lesson.example}`;
const SILENT_PREFIXES = ['object.mode_set', 'mesh.select_mode', 'forma.select', 'object.select_', 'object.hide_', 'object.rename', 'outliner.'];
const silent = id => SILENT_PREFIXES.some(prefix => id.startsWith(prefix)) || (id.startsWith('object.modifier_') && id !== 'object.modifier_add');
const norm = text => String(text ?? '').replace(/[…\s]+/g, ' ').trim().toLowerCase();

/** Loads the lesson and starts it. Lessons of Levels 4–5 go back to the prerecorded player. */
export async function startLesson(host, route) {
  const examples = new URL('./examples/', document.baseURI);
  const fetchJson = async path => {
    const response = await fetch(new URL(path, examples));
    if (!response.ok) throw new Error(`${path}: ${response.status}`);
    return response.json();
  };
  const [catalog, blenderUI] = await Promise.all([fetchJson('index.json'), fetchJson('blender-ui.json')]);
  const lesson = catalog.lessons.find(candidate => candidate.module === route.module && candidate.example === route.example);
  if (!lesson || !isFormaLesson(lesson)) {
    location.replace(lesson ? `index.html#/lesson/${keyOf(lesson)}` : 'index.html#/');
    return null;
  }
  host.report('Loading lesson…');
  const timeline = await fetchJson(lesson.timeline);
  const folder = new URL(lesson.timeline.replace(/[^/]+$/, ''), examples);
  const triangles = timeline.initial.mesh ? await glbTriangles(new URL(timeline.initial.mesh, folder).href) : new Map();
  const menus = menuIndex(blenderUI);
  const { states, plans } = replayLesson(timeline, triangles, menus);
  const player = new LessonPlayer(host, { lesson, catalog, timeline, blenderUI, menus, states, plans });
  player.start();
  return player;
}

/** The triangles of every object in a lesson glb, in each object's local Blender space (Z up). */
async function glbTriangles(url) {
  const gltf = await createLoader().loadAsync(url);
  const objects = new Map();
  gltf.scene.traverse(node => {
    if (!node.isMesh) return;
    // GLTFLoader keeps Blender's name in userData; a mesh with several primitives is a group's child.
    const owner = node.userData?.name ? node : node.parent;
    const name = owner?.userData?.name ?? node.name;
    const position = node.geometry.getAttribute('position');
    const index = node.geometry.getIndex();
    const count = index ? index.count : position.count;
    const corner = i => { const j = index ? index.getX(i) : i; return [position.getX(j), -position.getZ(j), position.getY(j)]; };
    const triangles = objects.get(name) ?? [];
    for (let i = 0; i + 2 < count; i += 3) triangles.push([corner(i), corner(i + 1), corner(i + 2)]);
    objects.set(name, triangles);
  });
  return objects;
}

class LessonPlayer {
  constructor(host, { lesson, catalog, timeline, blenderUI, menus, states, plans }) {
    Object.assign(this, { host, lesson, catalog, timeline, blenderUI, menus, states, plans });
    this.key = keyOf(lesson);
    this.watch = timeline.mode === 'watch';
    this.references = new ReferenceStates(states);
    this.index = -1;            // -1: the introduction; steps.length: the end
    this.at = 0;                // the saved state the live engine was last brought to
    this.expected = null;       // engine revision after Watch's last step (anything else: the learner edited)
    this.runId = 0;
    this.auto = false;
    this.solved = new Set();
    this.priorHelps = 0;        // helps used in an earlier visit of this Your turn
    this.helped = new Set();
    this.misses = [];           // controls a step could not find (shown in the console, read by browser tests)
    this.labels = fieldLabels(blenderUI);
    host.ui.lesson = { sculpt: timeline.steps.some(step => step.action === 'set_mode' && step.value === 'SCULPT') };
    this.build();
    this.cursor = new Cursor(this.cursorNode);
    this.narrator = new Narrator(this.voice);
  }

  // ── Panel ────────────────────────────────────────────────────────────────
  build() {
    const { lesson } = this;
    const app = document.getElementById('app');
    app.dataset.lesson = this.watch ? 'watch' : 'your-turn';
    document.title = `${lesson.title} · Forma lesson`;
    this.count = el('span', { className: 'bl-lesson-count' });
    this.voice = el('button', { type: 'button', className: 'bl-lesson-voice' });
    this.text = el('p', { className: 'bl-lesson-text', attrs: { 'aria-live': 'polite' } });
    this.path = el('span', { className: 'bl-lesson-path' });
    this.keys = el('span', { className: 'bl-lesson-keys' });
    this.clue = el('p', { className: 'bl-lesson-clue', hidden: true });
    this.bar = el('span', { className: 'bl-lesson-bar' });
    this.controls = el('div', { className: 'bl-lesson-controls' });
    const level = LEVELS[lesson.module];
    const head = el('div', { className: 'bl-lesson-head' }, [
      el('a', { className: 'bl-lesson-link', href: `index.html#/level/${lesson.module}`, textContent: '‹ Course' }),
      el('span', { className: 'bl-lesson-level', textContent: `Level ${level} · ${this.watch ? 'Watch' : 'Your turn'}` }),
      el('strong', { className: 'bl-lesson-title', textContent: lesson.title }),
      this.count,
      el('span', { className: 'bl-lesson-spacer' }),
      this.voice,
      el('a', { className: 'bl-lesson-link', href: `index.html?player=simple#/lesson/${this.key}`, textContent: 'Simple player', title: 'Open this lesson in the compact player (the one used on phones)' }),
    ]);
    const main = el('div', { className: 'bl-lesson-main' }, [this.text, el('div', { className: 'bl-lesson-meta' }, [this.path, this.keys]), this.clue]);
    const panel = el('section', { className: 'bl-lesson', attrs: { 'aria-label': 'Lesson' } }, [head, el('div', { className: 'bl-lesson-body' }, [main, this.controls]), el('div', { className: 'bl-lesson-progress' }, this.bar)]);
    panel.addEventListener('keydown', event => event.stopPropagation());
    document.getElementById('bl-timeline').replaceChildren(panel);
    this.cursorNode = el('div', { className: 'bl-lesson-cursor', attrs: { 'aria-hidden': 'true' } });
    this.cursorNode.innerHTML = '<svg viewBox="0 0 24 24" width="24" height="24"><path d="M4 2l15 11.5-6.6.9 3.9 7.2-2.6 1.4-3.9-7.3L4 20z" fill="#fff" stroke="#111" stroke-width="1.4" stroke-linejoin="round"/></svg><span class="ripple"></span>';
    document.body.append(this.cursorNode);
    this.panel = panel;
  }

  setControls(buttons) { this.controls.replaceChildren(...buttons.filter(Boolean)); }

  show({ text, count, step = null, clue = '' }) {
    this.text.textContent = text ?? '';
    this.count.textContent = count ?? '';
    const labels = step && this.plans[this.timeline.steps.indexOf(step)]?.ui.menu;
    this.path.textContent = labels?.every(Boolean) ? labels.join(' ▸ ') : '';
    this.keys.replaceChildren();
    for (const [i, key] of (step?.shortcut?.keys ?? []).entries()) {
      if (i) this.keys.append('+');
      this.keys.append(el('kbd', { textContent: key }));
    }
    if (step?.shortcut?.context) this.keys.append(el('span', { className: 'bl-lesson-context', textContent: step.shortcut.context }));
    this.showClue(clue);
    const total = this.timeline.steps.length;
    this.bar.style.width = `${Math.max(0, Math.min(1, (this.index + 1) / total)) * 100}%`;
    this.narrator.say(text);
  }

  showClue(text, kind = '') {
    this.clue.textContent = text;
    this.clue.hidden = !text;
    this.clue.dataset.kind = kind;
  }

  // ── Start / seek ─────────────────────────────────────────────────────────
  start() {
    const { host, timeline } = this;
    saveLastLesson(this.key);
    this.seek(0);
    this.applyCamera(timeline.initial.camera, 0);
    host.report(this.watch ? 'Watch: press Next to play each step' : 'Your turn: do each step in the interface');
    // Like the simple player, a lesson opens where the learner left it.
    const saved = lessonProgress(this.key);
    if (this.watch) this.resumeWatch(saved.lastStep ?? -1);
    else this.beginTurn(saved);
    host.engine.onChange(({ type }) => { if (!this.watch && type !== 'view') this.scheduleCheck(); if (!this.watch && type === 'view') this.scheduleCheck(true); });
    for (const type of ['view', 'mode', 'proportional', 'propsTab']) host.hooks.addEventListener(type, event => { if (!this.watch) { this.events.push([type, event.detail]); this.scheduleCheck(); } });
  }

  /** The live engine at the saved state before step `index`, with the UI state Blender had then. */
  seek(index) {
    const { host, timeline } = this;
    host.closeMenus();
    seekStep(host.engine, this.states, this.plans, index);
    this.at = index;
    this.expected = host.snap().revision;
    const before = index > 0 ? timeline.steps[index - 1] : null;
    host.setSculptPreview(before?.after?.mode === 'SCULPT');
    host.ui.proportional = Boolean(stateBefore(timeline, index, 'proportional'));
    const panelStep = timeline.steps.slice(0, index).findLast(step => step.action === 'select_panel' || step.modifier);
    if (timeline.initial.panel || panelStep) host.ui.propsTab = panelStep ? 'modifiers' : timeline.initial.panel.split('.').pop() === 'modifier' ? 'modifiers' : 'object';
    // A step that adjusts the last operation finds it in Adjust Last Operation, as after doing it by hand.
    const adjusting = Boolean(this.plans[index]?.redo && !this.plans[index].commands.length);
    host.ui.adjust = adjusting ? { visible: true, open: true, key: this.expected, rendered: null } : { ...host.ui.adjust, visible: false };
    host.renderChrome();
  }

  // ── Watch ────────────────────────────────────────────────────────────────
  intro() {
    this.runId += 1;
    this.index = -1;
    this.seek(0);
    this.applyCamera(this.timeline.initial.camera, 0.4);
    this.show({ text: this.timeline.initial.text, count: `${this.timeline.steps.length} steps` });
    this.watchControls();
  }

  /** The scene after step `index`, as if the learner had just watched it. */
  resumeWatch(index) {
    const total = this.timeline.steps.length;
    if (index < 0 || index >= total - 1) { this.intro(); return; }
    this.runId += 1;
    this.seek(index + 1);
    this.index = index;
    const step = this.timeline.steps[index];
    this.applyCamera(this.cameraAt(index), 0);
    this.show({ text: step.text, count: `Step ${index + 1} of ${total}`, step });
    this.watchControls();
  }

  /** Blender's camera after step `index` (the last one recorded up to there). */
  cameraAt(index) {
    return this.timeline.steps.slice(0, index + 1).findLast(step => step.camera)?.camera ?? this.timeline.initial.camera;
  }

  watchControls() {
    const total = this.timeline.steps.length;
    const end = this.index >= total;
    this.setControls([
      button({ label: 'Restart', className: 'bl-lesson-btn', onClick: () => this.intro(), disabled: this.index < 0 }),
      button({ label: '‹ Back', className: 'bl-lesson-btn', onClick: () => this.play(this.index - 1), disabled: this.index <= 0 }),
      button({ label: 'Replay step', className: 'bl-lesson-btn', onClick: () => this.play(this.index), disabled: this.index < 0 || end }),
      end ? this.nextLessonButton() : button({ label: this.index < 0 ? 'Start ›' : 'Next ›', className: 'bl-lesson-btn is-primary', onClick: () => this.play(this.index + 1) }),
      el('label', { className: 'bl-lesson-auto' }, [Object.assign(el('input', { type: 'checkbox' }), { checked: this.auto, onchange: event => { this.auto = event.target.checked; if (this.auto && !this.busy && this.index < total) this.play(this.index + 1); } }), 'Auto']),
    ]);
  }

  async play(index) {
    const { timeline, host } = this;
    const total = timeline.steps.length;
    if (index < 0) { this.intro(); return; }
    if (index >= total) { this.finish(); return; }
    const run = ++this.runId;
    // Jumping, or the learner changed the scene since the last step: start from the saved state.
    if (index !== this.at || host.snap().revision !== this.expected) this.seek(index);
    this.index = index;
    const step = timeline.steps[index];
    this.busy = true;
    this.watchControls();
    this.show({ text: step.text, count: `Step ${index + 1} of ${total}`, step });
    try {
      await this.perform(index, run);
    } catch (error) {
      console.warn('Lesson step failed, loading the recorded result instead', error);
      if (run === this.runId) this.seek(index + 1);
    }
    if (run !== this.runId) return;
    this.busy = false;
    this.at = index + 1;
    this.expected = host.snap().revision;
    this.verify(index);
    const progress = lessonProgress(this.key);
    saveLessonProgress(this.key, { lastStep: index, completed: Boolean(progress.completed) || index === total - 1 });
    if (index === total - 1) this.show({ text: `${step.text} ${timeline.outro ?? ''}`.trim(), count: 'Finished', step });
    this.watchControls();
    if (this.auto && index < total - 1) {
      await this.narrator.idle();
      await wait(0.7);
      if (run === this.runId && this.auto) this.play(index + 1);
    }
  }

  finish() {
    this.runId += 1;
    this.index = this.timeline.steps.length;
    this.show({ text: this.timeline.outro ?? 'Lesson finished.', count: 'Finished' });
    if (this.watch) this.watchControls();
    else this.turnControls();
  }

  /** Reports (in the console) when the live engine left the reference replay, then follows it. */
  verify(index) {
    const differences = engineDifferences(this.host.engine, this.references.at(index + 1));
    if (!differences.length) return;
    console.warn(`Lesson step ${index}: the live scene differs from the replay`, differences);
    this.seek(index + 1);
  }

  nextLessonButton() {
    const at = this.catalog.lessons.indexOf(this.lesson);
    const next = this.catalog.lessons[at + 1];
    if (!next) return el('a', { className: 'bl-lesson-btn is-primary', href: 'index.html#/', textContent: 'Back to the course' });
    const href = isFormaLesson(next) ? formaLessonHref(next) : `index.html#/lesson/${keyOf(next)}`;
    return el('a', { className: 'bl-lesson-btn is-primary', href, textContent: `Next: ${next.title} ›` });
  }

  // ── Doing a step in the UI ───────────────────────────────────────────────
  async perform(index, run) {
    const { host } = this;
    const plan = this.plans[index];
    const { step, ui } = plan;
    const alive = () => run === this.runId;
    const duration = Math.max(0.6, Math.min(2.2, step.duration ?? 1.2));
    switch (step.action) {
      case 'orbit': case 'zoom': case 'pan': {
        const rect = host.region.getBoundingClientRect();
        const center = [rect.left + rect.width / 2, rect.top + rect.height / 2];
        await this.cursor.moveToPoint(center[0], center[1], 0.5);
        const [dx, dy] = Array.isArray(step.value) ? step.value : [0, -Number(step.value) * 0.03];
        const progress = { t: 0 };
        const drag = new Promise(resolve => gsap.to(progress, { t: 1, duration, ease: 'power1.inOut', onComplete: resolve, onInterrupt: resolve,
          onUpdate: () => this.cursor.place(center[0] + dx * rect.width * 0.8 * progress.t, center[1] + dy * rect.height * 0.8 * progress.t) }));
        await Promise.all([this.applyCamera(ui.camera, duration), drag]);
        this.cursor.hide();
        return;
      }
      case 'menu': {
        await this.openMenuPath(ui.menu, alive);
        if (!alive()) return;
        if (ui.view === 'ALL') host.frameAll();
        else if (ui.view) host.setView(ui.view);
        else if (ui.modal) host.report(`${ui.menu?.at(-1) ?? 'Tool'}: in Forma the next step makes the cut`, 'info');
        else this.execute(plan);
        break;
      }
      case 'redo_value': {
        const field = this.adjustField(step);
        if (!field) this.miss('Adjust Last Operation field', step.id, this.labels.redo.get(step.id) ?? step.id);
        await this.point(field ?? document.getElementById('bl-adjust'), alive);
        this.execute(plan);
        break;
      }
      case 'tap': {
        await this.pointAtWorld(step.value, alive);
        this.execute(plan);
        break;
      }
      case 'loop_cut': {
        await this.pointAtWorld(step.value, alive);
        this.execute(plan);
        break;
      }
      case 'knife': {
        const points = step.knife?.points ?? step.value ?? [];
        for (const point of points) { await this.pointAtWorld(point, alive); if (!alive()) return; }
        this.execute(plan);
        break;
      }
      case 'outliner_select': case 'rename': {
        await this.point(this.outlinerRow(step.target ?? step.value), alive);
        this.execute(plan);
        break;
      }
      case 'outliner_hide': {
        await this.point(this.outlinerRow(step.value)?.querySelector('.bl-ol-toggle'), alive);
        this.execute(plan);
        break;
      }
      case 'set_mode': {
        await this.point(document.querySelector('#bl-v3d-left .bl-mode'), alive);
        host.setSculptPreview(Boolean(ui.sculpt));
        this.execute(plan);
        host.renderChrome();
        break;
      }
      case 'select_mode': {
        const label = { VERT: 'Vertex', EDGE: 'Edge', FACE: 'Face' }[step.value];
        await this.point(document.querySelector(`#bl-v3d-left .bl-seg-btn[aria-label="${label}"]`), alive);
        this.execute(plan);
        break;
      }
      case 'proportional': {
        await this.point(document.querySelector('.bl-proportional'), alive);
        host.setProportional(Boolean(ui.proportional));
        break;
      }
      case 'select_panel': {
        await this.point(document.querySelector('#bl-props-tabs [data-tab="modifiers"]'), alive);
        host.ctx.showPropertiesTab('modifiers');
        break;
      }
      case 'add_modifier': case 'set_value': case 'toggle_modifier': case 'move_modifier': case 'apply_modifier': {
        if (host.ui.propsTab !== 'modifiers') host.ctx.showPropertiesTab('modifiers');
        await wait(0.05);
        await this.point(this.modifierTarget(step), alive);
        this.execute(plan);
        break;
      }
      default:
        this.execute(plan);
    }
    if (!alive()) return;
    this.cursor.hide();
    if (ui.camera) await this.applyCamera(ui.camera, 0.7);
  }

  /** Runs a plan through the UI's own run(), so Adjust Last Operation opens as it would by hand. */
  execute(plan) {
    const { host } = this;
    for (const { id, params } of plan.commands) {
      if (!host.run(id, params, { open: !silent(id) })) throw new Error(`${id} failed`);
    }
    if (plan.redo) {
      host.engine.redoLast(mergeRedo(host.snap().history.lastCommand?.params, plan.redo));
      host.ui.adjust = { ...host.ui.adjust, visible: true, open: true, key: host.snap().revision };
    }
  }

  applyCamera(record, duration = 0.7) {
    if (!record) return Promise.resolve();
    const { view } = this.host;
    const { state } = viewState(record, view.width / view.height);
    this.host.ui.autoOrtho = state.projection === 'ORTHO' && Boolean(state.viewUp);
    if (!duration || matchMedia('(prefers-reduced-motion: reduce)').matches) { applyViewState(view, state); return Promise.resolve(); }
    const from = currentViewState(view);
    const progress = { t: 0 };
    gsap.killTweensOf(this.cameraTween ?? {});
    this.cameraTween = progress;
    return new Promise(resolve => gsap.to(progress, { t: 1, duration, ease: 'power2.inOut',
      onUpdate: () => applyViewState(view, blendViews(from, state, progress.t)),
      onComplete: resolve, onInterrupt: resolve }));
  }

  // ── Finding the controls a step uses ─────────────────────────────────────
  miss(kind, path, missing) {
    this.misses.push({ step: this.index, kind, path, missing });
    console.info(`Lesson step ${this.index + 1}: ${kind} "${missing}" not found in this UI`, path);
  }

  async point(target, alive = () => true, what = 'control') {
    if (!target) this.miss(what, null, what);
    if (!target || !alive()) return;
    target.classList.add('bl-lesson-target');
    await this.cursor.moveTo(target, 0.5);
    if (alive()) await this.cursor.tap();
    target.classList.remove('bl-lesson-target');
  }

  async pointAtWorld(point, alive) {
    if (!Array.isArray(point) || point.length !== 3 || !alive()) return;
    const screen = this.host.view.worldToScreen(point);
    const rect = this.host.region.getBoundingClientRect();
    await this.cursor.moveToPoint(rect.left + screen.x, rect.top + screen.y, 0.55);
    if (alive()) await this.cursor.tap();
  }

  async openMenuPath(labels, alive) {
    const { host } = this;
    if (!labels?.length || labels.some(label => !label)) return false;
    host.closeMenus();
    const top = [...document.querySelectorAll('#bl-v3d-left .bl-menubar-item')].find(node => norm(node.textContent) === norm(labels[0]));
    if (!top) { this.miss('menu', labels, labels[0]); return false; }
    await this.cursor.moveTo(top, 0.5);
    if (!alive()) return false;
    await this.cursor.tap();
    top.click();
    await wait(0.2);
    for (const label of labels.slice(1)) {
      if (!alive()) { host.closeMenus(); return false; }
      const row = this.menuRow(label);
      if (!row) { this.miss('menu', labels, label); host.closeMenus(); return false; }
      row.classList.add('is-open');
      await this.cursor.moveTo(row, 0.4);
      if (row.getAttribute('aria-haspopup')) { row.click(); await wait(0.2); }
      else { await this.cursor.tap(); await wait(0.1); }
    }
    host.closeMenus();
    return true;
  }

  /** A row of the innermost open menu by its label (Blender's label; Forma's may add "…"). */
  menuRow(label) {
    const menus = [...document.querySelectorAll('body > .bl-menu')];
    const rows = [...(menus.at(-1)?.querySelectorAll('.bl-menu-item') ?? [])];
    const text = row => norm(row.querySelector('.bl-menu-label')?.textContent);
    return rows.find(row => text(row) === norm(label)) ?? rows.find(row => text(row).startsWith(norm(label))) ?? null;
  }

  outlinerRow(name) {
    return [...document.querySelectorAll('#bl-outliner-tree .bl-ol-row')].find(row => row.querySelector('.bl-ol-name')?.textContent === name) ?? null;
  }

  /** The Adjust Last Operation control a redo step sets (one input of a vector for .x/.y/.z). */
  adjustField(step) {
    const body = document.getElementById('bl-adjust-body');
    const axis = /\.([xyz])$/.exec(step.id)?.[1];
    if (!axis) return findField(body, this.labels.redo.get(step.id), leafLabel(step.id));
    // Blender labels a vector's first row "Move X" and the next ones "Y", "Z".
    const first = this.labels.redo.get(step.id.replace(/[xyz]$/, 'x')) ?? '';
    const vector = findField(body, first.replace(/\s*X$/, ''), leafLabel(step.id.slice(0, -2)));
    return vector?.querySelectorAll('.fx-num-input')['xyz'.indexOf(axis)] ?? null;
  }

  modifierTarget(step) {
    const content = document.getElementById('bl-props-content');
    if (step.action === 'add_modifier') return content.querySelector('.bl-add-modifier');
    const panels = [...content.querySelectorAll('.bl-modifier')];
    const title = this.labels.modifiers.get(step.modifier);
    const match = panels.find(node => norm(node.querySelector('.bl-panel-head')?.textContent).startsWith(norm(title)));
    if (!match) this.miss('modifier panel', step.modifier, title ?? step.modifier);
    const panel = match ?? panels[0];
    if (!panel) return content;
    if (step.action === 'toggle_modifier') return panel.querySelector('.bl-toggle') ?? panel;
    if (step.action === 'apply_modifier' || step.action === 'move_modifier') return panel.querySelectorAll('.bl-toggle')[2] ?? panel;
    const field = findField(panel, this.labels.fields.get(step.id), leafLabel(step.id));
    if (!field) this.miss('modifier field', step.id, this.labels.fields.get(step.id) ?? step.id);
    return field ?? panel;
  }

  // ── Your turn ────────────────────────────────────────────────────────────
  /** Starts Your turn, from the saved progress when there is some (`saved`), else from step 1. */
  beginTurn(saved = null) {
    const total = this.timeline.steps.length;
    const resume = saved && !saved.completed ? Math.min(saved.solved ?? 0, total - 1) : 0;
    this.runId += 1;
    this.events = [];
    this.solved = new Set(Array.from({ length: resume }, (_, index) => index));
    this.helped = new Set();
    this.priorHelps = resume ? saved.helps ?? 0 : 0;
    this.busy = false;
    this.index = resume;
    this.seek(resume);
    this.applyCamera(resume ? this.cameraAt(resume - 1) : this.timeline.initial.camera, 0);
    if (saved?.completed) {
      // Done before: show the finished piece, with Try again.
      this.priorHelps = saved.helps ?? 0;
      this.seek(total);
      this.applyCamera(this.cameraAt(total - 1), 0);
      this.turnFinished();
      return;
    }
    if (!saved) saveLessonProgress(this.key, { solved: 0, helps: 0, completed: false });
    this.turnStep(resume, resume ? null : this.timeline.initial.text);
  }

  turnStep(index, intro = null) {
    const { timeline, host } = this;
    const total = timeline.steps.length;
    if (index >= total) { this.turnFinished(); return; }
    this.index = index;
    this.events = [];
    this.advancing = false;
    this.startRevision = host.snap().revision;
    this.startView = currentViewState(host.view);
    const step = timeline.steps[index];
    const guided = ['loop_cut', 'knife'].includes(step.action);
    this.show({ text: intro ? `${intro} ${step.text}` : step.text, count: `Step ${index + 1} of ${total}`, step,
      clue: guided ? 'Forma has no interactive Loop Cut or Knife yet: press Show me and the cut is made for you.' : '' });
    this.turnControls();
  }

  turnControls() {
    const total = this.timeline.steps.length;
    if (this.index >= total) {
      this.setControls([
        button({ label: 'Try again', className: 'bl-lesson-btn', onClick: () => this.beginTurn() }),
        this.nextLessonButton(),
      ]);
      return;
    }
    const step = this.timeline.steps[this.index];
    this.setControls([
      step.help ? button({ label: 'Hint', className: 'bl-lesson-btn', onClick: () => this.hint() }) : null,
      button({ label: 'Show me', className: 'bl-lesson-btn is-primary', onClick: () => this.showMe() }),
      button({ label: 'Restart', className: 'bl-lesson-btn', onClick: () => this.beginTurn() }),
    ]);
  }

  hint() {
    const step = this.timeline.steps[this.index];
    this.showClue(step.help, 'hint');
    const plan = this.plans[this.index];
    const target = plan.ui.menu?.[0]
      ? [...document.querySelectorAll('#bl-v3d-left .bl-menubar-item')].find(node => norm(node.textContent) === norm(plan.ui.menu[0]))
      : null;
    target?.classList.add('bl-lesson-target');
    setTimeout(() => target?.classList.remove('bl-lesson-target'), 2400);
  }

  async showMe() {
    const index = this.index;
    const run = ++this.runId;
    this.helped.add(index);
    this.busy = true;
    this.seek(index);
    try { await this.perform(index, run); } catch (error) { console.warn(error); if (run === this.runId) this.seek(index + 1); }
    if (run !== this.runId) return;
    this.busy = false;
    this.verifyTurn(index);
    this.solve(index, true);
  }

  verifyTurn(index) {
    if (!engineDifferences(this.host.engine, this.references.at(index + 1)).length) return;
    this.seek(index + 1);
  }

  scheduleCheck(view = false) {
    if (this.watch || this.index >= this.timeline.steps.length || this.pendingCheck) return;
    if (view && !['orbit', 'zoom', 'pan'].includes(this.timeline.steps[this.index]?.action)) return;
    this.pendingCheck = requestAnimationFrame(() => { this.pendingCheck = 0; this.check(); });
  }

  /** Has the learner done the current step? */
  check() {
    const { host, timeline } = this;
    const index = this.index;
    const step = timeline.steps[index];
    const plan = this.plans[index];
    if (!step || this.busy || this.advancing) return;
    const { ui } = plan;
    let done;
    if (['orbit', 'zoom', 'pan'].includes(step.action)) done = navigated(step.action, this.startView, currentViewState(host.view), step.value);
    else if (ui.view) done = this.events.some(([type, detail]) => type === 'view' && detail === ui.view);
    else if (step.action === 'proportional') done = host.ui.proportional === Boolean(ui.proportional);
    else if (step.action === 'select_panel') done = host.ui.propsTab === 'modifiers';
    else if (ui.modal) done = false;
    else {
      const snapshot = host.snap();
      const changed = snapshot.revision !== this.startRevision || this.events.length > 0;
      const sculptOk = step.action !== 'set_mode' || host.ui.sculptPreview === Boolean(ui.sculpt);
      if (step.action === 'rename') done = snapshot.objects.some(o => o.name === step.value) && !snapshot.objects.some(o => o.name === step.target);
      else done = sculptOk && changed && !engineDifferences(host.engine, this.references.at(index + 1)).length;
      // A menu operation whose values the next step sets: any run of it counts (the learner moved
      // the mouse, Blender's recording kept its own values); the next step checks the values.
      if (!done && changed && step.action === 'menu' && this.adjustedNext(index)) {
        const last = snapshot.history.lastCommand?.id;
        done = last === plan.commands.at(-1)?.id || last === 'forma.modal_transform' || last === step.operator;
      }
    }
    if (done) this.solve(index, false);
  }

  /** Does the step after `index` adjust the operation of step `index`? */
  adjustedNext(index) {
    const next = this.timeline.steps[index + 1];
    return next?.action === 'redo_value' && next.operator === this.timeline.steps[index].operator;
  }

  solve(index, helped) {
    if (index !== this.index || this.advancing) return;
    this.advancing = true;
    this.solved.add(index);
    const total = this.timeline.steps.length;
    saveLessonProgress(this.key, { solved: this.solved.size, helps: this.priorHelps + this.helped.size, completed: this.solved.size === total });
    this.showClue(helped ? 'Shown. Next step…' : 'Well done!', 'done');
    // The next step sets this operation's values: start it from the replay, with the recorded
    // operation in Adjust Last Operation.
    if (!helped && this.adjustedNext(index)) this.seek(index + 1);
    const run = ++this.runId;
    setTimeout(() => { if (run === this.runId) this.turnStep(index + 1); }, helped ? 1400 : 900);
  }

  turnFinished() {
    this.advancing = false;
    const helps = this.priorHelps + this.helped.size;
    this.index = this.timeline.steps.length;
    this.show({ text: this.timeline.outro ?? 'Lesson finished.', count: `Finished${helps ? ` · ${helps} with help` : ''}` });
    this.turnControls();
  }
}

/** The value of a UI flag before step `index` (the last step that recorded it, or the start). */
function stateBefore(timeline, index, key) {
  for (let i = index - 1; i >= 0; i--) if (timeline.steps[i].after && key in timeline.steps[i].after) return timeline.steps[i].after[key];
  return timeline.initial[key];
}

/** Did the view move the way the step asks (orbit, zoom or pan)? */
export function navigated(action, from, to, value) {
  if (action === 'orbit') {
    const turn = Math.abs(((to.azimuth - from.azimuth + 540) % 360) - 180) + Math.abs(to.elevation - from.elevation);
    return turn > 20;
  }
  if (action === 'zoom') {
    const ratio = to.distance / from.distance;
    return Number(value) < 0 ? ratio > 1.25 : ratio < 0.8;
  }
  const moved = Math.hypot(...to.pivot.map((v, i) => v - from.pivot[i]));
  return moved > from.distance * 0.04;
}

/** Labels of Adjust Last Operation fields (by step id) and modifier fields, from blender-ui.json. */
function fieldLabels(ui) {
  const redo = new Map(), fields = new Map(), modifiers = new Map();
  for (const operator of Object.values(ui?.view3d?.operators ?? {})) {
    for (const section of operator.sections ?? []) for (const field of section.fields ?? []) redo.set(field.id, field.label);
  }
  for (const [type, definition] of Object.entries(ui?.modifiers ?? {})) {
    modifiers.set(type, definition.menuLabel ?? definition.defaultName ?? type);
    for (const field of definition.fields ?? []) fields.set(field.id, field.label);
  }
  return { redo, fields, modifiers };
}

/**
 * A field row by Blender's label, else by the label Forma's panels make from the property name
 * (`fallback`: Blender's "Levels Viewport" is Forma's "Levels", Mirror's "Y" is "Axis Y").
 */
function findField(container, label, fallback = '') {
  if (!container) return null;
  const rows = [...container.querySelectorAll('.fx-field, .fx-check')];
  const text = row => norm((row.querySelector('.fx-field-label') ?? row).textContent).split(' · ')[0];
  for (const wanted of [label, fallback].filter(Boolean).map(norm)) {
    const row = rows.find(candidate => text(candidate) === wanted) ?? rows.find(candidate => text(candidate).startsWith(`${wanted} `));
    if (row) return row;
  }
  return null;
}

/** The label Forma's panels give a property: "use_limit_surface" → "limit surface". */
const leafLabel = id => norm(id.slice(id.lastIndexOf('.') + 1).replace(/^use_/, '').replace(/_/g, ' '));
