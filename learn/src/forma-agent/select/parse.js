const tokenPattern = /\s+|[A-Za-z_][A-Za-z0-9_.]*|[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?|[<>]=?|[=(),:]|./sy;
export const tagNamePattern = /^[A-Za-z_][A-Za-z0-9_]*$/;
const axes = ['x', 'y', 'z'];
const atoms = new Set(['all', 'top', 'bottom', 'front', 'back', 'left', 'right',
  'vertical', 'horizontal', 'boundary', 'top_rim', 'bottom_rim']);

export class FormaSelectError extends Error {
  constructor(message) {
    super(message);
    this.name = 'FormaSelectError';
  }
}

/** Parse a selector expression. Columns are one-based offsets in the input. */
export function parseSelector(text) {
  const scan = new RegExp(tokenPattern);
  let token, column;
  function advance() {
    do {
      column = scan.lastIndex + 1;
      token = scan.exec(text)?.[0];
    } while (token && /^\s/.test(token));
  }
  function fail(expected) {
    throw new FormaSelectError(`selector col ${column}: expected ${expected}`);
  }
  function take(value) {
    if (token !== value) return false;
    advance();
    return true;
  }
  function expect(value) {
    if (!take(value)) fail(`'${value}'`);
  }
  function number(expected = 'number', valid = () => true) {
    const value = Number(token);
    if (!Number.isFinite(value) || !valid(value)) fail(expected);
    advance();
    return value;
  }
  function vector() {
    expect('(');
    const x = number();
    expect(',');
    const y = number();
    expect(',');
    const z = number();
    expect(')');
    return [x, y, z];
  }
  function angle() {
    return number('angle from 0 to 180', value => value >= 0 && value <= 180);
  }
  function comparison(field) {
    const operator = token;
    if (!['<', '<=', '=', '>=', '>'].includes(operator)) fail('comparison operator');
    advance();
    return { kind: 'compare', field, operator, value: number() };
  }
  function atom() {
    if (take('(')) {
      const child = or();
      expect(')');
      return child;
    }
    const kind = token;
    if (atoms.has(kind)) {
      advance();
      return { kind };
    }
    if (take('sides')) {
      if (!take('=')) return { kind };
      return { kind: 'sideCount', value: number('non-negative integer', n => Number.isSafeInteger(n) && n >= 0) };
    }
    if (take('normal')) {
      const direction = vector();
      let tolerance = 10;
      if (take('tol')) {
        expect('=');
        tolerance = angle();
      }
      return { kind, direction, tolerance };
    }
    if (kind === 'min' || kind === 'max') {
      advance();
      if (!axes.includes(token)) fail('axis (x, y, or z)');
      const axis = axes.indexOf(token);
      advance();
      return { kind, axis };
    }
    if (axes.includes(kind) || kind === 'area') {
      advance();
      return comparison(kind);
    }
    if (take('near')) {
      const point = vector();
      let radius;
      if (take('r')) {
        expect('=');
        radius = number('non-negative radius', value => value >= 0);
      }
      return { kind, point, radius };
    }
    if (kind === 'loop' || kind === 'ring') {
      advance();
      expect('near');
      return { kind, point: vector() };
    }
    if (take('sharp')) {
      expect('(');
      const degrees = angle();
      expect(')');
      return { kind, degrees };
    }
    if (take('between')) {
      expect('(');
      const left = or();
      expect(',');
      const right = or();
      expect(')');
      return { kind, left, right };
    }
    if (take('tag')) {
      expect(':');
      if (!tagNamePattern.test(token ?? '')) fail('tag name');
      const name = token;
      advance();
      return { kind, name };
    }
    fail('selector');
  }
  function not() {
    return take('not') ? { kind: 'not', child: not() } : atom();
  }
  function and() {
    let left = not();
    while (take('and')) left = { kind: 'and', left, right: not() };
    return left;
  }
  function or() {
    let left = and();
    while (take('or')) left = { kind: 'or', left, right: and() };
    return left;
  }

  advance();
  const tree = or();
  if (token !== undefined) fail('end of selector');
  return { ...tree, text };
}
