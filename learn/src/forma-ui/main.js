// Forma hybrid UI prototype ("D + A"): Workbench structure (header, toolbar, Adjust Last
// Operation, status bar) with thumb-first sheets and a bottom tab bar. Connected to the real
// engine through learn/src/forma/index.js, following docs/learn/PLAN_TECNICO_FORMA.md §3.
import { FormaProjectLibrary, MemoryStorageAdapter, loadCapacitorFilesystemAdapter } from '../forma/index.js';
import { Viewport } from './viewport.js';
import { attachGestures } from './gestures.js';
import { paramControls, modifierDescriptors } from './params.js';
import { modifierStack, historyLabels } from './engine-gaps.js';
import { webStorage } from './web-storage.js';
import { setupDesktop, isDesktop } from './desktop.js';
import { setupChallenge, CHALLENGES } from './challenge.js';

const ICONS = {
  undo: '<path d="M9 14L4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3"/>',
  redo: '<path d="M15 14l5-5-5-5M20 9H10a6 6 0 0 0 0 12h3"/>',
  vert: '<rect x="4" y="4" width="16" height="16" rx="1" stroke-opacity=".5"/><circle cx="4" cy="20" r="2.6" fill="currentColor"/>',
  edge: '<rect x="4" y="4" width="16" height="16" rx="1" stroke-opacity=".5"/><path d="M4 20H20" stroke-width="3"/>',
  face: '<rect x="4" y="4" width="16" height="16" rx="1" fill="currentColor" fill-opacity=".5"/>',
  select: '<rect x="3" y="3" width="13" height="13" stroke-dasharray="3 2"/><path d="M12 12l8 4-3.5 1L15 20.5z"/>',
  move: '<path d="M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3"/>',
  rotate: '<path d="M20 12a8 8 0 1 1-3-6.2M20 4v5h-5"/>',
  scale: '<rect x="3" y="11" width="10" height="10"/><path d="M13 11l8-8M15 3h6v6"/>',
  extrude: '<path d="M4 14h16v6H4zM8 14V9h8v5M12 3v6M9 6l3-3 3 3"/>',
  inset: '<rect x="3" y="3" width="18" height="18" rx="1"/><rect x="8" y="8" width="8" height="8"/>',
  bevel: '<path d="M4 20V10l6-6h10v16z"/>',
  subdivide: '<rect x="3" y="3" width="18" height="18" rx="1"/><path d="M12 3v18M3 12h18"/>',
  delete: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
  add: '<path d="M12 5v14M5 12h14"/>',
  operators: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>',
  modifiers: '<path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.4-.6-.6-2.4z"/>',
  history: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  chevron: '<path d="M6 9l6 6 6-6"/>',
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  eyeOff: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12zM4 4l16 16"/>',
  up: '<path d="M6 15l6-6 6 6"/>',
  down: '<path d="M6 9l6 6 6-6"/>',
  apply: '<path d="M5 12l5 5 9-10"/>',
  frame: '<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/><circle cx="12" cy="12" r="2.5"/>',
};
const icon = name => `<svg class="fx-icon" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;
const el = (tag, props = {}, children = []) => {
  const node = Object.assign(document.createElement(tag), props);
  for (const child of [].concat(children)) if (child != null) node.append(child);
  return node;
};
const iconButton = (name, label, onClick, className = 'fx-icon-btn') => {
  const button = el('button', { type: 'button', className, innerHTML: icon(name) });
  button.setAttribute('aria-label', label);
  button.addEventListener('click', onClick);
  return button;
};
const $ = id => document.getElementById(id);

// Commands that change the UI state itself; Blender shows no redo panel for them.
const SILENT = id => id === 'object.mode_set' || id === 'mesh.select_mode' || id.startsWith('object.modifier_');
const TRANSFORM_TOOLS = { move: 'G', rotate: 'R', scale: 'S' };
const PRIMITIVE_ORDER = ['plane', 'cube', 'circle', 'uv_sphere', 'ico_sphere', 'cylinder', 'cone', 'torus', 'grid', 'monkey', 'quad_sphere'];
const SAVE_LABELS = { idle: '', pending: 'Unsaved changes', saving: 'Saving…', saved: 'Saved', error: 'Save failed' };

const TRANSFORM_PANELS = {
  G: { label: 'Move', value: { label: 'Move', type: 'vector', size: 3, elementType: 'number', unit: 'LENGTH', subtype: 'TRANSLATION' } },
  R: { label: 'Rotate', value: { label: 'Angle', type: 'number', unit: 'ROTATION', subtype: 'ANGLE' } },
  S: { label: 'Resize', value: { label: 'Scale', type: 'vector', size: 3, elementType: 'number', unit: 'NONE', subtype: 'XYZ' } },
};
function transformPanel(params, descriptor) {
  const panel = TRANSFORM_PANELS[params.kind] ?? TRANSFORM_PANELS.G;
  const base = descriptor.params.find(p => p.id === 'value') ?? {};
  const value = { ...base, ...panel.value, id: 'value', hidden: false, enumItems: [] };
  const shown = [value];
  if (params.kind === 'R') shown.push({ ...descriptor.params.find(p => p.id === 'axis'), label: 'Axis' });
  return { descriptor: { ...descriptor, params: shown }, label: panel.label };
}

async function main() {
  let storage, persistent = true;
  try { storage = await loadCapacitorFilesystemAdapter(); } catch {
    storage = webStorage();
    if (!storage) { storage = new MemoryStorageAdapter(); persistent = false; }
  }
  const library = new FormaProjectLibrary({ storage, autosaveEveryEdits: 1 });
  // One project per slot: the free workspace, or a challenge from the course (?challenge=bench).
  const params = new URLSearchParams(location.search);
  const challenge = CHALLENGES[params.get('challenge')] ?? null;
  const slot = `forma.ui.project.${challenge ? challenge.slot : 'workspace'}`;
  const openProject = async () => {
    const id = localStorage.getItem(slot);
    if (id) { try { return await library.open(id); } catch { /* missing or damaged: start a new one */ } }
    const created = await library.create(challenge ? challenge.title : 'Untitled');
    try { localStorage.setItem(slot, created.id); } catch { /* memory only */ }
    return created;
  };
  const project = await openProject().catch(() => library.create('Untitled'));
  const { engine, autosave } = project;
  const saving = () => persistent && storage.persistent !== false;
  const desktop = isDesktop();
  document.body.classList.toggle('fx-desktop', desktop);

  // The viewport is the stage above the panels: opening a panel shrinks it (Workbench split).
  const stage = $('fx-stage');
  const size = () => [Math.max(1, stage.clientWidth), Math.max(1, stage.clientHeight), devicePixelRatio || 1];
  const [width, height, pixelRatio] = size();
  const view = engine.createView({ width, height, pixelRatio });
  const viewport = new Viewport($('fx-canvas'), engine, view);
  new ResizeObserver(() => viewport.resize(...size())).observe(stage);

  const ui = { tool: 'select', sheet: null, query: '', save: 'idle', suppressSheet: false,
    adjust: { visible: false, open: true, key: null, renderedKey: null }, renderedMode: null };

  // ── Feedback ────────────────────────────────────────────────────────────
  let toastTimer = 0;
  const toast = (text, kind = 'error') => {
    const node = $('fx-toast');
    node.classList.toggle('is-good', kind === 'good');
    node.textContent = text;
    node.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { node.hidden = true; }, 3200);
  };
  const explain = error => error?.reason ? `${error.paramId ?? 'Parameter'}: ${error.reason}` : (error?.cause?.message ?? error?.message ?? String(error));

  /** Run an operator. Non-silent ones open "Adjust Last Operation" (contract §3.4). */
  const run = (id, params = {}, { open = true } = {}) => {
    const wasEmpty = engine.snapshot().objects.length === 0;
    try { engine.execute(id, params); } catch (error) { toast(explain(error)); return false; }
    if (wasEmpty && engine.snapshot().objects.length) engine.viewAll(view); // frame the first object
    ui.adjust = SILENT(id) ? { ...ui.adjust, visible: false }
      : { visible: true, open, key: engine.snapshot().revision, renderedKey: ui.adjust.renderedKey };
    schedule(new Set(['adjust']));
    return true;
  };

  // ── Engine → UI ─────────────────────────────────────────────────────────
  let pending = null;
  const schedule = changes => {
    if (!pending) { pending = new Set(); requestAnimationFrame(flush); }
    for (const change of changes) pending.add(change);
  };
  const flush = () => {
    const changes = pending; pending = null;
    viewport.sync(changes);
    for (const hook of hooks.view) hook(changes);
    if ([...changes].some(change => change !== 'view')) renderChrome(changes);
  };
  engine.onChange(({ type, changes }) => {
    if (['undo', 'redo', 'select', 'mode', 'transform', 'load', 'import'].includes(type)) ui.adjust.visible = false;
    schedule(changes.size ? changes : new Set(['history']));
  });
  autosave?.onStatus?.(({ status }) => { ui.save = status; renderStatus(); });

  const snap = () => engine.snapshot();
  const hasSelection = () => {
    const s = snap();
    return s.mode === 'EDIT' ? (s.edit?.selectedVerts ?? 0) > 0 : s.selected.length > 0;
  };

  // ── Header ──────────────────────────────────────────────────────────────
  const modeSelect = $('fx-mode');
  modeSelect.addEventListener('change', () => {
    if (!snap().active) { toast('Add a mesh first'); modeSelect.value = snap().mode; return; }
    if (!run('object.mode_set', { mode: modeSelect.value })) modeSelect.value = snap().mode;
  });
  for (const button of document.querySelectorAll('[data-select-mode]')) {
    button.innerHTML = icon(button.dataset.selectMode.toLowerCase());
    button.addEventListener('click', () => run('mesh.select_mode', { type: button.dataset.selectMode }));
  }
  $('fx-frame').innerHTML = icon('frame');
  $('fx-frame').addEventListener('click', () => {
    try { if (hasSelection()) engine.viewSelected(view); else engine.viewAll(view); } catch (error) { toast(explain(error)); }
  });
  $('fx-undo').innerHTML = icon('undo');
  $('fx-redo').innerHTML = icon('redo');
  $('fx-undo').addEventListener('click', () => { try { engine.undo(); } catch (error) { toast(explain(error)); } });
  $('fx-redo').addEventListener('click', () => { try { engine.redo(); } catch (error) { toast(explain(error)); } });

  function renderHeader() {
    const s = snap();
    modeSelect.value = s.mode;
    $('fx-selectmode').hidden = s.mode !== 'EDIT';
    for (const button of document.querySelectorAll('[data-select-mode]')) {
      button.setAttribute('aria-pressed', String(button.dataset.selectMode === s.selectMode));
    }
    const { canUndo, canRedo, undoLabel, redoLabel } = s.history;
    $('fx-undo').disabled = !canUndo;
    $('fx-redo').disabled = !canRedo;
    $('fx-undo').setAttribute('aria-label', canUndo ? `Undo ${undoLabel}` : 'Undo');
    $('fx-redo').setAttribute('aria-label', canRedo ? `Redo ${redoLabel}` : 'Redo');
  }

  function renderStatus() {
    const s = snap();
    const parts = [];
    if (s.active) parts.push(el('b', { textContent: s.active }));
    if (s.mode === 'EDIT' && s.edit) {
      const e = s.edit;
      parts.push(el('span', { textContent: `Verts ${e.selectedVerts}/${e.verts}` }),
        el('span', { textContent: `Edges ${e.selectedEdges}/${e.edges}` }),
        el('span', { textContent: `Faces ${e.selectedFaces}/${e.faces}` }));
    } else {
      parts.push(el('span', { textContent: `Objects ${s.selected.length}/${s.objects.length}` }));
    }
    const save = SAVE_LABELS[ui.save] ?? '';
    parts.push(el('span', { className: 'fx-save', textContent: saving() ? save : 'Preview (not saved)' }));
    $('fx-status').replaceChildren(...parts);
  }

  // ── Toolbar (Workbench) ─────────────────────────────────────────────────
  const oneShot = {
    extrude: () => {
      const s = snap();
      if (!hasSelection()) return toast('Select something to extrude');
      if (s.selectMode === 'FACE') run('mesh.extrude_region_shrink_fatten', { TRANSFORM_OT_shrink_fatten: { value: 0.5 } });
      else run('mesh.extrude_region_move', { TRANSFORM_OT_translate: { value: [0, 0, 0.5] } });
    },
    inset: () => ((snap().edit?.selectedFaces ?? 0) ? run('mesh.inset', { thickness: 0.1 }) : toast('Inset needs selected faces')),
    bevel: () => (hasSelection() ? run('mesh.bevel', { offset: 0.1, segments: 2, affect: 'EDGES' }) : toast('Select edges or faces to bevel')),
    subdivide: () => (hasSelection() ? run('mesh.subdivide', {}) : toast('Select edges or faces to subdivide')),
    delete: () => {
      const s = snap();
      if (!hasSelection()) return toast('Nothing selected');
      if (s.mode === 'EDIT') run('mesh.delete', { type: s.selectMode });
      else run('object.delete', {});
    },
  };
  const TOOL_LABELS = { select: 'Select', move: 'Move', rotate: 'Rotate', scale: 'Scale', extrude: 'Extrude Region',
    inset: 'Inset Faces', bevel: 'Bevel', subdivide: 'Subdivide', delete: 'Delete' };

  function renderToolbar() {
    const s = snap();
    const tools = s.mode === 'EDIT'
      ? ['select', 'move', 'rotate', 'scale', '|', 'extrude', 'inset', 'bevel', 'subdivide', 'delete']
      : ['select', 'move', 'rotate', 'scale', '|', 'delete'];
    $('fx-toolbar').replaceChildren(...tools.map(name => {
      if (name === '|') return el('hr');
      const button = iconButton(name, TOOL_LABELS[name], () => {
        if (oneShot[name]) return oneShot[name]();
        ui.tool = name;
        renderToolbar();
      }, '');
      if (!oneShot[name]) button.setAttribute('aria-pressed', String(ui.tool === name));
      return button;
    }));
  }

  // ── Adjust Last Operation (generated from describeCommand) ─────────────
  $('fx-adjust-head').addEventListener('click', () => {
    ui.adjust.open = !ui.adjust.open;
    $('fx-adjust-head').setAttribute('aria-expanded', String(ui.adjust.open));
  });

  function renderAdjust() {
    const node = $('fx-adjust');
    const last = snap().history.lastCommand;
    const show = ui.adjust.visible && last && !ui.sheet;
    node.hidden = !show;
    if (!show) return;
    $('fx-adjust-head').setAttribute('aria-expanded', String(ui.adjust.open));
    // Rebuild only for a new operation: redoLast must not destroy the control being dragged.
    if (ui.adjust.renderedKey === ui.adjust.key) return;
    ui.adjust.renderedKey = ui.adjust.key;
    $('fx-adjust-head').innerHTML = `${icon('chevron')}<small>Adjust Last Operation</small><span></span>`;
    let descriptor;
    try { descriptor = engine.describeCommand(last.id); } catch { descriptor = { params: [] }; }
    let label = last.label;
    // A keyboard or toolbar transform shows what Blender shows after G, R or S: the amount, not the session's internals.
    if (last.id === 'forma.modal_transform') ({ descriptor, label } = transformPanel(last.params, descriptor));
    $('fx-adjust-head').querySelector('span').textContent = label;
    const controls = paramControls(descriptor.params, last.params, (paramId, value) => {
      const current = snap().history.lastCommand;
      try { engine.redoLast({ ...current.params, [paramId]: value }); } catch (error) { toast(explain(error)); }
    });
    $('fx-adjust-body').replaceChildren(controls.childNodes.length ? controls : el('p', { className: 'fx-note', textContent: 'This operation has no options.' }));
  }

  // ── Sheets (thumb zone) ─────────────────────────────────────────────────
  for (const tab of document.querySelectorAll('[data-sheet]')) {
    tab.querySelector('.fx-tab-icon').innerHTML = icon(tab.dataset.sheet);
    tab.addEventListener('click', () => setSheet(ui.sheet === tab.dataset.sheet ? null : tab.dataset.sheet));
  }
  $('fx-sheet-close').innerHTML = icon('close');
  $('fx-sheet-close').addEventListener('click', () => setSheet(null));

  function setSheet(name) {
    ui.sheet = name;
    for (const tab of document.querySelectorAll('[data-sheet]')) tab.setAttribute('aria-pressed', String(tab.dataset.sheet === name));
    $('fx-sheet').hidden = !name;
    renderSheet(true);
    renderAdjust();
  }

  const SHEETS = {
    add: { title: 'Add', render: body => {
      const primitives = engine.listCommands().filter(c => c.id.startsWith('mesh.primitive_'))
        .sort((a, b) => PRIMITIVE_ORDER.indexOf(a.id.slice(15, -4)) - PRIMITIVE_ORDER.indexOf(b.id.slice(15, -4)));
      body.replaceChildren(
        el('div', { className: 'fx-grid' }, primitives.map(command => {
          const tile = el('button', { type: 'button', className: 'fx-tile', textContent: command.label.replace(/^Add /, '') });
          tile.addEventListener('click', () => { setSheet(null); run(command.id, {}, { open: false }); });
          return tile;
        })),
        el('p', { className: 'fx-note', textContent: 'In Edit Mode the primitive is added to the mesh you are editing.' }),
      );
    } },

    operators: { title: 'Operators', render: (body, full) => {
      const mode = snap().mode;
      if (full || !body.querySelector('.fx-search')) {
        const search = el('input', { type: 'search', className: 'fx-search', placeholder: 'Search operators', value: ui.query });
        search.setAttribute('aria-label', 'Search operators');
        search.addEventListener('input', () => { ui.query = search.value; listOperators(body.querySelector('.fx-list')); });
        body.replaceChildren(search, el('ul', { className: 'fx-list' }));
      }
      if (full || ui.renderedMode !== mode) listOperators(body.querySelector('.fx-list'));
      ui.renderedMode = mode;
    } },

    modifiers: { title: 'Modifiers', render: body => {
      const s = snap();
      if (!s.active) return body.replaceChildren(el('p', { className: 'fx-note', textContent: 'Add a mesh to use modifiers.' }));
      const typeParam = engine.describeCommand('object.modifier_add').params.find(p => p.id === 'type');
      const labels = new Map(typeParam.enumItems.map(item => [item.id, item.label || item.id]));
      const children = [];
      if (s.mode === 'EDIT') {
        const back = el('button', { type: 'button', className: 'fx-button', textContent: 'Switch to Object Mode' });
        back.addEventListener('click', () => run('object.mode_set', { mode: 'OBJECT' }));
        children.push(el('p', { className: 'fx-note', textContent: 'Modifier commands run in Object Mode.' }), back);
      }
      const picker = el('select', { className: 'fx-select' }, typeParam.enumItems.map(item => el('option', { value: item.id, textContent: item.label || item.id })));
      picker.setAttribute('aria-label', 'Modifier type');
      picker.value = 'SUBSURF';
      const add = el('button', { type: 'button', className: 'fx-button is-primary', textContent: 'Add Modifier' });
      add.addEventListener('click', () => run('object.modifier_add', { type: picker.value }));
      children.push(el('div', { className: 'fx-inline' }, [picker, add]));

      const stack = modifierStack(engine);
      const counts = stack.reduce((map, m) => map.set(m.type, (map.get(m.type) ?? 0) + 1), new Map());
      if ([...counts.values()].some(count => count > 1)) {
        children.push(el('p', { className: 'fx-note', textContent: 'Two modifiers share a type: edits go to the first one until the engine names modifiers (gap C2).' }));
      }
      if (!stack.length) children.push(el('p', { className: 'fx-note', textContent: 'No modifiers yet.' }));
      for (const m of stack) {
        const ref = { modifier: m.type };
        const setProperty = (property, value) => {
          ui.suppressSheet = true; // keep the control being dragged alive
          try { run('object.modifier_set_property', { ...ref, property, value }); } finally { ui.suppressSheet = false; }
        };
        const head = el('div', { className: 'fx-card-head' }, [
          el('strong', { textContent: labels.get(m.type) ?? m.type }),
          iconButton(m.visible ? 'eye' : 'eyeOff', m.visible ? 'Hide in viewport' : 'Show in viewport', () => run('object.modifier_toggle', ref)),
          iconButton('up', 'Move up', () => run('object.modifier_move_up', ref)),
          iconButton('down', 'Move down', () => run('object.modifier_move_down', ref)),
          iconButton('apply', 'Apply', () => run('object.modifier_apply', ref)),
          iconButton('close', 'Remove', () => run('object.modifier_remove', ref)),
        ]);
        const bodyNode = el('div', { className: 'fx-card-body' }, [paramControls(modifierDescriptors(m.properties), m.properties, setProperty)]);
        children.push(el('section', { className: `fx-card${m.visible ? '' : ' is-hidden'}` }, [head, bodyNode]));
      }
      children.push(el('p', { className: 'fx-note', textContent: 'Choice-type properties appear when the engine exposes modifier descriptors (gap C2).' }));
      body.replaceChildren(...children);
    } },

    history: { title: 'History', render: body => {
      const { done, undone } = historyLabels(engine);
      const rows = [{ label: 'Original', index: 0 }, ...done.map((label, i) => ({ label, index: i + 1 })),
        ...undone.map((label, i) => ({ label, index: done.length + i + 1, undone: true }))];
      const current = done.length;
      body.replaceChildren(el('ol', { className: 'fx-list' }, rows.map(row => {
        const button = el('button', { type: 'button', className: `fx-row${row.undone ? ' is-undone' : ''}` }, [
          el('span', { textContent: row.label }), row.index === current ? el('small', { textContent: 'Now' }) : row.undone ? el('small', { textContent: 'Undone' }) : null]);
        if (row.index === current) button.setAttribute('aria-current', 'step');
        button.addEventListener('click', () => {
          try {
            for (let i = current; i > row.index; i--) engine.undo();
            for (let i = current; i < row.index; i++) engine.redo();
          } catch (error) { toast(explain(error)); }
        });
        return el('li', {}, button);
      })), el('p', { className: 'fx-note', textContent: 'Undo and redo also live in the header. Tap a step to jump to it.' }));
    } },
  };

  function listOperators(list) {
    const mode = snap().mode;
    const query = ui.query.trim().toLowerCase();
    const commands = engine.listCommands()
      .filter(c => !c.id.startsWith('mesh.primitive_'))
      .filter(c => c.mode === 'ANY' || String(c.mode).split(',').includes(mode))
      .filter(c => !query || c.label.toLowerCase().includes(query) || c.id.includes(query));
    const groups = new Map();
    for (const command of commands) {
      if (!groups.has(command.category)) groups.set(command.category, []);
      groups.get(command.category).push(command);
    }
    const items = [];
    for (const [category, entries] of groups) {
      items.push(el('li', {}, el('h3', { textContent: `${category} · ${entries.length}` })));
      for (const command of entries.sort((a, b) => a.label.localeCompare(b.label))) {
        const row = el('button', { type: 'button', className: 'fx-row' }, [el('span', { textContent: command.label }), el('small', { textContent: command.id })]);
        row.addEventListener('click', () => { setSheet(null); run(command.id, {}); });
        items.push(el('li', {}, row));
      }
    }
    if (!items.length) items.push(el('li', {}, el('p', { className: 'fx-note', textContent: `No operators match “${ui.query}” in ${mode === 'EDIT' ? 'Edit' : 'Object'} Mode.` })));
    list.replaceChildren(...items);
  }

  function renderSheet(full = false) {
    if (!ui.sheet) return;
    const sheet = SHEETS[ui.sheet];
    $('fx-sheet-title').textContent = sheet.title;
    sheet.render($('fx-sheet-body'), full);
  }

  // ── Everything that depends on snapshot() ───────────────────────────────
  function renderChrome(changes) {
    for (const hook of hooks.before) hook(changes);
    renderHeader();
    renderStatus();
    renderToolbar();
    renderAdjust();
    if (!ui.suppressSheet) renderSheet(false);
    $('fx-empty').hidden = snap().objects.length > 0;
    for (const hook of hooks.after) hook(changes, { suppressSheet: ui.suppressSheet });
  }
  const hooks = { before: [], after: [], view: [] };

  /** Starts a new, empty project in this slot (the page reloads into it). */
  const startOver = async () => {
    try { await library.flushAutosave(project.id); } catch { /* nothing pending */ }
    try { localStorage.removeItem(slot); } catch { /* memory only */ }
    location.reload();
  };

  const ctx = { engine, view, viewport, library, project, ui, run, snap, toast, explain, hasSelection, setSheet, SHEETS,
    oneShot, TOOL_LABELS, icon, el, iconButton, hooks, renderChrome, renderToolbar, persistent: saving,
    startOver, challenge, desktop, gestures: null };
  ctx.gestures = {
    engine, view,
    transformKind: () => TRANSFORM_TOOLS[ui.tool] ?? null,
    hasSelection,
    onError: error => toast(explain(error)),
    desktop,
  };
  if (desktop) setupDesktop(ctx);
  else document.querySelector('.fx-header').prepend(el('a', { className: 'fx-brand fx-brand-compact', href: './#/', title: 'Back to the course', textContent: '◇' }));
  if (challenge) setupChallenge(ctx);
  attachGestures($('fx-canvas'), ctx.gestures);

  // Phone shortcuts (a keyboard on a tablet); the desktop layout has the full Blender set.
  if (!desktop) addEventListener('keydown', event => {
    if (event.target.closest?.('input, select, textarea')) return;
    const key = event.key.toLowerCase();
    if ((event.ctrlKey || event.metaKey) && key === 'z') { event.preventDefault(); (event.shiftKey ? engine.redo() : engine.undo()); }
    else if (key === 'tab' && snap().active) { event.preventDefault(); run('object.mode_set', { mode: snap().mode === 'EDIT' ? 'OBJECT' : 'EDIT' }); }
    else if (snap().mode === 'EDIT' && ['1', '2', '3'].includes(key)) run('mesh.select_mode', { type: ['VERT', 'EDGE', 'FACE'][Number(key) - 1] });
  });

  // App lifecycle (§3.1): flush pending saves when the app goes to the background.
  document.addEventListener('visibilitychange', () => { if (document.hidden) library.flushAutosave(project.id).catch(() => {}); });

  renderChrome();
  viewport.sync(null);
  addEventListener('pagehide', () => { library.flushAutosave(project.id).catch(() => {}); });
  window.formaUI = { engine, view, library, project, ctx }; // handy for debugging and browser tests
}

main().catch(error => {
  const node = document.getElementById('fx-toast');
  node.textContent = `Forma could not start: ${error.message}`;
  node.hidden = false;
});
