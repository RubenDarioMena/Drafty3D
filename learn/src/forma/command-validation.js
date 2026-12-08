import { resolveCommandDescriptors } from './command-descriptors.js';

export class FormaParameterError extends TypeError {
  constructor(commandId, paramId, reason) {
    super(`${commandId}.${paramId}: ${reason}`);
    this.name = 'FormaParameterError';
    this.commandId = commandId;
    this.paramId = paramId;
    this.reason = reason;
  }
}

export class FormaCommandError extends Error {
  constructor(commandId, cause) {
    super(cause?.message ?? String(cause), { cause });
    this.name = 'FormaCommandError';
    this.commandId = commandId;
  }
}

const isRecord = value => value !== null && typeof value === 'object' &&
  [Object.prototype, null].includes(Object.getPrototypeOf(value));
const isValue = {
  boolean: value => typeof value === 'boolean', string: value => typeof value === 'string',
  integer: Number.isInteger, number: Number.isFinite,
  'selection-id': value => typeof value === 'string' || Number.isInteger(value),
  'number-or-vector': value => Number.isFinite(value) || Array.isArray(value),
  scalar: value => Number.isFinite(value) || typeof value === 'boolean' || typeof value === 'string',
  vector: Array.isArray, record: isRecord,
};

export function parameterValue(parameter, value, fail) {
  if (value === null && parameter.nullable) return value;
  const clamp = number => Math.max(parameter.hardMin ?? -Infinity, Math.min(parameter.hardMax ?? Infinity, number));
  switch (parameter.type) {
    case 'enum':
      if (typeof value !== 'string') fail('wrong-type');
      if (!parameter.enumItems.some(item => item.id === value)) fail('unknown-enum-value');
      return value;
    case 'enum-flag': {
      const values = parameter.scalarFlag && typeof value === 'string' ? [value] : value;
      if (!Array.isArray(values) || !Array.from(values).every(isValue.string)) fail('wrong-type');
      if (!values.every(item => parameter.enumItems.some(choice => choice.id === item))) fail('unknown-enum-value');
      return [...new Set(values)];
    }
    default: {
      if (parameter.allowedValues && !parameter.allowedValues.includes(value) && isValue[parameter.type](value)) {
        fail('unsupported-value');
      }
      if (parameter.encoding === 'json' && isRecord(value)) return value;
      if (parameter.encoding === 'json' && typeof value === 'string') {
        let decoded;
        try { decoded = JSON.parse(value); } catch { fail('wrong-type'); }
        if (!isRecord(decoded)) fail('wrong-type');
        return decoded;
      }
      const type = [parameter.type, ...(parameter.variants ?? [])].find(kind => isValue[kind](value));
      if (!type) fail('wrong-type');
      if (type === 'vector') {
        const element = isValue[parameter.elementType ?? 'number'];
        const hasValidSize = parameter.size === null || value.length === parameter.size ||
          parameter.alternateSizes?.includes(value.length);
        if (!hasValidSize || !Array.from(value).every(element)) {
          fail('wrong-type');
        }
        return parameter.elementType === 'integer' || !parameter.elementType || parameter.elementType === 'number'
          ? value.map(clamp) : value;
      }
      return type === 'number' || type === 'integer' ? clamp(value) : value;
    }
  }
}

export function validateCommandParams(command, params, state) {
  const fail = (id, reason) => { throw new FormaParameterError(command.id, id, reason); };
  if (!isRecord(params)) fail(null, 'wrong-type');
  const descriptors = new Map(resolveCommandDescriptors(command, state).map(param => [param.id, param]));
  const supplied = new Map();
  function visit(input, prefix = '') {
    for (const [key, value] of Object.entries(input)) {
      const id = prefix + key;
      const descriptor = descriptors.get(id);
      if (!descriptor) {
        if (![...descriptors.keys()].some(candidate => candidate.startsWith(id + '.'))) {
          fail(id, 'unknown-parameter');
        }
        if (!isRecord(value)) fail(id, 'wrong-type');
        visit(value, id + '.');
        continue;
      }
      if (value === undefined && descriptor.optional) continue;
      const validated = parameterValue(descriptor, value, reason => fail(id, reason));
      let copy;
      try { copy = structuredClone(validated); } catch { fail(id, 'wrong-type'); }
      supplied.set(id, copy);
    }
  }
  visit(params);
  return Object.fromEntries(supplied);
}

export function mergeCommandParams(command, defaults, supplied) {
  const values = { ...structuredClone(defaults), ...supplied };
  for (const parameter of command.params) {
    if (!parameter.componentOf || !Object.hasOwn(supplied, parameter.id)) continue;
    const id = parameter.componentOf;
    delete values[parameter.id];
    if (Object.hasOwn(supplied, id)) continue;
    const vector = values[id] ?? command.params.find(param => param.id === id).default;
    values[id] = [...vector];
    values[id][parameter.componentIndex] = supplied[parameter.id];
  }
  return values;
}
