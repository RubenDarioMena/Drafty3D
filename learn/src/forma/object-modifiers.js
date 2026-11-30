import { available } from '../scene-ops.js';
import { fromEdit } from '../mesh.js';
import { bindSurfaceDeform } from '../modifiers/surface-deform.js';
import { bindLaplacianDeform } from '../modifiers/laplacian-deform.js';
import { active, selected, worldTransform } from './object-scene.js';

function copyTo(o, source, index) {
  const list = o.modifiers ??= [];
  const copy = { ...structuredClone(source), name: available(list, source.name) };
  list.splice(index ?? list.length, 0, copy);
  o.activeModifier = copy.name;
}

export function modifierCommand(engine, op, p) {
  const scene = engine.state, a = active(scene);
  if (!a) return;
  const targets = selected(scene);
  const item = a.modifiers?.find(m => m.name === (p.modifier || a.activeModifier)) ??
    (!p.modifier ? a.modifiers?.at(-1) : null);
  switch (op) {
    case 'modifier_convert': {
      if (item?.type !== 'PARTICLE_SYSTEM' || !p.particle_paths?.length) return;
      const verts = [], edges = [], roots = [];
      for (const path of p.particle_paths) {
        if (!path.length) continue;
        roots.push(verts.length);
        for (const [i, point] of path.entries()) {
          if (i) edges.push([verts.length - 1, verts.length]);
          verts.push([...point]);
        }
      }
      const name = available(scene.objects, 'Mesh');
      scene.objects.push({ name, type: 'MESH', collections: [scene.activeCollection ?? null],
        mesh: { verts, edges, faces: [], selection: { verts: roots, edges: [], faces: [] } } });
      scene.selected = [name];
      scene.active = name;
      return;
    }
    case 'modifiers_clear':
      for (const o of targets) { delete o.modifiers; delete o.activeModifier; }
      return;
    case 'modifiers_copy_to_selected':
      for (const o of targets.filter(o => o !== a)) {
        o.modifiers = structuredClone(a.modifiers ?? []);
        o.activeModifier = a.activeModifier ?? o.modifiers.at(-1)?.name;
      }
      return;
    case 'subdivision_set':
      for (const o of targets.filter(o => (o.type ?? 'MESH') === 'MESH')) {
        let mod = o.modifiers?.findLast(m => m.type === 'SUBSURF' || m.type === 'MULTIRES');
        if (!mod && p.ensure_modifier && (!p.relative || p.level > 0)) {
          const list = o.modifiers ??= [];
          mod = { type: 'SUBSURF', name: available(list, 'Subdivision'), levels: 0 };
          list.push(mod);
          o.activeModifier = mod.name;
        }
        if (mod) mod.levels = Math.max(0, Math.min(11, p.level + (p.relative ? mod.levels ?? 1 : 0)));
      }
      return;
  }
  if (!item) return;
  switch (op) {
    case 'modifier_copy_to_selected':
      for (const o of targets.filter(o => o !== a)) copyTo(o, item);
      return;
    case 'modifier_copy': case 'modifier_move_to_index':
      for (const o of p.use_selected_objects ? targets : [a]) {
        const list = o.modifiers ?? [], index = list.findIndex(m => m.name === item.name && m.type === item.type);
        if (index < 0) continue;
        if (op === 'modifier_copy') copyTo(o, list[index], index + 1);
        else list.splice(Math.max(0, Math.min(p.index, list.length - 1)), 0, list.splice(index, 1)[0]);
      }
      return;
    case 'modifier_set_active': a.activeModifier = item.name; return;
    case 'correctivesmooth_bind':
      if (item.type !== 'CORRECTIVE_SMOOTH' || item.rest_source !== 'BIND') return;
      item.is_bind = !item.is_bind;
      item.rest_positions = item.is_bind ? structuredClone(a.mesh.verts) : null;
      return;
    case 'laplaciandeform_bind':
      if (item.type !== 'LAPLACIANDEFORM') return;
      item.is_bind = !item.is_bind;
      item.bind_data = item.is_bind ? bindLaplacianDeform(fromEdit(a.mesh), item) : null;
      return;
    case 'surfacedeform_bind': {
      if (item.type !== 'SURFACE_DEFORM') return;
      const target = scene.objects.find(o => o.name === item.target);
      if (!item.is_bound && !target) return;
      item.is_bound = !item.is_bound;
      if (!item.is_bound) { item.bind_data = null; return; }
      const source = fromEdit(a.mesh), dest = fromEdit(target.mesh);
      source.transform = worldTransform(scene, a);
      dest.transform = worldTransform(scene, target);
      item.bind_data = bindSurfaceDeform(source, dest, item);
      return;
    }
  }
}

export function materialCommand(engine, op) {
  const scene = engine.state, a = active(scene);
  if (!a) return;
  for (const o of selected(scene)) {
    if (op === 'material_slot_copy') {
      if (o === a) continue;
      o.materialSlots = [...a.materialSlots];
      o.activeMaterialIndex = Math.max(0, Math.min(o.activeMaterialIndex, o.materialSlots.length - 1));
    } else {
      const used = new Set(o.mesh.faces.map((_, i) => o.mesh.materialIndices?.[i] ?? 0));
      const keep = o.materialSlots.map((_, i) => i).filter(i => op === 'material_slot_remove_unused' && used.has(i));
      o.materialSlots = keep.map(i => o.materialSlots[i]);
      o.activeMaterialIndex = Math.max(0, keep.filter(i => i <= o.activeMaterialIndex).length - 1);
      o.mesh = { ...o.mesh, materialIndices: o.mesh.faces.map((_, i) => Math.max(0, keep.indexOf(o.mesh.materialIndices?.[i] ?? 0))) };
    }
    o.mesh = { ...o.mesh, materialSlots: [...o.materialSlots] };
  }
}
