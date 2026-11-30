import { Mesh, fromEdit, toEdit } from './mesh.js';

const clone = mesh => Object.assign(new Mesh(), structuredClone(mesh));

function selectedVertices(mesh, useAll = false) {
  return useAll ? [...mesh.verts.keys()] : [...mesh.selection.verts];
}

function groupMode(mesh, mode = 'ACTIVE') {
  if (mode === 'ACTIVE' || mode === '') {
    const name = mesh.vertexGroups[mesh.activeVertexGroupIndex];
    return name ? [name] : [];
  }
  if (mode === 'ALL' || mode === 'BONE_DEFORM') return [...mesh.vertexGroups];
  throw new RangeError('Unknown vertex group selection mode');
}

export function vertexGroupOperator(base, operator, options = {}) {
  const mesh = clone(base);
  const { weight = 1, name = 'Group' } = options;
  if (!Number.isFinite(weight) || weight < 0 || weight > 1) throw new RangeError('Vertex group weight must be between 0 and 1');
  switch (operator) {
    case 'object.vertex_group_add':
      mesh.addVertexGroup(name);
      break;
    case 'object.vertex_group_remove': {
      const { all = false } = options;
      if (all) while (mesh.vertexGroups.length) mesh.removeVertexGroup(0);
      else if (mesh.vertexGroups.length) mesh.removeVertexGroup();
      break;
    }
    case 'object.vertex_group_assign': {
      const name = mesh.vertexGroups[mesh.activeVertexGroupIndex];
      if (name) for (const vertex of selectedVertices(mesh)) mesh.setVertexGroupWeight(vertex, name, weight);
      break;
    }
    case 'object.vertex_group_remove_from': {
      const names = options.use_all_groups ? [...mesh.vertexGroups] : groupMode(mesh);
      for (const vertex of selectedVertices(mesh, options.use_all_verts)) {
        for (const group of names) mesh.removeVertexGroupWeight(vertex, group);
      }
      break;
    }
    case 'object.vertex_group_select': {
      const name = mesh.vertexGroups[mesh.activeVertexGroupIndex];
      if (name) for (const vertex of mesh.verts.keys()) if (mesh.vertexWeights.get(vertex)?.has(name)) mesh.selection.verts.add(vertex);
      break;
    }
    case 'object.vertex_group_deselect': {
      const name = mesh.vertexGroups[mesh.activeVertexGroupIndex];
      if (name) for (const vertex of mesh.verts.keys()) if (mesh.vertexWeights.get(vertex)?.has(name)) mesh.selection.verts.delete(vertex);
      break;
    }
    case 'object.vertex_group_normalize': {
      const name = mesh.vertexGroups[mesh.activeVertexGroupIndex];
      if (name) {
        const vertices = selectedVertices(mesh);
        const maximum = Math.max(0, ...vertices.map(vertex => mesh.vertexGroupWeight(vertex, name)));
        if (maximum) for (const vertex of vertices) {
          const current = mesh.vertexGroupWeight(vertex, name);
          if (current) mesh.setVertexGroupWeight(vertex, name, current / maximum);
        }
      }
      break;
    }
    case 'object.vertex_group_clean': {
      const { limit = 0.01, keep_single = false, group_select_mode = 'ACTIVE' } = options;
      if (!Number.isFinite(limit) || limit < 0 || limit > 1 || typeof keep_single !== 'boolean') throw new RangeError('Invalid vertex group clean settings');
      const names = groupMode(mesh, group_select_mode);
      const vertices = selectedVertices(mesh);
      const before = new Map(vertices.map(vertex => [vertex, new Map(mesh.vertexWeights.get(vertex) ?? [])]));
      for (const vertex of vertices) for (const group of names) {
        if (mesh.vertexGroupWeight(vertex, group) < limit) mesh.removeVertexGroupWeight(vertex, group);
      }
      if (keep_single) for (const vertex of vertices) {
        const current = mesh.vertexWeights.get(vertex);
        if (current?.size) continue;
        const previous = [...(before.get(vertex) ?? [])].filter(([group]) => names.includes(group));
        if (!previous.length) continue;
        previous.sort((a, b) => b[1] - a[1] || mesh.vertexGroups.indexOf(a[0]) - mesh.vertexGroups.indexOf(b[0]));
        const [group, previousWeight] = previous[0];
        mesh.setVertexGroupWeight(vertex, group, previousWeight);
      }
      break;
    }
    case 'object.vertex_group_invert': {
      const { group_select_mode = 'ACTIVE', auto_assign = true, auto_remove = true } = options;
      if (typeof auto_assign !== 'boolean' || typeof auto_remove !== 'boolean') throw new RangeError('Invalid vertex group invert settings');
      const names = groupMode(mesh, group_select_mode);
      for (const vertex of selectedVertices(mesh)) for (const group of names) {
        const previous = mesh.vertexGroupWeight(vertex, group);
        if (previous || auto_assign) {
          const inverted = 1 - previous;
          if (!inverted && auto_remove) mesh.removeVertexGroupWeight(vertex, group);
          else mesh.setVertexGroupWeight(vertex, group, inverted);
        }
      }
      break;
    }
    default: throw new RangeError('Unknown vertex group operator: ' + operator);
  }
  return mesh;
}

export function sceneVertexGroupOperator(scene, operator, options = {}) {
  const active = scene.objects.find(object => object.name === scene.active) ??
    scene.objects.find(object => scene.selected.includes(object.name));
  if (!active?.mesh || typeof active.mesh !== 'object') throw new RangeError('Active object has no editable mesh');
  const mesh = fromEdit(active.mesh);
  const result = vertexGroupOperator(mesh, operator, options);
  return { ...scene, objects: scene.objects.map(object => object === active ? { ...object, mesh: toEdit(result) } : object) };
}
