import { FormaScriptError, spellingHint } from './errors.js';

const radians = degrees => degrees * (Math.PI / 180);
export const mathFunctions = {
  sin: [value => Math.sin(radians(value)), 1],
  cos: [value => Math.cos(radians(value)), 1],
  tan: [value => Math.tan(radians(value)), 1],
  atan2: [(y, x) => Math.atan2(y, x) * (180 / Math.PI), 2],
  sqrt: [Math.sqrt, 1],
  abs: [Math.abs, 1],
  min: [Math.min],
  max: [Math.max],
  floor: [Math.floor, 1],
};

const constants = { pi: Math.PI, true: true, false: false };

export function evaluateExpression(node, env = {}) {
  if (typeof node !== 'object') return node;
  switch (node.type) {
    case 'let': {
      const value = evaluateExpression(node.value, env);
      Object.defineProperty(env, node.name, { value, enumerable: true, configurable: true, writable: true });
      return value;
    }
    case 'name': {
      const { name } = node;
      if (Object.hasOwn(env, name)) return env[name];
      if (Object.hasOwn(constants, name)) return constants[name];
      throw new FormaScriptError(node, `unknown name '${name}'`, spellingHint(name, Object.keys(env)));
    }
    case 'tuple':
    case 'list':
      return node.items.map(item => evaluateExpression(item, env));
    case 'negate':
      return -number(node.value, env, node);
    case 'binary': {
      const left = number(node.left, env, node);
      const right = number(node.right, env, node);
      return binaryOperators[node.op](left, right);
    }
    case 'call': {
      const [fn, arity] = mathFunctions[node.name];
      if (arity !== undefined && node.args.length !== arity) {
        throw new FormaScriptError(node, `'${node.name}' expects ${arity} ${arity === 1 ? 'argument' : 'arguments'}`);
      }
      return fn(...node.args.map(arg => number(arg, env, node)));
    }
    case 'comprehension': {
      const result = [];
      collect(node, env, 0, result);
      return result;
    }
    default:
      throw new TypeError(`Unknown expression node '${node.type}'`);
  }
}

const binaryOperators = {
  '+': (left, right) => left + right,
  '-': (left, right) => left - right,
  '*': (left, right) => left * right,
  '/': (left, right) => left / right,
};

function number(node, env, location) {
  const value = evaluateExpression(node, env);
  if (typeof value !== 'number') throw new FormaScriptError(location, 'expected a numeric operand');
  return value;
}

function collect(node, env, depth, result) {
  const clause = node.clauses[depth];
  if (!clause) {
    result.push(evaluateExpression(node.value, env));
    return;
  }

  const bounds = clause.args.map(arg => evaluateExpression(arg, env));
  if (!bounds.every(Number.isSafeInteger)) throw new FormaScriptError(clause, 'range arguments must be safe integers');
  const [start, stop, step = 1] = bounds.length === 1 ? [0, bounds[0]] : bounds;
  if (step === 0) throw new FormaScriptError(clause, 'range step cannot be zero');
  const scope = { ...env, [clause.name]: start };
  const inRange = step > 0 ? value => value < stop : value => value > stop;
  for (let value = start; inRange(value); value += step) {
    scope[clause.name] = value;
    collect(node, scope, depth + 1, result);
  }
}

export function resolveArgs(step, env = {}) {
  return Object.fromEntries(Object.entries(step.args).map(([key, value]) => [
    key,
    key === '$positional' ? value.map(arg => evaluateExpression(arg, env)) : evaluateExpression(value, env),
  ]));
}
