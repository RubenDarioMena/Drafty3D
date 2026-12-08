import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { fromEdit, toEdit } from '../../learn/src/mesh.js';
import { cube, cylinder, uvSphere } from '../../learn/src/primitives.js';
import { evaluateBoolean, evaluateEditIntersection } from '../../learn/src/modifiers/boolean.js';

export const booleanGoldenPath = new URL('../fixtures/boolean-golden.json', import.meta.url);

function objectCase(target, operation) {
  const mesh = fromEdit(cube({ size: 2 }));
  const targets = [{ name: 'b', mesh: fromEdit(target) }];
  return () => evaluateBoolean(mesh, {
    object: 'b', operation, solver: 'EXACT', targets,
  });
}

function placed(edit, transform) {
  return toEdit(fromEdit(edit), transform);
}

const cylinder32 = () => cylinder({ vertices: 32, radius: 0.5, depth: 3 });
const topologyFixture = new URL('../fixtures/mesh-topology-operators-blender.json', import.meta.url);

function editCase(scenario, mode, separateMode) {
  const cases = JSON.parse(readFileSync(topologyFixture, 'utf8'));
  const { before, params } = cases.find(item => item.operator === 'mesh.intersect' &&
    item.scenario === scenario && item.params.mode === mode && item.params.separate_mode === separateMode);
  const mesh = fromEdit(before);
  return () => evaluateEditIntersection(mesh, params);
}

export const booleanGoldenCases = {
  'cube-minus-cylinder-32': () => objectCase(cylinder32(), 'DIFFERENCE'),
  'cube-union-cylinder-32': () => objectCase(cylinder32(), 'UNION'),
  'cube-intersect-cylinder-32': () => objectCase(cylinder32(), 'INTERSECT'),
  'cube-minus-rotated-cube': () => objectCase(placed(cube(), {
    rotation: [0, 0, 30], location: [0.5, 0.3, 0.4],
  }), 'DIFFERENCE'),
  'cube-minus-sphere': () => objectCase(placed(uvSphere({ segments: 16, ring_count: 8, radius: 0.8 }), {
    location: [0.6, 0.2, 0.3],
  }), 'DIFFERENCE'),
  'cube-minus-coplanar-cylinder-12': () =>
    objectCase(cylinder({ vertices: 12, radius: 0.5, depth: 2 }), 'DIFFERENCE'),
  'edit-intersect-selected-transverse': () => editCase('transverse', 'SELECT', 'ALL'),
  'edit-intersect-selected-unselected-coplanar': () => editCase('coplanar', 'SELECT_UNSELECT', 'CUT'),
};

// Keep signed zeros as JSON numbers. Undefined properties follow standard JSON rules.
export function serializeEdit(value, space) {
  return JSON.stringify(value, (_, item) => Object.is(item, -0) ? JSON.rawJSON('-0') : item, space);
}

// Run with no arguments to regenerate the fixture, or with --benchmark [case]
// to time the second evaluation without writing any results.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , mode, selected] = process.argv;
  if (mode && mode !== '--benchmark') throw new Error('Expected --benchmark [case]');
  const names = selected ? [selected] : Object.keys(booleanGoldenCases);
  const output = {};
  for (const name of names) {
    const run = booleanGoldenCases[name]();
    run();
    const start = performance.now();
    const result = run();
    console.log(`${name}: ${(performance.now() - start).toFixed(2)} ms (V=${result.verts.size}, F=${result.faces.size})`);
    if (!mode) output[name] = toEdit(result);
  }
  if (!mode) writeFileSync(booleanGoldenPath, serializeEdit(output, 2) + '\n');
}
