import { readFileSync } from 'node:fs';
import { FormaEngine } from '../../learn/src/forma/engine.js';

export const fixture = JSON.parse(readFileSync(new URL('../fixtures/forma-object-release-blender.json', import.meta.url)));

export function objectCase(c) {
  const input = structuredClone(fixture.inputs[c.input]);
  for (const o of input.objects) {
    o.rotation = o.rotation.map(x => x * 180 / Math.PI);
    for (const names of c.links) if (names.includes(o.name)) o.dataId = names[0];
  }
  return new FormaEngine(input);
}

export function expectedScene(c) {
  const input = structuredClone(fixture.inputs[c.input]);
  const objects = Object.entries(c.objects).map(([name, changes]) => {
    const o = { ...input.objects.find(x => x.name === name), ...changes };
    for (const k of c.removedFields[name] ?? []) delete o[k];
    return o;
  });
  return { ...input, ...c.after, objects };
}

export function blenderScene(scene) {
  const objects = scene.objects.map(o => {
    const mesh = o.mesh, type = o.type ?? 'MESH';
    const geo = { verts: mesh.verts, edges: mesh.edges, faces: mesh.faces };
    const result = { name: o.name, type, mesh: geo, location: o.location,
      rotation: o.rotation.map(x => Math.fround(x * Math.PI / 180)), scale: o.scale,
      collections: o.collections.map(c => c ?? 'Scene Collection').sort() };
    if (type === 'MESH') geo.selection = mesh.selection;
    if (o.parent) Object.assign(result, { parent: o.parent, parentInverse: o.parentInverse });
    if (o.instanceCollection) result.instanceCollection = o.instanceCollection;
    if (type === 'EMPTY') Object.assign(result, { emptyDisplaySize: o.emptyDisplaySize, emptyDisplayType: o.emptyDisplayType });
    if (o.modifiers?.length) {
      result.modifiers = o.modifiers.map(m => Object.fromEntries(
        ['name', 'type', 'levels', 'is_bind', 'is_bound', 'rest_source', 'vertex_group', 'target', 'factor', 'object', 'use_vert_data', 'data_types_verts']
          .filter(k => k in m).map(k => [k, m[k]])));
      if (o.activeModifier) result.activeModifier = o.activeModifier;
    }
    if (o.materialSlots?.length) {
      result.materialSlots = o.materialSlots;
      result.activeMaterialIndex = o.activeMaterialIndex;
      geo.materialIndices = mesh.faces.map((_, i) => mesh.materialIndices?.[i] ?? 0);
    }
    if (mesh.vertexGroups?.length) {
      Object.assign(geo, { vertexGroups: mesh.vertexGroups, vertexGroupWeights: mesh.vertexGroupWeights,
        activeVertexGroupIndex: mesh.activeVertexGroupIndex });
      result.lockedGroups = o.lockedGroups ?? [];
    }
    if (mesh.shapeKeys?.length) {
      geo.shapeKeys = mesh.shapeKeys.map(k => ({ name: k.name, coordinates: k.coordinates,
        value: k.value, relative_key: k.relative_key, lock_shape: Boolean(k.lock_shape) }));
      geo.active_shape_key_index = mesh.active_shape_key_index;
    }
    if (mesh.uvLayers) Object.assign(geo, { uvLayers: mesh.uvLayers, activeUVLayer: mesh.activeUVLayer });
    if (mesh.skinVertices) geo.skinVertices = mesh.skinVertices;
    return result;
  }).sort((a, b) => a.name.localeCompare(b.name, 'en'));
  return { selected: [...scene.selected].sort(), active: scene.active, mode: scene.mode,
    selectMode: scene.selectMode, collections: scene.collections.map(({ name }) => ({ name })), objects };
}
