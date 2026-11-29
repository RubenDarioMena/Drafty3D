export function vertexGroupInfluence(mesh, vertex, name = '', invert = false) {
  if (!name) return 1;
  if (typeof invert !== 'boolean') throw new RangeError('Invalid vertex group inversion setting');
  const index = mesh.vertexGroups?.indexOf(name) ?? -1;
  const weight = index < 0 ? 0 : mesh.vertexGroupWeight(vertex, name);
  return invert ? 1 - weight : weight;
}

export const WEIGHT_FALLOFFS = Object.freeze(['LINEAR', 'SHARP', 'SMOOTH', 'ROOT', 'SPHERE', 'ICON_SPHERECURVE', 'INVERSE_SQUARE', 'STEP']);

export function weightFalloff(value, type = 'LINEAR', invert = false) {
  if (!WEIGHT_FALLOFFS.includes(type) || typeof invert !== 'boolean') {
    throw new RangeError('Unsupported weight falloff: ' + type);
  }
  const x = Math.max(0, Math.min(1, value));
  let result;
  switch (type) {
    case 'SHARP': result = x * x; break;
    case 'SMOOTH': result = x * x * (3 - 2 * x); break;
    case 'ROOT': result = Math.sqrt(x); break;
    case 'SPHERE':
    case 'ICON_SPHERECURVE': result = Math.sqrt(Math.max(0, 2 * x - x * x)); break;
    case 'INVERSE_SQUARE': result = x * x / (x * x + (1 - x) * (1 - x) || 1); break;
    case 'STEP': result = x < 0.5 ? 0 : 1; break;
    default: result = x;
  }
  return invert ? 1 - result : result;
}
