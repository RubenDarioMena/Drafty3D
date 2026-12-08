import { FormaScriptError, spellingHint } from './errors.js';
import { mathFunctions } from './evaluate.js';
import { lexScript } from './lexer.js';
import { editVerbs, primitives, scriptVerbs, stepVerbs } from './verbs.js';

const units = new Set(['m', 'cm', 'mm']);
const domains = new Set(['faces', 'edges', 'verts']);
const stepSpelling = word => word.replace(/^\+/, '');
export const checkSources = new WeakMap();

export function parseScript(text) {
  return { statements: Array.from(readStatements(text), entry => entry.statement) };
}

export function* readStatements(text) {
  const { source, lines } = lexScript(text);
  for (const [index, { line, tokens }] of lines.entries()) {
    const statement = new LineParser(source, line, tokens).parse();
    yield { statement, source, tokens, last: index + 1 === lines.length };
  }
}

class LineParser {
  constructor(source, line, tokens) {
    this.source = source;
    this.line = line;
    this.tokens = tokens;
    this.index = 0;
  }

  peek(ahead = 0) {
    return this.tokens[this.index + ahead] ?? this.tokens.at(-1);
  }

  take() {
    return this.tokens[this.index++];
  }

  match(text) {
    return this.peek().text === text ? this.take() : null;
  }

  location(token) {
    const location = { line: this.line, col: token.col };
    if (token.line !== this.line) location.physicalLine = token.line;
    return location;
  }

  fail(message, token = this.peek(), hint = null) {
    throw new FormaScriptError(this.location(token), message, hint);
  }

  require(text) {
    return this.match(text) ?? this.fail(`expected '${text}'`);
  }

  name(label = 'a name') {
    if (this.peek().kind !== 'word') this.fail(`expected ${label}`);
    return this.take();
  }

  parse() {
    const first = this.name('a statement');
    const statement = this.peek().text === '=' || this.peek().text === '|'
      ? this.objectStatement(first.text)
      : this.keywordStatement(first.text);
    if (this.peek().kind !== 'end') this.fail('expected end of line');
    return { line: this.line, ...statement };
  }

  keywordStatement(type) {
    switch (type) {
      case 'units': {
        if (!units.has(this.peek().text)) this.fail("expected 'm', 'cm', or 'mm' after 'units'");
        return { type, unit: this.take().text };
      }
      case 'let': {
        const name = this.name().text;
        this.require('=');
        return { type, name, value: this.expression() };
      }
      case 'join':
      case 'delete':
      case 'open': {
        const names = [this.name().text];
        if (type === 'join') names.push(this.name().text);
        while (this.peek().kind === 'word') names.push(this.take().text);
        return { type, names };
      }
      case 'material':
        return { type, name: this.name().text, args: this.args() };
      case 'expect':
        return this.expectStatement();
      case 'query':
        return this.queryStatement();
      default:
        return this.fail("expected '=' or '|' after the target name");
    }
  }

  objectStatement(target) {
    if (!this.match('=')) return { target, create: null, steps: this.steps() };

    const source = this.name('a creation verb');
    const verb = source.text;
    if (verb === 'copy') return { type: 'copy', target, source: this.name().text, args: this.args() };
    if (!primitives.has(verb)) this.fail(`unknown source '${verb}'`, source, spellingHint(verb, [...primitives]));
    const positional = verb === 'profile' ? [this.list(this.require('['))] : [];
    return { target, create: { verb, args: this.args(positional) }, steps: this.steps() };
  }

  steps() {
    const steps = [];
    let selected = false;
    while (this.match('|')) {
      const start = this.peek();
      const plus = this.match('+');
      if (plus && this.peek().start !== plus.end) this.fail("expected a modifier name immediately after '+'");
      const verb = (plus?.text ?? '') + this.name('a step verb').text;
      if (!stepVerbs.has(verb)) {
        const hint = primitives.has(verb) ? null : spellingHint(verb, scriptVerbs, stepSpelling);
        this.fail(`unknown step '${verb}'`, start, hint);
      }
      if (!selected && editVerbs.has(verb)) {
        this.fail(`'${verb}' needs a selection: add 'select faces …' before it on this line`, start);
      }
      if (verb === 'select') {
        steps.push({ verb, args: this.selector() });
        selected = true;
      } else {
        steps.push({ verb, args: this.stepArgs(verb) });
      }
    }
    return steps;
  }

  stepArgs(verb) {
    if (verb === 'cmd') return this.args([this.name('a command id').text], true);
    if (verb === 'symmetrize') {
      const sign = this.peek();
      const axis = this.peek(1);
      // Signed directions are words specific to symmetrize, not arithmetic.
      if ((sign.text === '+' || sign.text === '-') && /^[xyz]$/.test(axis.text) && sign.end === axis.start) {
        this.take();
        this.take();
        return this.args([sign.text + axis.text]);
      }
    }
    return this.args();
  }

  selector() {
    if (!domains.has(this.peek().text)) this.fail("expected 'faces', 'edges', or 'verts' after 'select'");
    const domain = this.take().text;
    const start = this.peek();
    while (!this.atStepEnd()) this.take();
    let end = this.tokens[this.index - 1];
    const previous = this.tokens[this.index - 2];
    let operation = 'set';
    if ((end.text === 'add' || end.text === 'sub') && previous.end < end.start) {
      operation = end.text;
      end = previous;
    }
    if (end.start < start.start) this.fail('expected a selector', start);
    return { domain, selector: this.source.slice(start.start, end.end), operation };
  }

  atStepEnd() {
    return this.peek().kind === 'end' || this.peek().text === '|';
  }

  args(positional = [], namedOnly = false) {
    const fields = [];
    while (!this.atStepEnd()) {
      if (this.peek().kind === 'word' && this.peek(1).text === '=') {
        const name = this.take().text;
        this.take();
        fields.push([name, this.expression()]);
      } else {
        if (namedOnly) this.fail("expected a named argument ('property=value')");
        positional.push(this.expression());
      }
    }
    if (positional.length) fields.push(['$positional', positional]);
    return Object.fromEntries(fields);
  }

  expectStatement() {
    const target = this.name().text;
    const checks = [];
    do {
      const start = this.peek().start;
      const check = this.check();
      checkSources.set(check, this.source.slice(start, this.tokens[this.index - 1].end));
      checks.push(check);
    } while (this.peek().kind !== 'end');
    return { type: 'expect', target, checks };
  }

  check() {
    const token = this.name('an expect check');
    const type = token.text;
    if (type === 'solid' || type === 'open') return { type };
    if (type === 'clear' || type === 'touches') {
      const other = this.name().text;
      if (type === 'touches') return { type, other };
      this.require('>=');
      return { type, other, value: this.expression() };
    }
    if (!['g', 'shells', 'size', 'vol', 'faces'].includes(type)) this.fail(`unknown expect check '${type}'`, token);
    this.require(type === 'faces' ? '<=' : '=');
    const value = this.expression();
    if ((type === 'size' || type === 'vol') && this.match('tol')) {
      this.require('=');
      const tolerance = this.expression();
      return { type, value, tolerance, relative: type === 'vol' && !!this.match('%') };
    }
    return { type, value };
  }

  queryStatement() {
    const token = this.name('a query type');
    const query = token.text;
    if (!['clearance', 'section', 'measure'].includes(query)) this.fail(`unknown query '${query}'`, token);
    const target = this.name().text;
    const statement = { type: 'query', query, target };
    if (query === 'clearance') statement.other = this.name().text;
    if (query === 'section') {
      this.require('z');
      this.require('=');
      statement.args = { z: this.expression() };
    }
    return statement;
  }

  // Precedence climbing implements term and expr with left-associative operators.
  expression(minPrecedence = 1) {
    let left = this.factor();
    for (;;) {
      const operator = this.peek();
      const precedence = binaryPrecedence[operator.text] ?? 0;
      if (precedence < minPrecedence) return left;
      this.take();
      const right = this.expression(precedence + 1);
      left = { type: 'binary', op: operator.text, left, right, ...this.location(operator) };
    }
  }

  factor() {
    const token = this.peek();
    if (this.match('-')) return { type: 'negate', value: this.factor(), ...this.location(token) };
    if (this.match('(')) {
      const first = this.expression();
      if (this.match(',')) {
        const items = this.finishItems([first, this.expression()], token, ')');
        return { type: 'tuple', items };
      }
      this.close(token, ')');
      return first;
    }
    if (this.match('[')) return this.list(token);
    if (token.kind === 'number') {
      const value = Number(this.take().text);
      if (!Number.isFinite(value)) this.fail('number is outside the supported range', token);
      return value;
    }
    if (token.kind === 'word') {
      const name = this.take().text;
      if (Object.hasOwn(mathFunctions, name) && this.peek().text === '(') {
        const open = this.take();
        const args = this.finishItems([this.expression()], open, ')');
        return { type: 'call', name, args, ...this.location(token) };
      }
      return { type: 'name', name, ...this.location(token) };
    }
    this.fail('expected an expression');
  }

  list(open) {
    if (this.match(']')) return { type: 'list', items: [] };
    const value = this.expression();
    if (this.peek().text !== 'for') return { type: 'list', items: this.finishItems([value], open, ']') };
    const clauses = [];
    while (this.match('for')) {
      const name = this.name().text;
      this.require('in');
      const range = this.require('range');
      const paren = this.require('(');
      const args = this.finishItems([this.expression()], paren, ')');
      if (args.length > 3) this.fail('range expects one to three arguments', range);
      clauses.push({ name, args, ...this.location(range) });
    }
    this.close(open, ']');
    return { type: 'comprehension', value, clauses };
  }

  finishItems(items, open, close) {
    while (this.match(',')) items.push(this.expression());
    this.close(open, close);
    return items;
  }

  close(open, close) {
    if (this.match(close)) return;
    const last = this.tokens[this.index - 1];
    const preceding = this.source.slice(open.start, last.end).replace(/\s+/g, ' ');
    this.fail(`expected '${close}' after ${preceding}`);
  }
}

const binaryPrecedence = Object.freeze({ __proto__: null, '+': 1, '-': 1, '*': 2, '/': 2 });
