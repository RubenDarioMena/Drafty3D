export function markSeam(mesh) {
  for (const edge of mesh.selection?.edges ?? []) {
    if (mesh.edges.has(edge)) mesh.seams.add(edge);
  }
  return mesh;
}

export function clearSeam(mesh) {
  for (const edge of mesh.selection?.edges ?? []) mesh.seams.delete(edge);
  return mesh;
}
