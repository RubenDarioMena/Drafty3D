// What the Forma engine runs for one recorded lesson step.
//
// A recorded step says what the person did in Blender (a menu entry, a value in Adjust Last
// Operation, a tap on a face, a modifier field…) and the state Blender reached. `stepPlan` turns
// it into engine commands plus the UI-only parts (camera, open panel, Sculpt Mode) that Forma
// does not model. Selections are recorded with Blender's element indices; they are matched to the
// engine's elements by position, through the Edit Mode cages Blender recorded.

import { editSnapshots, toLocal, toWorld } from './scene.js';

const AXIS = { x: 0, y: 1, z: 2 };

/** Flattens nested operator props ({ TRANSFORM_OT_translate: { value } }) into dotted keys. */
function flatten(props, prefix = '', into = {}) {
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value && typeof value === 'object' && !Array.isArray(value)) flatten(value, `${prefix}${key}.`, into);
    else into[`${prefix}${key}`] = value;
  }
  return into;
}

/**
 * Engine params from recorded redo values ("redo.<operator>.<prop>[.x|.y|.z]"): the prefix goes
 * and vector components are grouped back into arrays. Fields Blender's panel shows in degrees
 * (`degrees`, a set of redo ids) are recorded in degrees and go back to radians.
 */
export function redoParams(operator, values = {}, degrees = new Set()) {
  const prefix = `redo.${operator}.`;
  const params = {};
  for (let [key, value] of Object.entries(values ?? {})) {
    if (!key.startsWith(prefix)) continue;
    if (degrees.has(key) && typeof value === 'number') value *= Math.PI / 180;
    const name = key.slice(prefix.length);
    const match = /^(.*)\.([xyz])$/.exec(name);
    if (match) (params[match[1]] ??= [0, 0, 0])[AXIS[match[2]]] = value;
    else params[name] = value;
  }
  return params;
}

/**
 * What the course needs from blender-ui.json: every 3D Viewport menu entry by id, the menus by
 * id, and the Adjust Last Operation fields shown in degrees.
 */
export function menuIndex(ui) {
  const menus = ui?.view3d?.menus ?? {};
  const items = new Map(), byId = new Map(), degrees = new Set();
  for (const operator of Object.values(ui?.view3d?.operators ?? {})) {
    for (const section of operator.sections ?? []) for (const field of section.fields ?? []) {
      if (field.unit === '°') degrees.add(field.id);
    }
  }
  const walk = menu => {
    for (const item of menu.items ?? []) {
      if (item.id) items.set(item.id, item);
      if (item.items) walk(item);
    }
  };
  for (const menu of Object.values(menus)) { byId.set(menu.id, menu); walk(menu); }
  return { items, menus: byId, degrees };
}

/** The labels of a recorded menu path, e.g. ['Face', 'Extrude Faces']. */
export function menuLabels(index, path = []) {
  return path.map(id => index.menus.get(id)?.label ?? index.items.get(id)?.label ?? null);
}

/**
 * Params the engine reads under another name than its descriptor lists. Forma's
 * object.duplicate_move describes Blender's TRANSFORM_OT_translate.value but moves the copies by
 * `value` (gap noted in docs/learn/forma-course.md).
 */
export const PARAM_ALIASES = {
  'object.duplicate_move': { 'TRANSFORM_OT_translate.value': 'value' },
};

/**
 * Only the params the command declares, so recorded Blender-only props never reach the engine.
 * Vectors go by component where the command declares components (macro operators read those).
 */
function known(engine, id, params) {
  let described;
  try { described = engine.describeCommand(id); } catch { return params; }
  const ids = new Set((described.params ?? []).map(p => p.id));
  const out = {};
  const aliases = PARAM_ALIASES[id] ?? {};
  for (const [key, value] of Object.entries(params)) {
    if (aliases[key]) out[aliases[key]] = value;
    else if (Array.isArray(value) && value.length === 3 && ids.has(`${key}.x`) && key.includes('_OT_')) {
      ['x', 'y', 'z'].forEach((axis, i) => { out[`${key}.${axis}`] = value[i]; });
    } else if (ids.has(key)) out[key] = value;
  }
  return out;
}

const VIEW_OPERATORS = new Set(['view3d.view_axis', 'view3d.view_all']);
/** Menu entries that arm a modal tool; the next recorded step (loop_cut, knife) performs it. */
const MODAL_OPERATORS = new Set(['mesh.loopcut_slide', 'mesh.knife_tool']);

const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

function pointToSegment(p, a, b) {
  const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const length = ab[0] * ab[0] + ab[1] * ab[1] + ab[2] * ab[2] || 1;
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * ab[0] + (p[1] - a[1]) * ab[1] + (p[2] - a[2]) * ab[2]) / length));
  return distance(p, [a[0] + ab[0] * t, a[1] + ab[1] * t, a[2] + ab[2] * t]);
}

/** The engine's object as { name, transform, mesh } with world-space vertices. */
export function engineObject(engine, name) {
  const object = engine.document.objects.find(o => o.name === name);
  if (!object) return null;
  const transform = { location: object.location, rotation: object.rotation, scale: object.scale };
  const world = object.mesh.verts.map(v => toWorld(v, transform));
  return { object, transform, world };
}

/** The Edit Mode cage Blender recorded that is current at a step (the latest at or before it). */
export function cageAt(timeline, index, cages = editSnapshots(timeline)) {
  let found = null;
  for (const cage of cages) if (cage.index <= index) found = cage;
  return found?.edit ?? null;
}

const key = list => [...list].sort((a, b) => a - b).join(',');

/**
 * Engine element indices for Blender element indices, matched by position: Blender's recorded
 * cage (world space) against the engine's current mesh of the same object.
 */
export function matchElements(cage, target, tolerance = 5e-3) {
  const verts = cage.verts.map(point => {
    let best = -1, d = tolerance;
    target.world.forEach((candidate, index) => {
      const e = distance(point, candidate);
      if (e <= d) { d = e; best = index; }
    });
    return best;
  });
  const mesh = target.object.mesh;
  const edgeByKey = new Map(mesh.edges.map((edge, index) => [key(edge), index]));
  const faceByKey = new Map(mesh.faces.map((face, index) => [key(face), index]));
  const mapped = list => list.map(i => verts[i]);
  const edges = cage.edges.map(edge => edgeByKey.get(key(mapped(edge))) ?? -1);
  const faces = cage.faces.map(face => faceByKey.get(key(mapped(face))) ?? -1);
  return { verts, edges, faces };
}

/** forma.select for the Edit Mode selection Blender recorded after a step. */
export function editSelection(engine, timeline, index, step) {
  const after = step.after;
  const cage = cageAt(timeline, index);
  const name = after.scene?.active ?? cage?.object;
  const target = engineObject(engine, cage?.object ?? name);
  if (!cage || !target) throw new Error(`No recorded cage to match the selection of step ${index}`);
  const map = matchElements(cage, target);
  const mode = after.selectMode?.[0] ?? 'VERT';
  const domain = mode === 'FACE' ? 'faces' : mode === 'EDGE' ? 'edges' : 'verts';
  const ids = (after.selection?.[domain] ?? []).map(i => map[domain][i]);
  if (ids.some(i => i === undefined || i < 0)) throw new Error(`Step ${index}: a selected ${domain.slice(0, -1)} has no engine match`);
  return { id: 'forma.select', params: { domain: mode, ids, operation: 'SET' } };
}

/** forma.select for the Object Mode selection Blender recorded after a step. */
function objectSelection(scene) {
  const selected = scene?.selected ?? [];
  if (!selected.length) return { id: 'object.select_all', params: { action: 'DESELECT' } };
  return { id: 'forma.select', params: { domain: 'OBJECT', ids: selected, operation: 'SET', active: scene.active ?? selected[0] } };
}

function loopCut(engine, timeline, index, step, degrees) {
  const cage = cageAt(timeline, index);
  const target = engineObject(engine, cage?.object ?? step.after?.scene?.active);
  let best = -1, d = Infinity;
  target.object.mesh.edges.forEach(([a, b], edge) => {
    const e = pointToSegment(step.value, target.world[a], target.world[b]);
    if (e < d) { d = e; best = edge; }
  });
  const params = redoParams('mesh.loopcut_slide', step.after?.redo?.values, degrees);
  return { id: 'mesh.loopcut_slide', params: { ...params, edge: best } };
}

function knife(engine, timeline, index, step, camera) {
  const cage = cageAt(timeline, index);
  const target = engineObject(engine, cage?.object ?? step.after?.scene?.active);
  // Knife points and the view are given in the mesh's own space.
  const local = point => toLocal(point, target.transform);
  const points = (step.knife?.points ?? step.value).map(local);
  // regionHeight 0: the cut goes through the recorded points exactly. Blender rounded its clicks
  // to the pixels of a viewport we do not know, so its cut sits within ~2 mm of these points.
  const view = { position: local(camera.position), target: local(camera.target), fov: camera.fov, regionHeight: 0 };
  return { id: 'mesh.knife_tool', params: { points, view, confirmed: true } };
}

/**
 * Extrude Region and Move as the Blender-like UI runs it (E): the extrusion, then a modal move.
 * Forma's mesh.extrude_region_move takes its offset in object space and ignores
 * TRANSFORM_OT_translate.orient_type; forma.modal_transform honours Normal orientation.
 */
function extrudeCommands(engine, params) {
  const move = transformMove(params, 'TRANSFORM_OT_translate.');
  const region = Object.fromEntries(Object.entries(params).filter(([key]) => key.startsWith('MESH_OT_extrude_region.')));
  return [
    { id: 'mesh.extrude_region_move', params: known(engine, 'mesh.extrude_region_move', { ...region, 'TRANSFORM_OT_translate.value': [0, 0, 0] }) },
    { id: 'forma.modal_transform', params: move },
  ];
}

/** forma.modal_transform params for a recorded translate (optionally under a macro prefix). */
function transformMove(params, prefix = '') {
  const value = params[`${prefix}value`] ?? [0, 0, 0];
  const constraint = value.map(v => v !== 0);
  const single = constraint.filter(Boolean).length === 1 ? 'XYZ'[constraint.indexOf(true)] : null;
  const out = { kind: 'G', value: [...value], orient_type: params[`${prefix}orient_type`] ?? 'GLOBAL' };
  if (single) Object.assign(out, { axis: single, constraint_axis: constraint });
  for (const key of ['use_proportional_edit', 'proportional_size', 'proportional_edit_falloff', 'use_proportional_connected']) {
    if (`${prefix}${key}` in params) out[key] = params[`${prefix}${key}`];
  }
  return out;
}

/** The engine's name for the active object's modifier of a type (move and copy look up names only). */
function modifierName(engine, type) {
  const object = engine.document.objects.find(o => o.name === engine.snapshot().active);
  return (object?.modifiers ?? []).find(m => m.type === type)?.name ?? type;
}

/** The modifier field a course id names: 'modifier.bevel.amount' → 'amount'. */
const modifierProperty = id => id.split('.').slice(2).join('.');

/**
 * The plan for step `index` of a lesson, given the engine as it stands before the step.
 * Returns { commands: [{ id, params }], redo, ui } where `redo` (if any) is applied with
 * engine.redoLast and `ui` describes what only the interface shows:
 *   { camera }             – the step's recorded camera (always present when recorded)
 *   { view: 'FRONT'|'ALL'} – a viewpoint menu entry
 *   { menu: [labels] }     – the menu path to point at
 *   { modal: operator }    – a modal tool armed from a menu
 *   { sculpt: true|false } – entering or leaving Sculpt Mode (not in Forma)
 *   { panel: 'modifier' }  – a Properties tab
 *   { proportional: bool } – the header toggle
 */
export function stepPlan(engine, timeline, index, { menus = null, camera = null } = {}) {
  const step = timeline.steps[index];
  const ui = { camera: step.camera ?? null };
  const commands = [];
  let redo = null;
  const after = step.after;
  const values = after?.redo?.values;
  const degrees = menus?.degrees;

  switch (step.action) {
    case 'orbit': case 'zoom': case 'pan':
      ui.navigate = step.action;
      break;
    case 'menu': {
      const item = menus?.items.get(step.id);
      if (menus) ui.menu = menuLabels(menus, step.path);
      if (VIEW_OPERATORS.has(step.operator) || VIEW_OPERATORS.has(item?.operator)) {
        ui.view = (item?.operator ?? step.operator) === 'view3d.view_all' ? 'ALL' : item?.props?.type ?? null;
        break;
      }
      if (MODAL_OPERATORS.has(step.operator)) { ui.modal = step.operator; break; }
      const props = item?.operator === step.operator ? flatten(item.props) : {};
      const params = { ...props, ...redoParams(step.operator, values, degrees) };
      if (step.operator === 'mesh.extrude_region_move') commands.push(...extrudeCommands(engine, params));
      else commands.push({ id: step.operator, params: known(engine, step.operator, params) });
      break;
    }
    case 'redo_value': {
      const params = redoParams(step.operator, values, degrees);
      redo = step.operator === 'mesh.extrude_region_move' ? transformMove(params, 'TRANSFORM_OT_translate.')
        : known(engine, step.operator, params);
      break;
    }
    case 'tap': case 'outliner_select':
      commands.push(after?.mode === 'EDIT' ? editSelection(engine, timeline, index, step) : objectSelection(after?.scene));
      break;
    case 'rename':
      commands.push({ id: 'object.rename', params: { object: step.target, name: step.value } });
      break;
    case 'outliner_hide': {
      const isCollection = (after?.scene?.collections ?? []).some(c => c.name === step.value);
      if (isCollection) commands.push({ id: 'outliner.collection_hide', params: { name: step.value, hide: step.hidden } });
      else {
        commands.push({ id: 'object.select_set', params: { name: step.value } });
        commands.push({ id: step.hidden ? 'object.hide_view_set' : 'object.hide_view_clear', params: {} });
      }
      break;
    }
    case 'set_mode':
      if (step.value === 'SCULPT') { ui.sculpt = true; break; }
      ui.sculpt = false;
      if (engine.snapshot().mode !== step.value) commands.push({ id: 'object.mode_set', params: { mode: step.value } });
      break;
    case 'select_mode':
      commands.push({ id: 'mesh.select_mode', params: { type: step.value, action: 'ENABLE', use_extend: false } });
      break;
    case 'proportional':
      ui.proportional = Boolean(step.value);
      break;
    case 'loop_cut':
      commands.push(loopCut(engine, timeline, index, step, degrees));
      break;
    case 'knife':
      commands.push(knife(engine, timeline, index, step, camera ?? step.camera));
      break;
    case 'select_panel':
      ui.panel = step.id.split('.').pop();
      break;
    case 'add_modifier':
      ui.panel = 'modifier';
      commands.push({ id: 'object.modifier_add', params: { type: step.modifier } });
      break;
    case 'set_value':
      ui.panel = 'modifier';
      commands.push({ id: 'object.modifier_set_property', params: { modifier: modifierName(engine, step.modifier), property: modifierProperty(step.id), value: step.value } });
      break;
    case 'move_modifier':
      ui.panel = 'modifier';
      commands.push({ id: 'object.modifier_move_to_index', params: { modifier: modifierName(engine, step.modifier), index: step.value === 'FIRST' ? 0 : Number(step.value) } });
      break;
    case 'toggle_modifier':
      ui.panel = 'modifier';
      commands.push({ id: 'object.modifier_toggle', params: { modifier: modifierName(engine, step.modifier), show_viewport: Boolean(step.value) } });
      break;
    case 'apply_modifier':
      ui.panel = 'modifier';
      commands.push({ id: 'object.modifier_apply', params: { modifier: modifierName(engine, step.modifier) } });
      break;
    default:
      throw new Error(`Step ${index}: action "${step.action}" has no Forma plan`);
  }
  return { step, commands, redo, ui };
}

/**
 * The last command's params with new values on top. A component ("value.z") also updates the
 * stored vector ("value"), which the engine would otherwise read first.
 */
export function mergeRedo(last = {}, values = {}) {
  const merged = { ...last, ...values };
  for (const [key, value] of Object.entries(values)) {
    const match = /^(.*)\.([xyz])$/.exec(key);
    if (match && Array.isArray(merged[match[1]]) && !(match[1] in values)) {
      merged[match[1]] = [...merged[match[1]]];
      merged[match[1]][AXIS[match[2]]] = value;
    }
  }
  return merged;
}

/** Runs a plan on the engine. */
export function applyPlan(engine, plan) {
  for (const { id, params } of plan.commands) engine.execute(id, params);
  if (plan.redo) engine.redoLast(mergeRedo(engine.snapshot().history.lastCommand?.params, plan.redo));
}
