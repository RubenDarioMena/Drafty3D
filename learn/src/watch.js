import { animateStep } from './animate.js';
import { wait } from './cursor.js';
import { lessonProgress, saveLessonProgress } from './progress.js';
import { NAVIGATION, VIEWPORT_ACTIONS, controlOf, showState, usesProportional, usesShift } from './scene-view.js';
import { fieldSteps, isSceneLesson, stateAt } from './state.js';
import { hint } from './device.js';
import { coachOf, predictAt } from './coach/lessons.js';

const TABS = new Set(['panel.properties.object', 'panel.properties.modifier']);

/** "Watch": click-to-advance by default, optional autoplay; pausing frees the 3D camera. */
export class WatchMode {
  constructor(context) {
    Object.assign(this, context);
    this.index = -1;
    this.busy = false;
    this.autoplay = false;
    this.token = 0;
    this.steps = fieldSteps(this.timeline);
    this.last = this.timeline.steps.length - 1;
    this.sculpt = this.timeline.module === 'sculpt';
    this.scene = isSceneLesson(this.timeline);
    this.listeners = new AbortController();
    this.coach = coachOf(this.key);
    // "Your guess": an open question waits here until the learner clicks somewhere or skips.
    this.asking = null;
    this.dom = {
      banner: document.getElementById('predict-banner'),
      controls: document.getElementById('watch-controls'),
      scrubber: document.getElementById('scrubber'),
      prev: document.getElementById('prev'),
      next: document.getElementById('next'),
      autoplay: document.getElementById('autoplay'),
      hint: document.getElementById('orbit-hint'),
      fineNext: document.getElementById('fine-next'),
      finePrev: document.getElementById('fine-prev'),
      reset: document.getElementById('view-reset'),
    };
    this.onUserView = () => { this.dom.reset.hidden = false; };
    // Position inside the next step's actions (null = resting on a completed step).
    this.stage = null;
  }

  start() {
    const { controls, scrubber, prev, next, autoplay } = this.dom;
    const signal = this.listeners.signal;
    controls.hidden = false;
    this.dom.hint.textContent = hint('orbit');
    scrubber.max = String(this.last);
    autoplay.checked = false;
    this.menu.interactive = false;
    next.addEventListener('click', () => this.next(), { signal });
    prev.addEventListener('click', () => this.seek(this.stage === null ? this.index - 1 : this.index), { signal });
    this.dom.fineNext.addEventListener('click', () => this.fine(1), { signal });
    this.dom.finePrev.addEventListener('click', () => this.fine(-1), { signal });
    scrubber.addEventListener('input', () => this.seek(Number(scrubber.value)), { signal });
    autoplay.addEventListener('change', () => {
      this.autoplay = autoplay.checked;
      if (this.autoplay && !this.busy) this.next();
    }, { signal });
    this.dom.reset.addEventListener('click', () => this.resetView(), { signal });
    // Once the learner turns the view, it stays theirs (Next, Autoplay, the scrubber) until Reset view
    // or a step whose lesson is the camera itself (orbit, View ▸ Viewpoint, Frame All).
    this.viewer.holdView = true;
    this.viewer.userView = false;
    this.viewer.controls.addEventListener('start', this.onUserView);
    const saved = lessonProgress(this.key).lastStep ?? -1;
    this.jump(Math.min(saved, this.last), 0);
  }

  stop() {
    this.token += 1;
    this.endGuess(null);
    this.dom.banner.hidden = true;
    this.listeners.abort();
    this.viewer.controls.removeEventListener('start', this.onUserView);
    this.viewer.holdView = false;
    this.viewer.userView = false;
    this.dom.reset.hidden = true;
    this.dom.controls.hidden = true;
    this.closeMenus();
    this.viewer.clearOverlay();
    this.cursor.hide(0);
    this.keys.show(false, false);
    this.keys.setShift(false);
  }

  closeMenus() {
    this.menu.close();
    this.modeMenu.close();
    this.headerMenu.close();
  }

  render(state) {
    this.editor.render(state, {
      objectName: this.timeline.object, enabledTabs: TABS, interactive: new Set(), steps: this.steps, showAllEnabled: true,
      showProportional: usesProportional(this.timeline),
      enabled: new Set(),
    });
    showState(this.viewer, this.geometries, state);
    this.keys.show(usesShift(this.timeline), state.modal === 'mesh.knife_tool');
  }

  /** Semantic id a step points at: the modifier card, the mode dropdown, or the control itself. Strokes point at the 3D Viewport. */
  targetOf(step) {
    if (step.after) return controlOf(step, this.ui);
    if (step.action === 'add_modifier') return `modifier.${step.id.split('.')[1]}`;
    if (step.action === 'set_mode') return this.ui.sculpt.modeMenu.id;
    if (step.action === 'stroke') return null;
    return step.id;
  }

  /** Steps of a scene lesson that move the camera: there the camera is what the step shows. */
  movesCamera(index) {
    if (!this.scene || index < 0) return false;
    const before = stateAt(this.timeline, this.ui, index - 1).camera;
    return JSON.stringify(this.timeline.steps[index].camera) !== JSON.stringify(before);
  }

  releaseView() {
    this.viewer.userView = false;
    this.dom.reset.hidden = true;
  }

  resetView() {
    this.releaseView();
    const state = stateAt(this.timeline, this.ui, this.index);
    const step = this.timeline.steps[this.index + 1];
    // Paused inside a scene step the view is still the one before its click.
    this.viewer.showCamera(this.stage !== null && step && !step.after ? step.camera : state.camera, 0.5);
  }

  jump(index, cameraDuration = 0.35) {
    if (this.movesCamera(index)) this.releaseView();
    this.index = index;
    this.stage = null;
    this.closeMenus();
    this.viewer.clearOverlay();
    // A value just set inside a popover (Voxel Size) stays in view; anything else closes it.
    const done = this.timeline.steps[index];
    const keepOpen = done?.action === 'set_value' && this.editor.popoverOf?.(done.id);
    this.editor.openList = keepOpen || null;
    this.editor.focus?.(done ?? this.timeline.steps[0]);
    const state = stateAt(this.timeline, this.ui, index);
    this.render(state);
    this.viewer.showCamera(state.camera, cameraDuration);
    const step = this.timeline.steps[index];
    const total = this.timeline.steps.length;
    this.bar.show(index < 0
      ? { count: `${total} steps`, text: this.timeline.initial.text }
      : { count: `Step ${index + 1} of ${total}${index === this.last ? ' · Done' : ''}`,
          text: index === this.last ? `${step.text} ${this.timeline.outro}${this.guessSummary()}` : step.text, shortcut: step.shortcut });
    this.bar.showClue('');
    if (step) this.highlight(step);
    this.updateControls();
    const progress = lessonProgress(this.key);
    saveLessonProgress(this.key, { lastStep: index, completed: Boolean(progress.completed) || index === this.last });
  }

  guessSummary() {
    const guesses = Object.values(lessonProgress(this.key).guesses ?? {});
    if (!guesses.length) return '';
    return ` Your guesses: ${guesses.filter(Boolean).length} of ${guesses.length} right.`;
  }

  highlight(step) {
    const id = this.targetOf(step);
    const target = id ? this.editor.element(id) : null;
    target?.classList.add('is-target');
    // Level 5's Properties editor is long: keep the field the step changed in view.
    if (this.timeline.module === 'render') target?.scrollIntoView({ block: 'nearest' });
  }

  updateControls() {
    const { scrubber, prev, next, hint } = this.dom;
    scrubber.value = String(this.index);
    prev.disabled = this.busy || (this.index < 0 && this.stage === null);
    next.disabled = !this.busy && this.index >= this.last;
    this.dom.finePrev.disabled = this.busy || (this.index < 0 && this.stage === null);
    this.dom.fineNext.disabled = this.busy || this.index >= this.last;
    next.textContent = this.index < 0 ? 'Start ▶' : this.index >= this.last ? 'Done ✓' : 'Next ▶';
    next.toggleAttribute('data-busy', this.busy);
    this.viewer.setOrbit(!this.busy);
    hint.hidden = this.busy;
  }

  async next() {
    // While a guess is open, Next skips it and lets the step play.
    if (this.asking) {
      this.endGuess(null);
      return;
    }
    // Next while a step plays finishes it at once and goes on: a click is never ignored.
    if (this.busy) {
      this.finishNow();
      if (this.index >= this.last) return;
    }
    if (this.index >= this.last) return;
    this.stage = null;
    this.closeMenus();
    this.viewer.clearOverlay();
    this.dom.banner.hidden = true;
    const token = ++this.token;
    const index = this.index + 1;
    const step = this.timeline.steps[index];
    const question = this.autoplay ? null : predictAt(this.coach, index);
    if (question) {
      await this.askGuess(step, question, token);
      if (token !== this.token) return;
    }
    const from = stateAt(this.timeline, this.ui, this.index);
    const to = stateAt(this.timeline, this.ui, index);
    this.busy = true;
    this.playing = index;
    this.updateControls();
    this.bar.show({ count: `Step ${index + 1} of ${this.timeline.steps.length}`, text: step.text, shortcut: step.shortcut });
    this.bar.showClue('');
    this.editor.focus?.(step);
    if (this.movesCamera(index)) this.releaseView();
    // A stroke moves the camera itself before the brush starts; scene steps move it after the click.
    const camera = step.action === 'stroke' || step.after ? null : this.viewer.showCamera(step.camera, 0.8);
    // Once the learner skips ahead (a newer token), what is left of this animation does nothing.
    const live = () => token === this.token;
    const guard = target => new Proxy(target, {
      get: (object, key) => {
        const value = object[key];
        return typeof value === 'function' ? (...args) => (live() ? value.apply(object, args) : Promise.resolve()) : value;
      },
    });
    try {
      await animateStep({
        step, to, from, editor: this.editor, menu: guard(this.menu), modeMenu: guard(this.modeMenu), headerMenu: guard(this.headerMenu),
        keys: guard(this.keys), cursor: guard(this.cursor), viewer: guard(this.viewer), geometries: this.geometries,
        render: state => { if (live()) this.render(state); },
      });
      await camera;
    } catch (error) {
      if (live()) throw error;
    }
    if (!live()) return;
    this.busy = false;
    this.jump(index, 0);
    this.cursor.hide();
    if (index === this.last) {
      this.autoplay = this.dom.autoplay.checked = false;
      return;
    }
    if (step.autoAdvance || this.autoplay) {
      // Autoplay lets the voice finish the step before moving on.
      await Promise.all([wait(step.autoAdvance ? 0.6 : step.duration), this.narrator?.idle()]);
      if (token === this.token && (step.autoAdvance || this.autoplay)) this.next();
    }
  }

  /** Ends the step that is playing on its final frame, as if its animation had finished. */
  finishNow() {
    this.token += 1;
    this.busy = false;
    this.cursor.hide();
    this.keys.hide?.();
    this.jump(this.playing, 0);
  }

  /** Actions inside a step, so the learner can stop on each one (e.g. the open menu). */
  stagesOf(step) {
    if (step.action === 'menu') return step.path;
    if (step.action === 'knife') return [...step.knife.points.map((_, i) => `point ${i + 1}`), 'enter'];
    if (step.after && step.action !== 'set_mode') return ['target'];
    if (step.action === 'add_modifier') return ['menu', 'submenu'];
    if (step.action === 'set_mode') return ['menu', 'item'];
    if (this.editor.popoverOf?.(step.id)) return ['popover', 'target'];
    return ['target'];
  }

  /** Moves one action forward (+1) or back (-1), paused on that frame. */
  fine(direction) {
    if (this.busy) return;
    this.token += 1;
    this.autoplay = this.dom.autoplay.checked = false;
    if (direction > 0) {
      if (this.index >= this.last) return;
      const count = this.stagesOf(this.timeline.steps[this.index + 1]).length;
      if (this.stage === null) this.stage = 0;
      else if (this.stage < count - 1) this.stage += 1;
      else return this.finishStage();
    } else {
      if (this.stage === null) {
        if (this.index < 0) return;
        const index = this.index - 1;
        this.jump(index, 0);
        this.stage = this.stagesOf(this.timeline.steps[index + 1]).length - 1;
      } else if (this.stage > 0) this.stage -= 1;
      else return this.jump(this.index);
    }
    this.showStage();
  }

  finishStage() {
    this.jump(this.index + 1);
    this.cursor.hide();
  }

  showStage() {
    const index = this.index + 1;
    const step = this.timeline.steps[index];
    const stage = this.stagesOf(step)[this.stage];
    this.editor.focus?.(step);
    const popover = this.editor.popoverOf?.(step.id);
    if (popover) this.editor.openList = stage === 'target' ? popover : null;
    const before = stateAt(this.timeline, this.ui, this.index);
    this.render(before);
    this.closeMenus();
    this.viewer.clearOverlay();
    // A scene step's camera is the view after it; before the click the view is the previous one.
    const camera = this.viewer.showCamera(step.after ? before.camera : step.camera, 0.35);
    const token = this.token;
    const total = this.timeline.steps.length;
    const count = this.stagesOf(step).length;
    this.bar.show({ count: `Step ${index + 1} of ${total} · action ${this.stage + 1} of ${count + 1}`, text: step.text, shortcut: step.shortcut });
    this.bar.showClue('');
    let target;
    if (step.after && step.action !== 'set_mode') {
      this.showSceneStage(step, before, camera, token);
      return;
    }
    if (step.action === 'stroke') {
      // Paused before a stroke: the dotted path it will follow, with the cursor on its start.
      this.viewer.showGuide(step.stroke.points, step.stroke.radius);
      this.cursor.hide(0);
      this.updateControls();
      camera.then(() => {
        if (token !== this.token || this.stage === null) return;
        const rect = this.viewer.canvas.getBoundingClientRect();
        const start = this.viewer.project(step.stroke.points[0]);
        this.cursor.moveToPoint(rect.left + start.x, rect.top + start.y, 0.3);
      });
      return;
    }
    if (step.action === 'set_mode') {
      const button = this.editor.element(this.modeMenu.ui.id);
      target = button;
      if (stage === 'item') {
        this.modeMenu.open(button, stateAt(this.timeline, this.ui, this.index).mode);
        target = this.modeMenu.element(step.id);
      }
    } else if (popover) {
      target = this.editor.element(stage === 'target' ? step.id : popover);
    } else if (stage === 'target') {
      target = step.action === 'select_brush' ? this.editor.reveal(step.id) : this.editor.element(step.id);
    } else {
      const button = this.editor.element(this.menu.ui.id);
      this.menu.open(button);
      target = button;
      if (stage === 'submenu') {
        this.menu.openCategory(this.menu.categoryOf(step.id).id);
        target = this.menu.element(step.id);
      }
    }
    target?.classList.add(stage === 'submenu' || stage === 'item' ? 'active' : 'is-target');
    this.cursor.moveTo(target, 0.3);
    this.updateControls();
  }

  /** Paused inside a scene step: the open menus down to the next item, or the point the click lands on. */
  showSceneStage(step, before, camera, token) {
    let target = null;
    const pointAt = point => camera.then(() => {
      if (token !== this.token || this.stage === null) return;
      const rect = this.viewer.canvas.getBoundingClientRect();
      const pixel = this.viewer.project(point);
      this.cursor.moveToPoint(rect.left + pixel.x, rect.top + pixel.y, 0.3);
    });
    if (step.action === 'menu') {
      const button = this.editor.element(step.path[0]);
      target = button;
      if (this.stage > 0) {
        this.headerMenu.open(button, step.path[0]);
        for (const id of step.path.slice(1, this.stage)) this.headerMenu.openSubmenu(id);
        target = this.headerMenu.element(step.path[this.stage]);
      }
      target?.classList.add(this.stage ? 'active' : 'is-target');
    } else if (step.action === 'knife') {
      const points = step.knife.points;
      this.viewer.showKnife(points, this.stage);
      if (this.stage < points.length) pointAt(points[this.stage]);
      else target = this.keys.enterButton;
    } else if (step.action === 'tap' || step.action === 'loop_cut') {
      if (step.action === 'loop_cut') showState(this.viewer, this.geometries, before, step.ring);
      if (step.toggle) this.keys.setShift(true);
      pointAt(step.value);
    } else if (NAVIGATION.has(step.action)) {
      pointAt(before.camera.target);
    } else if (!VIEWPORT_ACTIONS.has(step.action)) {
      target = this.editor.element(controlOf(step, this.ui));
      target?.classList.add('is-target');
    }
    if (target) this.cursor.moveTo(target, 0.3);
    this.updateControls();
  }

  /**
   * "Your guess": before a step plays, the learner clicks where they think it goes. Any click on the
   * screen (outside the lesson bar) answers; Next skips. Then the cursor shows the real place.
   */
  askGuess(step, question, token) {
    const total = this.timeline.steps.length;
    this.bar.show({ count: `Step ${question.index + 1} of ${total} · Your guess`, text: question.question });
    this.bar.showClue('');
    this.dom.banner.className = 'predict-banner';
    this.dom.banner.innerHTML = '<b>Your guess</b> · click where you would go. Next ▶ skips.';
    this.dom.banner.hidden = false;
    this.dom.next.textContent = 'Skip ▶';
    this.dom.next.disabled = false;
    document.body.classList.add('predicting');
    // A layer over the whole screen (the lesson bar stays above it) takes the click: Watch's
    // controls are disabled, and the click must not open a menu or move the view underneath.
    const layer = document.createElement('div');
    layer.className = 'guess-layer';
    document.body.append(layer);
    return new Promise(resolve => {
      layer.addEventListener('pointerdown', event => {
        event.preventDefault();
        this.endGuess(this.guessHits(step, event.clientX, event.clientY));
      });
      this.asking = {
        token,
        resolve: right => {
          layer.remove();
          document.body.classList.remove('predicting');
          resolve(right);
        },
      };
    });
  }

  /** Closes an open guess: true right, false wrong, null skipped (or the lesson moved on). */
  endGuess(right) {
    const asking = this.asking;
    if (!asking) return;
    this.asking = null;
    if (right !== null && asking.token === this.token) {
      const guesses = { ...(lessonProgress(this.key).guesses ?? {}), [this.index + 1]: right };
      saveLessonProgress(this.key, { guesses });
      this.dom.banner.className = `predict-banner${right ? ' right' : ''}`;
      this.dom.banner.innerHTML = right ? '<b>✓ Right there.</b> Watch it happen.' : '<b>Not quite.</b> Watch where it goes.';
    } else {
      this.dom.banner.hidden = true;
    }
    asking.resolve(right);
  }

  /** Whether a click at page point (x, y) lands where the step's first click goes. */
  guessHits(step, x, y) {
    const inside = (element, margin = 6) => {
      if (!element) return false;
      const box = element.getBoundingClientRect();
      return x >= box.left - margin && x <= box.right + margin && y >= box.top - margin && y <= box.bottom + margin;
    };
    if (step.action === 'menu') return inside(this.editor.element(step.path[0]));
    if (step.action === 'redo_value') return inside(this.editor.element('hud')) || inside(this.editor.element(step.id));
    if (step.action === 'tap') {
      const rect = this.viewer.canvas.getBoundingClientRect();
      const at = { x: x - rect.left, y: y - rect.top };
      const pixel = this.viewer.project(step.value);
      return Math.hypot(pixel.x - at.x, pixel.y - at.y) <= 60 || this.viewer.objectAt(at.x, at.y) === step.after?.scene?.active;
    }
    return inside(this.editor.element(this.targetOf(step)));
  }

  seek(index) {
    this.token += 1;
    this.endGuess(null);
    this.dom.banner.hidden = true;
    this.busy = false;
    this.autoplay = this.dom.autoplay.checked = false;
    this.closeMenus();
    this.cursor.hide(0);
    this.jump(Math.max(-1, Math.min(this.last, index)));
  }
}
