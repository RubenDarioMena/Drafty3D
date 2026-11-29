import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fromEdit, toEdit } from '../learn/src/mesh.js';
import { extrudeRegion } from '../learn/src/ops/extrude.js';
import { exportGLB } from '../learn/src/io/gltf.js';
import { importGLB } from '../learn/src/io/gltf-import.js';
import { loadProject, saveProject } from '../learn/src/io/project.js';

const directory = new URL('./fixtures/materials/', import.meta.url);
const glb = new Uint8Array(await readFile(new URL('materials.glb', directory)));
const reference = JSON.parse(await readFile(new URL('materials.json', directory), 'utf8')).afterGltfRoundTrip;

function near(actual, expected, label, tolerance = 1e-4) {
  assert.equal(actual.length, expected.length, label + ' length');
  actual.forEach((value, index) => assert.ok(Math.abs(value - expected[index]) <= tolerance,
    `${label}[${index}] ${value} != ${expected[index]}`));
}

function expectedByName(name) {
  const value = reference.find(item => item.name === name);
  assert.ok(value, 'fixture material ' + name);
  return value;
}

function assertPrincipled(material, expected, label = material.name) {
  assert.equal(material.name, expected.name, label + ' name');
  if (expected.baseColor) near(material.baseColor, expected.baseColor, label + ' baseColor');
  else assert.ok(material.baseColorTexture, label + ' base color texture');
  near([material.metallic, material.roughness, material.emissionStrength, material.alpha],
    [expected.metallic, expected.roughness, expected.emissionStrength, expected.alpha], label + ' scalars');
  near(material.emissionColor, expected.emission, label + ' emission');
  if (expected.baseColorTexture) {
    assert.ok(material.baseColorTexture, label + ' texture');
    assert.equal(material.baseColorTexture.interpolation, 'Closest');
  } else assert.equal(material.baseColorTexture, undefined, label + ' texture absence');
  assert.equal(material.blendMode, expected.alpha < 1 ? 'BLEND' : 'OPAQUE', label + ' blend mode');
}

function faceMaterialIndices(mesh) {
  return [...mesh.faces.keys()].map(id => mesh.materialIndices.get(id) ?? 0);
}

test('Blender GLB imports Principled values, image sampling, and object material assignments', () => {
  const scene = importGLB(glb);
  assert.deepEqual(scene.materials.map(material => material.name), reference.map(material => material.name));
  for (const expected of reference) assertPrincipled(scene.materials.find(material => material.name === expected.name), expected);

  assert.deepEqual(scene.objects.map(object => object.name), ['Checker', 'Glass', 'Glow', 'Paint', 'Steel']);
  for (const object of scene.objects) {
    assert.equal(object.materialSlots.length, 1, object.name + ' material slot count');
    assert.equal(scene.materials[object.materialSlots[0]].name, object.name, object.name + ' material slot');
    assert.equal(object.mesh.verts.size, 8, object.name + ' shared vertices');
    assert.equal(object.mesh.faces.size, 12, object.name + ' triangles');
    assert.deepEqual(toEdit(object.mesh).materialIndices, Array(12).fill(0), object.name + ' edit material indices');
    assert.deepEqual(faceMaterialIndices(object.mesh), Array(12).fill(0), object.name + ' face material indices');
  }
});

test('GLB export and import round trip all fixture material values and PNG bytes', () => {
  const source = importGLB(glb);
  const roundTrip = importGLB(exportGLB(source));
  assert.deepEqual(roundTrip.objects.map(object => object.name), source.objects.map(object => object.name));
  assert.deepEqual(roundTrip.materials.map(material => material.name), source.materials.map(material => material.name));
  for (const expected of reference) {
    const material = roundTrip.materials.find(item => item.name === expected.name);
    assertPrincipled(material, expected, 'round trip ' + expected.name);
  }
  const originalTexture = source.materials.find(material => material.name === 'Checker').baseColorTexture;
  const copiedTexture = roundTrip.materials.find(material => material.name === 'Checker').baseColorTexture;
  assert.deepEqual(copiedTexture.image.bytes, originalTexture.image.bytes);
  assert.equal(copiedTexture.image.width, originalTexture.image.width);
  assert.equal(copiedTexture.image.height, originalTexture.image.height);

  for (const object of roundTrip.objects) {
    assert.equal(roundTrip.materials[object.materialSlots[0]].name, object.name);
    assert.deepEqual(faceMaterialIndices(object.mesh), faceMaterialIndices(source.objects.find(item => item.name === object.name).mesh));
  }
});

test('Mesh material indices survive edit conversion, copying, face creation, and project save/load', () => {
  const mesh = fromEdit({
    verts: [[0, 0, 0], [2, 0, 0], [2, 2, 0], [0, 2, 0]],
    edges: [], faces: [[0, 1, 2, 3]], materialIndices: [1],
    selection: { verts: [], edges: [], faces: [0] },
  });
  assert.deepEqual(toEdit(mesh).materialIndices, [1]);
  assert.deepEqual(toEdit(mesh.copy()).materialIndices, [1]);
  assert.deepEqual(toEdit(fromEdit({ verts: [[0, 0, 0], [1, 0, 0], [0, 1, 0]], edges: [], faces: [[0, 1, 2]],
    materialIndices: [0] })).materialIndices, [0]);

  const extruded = extrudeRegion(mesh, { offset: [0, 0, 1] });
  assert.ok(faceMaterialIndices(extruded).every(index => index === 1));

  const scene = importGLB(glb);
  scene.objects[0].mesh.materialIndices.set(scene.objects[0].mesh.faces.keys().next().value, 2);
  const restored = loadProject(saveProject(scene));
  assert.deepEqual(restored.materials.map(material => material.name), scene.materials.map(material => material.name));
  assert.deepEqual([...restored.materials[0].baseColorTexture.image.bytes],
    [...scene.materials[0].baseColorTexture.image.bytes]);
  for (let i = 0; i < scene.objects.length; i++) {
    assert.deepEqual(toEdit(restored.objects[i].mesh).materialIndices, toEdit(scene.objects[i].mesh).materialIndices);
    assert.deepEqual(restored.objects[i].materialSlots, scene.objects[i].materialSlots);
  }
});

test('GLB keeps distinct face material slots on a shared object', () => {
  const scene = {
    materials: [
      { name: 'Red', baseColor: [1, 0, 0, 1] },
      { name: 'Blue', baseColor: [0, 0, 1, 1] },
    ],
    objects: [{ name: 'Pair', location: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], materialSlots: [0, 1],
      mesh: fromEdit({ verts: [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [2, 0, 0], [2, 1, 0]],
        edges: [], faces: [[0, 1, 2, 3], [1, 4, 5, 2]], materialIndices: [0, 1] }) }],
  };
  const restored = importGLB(exportGLB(scene));
  assert.deepEqual(faceMaterialIndices(restored.objects[0].mesh), [0, 0, 1, 1]);
  assert.deepEqual(restored.objects[0].materialSlots.map(index => restored.materials[index].name), ['Red', 'Blue']);
});
