import { ModifierStack } from '../modifiers/stack.js';
import { buildDescriptors } from './command-descriptors.js';
import { FormaParameterError, parameterValue } from './command-validation.js';
import rna from './modifier-rna-data.js';

// Forma's persisted setting names predate the RNA catalog.
const aliases = {
  BEVEL: { width: 'amount', angle_limit: 'angle', use_clamp_overlap: 'clamp_overlap' },
  SOLIDIFY: { use_rim: 'rim_fill' },
  SIMPLE_DEFORM: { deform_method: 'mode', deform_axis: 'axis' },
  ARRAY: { relative_offset_displace: ['factor_x', 'factor_y', 'factor_z'] },
  MIRROR: { use_axis: ['axis_x', 'axis_y', 'axis_z'], use_mirror_merge: 'merge', merge_threshold: 'merge_distance' },
};
const degreeFields = { BEVEL: 'angle', SIMPLE_DEFORM: 'angle' };
const catalogs = new Map();

function catalog(type) {
  if (!Object.hasOwn(rna, type)) return null;
  if (catalogs.has(type)) return catalogs.get(type);
  const defaults = { show_render: true, ...new ModifierStack(null).add(type) };
  const properties = new Map();
  const values = {};
  const settings = {};
  for (const property of rna[type]) {
    const id = property.identifier;
    const storage = aliases[type]?.[id] ?? id;
    const keys = Array.isArray(storage) ? storage : [storage];
    if (!keys.every(key => Object.hasOwn(defaults, key)) && id !== 'name') continue;
    const value = Array.isArray(storage) ? keys.map(key => defaults[key]) : defaults[storage] ?? property.default;
    properties.set(id, property);
    values[id] = storage !== id && degreeFields[type] === storage ? value * Math.PI / 180 : value;
    if (property.type === 'POINTER') settings[id] = { type: 'string', nullable: true };
    for (const [index, key] of keys.entries()) {
      if (key !== id) settings[key] = { hidden: true };
      let field = Array.isArray(storage) ? { ...property, array_length: 0 } : property;
      if (degreeFields[type] === key) {
        field = { ...field, unit: 'NONE', subtype: 'NONE' };
        for (const range of ['hard_min', 'hard_max', 'soft_min', 'soft_max']) field[range] *= 180 / Math.PI;
      }
      properties.set(key, field);
      values[key] = Array.isArray(storage) ? value[index] : value;
    }
  }
  // Include editable Forma settings without a native RNA counterpart.
  const extensions = Object.entries(defaults).filter(([id, value]) =>
    !Object.hasOwn(values, id) && id !== 'type' && value !== null &&
    !['is_bind', 'is_bound', 'projectors'].includes(id));
  Object.assign(values, Object.fromEntries(extensions));
  const { params } = buildDescriptors(properties, values, {}, settings);
  const result = new Map(params.map(param => [param.id, param]));
  catalogs.set(type, result);
  return result;
}

export function modifierDescriptors(type) {
  const properties = catalog(type);
  return properties ? [...properties.values()] : null;
}

export function setModifierProperty(modifier, params) {
  const { property, value } = params;
  const descriptor = catalog(modifier.type)?.get(property);
  const fail = (id, reason) => { throw new FormaParameterError('object.modifier_set_property', id, reason); };
  if (!descriptor) fail('property', 'unknown-parameter');
  const validated = parameterValue(descriptor, value, reason => fail('value', reason));
  params.value = validated;
  const storage = aliases[modifier.type]?.[property] ?? property;
  if (Array.isArray(storage)) {
    storage.forEach((key, i) => { modifier[key] = validated[i]; });
  } else {
    modifier[storage] = storage !== property && degreeFields[modifier.type] === storage
      ? validated * 180 / Math.PI : validated;
  }
}
