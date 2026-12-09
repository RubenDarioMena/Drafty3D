import { MATERIAL_DEFAULTS } from '../materials/material.js';
import rna from './command-rna-data.js';

const rnaTypes = { BOOLEAN: 'boolean', INT: 'integer', FLOAT: 'number', STRING: 'string', ENUM: 'enum', COLLECTION: 'vector' };
const axes = ['X', 'Y', 'Z'];
const orientations = ['GLOBAL', 'LOCAL', 'NORMAL', 'VIEW', 'CURSOR'];
const pivots = ['MEDIAN', 'BOUNDING_BOX_CENTER', 'CURSOR', 'INDIVIDUAL_ORIGINS', 'ACTIVE_ELEMENT', 'CENTER'];
const falloffs = ['SMOOTH', 'SPHERE', 'ROOT', 'INVERSE_SQUARE', 'SHARP', 'LINEAR', 'CONSTANT', 'RANDOM'];
const vector = (size, defaultValue = null, elementType = 'number') => ({
  type: 'vector', size, default: defaultValue, elementType,
});
const json = defaultValue => ({ type: 'string', encoding: 'json', default: defaultValue, hidden: true });
const integer = (value = 0) => ({ type: 'integer', default: value });
const choice = (ids, value = ids[0]) => ({ default: value, choices: ids });
const activeObject = state => state?.objects.find(object => object.name === state.active);
const shapeKeys = state => {
  const mesh = activeObject(state)?.mesh;
  return (mesh?.shapeKeys ?? mesh?.shape_keys ?? mesh?.keyBlocks ?? []).map(key => key.name);
};
const vertexGroups = state => (activeObject(state)?.mesh?.vertexGroups ?? []).map(group =>
  typeof group === 'string' ? group : group.name);
const collections = state => state?.collections.map(collection => collection.name) ?? [];
const namedOrientations = state => Object.keys(state?.transformOrientations ?? {});
const dynamicItems = {
  orient_type: () => orientations, orient_matrix_type: () => orientations,
  orientation: namedOrientations, collection: collections, shape: shapeKeys, group: vertexGroups,
  group_select_mode: () => ['ACTIVE', 'ALL'],
};
const collectionTarget = { collection: { default: '', dynamic: collections, optional: true },
  collection_uid: integer(-1), collection_index: integer(), name: { type: 'string', default: null, optional: true } };
const parent = { type: 'string', default: null, optional: true };
const lightmap = parameter => ({ rnaId: parameter });
const pathEndpoints = Object.fromEntries(['vert', 'edge', 'face'].flatMap(domain =>
  ['start', 'end'].map(end => [`${domain}_${end}`, { ...integer(), optional: true, hidden: true }])));
const materialParams = Object.fromEntries(Object.entries(MATERIAL_DEFAULTS).flatMap(([key, value]) =>
  value === undefined ? [[key, { ...json(null), optional: true }]] : [[key, { default: value, optional: true }]]));
const transform = {
  pivot_point: choice(pivots),
  pivot: { ...vector(3), optional: true, hidden: true },
};
const modifierValue = { type: 'number', default: null, hidden: true,
  variants: ['boolean', 'string', 'vector'], nullable: true };

// Forma extensions and intentional differences from the Blender operator.
const overrides = {
  'forma.mesh_from_data': {
    name: { optional: true },
    vertices: { ...vector(null, null, 'number-or-vector'), unit: 'LENGTH', hidden: true },
    faces: { ...vector(null, null, 'vector'), hidden: true },
    edges: { ...vector(null, [], 'vector'), optional: true, hidden: true },
    location: { ...vector(3), subtype: 'TRANSLATION', unit: 'LENGTH', optional: true },
    rotation: { ...vector(3), subtype: 'EULER', unit: 'ROTATION', optional: true },
  },
  'forma.select': {
    ids: { ...vector(null, [], 'selection-id'), hidden: true },
    active: { type: 'string', default: null, variants: ['integer'], nullable: true, hidden: true },
  },
  'forma.modal_transform': {
    value: { ...vector(3), variants: ['number'] },
    orient_type: choice(orientations), select_mode: choice(['VERT', 'EDGE', 'FACE']),
    constraint_axis: { ...vector(3, null, 'boolean'), hidden: true },
    view_quaternion: { ...vector(4), hidden: true }, active_element: json(null),
    snap_offset: { ...vector(3), hidden: true }, ...transform,
  },
  'collection.create': { parent },
  'collection.objects_remove': collectionTarget, 'collection.objects_remove_active': collectionTarget,
  'object.collection_add': { parent },
  'object.collection_link': collectionTarget, 'object.collection_remove': collectionTarget,
  'object.collection_unlink': collectionTarget, 'object.hide_collection': collectionTarget,
  'object.move_to_collection': { ...collectionTarget, parent },
  'object.link_to_collection': { ...collectionTarget, parent },
  'outliner.collection_hide': { ...collectionTarget, hide: { type: 'boolean', default: null } }, 'outliner.collection_hierarchy_delete': collectionTarget,
  'outliner.collection_exclude_set': collectionTarget, 'outliner.collection_exclude_clear': collectionTarget,
  'object.select_set': { name: { nullable: true } },
  'object.rename': { object: { type: 'string', default: null, optional: true, hidden: true } },
  'object.modifier_add': { settings: json({}) },
  'object.modifier_toggle': { show_viewport: { type: 'boolean', default: null } },
  'object.modifier_convert': { particle_paths: { ...vector(null, [], 'vector'), hidden: true } },
  'object.modifier_set_property': { value: { ...modifierValue, elementType: 'scalar' } },
  'object.shape_key_set_property': { index: integer(-1), value: { ...modifierValue, nullable: false } },
  'object.visual_transform_apply': { world_matrices: json({}) },
  'object.modifier_apply': { frame: integer(1) }, 'object.modifier_apply_as_shapekey': { frame: integer(1) },
  'object.shape_key_mirror': { use_topology: { choices: [false] } },
  'material.new': { ...materialParams, blendMode: choice(['OPAQUE', 'MASK', 'BLEND']) },
  'mesh.attribute_set': { value: { ...modifierValue, default: null, optional: true } },
  'mesh.select_by_attribute': { value: { ...modifierValue, default: 0 }, extend: { default: false } },
  'mesh.bisect': { plane_co: vector(3, [0, 0, 0]), plane_no: vector(3, [0, 0, 1]) },
  'mesh.bevel': {
    affect: choice(['EDGES']), offset_type: choice(['OFFSET']), profile_type: choice(['SUPERELLIPSE']),
    profile: { hardMin: 0.5, softMin: 0.5, hardMax: 1 - Number.EPSILON / 2, softMax: 1 - Number.EPSILON / 2 },
  },
  'mesh.bridge_edge_loops': {
    number_cuts: { hardMax: 0, softMax: 0 }, use_merge: { choices: [false] },
  },
  'sculpt.brush_stroke': {
    stroke: { ...vector(null, [], 'vector'), hidden: true },
    strength: { type: 'number', default: null, nullable: true, optional: true, hardMin: 0, hardMax: 1 },
  },
  'paint.mask_box_gesture': { view: json(null) }, 'paint.mask_line_gesture': { view: json(null) },
  'paint.mask_lasso_gesture': { view: json(null), path: { ...vector(null, [], 'vector'), hidden: true } },
  'sculpt.project_line_gesture': { view: json(null) },
  'sculpt.trim_box_gesture': { view: json(null), cursor_location: { ...vector(3), optional: true, hidden: true } },
  'sculpt.trim_line_gesture': { view: json(null), cursor_location: { ...vector(3), optional: true, hidden: true } },
  'sculpt.trim_lasso_gesture': { view: json(null), path: { ...vector(null, [], 'vector'), hidden: true },
    cursor_location: { ...vector(3), optional: true, hidden: true } },
  'mesh.knife_project': { points: { ...vector(null, [], 'vector'), hidden: true }, view: json(null) },
  'mesh.knife_tool': { points: { ...vector(null, [], 'vector'), hidden: true }, view: json(null) },
  'mesh.loopcut': { edge: integer() }, 'mesh.loopcut_slide': { edge: integer() },
  'mesh.merge': { cursor: { ...vector(3), optional: true, hidden: true } },
  'mesh.rip': { side: { ...vector(3, [1, 0, 0]), optional: true } },
  'mesh.select_face_by_sides': { type: choice(['EQUAL', 'NOTEQUAL', 'GREATER', 'LESS']) },
  'mesh.separate': { selectedFaces: { ...vector(null, [], 'integer'), optional: true, hidden: true },
    selected_faces: { ...vector(null, [], 'integer'), optional: true, hidden: true } },
  'mesh.shortest_path_select': pathEndpoints, 'mesh.shortest_path_pick': pathEndpoints,
  'mesh.sort_elements': { elements: { scalarFlag: true } },
  'transform.mirror': { axis: choice(axes) },
  'transform.resize': transform, 'transform.rotate': { ...transform, axis: { ...choice(axes, 'Z'), optional: true } },
  'transform.translate': transform,
  'transform.select_orientation': { orientation: { choices: orientations, dynamic: namedOrientations } },
  'transform.transform': { mode: choice(['TRANSLATION', 'ROTATION', 'RESIZE']), value: { alternateSizes: [3] } },
  'uv.align_rotation': { aspect_y: { default: 1 } },
  'uv.follow_active_quads': { active_face: integer(), activeFace: { ...integer(), optional: true, hidden: true } },
  'uv.lightmap_pack': {
    share_tex_space: lightmap('PREF_PACK_IN_ONE'), pref_new_uv_layer: lightmap('PREF_NEW_UVLAYER'),
    pref_pack_quality: lightmap('PREF_BOX_DIV'), pref_margin_div: lightmap('PREF_MARGIN_DIV'),
  },
  'uv.select_all': { action: { hidden: false } },
  'uv.select_edge_ring': { uv_select_mode: choice(['VERTEX', 'EDGE', 'FACE', 'ISLAND']) },
  'uv.select_loop': { uv_select_mode: choice(['VERTEX', 'EDGE', 'FACE', 'ISLAND']) },
  'uv.sphere_project': { radius: { default: 1, subtype: 'DISTANCE', unit: 'LENGTH', hardMin: Number.MIN_VALUE } },
};

const extensionChoices = {
  axis: axes, orient_axis: axes, orient_type: orientations, pivot_point: pivots,
  proportional_edit_falloff: falloffs, sticky_select_mode: ['DISABLED', 'SHARED_LOCATION', 'SHARED_VERTEX'],
  align: ['WORLD', 'VIEW', 'CURSOR'],
};

export function rnaProperties(id) {
  const properties = new Map();
  function visit(entries, prefix = '') {
    for (const entry of entries) {
      const key = prefix + entry.identifier;
      if (entry.properties) visit(entry.properties, key + '.');
      else if (rnaTypes[entry.type]) properties.set(key, entry);
    }
  }
  visit(rna[id]?.properties ?? []);
  return properties;
}

const humanize = id => id.split('.').at(-1).toLowerCase().replaceAll('_', ' ')
  .replace(/^./, letter => letter.toUpperCase());
const enumItem = (id, label = id === '' ? 'Automatic' : humanize(id)) => ({ id, label, description: '' });
const rnaItem = ({ identifier, name, description }) => ({ id: identifier, label: name, description });

export function buildCommandDescriptors(id, defaults, choices) {
  return buildDescriptors(rnaProperties(id), defaults, choices, overrides[id] ?? {});
}

export function buildDescriptors(properties, defaults, choices, settings) {
  const keys = new Set([...properties.keys(), ...Object.keys(defaults), ...Object.keys(settings)]);
  const params = [];
  const resolvers = new Map();
  for (const key of [...keys].sort()) {
    const override = settings[key] ?? {};
    const match = key.match(/^(.*)\.([xyzw])$/);
    const component = match && properties.get(match[1])?.array_length > 0;
    const property = properties.get(override.rnaId ?? (component ? match[1] : key));
    const declared = Object.hasOwn(defaults, key);
    let value = Object.hasOwn(override, 'default') && !declared ? override.default
      : declared ? defaults[key] : property?.default;
    const isArray = !component && property?.array_length > 0;
    const items = property?.enum_items.map(rnaItem) ?? [];
    const dynamic = override.dynamic ?? (property?.type === 'ENUM' && !items.length
      ? dynamicItems[key.split('.').at(-1)] : undefined);
    const supported = override.choices ?? choices[key] ??
      (!property && typeof value === 'string' ? extensionChoices[key.split('.').at(-1)] : undefined);
    const type = override.type ?? (isArray ? 'vector' : property?.is_enum_flag ? 'enum-flag'
      : property ? rnaTypes[property.type] : supported || dynamic ? 'enum'
      : Array.isArray(value) ? 'vector' : value === null ? 'string' : typeof value);
    const elementType = override.elementType ?? (property?.type === 'COLLECTION' ? 'record' : isArray ? rnaTypes[property.type]
      : type === 'vector' ? (value?.every(item => typeof item === 'boolean') && value.length ? 'boolean' : 'number') : undefined);
    const enumParam = type === 'enum' || type === 'enum-flag';
    const ids = supported ?? items.map(item => item.id);
    const available = new Map(items.map(item => [item.id, item]));
    const enumItems = enumParam ? ids.map(item => available.get(item) ?? enumItem(item)) : [];
    const unavailable = supported ? items.filter(item => !supported.includes(item.id)) : [];
    if (type === 'enum-flag' && !Array.isArray(value)) {
      value = override.scalarFlag && ids.includes(value) ? [value] : property?.default ?? [];
    }
    if (type === 'vector' && value !== null && !Array.isArray(value)) value = property?.default;
    if (type === 'enum' && !dynamic && !ids.includes(value)) value = ids[0];
    if (dynamic) {
      if (value === '' && !ids.includes('')) enumItems.unshift(enumItem(''));
      resolvers.set(key, dynamic);
    }
    const hardMin = override.hardMin ?? property?.hard_min ?? null;
    const hardMax = override.hardMax ?? property?.hard_max ?? null;
    params.push({
      id: key, label: property?.name || humanize(key), description: property?.description ?? '', type,
      subtype: override.subtype ?? (property?.subtype !== 'NONE' ? property?.subtype ?? null : null),
      unit: override.unit ?? property?.unit ?? 'NONE', default: structuredClone(value),
      hardMin, hardMax, softMin: override.softMin ?? property?.soft_min ?? hardMin,
      softMax: override.softMax ?? property?.soft_max ?? hardMax,
      step: property?.step ?? null, precision: property?.precision ?? null,
      size: override.size ?? (isArray ? property.array_length : type === 'vector' && value?.length ? value.length : null),
      enumItems, hidden: override.hidden ?? Boolean(property?.is_hidden || component || !declared && !override.dynamic),
      ...(elementType ? { elementType } : {}),
      ...(override.alternateSizes ? { alternateSizes: override.alternateSizes } : {}),
      ...(component ? { componentOf: match[1], componentIndex: 'xyzw'.indexOf(match[2]) } : {}),
      ...(unavailable.length ? { unsupportedEnumItems: unavailable } : {}),
      ...(override.choices && !enumParam ? { allowedValues: override.choices } : {}),
      ...(override.encoding ? { encoding: override.encoding } : {}),
      ...(override.variants ? { variants: override.variants } : {}),
      ...(override.scalarFlag ? { scalarFlag: true } : {}),
      ...(override.optional ? { optional: true } : {}),
      ...(override.nullable ?? value === null ? { nullable: true } : {}),
    });
  }
  return { params, resolvers };
}

export function resolveCommandDescriptors(command, state) {
  return command.params.map(parameter => {
    const resolver = command.resolvers.get(parameter.id);
    if (!resolver) return parameter;
    const items = new Map(parameter.enumItems.map(item => [item.id, item]));
    for (const value of resolver(state)) {
      if (!items.has(value)) items.set(value, enumItem(value, value));
    }
    return { ...parameter, enumItems: [...items.values()] };
  });
}

export function commandMetadata(id, label) {
  return { label: rna[id]?.name ?? label, description: rna[id]?.description ?? label,
    category: id.split('.')[0] };
}
