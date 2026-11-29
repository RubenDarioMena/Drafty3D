import { vertexGroupInfluence, weightFalloff } from './influence.js';
import { createBlenderRng } from './blender-rng.js';

export const vertexWeightEditDefaults = Object.freeze({
  vertex_group: '', falloff_type: 'LINEAR', invert_falloff: false, default_weight: 0,
  use_add: false, add_threshold: 0.01, use_remove: false, remove_threshold: 0.01,
  normalize: false, mask_constant: 1,
  mask_vertex_group: '', invert_mask_vertex_group: false,
});

const clone = mesh => Object.assign(Object.create(Object.getPrototypeOf(mesh)), structuredClone(mesh));

function normalizeGroup(mesh, group) {
  const vertices = [...mesh.verts.keys()].filter(vertex => mesh.vertexWeights.get(vertex)?.has(group));
  const values = vertices.map(vertex => mesh.vertexGroupWeight(vertex, group));
  const minimum = Math.min(...values), maximum = Math.max(...values), range = maximum - minimum;
  if (range > 0) for (let index = 0; index < vertices.length; index++) {
    mesh.setVertexGroupWeight(vertices[index], group, (values[index] - minimum) / range);
  }
}

export function evaluateVertexWeightEdit(mesh, settings) {
  const { vertex_group, falloff_type, invert_falloff, default_weight, use_add, add_threshold,
    use_remove, remove_threshold, normalize, mask_constant, modifier_name = 'Vertex_Weight_Edit',
    mask_vertex_group, invert_mask_vertex_group } = { ...vertexWeightEditDefaults, ...settings };
  if (typeof vertex_group !== 'string' || typeof mask_vertex_group !== 'string' ||
      typeof modifier_name !== 'string' ||
      ![default_weight, add_threshold, remove_threshold, mask_constant].every(Number.isFinite) ||
      default_weight < 0 || default_weight > 1 || add_threshold < 0 || add_threshold > 1 ||
      remove_threshold < 0 || remove_threshold > 1 || mask_constant < 0 || mask_constant > 1 ||
      [invert_falloff, use_add, use_remove, normalize, invert_mask_vertex_group].some(value => typeof value !== 'boolean')) {
    throw new RangeError('Invalid Vertex Weight Edit settings');
  }
  if (!vertex_group || !mesh.vertexGroups.includes(vertex_group) || !mesh.verts.size) return mesh;
  if (!['LINEAR', 'SHARP', 'SMOOTH', 'ROOT', 'SPHERE', 'ICON_SPHERECURVE', 'INVERSE_SQUARE', 'STEP', 'RANDOM'].includes(falloff_type)) {
    throw new RangeError('Unsupported weight falloff: ' + falloff_type);
  }
  const result = clone(mesh);
  const random = falloff_type === 'RANDOM' ? createBlenderRng(mesh.objectName || modifier_name) : null;
  for (const vertex of mesh.verts.keys()) {
    const memberships = mesh.vertexWeights.get(vertex);
    const assigned = memberships?.has(vertex_group) ?? false;
    const current = assigned ? memberships.get(vertex_group) : default_weight;
    let mapped = random ? Math.fround(Math.fround(current) * random()) :
      weightFalloff(current, falloff_type, invert_falloff);
    if (random && invert_falloff) mapped = 1 - mapped;
    const mask = mask_constant * vertexGroupInfluence(mesh, vertex, mask_vertex_group, invert_mask_vertex_group);
    mapped = current + (mapped - current) * mask;
    const shouldAdd = use_add && !assigned && mapped >= add_threshold;
    const shouldRemove = use_remove && assigned && mapped <= remove_threshold;
    if (shouldRemove) result.removeVertexGroupWeight(vertex, vertex_group);
    else if (assigned || shouldAdd) result.setVertexGroupWeight(vertex, vertex_group, mapped);
  }
  if (normalize) normalizeGroup(result, vertex_group);
  return result;
}
