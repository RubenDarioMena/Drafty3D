// Blender 5.3's choices for the modifier properties Forma stores as text: menus (enums) and
// object fields. The engine has no modifier descriptors yet (forma-ui's modifierDescriptors()
// infers types from the stored values and skips text), so the Properties editor adds these.
// Labels and items come from Blender's own UI, recorded in learn/public/examples/blender-ui.json.
export const MODIFIER_CHOICES = {
  SOLIDIFY: {
    mode: { label: "Mode", items: [["EXTRUDE", "Simple"], ["NON_MANIFOLD", "Complex"]] },
  },
  BEVEL: {
    affect: { label: "Affect", items: [["VERTICES", "Vertices"], ["EDGES", "Edges"]] },
    width_type: { label: "Width Type", items: [["OFFSET", "Offset"], ["WIDTH", "Width"], ["DEPTH", "Depth"], ["PERCENT", "Percent"], ["ABSOLUTE", "Absolute"]] },
    limit_method: { label: "Limit Method", items: [["NONE", "None"], ["ANGLE", "Angle"], ["WEIGHT", "Weight"], ["VGROUP", "Vertex Group"]] },
  },
  SIMPLE_DEFORM: {
    mode: { label: "Mode", items: [["TWIST", "Twist"], ["BEND", "Bend"], ["TAPER", "Taper"], ["STRETCH", "Stretch"]] },
    origin: { label: "Origin", object: true },
    axis: { label: "Axis", items: [["X", "X"], ["Y", "Y"], ["Z", "Z"]] },
  },
  MIRROR: {
    mirror_object: { label: "Mirror Object", object: true },
  },
  ARRAY: {
    fit_type: { label: "Fit Type", items: [["FIXED_COUNT", "Fixed Count"], ["FIT_LENGTH", "Fit Length"], ["FIT_CURVE", "Fit Curve"]] },
    offset_object: { label: "Object", object: true },
  },
  BOOLEAN: {
    operation: { label: "Operation", items: [["INTERSECT", "Intersect"], ["UNION", "Union"], ["DIFFERENCE", "Difference"]] },
    operand_type: { label: "Operand Type", items: [["OBJECT", "Object"], ["COLLECTION", "Collection"]] },
    object: { label: "Object", object: true },
    solver: { label: "Solver", items: [["FLOAT", "Float"], ["EXACT", "Exact"], ["MANIFOLD", "Manifold"]] },
  },
  CURVE: {
    object: { label: "Curve Object", object: true },
    deform_axis: { label: "Deform Axis", items: [["POS_X", "X"], ["POS_Y", "Y"], ["POS_Z", "Z"], ["NEG_X", "-X"], ["NEG_Y", "-Y"], ["NEG_Z", "-Z"]] },
  },
};

/** Descriptors (as forma-ui's paramControls() takes them) for the text properties of `modifier`. */
export function choiceDescriptors(modifier, objectNames = []) {
  const table = MODIFIER_CHOICES[modifier.type] ?? {};
  return Object.entries(table).filter(([id]) => id in (modifier.properties ?? {})).map(([id, choice]) => ({
    id, label: choice.label, type: 'enum', hidden: false,
    enumItems: choice.object
      ? [{ id: '', label: '—' }, ...objectNames.map(name => ({ id: name, label: name }))]
      : choice.items.map(([value, label]) => ({ id: value, label })),
  }));
}

/** Is `property` an object field of this modifier type (its empty choice means none)? */
export const isObjectChoice = (type, property) => Boolean(MODIFIER_CHOICES[type]?.[property]?.object);
