export function vertexGroupInfluence(mesh, vertex, name = '', invert = false) {
  if (!name) return 1;
  if (typeof invert !== 'boolean') throw new RangeError('Invalid vertex group inversion setting');
  const index = mesh.vertexGroups?.indexOf(name) ?? -1;
  const weight = index < 0 ? 0 : mesh.vertexGroupWeight(vertex, name);
  return invert ? 1 - weight : weight;
}
