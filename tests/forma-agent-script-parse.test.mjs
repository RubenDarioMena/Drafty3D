import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  evaluateExpression, FormaScriptError, parseScript, resolveArgs, scriptVerbs,
} from '../learn/src/forma-agent/index.js';
import { lexScript } from '../learn/src/forma-agent/script/lexer.js';

function expectError(action, line, col, message, { physicalLine = line, hint = null } = {}) {
  assert.throws(action, error => {
    assert.ok(error instanceof FormaScriptError);
    assert.equal(error.line, line);
    assert.equal(error.col, col);
    assert.equal(error.physicalLine, physicalLine);
    assert.equal(error.message, message);
    assert.equal(error.hint, hint);
    assert.equal(error.toString(), `ERR line ${line} col ${col}: ${message}${hint ? `; ${hint}` : ''}`);
    return true;
  });
}

test('reads every script in the specification example and acceptance bank', () => {
  const spec = readFileSync(new URL('../docs/learn/FORMA_SCRIPT.md', import.meta.url), 'utf8');
  const example = spec.split('## 2. Ejemplo')[1].split('## 3.')[0];
  const bank = spec.split('## 17. Banco inicial de guiones')[1];
  const scripts = [...(example + bank).matchAll(/^```\r?\n([\s\S]*?)^```\r?$/gm)].map(match => match[1]);
  assert.deepEqual(scripts.map(text => parseScript(text).statements.length), [9, 6, 13, 15, 7, 6]);
});

test('matches the exact JSON tree in section 12 and keeps modifiers in order', () => {
  const input = '\n# comment\nbase | +bevel width=2 segments=2 angle=40';
  assert.deepEqual(parseScript(input), {
    statements: [{
      line: 3, target: 'base', create: null,
      steps: [{ verb: '+bevel', args: { width: 2, segments: 2, angle: 40 } }],
    }],
  });
  const [statement] = parseScript('base | +boolean difference a b | +bevel 2').statements;
  assert.deepEqual(statement.steps.map(step => step.verb), ['+boolean', '+bevel']);
  assert.deepEqual(resolveArgs(statement.steps[0], { difference: 'difference', a: 'a', b: 'b' }), {
    $positional: ['difference', 'a', 'b'],
  });
  assert.deepEqual(resolveArgs(statement.steps[1]), { $positional: [2] });
});

test('reads scene statements with their operands and argument trees', () => {
  const { statements } = parseScript(`units mm
units cm
units m
join a b _cut.1
b = copy a at=(1, 2, 3)
delete a b
material steel color=(0.1, 0.2, 0.3) metallic=.5
open a _cut.1`);
  assert.deepEqual(statements.slice(0, 4), [
    { line: 1, type: 'units', unit: 'mm' },
    { line: 2, type: 'units', unit: 'cm' },
    { line: 3, type: 'units', unit: 'm' },
    { line: 4, type: 'join', names: ['a', 'b', '_cut.1'] },
  ]);
  const [, , , , copy, deletion, material, open] = statements;
  assert.deepEqual({ ...copy, args: resolveArgs(copy) }, {
    line: 5, type: 'copy', target: 'b', source: 'a', args: { at: [1, 2, 3] },
  });
  assert.deepEqual(deletion, { line: 6, type: 'delete', names: ['a', 'b'] });
  assert.deepEqual({ ...material, args: resolveArgs(material) }, {
    line: 7, type: 'material', name: 'steel', args: { color: [0.1, 0.2, 0.3], metallic: 0.5 },
  });
  assert.deepEqual(open, { line: 8, type: 'open', names: ['a', '_cut.1'] });
});

test('reads primitive and profile sources, select, a signed direction, and cmd', () => {
  const { statements: [primitive, profile] } = parseScript(`a = box size=(1, 2, 3) | move (0, 0, 4)
p = profile [(0, 0), (1, 0), (0, 1)] plane=xz fill=false | select faces normal(0, 1, 0)  and not tag:rim add | symmetrize +x | cmd mesh.poke offset=0.1 id=2 | select edges boundary sub | select verts tag:add`);
  assert.equal(primitive.target, 'a');
  assert.equal(primitive.create.verb, 'box');
  assert.deepEqual(resolveArgs(primitive.create), { size: [1, 2, 3] });
  assert.deepEqual(resolveArgs(primitive.steps[0]), { $positional: [[0, 0, 4]] });
  assert.equal(profile.create.verb, 'profile');
  assert.deepEqual(resolveArgs(profile.create, { xz: 'xz' }), {
    $positional: [[[0, 0], [1, 0], [0, 1]]], plane: 'xz', fill: false,
  });
  assert.deepEqual(profile.steps.map(step => ({ ...step, args: resolveArgs(step) })), [
    { verb: 'select', args: { domain: 'faces', selector: 'normal(0, 1, 0)  and not tag:rim', operation: 'add' } },
    { verb: 'symmetrize', args: { $positional: ['+x'] } },
    { verb: 'cmd', args: { $positional: ['mesh.poke'], offset: 0.1, id: 2 } },
    { verb: 'select', args: { domain: 'edges', selector: 'boundary', operation: 'sub' } },
    { verb: 'select', args: { domain: 'verts', selector: 'tag:add', operation: 'set' } },
  ]);
  for (const verb of ['box', 'profile', 'move', 'select', 'extrude', 'bevel', '+bevel', '+stretch', 'applymods', 'cmd']) {
    assert.ok(scriptVerbs.includes(verb), verb);
  }
});

test('reads every expect check and query alternative', () => {
  const { statements: [checks, absolute, clearance, section, measure] } = parseScript(`expect a solid open g=1 shells=2 size=(3,4,5) tol=.01 vol=60 tol=2% faces<=100 clear b >= .5 touches c
expect b vol=3 tol=.1
query clearance a b
query section a z=1+2
query measure a`);
  assert.equal(checks.target, 'a');
  assert.equal(checks.type, 'expect');
  const { value: size, ...sizeCheck } = checks.checks[4];
  assert.deepEqual(evaluateExpression(size), [3, 4, 5]);
  assert.deepEqual(sizeCheck, { type: 'size', tolerance: 0.01, relative: false });
  assert.deepEqual(checks.checks.filter(check => check.type !== 'size'), [
    { type: 'solid' }, { type: 'open' }, { type: 'g', value: 1 }, { type: 'shells', value: 2 },
    { type: 'vol', value: 60, tolerance: 2, relative: true }, { type: 'faces', value: 100 },
    { type: 'clear', other: 'b', value: 0.5 }, { type: 'touches', other: 'c' },
  ]);
  assert.deepEqual(absolute.checks, [{ type: 'vol', value: 3, tolerance: 0.1, relative: false }]);
  assert.deepEqual(clearance, { line: 3, type: 'query', query: 'clearance', target: 'a', other: 'b' });
  assert.deepEqual({ ...section, args: resolveArgs(section) }, {
    line: 4, type: 'query', query: 'section', target: 'a', args: { z: 3 },
  });
  assert.deepEqual(measure, { line: 5, type: 'query', query: 'measure', target: 'a' });
});

test('keeps each token location across pipe, comma, parenthesis and bracket continuations', () => {
  const source = '# heading\r\na | select faces top, # continued\r\n  future@syntax |\r\n# between steps\r\n  extrude (\r\n   1 + 2)\r\nlet xs = [\r\n  1, 2]';
  const { lines } = lexScript(source);
  assert.deepEqual(lines.map(({ line }) => line), [2, 7]);
  const { tokens } = lines[0];
  for (const [text, line, col] of [['future', 3, 3], ['extrude', 5, 3], ['1', 6, 4]]) {
    const token = tokens.find(token => token.text === text);
    assert.equal(token.line, line);
    assert.equal(token.col, col);
  }
  const { statements: [pipe, binding] } = parseScript(source);
  assert.equal(pipe.steps[0].args.selector, 'top, \n  future@syntax');
  assert.deepEqual(resolveArgs(pipe.steps[1]), { $positional: [3] });
  assert.deepEqual(evaluateExpression(binding.value), [1, 2]);
  expectError(() => parseScript(`${source}\n\nunits in`), 10, 7, "expected 'm', 'cm', or 'mm' after 'units'");
  expectError(() => parseScript('a |\n  extrude 3'), 1, 3,
    "'extrude' needs a selection: add 'select faces …' before it on this line", { physicalLine: 2 });
  expectError(() => parseScript('a = box size=(60,\n  40 | hide'), 1, 6,
    "expected ')' after (60, 40", { physicalLine: 2 });
});

test('evaluates comprehensions in Python order with all range forms and local bindings', () => {
  const { statements } = parseScript(`let points = [(10*i, 10*j, 0) for i in range(2) for j in range(3)]
let descending = [(i, j) for i in range(2, 5) for j in range(i, 0, -2)]
let empty = [i for i in range(0)]
let nested = [[i*j for j in range(2)] for i in range(2)]`);
  const env = { i: 100 };
  for (const statement of statements) evaluateExpression(statement, env);
  assert.deepEqual(env.points, [[0, 0, 0], [0, 10, 0], [0, 20, 0], [10, 0, 0], [10, 10, 0], [10, 20, 0]]);
  assert.deepEqual(env.descending, [[2, 2], [3, 3], [3, 1], [4, 4], [4, 2]]);
  assert.deepEqual(env.empty, []);
  assert.deepEqual(env.nested, [[0, 0], [0, 1]]);
  assert.equal(env.i, 100);
  assert.equal(Object.hasOwn(env, 'j'), false);
});

test('evaluates chained let bindings and math with precedence, associativity and degrees', () => {
  const text = `let width = 1 + 2 * 3 - 8 / 4 / 2
let depth = -(width-8)
let angle = sin(90)
let vec = (width, depth, pi)
let more = [cos(0), tan(0), atan2(1, 0), sqrt(9), abs(-2), min(7, 5), max(2, 3), floor(2.9)]
let empty = []
a = box size=vec z0=angle | move (depth, 0, 0)`;
  const { statements } = JSON.parse(JSON.stringify(parseScript(text)));
  const env = {};
  for (const statement of statements.slice(0, -1)) evaluateExpression(statement, env);
  assert.deepEqual(env, {
    width: 6, depth: 2, angle: 1, vec: [6, 2, Math.PI], more: [1, 0, 90, 3, 2, 5, 3, 2], empty: [],
  });
  const { create, steps } = statements.at(-1);
  assert.deepEqual(resolveArgs(create, env), { size: [6, 2, Math.PI], z0: 1 });
  assert.deepEqual(resolveArgs(steps[0], env), { $positional: [[2, 0, 0]] });
});

test('reports syntax and unknown names with the required locations and hints', () => {
  expectError(() => parseScript('base = box size=(60, 40'), 1, 24, "expected ')' after (60, 40");
  expectError(() => parseScript('\nbase | bevle width=2'), 2, 8, "unknown step 'bevle'", {
    hint: "did you mean 'bevel' or '+bevel'?",
  });
  const text = 'let width = 3\n# comment\n\nlet area = wdth * 2';
  const { statements: [width, area] } = parseScript(text);
  const env = {};
  evaluateExpression(width, env);
  expectError(() => evaluateExpression(area, env), 4, 12, "unknown name 'wdth'", {
    hint: "did you mean 'width'?",
  });
  assert.deepEqual(env, { width: 3 });
  expectError(() => parseScript('rib | select faces all\nrib | extrude 4'), 2, 7,
    "'extrude' needs a selection: add 'select faces …' before it on this line");
  expectError(() => parseScript('units in'), 1, 7, "expected 'm', 'cm', or 'mm' after 'units'");
});

test('rejects incomplete or extended forms outside the grammar', () => {
  for (const text of [
    'join a', 'open', 'delete', 'a = profile points', 'a = copy b | hide', 'a |', 'a | cmd mesh.poke 1',
    'a | select edges', 'a | select edges add', 'a | select points all', 'expect a', 'expect a faces>=100',
    'query section a y=2', 'query measure a b', 'let x = ()', 'let x = (1,)', 'let x = [1,]',
    'let x = sin()', 'let x = pow(1,2)', 'let x = [i for i in range(1,2,3,4)]', 'cmd mesh.poke',
  ]) assert.throws(() => parseScript(text), FormaScriptError, text);
  assert.deepEqual(parseScript('\n# comment\n\t '), { statements: [] });
});

test('atan2 returns degrees, like the inputs of sin, cos and tan', async () => {
  const { evaluateExpression } = await import('../learn/src/forma-agent/script/evaluate.js');
  const { parseScript } = await import('../learn/src/forma-agent/script/parser.js');
  const [statement] = parseScript('let a = atan2(1, 1)').statements;
  assert.ok(Math.abs(evaluateExpression(statement, {}) - 45) < 1e-12);
});
