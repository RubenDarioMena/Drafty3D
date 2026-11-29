import { vertexGroupInfluence } from './influence.js';

export const vertexWeightMixDefaults = Object.freeze({
  vertex_group_a: '', vertex_group_b: '', default_weight_a: 0, default_weight_b: 0,
  mix_mode: 'SET', mix_set: 'ALL', normalize: false, mask_constant: 1,
  mask_vertex_group: '', invert_mask_vertex_group: false,
});

const clone = mesh => Object.assign(Object.create(Object.getPrototypeOf(mesh)), structuredClone(mesh));
const modes = new Set(['SET', 'ADD', 'SUB', 'MUL', 'DIV', 'DIF', 'AVG', 'MIN', 'MAX']);
const sets = new Set(['ALL', 'A', 'B', 'OR', 'AND']);

function combine(a, b, mode) {
  switch (mode) {
    case 'ADD': return a + b;
    case 'SUB': return a - b;
    case 'MUL': return a * b;
    case 'DIV': return b === 0 ? a : a / b;
    case 'DIF': return Math.abs(a - b);
    case 'AVG': return (a + b) / 2;
    case 'MIN': return Math.min(a, b);
    case 'MAX': return Math.max(a, b);
    default: return b;
  }
}

function normalizeGroup(mesh, group) {
  const vertices = [...mesh.verts.keys()].filter(vertex => mesh.vertexWeights.get(vertex)?.has(group));
  const weights = vertices.map(vertex => mesh.vertexGroupWeight(vertex, group));
  const minimum = Math.min(...weights), maximum = Math.max(...weights), range = maximum - minimum;
  if (range > 0) for (let i = 0; i < vertices.length; i++) {
    mesh.setVertexGroupWeight(vertices[i], group, (weights[i] - minimum) / range);
  }
}

export function evaluateVertexWeightMix(mesh, settings) {
  const { vertex_group_a, vertex_group_b, default_weight_a, default_weight_b, mix_mode,
    mix_set, normalize, mask_constant, mask_vertex_group, invert_mask_vertex_group } =
    { ...vertexWeightMixDefaults, ...settings };
  if (typeof vertex_group_a !== 'string' || typeof vertex_group_b !== 'string' ||
      ![default_weight_a, default_weight_b, mask_constant].every(Number.isFinite) ||
      [default_weight_a, default_weight_b, mask_constant].some(value => value < 0 || value > 1) ||
      !modes.has(mix_mode) || !sets.has(mix_set) || typeof normalize !== 'boolean' ||
      typeof invert_mask_vertex_group !== 'boolean') throw new RangeError('Invalid Vertex Weight Mix settings');
  if (!vertex_group_a || !vertex_group_b || !mesh.vertexGroups.includes(vertex_group_a) ||
      !mesh.vertexGroups.includes(vertex_group_b) || !mesh.verts.size) return mesh;
  const result = clone(mesh);
  for (const vertex of mesh.verts.keys()) {
    const weights = mesh.vertexWeights.get(vertex);
    const hasA = weights?.has(vertex_group_a) ?? false;
    const hasB = weights?.has(vertex_group_b) ?? false;
    const include = mix_set === 'ALL' || mix_set === 'A' && hasA || mix_set === 'B' && hasB ||
      mix_set === 'OR' && (hasA || hasB) || mix_set === 'AND' && hasA && hasB;
    if (!include) continue;
    const a = hasA ? weights.get(vertex_group_a) : default_weight_a;
    const b = hasB ? weights.get(vertex_group_b) : default_weight_b;
    const old = hasA ? a : default_weight_a;
    const target = combine(a, b, mix_mode);
    const mask = mask_constant * vertexGroupInfluence(mesh, vertex, mask_vertex_group, invert_mask_vertex_group);
    const output = Math.max(0, Math.min(1, old + (target - old) * mask));
    result.setVertexGroupWeight(vertex, vertex_group_a, output);
  }
  if (normalize) normalizeGroup(result, vertex_group_a);
  return result;
}
