import assert from 'node:assert/strict';
import test from 'node:test';
import { clearance, diagnose } from '../learn/src/forma-agent/index.js';
import { fromEdit, toEdit } from '../learn/src/mesh.js';
import { evaluateBoolean } from '../learn/src/modifiers/boolean.js';
import { evaluateSolidify } from '../learn/src/modifiers/solidify.js';
import { cube, cylinder, torus } from '../learn/src/primitives.js';

function placed(edit, transform = {}) {
  return fromEdit(toEdit(fromEdit(edit), transform));
}

function box(scale, location) {
  return placed(cube({ size: 1 }), { scale, location });
}

function tube(radius, depth, location, rotation, vertices = 8) {
  return placed(cylinder({ vertices, radius, depth }), { location, rotation });
}

function joined(...parts) {
  const verts = [], faces = [];
  for (const part of parts) {
    const edit = toEdit(part);
    const offset = verts.length;
    faces.push(...edit.faces.map(loop => loop.map(id => id + offset)));
    verts.push(...edit.verts);
  }
  return fromEdit({ verts, faces, edges: [] });
}

function boolean(left, operation, right) {
  return evaluateBoolean(left, {
    object: 'tool', operation, solver: 'EXACT', targets: [{ name: 'tool', mesh: right }],
  });
}

const report = mesh => diagnose(toEdit(mesh));

function solid(mesh, genus = 0, shells = 1) {
  const d = report(mesh);
  assert.equal(d.degenerateFaces, 0);
  assert.equal(d.flippedEdges, 0);
  assert.equal(d.solid, true);
  assert.equal(d.shells, shells);
  assert.equal(d.genus, genus);
}

test('Exact union of transverse cylinders leaves no collapsed seam faces', () => {
  const main = tube(1, 6, [0, 0, 0], [0, 90, 0]);
  const branch = tube(1, 3, [0, 0, 1.5]);
  solid(main);
  solid(branch);
  solid(boolean(main, 'UNION', branch));
});

test('Exact difference cuts two transverse holes from one joined cutter', () => {
  const wall = box([0.005, 0.04, 0.05]);
  const rotation = [0, 90, 0];
  const first = tube(0.003, 0.02, [0, -0.012, 0.01], rotation, 32);
  const second = tube(0.003, 0.02, [0, 0.012, 0.01], rotation, 32);
  solid(boolean(wall, 'DIFFERENCE', joined(first, second)), 2);
});

test('Exact difference preserves the seam of a cylinder united with a handle', () => {
  const body = tube(4, 9.5, [0, 0, 4.75], undefined, 16);
  const handle = placed(torus({ major_radius: 2, minor_radius: 0.5, major_segments: 16, minor_segments: 6 }),
    { rotation: [90, 0, 0], location: [5.2, 0, 4.8] });
  const union = boolean(body, 'UNION', handle);
  solid(boolean(union, 'DIFFERENCE', tube(3.7, 9.5, [0, 0, 5.05], undefined, 16)), 1);
});

test('Hinge cutters intersect before the difference and independent cuts clear the pin', () => {
  const plate = box([8, 2, 8], [-5, 0, 4]);
  const knuckles = joined(tube(2, 2, [0, 0, 1]), tube(2, 2, [0, 0, 7]));
  const leaf = boolean(plate, 'UNION', knuckles);
  const gap = tube(2.5, 5, [0, 0, 4]), bore = tube(1.25, 10, [0, 0, 4]);
  const pin = tube(1, 8, [0, 0, 4]);
  solid(leaf);
  solid(gap);
  solid(bore);
  assert.ok(report(boolean(gap, 'INTERSECT', bore)).volume > 0);
  const grouped = boolean(leaf, 'DIFFERENCE', joined(gap, bore));
  assert.ok(report(grouped).flippedEdges > 0);
  assert.equal(clearance(toEdit(grouped), toEdit(pin)).distance, 0);
  const separate = boolean(boolean(leaf, 'DIFFERENCE', gap), 'DIFFERENCE', bore);
  solid(separate, 2);
  assert.ok(clearance(toEdit(separate), toEdit(pin)).distance > 0.2);
});

test('Hinge link and knuckle already overlap inside the joined union operand', () => {
  const plate = box([4, 2, 8], [6, 0, 4]);
  const link = box([4, 2, 3], [3, 0, 4]), knuckle = tube(2, 3, [0, 0, 4]);
  const bore = tube(1.25, 10, [0, 0, 4]);
  const pin = tube(1, 8, [0, 0, 4]);
  assert.ok(report(boolean(link, 'INTERSECT', knuckle)).volume > 0);
  const grouped = boolean(plate, 'UNION', joined(link, knuckle));
  assert.equal(report(grouped).shells, 2);
  assert.ok(report(boolean(grouped, 'DIFFERENCE', bore)).flippedEdges > 0);
  const connected = boolean(boolean(plate, 'UNION', link), 'UNION', knuckle);
  const separate = boolean(connected, 'DIFFERENCE', bore);
  solid(separate, 1);
  assert.ok(clearance(toEdit(separate), toEdit(pin)).distance > 0.2);
});

test('A post above the Solidify floor stays separate and face contact joins it', () => {
  const open = box([8, 6, 4], [0, 0, 2]);
  open.removeFace(5);
  const body = evaluateSolidify(open, { thickness: 1, offset: -1 });
  solid(body);
  const floor = [...body.verts.values()].map(p => p[2]).find(z => z > 0 && z < 1);
  assert.ok(Math.abs(floor - 1 / Math.sqrt(3)) < 1e-15);
  const above = tube(0.5, 2, [0, 0, 2]);
  const gap = clearance(toEdit(body), toEdit(above)).distance;
  assert.ok(Math.abs(gap - (1 - floor)) < 1e-14);
  solid(boolean(body, 'UNION', above), 0, 2);
  const post = cylinder({ vertices: 8, radius: 0.5, depth: 2 });
  post.verts = post.verts.map(([x, y, z]) => [x, y, z < 0 ? floor : floor + 2]);
  solid(boolean(body, 'UNION', fromEdit(post)));
});
