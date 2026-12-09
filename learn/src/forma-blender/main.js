// Forma with a desktop layout modelled on Blender 5.3 (unofficial, educational study).
// Connected to the real engine through learn/src/forma/index.js, like the hybrid prototype in
// ../forma-ui; it shares that prototype's parameter-panel builder and engine-gap shims.
import { FormaProjectLibrary, FormaEngine, MemoryStorageAdapter, loadCapacitorFilesystemAdapter } from '../forma/index.js';
import { BlenderViewport } from './viewport.js';
import { Hud, NavGizmo } from './hud.js';
import { el, iconEl, button, menuBar, openMenu, closeMenus, menuOpen, openSearch, setTip } from './ui.js';
import { icon } from './icons.js';
import { createMenus } from './menus.js';
import { PROPERTY_TABS, SIDEBAR_TABS, renderPropertiesTab, renderSidebarTab } from './properties.js';
import { renderOutliner } from './outliner.js';
import { Timeline } from './timeline.js';
import { paramControls } from '../forma-ui/params.js';
import { editCage, historyLabels } from '../forma-ui/engine-gaps.js';
import { objectTransform, uvFaces } from './engine-reads.js';
import { dropdown } from './widgets.js';
import { parseLessonHash } from '../forma-course/lessons.js';
import { createSculptUI } from './sculpt.js';

const $ = id => document.getElementById(id);
const RAD = Math.PI / 180;
const SILENT = id => ['object.mode_set', 'mesh.select_mode', 'forma.select', 'object.select_set', 'object.select_all', 'mesh.select_all'].includes(id)
  || id.startsWith('object.modifier_') || id.startsWith('object.hide_') || id === 'object.rename';
const WORKSPACES = ['Layout', 'Modeling', 'Sculpting', 'UV Editing', 'Texture Paint', 'Shading', 'Animation', 'Rendering', 'Compositing', 'Geometry Nodes', 'Scripting'];
const SUPPORTED_WORKSPACES = new Set(['Layout', 'Modeling', 'Sculpting', 'UV Editing']);

const OBJECT_TOOLS = [
  ['select_box', 'Select Box', 'toolSelectBox', 'W'], ['cursor', 'Cursor', 'toolCursor', null], '|',
  ['move', 'Move', 'toolMove', 'G'], ['rotate', 'Rotate', 'toolRotate', 'R'], ['scale', 'Scale', 'toolScale', 'S'], ['transform', 'Transform', 'toolTransform', null], '|',
  ['annotate', 'Annotate', 'toolAnnotate', null], ['measure', 'Measure', 'toolMeasure', null], '|',
  ['add_cube', 'Add Cube', 'toolAddCube', null],
];
const EDIT_TOOLS = [
  ['select_box', 'Select Box', 'toolSelectBox', 'W'], ['cursor', 'Cursor', 'toolCursor', null], '|',
  ['move', 'Move', 'toolMove', 'G'], ['rotate', 'Rotate', 'toolRotate', 'R'], ['scale', 'Scale', 'toolScale', 'S'], ['transform', 'Transform', 'toolTransform', null], '|',
  ['annotate', 'Annotate', 'toolAnnotate', null], ['measure', 'Measure', 'toolMeasure', null], '|',
  ['add_cube', 'Add Cube', 'toolAddCube', null], '|',
  ['extrude', 'Extrude Region', 'toolExtrude', 'E'], ['inset', 'Inset Faces', 'toolInset', 'I'], ['bevel', 'Bevel', 'toolBevel', 'Ctrl B'],
  ['loopcut', 'Loop Cut', 'toolLoopCut', 'Ctrl R'], ['knife', 'Knife', 'toolKnife', 'K'], ['polybuild', 'Poly Build', 'toolPolyBuild', null],
  ['spin', 'Spin', 'toolSpin', null], ['smooth', 'Smooth', 'toolSmooth', null], ['edge_slide', 'Edge Slide', 'toolEdgeSlide', null],
  ['shrink', 'Shrink/Fatten', 'toolShrink', 'Alt S'], ['shear', 'Shear', 'toolShear', null], ['rip', 'Rip Region', 'toolRip', 'V'],
];
// Tools that are one-shot operators in this study (Blender's are interactive drag tools).
const ONE_SHOT = {
  extrude: 'extrude', inset: 'mesh.inset', bevel: 'mesh.bevel', loopcut: 'mesh.loopcut_slide', spin: 'mesh.spin',
  smooth: 'mesh.vertices_smooth', edge_slide: 'transform.edge_slide', shrink: 'transform.shrink_fatten', shear: 'transform.shear',
  rip: 'mesh.rip_move', add_cube: 'mesh.primitive_cube_add',
};
const UNSUPPORTED_TOOLS = new Set(['cursor', 'annotate', 'measure', 'knife', 'polybuild']);
const TOOL_KIND = { move: 'G', rotate: 'R', scale: 'S', transform: 'G' };
const KIND_LABEL = { G: 'Move', R: 'Rotate', S: 'Resize' };

async function main() {
  // A course lesson (#/lesson/<module>/<example>) runs on a scratch project that is never saved.
  const lessonRoute = parseLessonHash(location.hash);
  let storage, persistent = true;
  if (lessonRoute) { storage = new MemoryStorageAdapter(); persistent = false; }
  else try { storage = await loadCapacitorFilesystemAdapter(); } catch { storage = new MemoryStorageAdapter(); persistent = false; }
  const library = new FormaProjectLibrary({ storage });
  const project = await library.create('Untitled');
  const { engine, autosave } = project;
  const emptyDesign = new FormaEngine().saveDesign();

  const ui = {
    workspace: 'Layout', tool: 'select_box', sidebar: false, sidebarTab: 'Item', toolbar: true, toolSettings: true,
    adjustPanel: true, adjust: { visible: false, open: true, key: null, rendered: null }, maximized: false, statusBar: true,
    propsTab: 'object', shading: 'SOLID', xray: false, overlays: true, gizmos: true, boxMode: 'SET',
    orient: 'GLOBAL', pivot: 'MEDIAN', proportional: false, proportionalSize: 1, outlinerQuery: '', save: 'idle',
    // Lessons recorded before Forma could sculpt show Sculpt Mode without entering it (the object stays in
    // Object Mode, docs/learn/forma-course.md); outside those lessons Sculpt Mode is real.
    lesson: null, sculptPreview: false,
  };
  // UI events a lesson's Your turn listens to (view, mode, proportional, propsTab): they change
  // what the learner sees but not the Forma document, so the engine's onChange doesn't report them.
  const hooks = new EventTarget();
  const emit = (type, detail) => hooks.dispatchEvent(new CustomEvent(type, { detail }));

  // ── Viewport ──────────────────────────────────────────────────────────────
  const region = $('bl-v3d-region');
  const size = () => [Math.max(1, region.clientWidth), Math.max(1, region.clientHeight), devicePixelRatio || 1];
  const [w0, h0, r0] = size();
  const view = engine.createView({ width: w0, height: h0, pixelRatio: r0, azimuth: 46.7, elevation: 26.4, distance: 19, fov: 39.6 });
  const viewport = new BlenderViewport($('bl-canvas'), engine, view);
  const hud = new Hud($('bl-hud'), view);
  const gizmo = new NavGizmo($('bl-navgizmo'), view, {
    onView: name => setView(name),
    onOrbit: (dx, dy) => view.orbit(-dx, dy),
  });
  viewport.afterRender = () => {
    hud.draw({ cursor: snap().cursor, origins: viewport.origins(), showCursor: ui.overlays, showOrigins: ui.overlays });
    if (ui.gizmos) gizmo.draw();
    renderViewInfo();
  };
  new ResizeObserver(() => { const [w, h, r] = size(); viewport.resize(w, h, r); hud.resize(w, h, r); }).observe(region);

  const snap = () => engine.snapshot();
  const has = id => { try { engine.describeCommand(id); return true; } catch { return false; } };
  const describe = id => { try { return engine.describeCommand(id); } catch { return null; } };
  const hasSelection = () => { const s = snap(); return s.mode === 'EDIT' ? (s.edit?.selectedVerts ?? 0) > 0 : s.selected.length > 0; };

  // ── Reports (Blender shows them in the status bar) ────────────────────────
  let reportTimer = 0;
  const report = (text, kind = 'info') => {
    const node = $('bl-status-report');
    node.replaceChildren(el('span', { className: `bl-report is-${kind}` }, [iconEl(kind === 'error' ? 'close' : 'info'), el('span', { textContent: text })]));
    clearTimeout(reportTimer);
    reportTimer = setTimeout(() => node.replaceChildren(), 4200);
  };
  const explain = error => error?.reason ? `${error.paramId ?? 'Parameter'}: ${error.reason}` : (error?.cause?.message ?? error?.message ?? String(error));

  // Forma's default framing margin (1.1) leaves geometry outside the view in perspective (finding in
  // docs/ui/forma-blender-ui.md); Blender's View All keeps a visible border.
  const FRAME = { margin: 1.3 };

  /** Run an engine command. Non-silent ones open "Adjust Last Operation". */
  const run = (id, params = {}, { open = true } = {}) => {
    const wasEmpty = snap().objects.length === 0;
    try { engine.execute(id, params); } catch (error) { report(explain(error), 'error'); return false; }
    if (wasEmpty && snap().objects.length) engine.viewAll(view, FRAME);
    ui.adjust = SILENT(id) || !open ? { ...ui.adjust, visible: false } : { visible: true, open: true, key: snap().revision, rendered: ui.adjust.rendered };
    schedule(new Set(['adjust']));
    return true;
  };

  // ── Engine → UI ───────────────────────────────────────────────────────────
  let pending = null, pendingChrome = false;
  // chrome = false: only the viewport redraws (each sample of a brush stroke).
  const schedule = (changes, chrome = true) => {
    if (!pending) { pending = new Set(); requestAnimationFrame(flush); }
    for (const change of changes) pending.add(change);
    if (chrome) pendingChrome = true;
  };
  const flush = () => {
    const changes = pending, chrome = pendingChrome; pending = null; pendingChrome = false;
    viewport.sync(changes);
    if (chrome && [...changes].some(change => change !== 'view')) renderChrome(changes);
  };
  engine.onChange(({ type, changes }) => {
    if (['undo', 'redo', 'load', 'import'].includes(type)) ui.adjust.visible = false;
    if (type === 'view') { viewport.requestRender(); return; }
    if (type === 'sculpt') { schedule(changes, false); return; }
    schedule(changes.size ? changes : new Set(['history']));
  });
  autosave?.onStatus?.(({ status }) => { ui.save = status; renderStatusBar(); });

  // ── View helpers ──────────────────────────────────────────────────────────
  const setView = name => { try { view.setView(name); if (view.state.projection === 'PERSP' && ui.autoPerspective !== false) { view.setProjection('ORTHO'); ui.autoOrtho = true; } emit('view', name); } catch (error) { report(explain(error), 'error'); } };
  const toggleOrtho = () => { view.setProjection(view.state.projection === 'ORTHO' ? 'PERSP' : 'ORTHO'); ui.autoOrtho = false; };
  const orbitStep = (dx, dy) => {
    if (ui.autoOrtho) { view.setView('USER'); view.setProjection('PERSP'); ui.autoOrtho = false; }
    view.state.viewUp = undefined;
    view.state.azimuth = (view.state.azimuth + dx) % 360;
    view.state.elevation = Math.max(-89.9, Math.min(89.9, view.state.elevation + dy));
    view.updateMatrices();
  };
  const orbit = (dx, dy) => {
    // Leaving an axis view returns to a perspective "User" view, as Blender's auto-perspective does.
    if (ui.autoOrtho) { view.setProjection('PERSP'); ui.autoOrtho = false; }
    if (view.state.viewUp) view.setView('USER');
    view.orbit(dx, dy);
  };
  const frameSelected = () => { try { if (hasSelection()) engine.viewSelected(view, FRAME); else engine.viewAll(view, FRAME); emit('view', 'SELECTED'); } catch (error) { report(explain(error), 'error'); } };
  const frameAll = () => { try { engine.viewAll(view, FRAME); emit('view', 'ALL'); } catch (error) { report(explain(error), 'error'); } };
  const zoom = amount => view.dolly(amount);
  const focalLength = () => 18 / Math.tan(view.state.fov * RAD / 2); // 36 mm sensor, horizontal fit
  const setFocalLength = mm => { view.state.fov = 2 * Math.atan(18 / mm) / RAD; view.updateMatrices(); };
  const setClip = (near, far) => { if (near != null) view.state.near = near; if (far != null) view.state.far = far; view.updateMatrices(); };

  const viewName = () => {
    const names = { RIGHT: 'Right', LEFT: 'Left', BACK: 'Back', FRONT: 'Front', TOP: 'Top', BOTTOM: 'Bottom' };
    const axis = gizmo.currentAxisView();
    const ortho = view.state.projection === 'ORTHO';
    if (axis && view.state.viewUp) return `${names[axis]} ${ortho ? 'Orthographic' : 'Perspective'}`;
    return `User ${ortho ? 'Orthographic' : 'Perspective'}`;
  };
  function renderViewInfo() {
    const s = snap();
    const collection = s.objects.find(o => o.name === s.active)?.collections?.find(Boolean) ?? 'Scene Collection';
    const lines = [viewName(), `(${timeline.frame}) ${collection}${s.active ? ` | ${s.active}` : ''}`];
    if (view.state.projection === 'ORTHO' && view.state.viewUp) lines.push(`Meters`);
    const node = $('bl-view-info');
    if (node.dataset.text !== lines.join('\n')) { node.dataset.text = lines.join('\n'); node.replaceChildren(...lines.map(text => el('div', { textContent: text }))); }
  }

  // ── Modal transforms (G / R / S, like Blender) ────────────────────────────
  let pointer = null;          // last pointer position over the viewport (CSS px)
  let modal = null;            // { session, kind, axis, numeric, release }
  const regionPoint = event => { const rect = region.getBoundingClientRect(); return [event.clientX - rect.left, event.clientY - rect.top]; };
  const startModal = (kind, { at, release = false, axis = null, options = {} } = {}) => {
    if (modal) return;
    if (!hasSelection()) { report('Nothing selected', 'error'); return; }
    const start = at ?? pointer ?? [region.clientWidth / 2, region.clientHeight / 2];
    try {
      const session = engine.beginTransform(kind, start, { view, orient_type: ui.orient, pivot_point: ui.pivot,
        use_proportional_edit: ui.proportional, proportional_size: ui.proportionalSize, axis, ...options });
      modal = { session, kind, axis, numeric: '', release, pointer: start, orient: options.orient_type ?? ui.orient };
      if (axis) session.update(start, { axis });
      renderModal();
    } catch (error) { report(explain(error), 'error'); }
  };
  const updateModal = () => {
    if (!modal) return;
    const mods = { axis: modal.axis };
    if (modal.numeric && modal.numeric !== '-' && modal.session.inputNumber(modal.numeric) !== false) {
      modal.session.update(modal.pointer, mods);
    } else {
      // The contract has no call to clear typed input (finding in docs/ui/forma-blender-ui.md);
      // resetting the session's field returns it to mouse-driven values.
      modal.session.numeric = null;
      modal.session.update(modal.pointer, mods);
    }
    renderModal();
  };
  const endModal = confirm => {
    if (!modal) return;
    const { session } = modal;
    modal = null;
    try { if (confirm) session.confirm(); else session.cancel(); } catch (error) { report(explain(error), 'error'); }
    $('bl-modal-info').hidden = true;
    if (confirm) { ui.adjust = { visible: true, open: true, key: snap().revision, rendered: ui.adjust.rendered }; schedule(new Set(['adjust'])); }
    renderStatusBar();
  };
  function renderModal() {
    if (!modal) return;
    const t = snap().transform;
    const node = $('bl-modal-info');
    node.hidden = false;
    let text = KIND_LABEL[modal.kind] ?? 'Transform';
    if (t) {
      const v = t.value;
      const n = x => (Number.isFinite(x) ? x : 0);
      const vec = Array.isArray(v) ? v.map(n) : [n(v), 0, 0];
      if (modal.kind === 'R') text = `Rotation: ${(n(Array.isArray(v) ? v[0] : v) / RAD).toFixed(2)}°`;
      else if (modal.kind === 'G') text = `D: ${vec.map(x => x.toFixed(4)).join('  ')} m (${Math.hypot(...vec).toFixed(4)} m)`;
      else text = `Scale X: ${vec[0].toFixed(4)}  Y: ${vec[1].toFixed(4)}  Z: ${vec[2].toFixed(4)}`;
    }
    if (modal.numeric) text = `${KIND_LABEL[modal.kind]}: [${modal.numeric}|]`;
    if (modal.axis) text += `  along ${modal.orient === 'GLOBAL' ? 'global' : modal.orient.toLowerCase()} ${modal.axis}`;
    if (ui.proportional) text += `  Proportional size: ${ui.proportionalSize.toFixed(2)}`;
    node.textContent = text;
    renderStatusBar();
  }

  const extrude = () => {
    const s = snap();
    if (s.mode !== 'EDIT') return;
    if (!hasSelection()) { report('Nothing selected', 'error'); return; }
    if (!run('mesh.extrude_region_move', { TRANSFORM_OT_translate: { value: [0, 0, 0] } }, { open: false })) return;
    // Faces move along their normal, other elements freely: Blender's default for E.
    if (s.selectMode === 'FACE') startModal('G', { axis: 'Z', options: { orient_type: 'NORMAL' } });
    else startModal('G');
  };
  const duplicate = () => {
    const edit = snap().mode === 'EDIT';
    if (!run(edit ? 'mesh.duplicate' : 'object.duplicate', {}, { open: false })) return;
    startModal('G');
  };

  // ── Property editing helpers (N panel / Object tab) ───────────────────────
  let chain = null; // keeps one history step per drag: { key, revision, start }
  const chained = (key, phase) => chain && chain.key === key && phase === 'drag' && snap().revision === chain.revision;
  const P = { pivot_point: 'INDIVIDUAL_ORIGINS' };
  const editTransform = (kind, axis, value, phase) => {
    const s = snap();
    if (s.mode !== 'OBJECT') return;
    const t = objectTransform(engine);
    if (!t) return;
    const key = `${kind}:${axis}`;
    try {
      if (kind === 'location') {
        if (chained(key, phase)) {
          const delta = [0, 0, 0]; delta[axis] = value - chain.start;
          engine.redoLast({ ...snap().history.lastCommand.params, value: delta });
        } else {
          const delta = [0, 0, 0]; delta[axis] = value - t.location[axis];
          if (Math.abs(delta[axis]) < 1e-9) return;
          engine.execute('transform.translate', { value: delta, orient_type: 'GLOBAL', ...P });
          chain = phase === 'drag' ? { key, start: t.location[axis] } : null;
        }
      } else if (kind === 'scale') {
        if (chained(key, phase)) {
          const ratio = [1, 1, 1]; ratio[axis] = chain.start ? value / chain.start : 1;
          engine.redoLast({ ...snap().history.lastCommand.params, value: ratio });
        } else {
          if (!t.scale[axis]) { report('Cannot scale from zero; use Object ▸ Clear ▸ Scale first', 'error'); return; }
          const ratio = [1, 1, 1]; ratio[axis] = value / t.scale[axis];
          if (Math.abs(ratio[axis] - 1) < 1e-9) return;
          engine.execute('transform.resize', { value: ratio, orient_type: 'LOCAL', ...P });
          chain = phase === 'drag' ? { key, start: t.scale[axis] } : null;
        }
      } else if (kind === 'rotation') {
        // Rotations go through forma.modal_transform (radians in, degrees stored). transform.rotate in
        // Object Mode reads its radians as degrees (finding in docs/ui/forma-blender-ui.md).
        // Euler XYZ = Rz·Ry·Rx: a Z change is one global turn; X and Y are rebuilt exactly from global
        // turns (clear, then X, Y, Z), so they apply when the drag ends.
        const turn = (name, angle) => engine.execute('forma.modal_transform', { kind: 'R', value: angle, axis: name, orient_type: 'GLOBAL', ...P });
        if (axis === 2) {
          if (chained(key, phase)) engine.redoLast({ ...snap().history.lastCommand.params, value: value - chain.start });
          else {
            const delta = value - t.rotation[2];
            if (Math.abs(delta) < 1e-9) return;
            turn('Z', delta);
            chain = phase === 'drag' ? { key, start: t.rotation[2] } : null;
          }
        } else {
          if (phase === 'drag') return;
          const target = [...t.rotation]; target[axis] = value;
          engine.execute('object.rotation_clear', {});
          ['X', 'Y', 'Z'].forEach((name, index) => { if (Math.abs(target[index]) > 1e-12) turn(name, target[index]); });
          chain = null;
        }
      }
      if (chain) chain.revision = snap().revision;
      if (phase === 'end') chain = null;
    } catch (error) { chain = null; report(explain(error), 'error'); }
  };

  const objectWorldMatrix = name => {
    const item = engine.meshes().find(m => m.name === name);
    return item ? viewportMatrix(item) : null;
  };
  const viewportMatrix = item => viewport.objects.get(item.name)?.mesh.matrix ?? null;
  const editMedian = () => {
    const s = snap();
    const cage = editCage(engine);
    const selection = engine.editOverlay();
    if (!cage || !selection?.vertices?.length) return null;
    const matrix = objectWorldMatrix(cage.object);
    const sum = [0, 0, 0];
    for (const index of selection.vertices) {
      const [x, y, z] = cage.verts[index];
      const e = matrix?.elements;
      const p = e ? [e[0] * x + e[4] * y + e[8] * z + e[12], e[1] * x + e[5] * y + e[9] * z + e[13], e[2] * x + e[6] * y + e[10] * z + e[14]] : [x, y, z];
      for (let k = 0; k < 3; k++) sum[k] += p[k];
    }
    void s;
    return { point: sum.map(v => v / selection.vertices.length), count: selection.vertices.length };
  };
  const editMedianAxis = (axis, value, phase) => {
    const median = editMedian();
    if (!median) return;
    const key = `median:${axis}`;
    try {
      if (chained(key, phase)) {
        const delta = [0, 0, 0]; delta[axis] = value - chain.start;
        engine.redoLast({ ...snap().history.lastCommand.params, value: delta });
      } else {
        const delta = [0, 0, 0]; delta[axis] = value - median.point[axis];
        if (Math.abs(delta[axis]) < 1e-9) return;
        engine.execute('transform.translate', { value: delta, orient_type: 'GLOBAL' });
        chain = phase === 'drag' ? { key, start: median.point[axis] } : null;
      }
      if (chain) chain.revision = snap().revision;
      if (phase === 'end') chain = null;
    } catch (error) { chain = null; report(explain(error), 'error'); }
  };
  const dimensions = () => {
    const item = engine.meshes().find(m => m.name === snap().active);
    if (!item) return null;
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < item.positions.length; i += 3) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], item.positions[i + k]); max[k] = Math.max(max[k], item.positions[i + k]); }
    if (!Number.isFinite(min[0])) return [0, 0, 0];
    return max.map((v, k) => (v - min[k]) * Math.abs(item.scale[k]));
  };
  const editDimension = (axis, value, phase) => {
    const d = dimensions();
    const t = objectTransform(engine);
    if (!d || !t || !d[axis]) return;
    editTransform('scale', axis, t.scale[axis] * value / d[axis], phase);
  };

  const setModifierProperty = (ref, property, value) => {
    const last = snap().history.lastCommand;
    try {
      if (last?.id === 'object.modifier_set_property' && last.params.modifier === ref.modifier && last.params.property === property && modifierChain === snap().revision) {
        engine.redoLast({ ...last.params, value });
      } else engine.execute('object.modifier_set_property', { ...ref, property, value });
      modifierChain = snap().revision;
    } catch (error) { report(explain(error), 'error'); }
  };
  let modifierChain = null;

  const renameActive = name => { if (name && name !== snap().active) run('object.rename', { name }, { open: false }); };
  const setHidden = (name, hidden) => {
    if (hidden) { if (run('object.select_set', { name }, { open: false })) run('object.hide_view_set', {}, { open: false }); }
    else run('object.hide_view_clear', {}, { open: false });
  };

  // ── Menus ─────────────────────────────────────────────────────────────────
  const timeline = new Timeline($('bl-timeline-header'), $('bl-timeline-body'));
  const ctx = {
    engine, view, ui, has, run: (id, params, opts) => run(id, params, opts), snap,
    label: id => describe(id)?.label ?? id, description: id => describe(id)?.description ?? '',
    toggleToolbar: () => { ui.toolbar = !ui.toolbar; renderChrome(); },
    toggleSidebar: () => { ui.sidebar = !ui.sidebar; renderChrome(); },
    toggleToolSettings: () => { ui.toolSettings = !ui.toolSettings; renderChrome(); },
    toggleAdjust: () => { ui.adjustPanel = !ui.adjustPanel; renderChrome(); },
    toggleStatusBar: () => { ui.statusBar = !ui.statusBar; $('bl-statusbar').hidden = !ui.statusBar; },
    toggleMaximize: () => { ui.maximized = !ui.maximized; applyWorkspace(); },
    toggleFullscreen: () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.())?.catch?.(() => {}),
    frameSelected, frameAll, setView, toggleOrtho, orbitStep, zoom,
    setTool: tool => { ui.tool = tool; renderChrome(); },
    modal: kind => startModal(kind), extrude, duplicate,
    rename: () => promptRename(), undo: () => safely(() => engine.undo()), redo: () => safely(() => engine.redo()),
    repeatLast: () => { const last = snap().history.lastCommand; if (last) run(last.id, last.params); },
    showAdjust: () => { ui.adjustPanel = true; ui.adjust = { ...ui.adjust, visible: true, open: true }; renderChrome(); },
    undoHistoryItems: () => {
      const { done, undone } = historyLabels(engine);
      const current = done.length;
      const rows = [{ label: 'Original', index: 0 }, ...done.map((label, i) => ({ label, index: i + 1 })), ...undone.map((label, i) => ({ label, index: current + i + 1 }))];
      return rows.slice(-24).map(row => ({ label: row.label, checked: row.index === current, action: () => safely(() => {
        for (let i = current; i > row.index; i--) engine.undo();
        for (let i = current; i < row.index; i++) engine.redo();
      }) }));
    },
    menuSearch: () => menuSearch(), operatorSearch: () => operatorSearch(),
    cycleWorkspace: step => setWorkspace(WORKSPACES[(WORKSPACES.indexOf(ui.workspace) + step + WORKSPACES.length) % WORKSPACES.length]),
    fileNew, fileOpen, fileSave, fileSaveAs: fileSave, fileImport, fileExport,
    showShortcuts: () => showShortcuts(), showAbout: () => showAbout(),
    // Properties / sidebar
    activeTool: () => activeTool(), editTransform, editMedian, editMedianAxis, dimensions, editDimension, setModifierProperty,
    renameActive, setHidden, focalLength, setFocalLength, setClip,
    showPropertiesTab: tab => { ui.propsTab = tab; renderProperties(true); emit('propsTab', tab); },
    // Outliner
    rerenderOutliner: () => renderOutlinerArea(),
    toggleHidden: (name, visible) => setHidden(name, visible),
    outlinerSelect: (name, event) => {
      if (snap().mode === 'EDIT' && name !== snap().active) { report('Leave Edit Mode (Tab) to select another object', 'error'); return; }
      run('object.select_set', { name, toggle: Boolean(event.ctrlKey || event.metaKey) }, { open: false });
    },
    inlineRename: (nameNode, objectName) => inlineRename(nameNode, objectName),
    outlinerContext: () => [
      { label: 'Select All', action: () => run('object.select_all', { action: 'SELECT' }, { open: false }) },
      { label: 'Deselect All', action: () => run('object.select_all', { action: 'DESELECT' }, { open: false }) },
      { separator: true },
      { label: 'New Collection', disabled: !has('collection.create'), action: () => run('collection.create', {}) },
      { separator: true },
      { label: 'Show Hidden Objects', action: () => run('object.hide_view_clear', {}, { open: false }) },
      { label: 'Delete', disabled: !snap().selected.length, action: () => run('object.delete', {}, { open: false }) },
    ],
  };
  const menus = createMenus(ctx);
  const safely = fn => { try { fn(); } catch (error) { report(explain(error), 'error'); } };
  const sculpt = createSculptUI({ engine, view, viewport, region, snap, run, report: (text, kind) => report(text, kind), safely,
    renderChrome: () => renderChrome(), renderHeader: () => renderHeader(), renderToolSettings: () => renderToolSettings(),
    hideAdjust: () => { ui.adjust = { ...ui.adjust, visible: false }; renderAdjust(); } });

  // ── Top bar ───────────────────────────────────────────────────────────────
  $('bl-logo').innerHTML = icon('view3d');
  $('bl-logo').addEventListener('click', event => openMenu([
    { label: 'About this UI study', action: showAbout },
    { label: 'Keyboard Shortcuts', action: showShortcuts },
  ], event.currentTarget));
  menuBar($('bl-topmenus'), [
    { label: 'File', items: menus.file }, { label: 'Edit', items: menus.edit }, { label: 'Render', items: menus.render },
    { label: 'Window', items: menus.window }, { label: 'Help', items: menus.help },
  ]);
  $('bl-workspaces').replaceChildren(...WORKSPACES.map(name => {
    const tab = el('button', { type: 'button', className: 'bl-ws-tab', textContent: name, dataset: { workspace: name } });
    if (!SUPPORTED_WORKSPACES.has(name)) setTip(tab, { title: name, description: 'This workspace is not available in Forma yet.' });
    tab.addEventListener('click', () => setWorkspace(name));
    return tab;
  }));
  const datablock = (node, iconName, label) => node.replaceChildren(
    button({ icon: iconName, title: 'Browse', className: 'bl-db-browse', caret: true, disabled: true }),
    el('span', { className: 'bl-db-name', textContent: label }),
    button({ icon: 'copy', title: 'New (not in Forma)', className: 'bl-db-btn', disabled: true }),
    button({ icon: 'close', title: 'Remove (not in Forma)', className: 'bl-db-btn', disabled: true }));
  datablock($('bl-scene'), 'tabScene', 'Scene');
  datablock($('bl-viewlayer'), 'tabViewLayer', 'ViewLayer');

  function setWorkspace(name) {
    if (!SUPPORTED_WORKSPACES.has(name)) { report(`${name} workspace is not available in Forma yet`, 'error'); return; }
    ui.workspace = name;
    ui.maximized = false;
    const s = snap();
    // Workspaces carry a mode, like Blender's (Modeling and UV Editing open in Edit Mode, Sculpting in Sculpt Mode).
    const wanted = { Layout: 'OBJECT', Sculpting: 'SCULPT' }[name] ?? 'EDIT';
    if (s.active && s.mode !== wanted && (wanted !== 'OBJECT' || s.mode !== 'OBJECT')) run('object.mode_set', { mode: wanted }, { open: false });
    applyWorkspace();
    renderChrome();
  }
  function applyWorkspace() {
    const app = $('app');
    app.dataset.workspace = ui.workspace;
    app.classList.toggle('is-maximized', ui.maximized);
    for (const tab of document.querySelectorAll('.bl-ws-tab')) tab.setAttribute('aria-pressed', String(tab.dataset.workspace === ui.workspace));
    $('bl-uv').hidden = ui.workspace !== 'UV Editing' || ui.maximized;
    requestAnimationFrame(drawUV);
  }

  // ── 3D Viewport header ────────────────────────────────────────────────────
  const editorTypeButton = (iconName, label) => {
    const node = button({ icon: iconName, title: `Editor Type: ${label}`, className: 'bl-editor-type', caret: true });
    node.addEventListener('click', () => openMenu([
      { header: 'General' }, { label: '3D Viewport', icon: 'view3d', disabled: label !== '3D Viewport' },
      { label: 'Image Editor', icon: 'tabTexture', disabled: true }, { label: 'UV Editor', icon: 'tabTexture', disabled: true },
      { header: 'Animation' }, { label: 'Timeline', icon: 'timeline', disabled: true },
      { header: 'Data' }, { label: 'Outliner', icon: 'outliner', disabled: true }, { label: 'Properties', icon: 'properties', disabled: true },
    ], node));
    return node;
  };
  function renderHeader() {
    const s = snap();
    const edit = s.mode === 'EDIT';
    const sculptMode = s.mode === 'SCULPT';
    if (edit || sculptMode) ui.sculptPreview = false;
    const preview = ui.sculptPreview;
    const lessonSculpt = Boolean(ui.lesson?.sculpt);
    const sculptItem = lessonSculpt
      ? { id: 'SCULPT', label: 'Sculpt Mode', icon: 'objectMode', tip: { title: 'Sculpt Mode', description: 'Shown for this lesson only: the lesson was recorded with the object kept in Object Mode.' } }
      : { id: 'SCULPT', label: 'Sculpt Mode', icon: 'sculptMode', disabled: !s.active, tip: { title: 'Sculpt Mode', description: 'Sculpt the active mesh with brushes, masks and trim tools' } };
    const modeItems = [{ id: 'OBJECT', label: 'Object Mode', icon: 'objectMode' }, { id: 'EDIT', label: 'Edit Mode', icon: 'editMode' }, sculptItem,
      ...['Vertex Paint', 'Weight Paint', 'Texture Paint'].map(label => ({ id: label, label, disabled: true, tip: { title: label, description: 'Not available in Forma yet.' } }))];
    const mode = dropdown(preview ? 'SCULPT' : s.mode, modeItems, value => {
      if (!s.active) { report('No active object', 'error'); return; }
      if (lessonSculpt) {
        setSculptPreview(value === 'SCULPT');
        if (value !== 'SCULPT' && value !== s.mode) run('object.mode_set', { mode: value }, { open: false });
        else if (edit) run('object.mode_set', { mode: 'OBJECT' }, { open: false });
      } else if (value !== s.mode) run('object.mode_set', { mode: value }, { open: false });
      renderChrome();
    }, { icon: edit ? 'editMode' : sculptMode ? 'sculptMode' : 'objectMode', className: 'bl-mode', tip: { title: 'Mode', description: 'Sets the object interaction mode', shortcut: 'Tab' } });
    const left = [editorTypeButton('view3d', '3D Viewport'), mode];
    if (edit) {
      const seg = el('div', { className: 'bl-seg' }, [['VERT', 'vertSel', 'Vertex', '1'], ['EDGE', 'edgeSel', 'Edge', '2'], ['FACE', 'faceSel', 'Face', '3']].map(([type, iconName, label, key]) =>
        button({ icon: iconName, title: label, tip: { title: label, description: `${label} select mode`, shortcut: key, python: `bpy.ops.mesh.select_mode(type='${type}')` }, pressed: s.selectMode === type, className: 'bl-seg-btn',
          onClick: () => run('mesh.select_mode', { type }, { open: false }) })));
      left.push(seg);
    }
    const bar = el('div', { className: 'bl-menubar' });
    menuBar(bar, sculptMode
      ? [{ label: 'View', items: menus.view }, { label: 'Sculpt', items: sculpt.menus.sculpt }, { label: 'Mask', items: sculpt.menus.mask }, { label: 'Face Sets', items: sculpt.menus.faceSets }]
      : edit
      ? [{ label: 'View', items: menus.view }, { label: 'Select', items: menus.select }, { label: 'Add', items: menus.add }, { label: 'Mesh', items: menus.mesh },
        { label: 'Vertex', items: menus.vertex }, { label: 'Edge', items: menus.edge }, { label: 'Face', items: menus.face }, { label: 'UV', items: menus.uv }]
      : [{ label: 'View', items: menus.view }, { label: 'Select', items: menus.select }, { label: 'Add', items: menus.add }, { label: 'Object', items: menus.object }]);
    left.push(bar);
    $('bl-v3d-left').replaceChildren(...left);
    $('app').dataset.previewMode = preview ? 'sculpt' : '';
    $('app').dataset.mode = s.mode;

    if (sculptMode) {
      $('bl-v3d-center').replaceChildren(...sculpt.headerRight());
    } else {
    const orientItems = [['GLOBAL', 'Global'], ['LOCAL', 'Local'], ['NORMAL', 'Normal'], ['VIEW', 'View'], ['CURSOR', 'Cursor']].map(([id, label]) => ({ id, label }));
    const pivotItems = [['BOUNDING_BOX_CENTER', 'Bounding Box Center'], ['CURSOR', '3D Cursor'], ['INDIVIDUAL_ORIGINS', 'Individual Origins'], ['MEDIAN', 'Median Point'], ['ACTIVE_ELEMENT', 'Active Element']].map(([id, label]) => ({ id, label }));
    const pivotDrop = dropdown(ui.pivot, pivotItems, value => { ui.pivot = value; renderHeader(); }, { icon: 'pivot', className: 'bl-icon-drop', tip: { title: 'Transform Pivot Point', description: pivotItems.find(i => i.id === ui.pivot)?.label } });
    pivotDrop.querySelector('.bl-dropdown-label').remove();
    $('bl-v3d-center').replaceChildren(
      dropdown(ui.orient, orientItems, value => { ui.orient = value; renderHeader(); }, { icon: 'orientGlobal', className: 'bl-orient', tip: { title: 'Transform Orientation', description: 'Orientation used by G, R and S' } }),
      pivotDrop,
      el('div', { className: 'bl-seg' }, [
        button({ icon: 'snap', title: 'Snap', tip: { title: 'Snap', description: 'Not available in Forma yet.' }, className: 'bl-seg-btn', pressed: false, disabled: true }),
        button({ icon: 'snapIncrement', title: 'Snap Target', className: 'bl-seg-btn', caret: true, disabled: true }),
      ]),
      el('div', { className: 'bl-seg' }, [
        button({ icon: 'proportional', title: 'Proportional Editing', tip: { title: 'Proportional Editing', description: 'Transforms also move nearby elements with a falloff', shortcut: 'O' },
          className: 'bl-seg-btn bl-proportional', pressed: ui.proportional, onClick: () => { ui.proportional = !ui.proportional; emit('proportional', ui.proportional); renderHeader(); } }),
        button({ icon: 'falloff', title: 'Proportional Editing Falloff', className: 'bl-seg-btn', caret: true, disabled: !ui.proportional }),
      ]),
    );
    }

    const shading = ['WIREFRAME', 'SOLID', 'MATERIAL', 'RENDERED'];
    const shadingIcons = { WIREFRAME: 'shadeWire', SOLID: 'shadeSolid', MATERIAL: 'shadeMaterial', RENDERED: 'shadeRendered' };
    const shadingLabels = { WIREFRAME: 'Wireframe', SOLID: 'Solid', MATERIAL: 'Material Preview', RENDERED: 'Rendered' };
    $('bl-v3d-right').replaceChildren(
      el('div', { className: 'bl-seg' }, [button({ icon: 'visibility', title: 'Selectability & Visibility', className: 'bl-seg-btn', caret: true, disabled: true })]),
      el('div', { className: 'bl-seg' }, [button({ icon: 'gizmo', title: 'Show Gizmo', className: 'bl-seg-btn', pressed: ui.gizmos, onClick: () => { ui.gizmos = !ui.gizmos; renderChrome(); } }),
        button({ icon: 'dropdown', title: 'Gizmos', className: 'bl-seg-btn bl-caret-btn', disabled: true })]),
      el('div', { className: 'bl-seg' }, [button({ icon: 'overlays', title: 'Show Overlays', tip: { title: 'Show Overlays', shortcut: 'Shift Alt Z' }, className: 'bl-seg-btn', pressed: ui.overlays, onClick: () => toggleOverlays() }),
        button({ icon: 'dropdown', title: 'Overlays', className: 'bl-seg-btn bl-caret-btn', onClick: event => openMenu([
          { header: 'Viewport Overlays' },
          { label: 'Floor', checked: viewport.settings.grid, action: () => viewport.configure({ grid: !viewport.settings.grid }) },
          { label: 'Axes', checked: viewport.settings.axes, action: () => viewport.configure({ axes: !viewport.settings.axes }) },
          { label: 'Outline Selected', checked: viewport.settings.outline, action: () => viewport.configure({ outline: !viewport.settings.outline }) },
          { label: 'Wireframe', checked: viewport.settings.wireframeOverlay, action: () => { viewport.configure({ wireframeOverlay: !viewport.settings.wireframeOverlay }); viewport.applyShading(); } },
        ], event.currentTarget) })]),
      button({ icon: 'xray', title: 'Toggle X-Ray', tip: { title: 'Toggle X-Ray', shortcut: 'Alt Z' }, className: 'bl-hbtn bl-xray', pressed: ui.xray, onClick: () => toggleXray() }),
      el('div', { className: 'bl-seg bl-shading' }, shading.map(mode => button({ icon: shadingIcons[mode], title: `Viewport Shading: ${shadingLabels[mode]}`,
        tip: { title: shadingLabels[mode], description: mode === 'RENDERED' ? 'Approximation: Forma has no render engine' : 'Viewport shading mode', shortcut: 'Z' },
        className: 'bl-seg-btn', pressed: ui.shading === mode, onClick: () => setShading(mode) })).concat(button({ icon: 'dropdown', title: 'Shading', className: 'bl-seg-btn bl-caret-btn', disabled: true }))),
    );
  }
  const setSculptPreview = on => { if (ui.sculptPreview !== on) { ui.sculptPreview = on; emit('mode', on ? 'SCULPT' : snap().mode); } };
  const setShading = mode => { ui.shading = mode; viewport.configure({ shading: mode }); renderHeader(); };
  const toggleXray = () => { ui.xray = !ui.xray; viewport.configure({ xray: ui.xray }); renderHeader(); };
  const toggleOverlays = () => { ui.overlays = !ui.overlays; viewport.configure({ overlays: ui.overlays }); renderChrome(); };

  // ── Tool settings row and toolbar ─────────────────────────────────────────
  function renderToolSettings() {
    const node = $('bl-toolsettings');
    node.hidden = !ui.toolSettings;
    if (!ui.toolSettings) return;
    const modes = [['SET', 'Set a new selection'], ['EXTEND', 'Extend existing selection'], ['SUBTRACT', 'Subtract existing selection'], ['TOGGLE', 'Invert existing selection'], ['AND', 'Intersect existing selection']];
    const icons = { SET: 'boxNew', EXTEND: 'boxAdd', SUBTRACT: 'boxSub', TOGGLE: 'boxInv', AND: 'boxAnd' };
    const tool = activeTool();
    const children = [];
    if (snap().mode === 'SCULPT') {
      children.push(...sculpt.toolSettings());
    } else if (ui.tool === 'select_box') {
      children.push(el('div', { className: 'bl-seg bl-boxmodes' }, modes.map(([id, label]) => {
        const b = button({ title: label, className: `bl-seg-btn bl-boxmode is-${icons[id]}`, pressed: ui.boxMode === id, disabled: id === 'AND',
          onClick: () => { ui.boxMode = id; renderToolSettings(); } });
        b.innerHTML = `<span class="bl-boxmode-glyph"></span>`;
        if (id === 'AND') setTip(b, { title: label, description: 'Not available in Forma yet.' });
        return b;
      })));
    } else {
      children.push(el('span', { className: 'bl-ts-label' }, [iconEl(tool.icon), el('span', { textContent: tool.label })]));
    }
    const options = button({ label: 'Options', className: 'bl-options', caret: true, onClick: event => openMenu([
      { header: 'Transform' }, { label: 'Affect Only Origins', checked: false, disabled: true }, { label: 'Affect Only Locations', checked: false, disabled: true },
    ], event.currentTarget) });
    node.replaceChildren(el('div', { className: 'bl-ts-left' }, children), options);
  }

  function activeTool() {
    if (snap().mode === 'SCULPT') return sculpt.activeTool();
    const tools = (snap().mode === 'EDIT' ? EDIT_TOOLS : OBJECT_TOOLS).filter(Array.isArray);
    const tool = tools.find(([id]) => id === ui.tool) ?? tools[0];
    return { id: tool[0], label: tool[1], icon: tool[2] };
  }

  function renderToolbar() {
    const node = $('bl-toolbar');
    node.hidden = !ui.toolbar;
    if (!ui.toolbar) return;
    if (snap().mode === 'SCULPT') { sculpt.renderToolbar(node); return; }
    const edit = snap().mode === 'EDIT';
    const tools = edit ? EDIT_TOOLS : OBJECT_TOOLS;
    if (!tools.some(t => Array.isArray(t) && t[0] === ui.tool)) ui.tool = 'select_box';
    const groups = [];
    let group = [];
    for (const tool of tools) {
      if (tool === '|') { groups.push(group); group = []; continue; }
      const [id, label, iconName, key] = tool;
      const command = ONE_SHOT[id];
      const unsupported = UNSUPPORTED_TOOLS.has(id) || (command && command !== 'extrude' && !has(command));
      const b = button({ icon: iconName, title: label, className: 'bl-tool', pressed: ui.tool === id, disabled: unsupported,
        tip: { title: label, shortcut: key ?? undefined, description: unsupported ? 'Not available in Forma yet.'
          : command ? 'In this study the tool runs once on the selection; adjust it in the Adjust Last Operation panel.'
            : TOOL_KIND[id] ? 'Drag in the viewport to transform the selection.' : 'Click to select, drag to box select.' },
        onClick: () => {
          if (command) { if (command === 'extrude') extrude(); else run(command, {}); return; }
          ui.tool = id; renderChrome();
        } });
      b.classList.add('has-corner');
      group.push(b);
    }
    groups.push(group);
    node.replaceChildren(...groups.filter(g => g.length).map(g => el('div', { className: 'bl-tool-group' }, g)));
  }

  // ── Navigation buttons ────────────────────────────────────────────────────
  const navButton = (iconName, title, onDrag, onClick) => {
    const b = button({ icon: iconName, title, className: 'bl-nav-btn' });
    let drag = null;
    b.addEventListener('pointerdown', event => { b.setPointerCapture(event.pointerId); drag = { x: event.clientX, y: event.clientY, moved: false }; });
    b.addEventListener('pointermove', event => {
      if (!drag || !onDrag) return;
      const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
      if (!drag.moved && Math.hypot(dx, dy) < 2) return;
      drag.moved = true; onDrag(dx, dy); drag.x = event.clientX; drag.y = event.clientY;
    });
    b.addEventListener('pointerup', () => { if (drag && !drag.moved) onClick?.(); drag = null; });
    return b;
  };
  $('bl-nav-buttons').replaceChildren(
    navButton('navZoom', 'Zoom in/out in the view (drag)', (dx, dy) => view.dolly(-dy * 0.01)),
    navButton('navPan', 'Move the view (drag)', (dx, dy) => view.pan(dx, dy)),
    (() => { const b = navButton('navCamera', 'Toggle the camera view (no camera in Forma)'); b.disabled = true; return b; })(),
    navButton('navGrid', 'Switch the current view from perspective/orthographic projection', null, toggleOrtho),
  );

  // ── Viewport input ────────────────────────────────────────────────────────
  const canvas = $('bl-canvas');
  const pointers = new Map();
  let gesture = null;
  let pinch = null;
  const two = () => { const [a, b] = [...pointers.values()]; return { center: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], span: Math.max(1, Math.hypot(a[0] - b[0], a[1] - b[1])) }; };
  const boxNode = $('bl-boxselect');
  const pickOptions = event => {
    const options = { radius: 14, xray: ui.xray || ui.shading === 'WIREFRAME' };
    if (event.shiftKey) options.operation = 'TOGGLE';
    return options;
  };

  region.addEventListener('pointermove', event => { pointer = regionPoint(event); sculpt.setHover(pointer); }, true);
  region.addEventListener('pointerleave', () => sculpt.setHover(null));
  canvas.addEventListener('pointerdown', event => {
    closeMenus();
    const p = regionPoint(event);
    pointer = p;
    if (modal) {
      event.preventDefault();
      if (event.button === 0) endModal(true);
      else if (event.button === 2) endModal(false);
      return;
    }
    canvas.setPointerCapture(event.pointerId);
    pointers.set(event.pointerId, p);
    if (event.pointerType === 'touch') {
      if (pointers.size === 1) gesture = { kind: 'pending', start: p, last: p, touch: true };
      else if (pointers.size === 2) { if (modal) endModal(false); gesture = { kind: 'two' }; pinch = two(); }
      return;
    }
    if (snap().mode === 'SCULPT' && sculpt.pointerDown(event, p)) { gesture = { kind: 'sculpt' }; return; }
    if (event.button === 1 || (event.button === 0 && event.altKey)) {
      event.preventDefault();
      gesture = { kind: event.shiftKey ? 'pan' : event.ctrlKey ? 'zoom' : 'orbit', last: p };
    } else if (event.button === 0) {
      gesture = { kind: 'pending', start: p, last: p, shift: event.shiftKey, ctrl: event.ctrlKey || event.metaKey, event };
    } else if (event.button === 2) {
      gesture = { kind: 'context', start: p };
    }
  });
  canvas.addEventListener('pointermove', event => {
    const p = regionPoint(event);
    pointer = p;
    if (modal) { modal.pointer = p; updateModal(); return; }
    if (!pointers.has(event.pointerId) || !gesture) return;
    pointers.set(event.pointerId, p);
    if (gesture.kind === 'sculpt') { sculpt.pointerMove(event, p); return; }
    const dx = p[0] - gesture.last?.[0], dy = p[1] - gesture.last?.[1];
    if (gesture.kind === 'pending' && Math.hypot(p[0] - gesture.start[0], p[1] - gesture.start[1]) > 4) {
      const kind = TOOL_KIND[ui.tool];
      if (gesture.touch && !(kind && hasSelection())) gesture.kind = 'orbit';
      else if (kind && hasSelection()) { startModal(kind, { at: gesture.start, release: true }); gesture.kind = 'modal'; if (modal) { modal.pointer = p; updateModal(); } return; }
      else { gesture.kind = 'box'; boxNode.hidden = false; }
    }
    if (gesture.kind === 'orbit') orbit(-dx, dy);
    else if (gesture.kind === 'pan') view.pan(dx, dy);
    else if (gesture.kind === 'zoom') view.dolly(-dy * 0.01);
    else if (gesture.kind === 'box') {
      const [x0, y0] = gesture.start;
      Object.assign(boxNode.style, { left: `${Math.min(x0, p[0])}px`, top: `${Math.min(y0, p[1])}px`, width: `${Math.abs(p[0] - x0)}px`, height: `${Math.abs(p[1] - y0)}px` });
    } else if (gesture.kind === 'two' && pointers.size === 2) {
      const next = two();
      view.pan(next.center[0] - pinch.center[0], next.center[1] - pinch.center[1]);
      view.dolly(Math.log(next.span / pinch.span));
      pinch = next;
    }
    if (gesture.last) gesture.last = p;
  });
  const release = event => {
    if (!pointers.has(event.pointerId)) return;
    pointers.delete(event.pointerId);
    const p = regionPoint(event);
    const cancelled = event.type === 'pointercancel';
    if (modal?.release) { endModal(!cancelled); gesture = null; return; }
    if (!gesture) return;
    if (gesture.kind === 'sculpt') { sculpt.pointerUp(event, p, cancelled); gesture = null; return; }
    if (gesture.kind === 'pending' && !cancelled && pointers.size === 0) {
      safely(() => {
        const options = pickOptions(gesture.event ?? event);
        const hit = engine.pick(view, gesture.start, options);
        if (!hit && !options.operation) engine.selectAll('DESELECT');
      });
    } else if (gesture.kind === 'box' && !cancelled) {
      boxNode.hidden = true;
      const operation = gesture.shift ? 'EXTEND' : gesture.ctrl ? 'SUBTRACT' : ui.boxMode === 'AND' ? 'SET' : ui.boxMode;
      safely(() => engine.selectBox(view, [gesture.start[0], gesture.start[1], p[0], p[1]], { operation, xray: ui.xray || ui.shading === 'WIREFRAME' }));
    } else if (gesture.kind === 'context' && !cancelled && Math.hypot(p[0] - gesture.start[0], p[1] - gesture.start[1]) < 5) {
      openContextMenu(event.clientX, event.clientY);
    }
    boxNode.hidden = true;
    gesture = pointers.size ? { kind: 'idle' } : null;
  };
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);
  canvas.addEventListener('contextmenu', event => event.preventDefault());
  canvas.addEventListener('wheel', event => {
    event.preventDefault();
    if (modal) return;
    if (event.ctrlKey && Math.abs(event.deltaY) < 50 && event.deltaMode === 0 && !Number.isInteger(event.deltaY)) { view.dolly(-event.deltaY * 0.01); return; }
    if (event.ctrlKey) view.pan(-event.deltaY * 0.5, 0);
    else if (event.shiftKey) view.pan(0, -event.deltaY * 0.5);
    else view.dolly(-Math.sign(event.deltaY) * Math.min(0.25, Math.abs(event.deltaY) * 0.0025));
  }, { passive: false });

  function openContextMenu(x, y) {
    if (snap().mode === 'SCULPT') { openMenu(sculpt.menus.context(), { x, y }, { title: 'Sculpt' }); return; }
    if (snap().mode === 'EDIT') {
      const { title, items } = menus.editContext();
      openMenu(items, { x, y }, { title });
    } else openMenu(menus.objectContext(), { x, y }, { title: 'Object' });
  }

  // ── Keyboard (Blender defaults) ───────────────────────────────────────────
  addEventListener('keydown', event => {
    if (event.target.closest?.('input, select, textarea') || menuOpen()) return;
    const key = event.key.toLowerCase();
    const code = event.code;
    const ctrl = event.ctrlKey || event.metaKey;
    const s = snap();
    const edit = s.mode === 'EDIT';
    if (modal) {
      event.preventDefault();
      if (key === 'escape') endModal(false);
      else if (key === 'enter' || code === 'NumpadEnter' || key === ' ') endModal(true);
      else if (['x', 'y', 'z'].includes(key)) { modal.axis = modal.axis === key.toUpperCase() ? null : key.toUpperCase(); updateModal(); }
      else if (/^[0-9.]$/.test(event.key)) { modal.numeric += event.key; updateModal(); }
      else if (key === '-') { modal.numeric = modal.numeric.startsWith('-') ? modal.numeric.slice(1) : `-${modal.numeric}`; updateModal(); }
      else if (key === 'backspace') { modal.numeric = modal.numeric.slice(0, -1); updateModal(); }
      else if (key === 'g' || key === 'r' || key === 's') {
        const kind = key.toUpperCase();
        if (kind !== modal.kind) { const at = modal.pointer; endModal(false); startModal(kind, { at }); }
      }
      return;
    }
    const handled = () => event.preventDefault();
    if (ctrl && key === 'z') { handled(); safely(() => (event.shiftKey ? engine.redo() : engine.undo())); return; }
    if (ctrl && key === 'y') { handled(); safely(() => engine.redo()); return; }
    if (ctrl && key === 's') { handled(); fileSave(); return; }
    if (ctrl && key === 'o') { handled(); fileOpen(); return; }
    if (ctrl && key === 'n') { handled(); fileNew(); return; }
    if (ctrl && code === 'Space') { handled(); ctx.toggleMaximize(); return; }
    if (ctrl && key === 'pagedown') { handled(); ctx.cycleWorkspace(1); return; }
    if (ctrl && key === 'pageup') { handled(); ctx.cycleWorkspace(-1); return; }
    if (key === 'f3') { handled(); menuSearch(); return; }
    if (key === 'f9') { handled(); ctx.showAdjust(); return; }
    if (key === 'f2') { handled(); promptRename(); return; }
    if (key === 'tab' && !ctrl) { handled(); setSculptPreview(false); if (s.active) run('object.mode_set', { mode: edit ? 'OBJECT' : 'EDIT' }, { open: false }); renderHeader(); return; }
    if (s.mode === 'SCULPT' && sculpt.keydown(event)) { handled(); return; }
    if (key === 'n' && !ctrl) { handled(); ctx.toggleSidebar(); return; }
    if (key === 't' && !ctrl) { handled(); ctx.toggleToolbar(); return; }
    if (code === 'Home') { handled(); frameAll(); return; }
    if (code === 'NumpadDecimal') { handled(); frameSelected(); return; }
    if (code === 'Numpad5') { handled(); toggleOrtho(); return; }
    const numViews = { Numpad1: ['FRONT', 'BACK'], Numpad3: ['RIGHT', 'LEFT'], Numpad7: ['TOP', 'BOTTOM'] };
    if (numViews[code]) { handled(); setView(numViews[code][ctrl ? 1 : 0]); return; }
    const numOrbit = { Numpad4: [-15, 0], Numpad6: [15, 0], Numpad8: [0, 15], Numpad2: [0, -15] };
    if (numOrbit[code]) { handled(); orbitStep(...numOrbit[code]); return; }
    if (code === 'NumpadAdd') { handled(); if (ctrl) run(edit ? 'mesh.select_more' : 'object.select_more', {}, { open: false }); else zoom(0.25); return; }
    if (code === 'NumpadSubtract') { handled(); if (ctrl) run(edit ? 'mesh.select_less' : 'object.select_less', {}, { open: false }); else zoom(-0.25); return; }
    // Sculpt Mode keeps the view keys above and the shading keys below; selection and transform keys don't apply.
    if (s.mode === 'SCULPT' && !(key === 'z' && !ctrl) && !(key === 'r' && event.shiftKey)) return;
    if (event.shiftKey && key === 'a') { handled(); openMenu(menus.add(), pointerClient(), { title: 'Add' }); return; }
    if (event.altKey && key === 'a') { handled(); run(edit ? 'mesh.select_all' : 'object.select_all', { action: 'DESELECT' }, { open: false }); return; }
    if (ctrl && key === 'i') { handled(); run(edit ? 'mesh.select_all' : 'object.select_all', { action: 'INVERT' }, { open: false }); return; }
    if (key === 'a' && !ctrl) { handled(); run(edit ? 'mesh.select_all' : 'object.select_all', { action: 'SELECT' }, { open: false }); return; }
    if (event.altKey && key === 'z') { handled(); toggleXray(); return; }
    if (event.shiftKey && event.altKey && key === 'z') { handled(); toggleOverlays(); return; }
    if (key === 'z' && !ctrl && !event.altKey) { handled(); openMenu(['WIREFRAME', 'SOLID', 'MATERIAL', 'RENDERED'].map(mode => ({ label: { WIREFRAME: 'Wireframe', SOLID: 'Solid', MATERIAL: 'Material Preview', RENDERED: 'Rendered' }[mode], checked: ui.shading === mode, action: () => setShading(mode) })), pointerClient(), { title: 'Shading' }); return; }
    if (event.shiftKey && key === 'd') { handled(); duplicate(); return; }
    if (event.altKey && key === 'h') { handled(); run(edit ? 'mesh.reveal' : 'object.hide_view_clear', {}, { open: false }); return; }
    if (key === 'h' && !ctrl) { handled(); run(edit ? 'mesh.hide' : 'object.hide_view_set', edit ? { unselected: event.shiftKey } : {}, { open: false }); return; }
    if (event.altKey && ['g', 'r', 's'].includes(key) && !edit) { handled(); run({ g: 'object.location_clear', r: 'object.rotation_clear', s: 'object.scale_clear' }[key], {}); return; }
    if (['g', 'r', 's'].includes(key) && !ctrl && !event.altKey) { handled(); startModal(key.toUpperCase()); return; }
    if (key === 'x' || key === 'delete') {
      handled();
      if (edit) openMenu(menus.deleteItems(), pointerClient(), { title: 'Delete' });
      else if (s.selected.length) openMenu([{ label: 'Delete', action: () => run('object.delete', {}, { open: false }) }], pointerClient(), { title: 'Delete' });
      return;
    }
    if (key === 'o' && !ctrl) { handled(); ui.proportional = !ui.proportional; emit('proportional', ui.proportional); renderHeader(); return; }
    if (key === 'b' && !ctrl) { handled(); ui.tool = 'select_box'; renderChrome(); return; }
    if (edit) {
      if (['1', '2', '3'].includes(key) && !ctrl) { handled(); run('mesh.select_mode', { type: ['VERT', 'EDGE', 'FACE'][Number(key) - 1] }, { open: false }); return; }
      if (key === 'e' && !ctrl) { handled(); extrude(); return; }
      if (key === 'i' && !ctrl) { handled(); run('mesh.inset', {}); return; }
      if (ctrl && key === 'b') { handled(); run('mesh.bevel', { affect: 'EDGES' }); return; }
      if (ctrl && key === 'r') { handled(); run('mesh.loopcut_slide', {}); return; }
      if (key === 'f' && !ctrl) { handled(); run('mesh.edge_face_add', {}); return; }
      if (key === 'j' && !ctrl) { handled(); run('mesh.vert_connect_path', {}); return; }
      if (key === 'm' && !ctrl) { handled(); openMenu(menus.mergeItems(), pointerClient(), { title: 'Merge' }); return; }
      if (ctrl && key === 'l') { handled(); run('mesh.select_linked', {}, { open: false }); return; }
      if (event.shiftKey && key === 'n') { handled(); run('mesh.normals_make_consistent', { inside: ctrl }); return; }
      if (ctrl && key === 't') { handled(); run('mesh.quads_convert_to_tris', {}); return; }
    } else {
      if (ctrl && key === 'j') { handled(); run('object.join', {}); return; }
      if (ctrl && key === 'a') { handled(); openMenu(menus.applyItems(), pointerClient(), { title: 'Apply' }); return; }
    }
    if (event.shiftKey && key === 'r') { handled(); ctx.repeatLast(); return; }
  });
  const pointerClient = () => {
    const rect = region.getBoundingClientRect();
    return pointer ? { x: rect.left + pointer[0], y: rect.top + pointer[1] } : { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  };

  // ── Adjust Last Operation ─────────────────────────────────────────────────
  $('bl-adjust-head').addEventListener('click', () => { ui.adjust.open = !ui.adjust.open; renderAdjust(true); });
  function renderAdjust(force = false) {
    const node = $('bl-adjust');
    const last = snap().history.lastCommand;
    const show = ui.adjustPanel && ui.adjust.visible && last && !modal;
    node.hidden = !show;
    if (!show) return;
    $('bl-adjust-head').setAttribute('aria-expanded', String(ui.adjust.open));
    $('bl-adjust-body').hidden = !ui.adjust.open;
    if (!force && ui.adjust.rendered === ui.adjust.key) return;
    ui.adjust.rendered = ui.adjust.key;
    $('bl-adjust-head').replaceChildren(iconEl('chevronDown', 'bl-icon bl-panel-chevron'), el('span', { textContent: last.label }));
    const descriptor = describe(last.id) ?? { params: [] };
    // A modal rotation stores its angle in radians under the generic 'value': show it in degrees.
    let params = last.id === 'forma.modal_transform' && last.params.kind === 'R'
      ? descriptor.params.map(p => p.id === 'value' ? { ...p, subtype: 'ANGLE' } : p)
      : descriptor.params;
    // Forma's modal G/R/S (E's extrude, the keymap's G R S) keeps its amount in a generic 'value':
    // label it as Blender's Adjust Last Operation does.
    if (last.id === 'forma.modal_transform') {
      const label = { G: 'Move', R: 'Angle', S: 'Scale' }[last.params.kind];
      if (label) params = params.map(p => p.id === 'value' ? { ...p, label } : p);
    }
    // Forma's Duplicate Objects moves the copies by `value` and ignores the (hidden)
    // TRANSFORM_OT_translate.value Blender shows as Move (docs/learn/forma-course.md).
    if (last.id === 'object.duplicate_move') {
      const move = params.find(p => p.id === 'value');
      if (move) params = [{ ...move, label: 'Move', subtype: 'TRANSLATION' }, ...params.filter(p => p !== move)];
    }
    const controls = paramControls(params, last.params, (paramId, value) => {
      const current = snap().history.lastCommand;
      safely(() => engine.redoLast({ ...current.params, [paramId]: value }));
    });
    $('bl-adjust-body').replaceChildren(controls.childNodes.length ? controls : el('p', { className: 'bl-note', textContent: 'This operation has no options.' }));
  }

  // ── Sidebar (N) ───────────────────────────────────────────────────────────
  $('bl-sidebar-toggle').innerHTML = icon('chevronLeft');
  $('bl-sidebar-toggle').addEventListener('click', () => ctx.toggleSidebar());
  let sidebarKey = null, sidebarRefresh = null;
  function renderSidebar(force = false) {
    $('bl-sidebar').hidden = !ui.sidebar;
    $('bl-sidebar-toggle').hidden = ui.sidebar;
    region.classList.toggle('has-sidebar', ui.sidebar);
    if (!ui.sidebar) return;
    $('bl-sidebar-tabs').replaceChildren(...SIDEBAR_TABS.map(tab => {
      const b = el('button', { type: 'button', className: 'bl-vtab', textContent: tab, attrs: { 'aria-pressed': String(ui.sidebarTab === tab) } });
      b.addEventListener('click', () => { ui.sidebarTab = tab; renderSidebar(true); });
      return b;
    }));
    const s = snap();
    const key = [ui.sidebarTab, s.active, s.mode, s.selectMode, s.edit?.selectedVerts, ui.tool].join('|');
    const busy = $('bl-sidebar-content').querySelector('.is-dragging, input:not([hidden]):focus');
    if (!force && key === sidebarKey && sidebarRefresh) { sidebarRefresh(); return; }
    if (!force && busy && key === sidebarKey) return;
    sidebarKey = key;
    const nodes = renderSidebarTab(ctx, ui.sidebarTab);
    sidebarRefresh = nodes.refresh ?? null;
    $('bl-sidebar-content').replaceChildren(...nodes);
  }

  // ── Outliner ──────────────────────────────────────────────────────────────
  {
    const search = el('input', { type: 'search', className: 'bl-search-small', placeholder: 'Search', attrs: { 'aria-label': 'Search outliner' } });
    search.addEventListener('input', () => { ui.outlinerQuery = search.value; renderOutlinerArea(); });
    search.addEventListener('keydown', event => event.stopPropagation());
    $('bl-outliner-header').replaceChildren(
      el('div', { className: 'bl-hgroup' }, [editorTypeButton('outliner', 'Outliner'),
        button({ icon: 'tabViewLayer', title: 'Display Mode: View Layer', className: 'bl-editor-type', caret: true, disabled: true })]),
      el('div', { className: 'bl-search-wrap' }, [iconEl('search'), search]),
      button({ icon: 'filter', title: 'Filter', className: 'bl-hbtn', caret: true, disabled: true }),
    );
  }
  function renderOutlinerArea() { renderOutliner(ctx, $('bl-outliner-tree'), ui.outlinerQuery); }

  // ── Properties ────────────────────────────────────────────────────────────
  {
    const search = el('input', { type: 'search', className: 'bl-search-small', placeholder: 'Search', attrs: { 'aria-label': 'Search properties' } });
    search.addEventListener('keydown', event => event.stopPropagation());
    search.addEventListener('input', () => {
      const q = search.value.trim().toLowerCase();
      for (const panelNode of $('bl-props-content').querySelectorAll('.bl-panel')) {
        const match = !q || panelNode.textContent.toLowerCase().includes(q);
        panelNode.classList.toggle('is-search-miss', !match);
        panelNode.classList.toggle('is-search-hit', Boolean(q) && match);
      }
    });
    $('bl-properties-header').replaceChildren(
      el('div', { className: 'bl-hgroup' }, [editorTypeButton('properties', 'Properties')]),
      el('div', { className: 'bl-search-wrap' }, [iconEl('search'), search]),
      button({ icon: 'dropdown', title: 'Options', className: 'bl-hbtn', disabled: true }),
    );
  }
  let propsKey = null, propsRefresh = null;
  function renderProperties(force = false, changes = null) {
    const s = snap();
    const tabs = PROPERTY_TABS.filter(tab => !tab.needsObject || s.active);
    if (!tabs.some(tab => tab.id === ui.propsTab)) ui.propsTab = s.active ? 'object' : 'tool';
    let lastGroup = null;
    const tabNodes = [];
    for (const tab of tabs) {
      if (lastGroup !== null && tab.group !== lastGroup) tabNodes.push(el('span', { className: 'bl-props-tabsep' }));
      lastGroup = tab.group;
      const b = button({ icon: tab.icon, title: tab.label, className: 'bl-props-tab', pressed: ui.propsTab === tab.id, onClick: () => { ui.propsTab = tab.id; renderProperties(true); emit('propsTab', tab.id); } });
      b.dataset.tab = tab.id;
      tabNodes.push(b);
    }
    $('bl-props-tabs').replaceChildren(...tabNodes);
    const modifierCount = s.objects.find(o => o.name === s.active)?.modifierCount ?? 0;
    const key = [ui.propsTab, s.active, s.mode, modifierCount, ui.tool, s.edit ? 'e' : 'o'].join('|');
    const content = $('bl-props-content');
    const busy = content.querySelector('.is-dragging, input:focus, .fx-num-input.is-scrubbing');
    if (!force && key === propsKey && (busy || propsRefresh || (ui.propsTab === 'modifiers' && changes && !changes.has('objects')))) {
      propsRefresh?.();
      if (ui.propsTab !== 'modifiers' || busy) return;
    }
    if (!force && busy) return;
    propsKey = key;
    const scroll = content.scrollTop;
    const nodes = renderPropertiesTab(ctx, ui.propsTab);
    propsRefresh = nodes.refresh ?? null;
    content.replaceChildren(...nodes);
    content.scrollTop = scroll;
  }

  // ── Status bar ────────────────────────────────────────────────────────────
  function renderStatusBar() {
    const s = snap();
    const hint = (iconName, text) => el('span', { className: 'bl-hint' }, [iconEl(iconName), el('span', { textContent: text })]);
    const keyHint = (k, text) => el('span', { className: 'bl-hint' }, [el('kbd', { textContent: k }), el('span', { textContent: text })]);
    $('bl-status-hints').replaceChildren(...(modal
      ? [hint('mouseLeft', 'Confirm'), hint('mouseRight', 'Cancel'), keyHint('X', 'X Axis'), keyHint('Y', 'Y Axis'), keyHint('Z', 'Z Axis'), keyHint('0–9', 'Type value')]
      : s.mode === 'SCULPT' ? sculpt.statusHints().map(([iconName, text]) => hint(iconName, text))
      : [hint('mouseLeft', ui.tool === 'select_box' ? 'Select' : TOOL_KIND[ui.tool] ? KIND_LABEL[TOOL_KIND[ui.tool]] : 'Select'), hint('mouseMiddle', 'Rotate View'), hint('mouseRight', s.mode === 'EDIT' ? 'Context Menu' : 'Object Context Menu')]));
    const parts = [];
    if (s.mode === 'EDIT' && s.edit) {
      const e = s.edit;
      parts.push(`${s.active}`, `Verts ${e.selectedVerts}/${e.verts}`, `Edges ${e.selectedEdges}/${e.edges}`, `Faces ${e.selectedFaces}/${e.faces}`);
    } else {
      parts.push(...(s.active ? [s.active] : []), `Objects ${s.selected.length}/${s.objects.length}`);
    }
    const save = ui.lesson ? 'Lesson (not saved)' : persistent ? { idle: '', pending: 'Unsaved changes', saving: 'Saving…', saved: 'Saved', error: 'Save failed' }[ui.save] ?? '' : 'Preview (not saved)';
    if (save) parts.push(save);
    parts.push('Forma · Blender 5.3 UI study');
    $('bl-status-stats').textContent = parts.join('  |  ');
  }

  // ── UV Editor (UV Editing workspace) ──────────────────────────────────────
  const uvView = { zoom: 1, pan: [0, 0] };
  function drawUV() {
    const area = $('bl-uv');
    if (area.hidden) return;
    const canvasNode = $('bl-uv-canvas');
    const width = canvasNode.clientWidth, height = canvasNode.clientHeight;
    if (!width || !height) return;
    const ratio = devicePixelRatio || 1;
    canvasNode.width = Math.round(width * ratio); canvasNode.height = Math.round(height * ratio);
    const g = canvasNode.getContext('2d');
    g.setTransform(ratio, 0, 0, ratio, 0, 0);
    g.fillStyle = '#303030'; g.fillRect(0, 0, width, height);
    const side = Math.min(width, height) * 0.8 * uvView.zoom;
    const ox = (width - side) / 2 + uvView.pan[0], oy = (height - side) / 2 + uvView.pan[1];
    const toScreen = ([u, v]) => [ox + u * side, oy + (1 - v) * side];
    g.fillStyle = '#3a3a3a'; g.fillRect(ox, oy, side, side);
    g.strokeStyle = '#2a2a2a'; g.lineWidth = 1;
    for (let i = 0; i <= 8; i++) {
      const t = Math.round(ox + (i / 8) * side) + 0.5, u = Math.round(oy + (i / 8) * side) + 0.5;
      g.beginPath(); g.moveTo(t, oy); g.lineTo(t, oy + side); g.stroke();
      g.beginPath(); g.moveTo(ox, u); g.lineTo(ox + side, u); g.stroke();
    }
    g.strokeStyle = '#1a1a1a'; g.strokeRect(ox + 0.5, oy + 0.5, side, side);
    const s = snap();
    if (s.mode !== 'EDIT') { g.fillStyle = '#9a9a9a'; g.font = '12px system-ui'; g.fillText('Enter Edit Mode (Tab) to see UVs', 12, 20); return; }
    const data = uvFaces(engine);
    const selection = engine.editOverlay();
    if (!data || !selection) return;
    const faces = new Set(selection.faces);
    // Some operators leave faces without UV loops (mesh.bevel empties the layer): skip them.
    const valid = loop => Array.isArray(loop) && loop.length > 0 && loop.every(uv => Array.isArray(uv) && uv.length >= 2);
    g.lineWidth = 1;
    data.faces.forEach((loop, index) => {
      if (!faces.has(index) || !valid(loop)) return;
      g.beginPath();
      loop.forEach((uv, i) => { const [x, y] = toScreen(uv); if (i) g.lineTo(x, y); else g.moveTo(x, y); });
      g.closePath();
      g.fillStyle = 'rgba(255,165,0,0.16)'; g.fill();
      g.strokeStyle = '#000'; g.stroke();
    });
    g.fillStyle = '#ff8500';
    data.faces.forEach((loop, index) => { if (faces.has(index) && valid(loop)) for (const uv of loop) { const [x, y] = toScreen(uv); g.fillRect(x - 2, y - 2, 4, 4); } });
    const missing = [...faces].filter(index => !valid(data.faces[index])).length;
    g.fillStyle = '#9a9a9a'; g.font = '11px system-ui';
    g.fillText(`UV Map: ${data.name}${missing ? ` · ${missing} selected face${missing === 1 ? '' : 's'} without UVs` : ''}`, 10, height - 10);
  }
  {
    const uvCanvas = $('bl-uv-canvas');
    new ResizeObserver(() => drawUV()).observe(uvCanvas);
    uvCanvas.addEventListener('wheel', event => { event.preventDefault(); uvView.zoom = Math.min(20, Math.max(0.2, uvView.zoom * Math.exp(-event.deltaY * 0.0015))); drawUV(); }, { passive: false });
    let drag = null;
    uvCanvas.addEventListener('pointerdown', event => { drag = [event.clientX, event.clientY]; uvCanvas.setPointerCapture(event.pointerId); });
    uvCanvas.addEventListener('pointermove', event => { if (!drag) return; uvView.pan[0] += event.clientX - drag[0]; uvView.pan[1] += event.clientY - drag[1]; drag = [event.clientX, event.clientY]; drawUV(); });
    uvCanvas.addEventListener('pointerup', () => { drag = null; });
    const bar = el('div', { className: 'bl-menubar' });
    menuBar(bar, [{ label: 'View', items: () => [{ label: 'Frame All', shortcut: 'Home', action: () => { uvView.zoom = 1; uvView.pan = [0, 0]; drawUV(); } }] },
      { label: 'Select', items: () => [{ label: 'All', disabled: true }] }, { label: 'Image', items: () => [{ label: 'New', disabled: true }] }, { label: 'UV', items: menus.uv }]);
    $('bl-uv-header').replaceChildren(el('div', { className: 'bl-hgroup' }, [editorTypeButton('tabTexture', 'UV Editor'), bar]));
  }

  // ── Splitters (resize areas like Blender's area edges) ────────────────────
  const screen = $('bl-screen');
  const splitter = (id, onMove) => {
    const node = $(id);
    node.addEventListener('pointerdown', event => {
      node.setPointerCapture(event.pointerId);
      const move = e => onMove(e);
      const up = () => { node.removeEventListener('pointermove', move); node.removeEventListener('pointerup', up); };
      node.addEventListener('pointermove', move);
      node.addEventListener('pointerup', up);
    });
  };
  splitter('bl-split-right', event => { const rect = screen.getBoundingClientRect(); screen.style.setProperty('--right-w', `${Math.min(rect.width - 320, Math.max(220, rect.right - event.clientX))}px`); });
  splitter('bl-split-timeline', event => { const rect = screen.getBoundingClientRect(); screen.style.setProperty('--timeline-h', `${Math.min(rect.height - 200, Math.max(48, rect.bottom - event.clientY))}px`); });
  splitter('bl-split-outliner', event => { const rect = $('bl-right').getBoundingClientRect(); $('bl-right').style.setProperty('--outliner-h', `${Math.min(rect.height - 160, Math.max(80, event.clientY - rect.top))}px`); });

  // ── Search, rename, dialogs ───────────────────────────────────────────────
  function menuSearch() {
    const items = [];
    const walk = (list, path) => {
      for (const item of list) {
        if (!item || item.separator || item.header) continue;
        if (item.submenu) walk(item.submenu(), `${path} ▸ ${item.label}`);
        else if (item.action) items.push({ label: item.label, path, shortcut: item.shortcut, disabled: item.disabled, action: item.action });
      }
    };
    const s = snap();
    const viewMenus = s.mode === 'EDIT' ? ['view', 'select', 'add', 'mesh', 'vertex', 'edge', 'face', 'uv'] : s.mode === 'SCULPT' ? ['view'] : ['view', 'select', 'add', 'object'];
    for (const name of viewMenus) walk(menus[name](), name[0].toUpperCase() + name.slice(1));
    if (s.mode === 'SCULPT') { walk(sculpt.menus.sculpt(), 'Sculpt'); walk(sculpt.menus.mask(), 'Mask'); }
    for (const name of ['file', 'edit']) walk(menus[name](), name[0].toUpperCase() + name.slice(1));
    openSearch(items, { placeholder: 'Search…' });
  }
  function operatorSearch() {
    const mode = snap().mode;
    const items = engine.listCommands().filter(c => c.mode === 'ANY' || String(c.mode).split(',').includes(mode) || (Array.isArray(c.mode) && c.mode.includes(mode)))
      .map(c => ({ label: c.label, id: c.id, path: c.category, action: () => run(c.id, {}) }));
    openSearch(items, { placeholder: 'Search operators…' });
  }
  function promptRename(objectName = snap().active) {
    if (!objectName) return;
    const input = el('input', { type: 'text', className: 'bl-text', value: objectName, spellcheck: false });
    const node = openMenu([], pointerClient(), { title: 'Rename Active Object' });
    node.append(el('div', { className: 'bl-rename' }, input));
    input.focus(); input.select();
    input.addEventListener('keydown', event => {
      event.stopPropagation();
      if (event.key === 'Enter') { closeMenus(); if (snap().active !== objectName) run('object.select_set', { name: objectName }, { open: false }); renameActive(input.value.trim()); }
      if (event.key === 'Escape') closeMenus();
    });
  }
  function inlineRename(nameNode, objectName) {
    if (snap().mode === 'EDIT') return;
    const input = el('input', { type: 'text', className: 'bl-text bl-ol-rename', value: objectName, spellcheck: false });
    nameNode.replaceWith(input);
    input.focus(); input.select();
    let done = false;
    const finish = commit => {
      if (done) return; done = true;
      const value = input.value.trim();
      if (commit && value && value !== objectName) {
        if (snap().active !== objectName) run('object.select_set', { name: objectName }, { open: false });
        renameActive(value);
      } else renderOutlinerArea();
    };
    input.addEventListener('keydown', event => { event.stopPropagation(); if (event.key === 'Enter') finish(true); if (event.key === 'Escape') finish(false); });
    input.addEventListener('blur', () => finish(true));
  }
  function dialog(title, body) {
    closeMenus();
    const close = button({ icon: 'close', title: 'Close', className: 'bl-hbtn' });
    const node = el('div', { className: 'bl-dialog-backdrop' }, el('div', { className: 'bl-dialog', attrs: { role: 'dialog', 'aria-label': title } }, [
      el('div', { className: 'bl-dialog-head' }, [el('strong', { textContent: title }), close]), el('div', { className: 'bl-dialog-body' }, body)]));
    const remove = () => node.remove();
    close.addEventListener('click', remove);
    node.addEventListener('pointerdown', event => { if (event.target === node) remove(); });
    node.addEventListener('keydown', event => { if (event.key === 'Escape') remove(); event.stopPropagation(); });
    document.body.append(node);
    close.focus();
  }
  function showAbout() {
    dialog('About this UI study', [
      el('p', { textContent: 'An unofficial, educational study of Blender 5.3’s interface layout, built for Drafty3D Learn on top of the Forma engine. It is not affiliated with or endorsed by the Blender Foundation. Blender is a trademark of the Blender Foundation.' }),
      el('p', { textContent: 'Every enabled menu entry runs a real Forma command. Greyed-out entries exist in Blender but not in Forma yet.' }),
    ]);
  }
  function showShortcuts() {
    const rows = [['Tab', 'Toggle Edit Mode'], ['1 / 2 / 3', 'Vertex / Edge / Face (Edit Mode)'], ['G / R / S', 'Move / Rotate / Scale, then X/Y/Z and numbers'],
      ['A / Alt A / Ctrl I', 'Select all / none / invert'], ['Shift A', 'Add menu'], ['X / Delete', 'Delete menu'], ['Shift D', 'Duplicate'],
      ['E / I / Ctrl B / Ctrl R', 'Extrude / Inset / Bevel / Loop Cut'], ['H / Alt H', 'Hide / reveal'], ['Ctrl Z / Shift Ctrl Z', 'Undo / Redo'],
      ['F3 / F9 / F2', 'Menu search / Adjust last operation / Rename'], ['N / T', 'Sidebar / Toolbar'], ['Z / Alt Z', 'Shading pie (menu) / X-Ray'],
      ['Numpad 1 3 7 (Ctrl)', 'Front, right, top (opposite)'], ['Numpad 5 / . / Home', 'Ortho toggle / frame selected / frame all'],
      ['Middle mouse', 'Orbit (Shift: pan, Ctrl: zoom); Alt + left drag also orbits'], ['Right click', 'Context menu'], ['Ctrl Space', 'Maximize viewport']];
    dialog('Keyboard Shortcuts', [el('table', { className: 'bl-shortcuts' }, rows.map(([k, v]) => el('tr', {}, [el('td', {}, el('kbd', { textContent: k })), el('td', { textContent: v })])))]);
  }

  // ── Files ─────────────────────────────────────────────────────────────────
  const download = (bytes, name, type) => {
    const url = URL.createObjectURL(new Blob([bytes], { type }));
    const a = el('a', { href: url, download: name });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const pickFile = accept => new Promise(resolve => {
    const input = el('input', { type: 'file', accept, hidden: true });
    input.addEventListener('change', () => { resolve(input.files[0] ?? null); input.remove(); });
    document.body.append(input);
    input.click();
  });
  function fileNew() { safely(() => { engine.loadDesign(emptyDesign); run('mesh.primitive_cube_add', {}, { open: false }); engine.viewAll(view, FRAME); report('New file'); }); }
  async function fileOpen() {
    const file = await pickFile('.json,.forma,.obj,.glb');
    if (!file) return;
    const ext = file.name.split('.').pop().toLowerCase();
    try {
      if (ext === 'obj' || ext === 'glb') engine.importBytes(ext, new Uint8Array(await file.arrayBuffer()));
      else engine.loadDesign(await file.text());
      engine.viewAll(view, FRAME);
      report(`Opened ${file.name}`);
    } catch (error) { report(explain(error), 'error'); }
  }
  function fileSave() {
    safely(() => {
      library.save?.(project.id)?.catch?.(() => {});
      download(engine.saveDesign(), 'untitled.forma.json', 'application/json');
      report('Saved “untitled.forma.json”');
    });
  }
  async function fileImport(format) {
    const file = await pickFile(`.${format}`);
    if (!file) return;
    try { engine.importBytes(format, new Uint8Array(await file.arrayBuffer())); engine.viewAll(view, FRAME); report(`Imported ${file.name}`); }
    catch (error) { report(explain(error), 'error'); }
  }
  function fileExport(format) {
    safely(() => download(engine.exportBytes(format), `untitled.${format}`, format === 'glb' ? 'model/gltf-binary' : 'text/plain'));
  }

  // ── Everything that depends on snapshot() ─────────────────────────────────
  function renderChrome(changes = null) {
    renderHeader();
    renderToolSettings();
    renderToolbar();
    renderAdjust();
    renderSidebar();
    renderOutlinerArea();
    renderProperties(false, changes);
    renderStatusBar();
    $('bl-nav').hidden = !ui.gizmos;
    if (ui.workspace === 'UV Editing') drawUV();
    viewport.requestRender();
  }

  document.addEventListener('visibilitychange', () => { if (document.hidden) library.flushAutosave(project.id).catch(() => {}); });

  // Blender's start-up scene: a 2 m cube at the origin, selected and active.
  if (!lessonRoute) engine.execute('mesh.primitive_cube_add', {});
  applyWorkspace();
  renderChrome();
  viewport.sync(null);
  timeline.draw();
  const host = {
    engine, view, ui, ctx, menus, hooks, region, viewport, run, report, snap, describe, renderChrome, renderHeader,
    setView, frameAll, frameSelected, setSculptPreview, closeMenus,
    setProportional: on => { ui.proportional = on; emit('proportional', on); renderHeader(); },
  };
  window.formaUI = { engine, view, library, project, viewport, ui, host, sculpt }; // for debugging and browser tests
  if (lessonRoute) {
    // Another lesson's address reloads the page: each lesson starts from its own scene.
    addEventListener('hashchange', () => location.reload());
    const { startLesson } = await import('./lesson.js');
    window.formaUI.lesson = await startLesson(host, lessonRoute);
  }
}

main().catch(error => {
  const node = document.getElementById('bl-status-report');
  if (node) node.textContent = `Forma could not start: ${error.message}`;
  console.error(error);
});
