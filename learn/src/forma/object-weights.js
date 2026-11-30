import { fromEdit, toEdit } from '../mesh.js';
import { active, selected } from './object-scene.js';
import { mirrorName } from './object-selection.js';

function mirrorWeights(mesh, vertices, groups, p) {
  const original = structuredClone(mesh.vertexWeights);
  for (const id of vertices) {
    const [x, y, z] = mesh.verts.get(id);
    let nearest, distance = 1e-4 ** 2;
    for (const [other, v] of mesh.verts) {
      const d = (v[0] + x) ** 2 + (v[1] - y) ** 2 + (v[2] - z) ** 2;
      if (d < distance) { nearest = other; distance = d; }
    }
    if (nearest === undefined) continue;
    const source = original.get(p.mirror_weights ? nearest : id);
    for (const group of groups) {
      const flipped = p.flip_group_names ? mirrorName(group) : group;
      const target = mesh.vertexGroups.includes(flipped) ? flipped : group;
      if (source?.has(group)) mesh.setVertexGroupWeight(id, target, source.get(group));
      else mesh.removeVertexGroupWeight(id, target);
    }
  }
}

function adjustWeights(mesh, vertices, groups, locked, op, p) {
  for (const v of vertices) {
    const weights = mesh.vertexWeights.get(v);
    if (!weights) continue;
    const present = groups.filter(g => weights.has(g));
    const editable = present.filter(g => !locked.has(g));
    if (op === 'vertex_group_limit_total') {
      editable.sort((a, b) => weights.get(a) - weights.get(b));
      for (const g of editable.slice(0, Math.max(0, present.length - p.limit))) weights.delete(g);
    } else if (op === 'vertex_group_normalize_all') {
      const fixed = present.filter(g => locked.has(g)).reduce((sum, g) => sum + weights.get(g), 0);
      const sum = editable.reduce((n, g) => n + weights.get(g), 0);
      if (sum) for (const g of editable) mesh.setVertexGroupWeight(v, g, weights.get(g) / sum * Math.max(0, 1 - fixed));
    } else for (const g of editable) {
      const w = weights.get(g);
      const value = op === 'vertex_group_levels' ? (w + p.offset) * p.gain : Math.round(w * p.steps) / p.steps;
      mesh.setVertexGroupWeight(v, g, Math.max(0, Math.min(1, value)));
    }
  }
}

function smoothWeights(mesh, vertices, groups, p) {
  for (let pass = 0; pass < p.repeat; pass++) {
    const previous = structuredClone(mesh.vertexWeights);
    for (const id of vertices) {
      const neighbors = [...mesh.vertexEdges.get(id) ?? []].map(e => mesh.edges.get(e).find(x => x !== id));
      if (!neighbors.length) continue;
      for (const g of groups) {
        const w = previous.get(id)?.get(g) ?? 0;
        const mean = neighbors.reduce((sum, x) => sum + (previous.get(x)?.get(g) ?? 0), 0) / neighbors.length;
        if (w || mean) mesh.setVertexGroupWeight(id, g, Math.max(0, Math.min(1, w + (mean - w) * p.factor)));
      }
    }
  }
}

export function groupCommand(engine, op, p) {
  const scene = engine.state, a = active(scene);
  if (!a) return;
  const mesh = fromEdit(a.mesh);
  const names = mesh.vertexGroups, index = mesh.activeVertexGroupIndex, group = names[index];
  const vertices = scene.mode === 'EDIT' ? [...mesh.selection.verts] : [...mesh.verts.keys()];
  const groups = (p.group_select_mode || (op === 'vertex_group_levels' || op === 'vertex_group_quantize' ||
    op === 'vertex_group_smooth' ? 'ACTIVE' : 'ALL')) === 'ACTIVE' ? names.slice(index, index + 1) : names;
  const locked = new Set(a.lockedGroups ?? []);
  switch (op) {
    case 'vertex_group_assign_new': {
      const i = mesh.addVertexGroup();
      for (const v of vertices) mesh.setVertexGroupWeight(v, i, scene.vertexGroupWeight ?? 1);
      break;
    }
    case 'vertex_group_copy':
      if (!group) return;
      mesh.addVertexGroup(group + '_copy');
      for (const [id, row] of mesh.vertexWeights) if (row.has(group)) mesh.setVertexGroupWeight(id, names.at(-1), row.get(group));
      break;
    case 'vertex_group_copy_to_selected':
      for (const o of selected(scene).filter(o => o !== a && o.mesh.verts.length === mesh.verts.size)) {
        const { vertexGroups, vertexGroupWeights, activeVertexGroupIndex } = toEdit(mesh);
        o.mesh = { ...o.mesh, vertexGroups, vertexGroupWeights, activeVertexGroupIndex };
        o.lockedGroups = [...locked];
      }
      return;
    case 'vertex_group_set_active':
      if (names.includes(p.group)) mesh.activeVertexGroupIndex = names.indexOf(p.group);
      break;
    case 'vertex_group_move': {
      const next = index + (p.direction === 'DOWN' ? 1 : -1);
      if (!group || next < 0 || next >= names.length) return;
      names.splice(next, 0, names.splice(index, 1)[0]);
      mesh.activeVertexGroupIndex = next;
      break;
    }
    case 'vertex_group_sort':
      names.sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
      mesh.activeVertexGroupIndex = Math.max(0, names.indexOf(group));
      break;
    case 'vertex_group_lock': {
      const mask = names.filter(g => p.mask === 'ALL' || (p.mask !== 'UNSELECTED') === (g === group));
      const lock = p.action === 'LOCK' || p.action === 'TOGGLE' && !mask.every(g => locked.has(g));
      for (const g of mask) {
        if (p.action === 'INVERT' ? !locked.has(g) : lock) locked.add(g); else locked.delete(g);
      }
      if (p.mask === 'INVERT_UNSELECTED') for (const g of names.filter(g => g !== group)) {
        if (locked.has(group)) locked.delete(g); else locked.add(g);
      }
      a.lockedGroups = names.filter(g => locked.has(g));
      return;
    }
    case 'vertex_group_mirror': mirrorWeights(mesh, vertices, p.all_groups ? names : names.slice(index, index + 1), p); break;
    case 'vertex_group_smooth': smoothWeights(mesh, vertices, groups.filter(g => !locked.has(g)), p); break;
    default:
      if (op === 'vertex_group_normalize_all' && p.lock_active) locked.add(group);
      adjustWeights(mesh, vertices, groups, locked, op, p);
  }
  a.mesh = toEdit(mesh);
}
