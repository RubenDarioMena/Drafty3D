// Commands and modal previews mutate object shells, but mesh payloads stay
// immutable until an operator replaces them. This fork keeps that boundary
// while avoiding a deep clone of every vertex and face on each interaction.
export function forkDocument(state) {
  const fork = { ...state };
  if (Array.isArray(state.objects)) fork.objects = state.objects.map(object => ({
    ...object,
    ...(Array.isArray(object.location) ? { location: [...object.location] } : {}),
    ...(Array.isArray(object.rotation) ? { rotation: [...object.rotation] } : {}),
    ...(Array.isArray(object.scale) ? { scale: [...object.scale] } : {}),
    ...(Array.isArray(object.collections) ? { collections: [...object.collections] } : {}),
    ...(Array.isArray(object.materialSlots) ? { materialSlots: [...object.materialSlots] } : {}),
    ...(Array.isArray(object.modifiers) ? { modifiers: object.modifiers.map(modifier => ({ ...modifier })) } : {}),
  }));
  if (Array.isArray(state.collections)) fork.collections = state.collections.map(item => ({ ...item }));
  if (Array.isArray(state.selected)) fork.selected = [...state.selected];
  if (Array.isArray(state.cursor)) fork.cursor = [...state.cursor];
  return fork;
}
