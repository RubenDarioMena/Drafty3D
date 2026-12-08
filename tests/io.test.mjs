import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { fromEdit, Mesh, toEdit } from '../learn/src/mesh.js';
import { compareEdit } from '../learn/src/mesh-compare.js';
import { compareScene } from '../learn/src/scene-ops.js';
import { compareSurface } from '../learn/src/surface-compare.js';
import { exportOBJ, importOBJ } from '../learn/src/io/obj.js';
import { exportGLB } from '../learn/src/io/gltf.js';
import { loadProject, saveProject } from '../learn/src/io/project.js';
import { glbObjects, io, loadGLB } from './helpers/glb.mjs';

const fixtureDirectory = new URL('./fixtures/io/', import.meta.url);
const fixture = JSON.parse(await readFile(new URL('scene.json', fixtureDirectory), 'utf8'));
const sourceScene = { objects: fixture.objects };

function worldEdit(vertices, faces) {
  return toEdit(fromEdit({ verts: vertices, edges: [], faces }));
}

test('OBJ import preserves object topology and converts Blender coordinates to Z-up', async () => {
  const text = await readFile(new URL('scene.obj', fixtureDirectory), 'utf8');
  const imported = importOBJ(text);
  assert.deepEqual(imported.objects.map(object => object.name), fixture.objects.map(object => object.name));
  for (const reference of fixture.objects) {
    const object = imported.objects.find(item => item.name === reference.name);
    assert.deepEqual(object.location, [0, 0, 0]);
    assert.deepEqual(object.rotation, [0, 0, 0]);
    assert.deepEqual(object.scale, [1, 1, 1]);
    const actual = toEdit(object.mesh);
    const expected = worldEdit(reference.worldVerts, reference.mesh.faces);
    const result = compareEdit(actual, expected);
    assert.ok(result.ok, `${reference.name}: ${result.reason}`);
  }
});

test('OBJ export matches the Blender fixture object and geometry counts', () => {
  const imported = importOBJ(exportOBJ(sourceScene));
  assert.deepEqual(imported.objects.map(object => object.name), fixture.objects.map(object => object.name));
  for (const reference of fixture.objects) {
    const actualObject = imported.objects.find(object => object.name === reference.name);
    const expected = worldEdit(reference.worldVerts, reference.mesh.faces);
    const actual = toEdit(actualObject.mesh);
    assert.equal(actual.verts.length, expected.verts.length, reference.name + ' vertex count');
    assert.equal(actual.faces.length, expected.faces.length, reference.name + ' face count');
    const result = compareEdit(actual, expected);
    assert.ok(result.ok, `${reference.name}: ${result.reason}`);
  }
});

test('GLB export matches Blender world surfaces and object TRS', async () => {
  const bytes = exportGLB(sourceScene);
  const oursDocument = await io.readBinary(bytes);
  const referenceDocument = await io.read(fileURLToPath(new URL('scene.glb', fixtureDirectory)));
  const ours = glbObjects(oursDocument);
  const reference = await loadGLB(new URL('scene.glb', fixtureDirectory));
  assert.deepEqual([...ours.keys()], [...reference.keys()]);

  const nodeMap = document => {
    const nodes = new Map();
    (document.getRoot().getDefaultScene() ?? document.getRoot().listScenes()[0]).traverse(node => {
      if (node.getMesh()) nodes.set(node.getName(), node);
    });
    return nodes;
  };
  const actualNodes = nodeMap(oursDocument), expectedNodes = nodeMap(referenceDocument);
  assert.deepEqual([...actualNodes.keys()], [...expectedNodes.keys()]);
  for (const [name, actual] of ours) {
    const expected = reference.get(name);
    const surface = compareSurface(actual.world, expected.world, { tol: 1e-4 });
    assert.ok(surface.ok, `${name}: ${surface.reason}`);
    const a = actualNodes.get(name), b = expectedNodes.get(name);
    for (const key of ['Translation', 'Rotation', 'Scale']) {
      const left = a['get' + key](), right = b['get' + key]();
      assert.equal(left.length, right.length, name + ' ' + key + ' size');
      left.forEach((value, i) => assert.ok(Math.abs(value - right[i]) <= 1e-4,
        `${name} ${key}[${i}] ${value} != ${right[i]}`));
    }
  }
});

test('project round trip preserves scene state, Mesh ids, and element selection', () => {
  const mesh = new Mesh();
  const v0 = mesh.addVert([0, 0, 0]);
  const v1 = mesh.addVert([1, 0, 0]);
  const v2 = mesh.addVert([1, 1, 0]);
  const v3 = mesh.addVert([0, 1, 0]);
  const face = mesh.addFace([v0, v1, v2, v3]);
  const removed = mesh.addVert([4, 4, 4]);
  mesh.removeVert(removed);
  mesh.selection.verts.add(v2);
  mesh.selection.edges.add(mesh.edgeBetween(v0, v1));
  mesh.selection.faces.add(face);
  const scene = {
    objects: [{ name: 'Panel', collection: null, location: [2, 3, 4], rotation: [12, 25, -7], scale: [1, 2, 3],
      hidden: false, mesh }],
    collections: [], active: 'Panel', selected: ['Panel'],
  };

  const encoded = saveProject(scene);
  assert.deepEqual(Object.keys(JSON.parse(encoded)), ['format', 'version', 'scene']);
  const restored = loadProject(encoded);
  assert.ok(compareScene(restored, scene).ok);
  const copy = restored.objects[0].mesh;
  assert.ok(copy instanceof Mesh);
  assert.deepEqual([...copy.verts.keys()], [...mesh.verts.keys()]);
  assert.deepEqual([...copy.edges.keys()], [...mesh.edges.keys()]);
  assert.deepEqual([...copy.faces.keys()], [...mesh.faces.keys()]);
  for (const kind of ['verts', 'edges', 'faces']) {
    assert.deepEqual([...copy.selection[kind]], [...mesh.selection[kind]]);
  }
  assert.equal(copy.nextId.verts, mesh.nextId.verts);
  assert.deepEqual(toEdit(copy), toEdit(mesh));
});

test('project loader rejects unknown format versions', () => {
  assert.throws(() => loadProject(JSON.stringify({ format: 'flashcraft-project', version: 2, scene: {} })), /version/);
});
