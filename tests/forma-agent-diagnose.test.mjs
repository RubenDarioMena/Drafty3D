import test from 'node:test';
import assert from 'node:assert/strict';
import { FormaEngine } from '../learn/src/forma/index.js';
import { diagnose, diagnoseEngine, formatDiagnosis, formatNumber } from '../learn/src/forma-agent/index.js';
import { cube, cylinder, plane, torus, uvSphere } from '../learn/src/primitives.js';

const close = (actual, expected, tol = 1e-9) =>
  assert.ok(Math.abs(actual - expected) <= tol, `${actual} is not within ${tol} of ${expected}`);

function joined(...meshes) {
  const verts = [], faces = [];
  for (const mesh of meshes) {
    const base = verts.length;
    verts.push(...mesh.verts);
    faces.push(...mesh.faces.map(face => face.map(v => v + base)));
  }
  return { verts, faces };
}

const moved = (mesh, offset) => ({ ...mesh, verts: mesh.verts.map(v => v.map((x, i) => x + offset[i])) });

test('a cube is a solid of genus 0 with exact volume, area and size', () => {
  const d = diagnose(cube({ size: 2 }));
  assert.equal(d.verts, 8);
  assert.equal(d.edges, 12);
  assert.equal(d.faces, 6);
  assert.equal(d.euler, 2);
  assert.equal(d.genus, 0);
  assert.equal(d.shells, 1);
  assert.ok(d.watertight && d.solid && d.consistentWinding && !d.inverted);
  close(d.volume, 8);
  close(d.area, 24);
  assert.deepEqual(d.size, [2, 2, 2]);
});

test('a torus has genus 1 and a cylinder genus 0', () => {
  const ring = diagnose(torus());
  assert.equal(ring.genus, 1);
  assert.ok(ring.solid);
  const can = diagnose(cylinder({ vertices: 32, radius: 1, depth: 2 }));
  assert.equal(can.genus, 0);
  assert.ok(can.solid);
  // A 32-gon prism: area of the polygon times the height.
  close(can.volume, 32 / 2 * Math.sin(2 * Math.PI / 32) * 2, 1e-6);
});

test('an open plane is a disk: boundary edges, genus 0 and not solid', () => {
  const d = diagnose(plane());
  assert.equal(d.boundaryEdges, 4);
  assert.equal(d.genus, 0);
  assert.equal(d.watertight, false);
  assert.equal(d.solid, false);
});

test('separate pieces are counted as shells and their genus adds up', () => {
  const d = diagnose(joined(cube(), moved(cube(), [3, 0, 0]), moved(torus(), [0, 4, 0])));
  assert.equal(d.shells, 3);
  assert.equal(d.genus, 1);
  assert.ok(d.solid);
});

test('one reversed face breaks winding; reversing all faces gives an inverted solid', () => {
  const one = cube();
  one.faces[0] = [...one.faces[0]].reverse();
  const flipped = diagnose(one);
  assert.equal(flipped.consistentWinding, false);
  assert.equal(flipped.flippedEdges, 4);
  assert.equal(flipped.solid, false);

  const all = cube();
  all.faces = all.faces.map(face => [...face].reverse());
  const inside = diagnose(all);
  assert.ok(inside.watertight && inside.consistentWinding);
  assert.equal(inside.inverted, true);
  assert.equal(inside.solid, false);
  close(inside.signedVolume, -8);
});

test('non-finite coordinates, degenerate faces and loose vertices are reported', () => {
  const broken = cube();
  broken.verts[0] = [NaN, 0, 0];
  assert.equal(diagnose(broken).nanVerts, 1);
  assert.equal(diagnose(broken).solid, false);

  const sliver = cube();
  sliver.verts.push([5, 0, 0], [6, 0, 0], [7, 0, 0], [9, 9, 9]);
  sliver.faces.push([8, 9, 10]);
  const d = diagnose(sliver);
  assert.equal(d.degenerateFaces, 1);
  assert.equal(d.loose, 1);
  assert.equal(d.solid, false);
});

test('a vertex shared by two cubes and an edge shared by three faces are non-manifold', () => {
  const a = cube({ size: 2 });
  const b = moved(cube({ size: 2 }), [2, 2, 2]);
  const pinch = joined(a, b);
  // Weld b's (-1,-1,-1) corner, at (1,1,1), onto a's (1,1,1) corner.
  const d = diagnose(pinch, { weld: true });
  assert.equal(d.nonManifoldVerts, 1);
  assert.equal(d.nonManifoldEdges, 0);
  assert.equal(d.shells, 1);
  assert.equal(d.genus, null);
  assert.equal(d.solid, false);

  const fin = {
    verts: [[0, 0, 0], [0, 0, 1], [1, 0, 0], [1, 0, 1], [-1, 0, 0], [-1, 0, 1], [0, 1, 0], [0, 1, 1]],
    faces: [[0, 2, 3, 1], [1, 5, 4, 0], [0, 6, 7, 1]],
  };
  assert.equal(diagnose(fin).nonManifoldEdges, 1);
});

test('the cage format and triangle buffers give the same topology as Forma meshes', () => {
  const sphere = uvSphere();
  const faceOffsets = [0];
  for (const face of sphere.faces) faceOffsets.push(faceOffsets.at(-1) + face.length);
  const cage = {
    positions: Float32Array.from(sphere.verts.flat()),
    faceOffsets: Uint32Array.from(faceOffsets),
    faceIndices: Uint32Array.from(sphere.faces.flat()),
  };
  const fromCage = diagnose(cage);
  assert.equal(fromCage.verts, sphere.verts.length);
  assert.equal(fromCage.faces, sphere.faces.length);
  assert.equal(fromCage.genus, 0);
  assert.ok(fromCage.solid);

  // Unwelded triangles, as display buffers split corners at seams.
  const positions = [], indices = [];
  for (const face of sphere.faces) {
    for (let i = 1; i + 1 < face.length; i++) {
      for (const v of [face[0], face[i], face[i + 1]]) {
        indices.push(positions.length / 3);
        positions.push(...sphere.verts[v]);
      }
    }
  }
  const fromTriangles = diagnose({ positions: Float32Array.from(positions), indices: Uint32Array.from(indices) });
  assert.equal(fromTriangles.source, 'triangles');
  assert.equal(fromTriangles.verts, sphere.verts.length);
  assert.equal(fromTriangles.genus, 0);
  assert.ok(fromTriangles.solid);
  close(fromTriangles.volume, fromCage.volume, 1e-5);
});

test('diagnose accepts evaluatedMesh polygons as a watertight genus-zero shell', () => {
  const engine = new FormaEngine();
  engine.execute('mesh.primitive_cube_add');
  const result = diagnose(engine.evaluatedMesh(engine.snapshot().active));
  assert.equal(result.watertight, true);
  assert.equal(result.genus, 0);
  assert.equal(result.shells, 1);
  assert.equal(result.faces, 6);
});

test('diagnoseEngine sees modifiers and object transforms through the public API', t => {
  const engine = new FormaEngine();
  engine.execute('mesh.primitive_cube_add', { size: 2 });
  // 8 sides keep Forma's exact boolean fast (32 sides take over 10 s; see plan section 8).
  engine.execute('mesh.primitive_cylinder_add', { radius: 0.5, depth: 3, vertices: 8 });
  engine.execute('object.select_set', { name: 'Cube' });
  engine.execute('object.modifier_add', { type: 'BOOLEAN' });
  engine.execute('object.modifier_set_property', { modifier: 'Boolean', property: 'object', value: 'Cylinder' });
  engine.execute('object.select_set', { name: 'Cylinder' });
  engine.execute('object.hide_view_set', {});

  let [result] = diagnoseEngine(engine);
  assert.equal(result.name, 'Cube');
  assert.equal(result.diagnosis.genus, 1, 'the boolean hole goes through the cube');
  assert.ok(result.diagnosis.solid);
  const prism = 8 / 2 * 0.25 * Math.sin(2 * Math.PI / 8) * 2;
  close(result.diagnosis.volume, 8 - prism, 1e-4);
  const storeStage = t.mock.method(engine._modifierEvaluationCache, 'set');
  close(diagnose(engine.evaluatedMesh('Cube')).volume, 8 - prism, 1e-4);
  assert.equal(storeStage.mock.callCount(), 0);
  storeStage.mock.restore();

  engine.execute('object.select_set', { name: 'Cube' });
  engine.execute('transform.resize', { value: [2, 1, 1] });
  [result] = diagnoseEngine(engine, { names: ['Cube'] });
  close(result.diagnosis.size[0], 4, 1e-6);
  // The cutter keeps its size: only the cube doubles.
  close(result.diagnosis.volume, 16 - prism, 2e-4);
  assert.equal(result.diagnosis.genus, 1);

  // Moving the cube away from the cutter removes the hole, as in Blender.
  engine.execute('transform.translate', { value: [10, 0, 0] });
  [result] = diagnoseEngine(engine, { names: ['Cube'] });
  close(result.diagnosis.bbox.min[0], 8, 1e-6);
  assert.equal(result.diagnosis.genus, 0);
  close(result.diagnosis.volume, 16, 1e-6);
});

test('the line format is compact when healthy and names each problem when not', () => {
  assert.equal(formatDiagnosis('cube', diagnose(cube())),
    '- cube: V=8 F=6 WT=ok NM=0 B=0 g=0 shells=1 vol=8 size=[2,2,2] bbox=[-1,-1,-1]..[1,1,1]');
  const open = plane();
  const line = formatDiagnosis('sheet', diagnose(open));
  assert.match(line, /WT=no NM=0 B=4 g=0 shells=1 vol=0 /);
  const flipped = cube();
  flipped.faces[2] = [...flipped.faces[2]].reverse();
  assert.match(formatDiagnosis('box', diagnose(flipped)), / CW=no\(4\) /);
  assert.equal(formatNumber(2863.119), '2863');
  assert.equal(formatNumber(0.000123456), '0.0001235');
  assert.equal(formatNumber(-0), '0');
  assert.equal(formatNumber(NaN), 'nan');
});

test('diagnosing 50 000 faces stays within the plan budget', () => {
  const sphere = uvSphere({ segments: 256, ring_count: 196 });
  assert.ok(sphere.faces.length >= 50000);
  for (let i = 0; i < 5; i++) diagnose(sphere);
  const start = performance.now();
  const d = diagnose(sphere);
  const elapsed = performance.now() - start;
  assert.ok(d.solid);
  // Plan budget: 30 ms once warm (about 22 ms measured here). The test allows slower CI machines.
  assert.ok(elapsed < 300, `diagnose took ${elapsed.toFixed(1)} ms`);
  test.diagnostic?.(`diagnose 50k faces: ${elapsed.toFixed(1)} ms`);
});
