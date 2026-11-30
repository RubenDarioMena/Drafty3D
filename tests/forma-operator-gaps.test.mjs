import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { FormaEngine } from '../learn/src/forma/engine.js';

function fixtures(group) {
  return JSON.parse(readFileSync(new URL(`./fixtures/forma-${group}-blender.json`, import.meta.url)));
}

// One float32 spacing at the scale of the operands, including before subtraction.
function coordinates(actual, expected, scale) {
  assert.equal(actual.length, expected.length);
  expected.forEach((x, i) => {
    const tolerance = 2 ** -23 * Math.max(scale, Math.abs(x));
    assert.ok(Math.abs(actual[i] - x) <= tolerance, `${actual[i]} vs ${x} (±${tolerance})`);
  });
}

for (const group of ['select-random', 'vertex-random', 'merge-types', 'remove-doubles', 'origin-mass']) {
  for (const [index, c] of fixtures(group).entries()) {
    test(`Forma / Blender 5.3 / ${group} ${index} ${JSON.stringify(c.params)}`, () => {
      const object = { name: 'Model', mesh: c.before };
      if (c.location) Object.assign(object, { location: c.location, scale: c.scale });
      const engine = new FormaEngine({ cursor: c.cursor, active: 'Model', selected: ['Model'], objects: [object],
        mode: c.mode ? 'EDIT' : 'OBJECT', selectMode: c.mode ?? 'VERT' });
      engine.execute(c.operator ?? 'object.origin_set', c.params);
      const result = engine.state.objects[0], mesh = result.mesh;
      assert.equal(mesh.verts.length, c.after.verts.length);
      const geometryScale = Math.max(...c.before.verts.flat().map(Math.abs));
      if (group === 'vertex-random' || group === 'origin-mass') {
        const inputScale = Math.max(Math.abs(c.params.offset ?? 0), geometryScale);
        mesh.verts.forEach((p, i) => coordinates(p, c.after.verts[i], inputScale));
      } else {
        assert.deepEqual(mesh.verts, c.after.verts);
      }
      assert.deepEqual(mesh.faces, c.after.faces ?? c.before.faces);
      if (c.after.location) {
        const worldScale = geometryScale * Math.max(...c.scale.map(Math.abs));
        coordinates(result.location, c.after.location, Math.max(worldScale, ...c.location.map(Math.abs)));
      } else {
        assert.deepEqual(mesh.edges, c.after.edges);
        for (const domain of ['verts', 'edges', 'faces']) {
          assert.deepEqual(mesh.selection[domain].toSorted((a, b) => a - b), c.after.selection[domain]);
        }
      }
    });
  }
}

// Feeding the projected contour directly isolates face subdivision from picking,
// camera setup and pixel rounding. The cutter and target lie in the same plane.
test.todo('mesh.knife_project / closed interior contour subdivision and boundary bridges', () => {
  const [c] = fixtures('knife-project');
  const engine = new FormaEngine({ objects: [{ name: 'Model', mesh: c.before }],
    active: 'Model', selected: ['Model'], mode: 'EDIT' });
  engine.execute('mesh.knife_tool', { points: [...c.contour, c.contour[0]],
    view: { position: [0, 0, 4], target: [0, 0, 0], ortho: 3, regionHeight: 0 } });
  assert.deepEqual(engine.state.objects[0].mesh.faces, c.after.faces);
});
