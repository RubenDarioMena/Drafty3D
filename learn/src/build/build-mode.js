// Free build: the learner works on a real Forma scene with Blender's mouse, keys and Adjust Last Operation,
// in any order. Goals are judged on the scene (build/goals.js), not on the clicks that made it.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { FormaEngine } from '../forma/index.js';
import { lessonProgress, saveLessonProgress } from '../progress.js';
import { angleDegrees, angleParam } from './angles.js';
import { partsOf } from './goals.js';

const $ = id => document.getElementById(id);
const radians = degrees => degrees * Math.PI / 180;
const degrees = value => value * 180 / Math.PI;
const AXES = { X: new THREE.Vector3(1, 0, 0), Y: new THREE.Vector3(0, 1, 0), Z: new THREE.Vector3(0, 0, 1) };
const DESIGN_KEY = key => `drafty3d.learn.build.${key}`;
const round = value => Number(value.toFixed(4));
let shared = null;

const ADD = [
  ['Cube', 'mesh.primitive_cube_add'], ['Cylinder', 'mesh.primitive_cylinder_add'],
  ['UV Sphere', 'mesh.primitive_uv_sphere_add'], ['Cone', 'mesh.primitive_cone_add'], ['Plane', 'mesh.primitive_plane_add'],
];
const OBJECT = [
  ['Duplicate Objects', 'Shift D', 'duplicate'], ['Delete', 'X', 'delete'], null,
  ['Rename Active Item', 'F2', 'rename'], ['Hide Selected', 'H', 'hide'], ['Show Hidden', 'Alt H', 'reveal'], null,
  ['Select All', 'A', 'selectAll'], ['Deselect All', 'Alt A', 'deselect'], null,
  ['Undo', 'Ctrl Z', 'undo'], ['Redo', 'Shift Ctrl Z', 'redo'],
];
// Adjust Last Operation shows the numbers a learner sets; the rest of an operator stays as Blender's default.
const ADJUSTABLE = new Set(['value', 'size', 'radius', 'radius1', 'radius2', 'depth', 'vertices', 'segments', 'ring_count', 'location', 'rotation']);
const KIND = { G: { id: 'transform.translate', label: 'Move' }, R: { id: 'transform.rotate', label: 'Rotate' }, S: { id: 'transform.resize', label: 'Resize' } };

export class BuildMode {
  constructor({ challenge, judge, toast }) {
    this.challenge = challenge;
    this.judge = judge;
    this.toast = toast;
    this.dom = {
      root: $('build'), canvas: $('build-canvas'), goals: $('build-goals'), outliner: $('build-outliner'),
      last: $('build-last'), keycast: $('build-keycast'), layer: $('build-menu-layer'), rename: $('build-rename'),
      title: $('build-title'), intro: $('build-intro'), blueprint: $('build-blueprint'),
    };
    this.hints = {};
    this.modal = null;
    this.mouse = { x: 0, y: 0 };
  }

  start() {
    const { dom, challenge } = this;
    dom.root.hidden = false;
    dom.title.textContent = challenge.title;
    dom.intro.textContent = challenge.intro;
    dom.blueprint.replaceChildren(...challenge.blueprint.map(([part, text]) => {
      const row = document.createElement('li');
      const name = document.createElement('b');
      name.textContent = part;
      row.append(name, ` ${text}`);
      return row;
    }));
    this.engine = new FormaEngine({ historyLimit: 64 });
    try {
      const saved = localStorage.getItem(DESIGN_KEY(challenge.key));
      if (saved) this.engine.loadDesign(saved);
    } catch {}
    this.progress = lessonProgress(challenge.key);
    this.hints = { ...(this.progress.hints ?? {}) };
    this.setupView();
    this.offChange = this.engine.onChange(() => this.refresh());
    this.listen();
    this.refresh();
  }

  stop() {
    this.cancelModal();
    this.closeMenu();
    this.offChange?.();
    this.abort?.abort();
    cancelAnimationFrame(this.frame);
    this.renderer?.setAnimationLoop(null);
    this.dom.root.hidden = true;
  }

  // ---------- three.js view in Blender's Z-up world ----------
  setupView() {
    // One renderer for the page: reopening a build must not create a second WebGL context on the same canvas.
    if (shared) Object.assign(this, shared);
    else {
      this.renderer = new THREE.WebGLRenderer({ canvas: this.dom.canvas, antialias: true });
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      this.scene = new THREE.Scene();
      this.scene.background = new THREE.Color(0x3a3a3a);
      this.camera = new THREE.PerspectiveCamera(40, 1, 0.02, 200);
      this.camera.up.set(0, 0, 1);
      this.camera.position.set(2.5, -2.9, 1.9);
      const key = new THREE.DirectionalLight(0xffffff, 1.5);
      key.position.set(-1, 1.5, 1);
      this.camera.add(key);
      this.scene.add(this.camera, new THREE.HemisphereLight(0xffffff, 0x4a4a4a, 1.5));
      const grid = new THREE.GridHelper(20, 40, 0x555555, 0x474747);
      grid.rotation.x = Math.PI / 2;
      this.scene.add(grid, axisLine([-10, 0, 0], [10, 0, 0], 0xbd3d4c), axisLine([0, -10, 0], [0, 10, 0], 0x6c9a2f));
      this.parts = new THREE.Group();
      this.scene.add(this.parts);
      this.controls = new OrbitControls(this.camera, this.dom.canvas);
      this.controls.target.set(0, 0, 0.4);
      // Blender: middle-drag orbits, Shift + middle-drag pans, the wheel zooms. Left-drag orbits too, for trackpads.
      this.controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.ROTATE, RIGHT: null };
      this.controls.update();
      shared = { renderer: this.renderer, scene: this.scene, camera: this.camera, parts: this.parts, controls: this.controls };
    }
    this.renderer.setAnimationLoop(() => {
      this.resize();
      this.renderer.render(this.scene, this.camera);
    });
  }

  resize() {
    const { canvas } = this.dom;
    const width = canvas.clientWidth, height = canvas.clientHeight;
    if (!width || !height) return;
    if (canvas.width !== Math.floor(width * this.renderer.getPixelRatio()) || canvas.height !== Math.floor(height * this.renderer.getPixelRatio())) {
      this.renderer.setSize(width, height, false);
      this.camera.aspect = width / height;
      this.camera.updateProjectionMatrix();
    }
  }

  drawParts() {
    for (const child of [...this.parts.children]) {
      child.traverse(node => { node.geometry?.dispose(); });
      this.parts.remove(child);
    }
    this.meshes = new Map();
    for (const mesh of this.engine.meshes()) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(mesh.positions, 3));
      if (mesh.normals) geometry.setAttribute('normal', new THREE.Float32BufferAttribute(mesh.normals, 3));
      if (mesh.indices) geometry.setIndex(Array.from(mesh.indices));
      if (!mesh.normals) geometry.computeVertexNormals();
      const node = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: 0xbdbdbd, roughness: 0.6, flatShading: true }));
      node.name = mesh.name;
      node.position.fromArray(mesh.location);
      node.quaternion.setFromEuler(new THREE.Euler(...mesh.rotation.map(radians), 'ZYX'));
      node.scale.fromArray(mesh.scale);
      if (mesh.selected) {
        const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geometry, 30),
          new THREE.LineBasicMaterial({ color: mesh.active ? 0xffc46b : 0xe07b1a }));
        node.add(edges);
      }
      this.parts.add(node);
      this.meshes.set(mesh.name, node);
    }
  }

  objectAt(x, y) {
    const rect = this.dom.canvas.getBoundingClientRect();
    const pointer = new THREE.Vector2((x - rect.left) / rect.width * 2 - 1, -((y - rect.top) / rect.height) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(pointer, this.camera);
    return ray.intersectObjects([...this.meshes.values()], false)[0]?.object.name ?? null;
  }

  screenOf(point) {
    const rect = this.dom.canvas.getBoundingClientRect();
    const projected = point.clone().project(this.camera);
    return new THREE.Vector2((projected.x + 1) / 2 * rect.width + rect.left, (1 - projected.y) / 2 * rect.height + rect.top);
  }

  // ---------- engine ----------
  run(id, params = {}) {
    try {
      return this.engine.execute(id, params);
    } catch (error) {
      this.toast(error.message.replace(/^.*?:\s*/, ''));
      return null;
    }
  }

  refresh() {
    this.drawParts();
    this.renderOutliner();
    this.renderLast();
    this.renderGoals();
    try { localStorage.setItem(DESIGN_KEY(this.challenge.key), this.engine.saveDesign()); } catch {}
  }

  renderGoals() {
    const results = this.judge(partsOf(this.engine));
    this.dom.goals.replaceChildren(...results.map(goal => {
      const row = document.createElement('li');
      row.className = goal.done ? 'done' : '';
      row.dataset.goal = goal.id;
      const head = document.createElement('div');
      head.className = 'goal-head';
      const mark = document.createElement('span');
      mark.className = 'goal-mark';
      mark.textContent = goal.done ? '✓' : '○';
      const label = document.createElement('b');
      label.textContent = goal.label;
      head.append(mark, label);
      const detail = document.createElement('p');
      detail.className = 'goal-detail';
      detail.textContent = goal.detail;
      row.append(head, detail);
      const ladder = this.challenge.hints[goal.id] ?? [];
      const used = this.hints[goal.id] ?? 0;
      if (!goal.done && ladder.length) {
        for (const text of ladder.slice(0, used)) {
          const hint = document.createElement('p');
          hint.className = 'goal-hint';
          hint.textContent = text;
          row.append(hint);
        }
        if (used < ladder.length) {
          const button = document.createElement('button');
          button.type = 'button';
          button.className = 'quiet goal-hint-button';
          button.textContent = used ? 'More help' : 'Hint';
          button.addEventListener('click', () => {
            this.hints[goal.id] = used + 1;
            saveLessonProgress(this.challenge.key, { hints: this.hints });
            this.renderGoals();
          });
          row.append(button);
        }
      }
      return row;
    }));
    const done = results.every(goal => goal.done);
    this.dom.root.classList.toggle('complete', done);
    if (done && !this.progress.completed) {
      this.progress = { ...this.progress, completed: true };
      saveLessonProgress(this.challenge.key, { completed: true, hints: this.hints });
      const used = Object.values(this.hints).reduce((sum, value) => sum + value, 0);
      this.toast(`Bench built ✓ ${used ? `${used} hint${used === 1 ? '' : 's'} used.` : 'No hints used.'} Export it and open it in Blender.`);
    }
  }

  renderOutliner() {
    const snapshot = this.engine.snapshot();
    this.dom.outliner.replaceChildren(...snapshot.objects.map(object => {
      const row = document.createElement('li');
      row.className = [snapshot.selected.includes(object.name) ? 'selected' : '', snapshot.active === object.name ? 'active' : '',
        object.visible ? '' : 'hidden-object'].join(' ').trim();
      const name = document.createElement('button');
      name.type = 'button';
      name.className = 'outliner-name';
      name.textContent = object.name;
      name.title = 'Click to select · Double-click to rename';
      name.addEventListener('click', event => this.run('object.select_set', { name: object.name, toggle: event.ctrlKey || event.shiftKey }));
      name.addEventListener('dblclick', () => this.openRename(object.name));
      const eye = document.createElement('button');
      eye.type = 'button';
      eye.className = 'outliner-eye';
      eye.textContent = object.visible ? '👁' : '–';
      eye.title = object.visible ? 'Hide (H)' : 'Show hidden (Alt H)';
      eye.setAttribute('aria-label', `${object.visible ? 'Hide' : 'Show'} ${object.name}`);
      eye.addEventListener('click', () => {
        if (!object.visible) this.run('object.hide_view_clear');
        else {
          this.run('object.select_set', { name: object.name });
          this.run('object.hide_view_set');
        }
      });
      row.append(name, eye);
      return row;
    }));
    if (!snapshot.objects.length) {
      const empty = document.createElement('li');
      empty.className = 'outliner-empty';
      empty.textContent = 'Empty scene. Shift A adds an object.';
      this.dom.outliner.append(empty);
    }
  }

  // Adjust Last Operation: the numbers of the last operator, editable; a change reruns it (engine.redoLast).
  renderLast() {
    const last = this.engine.snapshot().history.lastCommand;
    const panel = this.dom.last;
    if (!last || this.modal) { panel.hidden = true; return; }
    const description = this.engine.describeCommand(last.id);
    const fields = description.params.filter(param => !param.hidden && ADJUSTABLE.has(param.id) && last.params[param.id] !== undefined);
    if (!fields.length) { panel.hidden = true; return; }
    panel.hidden = false;
    const heading = document.createElement('h3');
    heading.textContent = last.label;
    const rows = fields.flatMap(param => {
      const value = last.params[param.id];
      const angle = param.unit === 'ROTATION';
      const unit = angle ? '°' : param.unit === 'LENGTH' ? ' m' : '';
      const label = last.id === 'object.duplicate_move' && param.id === 'value' ? 'Move' : param.label;
      if (Array.isArray(value)) {
        return value.map((component, index) => this.lastField(`${label} ${'XYZ'[index]}`, angle ? angleDegrees(component) : component, unit, typed => {
          const next = [...value];
          next[index] = angle ? angleParam(typed) : typed;
          return { [param.id]: next };
        }));
      }
      return [this.lastField(label, angle ? angleDegrees(value) : value, unit, typed => ({ [param.id]: angle ? angleParam(typed) : param.type === 'integer' ? Math.round(typed) : typed }))];
    });
    panel.replaceChildren(heading, ...rows);
  }

  lastField(label, value, unit, patch) {
    const row = document.createElement('label');
    row.className = 'last-field';
    const name = document.createElement('span');
    name.textContent = label;
    const input = document.createElement('input');
    input.type = 'text';
    input.inputMode = 'decimal';
    input.value = `${round(value)}`;
    input.dataset.field = label;
    const suffix = document.createElement('span');
    suffix.className = 'last-unit';
    suffix.textContent = unit;
    const commit = () => {
      const typed = Number(input.value.replace(',', '.'));
      if (!Number.isFinite(typed)) { input.value = `${round(value)}`; return; }
      if (round(typed) === round(value)) return;
      try { this.engine.redoLast(patch(typed)); } catch (error) { this.toast(error.message); }
    };
    input.addEventListener('keydown', event => {
      event.stopPropagation();
      if (event.key === 'Enter') { commit(); input.blur(); }
      if (event.key === 'Escape') { input.value = `${round(value)}`; input.blur(); }
    });
    input.addEventListener('change', commit);
    row.append(name, input, suffix);
    return row;
  }

  // ---------- menus ----------
  openMenu(items, x, y, heading) {
    this.closeMenu();
    const menu = document.createElement('div');
    menu.className = 'menu header-menu build-menu';
    menu.setAttribute('role', 'menu');
    if (heading) {
      const title = document.createElement('h4');
      title.textContent = heading;
      menu.append(title);
    }
    for (const item of items) {
      if (!item) {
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
      button.append(label);
      if (item.shortcut) {
        const side = document.createElement('span');
        side.className = 'item-shortcut';
        side.textContent = item.shortcut;
        button.append(side);
      }
      button.addEventListener('click', () => { this.closeMenu(); item.run(); });
      menu.append(button);
    }
    this.dom.layer.append(menu);
    this.dom.layer.classList.add('open');
    const width = menu.offsetWidth, height = menu.offsetHeight;
    menu.style.left = `${Math.max(8, Math.min(x, window.innerWidth - width - 8))}px`;
    menu.style.top = `${Math.max(8, Math.min(y, window.innerHeight - height - 8))}px`;
    this.menu = menu;
  }

  closeMenu() {
    this.menu?.remove();
    this.menu = null;
    this.dom.layer.classList.remove('open');
  }

  addMenu(x, y) {
    this.openMenu(ADD.map(([label, id]) => ({ label, run: () => this.add(id) })), x, y, 'Add ▸ Mesh');
  }

  objectMenu(x, y) {
    this.openMenu(OBJECT.map(entry => entry && { label: entry[0], shortcut: entry[1], run: () => this.action(entry[2]) }), x, y);
  }

  add(id) {
    // Blender adds at the 3D Cursor, which stays at the world origin here.
    this.run(id, {});
    this.keycast(['Add', ADD.find(entry => entry[1] === id)?.[0] ?? id]);
  }

  action(name) {
    const snapshot = this.engine.snapshot();
    const needsSelection = ['duplicate', 'delete', 'hide', 'rename'];
    if (needsSelection.includes(name) && !snapshot.selected.length && !(name === 'rename' && snapshot.active)) {
      this.toast('Select an object first: click it, or click its name in the Outliner.');
      return;
    }
    switch (name) {
      case 'duplicate':
        if (this.run('object.duplicate_move', { value: [0, 0, 0] })) this.startModal('G', { duplicate: true });
        break;
      case 'delete': {
        const names = snapshot.selected.join(', ');
        if (this.run('object.delete')) this.toast(`Deleted ${names}. Ctrl Z brings it back.`);
        break;
      }
      case 'rename': this.openRename(snapshot.active); break;
      case 'hide': this.run('object.hide_view_set'); break;
      case 'reveal': this.run('object.hide_view_clear'); break;
      case 'selectAll': this.run('object.select_all', { action: 'SELECT' }); break;
      case 'deselect': this.run('object.select_all', { action: 'DESELECT' }); break;
      case 'undo': if (!this.engine.undo()) this.toast('Nothing to undo.'); break;
      case 'redo': if (!this.engine.redo()) this.toast('Nothing to redo.'); break;
    }
  }

  openRename(name) {
    if (!name) return;
    const box = this.dom.rename;
    const input = box.querySelector('input');
    box.hidden = false;
    input.value = name;
    input.select();
    input.focus();
    const finish = save => {
      input.removeEventListener('keydown', onKey);
      input.removeEventListener('blur', onBlur);
      box.hidden = true;
      const next = input.value.trim();
      if (save && next && next !== name) {
        this.run('object.select_set', { name });
        this.run('object.rename', { name: next });
      }
    };
    const onKey = event => {
      event.stopPropagation();
      if (event.key === 'Enter') finish(true);
      if (event.key === 'Escape') finish(false);
    };
    const onBlur = () => finish(true);
    input.addEventListener('keydown', onKey);
    input.addEventListener('blur', onBlur);
  }

  // ---------- modal G / R / S, as in Blender: move the mouse or type a number, X/Y/Z for an axis ----------
  startModal(kind, { duplicate = false } = {}) {
    const snapshot = this.engine.snapshot();
    const names = snapshot.selected.filter(name => this.meshes.has(name));
    if (!names.length) { this.toast('Select an object first: click it, or click its name in the Outliner.'); return; }
    this.closeMenu();
    const items = names.map(name => {
      const node = this.meshes.get(name);
      return { node, position: node.position.clone(), quaternion: node.quaternion.clone(), scale: node.scale.clone() };
    });
    const pivot = items.reduce((sum, item) => sum.add(item.position), new THREE.Vector3()).multiplyScalar(1 / items.length);
    this.modal = { kind, duplicate, items, pivot, axis: null, typed: '', start: { ...this.mouse }, value: null };
    this.controls.enabled = false;
    this.dom.root.classList.add('modal');
    this.dom.last.hidden = true;
    this.updateModal();
  }

  modalAxisVector() {
    const { modal } = this;
    if (modal.axis) return AXES[modal.axis];
    if (modal.kind !== 'R') return null;
    // Without an axis, rotate around the world axis that points most toward the viewer.
    const view = this.camera.getWorldDirection(new THREE.Vector3());
    return ['X', 'Y', 'Z'].map(axis => AXES[axis]).reduce((best, axis) => Math.abs(axis.dot(view)) > Math.abs(best.dot(view)) ? axis : best);
  }

  updateModal() {
    const { modal } = this;
    if (!modal) return;
    const typed = modal.typed && modal.typed !== '-' && modal.typed !== '.' ? Number(modal.typed) : null;
    const axisVector = this.modalAxisVector();
    let value;
    if (modal.kind === 'G') {
      if (typed !== null) {
        value = [0, 0, 0];
        value['XYZ'.indexOf(modal.axis ?? 'X')] = typed;
      } else {
        const from = this.planePoint(modal.start), to = this.planePoint(this.mouse);
        const delta = from && to ? to.sub(from) : new THREE.Vector3();
        if (axisVector) {
          const along = axisVector.dot(delta);
          delta.copy(axisVector).multiplyScalar(along);
        }
        value = delta.toArray().map(component => Math.round(component * 1000) / 1000);
      }
    } else if (modal.kind === 'S') {
      const center = this.screenOf(modal.pivot);
      const start = Math.max(8, Math.hypot(modal.start.x - center.x, modal.start.y - center.y));
      const factor = typed ?? Math.round(Math.hypot(this.mouse.x - center.x, this.mouse.y - center.y) / start * 1000) / 1000;
      value = [0, 1, 2].map(index => !modal.axis || 'XYZ'.indexOf(modal.axis) === index ? factor : 1);
    } else {
      const center = this.screenOf(modal.pivot);
      const angleOf = point => Math.atan2(-(point.y - center.y), point.x - center.x);
      let angle = typed !== null ? radians(typed) : angleOf(this.mouse) - angleOf(modal.start);
      // Counter-clockwise on screen is positive when the axis points at the viewer.
      const toViewer = this.camera.position.clone().sub(modal.pivot);
      if (typed === null && axisVector.dot(toViewer) < 0) angle = -angle;
      if (typed === null) angle = radians(Math.round(degrees(angle)));
      value = angle;
    }
    modal.value = value;
    this.preview();
    this.showModal();
  }

  planePoint(screen) {
    const rect = this.dom.canvas.getBoundingClientRect();
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2((screen.x - rect.left) / rect.width * 2 - 1, -((screen.y - rect.top) / rect.height) * 2 + 1), this.camera);
    const normal = this.camera.getWorldDirection(new THREE.Vector3());
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, this.modal.pivot);
    return ray.ray.intersectPlane(plane, new THREE.Vector3());
  }

  preview() {
    const { modal } = this;
    const turn = modal.kind === 'R' ? new THREE.Quaternion().setFromAxisAngle(this.modalAxisVector(), modal.value) : null;
    for (const item of modal.items) {
      const { node } = item;
      if (modal.kind === 'G') node.position.copy(item.position).add(new THREE.Vector3(...modal.value));
      else if (modal.kind === 'S') {
        const factor = new THREE.Vector3(...modal.value);
        node.position.copy(item.position).sub(modal.pivot).multiply(factor).add(modal.pivot);
        node.scale.copy(item.scale).multiply(factor);
      } else {
        node.position.copy(item.position).sub(modal.pivot).applyQuaternion(turn).add(modal.pivot);
        node.quaternion.copy(turn).multiply(item.quaternion);
      }
    }
  }

  showModal() {
    const { modal } = this;
    const label = modal.duplicate ? 'Duplicate' : KIND[modal.kind].label;
    const axis = modal.kind === 'R' ? (modal.axis ?? 'XYZ'[['X', 'Y', 'Z'].findIndex(name => AXES[name] === this.modalAxisVector())]) : modal.axis;
    let text;
    if (modal.kind === 'G') text = modal.value.map((value, index) => `D${'xyz'[index]} ${round(value)} m`).filter((part, index) => !modal.axis || 'XYZ'[index] === modal.axis).join('  ');
    else if (modal.kind === 'S') text = modal.axis ? `Scale ${modal.axis} ${round(modal.value['XYZ'.indexOf(modal.axis)])}` : `Scale ${round(modal.value[0])}`;
    else text = `Rotate ${round(degrees(modal.value))}° around ${axis}`;
    const typing = modal.typed ? `  [${modal.typed}]` : '';
    const help = modal.axis ? 'Type a number · Enter or click to confirm · Esc to cancel'
      : modal.kind === 'G' ? 'X, Y or Z locks an axis · type a number · Enter or click to confirm'
        : 'X, Y or Z for an axis · type a number · Enter or click to confirm';
    this.dom.keycast.hidden = false;
    this.dom.keycast.replaceChildren();
    const main = document.createElement('div');
    main.className = 'modal';
    main.textContent = `${label}${modal.axis ? ` along ${modal.axis}` : ''} · ${text}${typing}`;
    const small = document.createElement('small');
    small.textContent = help;
    main.append(small);
    this.dom.keycast.append(main);
  }

  confirmModal() {
    const { modal } = this;
    if (!modal) return;
    this.modal = null;
    this.endModal();
    const { kind, value } = modal;
    const untouched = kind === 'R' ? Math.abs(value) < 1e-9 : kind === 'S' ? value.every(component => component === 1) : value.every(component => component === 0);
    if (modal.duplicate) {
      if (!untouched) this.engine.redoLast({ value });
      else this.refresh();
      return;
    }
    if (untouched) { this.refresh(); return; }
    if (kind === 'G') this.run(KIND.G.id, { value });
    else if (kind === 'S') this.run(KIND.S.id, { value });
    else this.run(KIND.R.id, { value: angleParam(degrees(value)), orient_axis: modal.axis ?? 'XYZ'[['X', 'Y', 'Z'].findIndex(name => AXES[name] === this.modalAxisVector())], orient_type: 'GLOBAL' });
  }

  cancelModal() {
    if (!this.modal) return;
    this.modal = null;
    this.endModal();
    this.refresh();
  }

  endModal() {
    this.controls.enabled = true;
    this.dom.root.classList.remove('modal');
    this.dom.keycast.hidden = true;
  }

  modalKey(event) {
    const { modal } = this;
    const key = event.key;
    if (key === 'Escape') return this.cancelModal();
    if (key === 'Enter' || key === ' ') return this.confirmModal();
    const upper = key.toUpperCase();
    if (['X', 'Y', 'Z'].includes(upper) && !event.ctrlKey) {
      modal.axis = modal.axis === upper ? null : upper;
      return this.updateModal();
    }
    if (key === 'Backspace') { modal.typed = modal.typed.slice(0, -1); return this.updateModal(); }
    if (/^[0-9.]$/.test(key)) { modal.typed += key; return this.updateModal(); }
    if (key === '-') { modal.typed = modal.typed.startsWith('-') ? modal.typed.slice(1) : `-${modal.typed}`; return this.updateModal(); }
    if (['G', 'R', 'S'].includes(upper) && upper !== modal.kind && !modal.duplicate) {
      const { start } = modal;
      this.cancelModal();
      this.startModal(upper);
      if (this.modal) this.modal.start = start;
      return this.updateModal();
    }
  }

  keycast(keys) {
    if (this.modal) return;
    this.dom.keycast.hidden = false;
    this.dom.keycast.replaceChildren(...keys.map(text => {
      const key = document.createElement('kbd');
      key.textContent = text;
      return key;
    }));
    clearTimeout(this.keycastTimer);
    this.keycastTimer = setTimeout(() => { if (!this.modal) this.dom.keycast.hidden = true; }, 1200);
  }

  // ---------- input ----------
  listen() {
    this.abort = new AbortController();
    const { signal } = this.abort;
    const { canvas } = this.dom;
    let press = null;
    window.addEventListener('pointermove', event => {
      this.mouse = { x: event.clientX, y: event.clientY };
      if (this.modal) this.updateModal();
    }, { signal });
    canvas.addEventListener('pointerdown', event => {
      this.closeMenu();
      if (this.modal) {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (event.button === 0) this.confirmModal();
        else this.cancelModal();
        return;
      }
      press = event.button === 0 ? { x: event.clientX, y: event.clientY } : null;
    }, { signal, capture: true });
    canvas.addEventListener('pointerup', event => {
      if (!press || event.button !== 0) return;
      const moved = Math.hypot(event.clientX - press.x, event.clientY - press.y);
      press = null;
      if (moved > 5) return;
      const name = this.objectAt(event.clientX, event.clientY);
      if (name) this.run('object.select_set', { name, toggle: event.shiftKey });
      else if (!event.shiftKey) this.run('object.select_all', { action: 'DESELECT' });
    }, { signal });
    canvas.addEventListener('contextmenu', event => {
      event.preventDefault();
      if (!this.modal) this.objectMenu(event.clientX, event.clientY);
    }, { signal });
    canvas.addEventListener('mousedown', event => { if (event.button === 1) event.preventDefault(); }, { signal });
    $('build-add').addEventListener('click', event => {
      const rect = event.currentTarget.getBoundingClientRect();
      this.addMenu(rect.left, rect.bottom + 2);
    }, { signal });
    $('build-object').addEventListener('click', event => {
      const rect = event.currentTarget.getBoundingClientRect();
      this.objectMenu(rect.left, rect.bottom + 2);
    }, { signal });
    $('build-undo').addEventListener('click', () => this.action('undo'), { signal });
    $('build-redo').addEventListener('click', () => this.action('redo'), { signal });
    $('build-export').addEventListener('click', () => this.export(), { signal });
    $('build-reset').addEventListener('click', () => this.startOver(), { signal });
    this.dom.layer.addEventListener('pointerdown', event => { if (event.target === this.dom.layer) this.closeMenu(); }, { signal });
    window.addEventListener('keydown', event => this.onKey(event), { signal });
  }

  overViewport() {
    const rect = this.dom.canvas.getBoundingClientRect();
    return this.mouse.x >= rect.left && this.mouse.x <= rect.right && this.mouse.y >= rect.top && this.mouse.y <= rect.bottom;
  }

  onKey(event) {
    if (event.target instanceof HTMLInputElement) return;
    if (this.modal) {
      event.preventDefault();
      this.modalKey(event);
      return;
    }
    if (event.key === 'Escape') { this.closeMenu(); return; }
    const key = event.key.length === 1 ? event.key.toUpperCase() : event.key;
    const ctrl = event.ctrlKey || event.metaKey;
    const combo = [ctrl && 'Ctrl', event.altKey && 'Alt', event.shiftKey && 'Shift', key === ' ' ? 'Space' : key].filter(Boolean);
    const at = this.overViewport() ? this.mouse : (() => {
      const rect = this.dom.canvas.getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    })();
    let handled = true;
    if (ctrl && key === 'Z') this.action(event.shiftKey ? 'redo' : 'undo');
    else if (ctrl) handled = false;
    else if (event.shiftKey && key === 'A') this.addMenu(at.x, at.y);
    else if (event.shiftKey && key === 'D') this.action('duplicate');
    else if (event.altKey && key === 'A') this.action('deselect');
    else if (event.altKey && key === 'H') this.action('reveal');
    else if (event.altKey || event.shiftKey) handled = false;
    else if (['G', 'R', 'S'].includes(key)) this.startModal(key);
    else if (key === 'X' || key === 'Delete') this.action('delete');
    else if (key === 'H') this.action('hide');
    else if (key === 'A') this.action('selectAll');
    else if (key === 'F2') this.action('rename');
    else if (key === 'Home') this.frameAll();
    else handled = false;
    if (!handled) return;
    event.preventDefault();
    this.keycast(combo);
  }

  frameAll() {
    const box = new THREE.Box3().setFromObject(this.parts);
    if (box.isEmpty()) return;
    const center = box.getCenter(new THREE.Vector3());
    const radius = Math.max(0.5, box.getSize(new THREE.Vector3()).length() / 2);
    const direction = this.camera.position.clone().sub(this.controls.target).normalize();
    this.controls.target.copy(center);
    this.camera.position.copy(center).add(direction.multiplyScalar(radius / Math.sin(radians(this.camera.fov / 2)) * 1.1));
    this.controls.update();
  }

  export() {
    if (!this.engine.snapshot().objects.length) { this.toast('Nothing to export yet.'); return; }
    const bytes = this.engine.exportBytes('glb');
    const url = URL.createObjectURL(new Blob([bytes], { type: 'model/gltf-binary' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `${this.challenge.file ?? 'build'}.glb`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    this.toast('Saved. In Blender: File ▸ Import ▸ glTF 2.0, then check the parts against the blueprint.');
  }

  startOver() {
    if (!window.confirm('Start over with an empty scene? Your parts are deleted.')) return;
    try { localStorage.removeItem(DESIGN_KEY(this.challenge.key)); } catch {}
    this.offChange?.();
    this.engine = new FormaEngine({ historyLimit: 64 });
    this.offChange = this.engine.onChange(() => this.refresh());
    this.refresh();
  }
}

function axisLine(from, to, color) {
  const geometry = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(...from), new THREE.Vector3(...to)]);
  return new THREE.Line(geometry, new THREE.LineBasicMaterial({ color }));
}
