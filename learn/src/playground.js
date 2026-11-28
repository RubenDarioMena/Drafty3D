import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { fromEdit, Mesh } from './mesh.js';
import { circle, cone, cube, cylinder, grid, icoSphere, torus, uvSphere } from './primitives.js';
import { invoke, adjust } from './operators.js';
import { meshToGeometry } from './mesh-three.js';
import { toThree } from './camera.js';
import { placeMenu } from './menu.js';
import { normalOffset } from './ops/geometry.js';
import { extrudeRegion } from './ops/extrude.js';
import { insetRegion } from './ops/inset.js';
import { loopCut } from './ops/loopcut.js';
import { bevelEdges } from './ops/bevel.js';
import { merge, deleteGeometry, selectAll } from './ops/merge.js';
import { translate, resize as scaleSelection } from './ops/transform.js';
import { ModifierStack } from './modifiers/stack.js';
import { arrayDefaults } from './modifiers/array.js';
import { mirrorDefaults } from './modifiers/mirror.js';

const $ = id => document.getElementById(id);
const clone = mesh => Object.assign(new Mesh(), structuredClone(mesh));
const kinds = ['verts', 'edges', 'faces'];
const emptySelection = () => ({ verts: new Set(), edges: new Set(), faces: new Set() });
const primitives = { Cube: () => cube(), Cylinder: () => cylinder({ vertices: 16 }), Circle: () => circle(),
  Cone: () => cone(), Torus: () => torus(), Icosphere: () => icoSphere(),
  'UV Sphere': () => uvSphere({ segments: 16, ring_count: 8 }), Grid: () => grid({ x_subdivisions: 4, y_subdivisions: 4 }) };

const state = {
  mesh: null, mods: [], mode: 'faces', extend: false, objectMode: false, armed: null,
  undo: [], redo: [], last: null,
};

// ---------- three.js ----------
const canvas = $('canvas');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x3a3a3a);
const camera = new THREE.PerspectiveCamera(40, 1, 0.05, 200);
camera.position.set(4.4, 3.4, 6.0);
scene.add(camera, new THREE.HemisphereLight(0xffffff, 0x555555, 1.6));
const key = new THREE.DirectionalLight(0xffffff, 1.6);
key.position.set(-1, 1.4, 1);
camera.add(key);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = false;
controls.addEventListener('change', () => { needsRender = true; });
let needsRender = true;
const surface = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial({
  color: 0xffffff, vertexColors: true, roughness: 0.7, metalness: 0, side: THREE.DoubleSide,
  polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
}));
const wire = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0x111111 }));
const wireSelected = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0xffa53a }));
wireSelected.renderOrder = 2;
const points = new THREE.Points(new THREE.BufferGeometry(), new THREE.PointsMaterial({ color: 0x111111, size: 5, sizeAttenuation: false }));
const pointsSelected = new THREE.Points(new THREE.BufferGeometry(), new THREE.PointsMaterial({ color: 0xffa53a, size: 9, sizeAttenuation: false, depthTest: false }));
pointsSelected.renderOrder = 3;
scene.add(surface, wire, wireSelected, points, pointsSelected);

function resize() {
  const { clientWidth: w, clientHeight: h } = canvas;
  if (!w || !h) return;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  needsRender = true;
}
new ResizeObserver(resize).observe($('view'));
renderer.setAnimationLoop(() => {
  if (!needsRender) return;
  needsRender = false;
  renderer.render(scene, camera);
});

const lineGeometry = positions => new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));

function draw(mesh, showSelection) {
  const geometry = meshToGeometry(mesh);
  const faceId = geometry.getAttribute('faceId');
  const colors = new Float32Array(faceId.count * 3);
  const gray = new THREE.Color(0xb4b4b4), orange = new THREE.Color(0xe8923a);
  for (let i = 0; i < faceId.count; i++) {
    (showSelection && mesh.selection.faces.has(faceId.getX(i)) ? orange : gray).toArray(colors, i * 3);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  surface.geometry.dispose();
  surface.geometry = geometry;
  const at = id => toThree(Array.from(mesh.verts.get(id)));
  const lines = [], selectedLines = [], dots = [], selectedDots = [];
  for (const [id, [a, b]] of mesh.edges) {
    (showSelection && mesh.selection.edges.has(id) ? selectedLines : lines).push(...at(a), ...at(b));
  }
  for (const id of mesh.verts.keys()) {
    (showSelection && mesh.selection.verts.has(id) ? selectedDots : dots).push(...at(id));
  }
  for (const [target, data] of [[wire, lines], [wireSelected, selectedLines], [points, showSelection && state.mode === 'verts' ? dots : []], [pointsSelected, selectedDots]]) {
    target.geometry.dispose();
    target.geometry = lineGeometry(data);
  }
  needsRender = true;
}

// ---------- state, history and UI ----------
const snapshot = () => ({ mesh: clone(state.mesh), mods: structuredClone(state.mods) });
const restore = ({ mesh, mods }) => { state.mesh = clone(mesh); state.mods = structuredClone(mods); };

let toastTimer;
function toast(message) {
  const node = $('toast');
  node.textContent = message;
  node.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { node.hidden = true; }, 3200);
}

function guard(fn) {
  try { return fn(); } catch (error) { toast(error?.message || 'That did not work'); refresh(); return undefined; }
}

function evaluated() {
  const stack = new ModifierStack(clone(state.mesh));
  for (const { type, ...settings } of state.mods) stack.add(type, settings);
  return stack.evaluate();
}

function refresh() {
  const shown = state.objectMode ? guard(evaluated) ?? state.mesh : state.mesh;
  draw(shown, !state.objectMode);
  $('n-verts').textContent = shown.verts.size;
  $('n-edges').textContent = shown.edges.size;
  $('n-faces').textContent = shown.faces.size;
  $('undo').disabled = !state.undo.length;
  $('redo').disabled = !state.redo.length;
  $('mode').textContent = state.objectMode ? 'Object' : 'Edit';
  for (const button of document.querySelectorAll('[data-select]')) {
    button.setAttribute('aria-pressed', String(button.dataset.select === state.mode));
    button.disabled = state.objectMode;
  }
  $('extend').setAttribute('aria-pressed', String(state.extend));
  $('tool-loopcut').setAttribute('aria-pressed', String(state.armed === 'loopcut'));
  for (const id of ['extend', 'select-all', 'select-none']) $(id).disabled = state.objectMode;
  for (const button of $('tools').children) {
    button.disabled = state.objectMode && !['tool-array', 'tool-mirror'].includes(button.id);
  }
  const hint = $('hint');
  hint.hidden = state.armed !== 'loopcut';
  hint.textContent = 'Loop Cut: tap an edge of the ring to cut';
  renderAdjust();
}

function commit(mesh, last = null) {
  state.undo.push(snapshot());
  state.redo = [];
  state.mesh = mesh;
  settleSelection();
  state.last = last;
  refresh();
}

function settleSelection() {
  if (state.mesh.selection[state.mode].size) return;
  const found = ['faces', 'edges', 'verts'].find(kind => state.mesh.selection[kind].size);
  if (found) state.mode = found;
}

function reset(name) {
  state.undo = []; state.redo = []; state.last = null; state.armed = null; state.mods = [];
  state.mesh = fromEdit(primitives[name]());
  state.mesh.selection = emptySelection();
  state.objectMode = false;
  refresh();
}

function undo() {
  const previous = state.undo.pop();
  if (!previous) return;
  state.redo.push(snapshot());
  restore(previous);
  state.last = null;
  refresh();
}

function redo() {
  const next = state.redo.pop();
  if (!next) return;
  state.undo.push(snapshot());
  restore(next);
  state.last = null;
  refresh();
}

// ---------- selection ----------
function flush(mesh, kind) {
  const sel = mesh.selection;
  if (kind === 'faces') {
    sel.edges = new Set(); sel.verts = new Set();
    for (const f of sel.faces) mesh.faces.get(f).forEach((v, i, cycle) => {
      sel.verts.add(v);
      sel.edges.add(mesh.edgeBetween(v, cycle[(i + 1) % cycle.length]));
    });
  } else if (kind === 'edges') {
    sel.verts = new Set();
    for (const e of sel.edges) for (const v of mesh.edges.get(e)) sel.verts.add(v);
    sel.faces = new Set([...mesh.faces.keys()].filter(f => mesh.faces.get(f).every((v, i, c) => sel.edges.has(mesh.edgeBetween(v, c[(i + 1) % c.length])))));
  } else {
    sel.edges = new Set([...mesh.edges.keys()].filter(e => mesh.edges.get(e).every(v => sel.verts.has(v))));
    sel.faces = new Set([...mesh.faces.keys()].filter(f => mesh.faces.get(f).every(v => sel.verts.has(v))));
  }
}

function setMode(kind) {
  if (state.mode === kind) return;
  const sel = state.mesh.selection;
  const from = state.mesh;
  // Blender keeps only the elements that are completely selected in the new mode.
  if (kind === 'faces') sel.faces = new Set([...from.faces.keys()].filter(f => from.faces.get(f).every(v => sel.verts.has(v))));
  if (kind === 'edges') sel.edges = new Set([...from.edges.keys()].filter(e => from.edges.get(e).every(v => sel.verts.has(v))));
  state.mode = kind;
  flush(from, kind);
  state.last = null;
  refresh();
}

function toggle(kind, id) {
  const sel = state.mesh.selection;
  const had = sel[kind].has(id);
  if (!state.extend) state.mesh.selection = emptySelection();
  const set = state.mesh.selection[kind];
  if (had && state.extend) set.delete(id); else set.add(id);
  flush(state.mesh, kind);
}

// ---------- picking ----------
const raycaster = new THREE.Raycaster();
const project = (point, rect) => {
  const v = new THREE.Vector3(...point).project(camera);
  return { x: (v.x + 1) / 2 * rect.width, y: (1 - v.y) / 2 * rect.height, z: v.z };
};

function visible(point) {
  const target = new THREE.Vector3(...point);
  const direction = target.clone().sub(camera.position);
  const distance = direction.length();
  raycaster.set(camera.position, direction.normalize());
  const hit = raycaster.intersectObject(surface)[0];
  return !hit || hit.distance > distance - 0.03;
}

function pick(x, y) {
  const rect = canvas.getBoundingClientRect();
  const mesh = state.mesh;
  const ndc = new THREE.Vector2(x / rect.width * 2 - 1, -(y / rect.height) * 2 + 1);
  if (state.mode === 'faces' && state.armed !== 'loopcut') {
    raycaster.setFromCamera(ndc, camera);
    const hit = raycaster.intersectObject(surface)[0];
    return hit ? { kind: 'faces', id: surface.geometry.getAttribute('faceId').getX(3 * hit.faceIndex) } : null;
  }
  const edgeMode = state.mode === 'edges' || state.armed === 'loopcut';
  const candidates = [];
  const source = edgeMode ? mesh.edges : mesh.verts;
  for (const [id, item] of source) {
    const point = edgeMode
      ? [0, 1, 2].map(axis => (mesh.verts.get(item[0])[axis] + mesh.verts.get(item[1])[axis]) / 2)
      : Array.from(item);
    const screen = project(toThree(point), rect);
    const distance = Math.hypot(screen.x - x, screen.y - y);
    if (distance < 32 && screen.z < 1) candidates.push({ id, distance, point: toThree(point) });
  }
  candidates.sort((a, b) => a.distance - b.distance);
  const best = candidates.slice(0, 8).find(c => visible(c.point));
  return best ? { kind: edgeMode ? 'edges' : 'verts', id: best.id } : null;
}

function onTap(x, y) {
  if (state.objectMode) return;
  guard(() => {
    const hit = pick(x, y);
    if (state.armed === 'loopcut') {
      if (!hit) return toast('Tap near the middle of an edge');
      state.armed = null;
      return runTool('loopcut', { edge: hit.id });
    }
    state.last = null;
    if (hit) toggle(hit.kind, hit.id);
    else if (!state.extend) state.mesh.selection = emptySelection();
    refresh();
  });
}

// A tap is one short, still finger or click; orbit, pan and pinch never select.
const pointers = new Map();
let tap = null;
canvas.addEventListener('pointerdown', event => {
  pointers.set(event.pointerId, true);
  tap = pointers.size === 1 ? { id: event.pointerId, x: event.clientX, y: event.clientY, t: performance.now() } : null;
});
canvas.addEventListener('pointermove', event => {
  if (tap && event.pointerId === tap.id && Math.hypot(event.clientX - tap.x, event.clientY - tap.y) > 10) tap = null;
});
const release = event => {
  pointers.delete(event.pointerId);
  if (tap && event.type === 'pointerup' && event.pointerId === tap.id && performance.now() - tap.t < 700) {
    const rect = canvas.getBoundingClientRect();
    onTap(event.clientX - rect.left, event.clientY - rect.top);
  }
  tap = null;
};
canvas.addEventListener('pointerup', release);
canvas.addEventListener('pointercancel', release);

// ---------- tools ----------
const need = (mesh, kind, message) => { if (!mesh.selection[kind].size) throw new RangeError(message); };
const key3 = prefix => ['x', 'y', 'z'].map(axis => prefix + axis);
const tools = {
  extrude: {
    title: 'Extrude Region and Move', operator: 'mesh.extrude_region_move', options: { value: [0, 0, 0.5] },
    fields: [{ key: 'redo.mesh.extrude_region_move.TRANSFORM_OT_translate.value.z', label: 'Distance (normal)', step: 0.1 }],
    check: mesh => need(mesh, 'faces', 'Select a face to extrude'),
    run: (base, p) => extrudeRegion(base, { offset: normalOffset(base, base.selection.faces, p['redo.mesh.extrude_region_move.TRANSFORM_OT_translate.value.z']) }),
  },
  inset: {
    title: 'Inset Faces', operator: 'mesh.inset', options: { thickness: 0.2 },
    fields: [{ key: 'redo.mesh.inset.thickness', label: 'Thickness', step: 0.05, min: 0 }, { key: 'redo.mesh.inset.depth', label: 'Depth', step: 0.05 }],
    check: mesh => need(mesh, 'faces', 'Select a face to inset'),
    run: (base, p) => insetRegion(base, { thickness: p['redo.mesh.inset.thickness'], depth: p['redo.mesh.inset.depth'] }),
  },
  loopcut: {
    title: 'Loop Cut and Slide', operator: 'mesh.loopcut_slide', options: { confirmed: true },
    fields: [
      { key: 'redo.mesh.loopcut_slide.MESH_OT_loopcut.number_cuts', label: 'Number of Cuts', step: 1, min: 1, integer: true },
      { key: 'redo.mesh.loopcut_slide.MESH_OT_loopcut.smoothness', label: 'Smoothness', step: 0.1 },
      { key: 'redo.mesh.loopcut_slide.TRANSFORM_OT_edge_slide.value', label: 'Edge Slide', step: 0.1, min: -1, max: 1 },
    ],
    run: (base, p, context) => loopCut(base, {
      edge: context.edge,
      numberCuts: p['redo.mesh.loopcut_slide.MESH_OT_loopcut.number_cuts'],
      smoothness: p['redo.mesh.loopcut_slide.MESH_OT_loopcut.smoothness'],
      edgeSlide: p['redo.mesh.loopcut_slide.TRANSFORM_OT_edge_slide.value'],
    }),
  },
  bevel: {
    title: 'Bevel', operator: 'mesh.bevel', options: { offset: 0.1 },
    fields: [{ key: 'redo.mesh.bevel.offset', label: 'Width', step: 0.02, min: 0 }, { key: 'redo.mesh.bevel.segments', label: 'Segments', step: 1, min: 1, integer: true }],
    check: mesh => need(mesh, 'edges', 'Select edges to bevel'),
    run: (base, p) => bevelEdges(base, { offset: p['redo.mesh.bevel.offset'], segments: p['redo.mesh.bevel.segments'] }),
  },
  merge: {
    title: 'Merge at Center', operator: 'mesh.merge', options: {}, fields: [],
    check: mesh => need(mesh, 'verts', 'Select vertices to merge'),
    run: base => merge(base, { type: 'CENTER' }),
  },
  delete: {
    title: 'Delete Faces', operator: 'mesh.delete', options: {}, fields: [],
    check: mesh => need(mesh, 'faces', 'Select faces to delete'),
    run: base => deleteGeometry(base, { type: 'FACE' }),
  },
  grab: {
    title: 'Move', operator: 'transform.translate', options: { value: [0, 0, 0.5] },
    fields: key3('redo.transform.translate.value.').map((key, i) => ({ key, label: 'Move ' + 'XYZ'[i], step: 0.1 })),
    check: mesh => { if (!kinds.some(k => mesh.selection[k].size)) throw new RangeError('Nothing selected'); },
    run: (base, p) => translate(base, { value: key3('redo.transform.translate.value.').map(k => p[k]) }),
  },
  scale: {
    title: 'Resize', operator: 'transform.resize', options: { value: [1.5, 1.5, 1.5] },
    fields: key3('redo.transform.resize.value.').map((key, i) => ({ key, label: 'Scale ' + 'XYZ'[i], step: 0.1 })),
    check: mesh => { if (!kinds.some(k => mesh.selection[k].size)) throw new RangeError('Nothing selected'); },
    run: (base, p) => scaleSelection(base, { value: key3('redo.transform.resize.value.').map(k => p[k]) }),
  },
};

function runTool(name, context = {}) {
  const tool = tools[name];
  const base = clone(state.mesh);
  tool.check?.(base);
  const params = invoke(tool.operator, tool.options);
  const result = tool.run(base, params, context);
  commit(result, { name, base, params, context });
}

// Adjust Last Operation: re-run the operator from the saved pre-operation mesh, never chaining.
function rerun(key, value) {
  const { name, base, params, context } = state.last;
  const next = adjust(params, key, value);
  const result = tools[name].run(clone(base), next, context);
  state.mesh = result;
  settleSelection();
  state.last = { name, base, params: next, context };
  const shown = state.objectMode ? evaluated() : state.mesh;
  draw(shown, !state.objectMode);
  $('n-verts').textContent = shown.verts.size;
  $('n-edges').textContent = shown.edges.size;
  $('n-faces').textContent = shown.faces.size;
}

function numberField(label, value, spec, onChange) {
  const wrap = document.createElement('label');
  wrap.append(label);
  const input = document.createElement('input');
  Object.assign(input, { type: 'number', value: String(+Number(value).toFixed(4)), step: spec.step ?? 1, inputMode: 'decimal' });
  if (spec.min !== undefined) input.min = spec.min;
  if (spec.max !== undefined) input.max = spec.max;
  input.addEventListener('input', () => {
    let number = Number(input.value);
    if (input.value.trim() === '' || !Number.isFinite(number)) return;
    if (spec.integer) number = Math.round(number);
    if (spec.min !== undefined) number = Math.max(spec.min, number);
    if (spec.max !== undefined) number = Math.min(spec.max, number);
    guard(() => onChange(number));
  });
  wrap.append(input);
  return wrap;
}

let adjustOpen = true;
function renderAdjust() {
  const panel = $('adjust');
  panel.replaceChildren();
  const heading = document.createElement('h3');
  const body = document.createElement('div');
  body.className = 'pg-fields';
  if (state.objectMode) {
    heading.textContent = 'Modifiers';
    if (!state.mods.length) {
      const note = document.createElement('p');
      note.className = 'pg-note';
      note.textContent = 'Add an Array or Mirror modifier below.';
      body.append(note);
    }
    state.mods.forEach((mod, index) => body.append(modifierBox(mod, index)));
    panel.append(heading, body);
    panel.hidden = false;
    return;
  }
  if (!state.last) { panel.hidden = true; return; }
  const tool = tools[state.last.name];
  heading.textContent = 'Adjust Last Operation: ' + tool.title;
  const fold = document.createElement('button');
  fold.type = 'button';
  fold.className = 'pg-btn';
  fold.id = 'adjust-fold';
  fold.textContent = adjustOpen ? '▾' : '▸';
  fold.setAttribute('aria-label', adjustOpen ? 'Collapse' : 'Expand');
  fold.addEventListener('click', () => { adjustOpen = !adjustOpen; renderAdjust(); });
  heading.append(fold);
  panel.append(heading);
  if (!adjustOpen) { panel.hidden = false; return; }
  for (const spec of tool.fields) {
    body.append(numberField(spec.label, state.last.params[spec.key], spec, value => rerun(spec.key, value)));
  }
  if (!tool.fields.length) {
    const note = document.createElement('p');
    note.className = 'pg-note';
    note.textContent = 'No options.';
    body.append(note);
  }
  panel.append(body);
  panel.hidden = false;
}

// ---------- modifiers ----------
const modifierFields = {
  ARRAY: [['count', 'Count', { step: 1, min: 1, integer: true }], ['factor_x', 'Relative X', { step: 0.1 }], ['factor_y', 'Relative Y', { step: 0.1 }], ['factor_z', 'Relative Z', { step: 0.1 }]],
  MIRROR: [],
};

function modifierBox(mod, index) {
  const box = document.createElement('div');
  box.className = 'pg-mod';
  const title = document.createElement('strong');
  title.textContent = mod.type === 'ARRAY' ? 'Array' : 'Mirror';
  title.style.flex = '1 1 100%';
  box.append(title);
  const commitChange = (key, value) => {
    const before = snapshot();
    const mods = structuredClone(state.mods);
    mods[index] = { ...mods[index], [key]: value };
    // Validate by evaluating before keeping the change.
    const previous = state.mods;
    state.mods = mods;
    try { evaluated(); } catch (error) { state.mods = previous; throw error; }
    state.undo.push(before);
    state.redo = [];
    refresh();
  };
  for (const [key, label, spec] of modifierFields[mod.type]) {
    box.append(numberField(label, mod[key], spec, value => commitChange(key, value)));
  }
  if (mod.type === 'MIRROR') {
    for (const axis of ['x', 'y', 'z']) {
      const wrap = document.createElement('label');
      wrap.className = 'check';
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.checked = mod['axis_' + axis];
      input.addEventListener('change', () => guard(() => commitChange('axis_' + axis, input.checked)));
      wrap.append(input, 'Axis ' + axis.toUpperCase());
      box.append(wrap);
    }
  }
  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'pg-btn';
  remove.textContent = 'Remove';
  remove.addEventListener('click', () => {
    state.undo.push(snapshot());
    state.redo = [];
    state.mods.splice(index, 1);
    refresh();
  });
  box.append(remove);
  return box;
}

function addModifier(type) {
  state.undo.push(snapshot());
  state.redo = [];
  state.mods.push({ type, ...(type === 'ARRAY' ? arrayDefaults : mirrorDefaults) });
  state.objectMode = true;
  state.armed = null;
  state.last = null;
  guard(evaluated);
  refresh();
}

// ---------- menus and buttons ----------
function openAddMenu() {
  const layer = $('menu-layer');
  const menu = document.createElement('div');
  menu.className = 'menu';
  menu.setAttribute('role', 'menu');
  const title = document.createElement('h4');
  title.textContent = 'Add › Mesh (resets the scene)';
  menu.append(title);
  for (const name of Object.keys(primitives)) {
    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('role', 'menuitem');
    button.style.minHeight = '44px';
    button.textContent = name;
    button.addEventListener('click', () => { closeMenu(); guard(() => reset(name)); });
    menu.append(button);
  }
  layer.replaceChildren(menu);
  layer.classList.add('open');
  placeMenu(menu, $('add-button'));
}
function closeMenu() {
  $('menu-layer').classList.remove('open');
  $('menu-layer').replaceChildren();
}
$('menu-layer').addEventListener('pointerdown', event => { if (event.target === $('menu-layer')) closeMenu(); });
$('add-button').addEventListener('click', openAddMenu);
$('undo').addEventListener('click', () => guard(undo));
$('redo').addEventListener('click', () => guard(redo));
$('mode').addEventListener('click', () => { state.objectMode = !state.objectMode; state.armed = null; state.last = null; refresh(); });
for (const button of document.querySelectorAll('[data-select]')) {
  button.addEventListener('click', () => guard(() => { state.armed = null; setMode(button.dataset.select); }));
}
$('extend').addEventListener('click', () => { state.extend = !state.extend; refresh(); });
$('select-all').addEventListener('click', () => guard(() => {
  state.mesh = selectAll(state.mesh, { action: 'SELECT' });
  state.last = null;
  refresh();
}));
$('select-none').addEventListener('click', () => guard(() => {
  state.mesh = selectAll(state.mesh, { action: 'DESELECT' });
  state.last = null;
  refresh();
}));
for (const name of Object.keys(tools)) {
  $('tool-' + name).addEventListener('click', () => guard(() => {
    if (name === 'loopcut') {
      state.armed = state.armed === 'loopcut' ? null : 'loopcut';
      if (state.armed) {
        // A single selected edge is used straight away; otherwise tap one.
        const [edge] = state.mesh.selection.edges;
        if (state.mesh.selection.edges.size === 1) { state.armed = null; return runTool('loopcut', { edge }); }
        if (state.mode !== 'edges') setMode('edges');
      }
      return refresh();
    }
    state.armed = null;
    runTool(name);
  }));
}
$('tool-array').addEventListener('click', () => addModifier('ARRAY'));
$('tool-mirror').addEventListener('click', () => addModifier('MIRROR'));

reset('Cube');
resize();
