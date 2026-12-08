import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { runCli } from '../learn/src/forma-agent/cli.js';
import { spec } from '../learn/src/forma-agent/script/spec.js';

function temporaryDirectory(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'forma-cli-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  return cwd;
}

function run(argv, cwd) {
  let stdout = '', stderr = '';
  const code = runCli(argv, { cwd,
    stdout: { write: text => { stdout += text; } }, stderr: { write: text => { stderr += text; } } });
  return { code, stdout, stderr };
}

const source = 'units mm\nlet edge = 10\nbase = cube size=edge\nexpect base solid\n';

test('spec prints the core reference and rejects unavailable and unknown topics', () => {
  assert.deepEqual(run(['spec']), { code: 0, stdout: spec + '\n', stderr: '' });
  assert.ok(Math.ceil(spec.length / 4) <= 600);
  for (const topic of ['edit', 'modifiers', 'select', 'uv', 'unknown']) {
    const answer = run(['spec', '--topic', topic]);
    assert.equal(answer.code, 1);
    assert.equal(answer.stdout, '');
    assert.ok(answer.stderr.includes(topic));
    assert.match(answer.stderr, /Usage:/);
  }
});

test('eval writes all engine formats and emits F6 warnings for PNGs', t => {
  const cwd = temporaryDirectory(t);
  writeFileSync(join(cwd, 'piece.forma'), source);
  const result = run(['eval', 'piece.forma', '--out', 'piece.stl', '--out', 'piece.glb', '--out', 'piece.obj',
    '--out', 'piece.flashcraft', '--out', 'one.png', '--render', 'two.png'], cwd);
  assert.equal(result.code, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /^OK \d+ms rev=1 unit=mm objects=1\n- base: .*\nexpect base solid: PASS/);
  assert.match(result.stdout, /WARN PNG preview 'one\.png'.*F6/);
  assert.match(result.stdout, /WARN PNG preview 'two\.png'.*F6/);
  assert.ok(!existsSync(join(cwd, 'one.png')) && !existsSync(join(cwd, 'two.png')));

  const stl = readFileSync(join(cwd, 'piece.stl'));
  assert.equal(stl.readUInt32LE(80), 12);
  assert.equal(stl.length, 84 + 12 * 50);
  assert.equal(readFileSync(join(cwd, 'piece.glb')).subarray(0, 4).toString(), 'glTF');
  assert.match(readFileSync(join(cwd, 'piece.obj'), 'utf8'), /^o base$/m);
  const saved = JSON.parse(readFileSync(join(cwd, 'piece.flashcraft'), 'utf8'));
  assert.equal(saved.metadata.formaScript, source);
  assert.deepEqual(saved.scene.objects.map(({ name }) => name), ['base']);
});

test('eval classifies failed expects, syntax and command errors without exporting', t => {
  const cwd = temporaryDirectory(t);
  const output = join(cwd, 'piece.stl');
  writeFileSync(output, 'original');
  for (const [tail, code, pattern] of [
    ['expect base g=5', 3, /measured g=0/],
    ['base | move (1, 2', 1, /ERR line \d+ col \d+/],
    ['base | cmd object.nonexistent', 2, /Unknown Forma command/],
  ]) {
    writeFileSync(join(cwd, 'piece.forma'), source + tail);
    const result = run(['eval', 'piece.forma', '--out', 'piece.stl', '--out', 'new.obj', '--json'], cwd);
    assert.equal(result.code, code, result.stdout + result.stderr);
    const json = JSON.parse(result.stdout);
    assert.equal(json.rolledBackTo, 0);
    assert.match(json.error.message, pattern);
    assert.equal(readFileSync(output, 'utf8'), 'original');
    assert.ok(!existsSync(join(cwd, 'new.obj')));
  }
});

test('eval --in resumes script bindings, --json includes the result and --log appends JSONL', t => {
  const cwd = temporaryDirectory(t);
  writeFileSync(join(cwd, 'base.forma'), source);
  const initial = run(['eval', 'base.forma', '--out', 'base.flashcraft', '--json', '--log', 'diary.jsonl'], cwd);
  assert.equal(initial.code, 0, initial.stdout + initial.stderr);
  assert.equal(JSON.parse(initial.stdout).design, readFileSync(join(cwd, 'base.flashcraft'), 'utf8'));

  writeFileSync(join(cwd, 'continue.forma'), 'cap = cube size=edge at=(0,0,20)\nexpect cap size=(edge,edge,edge)');
  const options = ['eval', 'continue.forma', '--in', 'base.flashcraft', '--json', '--log', 'diary.jsonl'];
  const continued = run(options, cwd);
  assert.equal(continued.code, 0, continued.stdout + continued.stderr);
  const result = JSON.parse(continued.stdout);
  assert.equal(result.rev, 1);
  assert.equal(result.unit, 'mm');
  assert.deepEqual(result.changed, ['cap']);
  assert.equal(result.unchanged, 1);
  writeFileSync(join(cwd, 'continue.forma'), 'expect base g=5');
  assert.equal(run(options, cwd).code, 3);

  const records = readFileSync(join(cwd, 'diary.jsonl'), 'utf8').trimEnd().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(records.map(({ tool, status, rev }) => [tool, status, rev]), [
    ['eval', 'OK', 1], ['eval', 'OK', 1], ['eval', 'FAIL', 0],
  ]);
  assert.deepEqual(records[1].args, { in: 'base.flashcraft', file: 'continue.forma' });
  for (const record of records) {
    assert.deepEqual(Object.keys(record), ['t', 'tool', 'args', 'status', 'ms', 'rev']);
    assert.ok(Number.isFinite(Date.parse(record.t)) && record.ms >= 0);
  }
});

test('inspect summarizes visible objects, supports a named detail and optional lint, and preserves the file', t => {
  const cwd = temporaryDirectory(t);
  writeFileSync(join(cwd, 'scene.forma'), source + 'cap = cube size=edge at=(5,0,0)\nspare = cube\nspare | hide\n');
  const evaluated = run(['eval', 'scene.forma', '--out', 'scene.flashcraft'], cwd);
  assert.equal(evaluated.code, 0, evaluated.stdout + evaluated.stderr);
  const file = join(cwd, 'scene.flashcraft');
  const original = readFileSync(file, 'utf8');
  const summary = run(['inspect', 'scene.flashcraft'], cwd);
  assert.equal(summary.code, 0);
  assert.match(summary.stdout, /rev=0 unit=mm objects=3 \(\+1 hidden\)/);
  assert.match(summary.stdout, /- base: V=8 F=6/);
  assert.match(summary.stdout, /- cap: V=8 F=6/);
  assert.doesNotMatch(summary.stdout, /spare|INTERPENETRATING/);
  const detail = run(['inspect', 'scene.flashcraft', '--object', 'base', '--lint', '--json'], cwd);
  assert.equal(detail.code, 0);
  const detailJson = JSON.parse(detail.stdout);
  assert.deepEqual(detailJson.objects.map(({ name }) => name), ['base']);
  assert.deepEqual(detailJson.objects[0].diagnosis.size, [10, 10, 10]);
  assert.ok(detailJson.lint.some(({ code }) => code === 'INTERPENETRATING'));
  assert.match(detailJson.text, /type=MESH visible=true E=12 area=600/);
  assert.equal(readFileSync(file, 'utf8'), original);
});

test('invalid arguments show usage; relative writes stay inside cwd even through links', t => {
  const parent = temporaryDirectory(t);
  const cwd = join(parent, 'workspace');
  mkdirSync(cwd);
  symlinkSync(parent, join(cwd, 'outside'), 'dir');
  const absolute = join(parent, 'absolute.stl');
  symlinkSync(absolute, join(cwd, 'dangling.stl'));
  writeFileSync(join(cwd, 'piece.forma'), source);
  for (const args of [[], ['eval'], ['eval', 'piece.forma', '--out'], ['eval', 'piece.forma', '--view', 'iso'],
    ['eval', 'piece.forma', '--json', '--json'], ['eval', 'piece.forma', '--out', 'piece.txt'],
    ['eval', 'piece.forma', '--out', '../escape.stl'], ['eval', 'piece.forma', '--out', 'outside/escape.stl'],
    ['eval', 'piece.forma', '--log', '../escape.jsonl']]) {
    const result = run(args, cwd);
    assert.equal(result.code, 1, JSON.stringify(args));
    assert.match(result.stderr, /Usage:/);
  }
  assert.notEqual(run(['eval', 'piece.forma', '--out', 'dangling.stl'], cwd).code, 0);
  assert.ok(!existsSync(absolute));
  assert.ok(!existsSync(join(parent, 'escape.stl')) && !existsSync(join(parent, 'escape.jsonl')));
  assert.equal(run(['eval', 'piece.forma', '--log', 'same.stl', '--out', 'same.stl'], cwd).code, 1);
  assert.ok(!existsSync(join(cwd, 'same.stl')));
  assert.equal(run(['eval', 'piece.forma', '--out', absolute], cwd).code, 0);
  assert.ok(existsSync(absolute));
});
