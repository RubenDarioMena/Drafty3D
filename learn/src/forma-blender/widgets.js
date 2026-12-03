// Blender-style property widgets: number fields (drag to scrub, click to type, arrows on hover),
// vector columns ("Location X / Y / Z"), checkboxes, dropdowns, text fields and collapsible panels.
import { el, iconEl, openMenu, setTip } from './ui.js';

const RAD = Math.PI / 180;
const panelState = new Map(); // panel key → open?

export function formatValue(value, { unit = 'NONE', precision = 3 } = {}) {
  if (unit === 'ROTATION') return `${trim((value / RAD).toFixed(Math.max(0, precision - 2)))}°`;
  if (unit === 'LENGTH') return `${trim(value.toFixed(precision))} m`;
  if (unit === 'PERCENT') return `${trim(value.toFixed(1))}%`;
  if (unit === 'INT') return String(Math.round(value));
  return value.toFixed(precision);
}
const trim = text => (text.includes('.') ? text.replace(/0+$/, '').replace(/\.$/, '') : text) || '0';

/**
 * Number field. `onChange(value, phase)` with phase 'drag' (while scrubbing), 'end' (scrub
 * released) or 'commit' (typed or arrow click). Values are in engine units (radians for ROTATION).
 */
export function numField({ value = 0, unit = 'NONE', step, precision = 3, min = -Infinity, max = Infinity, onChange, disabled, label, slider }) {
  const stepSize = step ?? (unit === 'ROTATION' ? RAD : unit === 'INT' ? 1 : 0.01);
  let current = Number(value) || 0;
  const node = el('div', { className: `bl-num${slider ? ' is-slider' : ''}${disabled ? ' is-disabled' : ''}` });
  const left = el('button', { type: 'button', className: 'bl-num-arrow is-left', tabIndex: -1, disabled: Boolean(disabled), attrs: { 'aria-label': 'Decrease' } });
  const right = el('button', { type: 'button', className: 'bl-num-arrow is-right', tabIndex: -1, disabled: Boolean(disabled), attrs: { 'aria-label': 'Increase' } });
  left.innerHTML = '‹'; right.innerHTML = '›';
  const text = el('span', { className: 'bl-num-text' });
  const input = el('input', { className: 'bl-num-input', type: 'text', hidden: true, disabled: Boolean(disabled), spellcheck: false, autocomplete: 'off' });
  if (label) input.setAttribute('aria-label', label);
  const fill = el('span', { className: 'bl-num-fill' });
  node.append(fill, left, text, right, input);
  const clamp = v => Math.min(max, Math.max(min, unit === 'INT' ? Math.round(v) : v));
  const show = () => {
    text.textContent = formatValue(current, { unit, precision });
    if (slider && Number.isFinite(min) && Number.isFinite(max)) fill.style.width = `${((current - min) / (max - min)) * 100}%`;
  };
  const set = (v, phase) => { const next = clamp(v); if (next === current && phase !== 'end') return; current = next; show(); onChange?.(current, phase); };
  show();
  node.update = v => { if (!node.contains(document.activeElement) && !drag) { current = Number(v) || 0; show(); } };

  left.addEventListener('click', event => { event.stopPropagation(); set(current - stepSize * (event.ctrlKey ? 10 : event.shiftKey ? 0.1 : 1), 'commit'); });
  right.addEventListener('click', event => { event.stopPropagation(); set(current + stepSize * (event.ctrlKey ? 10 : event.shiftKey ? 0.1 : 1), 'commit'); });

  let drag = null;
  node.addEventListener('pointerdown', event => {
    if (disabled || event.button !== 0 || event.target.closest('.bl-num-arrow') || !input.hidden) return;
    event.preventDefault();
    node.setPointerCapture(event.pointerId);
    drag = { x: event.clientX, start: current, moved: false, last: event.clientX };
  });
  node.addEventListener('pointermove', event => {
    if (!drag) return;
    if (!drag.moved && Math.abs(event.clientX - drag.x) < 3) return;
    if (!drag.moved) { drag.moved = true; node.classList.add('is-dragging'); }
    const pixels = event.clientX - drag.x;
    const scale = event.shiftKey ? 0.1 : 1;
    const perPixel = unit === 'INT' ? 1 / 12 : stepSize / 2.5;
    set(drag.start + pixels * perPixel * scale, 'drag');
  });
  const finish = () => {
    if (!drag) return;
    const { moved } = drag;
    drag = null;
    node.classList.remove('is-dragging');
    if (moved) { onChange?.(current, 'end'); return; }
    // Click without drag: edit the value as text, like Blender.
    input.hidden = false;
    text.hidden = true;
    input.value = unit === 'ROTATION' ? trim((current / RAD).toFixed(4)) : trim(current.toFixed(5));
    input.focus();
    input.select();
  };
  node.addEventListener('pointerup', finish);
  node.addEventListener('pointercancel', () => { drag = null; node.classList.remove('is-dragging'); });
  const closeEdit = commit => {
    if (input.hidden) return;
    const parsed = Number.parseFloat(input.value.replace(',', '.'));
    input.hidden = true;
    text.hidden = false;
    if (commit && Number.isFinite(parsed)) set(unit === 'ROTATION' ? parsed * RAD : parsed, 'commit');
    else show();
  };
  input.addEventListener('keydown', event => {
    event.stopPropagation();
    if (event.key === 'Enter') closeEdit(true);
    else if (event.key === 'Escape') closeEdit(false);
  });
  input.addEventListener('blur', () => closeEdit(true));
  return node;
}

/** Blender's column of "Location X / Y / Z" fields with lock and keyframe decorators. */
export function vectorRows(label, values, opts) {
  const axes = opts.axes ?? ['X', 'Y', 'Z'];
  const fields = [];
  const rows = axes.map((axis, index) => {
    const field = numField({ ...opts, value: values[index], label: `${label} ${axis}`, onChange: (v, phase) => opts.onChange(index, v, phase) });
    fields.push(field);
    return el('div', { className: 'bl-prop' + (index === 0 ? '' : ' is-joined') }, [
      el('span', { className: 'bl-prop-label', textContent: index === 0 ? `${label} ${axis}` : axis }),
      field,
      opts.decorators === false ? null : el('span', { className: 'bl-decorators' }, [iconEl('lock', 'bl-icon bl-deco'), iconEl('dot', 'bl-icon bl-deco')]),
    ]);
  });
  const group = el('div', { className: 'bl-vector' }, rows);
  group.update = next => fields.forEach((field, index) => field.update(next[index]));
  return group;
}

export function propRow(label, control, { decorators = false } = {}) {
  return el('div', { className: 'bl-prop' }, [el('span', { className: 'bl-prop-label', textContent: label }), control,
    decorators ? el('span', { className: 'bl-decorators' }, [iconEl('dot', 'bl-icon bl-deco')]) : null]);
}

export function checkbox(label, checked, onChange, { disabled, tip } = {}) {
  const box = el('input', { type: 'checkbox', checked: Boolean(checked), disabled: Boolean(disabled) });
  box.addEventListener('change', () => onChange?.(box.checked));
  const node = el('label', { className: `bl-check${disabled ? ' is-disabled' : ''}` }, [box, el('span', { className: 'bl-check-box' }), el('span', { textContent: label })]);
  if (tip) setTip(node, tip);
  return node;
}

/** Dropdown button showing the current item; opens a Blender popup menu. */
export function dropdown(value, items, onChange, { disabled, icon, tip, className = '' } = {}) {
  const current = items.find(item => item.id === value);
  const node = el('button', { type: 'button', className: `bl-dropdown ${className}`.trim(), disabled: Boolean(disabled) }, [
    icon ? iconEl(icon) : null,
    el('span', { className: 'bl-dropdown-label', textContent: current?.label ?? String(value ?? '') }),
    iconEl('dropdown', 'bl-icon bl-caret'),
  ]);
  if (tip) setTip(node, tip);
  node.addEventListener('click', () => openMenu(items.map(item => ({ label: item.label, icon: item.icon, disabled: item.disabled, tip: item.tip,
    action: () => onChange?.(item.id) })), node));
  return node;
}

export function textField(value, onCommit, { disabled, icon, placeholder } = {}) {
  const input = el('input', { type: 'text', className: 'bl-text', value: value ?? '', disabled: Boolean(disabled), placeholder: placeholder ?? '', spellcheck: false });
  input.addEventListener('keydown', event => { event.stopPropagation(); if (event.key === 'Enter') input.blur(); if (event.key === 'Escape') { input.value = value ?? ''; input.blur(); } });
  input.addEventListener('change', () => onCommit?.(input.value));
  return icon ? el('div', { className: 'bl-text-wrap' }, [iconEl(icon), input]) : input;
}

/** Collapsible panel with Blender's header (chevron, title, drag grip). */
export function panel(key, title, content, { open = true, headerExtra, className = '' } = {}) {
  if (!panelState.has(key)) panelState.set(key, open);
  const isOpen = panelState.get(key);
  const head = el('button', { type: 'button', className: 'bl-panel-head', attrs: { 'aria-expanded': String(isOpen) } }, [
    iconEl('chevronDown', 'bl-icon bl-panel-chevron'),
    el('span', { className: 'bl-panel-title', textContent: title }),
    headerExtra ?? null,
    iconEl('dragGrip', 'bl-icon bl-panel-grip'),
  ]);
  const body = el('div', { className: 'bl-panel-body', hidden: !isOpen });
  const node = el('section', { className: `bl-panel ${className}`.trim() }, [head, body]);
  const fill = () => { if (!body.childNodes.length) body.append(...[].concat(typeof content === 'function' ? content() : content).filter(Boolean)); };
  if (isOpen) fill();
  head.addEventListener('click', event => {
    if (event.target.closest('.bl-panel-extra')) return;
    const next = !panelState.get(key);
    panelState.set(key, next);
    head.setAttribute('aria-expanded', String(next));
    body.hidden = !next;
    if (next) fill();
  });
  return node;
}

export const note = text => el('p', { className: 'bl-note', textContent: text });
