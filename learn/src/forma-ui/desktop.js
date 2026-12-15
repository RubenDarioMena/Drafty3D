// Desktop layout of the Forma workspace, for a mouse and a keyboard, laid out like Blender:
// header menus (File, View, Add, Search), the 3D viewport with its toolbar, navigation gizmo and
// floating Adjust Last Operation panel, an Outliner and a Properties editor on the right, and a
// status bar with the keys that work right now. Keys and mouse follow Blender's defaults.
// The phone layout (bottom tabs and sheets) is untouched: this module only runs on desktop.
import { historyLabels } from './engine-gaps.js';

export const isDesktop = () => matchMedia('(pointer: fine)').matches && innerWidth >= 1000;

const $ = id => document.getElementById(id);
const KEY_OF = { select: '', move: 'G', rotate: 'R', scale: 'S', extrude: 'E', inset: 'I', bevel: 'Ctrl B', subdivide: '', delete: 'X' };
const TRANSFORM_LABEL = { G: 'Move', R: 'Rotate', S: 'Scale' };
const VIEW_KEYS = { Numpad1: 'FRONT', Numpad3: 'RIGHT', Numpad7: 'TOP' };
const OPPOSITE = { FRONT: 'BACK', RIGHT: 'LEFT', TOP: 'BOTTOM' };
const AXIS_COLORS = { X: '#ff3352', Y: '#8bdc00', Z: '#2890ff' };
const fmt = (value, digits = 3) => {
  const text = Number(value.toFixed(digits)).toString();
  return text === '-0' ? '0' : text;
};

export function setupDesktop(ctx) {
  const { engine, view, ui, run, snap, toast, explain, hasSelection, el, icon, hooks } = ctx;
  const canvas = $('fx-canvas');
  const stage = $('fx-stage');
  const mouse = { x: 0, y: 0, inside: false };
  let modal = null;
  let menu = null;
  let autoOrtho = false;

  // ── Layout ──────────────────────────────────────────────────────────────
  const header = document.querySelector('.fx-header');
  const back = el('a', { className: 'fx-brand', href: ctx.challenge ? './#/' : './#/', title: 'Back to the course' },
    [el('span', { className: 'fx-brand-mark', textContent: '◇' }), el('span', { textContent: 'Learn' })]);
  header.prepend(back);
  const menus = el('nav', { className: 'fx-menus' });
  menus.setAttribute('aria-label', 'Menus');
  const menuButton = (label, open) => {
    const button = el('button', { type: 'button', className: 'fx-menu-button', textContent: label });
    button.setAttribute('aria-haspopup', 'menu');
    button.addEventListener('click', () => {
      const rect = button.getBoundingClientRect();
      open(rect.left, rect.bottom + 2);
    });
    return button;
  };
  menus.append(
    menuButton('File', (x, y) => fileMenu(x, y)),
    menuButton('View', (x, y) => viewMenu(x, y)),
    menuButton('Add', (x, y) => addMenu(x, y)),
    menuButton('Search', (x, y) => searchMenu(x, y)),
  );
  $('fx-selectmode').after(menus);
  const help = el('button', { type: 'button', className: 'fx-menu-button', textContent: 'Keys', title: 'Keyboard and mouse (F1)' });
  help.addEventListener('click', () => toggleKeys());
  $('fx-undo').before(help);
  $('fx-undo').title = 'Undo (Ctrl Z)';
  $('fx-redo').title = 'Redo (Ctrl Shift Z)';

  const dock = el('aside', { className: 'fx-dock', id: 'fx-dock' });
  dock.setAttribute('aria-label', 'Outliner and Properties');
  const goals = el('section', { className: 'fx-dock-section fx-goals', id: 'fx-goals', hidden: true });
  const outliner = el('section', { className: 'fx-dock-section fx-outliner' }, [
    el('h2', { textContent: 'Outliner' }), el('ul', { className: 'fx-outliner-list', id: 'fx-outliner-list' })]);
  const props = { tab: 'item' };
  const tabs = el('div', { className: 'fx-props-tabs', role: 'tablist' });
  const propsBody = el('div', { className: 'fx-props-body', id: 'fx-props-body' });
  for (const [id, label] of [['item', 'Item'], ['modifiers', 'Modifiers'], ['history', 'History']]) {
    const tab = el('button', { type: 'button', textContent: label });
    tab.dataset.props = id;
    tab.setAttribute('role', 'tab');
    tab.addEventListener('click', () => { props.tab = id; renderProps(true); });
    tabs.append(tab);
  }
  const properties = el('section', { className: 'fx-dock-section fx-properties' }, [el('h2', { textContent: 'Properties' }), tabs, propsBody]);
  dock.append(goals, outliner, properties);
  $('fx-main').append(dock);
  stage.append($('fx-adjust'));

  const hints = el('span', { className: 'fx-hints', id: 'fx-hints' });
  const footer = el('footer', { className: 'fx-statusbar' }, [hints, $('fx-status')]);
  document.querySelector('.fx-app').append(footer);

  const box = el('div', { className: 'fx-box', hidden: true });
  stage.append(box);
  $('fx-empty').innerHTML = 'Press <b>Shift A</b> or open <b>Add</b> to create a mesh';

  // ── Navigation gizmo (drag to orbit, click an axis for that view) ───────
  const gizmo = el('div', { className: 'fx-gizmo' });
  const ball = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  ball.setAttribute('viewBox', '-50 -50 100 100');
  ball.classList.add('fx-gizmo-ball');
  ball.setAttribute('aria-label', 'Navigation: drag to orbit, click an axis to look along it');
  const navButton = (name, label, onDrag, onClick) => {
    const button = el('button', { type: 'button', className: 'fx-gizmo-button', innerHTML: name, title: label });
    button.setAttribute('aria-label', label);
    if (onDrag) dragOn(button, onDrag);
    if (onClick) button.addEventListener('click', onClick);
    return button;
  };
  const zoom = navButton('<svg class="fx-icon" viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5M8 11h6M11 8v6"/></svg>', 'Zoom: drag up or down', (dx, dy) => view.dolly(-dy * 0.01));
  const hand = navButton('<svg class="fx-icon" viewBox="0 0 24 24"><path d="M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3"/></svg>', 'Pan: drag', (dx, dy) => view.pan(dx, dy));
  const persp = navButton('', 'Perspective / Orthographic (Numpad 5)', null, () => toggleProjection());
  $('fx-frame').title = 'Frame selected (Numpad .), or everything (Home)';
  gizmo.append(ball, zoom, hand, persp, $('fx-frame'));
  stage.append(gizmo);
  dragOn(ball, (dx, dy) => view.orbit(-dx, dy), down => {
    const axis = down.target.closest?.('[data-view]');
    if (axis) setView(axis.dataset.view);
  });

  /** Drag on a gizmo control; a press that does not move is a tap (onTap gets the press event). */
  function dragOn(node, onMove, onTap = null) {
    node.addEventListener('pointerdown', event => {
      if (event.button !== 0) return;
      event.preventDefault();
      const down = event;
      node.setPointerCapture(event.pointerId);
      let last = [event.clientX, event.clientY];
      let moved = false;
      const start = [event.clientX, event.clientY];
      const move = next => {
        const dx = next.clientX - last[0], dy = next.clientY - last[1];
        if (Math.hypot(next.clientX - start[0], next.clientY - start[1]) > 3) moved = true;
        last = [next.clientX, next.clientY];
        onMove(dx, dy);
      };
      const up = () => {
        node.removeEventListener('pointermove', move);
        node.removeEventListener('pointerup', up);
        node.removeEventListener('pointercancel', up);
        if (!moved) onTap?.(down);
      };
      node.addEventListener('pointermove', move);
      node.addEventListener('pointerup', up);
      node.addEventListener('pointercancel', up);
    });
  }

  function renderGizmo() {
    const axes = [['X', [1, 0, 0], 'RIGHT', 'LEFT'], ['Y', [0, 1, 0], 'BACK', 'FRONT'], ['Z', [0, 0, 1], 'TOP', 'BOTTOM']];
    const dot = (a, v) => a[0] * v.x + a[1] * v.y + a[2] * v.z;
    const items = [];
    for (const [name, axis, positive, negative] of axes) {
      const x = dot(axis, view.right), y = -dot(axis, view.up), depth = dot(axis, view.forward);
      items.push({ name, x, y, depth: -depth, positive: true, view: positive });
      items.push({ name, x: -x, y: -y, depth, positive: false, view: negative });
    }
    items.sort((a, b) => a.depth - b.depth);
    const parts = ['<circle r="48" class="fx-gizmo-bg"/>'];
    for (const item of items) {
      const cx = item.x * 34, cy = item.y * 34;
      const color = AXIS_COLORS[item.name];
      if (item.positive) parts.push(`<line x1="0" y1="0" x2="${cx}" y2="${cy}" stroke="${color}" stroke-width="2.5"/>`);
      parts.push(`<g class="fx-gizmo-axis" data-view="${item.view}"><title>${item.view[0]}${item.view.slice(1).toLowerCase()} view</title>` +
        `<circle cx="${cx}" cy="${cy}" r="${item.positive ? 9 : 7}" fill="${color}" fill-opacity="${item.positive ? 1 : 0.35}" stroke="${color}"/>` +
        (item.positive ? `<text x="${cx}" y="${cy + 4}" text-anchor="middle">${item.name}</text>` : '') + '</g>');
    }
    ball.innerHTML = parts.join('');
    persp.innerHTML = view.state.projection === 'PERSP'
      ? '<svg class="fx-icon" viewBox="0 0 24 24"><path d="M7 5h10l4 14H3z"/></svg>'
      : '<svg class="fx-icon" viewBox="0 0 24 24"><rect x="5" y="5" width="14" height="14"/></svg>';
  }

  // Blender's auto perspective: axis views are orthographic; orbiting away goes back to perspective.
  const orbit = view.orbit.bind(view);
  view.orbit = (...args) => {
    if (view.state.viewUp) view.state.viewUp = undefined;
    if (autoOrtho) { autoOrtho = false; view.state.projection = 'PERSP'; }
    return orbit(...args);
  };
  function setView(name) {
    if (view.state.projection === 'PERSP') {
      const height = 2 * view.state.distance * Math.tan(view.state.fov * Math.PI / 360);
      view.state.orthoScale = height;
      autoOrtho = true;
    }
    view.state.projection = 'ORTHO';
    view.setView(name);
  }
  function toggleProjection() {
    autoOrtho = false;
    if (view.state.projection === 'PERSP') {
      view.state.orthoScale = 2 * view.state.distance * Math.tan(view.state.fov * Math.PI / 360);
      view.setProjection('ORTHO');
    } else view.setProjection('PERSP');
  }
  const frame = (all = false) => {
    try { if (!all && hasSelection()) engine.viewSelected(view); else engine.viewAll(view); } catch (error) { toast(explain(error)); }
  };

  // ── Popup menus (Shift A, F3, right click, header menus) ────────────────
  function closeMenu() {
    menu?.node.remove();
    menu = null;
  }
  /** items: { label, key?, action, disabled? } | '-' | { heading } */
  function popup(x, y, title, items, { search = null, className = '' } = {}) {
    closeMenu();
    const node = el('div', { className: `fx-popup ${className}`.trim(), role: 'menu' });
    if (title) node.append(el('h3', { textContent: title }));
    const list = el('div', { className: 'fx-popup-list' });
    let input = null;
    const fill = entries => {
      const rows = entries.map(item => {
        if (item === '-') return el('hr');
        if (item.heading) return el('h4', { textContent: item.heading });
        const row = el('button', { type: 'button', className: 'fx-popup-item', disabled: Boolean(item.disabled) },
          [el('span', { textContent: item.label }), item.key ? el('kbd', { textContent: item.key }) : null]);
        row.setAttribute('role', 'menuitem');
        row.addEventListener('click', () => { closeMenu(); item.action(); });
        return row;
      });
      list.replaceChildren(...(rows.length ? rows : [el('p', { className: 'fx-note', textContent: 'Nothing matches.' })]));
      list.querySelector('.fx-popup-item:not(:disabled)')?.classList.add('is-hot');
    };
    if (search) {
      input = el('input', { type: 'search', className: 'fx-search', placeholder: search.placeholder });
      input.setAttribute('aria-label', search.placeholder);
      input.addEventListener('input', () => fill(search.items(input.value)));
      node.append(input);
      fill(search.items(''));
    } else fill(items);
    node.append(list);
    document.body.append(node);
    const rect = node.getBoundingClientRect();
    node.style.left = `${Math.max(4, Math.min(x, innerWidth - rect.width - 4))}px`;
    node.style.top = `${Math.max(4, Math.min(y, innerHeight - rect.height - 4))}px`;
    menu = { node, list };
    (input ?? list.querySelector('.fx-popup-item:not(:disabled)'))?.focus();
    return node;
  }
  function menuKey(event) {
    const rows = [...menu.list.querySelectorAll('.fx-popup-item:not(:disabled)')];
    const hot = menu.list.querySelector('.is-hot');
    if (event.key === 'Escape') { closeMenu(); return true; }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (!rows.length) return true;
      const index = rows.indexOf(hot);
      const next = rows[(index + (event.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length];
      hot?.classList.remove('is-hot');
      next.classList.add('is-hot');
      next.scrollIntoView({ block: 'nearest' });
      if (document.activeElement?.tagName !== 'INPUT') next.focus();
      return true;
    }
    if (event.key === 'Enter') { (hot ?? rows[0])?.click(); return true; }
    return false;
  }
  addEventListener('pointerdown', event => {
    if (menu && !menu.node.contains(event.target)) closeMenu();
  }, true);

  const primitives = () => engine.listCommands().filter(command => command.id.startsWith('mesh.primitive_'));
  const PRIMITIVE_ORDER = ['plane', 'cube', 'circle', 'uv_sphere', 'ico_sphere', 'cylinder', 'cone', 'torus', 'grid', 'monkey', 'quad_sphere'];
  function addMenu(x, y) {
    const items = primitives()
      .sort((a, b) => PRIMITIVE_ORDER.indexOf(a.id.slice(15, -4)) - PRIMITIVE_ORDER.indexOf(b.id.slice(15, -4)))
      .map(command => ({ label: command.label.replace(/^Add /, ''), action: () => run(command.id, {}) }));
    popup(x, y, 'Add', [{ heading: 'Mesh' }, ...items], { className: 'fx-popup-add' });
  }
  function searchMenu(x = innerWidth / 2 - 200, y = 90) {
    const mode = snap().mode;
    const commands = engine.listCommands()
      .filter(command => command.mode === 'ANY' || String(command.mode).split(',').includes(mode))
      .sort((a, b) => a.label.localeCompare(b.label));
    popup(x, y, null, null, { className: 'fx-popup-search', search: {
      placeholder: `Search ${mode === 'EDIT' ? 'Edit' : 'Object'} Mode operators`,
      items: query => {
        const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
        return commands.filter(command => words.every(word => command.label.toLowerCase().includes(word) || command.id.includes(word)))
          .slice(0, 80).map(command => ({ label: command.label, key: command.category, action: () => run(command.id, {}) }));
      },
    } });
  }
  function fileMenu(x, y) {
    popup(x, y, null, [
      { label: 'New (empty scene)', action: () => { if (confirm('Start over with an empty scene? This scene is deleted.')) ctx.startOver(); } },
      { label: 'Export glTF (.glb) for Blender', action: () => exportGlb() },
      '-',
      { label: 'Back to the course', action: () => { location.href = './#/'; } },
    ]);
  }
  function viewMenu(x, y) {
    popup(x, y, null, [
      { label: 'Frame Selected', key: 'Numpad .', action: () => frame() },
      { label: 'Frame All', key: 'Home', action: () => frame(true) },
      '-',
      { label: 'Front', key: 'Numpad 1', action: () => setView('FRONT') },
      { label: 'Right', key: 'Numpad 3', action: () => setView('RIGHT') },
      { label: 'Top', key: 'Numpad 7', action: () => setView('TOP') },
      { label: 'Perspective / Orthographic', key: 'Numpad 5', action: () => toggleProjection() },
    ]);
  }
  function contextMenu(point) {
    const rect = canvas.getBoundingClientRect();
    const x = rect.left + point[0], y = rect.top + point[1];
    const s = snap();
    if (!s.active) return addMenu(x, y);
    const items = s.mode === 'EDIT'
      ? [{ label: 'Extrude Region', key: 'E', action: () => ctx.oneShot.extrude() },
        { label: 'Inset Faces', key: 'I', action: () => ctx.oneShot.inset() },
        { label: 'Bevel', key: 'Ctrl B', action: () => ctx.oneShot.bevel() },
        { label: 'Subdivide', action: () => ctx.oneShot.subdivide() },
        '-', { label: 'Delete', key: 'X', action: () => ctx.oneShot.delete() }]
      : [{ label: 'Shade Smooth', action: () => run('object.shade_smooth', {}) },
        { label: 'Shade Flat', action: () => run('object.shade_flat', {}) },
        '-',
        { label: 'Duplicate', key: 'Shift D', action: () => duplicate() },
        { label: 'Rename', key: 'F2', action: () => rename() },
        '-', { label: 'Delete', key: 'X', action: () => ctx.oneShot.delete() }];
    popup(x, y, s.mode === 'EDIT' ? `${['Vertex', 'Edge', 'Face'][['VERT', 'EDGE', 'FACE'].indexOf(s.selectMode)]} Context Menu` : 'Object Context Menu', items);
  }
  function deleteMenu() {
    const s = snap();
    if (!hasSelection()) return toast('Nothing selected');
    const items = s.mode === 'EDIT'
      ? [['Vertices', 'VERT'], ['Edges', 'EDGE'], ['Faces', 'FACE']].map(([label, type]) => ({ label, action: () => run('mesh.delete', { type }) }))
      : [{ label: 'Delete', action: () => run('object.delete', {}) }];
    popup(mouse.x, mouse.y, 'Delete', items);
  }

  function rename(anchor = null) {
    const s = snap();
    if (!s.active) return toast('Select an object to rename');
    const rect = anchor?.getBoundingClientRect();
    const node = popup(rect ? rect.left : mouse.x, rect ? rect.top : mouse.y, 'Rename Active Object', []);
    const input = el('input', { type: 'text', className: 'fx-text', value: s.active });
    input.setAttribute('aria-label', 'Name');
    node.querySelector('.fx-popup-list').replaceChildren(input);
    input.addEventListener('keydown', event => {
      if (event.key === 'Enter') {
        event.preventDefault();
        const name = input.value.trim();
        closeMenu();
        if (name && name !== s.active) run('object.rename', { object: s.active, name });
      } else if (event.key === 'Escape') { event.preventDefault(); closeMenu(); }
      event.stopPropagation();
    });
    input.focus();
    input.select();
  }

  function exportGlb() {
    if (!snap().objects.length) return toast('Nothing to export yet.');
    try {
      const bytes = engine.exportBytes('glb');
      const url = URL.createObjectURL(new Blob([bytes], { type: 'model/gltf-binary' }));
      const link = el('a', { href: url, download: `${ctx.challenge?.file ?? 'forma'}.glb` });
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast('Saved. In Blender: File ▸ Import ▸ glTF 2.0.', 'good');
    } catch (error) { toast(explain(error)); }
  }

  // ── Modal transform from the keyboard: G / R / S, then X Y Z, numbers, Enter or Esc ──
  function beginModal(kind, { duplicated = false } = {}) {
    if (!hasSelection()) return toast('Select something first');
    const point = mouse.inside ? [mouse.x - canvas.getBoundingClientRect().left, mouse.y - canvas.getBoundingClientRect().top]
      : [canvas.clientWidth / 2, canvas.clientHeight / 2];
    try {
      const session = engine.beginTransform(kind, point, { view });
      modal = { session, kind, axis: null, text: '', point, duplicated };
      document.body.classList.add('fx-modal');
      renderHints();
    } catch (error) { toast(explain(error)); }
  }
  function updateModal(changes = {}) {
    try { modal.session.update(modal.point, changes); } catch (error) { toast(explain(error)); }
    renderHints();
  }
  function endModal(confirmed) {
    const current = modal;
    modal = null;
    document.body.classList.remove('fx-modal');
    try {
      if (confirmed) current.session.confirm(); else current.session.cancel();
    } catch (error) { toast(explain(error)); }
    if (confirmed) {
      // Blender shows "Adjust Last Operation" after a move, so the numbers can still be typed.
      ui.adjust = { visible: true, open: true, key: snap().revision, renderedKey: ui.adjust.renderedKey };
      ctx.renderChrome(new Set(['adjust']));
    }
    renderHints();
  }
  function modalKey(event) {
    const key = event.key;
    if (key === 'Escape') return endModal(false);
    if (key === 'Enter') return endModal(true);
    const upper = key.toUpperCase();
    if (['X', 'Y', 'Z'].includes(upper) && !event.ctrlKey) {
      modal.axis = modal.axis === upper ? null : upper;
      return updateModal({ axis: modal.axis });
    }
    if (['G', 'R', 'S'].includes(upper) && upper !== modal.kind) {
      // Switch the transform kind, as Blender does, keeping the axis.
      const axis = modal.axis;
      const duplicated = modal.duplicated;
      endModal(false);
      beginModal(upper, { duplicated });
      if (axis && modal) { modal.axis = axis; updateModal({ axis }); }
      return undefined;
    }
    if (/^[0-9.]$/.test(key) || key === '-' || key === 'Backspace') {
      if (key === 'Backspace') modal.text = modal.text.slice(0, -1);
      else if (key === '-') modal.text = modal.text.startsWith('-') ? modal.text.slice(1) : `-${modal.text}`;
      else modal.text += key;
      if (!modal.session.inputNumber(modal.text)) {
        modal.session.numeric = null;
        updateModal();
      }
      return renderHints();
    }
    return undefined;
  }
  // While a modal transform runs, the mouse drives it; left click confirms, right click cancels.
  addEventListener('pointermove', event => {
    mouse.x = event.clientX;
    mouse.y = event.clientY;
    const rect = canvas.getBoundingClientRect();
    mouse.inside = event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom;
    if (modal) {
      modal.point = [event.clientX - rect.left, event.clientY - rect.top];
      updateModal();
    }
  });
  addEventListener('pointerdown', event => {
    if (!modal) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    endModal(event.button === 0);
  }, true);
  ctx.gestures.busy = () => Boolean(modal);

  function duplicate() {
    const s = snap();
    if (!hasSelection()) return toast('Select something to duplicate');
    if (!run(s.mode === 'EDIT' ? 'mesh.duplicate' : 'object.duplicate', {}, { open: false })) return;
    beginModal('G', { duplicated: true });
  }

  // ── Keyboard (Blender's defaults) ───────────────────────────────────────
  let keysPanel = null;
  function toggleKeys() {
    if (keysPanel) { keysPanel.remove(); keysPanel = null; return; }
    const rows = [
      ['Mouse', [['Middle drag', 'Orbit'], ['Shift middle drag', 'Pan'], ['Wheel / Ctrl middle drag', 'Zoom'], ['Alt left drag', 'Orbit without a middle button'],
        ['Left click', 'Select (Shift: add or remove)'], ['Left drag', 'Box select (Shift adds, Ctrl removes)'], ['Right click', 'Context menu']]],
      ['Objects', [['Shift A', 'Add'], ['G  R  S', 'Move, rotate, scale'], ['then X Y Z', 'Lock to an axis'], ['then a number', 'Exact amount, Enter to confirm'],
        ['Shift D', 'Duplicate'], ['F2', 'Rename'], ['X / Delete', 'Delete'], ['A / Alt A', 'Select all / none'], ['Tab', 'Edit Mode']]],
      ['Edit Mode', [['1  2  3', 'Vertex, edge, face'], ['E', 'Extrude'], ['I', 'Inset'], ['Ctrl B', 'Bevel']]],
      ['View', [['Numpad 1 3 7', 'Front, right, top (Ctrl: opposite)'], ['Numpad 5', 'Perspective / orthographic'], ['Numpad .', 'Frame selected'], ['Home', 'Frame all'],
        ['F3', 'Search every operator'], ['Ctrl Z / Ctrl Shift Z', 'Undo / redo']]],
    ];
    keysPanel = el('div', { className: 'fx-keys', role: 'dialog' }, [
      el('h3', { textContent: 'Keyboard and mouse, as in Blender' }),
      el('div', { className: 'fx-keys-grid' }, rows.map(([title, list]) => el('section', {}, [
        el('h4', { textContent: title }),
        el('dl', {}, list.flatMap(([key, text]) => [el('dt', {}, el('kbd', { textContent: key })), el('dd', { textContent: text })]))]))),
      el('p', { className: 'fx-note', textContent: 'Press F1 or Esc to close.' }),
    ]);
    keysPanel.addEventListener('click', () => toggleKeys());
    document.body.append(keysPanel);
  }

  addEventListener('keydown', event => {
    if (menu) {
      if (menuKey(event)) event.preventDefault();
      return;
    }
    if (event.target.closest?.('input, select, textarea')) return;
    if (modal) { event.preventDefault(); modalKey(event); return; }
    if (keysPanel && (event.key === 'Escape' || event.key === 'F1')) { event.preventDefault(); toggleKeys(); return; }
    const key = event.key.toLowerCase();
    const ctrl = event.ctrlKey || event.metaKey;
    const s = snap();
    const edit = s.mode === 'EDIT';
    let handled = true;
    try {
      if (ctrl && key === 'z') { if (event.shiftKey) engine.redo(); else engine.undo(); }
      else if (ctrl && key === 'y') engine.redo();
      else if (ctrl && key === 'b' && edit) ctx.oneShot.bevel();
      else if (ctrl && key === 'i') run(edit ? 'mesh.select_all' : 'object.select_all', { action: 'INVERT' }, { open: false });
      else if (ctrl) handled = false;
      else if (event.code in VIEW_KEYS) setView(event.altKey || event.ctrlKey ? OPPOSITE[VIEW_KEYS[event.code]] : VIEW_KEYS[event.code]);
      else if (event.code === 'Numpad5') toggleProjection();
      else if (event.code === 'NumpadDecimal') frame();
      else if (key === 'home') frame(true);
      else if (key === 'f1') toggleKeys();
      else if (key === 'f2') rename();
      else if (key === 'f3') searchMenu();
      else if (key === 'tab') {
        if (!s.active) { toast('Add a mesh first'); }
        else run('object.mode_set', { mode: edit ? 'OBJECT' : 'EDIT' }, { open: false });
      }
      else if (event.shiftKey && key === 'a') addMenu(mouse.x, mouse.y);
      else if (event.shiftKey && key === 'd') duplicate();
      else if (event.altKey && key === 'a') engine.selectAll('DESELECT');
      else if (key === 'a' && !event.shiftKey) engine.selectAll('SELECT');
      else if (['g', 'r', 's'].includes(key) && !event.shiftKey && !event.altKey) beginModal(key.toUpperCase());
      else if (key === 'x') deleteMenu();
      else if (key === 'delete') ctx.oneShot.delete();
      else if (edit && ['1', '2', '3'].includes(key) && event.code.startsWith('Digit')) run('mesh.select_mode', { type: ['VERT', 'EDGE', 'FACE'][Number(key) - 1] });
      else if (edit && key === 'e') ctx.oneShot.extrude();
      else if (edit && key === 'i') ctx.oneShot.inset();
      else handled = false;
    } catch (error) { toast(explain(error)); }
    if (handled) event.preventDefault();
  });

  // ── Outliner ────────────────────────────────────────────────────────────
  function renderOutliner() {
    const s = snap();
    const list = $('fx-outliner-list');
    if (!s.objects.length) {
      list.replaceChildren(el('li', { className: 'fx-note', textContent: 'The scene is empty.' }));
      return;
    }
    list.replaceChildren(...s.objects.map(object => {
      const selected = s.selected.includes(object.name);
      const row = el('button', { type: 'button', className: `fx-outliner-row${selected ? ' is-selected' : ''}${object.name === s.active ? ' is-active' : ''}` }, [
        el('span', { className: 'fx-outliner-icon', textContent: '▽' }), el('span', { textContent: object.name }),
        object.modifierCount ? el('small', { textContent: `🔧 ${object.modifierCount}`, title: 'Modifiers' }) : null]);
      row.dataset.object = object.name;
      row.title = 'Click to select, double-click or F2 to rename';
      row.addEventListener('click', event => {
        if (snap().mode === 'EDIT' && object.name !== snap().active) return toast('Press Tab to go back to Object Mode, then pick another object');
        try {
          engine.execute('forma.select', { domain: 'OBJECT', ids: [object.name], operation: event.ctrlKey || event.shiftKey ? 'EXTEND' : 'SET', active: object.name });
        } catch (error) { toast(explain(error)); }
      });
      row.addEventListener('dblclick', () => rename(row));
      return el('li', {}, row);
    }));
  }

  // ── Properties: Item (transform), Modifiers, History ────────────────────
  function activeMesh() {
    const s = snap();
    if (!s.active) return null;
    try { return engine.meshes().find(mesh => mesh.name === s.active) ?? null; } catch { return null; }
  }
  function renderItem(body) {
    const mesh = activeMesh();
    if (!mesh) return body.replaceChildren(el('p', { className: 'fx-note', textContent: 'Select an object to see where it is and how big it is.' }));
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (let index = 0; index < mesh.positions.length; index += 3) {
      for (let axis = 0; axis < 3; axis++) {
        min[axis] = Math.min(min[axis], mesh.positions[index + axis]);
        max[axis] = Math.max(max[axis], mesh.positions[index + axis]);
      }
    }
    const dimensions = min.map((value, axis) => (Number.isFinite(value) ? (max[axis] - value) * Math.abs(mesh.scale[axis]) : 0));
    const row = (label, values, unit) => el('div', { className: 'fx-item-row' }, [
      el('span', { className: 'fx-item-label', textContent: label }),
      ...values.map((value, axis) => el('span', { className: 'fx-item-value' }, [el('i', { textContent: 'XYZ'[axis] }), `${fmt(value, unit === '°' ? 1 : 3)}${unit}`])),
    ]);
    body.replaceChildren(
      el('p', { className: 'fx-item-name', textContent: mesh.name }),
      row('Location', mesh.location, ' m'),
      row('Rotation', mesh.rotation, '°'),
      row('Scale', mesh.scale, ''),
      row('Dimensions', dimensions, ' m'),
      el('p', { className: 'fx-note', textContent: 'To change a value, press G, R or S, then an axis and a number: S X 0.8 Enter.' }),
    );
  }
  function renderHistory(body) {
    const { done, undone } = historyLabels(engine);
    const rows = [{ label: 'Original', index: 0 }, ...done.map((label, i) => ({ label, index: i + 1 })),
      ...undone.map((label, i) => ({ label, index: done.length + i + 1, undone: true }))];
    const current = done.length;
    body.replaceChildren(el('ol', { className: 'fx-list' }, rows.map(row => {
      const button = el('button', { type: 'button', className: `fx-row${row.undone ? ' is-undone' : ''}` }, [
        el('span', { textContent: row.label }), row.index === current ? el('small', { textContent: 'Now' }) : null]);
      if (row.index === current) button.setAttribute('aria-current', 'step');
      button.addEventListener('click', () => {
        try {
          for (let i = current; i > row.index; i--) engine.undo();
          for (let i = current; i < row.index; i++) engine.redo();
        } catch (error) { toast(explain(error)); }
      });
      return el('li', {}, button);
    })));
  }
  function renderProps(full = false, suppress = false) {
    for (const tab of tabs.children) tab.setAttribute('aria-selected', String(tab.dataset.props === props.tab));
    if (props.tab === 'item') renderItem(propsBody);
    else if (props.tab === 'history') renderHistory(propsBody);
    else if (!suppress || full) ctx.SHEETS.modifiers.render(propsBody, full);
  }

  // ── Status bar: the keys that work right now ────────────────────────────
  function renderHints() {
    const pairs = [];
    const s = snap();
    if (modal) {
      const amount = modal.text ? `${modal.text}${modal.kind === 'R' ? '°' : ''}` : 'move the mouse';
      hints.replaceChildren(el('b', { textContent: `${TRANSFORM_LABEL[modal.kind]}${modal.axis ? ` along ${modal.axis}` : ''}: ${amount}` }));
      pairs.push(['X Y Z', 'Axis'], ['0–9 . −', 'Type an amount'], ['Enter / Left click', 'Confirm'], ['Esc / Right click', 'Cancel']);
    } else {
      hints.replaceChildren();
      if (!s.objects.length) pairs.push(['Shift A', 'Add'], ['Middle drag', 'Orbit'], ['F1', 'All keys']);
      else if (s.mode === 'EDIT') pairs.push(['Click', 'Select'], ['1 2 3', 'Vert / Edge / Face'], ['G R S', 'Transform'], ['E', 'Extrude'], ['Tab', 'Object Mode'], ['F1', 'All keys']);
      else pairs.push(['Click', 'Select'], ['Middle drag', 'Orbit'], ['G R S', 'Move / Rotate / Scale'], ['Shift D', 'Duplicate'], ['Shift A', 'Add'], ['Tab', 'Edit Mode'], ['F1', 'All keys']);
    }
    for (const [key, text] of pairs) hints.append(el('span', { className: 'fx-hint' }, [el('kbd', { textContent: key }), ` ${text}`]));
  }

  // ── Wiring ──────────────────────────────────────────────────────────────
  Object.assign(ctx.gestures, {
    onContextMenu: point => contextMenu(point),
    boxOverlay: box,
  });
  hooks.after.push((changes, { suppressSheet }) => {
    renderOutliner();
    renderProps(false, suppressSheet);
    renderHints();
    for (const button of $('fx-toolbar').querySelectorAll('button')) {
      const name = Object.entries(ctx.TOOL_LABELS).find(([, label]) => label === button.getAttribute('aria-label'))?.[0];
      const shortcut = name ? KEY_OF[name] : '';
      button.title = `${button.getAttribute('aria-label')}${shortcut ? ` (${shortcut})` : ''}`;
    }
  });
  hooks.view.push(changes => {
    renderGizmo();
    if (props.tab === 'item' && changes.has('transform')) renderItem(propsBody);
  });
  renderGizmo();
  ctx.desktopUI = { popup, closeMenu, setView, rename, exportGlb, dock, goals };
}
