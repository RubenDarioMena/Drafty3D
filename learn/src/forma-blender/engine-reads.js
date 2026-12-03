// Read-only shims for data the engine contract does not expose yet (same policy as
// ../forma-ui/engine-gaps.js): they only read `engine.document`, never write it, and each one
// should be replaced by a contract method. Nothing else in learn/src/forma-blender touches
// engine internals.

const activeObject = engine => {
  const { active } = engine.snapshot();
  return engine.document.objects.find(object => object.name === active) ?? null;
};

/** Object properties the Properties editor shows (location in metres, rotation in radians).
 *  Forma stores object rotations in degrees (see forma/commands.js), the widgets work in radians like Blender's RNA. */
export function objectTransform(engine, name = engine.snapshot().active) {
  const object = engine.document.objects.find(item => item.name === name);
  if (!object) return null;
  return { location: [...object.location], rotation: object.rotation.map(degrees => degrees * Math.PI / 180), scale: [...object.scale], hidden: Boolean(object.hidden) };
}

/** Mesh data lists for the Object Data tab: vertex groups, shape keys, UV maps, materials. */
export function meshData(engine) {
  const object = activeObject(engine);
  const mesh = object?.mesh;
  if (!mesh) return null;
  const uvNames = Object.keys(mesh.uvLayers ?? {});
  return {
    vertexGroups: [...(mesh.vertexGroups ?? [])],
    activeVertexGroup: mesh.activeVertexGroupIndex ?? 0,
    shapeKeys: (mesh.shapeKeys ?? []).map(key => ({ name: key.name, value: key.value, mute: Boolean(key.mute) })),
    activeShapeKey: mesh.active_shape_key_index ?? 0,
    uvMaps: uvNames,
    activeUV: typeof mesh.activeUVLayer === 'number' ? uvNames[mesh.activeUVLayer] : mesh.activeUVLayer ?? uvNames[0],
    materials: (object.materialSlots ?? []).map(slot => (slot ? structuredClone(slot) : null)),
    activeMaterial: object.activeMaterialIndex ?? 0,
  };
}

/** UV faces (loops) of the active mesh for the UV Editor, plus the face count. */
export function uvFaces(engine) {
  const object = activeObject(engine);
  const mesh = object?.mesh;
  if (!mesh?.uvLayers) return null;
  const names = Object.keys(mesh.uvLayers);
  const name = typeof mesh.activeUVLayer === 'string' ? mesh.activeUVLayer : names[mesh.activeUVLayer ?? 0] ?? names[0];
  const layer = mesh.uvLayers[name];
  return layer ? { name, faces: layer } : null;
}
