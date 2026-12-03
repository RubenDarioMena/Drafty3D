// Builds parameter controls from the engine's command descriptors (contract §5), without
// knowing the operator. The same builder draws "Adjust Last Operation" and modifier panels.

const RAD = Math.PI / 180;
const AXES = ['X', 'Y', 'Z', 'W'];

const isAngle = p => p.subtype === 'ANGLE' || p.unit === 'ROTATION';
const isNumeric = p => p.type === 'number' || p.type === 'integer';
const toDisplay = (p, value) => (isAngle(p) ? value / RAD : value);
const fromDisplay = (p, value) => (isAngle(p) ? value * RAD : value);

function decimals(p) {
  if (p.type === 'integer') return 0;
  if (isAngle(p)) return 1;
  return Number.isInteger(p.precision) ? Math.min(Math.max(p.precision, 2), 5) : 3;
}

function stepOf(p) {
  if (p.type === 'integer') return 1;
  if (isAngle(p)) return 1;
  // Blender's RNA float step is expressed in hundredths of a unit.
  return p.step ? p.step / 100 : 0.01;
}

function clamp(p, value) {
  let result = value;
  if (Number.isFinite(p.hardMin)) result = Math.max(p.hardMin, result);
  if (Number.isFinite(p.hardMax)) result = Math.min(p.hardMax, result);
  return p.type === 'integer' ? Math.round(result) : result;
}

function unitSuffix(p) {
  if (isAngle(p)) return '°';
  if (p.subtype === 'DISTANCE' || p.unit === 'LENGTH') return ' m';
  if (p.subtype === 'PERCENTAGE') return ' %';
  return '';
}

/** Parameter id `MESH_OT_extrude_region.use_normal_flip` → group "Extrude Region". */
export function groupLabel(id) {
  const dot = id.lastIndexOf('.');
  if (dot < 0) return '';
  return id.slice(0, dot).replace(/^[A-Z]+_OT_/, '').split('_')
    .map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(' ');
}

const el = (tag, props = {}, children = []) => {
  const node = Object.assign(document.createElement(tag), props);
  for (const child of [].concat(children)) if (child != null) node.append(child);
  return node;
};

let uid = 0;

/**
 * Number field: drag horizontally to scrub, tap to type, −/+ to step.
 * `emit(value)` receives values in engine units.
 */
function numberField(p, value, emit, { compact = false, label } = {}) {
  const id = `fx-p${++uid}`;
  const step = stepOf(p), digits = decimals(p);
  let current = Number(value ?? p.default ?? 0);
  const input = el('input', { id, type: 'text', inputMode: p.type === 'integer' ? 'numeric' : 'decimal',
    className: 'fx-num-input', autocomplete: 'off', spellcheck: false });
  const show = () => { input.value = toDisplay(p, current).toFixed(digits) + unitSuffix(p); };
  const commit = next => {
    const clamped = clamp(p, next);
    if (clamped === current) { show(); return; }
    current = clamped; show(); emit(current);
  };
  show();

  // Scrub: pointer drag over the field. A short press without movement focuses it for typing.
  let drag = null, frame = 0, pending = null;
  input.addEventListener('pointerdown', event => {
    if (document.activeElement === input) return;
    event.preventDefault();
    drag = { x: event.clientX, start: current, moved: false };
    input.setPointerCapture(event.pointerId);
  });
  input.addEventListener('pointermove', event => {
    if (!drag) return;
    const dx = event.clientX - drag.x;
    if (!drag.moved && Math.abs(dx) < 6) return;
    drag.moved = true;
    input.classList.add('is-scrubbing');
    const pixelsPerStep = p.type === 'integer' ? 16 : 4;
    pending = clamp(p, drag.start + fromDisplay(p, Math.round(dx / pixelsPerStep) * step));
    current = pending; show();
    if (!frame) frame = requestAnimationFrame(() => { frame = 0; if (pending != null) emit(pending); pending = null; });
  });
  const end = () => {
    if (!drag) return;
    const tapped = !drag.moved;
    drag = null;
    input.classList.remove('is-scrubbing');
    if (tapped) { input.value = toDisplay(p, current).toFixed(digits); input.focus(); input.select(); }
  };
  input.addEventListener('pointerup', end);
  input.addEventListener('pointercancel', end);
  input.addEventListener('keydown', event => { if (event.key === 'Enter') input.blur(); });
  input.addEventListener('blur', () => {
    const parsed = Number.parseFloat(input.value.replace(',', '.'));
    if (Number.isFinite(parsed)) commit(fromDisplay(p, parsed)); else show();
  });

  if (compact) return el('div', { className: 'fx-num fx-num-compact' }, [
    el('span', { className: 'fx-num-axis', textContent: label ?? '' }), input]);
  const minus = el('button', { type: 'button', className: 'fx-step', textContent: '−', ariaLabel: `Decrease ${p.label}` });
  const plus = el('button', { type: 'button', className: 'fx-step', textContent: '+', ariaLabel: `Increase ${p.label}` });
  minus.addEventListener('click', () => commit(current - fromDisplay(p, step)));
  plus.addEventListener('click', () => commit(current + fromDisplay(p, step)));
  return Object.assign(el('div', { className: 'fx-num' }, [minus, input, plus]), { inputId: id });
}

function fieldRow(p, control, labelFor) {
  const group = groupLabel(p.id);
  return el('div', { className: 'fx-field' }, [
    el('label', { className: 'fx-field-label', htmlFor: labelFor ?? '' }, [
      p.label, group ? el('span', { className: 'fx-field-group', textContent: ` · ${group}` }) : null]),
    control,
  ]);
}

function control(p, value, emit) {
  // A vector parameter can also take a single number (forma.modal_transform's value after R).
  if (p.type === 'vector' && typeof value === 'number' && (p.variants ?? []).includes('number')) {
    p = { ...p, type: 'number', size: undefined, default: 0 };
  }
  if (isNumeric(p)) {
    const field = numberField(p, value, emit);
    return fieldRow(p, field, field.inputId);
  }
  if (p.type === 'boolean') {
    const box = el('input', { type: 'checkbox', checked: Boolean(value) });
    box.addEventListener('change', () => emit(box.checked));
    const group = groupLabel(p.id);
    return el('label', { className: 'fx-check' }, [box, el('span', {}, [p.label,
      group ? el('span', { className: 'fx-field-group', textContent: ` · ${group}` }) : null])]);
  }
  if (p.type === 'enum') {
    const id = `fx-p${++uid}`;
    const select = el('select', { id, className: 'fx-select' },
      (p.enumItems ?? []).map(item => el('option', { value: item.id, textContent: item.label || item.id, selected: item.id === value })));
    select.addEventListener('change', () => emit(select.value));
    return fieldRow(p, select, id);
  }
  if (p.type === 'enum-flag') {
    const chosen = new Set(value ?? []);
    const chips = (p.enumItems ?? []).map(item => {
      const chip = el('button', { type: 'button', className: 'fx-chip', textContent: item.label || item.id });
      chip.setAttribute('aria-pressed', String(chosen.has(item.id)));
      chip.addEventListener('click', () => {
        if (chosen.has(item.id)) chosen.delete(item.id); else chosen.add(item.id);
        chip.setAttribute('aria-pressed', String(chosen.has(item.id)));
        emit([...chosen]);
      });
      return chip;
    });
    return fieldRow(p, el('div', { className: 'fx-chips', role: 'group' }, chips));
  }
  if (p.type === 'vector') {
    const values = [...(value ?? p.default ?? [])];
    const size = p.size ?? values.length;
    if (p.elementType === 'boolean') {
      const chips = Array.from({ length: size }, (_, index) => {
        const chip = el('button', { type: 'button', className: 'fx-chip fx-chip-axis', textContent: AXES[index] ?? index });
        chip.setAttribute('aria-pressed', String(Boolean(values[index])));
        chip.addEventListener('click', () => {
          values[index] = !values[index];
          chip.setAttribute('aria-pressed', String(values[index]));
          emit([...values]);
        });
        return chip;
      });
      return fieldRow(p, el('div', { className: 'fx-chips', role: 'group' }, chips));
    }
    const element = { ...p, type: p.elementType === 'integer' ? 'integer' : 'number' };
    const fields = Array.from({ length: size }, (_, index) => numberField(element, values[index] ?? 0, next => {
      values[index] = next; emit([...values]);
    }, { compact: true, label: p.subtype === 'COLOR' ? 'RGBA'[index] : AXES[index] }));
    return fieldRow(p, el('div', { className: 'fx-vector' }, fields));
  }
  if (p.type === 'string') {
    const id = `fx-p${++uid}`;
    const input = el('input', { id, type: 'text', className: 'fx-text', value: value ?? '' });
    input.addEventListener('change', () => emit(input.value));
    return fieldRow(p, input, id);
  }
  return null;
}

const leaf = id => id.slice(id.lastIndexOf('.') + 1);
// The amount people adjust most goes first; proportional-editing options last. Everything else
// keeps Blender's RNA order, which survives in the key order of `lastCommand.params`
// (describeCommand() lists parameters alphabetically).
function rank(p) {
  const name = leaf(p.id);
  if (/proportional/.test(name)) return 2;
  if (isNumeric(p) && (name === 'value' || p.subtype === 'DISTANCE')) return 0;
  return 1;
}

/** Controls for every visible parameter. `onChange(paramId, value)` gets engine units. */
export function paramControls(params, values, onChange) {
  const fragment = document.createDocumentFragment();
  const order = new Map(Object.keys(values ?? {}).map((id, index) => [id, index]));
  const position = (p, index) => order.get(p.id) ?? 1000 + index;
  const shown = params.filter(p => !p.hidden).map((p, index) => ({ p, index: position(p, index) }))
    .sort((a, b) => rank(a.p) - rank(b.p) || a.index - b.index);
  for (const { p } of shown) {
    const node = control(p, values?.[p.id], value => onChange(p.id, value));
    if (node) fragment.append(node);
  }
  return fragment;
}

const INTEGER_NAMES = /(^|_)(levels|count|segments|iterations|steps|resolution|seed|render_levels|quality|subdivisions)$/;

/**
 * Descriptor-like objects for a modifier's stored properties. The engine has no modifier
 * descriptors yet (gap C2), so types are inferred from the stored values.
 */
export function modifierDescriptors(properties) {
  return Object.entries(properties).flatMap(([id, value]) => {
    const label = id.replace(/^use_/, '').split('_').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
    const base = { id, label, hidden: false, subtype: null, unit: 'NONE', hardMin: null, hardMax: null, step: null, precision: null };
    if (typeof value === 'boolean') return [{ ...base, type: 'boolean' }];
    if (typeof value === 'number') return [{ ...base, type: Number.isInteger(value) && INTEGER_NAMES.test(id) ? 'integer' : 'number' }];
    if (Array.isArray(value) && value.length <= 4 && value.every(v => typeof v === 'number'))
      return [{ ...base, type: 'vector', size: value.length, elementType: 'number' }];
    if (Array.isArray(value) && value.length <= 4 && value.every(v => typeof v === 'boolean'))
      return [{ ...base, type: 'vector', size: value.length, elementType: 'boolean' }];
    return [];
  });
}
