// Blender's keyboard on a desktop. The keymap is built from blender-ui.json, the same menus and
// shortcuts Blender 5.3 lists, so a key does exactly what its menu item does: pressing G is
// picking Object ▸ Transform ▸ Move. Pure functions, tested in tests/learn-coach.test.mjs.

const MODIFIERS = ['Ctrl', 'Alt', 'Shift'];

const CODE_NAMES = {
  NumpadDecimal: 'Numpad Period',
  NumpadEnter: 'Enter',
  NumpadAdd: 'Numpad +',
  NumpadSubtract: 'Numpad -',
  Space: 'Space',
  Tab: 'Tab',
  Home: 'Home',
  Enter: 'Enter',
  Escape: 'Esc',
  Backspace: 'Backspace',
  Delete: 'Delete',
  F2: 'F2',
};

/** Blender's name for the key of a KeyboardEvent-like object ({ code, key, ctrlKey… }), or null. */
export function keyName(event) {
  const { code = '', key = '' } = event;
  if (/^Numpad\d$/.test(code)) return `Numpad ${code.slice(6)}`;
  if (CODE_NAMES[code]) return CODE_NAMES[code];
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit\d$/.test(code)) return code.slice(5);
  if (code === 'Minus') return '-';
  if (code === 'Period') return '.';
  if (key.length === 1) return key.toUpperCase();
  return null;
}

/** The pressed combination as Blender writes it: ['Shift', 'D'], ['Numpad 1']. */
export function comboOf(event) {
  const name = keyName(event);
  if (!name || MODIFIERS.includes(name)) return null;
  const mods = [event.ctrlKey || event.metaKey ? 'Ctrl' : null, event.altKey ? 'Alt' : null, event.shiftKey ? 'Shift' : null].filter(Boolean);
  return [...mods, name];
}

export const comboText = keys => keys.join(' ');

/**
 * Every shortcut the 3D Viewport answers in a mode: header menus that open (Shift A), operator
 * items in the menus under them (first one wins, as in the menu order), select modes (1 2 3) in
 * Edit Mode, Tab for Edit Mode, Ctrl Tab for the mode menu and O for Proportional Editing.
 */
export function buildKeymap(ui, mode) {
  const view3d = ui.view3d;
  const map = new Map();
  const add = (keys, action) => {
    const text = comboText(keys);
    if (!map.has(text)) map.set(text, action);
  };
  const headers = view3d.header[mode] ?? [];
  for (const entry of headers) if (entry.shortcut) add(entry.shortcut.keys, { type: 'open', id: entry.id, label: entry.label });
  const seen = new Set();
  const walk = (menuKey, path) => {
    if (seen.has(menuKey)) return;
    seen.add(menuKey);
    for (const item of view3d.menus[menuKey]?.items ?? []) {
      if (item.kind === 'menu' && item.menu) walk(item.menu, [...path, item.id]);
      else if (item.kind === 'operator' && item.shortcut) {
        add(item.shortcut.keys, { type: 'item', id: item.id, label: item.label, operator: item.operator ?? null, path: [...path, item.id] });
      }
    }
  };
  for (const entry of headers) walk(entry.menu, [entry.id]);
  if (mode === 'EDIT') for (const item of view3d.selectModes) add(item.shortcut.keys, { type: 'selectMode', value: item.value, label: `${item.label} select` });
  add(['Tab'], { type: 'toggleEdit', label: 'Edit Mode toggle' });
  add(['Ctrl', 'Tab'], { type: 'modeMenu', label: 'Mode menu' });
  if (view3d.proportional?.shortcut) add(view3d.proportional.shortcut.keys, { type: 'proportional', label: view3d.proportional.label });
  return map;
}

// The modal transforms a key starts, with the Adjust Last Operation fields their typed number sets.
const MODAL = {
  'transform.translate': { label: 'Move', field: axis => `redo.transform.translate.value.${axis}`, needsAxis: true },
  'object.duplicate_move': { label: 'Duplicate', field: axis => `redo.object.duplicate_move.TRANSFORM_OT_translate.value.${axis}`, needsAxis: true },
  'transform.resize': { label: 'Scale', field: axis => `redo.transform.resize.value.${axis}`, uniform: true },
  'transform.rotate': { label: 'Rotate', field: () => 'redo.transform.rotate.value', axisField: 'redo.transform.rotate.orient_axis' },
};

export const modalOf = operator => MODAL[operator] ?? null;

/**
 * Feeds one key to a modal transform (G, then Z, then 0.5, then Enter). Returns the next modal state,
 * or { done: values } on Enter, or { cancel: true } on Esc. `values` maps redo field ids to numbers.
 */
export function modalKey(modal, name) {
  const spec = MODAL[modal.operator];
  if (name === 'Esc') return { cancel: true };
  if (['X', 'Y', 'Z'].includes(name)) return { ...modal, axis: name.toLowerCase() };
  if (/^(Numpad )?\d$/.test(name)) return { ...modal, text: modal.text + name.slice(-1) };
  if (name === '.' || name === 'Numpad Period') return modal.text.includes('.') ? modal : { ...modal, text: `${modal.text || '0'}.` };
  if (name === '-' || name === 'Numpad -') return { ...modal, text: modal.text.startsWith('-') ? modal.text.slice(1) : `-${modal.text}` };
  if (name === 'Backspace') return { ...modal, text: modal.text.slice(0, -1) };
  if (name !== 'Enter') return modal;
  const number = Number(modal.text);
  if (!modal.text || !Number.isFinite(number)) return { ...modal, error: 'Type a number first' };
  if (spec.needsAxis && !modal.axis) return { ...modal, error: 'Press X, Y or Z to pick an axis' };
  const values = {};
  if (spec.axisField) {
    values[spec.field()] = number;
    values[spec.axisField] = (modal.axis ?? 'z').toUpperCase();
  } else if (spec.uniform && !modal.axis) {
    for (const axis of ['x', 'y', 'z']) values[spec.field(axis)] = number;
  } else {
    for (const axis of ['x', 'y', 'z']) values[spec.field(axis)] = axis === modal.axis ? number : spec.uniform ? 1 : 0;
  }
  return { done: values };
}

/** The status line of a running modal: "Move · Z · 0.5". */
export function modalText(modal) {
  const spec = MODAL[modal.operator];
  return [spec.label, modal.axis ? `along ${modal.axis.toUpperCase()}` : null, modal.text || 'type a number'].filter(Boolean).join(' · ');
}
