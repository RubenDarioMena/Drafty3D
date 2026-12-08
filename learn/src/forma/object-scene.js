import { Euler, Matrix3, Matrix4, Quaternion, Vector3 } from 'three';
import { available, duplicate, joinObjects, objectMatrix } from '../scene-ops.js';
import { createPythonRandom } from '../uv/python-random.js';
import { fromEdit, toEdit } from '../mesh.js';
import { ModifierStack } from '../modifiers/stack.js';

export const selected = scene => scene.objects.filter(o => scene.selected.includes(o.name));
export const active = scene => scene.objects.find(o => o.name === scene.active);
const identity = () => new Matrix4();
const degrees = x => x * 180 / Math.PI;
const f = Math.fround;

export function worldMatrix(scene, object, seen = new Set()) {
  const local = objectMatrix(object);
  if (object.delta_location || object.delta_rotation || object.delta_scale) {
    const delta = objectMatrix({ location: [0, 0, 0], rotation: object.delta_rotation ?? [0, 0, 0], scale: [1, 1, 1] });
    local.premultiply(delta).scale(new Vector3(...(object.delta_scale ?? [1, 1, 1])));
    local.setPosition(new Vector3(...object.location).add(new Vector3(...(object.delta_location ?? [0, 0, 0]))));
  }
  const parent = object.parent && scene.objects.find(o => o.name === object.parent);
  if (!parent || seen.has(parent)) return local;
  seen.add(parent);
  const result = worldMatrix(scene, parent, seen);
  if (object.parentVertices?.length) {
    const center = new Vector3();
    for (const i of object.parentVertices) center.add(new Vector3(...(parent.mesh.verts[i] ?? [0, 0, 0])));
    center.divideScalar(object.parentVertices.length);
    result.multiply(identity().makeTranslation(center));
  }
  return result.multiply(object.parentInverse ? identity().fromArray(object.parentInverse) : identity()).multiply(local);
}

function components(matrix) {
  const q = new Quaternion(), loc = new Vector3(), scale = new Vector3();
  matrix.decompose(loc, q, scale);
  const e = new Euler().setFromQuaternion(q, 'ZYX');
  return { location: loc.toArray(), rotation: [e.x, e.y, e.z].map(degrees), scale: scale.toArray() };
}

export function worldTransform(scene, o) {
  return o.parent || o.delta_location || o.delta_rotation || o.delta_scale ? components(worldMatrix(scene, o))
    : { location: o.location, rotation: o.rotation, scale: o.scale };
}

export function linkData(scene, source, target) {
  if (!source.dataId) source.dataId = available(scene.objects.map(o => ({ name: o.dataId })), source.name);
  target.dataId = source.dataId;
  target.mesh = source.mesh;
  target.materialSlots = [...source.materialSlots];
}

// Mesh edits replace immutable payloads. Publish an edited data-block to its other users
// in the same history transaction, including when a loaded project restored separate arrays.
export function syncLinkedData(before, scene) {
  const edited = new Map();
  for (const o of scene.objects) {
    if (!o.dataId) continue;
    const old = before.objects.find(x => x.name === o.name);
    if (old?.dataId === o.dataId && old.mesh !== o.mesh) edited.set(o.dataId, o);
  }
  for (const o of scene.objects) {
    const source = edited.get(o.dataId);
    if (source && source !== o) {
      o.mesh = source.mesh;
      o.materialSlots = [...source.materialSlots];
    }
  }
}

function duplicateObjects(engine, linked, delta) {
  const sources = selected(engine.state);
  engine.state = duplicate(engine.state, delta);
  const copies = selected(engine.state);
  const names = new Map(sources.map((o, i) => [o.name, copies[i].name]));
  for (const [i, copy] of copies.entries()) {
    delete copy.dataId;
    if (linked) linkData(engine.state, sources[i], copy);
    if (names.has(copy.parent)) copy.parent = names.get(copy.parent);
  }
}

export function hasEvaluatedMesh(object) {
  return Boolean(object.mesh.shapeKeys?.length || object.mesh.shape_keys?.length ||
    object.modifiers?.some(mod => mod.type !== 'PARTICLE_SYSTEM' && (mod.show_viewport ?? true)));
}

export function evaluateBooleanOperand(scene, object, base, frame, ancestors) {
  if (ancestors.has(object.name) || !hasEvaluatedMesh(object)) return base;
  const mesh = evaluatedObjectMesh(scene, object, base, frame, new Set(ancestors).add(object.name));
  mesh.transform = base.transform;
  return mesh;
}

function evaluatedObjectMesh(scene, o, base, frame, ancestors) {
  const stack = new ModifierStack(base);
  const sources = new Map(scene.objects.filter(x => x !== o).map(x => [x.name, x]));
  const targets = [...sources.values()].map(source => {
    const mesh = fromEdit(source.mesh), transform = worldTransform(scene, source);
    mesh.transform = transform;
    return { name: source.name, mesh, transform };
  });
  for (const mod of o.modifiers ?? []) {
    if (mod.type === 'PARTICLE_SYSTEM' || mod.show_viewport === false) continue;
    const operand = mod.type === 'BOOLEAN' && targets.find(target => target.name === mod.object);
    const inputs = operand ? [{ ...operand, mesh: evaluateBooleanOperand(scene, sources.get(operand.name),
      operand.mesh, frame, ancestors) }] : targets;
    stack.add(mod.type, { ...mod, targets: inputs });
  }
  return stack.evaluate({ frame, targets });
}

export function evaluated(scene, o) {
  const base = fromEdit(o.mesh);
  base.transform = worldTransform(scene, o);
  return toEdit(evaluatedObjectMesh(scene, o, base, 1, new Set([o.name])), {});
}

function align(scene, p) {
  const objects = selected(scene);
  if (!objects.length || !p.align_axis.length) return;
  const bounds = o => {
    let verts = o.modifiers?.length ? evaluated(scene, o).verts : o.mesh.verts;
    if (!verts.length) verts = [[0, 0, 0]];
    const interval = points => [0, 1, 2].map(i => points.reduce(([min, max], v) =>
      [Math.min(min, v[i]), Math.max(max, v[i])], [Infinity, -Infinity]));
    if (!p.bb_quality) {
      const [x, y, z] = interval(verts);
      verts = x.flatMap(a => y.flatMap(b => z.map(c => [a, b, c])));
    }
    const matrix = worldMatrix(scene, o);
    return interval(verts.map(v => new Vector3(...v).applyMatrix4(matrix).toArray()));
  };
  const boxes = objects.map(bounds), reference = active(scene) && bounds(active(scene));
  const side = ([lo, hi]) => p.align_mode === 'OPT_1' ? lo : p.align_mode === 'OPT_3' ? hi : (lo + hi) / 2;
  for (const axis of p.align_axis) {
    const i = 'XYZ'.indexOf(axis);
    const target = p.relative_to === 'OPT_1' ? 0 : p.relative_to === 'OPT_2' ? scene.cursor[i]
      : p.relative_to === 'OPT_3' ? (Math.min(...boxes.map(b => b[i][0])) + Math.max(...boxes.map(b => b[i][1]))) / 2
      : side(reference[i]);
    objects.forEach((o, j) => { o.location[i] += target - side(boxes[j][i]); });
  }
}

function parentObjects(scene, op, p) {
  const parent = active(scene);
  for (const o of selected(scene)) {
    if (op === 'origin_clear' && o.parent) {
      const inverse = identity().fromArray(o.parentInverse ?? identity().elements);
      inverse.setPosition(new Vector3(...o.location).negate().applyMatrix3(
        new Matrix3().setFromMatrix4(inverse)));
      o.parentInverse = inverse.toArray();
    } else if (op === 'parent_inverse_apply' && o.parent) {
      Object.assign(o, components(identity().fromArray(o.parentInverse ?? identity().elements).multiply(objectMatrix(o))));
      o.parentInverse = identity().toArray();
    } else if (op === 'parent_clear' && o.parent) {
      if (p.type === 'CLEAR_KEEP_TRANSFORM') Object.assign(o, components(worldMatrix(scene, o)));
      if (p.type !== 'CLEAR_INVERSE') { delete o.parent; delete o.parentVertices; delete o.parentInverse; }
      else o.parentInverse = identity().toArray();
    } else if (['parent_set', 'parent_no_inverse_set', 'vertex_parent_set'].includes(op) && parent && o !== parent) {
      const seen = new Set([o]);
      let ancestor = parent;
      while (ancestor && !seen.has(ancestor)) {
        seen.add(ancestor);
        ancestor = scene.objects.find(x => x.name === ancestor.parent);
      }
      if (ancestor) continue;
      const world = worldMatrix(scene, o), base = worldMatrix(scene, parent);
      if (op === 'vertex_parent_set') {
        const ids = parent.mesh.selection.verts;
        if (ids.length !== 1) continue;
        o.parentVertices = [...ids];
        base.multiply(identity().makeTranslation(...parent.mesh.verts[ids[0]]));
      } else delete o.parentVertices;
      o.parent = parent.name;
      if (op === 'parent_no_inverse_set') {
        o.parentInverse = identity().toArray();
        if (p.keep_transform) Object.assign(o, components(base.invert().multiply(world)));
        else o.location = [0, 0, 0];
      } else {
        o.parentInverse = base.invert().toArray();
        if (p.keep_transform) Object.assign(o, components(world));
      }
    }
  }
}

function addObject(scene, op, p, context) {
  const instance = op === 'collection_instance_add';
  const type = op === 'add' ? p.type : 'EMPTY';
  const collection = instance && scene.collections.find(c => c.name === p.collection || c.uid === p.session_uid);
  if (instance && !collection) return;
  const name = available(scene.objects, collection?.name || (type[0] + type.slice(1).toLowerCase()));
  const destination = context.collection ?? scene.activeCollection ?? null;
  const o = { name, type, location: [...p.location], rotation: p.rotation.map(degrees),
    scale: instance && p.scale.some(Boolean) ? [...p.scale] : [1, 1, 1], collections: [destination],
    mesh: { verts: [], edges: [], faces: [] } };
  if (type === 'EMPTY') Object.assign(o, { emptyDisplayType: op === 'empty_add' ? p.type : 'PLAIN_AXES',
    emptyDisplaySize: p.radius ?? 1 });
  if (instance) o.instanceCollection = collection.name;
  scene.objects.push(o);
  scene.selected = [name];
  scene.active = name;
  if (p.enter_editmode && type === 'MESH') scene.mode = 'EDIT';
}

export function collectionMembers(scene, collection) {
  const names = new Set([collection]);
  for (const name of names) {
    for (const c of scene.collections) if (c.parent === name) names.add(c.name);
  }
  return scene.objects.filter(o => o.collections.some(c => names.has(c)));
}

// Materialize a temporary local mesh for drawing, framing and picking an instance.
// Keep the instance editable and resolve its members from the current document.
export function displayObject(scene, o, seen = new Set()) {
  if (!o.instanceCollection || seen.has(o.instanceCollection)) return o;
  const nextSeen = new Set(seen).add(o.instanceCollection);
  const origin = { ...o, location: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] };
  const members = collectionMembers(scene, o.instanceCollection).filter(m => m !== o && !m.hidden).map(m => {
    const source = displayObject(scene, m, nextSeen);
    return { ...source, ...worldTransform(scene, m), mesh: m.modifiers?.length ? evaluated(scene, m) : source.mesh };
  });
  const joined = joinObjects({ objects: [origin, ...members], active: o.name, selected: [o.name, ...members.map(m => m.name)] });
  return { ...o, mesh: joined.objects[0].mesh, materialSlots: joined.objects[0].materialSlots };
}

function realize(scene, p) {
  const result = [];
  for (const instance of selected(scene)) {
    if (!instance.instanceCollection) { result.push(instance.name); continue; }
    const sources = collectionMembers(scene, instance.instanceCollection).filter(o => o !== instance);
    const copies = new Map();
    for (const source of sources) {
      const copy = { ...structuredClone(source), name: available(scene.objects, source.name),
        collections: [...instance.collections] };
      const world = worldMatrix(scene, instance).multiply(worldMatrix(scene, source));
      Object.assign(copy, components(world));
      delete copy.parent;
      delete copy.parentInverse;
      if (p.use_base_parent) {
        copy.parent = instance.name;
        copy.parentInverse = worldMatrix(scene, instance).invert().toArray();
      }
      linkData(scene, source, copy);
      scene.objects.push(copy);
      copies.set(source.name, copy);
      result.push(copy.name);
    }
    if (p.use_hierarchy) for (const source of sources) {
      const parent = copies.get(source.parent);
      if (parent) {
        const copy = copies.get(source.name);
        copy.parent = parent.name;
        copy.parentInverse = worldMatrix(scene, parent).invert().toArray();
      }
    }
    delete instance.instanceCollection;
  }
  scene.selected = result;
}

export function runScene(engine, op, p, context, find) {
  const scene = engine.state, objects = selected(scene), a = active(scene);
  switch (op) {
    case 'add': case 'empty_add': case 'collection_instance_add': return addObject(scene, op, p, context);
    case 'align': return align(scene, p);
    case 'duplicate': case 'duplicate_move_linked':
      return duplicateObjects(engine, op === 'duplicate_move_linked' || p.linked,
        p['TRANSFORM_OT_translate.value'] ?? p.TRANSFORM_OT_translate?.value ?? [0, 0, 0]);
    case 'duplicates_make_real': return realize(scene, p);
    case 'delete':
      for (const o of scene.objects) if (!objects.includes(o) && scene.selected.includes(o.parent)) {
        Object.assign(o, components(worldMatrix(scene, o)));
        delete o.parent; delete o.parentVertices; delete o.parentInverse;
      }
      scene.objects = scene.objects.filter(o => !objects.includes(o));
      if (scene.selected.includes(scene.active)) scene.active = null;
      scene.selected = [];
      return;
    case 'editmode_toggle': case 'mode_set_with_submode': {
      const mode = op === 'editmode_toggle' ? (scene.mode === 'EDIT' ? 'OBJECT' : 'EDIT')
        : p.toggle && scene.mode === p.mode ? 'OBJECT' : p.mode;
      if (mode === 'EDIT' && (!a || (a.type ?? 'MESH') !== 'MESH')) return;
      scene.mode = mode;
      if (mode === 'EDIT' && p.mesh_select_mode?.length) find('mesh.select_mode').run(engine, { type: p.mesh_select_mode[0] });
      return;
    }
    case 'location_clear': case 'rotation_clear': case 'scale_clear': {
      const field = op.split('_')[0], reset = Array(3).fill(field === 'scale' ? 1 : 0);
      for (const o of objects) {
        o[field] = [...reset];
        const delta = 'delta_' + field;
        if (p.clear_delta && o[delta]) o[delta] = [...reset];
      }
      return;
    }
    case 'randomize_transform': {
      const random = createPythonRandom(p.random_seed);
      for (const o of objects) for (const [field, ranges, enabled] of [
        ['location', p.loc, p.use_loc], ['rotation', p.rot, p.use_rot], ['scale', p.scale, p.use_scale]]) {
        const draws = ranges.map(r => field === 'scale' ? 2 - r + (2 * r - 2) * random() : f(-r + 2 * r * random()));
        if (!enabled) continue;
        const key = (p.use_delta ? 'delta_' : '') + field;
        const values = o[key] ?? Array(3).fill(field === 'scale' ? 1 : 0);
        o[key] = values.map((v, i) => field === 'scale' ? f(v * draws[p.scale_even ? 0 : i])
          : field === 'rotation' ? degrees(f(v * Math.PI / 180 + draws[i])) : f(v + draws[i]));
      }
      return;
    }
    case 'make_links_data':
      if (!a) return;
      for (const o of objects.filter(o => o !== a)) {
        if (p.type === 'OBDATA' && (a.type ?? 'MESH') === (o.type ?? 'MESH')) linkData(scene, a, o);
        if (p.type === 'MODIFIERS') o.modifiers = structuredClone(a.modifiers ?? []);
        if (p.type === 'MATERIAL') o.materialSlots = [...a.materialSlots];
      }
      return;
    case 'make_single_user':
      for (const o of p.type === 'ALL' ? scene.objects : objects) if (p.obdata && o.dataId) {
        delete o.dataId;
        o.mesh = structuredClone(o.mesh);
      }
      return;
    case 'parent_set': case 'parent_no_inverse_set': case 'parent_clear': case 'parent_inverse_apply':
    case 'origin_clear': case 'vertex_parent_set': return parentObjects(scene, op, p);
    case 'visual_transform_apply':
      for (const o of objects) {
        const matrix = p.world_matrices?.[o.name];
        if (!matrix) continue;
        const parent = scene.objects.find(x => x.name === o.parent);
        const basis = parent ? identity().fromArray(p.world_matrices[parent.name] ?? worldMatrix(scene, parent).elements)
          .multiply(identity().fromArray(o.parentInverse ?? identity().elements)) : identity();
        Object.assign(o, components(basis.invert().multiply(identity().fromArray(matrix))));
      }
      return;
    case 'convert': case 'visual_geometry_to_objects': {
      const visual = op === 'visual_geometry_to_objects';
      if (!visual && p.target !== 'MESH') return;
      if (visual || p.keep_original) duplicateObjects(engine, false, [0, 0, 0]);
      for (const o of selected(engine.state)) {
        if ((o.type ?? 'MESH') !== 'MESH') continue;
        if (o.modifiers?.length || o.mesh.shapeKeys?.length) o.mesh = evaluated(engine.state, o);
        delete o.modifiers; delete o.activeModifier;
        if (visual && !o.materialSlots.length && o.mesh.faces.length) o.materialSlots = [null];
      }
      return;
    }
  }
}
