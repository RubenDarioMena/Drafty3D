import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { fromEdit, toEdit } from '../learn/src/mesh.js';
import { compareEdit } from '../learn/src/mesh-compare.js';
import { evaluateBoolean } from '../learn/src/modifiers/boolean.js';

const fixtureUrl = new URL('./fixtures/modifiers-boolean-grid-blender.json', import.meta.url);
const fixturePath = fileURLToPath(fixtureUrl);
const fixtureBytes = readFileSync(fixturePath);
const fixture = JSON.parse(fixtureBytes);
const blender = '/Applications/Blender.app/Contents/MacOS/Blender';
const blenderAvailable = Boolean(spawnSync(blender, ['--version'], { encoding: 'utf8' }).stdout);
const float32Tolerance = 4 * 2 ** -23;

for (const entry of fixture.cases) {
  test(`Blender Exact Boolean ${entry.name}`, () => {
    const base = fromEdit({ ...entry.base, edges: [] });
    const cutter = fromEdit({ ...entry.cutter, edges: [] });
    const actual = toEdit(evaluateBoolean(base, {
      object: 'Cutter', operation: 'DIFFERENCE', solver: 'EXACT',
      targets: [{ name: 'Cutter', mesh: cutter }],
    }));
    const reference = toEdit(fromEdit({ ...entry.output, edges: [] }));
    assert.equal(actual.verts.length, entry.counts.verts);
    assert.equal(actual.faces.length, entry.counts.faces);
    assert.deepEqual(actual.faces.map(face => face.length).sort((a, b) => a - b), entry.counts.face_sizes);
    const comparison = compareEdit(actual, reference, { tol: float32Tolerance });
    assert.ok(comparison.ok, comparison.reason);
  });
}

test('Blender Boolean grid fixture regenerates byte for byte', { skip: !blenderAvailable }, () => {
  const temporary = mkdtempSync(join(tmpdir(), 'flashcraft-boolean-grid-'));
  try {
    const generated = join(temporary, 'fixture.json');
    const script = fileURLToPath(new URL('./fixtures/modifiers-boolean-grid-blender.py', import.meta.url));
    const result = spawnSync(blender, ['--background', '--factory-startup', '--python', script, '--', generated], {
      encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.deepEqual(readFileSync(generated), fixtureBytes);
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
});
