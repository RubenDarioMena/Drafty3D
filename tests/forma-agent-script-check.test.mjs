import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { FormaEngine } from '../learn/src/forma/index.js';
import { evaluateScript, FormaScriptFailure, formatResult, runScript, spec } from '../learn/src/forma-agent/index.js';

const evaluate = (source, engine = new FormaEngine()) => evaluateScript(engine, source);
const cube = 'units mm\na = box size=(10,20,30)';
const pair = cube + '\nb = box size=(10,20,30) at=(15,0,0)\nc = box size=(10,20,30) at=(10,0,0)';

const checkCases = [
  ['solid', cube, 'solid', 'a = plane', 'solid', 'WT=no B=4'],
  ['g', cube, 'g=0', cube, 'g=2', 'g=0'],
  ['shells', cube, 'shells=1', cube, 'shells=2', 'shells=1'],
  ['size (default tolerance)', cube, 'size=(10.025,20,30)', cube, 'size=(10.04,20,30)', 'size=[10,20,30]'],
  ['size (absolute tolerance)', cube, 'size=(10.4,20,30) tol=0.5', cube, 'size=(10.4,20,30) tol=0.3', 'size=[10,20,30]'],
  ['vol (default tolerance)', cube, 'vol=6000', cube, 'vol=6001', 'vol=6000'],
  ['vol (absolute tolerance)', cube, 'vol=5980 tol=20', cube, 'vol=5980 tol=19', 'vol=6000'],
  ['vol (relative tolerance)', cube, 'vol=6100 tol=2%', cube, 'vol=6100 tol=1%', 'vol=6000'],
  ['faces', cube, 'faces<=6', cube, 'faces<=5', 'F=6'],
  ['clear', pair, 'clear b >= 5', pair, 'clear b >= 5.1', 'd=5 (DISJOINT)'],
  ['touches', pair, 'touches c', pair, 'touches b', 'd=5 (DISJOINT)'],
];
for (const [name, passSource, passCheck, failSource, failCheck, measurement] of checkCases) {
  test(`expect ${name} reports passing and failing measurements`, () => {
    const pass = evaluate(`${passSource}\nexpect a ${passCheck}`);
    assert.equal(pass.status, 'OK', pass.error?.message);
    assert.equal(pass.exitCode, 0);
    assert.equal(pass.checks[0].status, 'PASS');
    assert.equal(pass.checks[0].checks.length, 1);
    assert.match(formatResult(pass), /: PASS$/m);
    const fail = evaluate(`${failSource}\nexpect a ${failCheck}`);
    assert.equal(fail.status, 'FAIL');
    assert.equal(fail.exitCode, 3);
    assert.equal(fail.line, failSource.split('\n').length + 1);
    assert.equal(fail.checks[0].checks[0].status, 'FAIL');
    assert.ok(fail.error.message.includes(`expect a ${failCheck}: measured ${measurement}`));
    assert.equal(fail.design, undefined);
  });
}

test('expect open accepts boundaries and rejects non-manifold edges, vertices and non-finite positions', () => {
  const open = evaluate('a = plane\nexpect a open');
  assert.equal(open.status, 'OK');
  assert.equal(open.objects[0].diagnosis.boundaryEdges, 4);
  const verts = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1]];
  const invalid = [
    [{ verts, faces: [[0, 1, 2], [1, 0, 3], [0, 1, 4]] }, 'NM=1 NMV=0 nan=0'],
    [{ verts, faces: [[0, 1, 2], [0, 3, 4]] }, 'NM=0 NMV=1 nan=0'],
    [{ verts: [[NaN, 0, 0], ...verts.slice(1)], faces: [[0, 1, 2]] }, 'NM=0 NMV=0 nan=1'],
  ];
  for (const [mesh, measurement] of invalid) {
    const engine = new FormaEngine();
    // Inject malformed evaluated topology at the public read boundary.
    engine.evaluatedMesh = () => mesh;
    const result = evaluate('a = plane\nexpect a open', engine);
    assert.equal(result.status, 'FAIL');
    assert.equal(result.error.message, `FAIL line 2 expect a open: measured ${measurement}.`);
  }
});

test('touches distinguishes surface contact from interpenetration', () => {
  const result = evaluate(`${cube}\nb = box size=(10,20,30) at=(9,0,0)\nexpect a touches b`);
  assert.equal(result.exitCode, 3);
  assert.equal(result.error.message, 'FAIL line 4 expect a touches b: measured d=0 (INTERSECTING).');
  assert.equal(result.error.check.measured.status, 'INTERSECTING');
});

test('expects stop at the first failed check and runScript retains its throwing trace API', () => {
  const source = `${cube}\nexpect a solid g=2 shells=9\na | move (100,0,0)\nquery measure a`;
  const engine = new FormaEngine();
  const result = evaluate(source, engine);
  assert.deepEqual(result.checks[0].checks.map(({ type, status }) => [type, status]), [
    ['solid', 'PASS'], ['g', 'FAIL'],
  ]);
  assert.equal(result.error.check.measured, 0);
  assert.deepEqual(result.queries, []);
  assert.ok(Math.abs(engine.evaluatedMesh('a').positions[0]) < 0.01);
  assert.throws(() => runScript(new FormaEngine(), source), error => {
    assert.ok(error instanceof FormaScriptFailure);
    assert.equal(error.line, 3);
    assert.equal(error.check.measured, 0);
    return true;
  });
});

test('reads modifiers in place, resolving let expressions and the unit in effect', () => {
  const result = evaluate(`${cube}
let copies = 2
a | +array count=copies step=(20,0,0)
expect a solid shells=copies size=(30,20,30) vol=2*6000 faces<=12
query measure a
units cm
expect a size=(3,2,3) vol=12
query measure a
a | move (1,0,0)`);
  assert.equal(result.status, 'OK', result.error?.message);
  assert.equal(result.unit, 'cm');
  assert.equal(result.checks[0].checks.at(-1).measured, 12);
  assert.equal(result.queries[0].unit, 'mm');
  assert.equal(result.queries[1].unit, 'cm');
  assert.ok(Math.abs(result.queries[0].value.bbox.min[0] - -5) < 1e-9);
  assert.ok(Math.abs(result.queries[1].value.bbox.min[0] - -0.5) < 1e-9);
  assert.ok(Math.abs(result.objects[0].diagnosis.bbox.min[0] - 0.5) < 1e-9);
  assert.equal(result.lint.some(({ code }) => code === 'FLOATING'), false);
});

test('queries report clearance witnesses, section contours and world-space measurements in script units', () => {
  const result = evaluate(`${cube}
b = box size=(10,20,30) at=(15,0,0)
let cut = 5
query clearance a b
query section a z=cut
query measure a`);
  assert.equal(result.status, 'OK');
  const [gap, cut, measure] = result.queries.map(query => query.value);
  assert.ok(Math.abs(gap.distance - 5) < 1e-9);
  assert.ok(Math.abs(gap.pointB[0] - 10) < 1e-9);
  assert.ok(Math.abs(cut.area - 200) < 1e-9);
  assert.ok(Math.abs(cut.perimeter - 60) < 1e-9);
  assert.equal(cut.loops.length, 1);
  assert.ok(cut.loops[0].every(point => point[2] === 5));
  assert.equal(measure.faces, 6);
  const text = formatResult(result);
  assert.match(text, /query clearance a b: DISJOINT d=5 between/);
  assert.match(text, /query section a z=5: loops=1 area=200 perimeter=60/);
  assert.match(text, /query measure a: V=8 F=6 WT=ok/);
});

test('unavailable and empty queries are informational and execution continues', () => {
  const result = evaluate(`${cube}
query measure missing
query clearance a missing
query section a z=unknown
query section a z=90
expect a solid`);
  assert.equal(result.status, 'OK');
  assert.equal(result.exitCode, 0);
  assert.ok(result.queries.slice(0, 3).every(query => query.error));
  assert.deepEqual(result.queries[3].value, { loops: [], area: 0, perimeter: 0, closed: true });
  assert.match(formatResult(result), /query measure missing: unavailable/);
  assert.match(formatResult(result), /expect a solid: PASS$/);
});

test('the default-solid policy checks the final visible scene and permits open objects', () => {
  const cut = 'a = cube | select faces top | delete only_faces';
  assert.equal(evaluate(cut).status, 'FAIL');
  assert.equal(evaluate(`${cut}\nopen a\nexpect a open`).status, 'OK');
  assert.equal(evaluate(`${cut}\na | +solidify t=0.1`).status, 'OK');
  assert.equal(evaluate(`${cut}\na | hide`).status, 'OK');
  assert.equal(evaluate(`${cut}\ndelete a\na = plane`).status, 'OK');
  assert.equal(evaluate(cut.replace('a =', '_a =')).hidden, 1);
  assert.equal(evaluate('a = plane\nb = circle\nc = grid\nd = profile [(0,0),(1,0),(0,1)]').status, 'OK');
  assert.equal(evaluate(`${cut}\nopen a\na | cmd object.rename name=b`).status, 'OK');
  assert.equal(evaluate(`${cut}\na | cmd object.rename name=b`).error.object, 'b');
  assert.equal(evaluate(`${cut}\nopen a\nb = copy a`).error.object, 'b');
  const renamed = evaluate('a = cylinder fill=nothing name=uncapped');
  assert.equal(renamed.error.object, 'uncapped');
});

const errorCases = [
  ['syntax', 'a = box size=(60, 40', 1, "ERR line 1 col 21: expected ')' after (60, 40"],
  ['unknown verb', 'a = cube\na | bevle', 1, "ERR line 2 col 5: unknown step 'bevle'; did you mean 'bevel' or '+bevel'?"],
  ['edit step without select', 'a = cube\na | extrude 2', 1,
    "ERR line 2 col 5: 'extrude' needs a selection: add 'select faces …' before it on this line"],
  ['empty selector', 'a = cube\na | select faces top | delete only_faces | select faces top', 2,
    'ERR line 2 `a | select faces top | delete only_faces | select faces top`: select faces top: 0 faces; normals: +Z(0) -Z(1) sides(4)'],
  ['invalid parameter', 'a = cylinder segments=1.5', 2,
    'ERR line 1 `a = cylinder segments=1.5`: mesh.primitive_cylinder_add.vertices: wrong-type; vertices range [3, 10000000]'],
  ['failed command', 'a = cube\na | cmd object.nonexistent', 2,
    'ERR line 2 `a | cmd object.nonexistent`: Unknown Forma command: object.nonexistent'],
  ['non-solid result', 'units mm\na = cube size=2 | select faces top | delete only_faces', 3,
    'FAIL line 2 a: WT=no B=4: open edges near (-1,0,1)'],
];
for (const [name, source, exitCode, message] of errorCases) {
  test(`error catalog: ${name}`, () => {
    const result = evaluate(source);
    assert.equal(result.status, exitCode === 3 ? 'FAIL' : 'ERR');
    assert.equal(result.exitCode, exitCode);
    assert.equal(result.error.message, message);
    assert.ok(formatResult(result).split('\n').includes(message));
    if (name === 'invalid parameter') {
      assert.equal(result.error.paramId, 'vertices');
      assert.equal(result.error.reason, 'wrong-type');
      assert.deepEqual(result.error.range, { min: 3, max: 10_000_000 });
    }
    if (name === 'failed command') assert.equal(result.error.cause, 'Unknown Forma command: object.nonexistent');
    if (name === 'non-solid result') assert.deepEqual(result.error.check.issue.at, [-1, 0, 1]);
  });
}
test.todo('error catalog: timeout after 3 s with the Boolean target and cutter count');

test('formatResult matches the response layout for OK, ERR and FAIL', () => {
  const ok = evaluate(`${cube}
holes = cylinder r=1 h=50
_later = plane
a | +boolean difference holes
expect a solid shells=1 g=1 size=(10, 20, 30)
query section a z=0`);
  assert.equal(ok.status, 'OK', ok.error?.message);
  assert.match(formatResult({ ...ok, ms: 84 }),
    /^OK 84ms unit=mm objects=3 \(\+2 hidden\)\n- a: V=\d+ F=\d+ WT=ok NM=0 B=0 g=1 shells=1 vol=\d+ size=\[10,20,30\] bbox=\[-5,-10,-15\]\.\.\[5,10,15\]\n- holes: hidden cutter\nexpect a solid shells=1 g=1 size=\(10,20,30\): PASS\nquery section a z=0: loops=2 area=.* perimeter=.*$/);

  const err = evaluate('a = cube\na | cmd object.nonexistent');
  assert.match(formatResult({ ...err, ms: 3 }),
    /^ERR 3ms unit=m objects=1\n- a: .*\nERR line 2 `a \| cmd object\.nonexistent`: Unknown Forma command: object\.nonexistent$/);
  const fail = evaluate('base = cube\nexpect base g=2');
  assert.match(formatResult({ ...fail, ms: 8 }),
    /^FAIL 8ms unit=m objects=1\n- base: .*\nFAIL line 2 expect base g=2: measured g=0\.$/);
  const lint = evaluate('units mm\na = box size=(2,2,0.5)\nexpect a solid');
  assert.match(formatResult(lint), /expect a solid: PASS\nlint a THIN_WALL: min=0.5 .*$/);
  assert.deepEqual(JSON.parse(JSON.stringify(ok)), ok);
});

test('the saved design preserves the original script and replays deterministically', () => {
  const engine = new FormaEngine();
  const source = '# Saved exactly as written\n' + cube + '\nexpect a solid';
  const seeded = new FormaEngine();
  engine.loadDesign(seeded.saveDesign({ name: 'Project' }));
  const result = evaluate(source, engine);
  assert.equal(result.status, 'OK');
  assert.deepEqual(JSON.parse(result.design).metadata, { name: 'Project', formaScript: source });
  const restored = new FormaEngine();
  restored.loadDesign(result.design);
  assert.equal(restored.saveDesign(), result.design);
  const clean = evaluate(source);
  assert.equal(evaluate(source).design, clean.design);
  assert.equal(engine.snapshot().history.canUndo, true);
});

const specification = readFileSync(new URL('../docs/learn/FORMA_SCRIPT.md', import.meta.url), 'utf8');
const block = /\x60\x60\x60\n([\s\S]*?)\n\x60\x60\x60/g;
test('spec matches §14 exactly and fits 600 tokens at four characters per token', () => {
  const section = specification.split('## 14.')[1].split('## 15.')[0];
  const [[, normative]] = [...section.matchAll(block)];
  assert.equal(spec, normative);
  assert.ok(Math.ceil(spec.length / 4) <= 600);
});

const example = specification.split('## 2.')[1].split('## 3.')[0];
const bank = specification.split('## 17.')[1];
const scripts = [example, bank].flatMap(section => [...section.matchAll(block)].map(([, source]) => source + '\n'));
const cases = [
  ['§2 example', 'EXACT leaves degenerate faces in the evaluated bracket.'],
  ['§17 flange'],
  ['§17 enclosure', 'EXACT union leaves the four posts touching the solidified floor as separate shells.'],
  ['§17 hinge'],
  ['§17 pipe tee', 'The evaluated boolean mesh has 36 degenerate faces.'],
  ['§17 mug', 'The evaluated boolean mesh has 19 degenerate faces.'],
];
test('normative scripts evaluate and the passing projects replay byte-for-byte', async t => {
  assert.equal(scripts.length, cases.length);
  for (const [index, [name, todo]] of cases.entries()) {
    await t.test(name, { todo }, () => {
      const result = evaluate(scripts[index]);
      assert.equal(result.status, 'OK', formatResult(result));
      assert.equal(result.exitCode, 0);
      assert.match(formatResult(result), /expect .*: PASS/m);
      assert.equal(evaluate(scripts[index]).design, result.design);
    });
  }
});
