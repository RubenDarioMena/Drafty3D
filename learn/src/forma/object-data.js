import { available } from '../scene-ops.js';
import { fromEdit, toEdit } from '../mesh.js';
import { shapeKeyFromCoordinates } from '../shape-keys.js';
import { dataTransfer } from '../modifiers/data-transfer.js';
import { active, selected, worldTransform } from './object-scene.js';

export function shapeCommand(engine, op, p) {
  const scene = engine.state, a = active(scene);
  if (!a) return;
  let mesh = fromEdit(a.mesh);
  const keys = mesh.shapeKeys, index = mesh.activeShapeKeyIndex, key = keys[index];
  const others = selected(scene).filter(o => o !== a && (o.type ?? 'MESH') === 'MESH');
  switch (op) {
    case 'join_shapes': case 'shape_key_transfer':
      if (op === 'shape_key_transfer' && others.length !== 1) return;
      for (const o of others) {
        const source = fromEdit(o.mesh);
        if (source.verts.size !== mesh.verts.size) continue;
        const transfer = op === 'shape_key_transfer';
        const sourceKey = source.shapeKeys[source.activeShapeKeyIndex];
        if (transfer && !sourceKey) continue;
        const coords = new Map([...mesh.verts].map(([id, v], i) => {
          const src = source.indexMap.verts[i];
          const base = mesh.shapeKeys[0]?.coordinates.get(id) ?? v;
          const co = transfer ? base.map((x, j) => x + sourceKey.coordinates.get(src)[j] -
            source.shapeKeys[0].coordinates.get(src)[j]) : source.verts.get(src);
          return [id, co];
        }));
        const newBasis = !mesh.shapeKeys.length;
        mesh = shapeKeyFromCoordinates(mesh, coords, available(mesh.shapeKeys, transfer ? sourceKey.name : o.name));
        if (!transfer) mesh.activeShapeKeyIndex = index;
        else if (newBasis) mesh.shapeKeys[0].value = 1;
      }
      break;
    case 'shape_key_copy':
      if (!key) return;
      keys.splice(index + 1, 0, { ...structuredClone(key), name: available(keys, key.name) });
      mesh.activeShapeKeyIndex++;
      break;
    case 'shape_key_lock':
      for (const k of keys) k.lock_shape = p.action === 'LOCK';
      break;
    case 'shape_key_make_basis':
      if (!index || !key) return;
      keys[0].relative_key = key.name;
      key.relative_key = key.name;
      keys.unshift(keys.splice(index, 1)[0]);
      mesh.verts = structuredClone(key.coordinates);
      mesh.activeShapeKeyIndex = 0;
      break;
    case 'shape_key_apply_to_basis': {
      if (!index || !key) return;
      const basis = keys[0], reference = keys.find(k => k.name === key.relative_key) ?? basis;
      const delta = new Map([...key.coordinates].map(([id, v]) =>
        [id, v.map((x, j) => x - reference.coordinates.get(id)[j])]));
      keys.splice(index, 1);
      for (const k of keys) {
        if (k.relative_key === key.name) k.relative_key = basis.name;
        else for (const [id, v] of k.coordinates) k.coordinates.set(id, v.map((x, j) => x + delta.get(id)[j]));
      }
      mesh.verts = structuredClone(basis.coordinates);
      mesh.activeShapeKeyIndex = 0;
      break;
    }
  }
  a.mesh = toEdit(mesh);
}

export function uvCommand(engine) {
  const scene = engine.state, a = active(scene);
  if (!a) return;
  const src = fromEdit(a.mesh), uv = src.uvLayers.get(src.activeUVLayer);
  if (!uv) return;
  const loops = [...src.faces.keys()].flatMap(id => uv.get(id) ?? []);
  for (const o of selected(scene).filter(o => o !== a)) {
    if (o.mesh.faces.reduce((n, f) => n + f.length, 0) !== loops.length) continue;
    let index = 0;
    const layer = o.mesh.faces.map(f => f.map(() => Array.from(loops[index++])));
    const name = o.mesh.activeUVLayer ?? 'UVMap';
    o.mesh = { ...o.mesh, activeUVLayer: name, uvLayers: { ...o.mesh.uvLayers, [name]: layer }, uv: layer };
  }
}

export function skinCommand(engine, op, p) {
  const a = active(engine.state);
  if (!a) return;
  const mesh = fromEdit(a.mesh);
  if (!mesh.skinVertices?.size && !a.modifiers?.some(m => m.type === 'SKIN')) return;
  mesh.skinVertices ??= new Map();
  const ids = mesh.indexMap.verts;
  for (const id of ids) if (!mesh.skinVertices.has(id)) mesh.skinVertices.set(id, {
    radius: [.25, .25], use_root: id === ids[0], use_loose: false,
  });
  const visited = new Set();
  for (const id of mesh.selection.verts) {
    const v = mesh.skinVertices.get(id);
    if (op === 'skin_loose_mark_clear') v.use_loose = p.action === 'MARK';
    if (op === 'skin_radii_equalize') v.radius = Array(2).fill((v.radius[0] + v.radius[1]) / 2);
    if (op === 'skin_root_mark' && !visited.has(id)) {
      const queue = [id];
      for (const x of queue) {
        if (visited.has(x)) continue;
        visited.add(x);
        mesh.skinVertices.get(x).use_root = x === id;
        for (const e of mesh.vertexEdges.get(x) ?? []) queue.push(...mesh.edges.get(e));
      }
    }
  }
  a.mesh = toEdit(mesh);
}

export function transferCommand(engine, op, p) {
  const scene = engine.state, a = active(scene);
  if (!a) return;
  if (op === 'datalayout_transfer' && p.modifier) {
    const mod = a.modifiers?.find(m => m.name === p.modifier && m.type === 'DATA_TRANSFER');
    const source = scene.objects.find(o => o.name === mod?.object);
    if (!source || !mod.use_vert_data || !mod.data_types_verts?.includes('VGROUP_WEIGHTS')) return;
    const mesh = fromEdit(a.mesh), src = fromEdit(source.mesh);
    const names = mod.layers_vgroup_select_src === 'ACTIVE'
      ? src.vertexGroups.slice(src.activeVertexGroupIndex, src.activeVertexGroupIndex + 1) : src.vertexGroups;
    for (const name of names) if (!mesh.vertexGroups.includes(name)) mesh.addVertexGroup(name);
    if (p.use_delete) for (let i = mesh.vertexGroups.length - 1; i >= 0; i--) {
      if (!names.includes(mesh.vertexGroups[i])) mesh.removeVertexGroup(i);
    }
    a.mesh = toEdit(mesh);
    return;
  }
  if (op === 'datalayout_transfer') return;
  for (const o of selected(scene).filter(o => o !== a)) {
    const sourceObject = p.use_reverse_transfer ? o : a, destObject = p.use_reverse_transfer ? a : o;
    const src = fromEdit(sourceObject.mesh), dst = fromEdit(destObject.mesh);
    const activeGroup = src.vertexGroups[src.activeVertexGroupIndex];
    const names = p.layers_select_src === 'ALL' ? src.vertexGroups : activeGroup ? [activeGroup] : [];
    if (p.data_type === 'VGROUP_WEIGHTS' && p.use_create) {
      if (p.layers_select_dst === 'NAME' || p.layers_select_dst === 'INDEX') {
        for (const name of names) if (!dst.vertexGroups.includes(name)) dst.addVertexGroup(name);
      }
      if (p.use_delete) for (let i = dst.vertexGroups.length - 1; i >= 0; i--) {
        if (!names.includes(dst.vertexGroups[i])) dst.removeVertexGroup(i);
      }
    }
    const domain = { VGROUP_WEIGHTS: 'vert', COLOR_VERTEX: 'vert', UV: 'loop', COLOR_CORNER: 'loop',
      CUSTOM_NORMAL: 'loop', SMOOTH: 'poly', FREESTYLE_FACE: 'poly' }[p.data_type] ?? 'edge';
    dst.transform = worldTransform(scene, destObject);
    const result = dataTransfer.evaluate(dst, { ...dataTransfer.defaults, ...p,
      object: { mesh: src, transform: worldTransform(scene, sourceObject) },
      ['use_' + domain + '_data']: true, ['data_types_' + (domain === 'poly' ? 'polys' : domain + 's')]: [p.data_type],
      layers_vgroup_select_src: p.layers_select_src, layers_vgroup_select_dst: p.layers_select_dst });
    destObject.mesh = toEdit(result, {});
  }
}
