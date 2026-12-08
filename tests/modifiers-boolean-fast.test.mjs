import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fromEdit, toEdit } from '../learn/src/mesh.js';
import { evaluateBoolean } from '../learn/src/modifiers/boolean.js';
import { cube, cylinder } from '../learn/src/primitives.js';
import { booleanGoldenCases, booleanGoldenPath, serializeEdit } from './helpers/boolean-golden.mjs';

const golden = JSON.parse(readFileSync(booleanGoldenPath, 'utf8'));

test('Exact cube minus a 32-sided cylinder meets the warm runtime budget', t => {
  const run = booleanGoldenCases['cube-minus-cylinder-32']();
  run();
  const start = performance.now();
  run();
  const elapsed = performance.now() - start;
  t.diagnostic(`Second evaluation took ${elapsed.toFixed(2)} ms`);
  if (!process.env.CI) assert.ok(elapsed < 300, `Expected under 300 ms, took ${elapsed.toFixed(2)} ms`);
});

for (const [name, make] of Object.entries(booleanGoldenCases)) {
  test(`Exact Boolean golden output: ${name}`, () => {
    const actual = toEdit(make()());
    assert.deepEqual(JSON.parse(serializeEdit(actual)), golden[name]);
  });
}

test('Exact plate minus 25 cylinders in one cutter stays closed', t => {
  const plate = cube({ size: 2 });
  plate.verts = plate.verts.map(([x, y, z]) => [x, y, z * 0.1]);
  const cutter = { verts: [], edges: [], faces: [] };
  const hole = cylinder({ vertices: 16, radius: 0.12, depth: 1 });
  for (let row = -2; row <= 2; row++) for (let column = -2; column <= 2; column++) {
    const offset = cutter.verts.length;
    cutter.verts.push(...hole.verts.map(([x, y, z]) => [x + column * 0.36, y + row * 0.36, z]));
    cutter.faces.push(...hole.faces.map(face => face.map(id => id + offset)));
  }
  const mesh = fromEdit(plate), target = fromEdit(cutter);
  const start = performance.now();
  const result = evaluateBoolean(mesh, {
    object: 'cutter', operation: 'DIFFERENCE', solver: 'EXACT',
    targets: [{ name: 'cutter', mesh: target }],
  });
  t.diagnostic(`25-hole plate took ${(performance.now() - start).toFixed(2)} ms`);
  for (const [edge, adjacent] of result.edgeFaces) assert.equal(adjacent.size, 2, `Edge ${edge}`);
  assert.equal(result.verts.size - result.edges.size + result.faces.size, 2 - 2 * 25);
});
