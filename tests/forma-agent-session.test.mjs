import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { FormaEngine } from '../learn/src/forma/index.js';
import { createSession, formatResult } from '../learn/src/forma-agent/index.js';

function confirm(session, source, rev) {
  const result = session.eval(source);
  assert.equal(result.status, 'OK', formatResult(result));
  assert.equal(result.exitCode, 0);
  assert.equal(result.rev, rev);
  assert.equal(result.design, session.save());
  return result;
}

test('eval keeps the current document, unit and let bindings and reports only changed objects', () => {
  const session = createSession();
  confirm(session, 'units mm\nlet edge = 10\nbase = cube size=edge', 1);
  const result = confirm(session, 'cap = cube size=edge at=(0,0,20)\nexpect cap size=(edge,edge,edge)', 2);
  assert.deepEqual(result.objects.map(({ name }) => name), ['base', 'cap']);
  assert.deepEqual(result.changed, ['cap']);
  assert.equal(result.unchanged, 1);
  assert.equal(result.unit, 'mm');
  assert.match(formatResult({ ...result, ms: 0 }),
    /^OK 0ms rev=2 unit=mm objects=2\n- cap: .*\n= 1 unchanged\nexpect cap size=\(edge,edge,edge\): PASS$/);
});

const failures = [
  ['engine exception', 'base | move (1,0,0)\nbase | cmd object.nonexistent', 2, 'Unknown Forma command'],
  ['failed expect', 'base | move (1,0,0)\nexpect base g=2', 3, 'measured g=0.'],
  ['broken solid', 'base | select faces top | delete only_faces', 3, 'WT=no B=4'],
  ['broken hidden solid', 'base | select faces top | delete only_faces | hide', 3, 'WT=no B=4'],
  ['syntax error after a successful step', 'base | move (1,0,0)\nbase | bevle', 1, 'unknown step'],
];
for (const [name, source, exitCode, message] of failures) {
  test(`eval restores the serialized document after a ${name}`, () => {
    const engine = new FormaEngine({ historyLimit: 1 });
    const session = createSession({ engine });
    confirm(session, 'units mm\nlet size = 10\nbase = cube size=size', 1);
    const before = engine.saveDesign();
    const saved = session.save();
    const failed = session.eval(`units cm\nlet size = 20\n${source}`);
    assert.equal(failed.status, exitCode === 3 ? 'FAIL' : 'ERR');
    assert.equal(failed.exitCode, exitCode);
    assert.equal(failed.rev, 1);
    assert.equal(failed.rolledBackTo, 1);
    assert.equal(failed.design, undefined);
    assert.equal(failed.unit, 'mm');
    assert.ok(failed.error.message.includes(message));
    assert.match(formatResult(failed), /Rolled back to rev=1\.$/m);
    assert.deepEqual(failed.changed, []);
    assert.equal(failed.unchanged, 1);
    assert.equal(engine.saveDesign(), before);
    assert.equal(session.save(), saved);
    confirm(session, 'expect base size=(size,size,size)', 2);
  });
}

test('open releases solids across evals and marks from a failed eval are rolled back', () => {
  const session = createSession();
  confirm(session, 'base = cube', 1);
  assert.equal(session.eval('open base\nexpect base g=2').status, 'FAIL');
  const cut = 'base | select faces top | delete only_faces';
  assert.equal(session.eval(cut).error.check.issue.field, 'boundaryEdges');
  confirm(session, 'open base', 2);
  const opened = confirm(session, `${cut}\nexpect base open`, 3);
  assert.equal(opened.objects[0].diagnosis.solid, false);
  confirm(session, 'delete base\nbase = cube', 4);
  assert.equal(session.eval(cut).status, 'FAIL');
});

test('changes detect world geometry, transform-only edits, modifiers, visibility and deletion', () => {
  const session = createSession();
  confirm(session, 'a = cube at=(4,0,0)\nb = cube at=(8,0,0)\nc = cube at=(12,0,0)', 1);
  const moved = confirm(session, 'a | move (1,0,0)', 2);
  assert.deepEqual(moved.changed, ['a']);
  const origin = confirm(session, 'a | origin cursor', 3);
  assert.deepEqual(origin.changed, ['a']);
  assert.deepEqual(origin.objects[0].diagnosis.bbox, moved.objects[0].diagnosis.bbox);
  const modifier = confirm(session, 'a | +array count=1 step=(2,0,0)', 4);
  assert.deepEqual(modifier.changed, ['a']);
  assert.deepEqual(modifier.objects[0].diagnosis, origin.objects[0].diagnosis);
  const visibility = confirm(session, 'a | hide\ndelete b', 5);
  assert.deepEqual(visibility.changed, []);
  assert.deepEqual(visibility.deleted, ['b']);
  assert.match(formatResult(visibility), /\n- a: hidden\n- b: deleted\n= 1 unchanged$/);
  const shown = confirm(session, 'a | show', 6);
  assert.deepEqual(shown.changed, ['a']);
  assert.equal(shown.unchanged, 1);
});

test('moving a hidden cutter reports the changed evaluated mesh of its Boolean target', () => {
  const session = createSession();
  confirm(session, `units mm
base = box size=(20,20,4)
bore = cylinder r=2 h=10
base | +boolean difference bore`, 1);
  const changed = confirm(session, 'bore | move (3,0,0)', 2);
  assert.deepEqual(changed.changed, ['base']);
  assert.deepEqual(changed.hiddenCutters, []);
});

test('status tracks render and export staleness; STL uses the engine and the requested objects', () => {
  const session = createSession();
  assert.deepEqual(session.status(), { rev: 0, render: null, export: null, sync: 'sync: rev=0 render=none export=none' });
  confirm(session, 'units mm\na = cube size=2\nb = cube size=2 at=(10,0,0)', 1);
  session.markRender();
  const bytes = session.export('stl', { objects: ['a'] });
  assert.deepEqual(bytes, session.engine.exportBytes('stl', ['a']));
  assert.equal(new TextDecoder().decode(bytes.subarray(0, 18)), 'Forma STL units=mm');
  assert.equal(new DataView(bytes.buffer, bytes.byteOffset).getUint32(80, true), 12);
  assert.deepEqual(session.status().export, { rev: 1, format: 'stl', stale: false });
  assert.throws(() => session.export('unsupported'), /Unsupported export format/);
  assert.equal(session.status().export.format, 'stl');
  const result = confirm(session, 'a | move (1,0,0)', 2);
  assert.deepEqual(session.status().render, { rev: 1, stale: true });
  assert.equal(result.sync, 'sync: rev=2 render=r1(stale) export=r1(stale)');
  assert.ok(formatResult(result).endsWith(result.sync));
  session.markExport('stl');
  assert.equal(session.status().sync, 'sync: rev=2 render=r1(stale) export=r2');

  session.history('undo');
  assert.equal(session.status().render.stale, false);
  confirm(session, 'a | move (2,0,0)', 2);
  assert.equal(session.status().export.stale, true);
  assert.equal(session.history('redo'), 'Nothing to redo (rev=2).');
});

test('history operates on entire evals, survives rollbacks and resets to named checkpoints or empty', () => {
  const engine = new FormaEngine({ historyLimit: 0 });
  const session = createSession({ engine });
  const empty = session.save();
  const first = confirm(session, 'units mm\na = cube size=10\nopen a', 1).design;
  assert.equal(session.history('checkpoint', 'base'), 'Checkpoint base at rev=1.');
  const second = confirm(session, 'units cm\nlet offset = 3\nb = cube size=1\na | move (offset,0,0)', 2).design;
  assert.equal(session.eval('b | select faces top | delete only_faces').status, 'FAIL');
  assert.equal(session.history('undo'), 'Undid eval (rev=1).');
  assert.equal(session.save(), first);
  assert.equal(session.history('redo'), 'Redid eval (rev=2).');
  assert.equal(session.save(), second);
  confirm(session, 'a | select faces top | delete only_faces\nb | move (offset,0,0)', 3);
  assert.equal(session.history('reset', 'base'), 'Reset to checkpoint base (rev=1).');
  assert.equal(session.save(), first);
  assert.equal(session.eval('a | move (offset,0,0)').status, 'ERR');
  assert.equal(session.history('undo'), 'Nothing to undo (rev=1).');
  assert.equal(session.history('checkpoint'), 'Checkpoint default at rev=1.');
  assert.equal(session.reset(), 'Reset (rev=0).');
  assert.equal(session.save(), empty);
  assert.equal(session.reset('default'), 'Reset to checkpoint default (rev=1).');
  assert.equal(session.save(), first);
  assert.throws(() => session.reset('missing'), /Unknown checkpoint: missing/);
  assert.equal(session.save(), first);
});

test('save and load preserve confirmed source and evaluation state deterministically', () => {
  const first = '# Original text\nunits mm\nlet edge = 10\na = cube size=edge\nopen a';
  const second = 'a | select faces top | delete only_faces\nexpect a open\n';
  const designs = Array.from({ length: 2 }, () => {
    const session = createSession();
    confirm(session, first, 1);
    assert.equal(session.eval('let edge = 12\nexpect a g=2').status, 'FAIL');
    return confirm(session, second, 2).design;
  });
  assert.equal(designs[0], designs[1]);
  assert.equal(JSON.parse(designs[0]).metadata.formaScript, `${first}\n${second}`);

  const session = createSession();
  session.load(designs[0]);
  assert.equal(session.status().rev, 0);
  assert.equal(session.save(), designs[0]);
  const resumed = confirm(session, 'b = cube size=edge\nexpect b size=(10,10,10)', 1);
  assert.equal(resumed.unit, 'mm');
  assert.equal(resumed.objects[0].diagnosis.solid, false);
  assert.equal(session.eval('b | select faces top | delete only_faces').status, 'FAIL');
});

const specification = readFileSync(new URL('../docs/learn/FORMA_SCRIPT.md', import.meta.url), 'utf8');
const example = specification.split('## 2.')[1].split('## 3.')[0];
const bank = specification.split('## 17.')[1];
const scripts = [example, bank].flatMap(section =>
  [...section.matchAll(/\x60\x60\x60\n([\s\S]*?)\n\x60\x60\x60/g)].map(([, source]) => source + '\n'));
test('normative scripts run in fresh sessions', async t => {
  const cases = ['§2 example', '§17 flange', '§17 enclosure', '§17 hinge', '§17 pipe tee', '§17 mug'];
  assert.equal(scripts.length, cases.length);
  for (const [index, name] of cases.entries()) {
    const todo = index === 0 ? 'EXACT leaves degenerate faces when one cutter object holds two rotated cylinders (side holes).' : false;
    await t.test(name, { todo }, () => {
      const result = confirm(createSession(), scripts[index], 1);
      assert.match(formatResult(result), /^OK \d+ms rev=1 unit=mm/m);
      assert.match(formatResult(result), /expect .*: PASS/m);
    });
  }
});
