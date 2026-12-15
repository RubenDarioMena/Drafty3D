// Temporary, read-only shims for the engine gaps listed in docs/learn/PLAN_TECNICO_FORMA.md §4.
// The UI contract says the UI only reads what `learn/src/forma/index.js` exposes. These three
// functions read `engine.document` (never write it) because the contract does not expose the
// data yet. Each one is meant to be deleted when its contract method lands; nothing else in
// learn/src/forma-ui touches engine internals.

const activeObject = engine => {
  const { active } = engine.snapshot();
  return engine.document.objects.find(object => object.name === active) ?? null;
};

/** C1: Edit Mode cage (local coordinates). Replace with an extended `editOverlay()`. */
export function editCage(engine) {
  if (engine.snapshot().mode !== 'EDIT') return null;
  const object = activeObject(engine);
  if (!object?.mesh) return null;
  const { verts, edges, faces } = object.mesh;
  return { object: object.name, verts, edges, faces };
}

/** C2: modifier stack of the active object. Replace with `snapshot().objects[i].modifiers`. */
export function modifierStack(engine) {
  const object = activeObject(engine);
  if (!object) return [];
  return (object.modifiers ?? []).map((modifier, index) => {
    const { type, name, show_viewport: visible, ...properties } = modifier;
    return { index, type, name, visible: visible !== false, properties: structuredClone(properties) };
  });
}

/** History list for the History sheet. Replace with `snapshot().history.entries` if the contract adds it. */
export function historyLabels(engine) {
  return {
    done: engine.undoStack.map(entry => entry.label ?? 'Step'),
    undone: [...engine.redoStack].reverse().map(entry => entry.label ?? 'Step'),
  };
}
