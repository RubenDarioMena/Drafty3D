import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { FormaEngine } from '../learn/src/forma/index.js';
import { createSession } from '../learn/src/forma-agent/index.js';
import { checkDesign } from '../bench/forma-agent/check.mjs';

const tasks = JSON.parse(readFileSync(new URL('../bench/forma-agent/tasks.json', import.meta.url), 'utf8'));

test('every bench task has a reference solution that passes its checks', async t => {
  for (const task of tasks) {
    await t.test(task.id, () => {
      const source = readFileSync(new URL(`../bench/forma-agent/reference/${task.id}.forma`, import.meta.url), 'utf8');
      const session = createSession();
      const result = session.eval(source);
      assert.equal(result.status, 'OK');
      const check = checkDesign(task, session.save());
      assert.deepEqual(check.failures, []);
    });
  }
});

test('the checker reports missing objects and wrong genus', () => {
  const task = { checks: [{ object: 'plate', solid: true, genus: 1 }, { object: 'other', solid: true }] };
  const session = createSession();
  session.eval('units mm\nplate = box size=(10, 10, 2)');
  const { pass, failures } = checkDesign(task, session.save());
  assert.equal(pass, false);
  assert.deepEqual(failures, ['plate: genus=0, expected 1', 'other: missing object other']);
});

test('an empty design fails every object check', () => {
  const { pass } = checkDesign(tasks[0], new FormaEngine().saveDesign());
  assert.equal(pass, false);
});
