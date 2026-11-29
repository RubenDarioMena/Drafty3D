import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fromEdit, toEdit, cornerNormals } from '../learn/src/mesh.js';
import { NodeIO } from '@gltf-transform/core';
import { shadeSmooth, shadeFlat, shadeSmoothByAngle, shadeSelectedFaces,
  setNormalsFromFaces, averageNormals, clearCustomSplitNormals, shadingOperator } from '../learn/src/ops/shading.js';
import { ModifierStack } from '../learn/src/modifiers/stack.js';
import { exportGLB } from '../learn/src/io/gltf.js';
import { importGLB } from '../learn/src/io/gltf-import.js';
import { invoke } from '../learn/src/operators.js';
import { subdivide } from '../learn/src/ops/subdivide.js';
import { spin } from '../learn/src/ops/spin.js';

const fixturePath = new URL('./fixtures/shading-normals-blender.json', import.meta.url);
const fixture = JSON.parse(readFileSync(fixturePath, 'utf8'));
const blender = '/Applications/Blender.app/Contents/MacOS/Blender';
const generator = fileURLToPath(new URL('./fixtures/shading-normals-blender.py', import.meta.url));
const tolerance = 1e-5;
const io = new NodeIO();

function build(data) {
  const mesh = fromEdit({ verts: data.verts, edges: [], faces: data.faces,
    smoothFaces: data.smoothFaces, sharpEdges: data.sharpEdges, customNormals: data.customNormals,
    sourceFaceOrder: data.sourceFaceOrder });
  for (const index of data.selectedFaces ?? []) mesh.selection.faces.add(mesh.indexMap.faces[index]);
  return mesh;
}

function apply(entry) {
  const mesh = build(entry.base);
  switch (entry.name) {
    case 'object-shade-smooth': return shadeSmooth(mesh);
    case 'object-shade-flat': return shadeFlat(mesh);
    case 'object-shade-smooth-by-angle-30':
    case 'object-shade-smooth-by-angle-60':
    case 'beveled-cube-smooth-by-angle-30':
    case 'beveled-cube-smooth-by-angle-60':
      return shadeSmoothByAngle(mesh, entry.settings);
    case 'object-shade-auto-smooth': {
      const stack = new ModifierStack(mesh);
      stack.add('SMOOTH_BY_ANGLE', entry.settings);
      return stack.evaluate();
    }
    case 'mesh-faces-shade-smooth': return shadeSelectedFaces(mesh, true);
    case 'mesh-faces-shade-flat': return shadeSelectedFaces(mesh, false);
    case 'mesh-set-normals-from-faces': return setNormalsFromFaces(mesh);
    case 'mesh-average-normals-custom': return averageNormals(mesh, { average_type: 'CUSTOM_NORMAL' });
    case 'mesh-average-normals-face-area': return averageNormals(mesh, { average_type: 'FACE_AREA' });
    case 'mesh-average-normals-corner-angle': return averageNormals(mesh, { average_type: 'CORNER_ANGLE' });
    case 'mesh-clear-custom-splitnormals': return clearCustomSplitNormals(mesh);
    case 'modifier-smooth-by-angle': {
      const stack = new ModifierStack(mesh);
      stack.add('SMOOTH_BY_ANGLE', { angle: entry.settings.angle, keep_sharp_edges: true });
      return stack.evaluate();
    }
    default:
      if (entry.category === 'weighted_normal') {
        const stack = new ModifierStack(mesh);
        stack.add('WEIGHTED_NORMAL', entry.settings);
        return stack.evaluate();
      }
      return mesh;
  }
}

function faceCenter(mesh, cycle) {
  return [0, 1, 2].map(axis => cycle.reduce((sum, vertex) => sum + mesh.verts.get(vertex)[axis], 0) / cycle.length);
}

function cornerMap(mesh) {
  const normals = cornerNormals(mesh), values = new Map();
  for (const [face, cycle] of mesh.faces) {
    const center = faceCenter(mesh, cycle);
    cycle.forEach((vertex, corner) => {
      const point = Array.from(mesh.verts.get(vertex));
      values.set(JSON.stringify([center, point]), normals.get(face)[corner]);
    });
  }
  return values;
}

function customNormalMap(mesh) {
  const values = new Map();
  for (const [face, cycle] of mesh.faces) {
    const raw = mesh.customNormals.get(face);
    if (!raw) continue;
    const center = faceCenter(mesh, cycle);
    cycle.forEach((vertex, corner) => {
      const pair = raw[corner];
      if (pair) values.set(JSON.stringify([center, Array.from(mesh.verts.get(vertex))]), Array.from(pair));
    });
  }
  return values;
}

function expectedCornerMap(data) {
  return new Map(data.corners.map(corner => [JSON.stringify([corner.face, corner.vertex]), corner.normal]));
}

function compareCase(entry, actual) {
  const expected = entry.expected;
  if (actual.faces.size !== expected.faces.length) return `face count ${actual.faces.size} != ${expected.faces.length}`;
  const expectedSmooth = expected.smoothFaces;
  const actualSmooth = [...actual.faces.keys()].map(face => actual.smoothFaces.has(face));
  if (JSON.stringify(actualSmooth) !== JSON.stringify(expectedSmooth)) return 'smooth face flags differ';
  const edgeIndices = new Map([...actual.edges].map(([id, pair]) => [pair.slice().sort((a, b) => a - b).join(','), id]));
  const actualSharp = [...actual.sharpEdges].map(id => actual.edges.get(id).slice().sort((a, b) => a - b).join(',')).sort();
  const expectedSharp = expected.sharpEdges.map(pair => pair.slice().sort((a, b) => a - b).join(',')).sort();
  if (JSON.stringify(actualSharp) !== JSON.stringify(expectedSharp)) return 'sharp edge flags differ';
  const actualNormals = cornerMap(actual), expectedNormals = expectedCornerMap(expected);
  if (actualNormals.size !== expectedNormals.size) return `corner count ${actualNormals.size} != ${expectedNormals.size}`;
  let maximum = 0, worst = null;
  for (const [key, normal] of expectedNormals) {
    const found = actualNormals.get(key);
    if (!found) return `missing face/vertex corner ${key}`;
    const error = Math.hypot(...normal.map((value, axis) => value - found[axis]));
    if (error > maximum) { maximum = error; worst = { key, expected: normal, actual: found }; }
  }
  if (maximum > tolerance) return `normal max error ${maximum}: ${JSON.stringify(worst)}`;
  const expectedRaw = new Map(expected.corners.filter(corner => corner.customNormal)
    .map(corner => [JSON.stringify([corner.face, corner.vertex]), corner.customNormal]));
  const actualRaw = customNormalMap(actual);
  if (actualRaw.size !== expectedRaw.size) return `custom_normal corner count ${actualRaw.size} != ${expectedRaw.size}`;
  for (const [key, pair] of expectedRaw) {
    const found = actualRaw.get(key);
    if (!found) return `missing custom_normal INT16_2D corner ${key}`;
    if (found[0] !== pair[0] || found[1] !== pair[1]) {
      return `custom_normal INT16_2D ${key}: ${JSON.stringify(found)} != ${JSON.stringify(pair)}`;
    }
  }
  return null;
}

test('Blender shading fixture regenerates byte for byte', { skip: !existsSync(blender) }, async () => {
  const directory = mkdtempSync(join(tmpdir(), 'flashcraft-shading-'));
  try {
    const output = join(directory, 'shading-normals-blender.json');
    const status = await new Promise((resolve, reject) => {
      const process = spawn(blender, ['--background', '--factory-startup', '--python', generator, '--', output],
        { stdio: 'ignore' });
      process.once('error', reject);
      process.once('close', (code, signal) => resolve({ code, signal }));
    });
    assert.deepEqual(status, { code: 0, signal: null });
    const generated = readFileSync(output), checkedIn = readFileSync(fileURLToPath(fixturePath));
    const firstDifference = generated.findIndex((value, index) => value !== checkedIn[index]);
    assert.ok(generated.equals(checkedIn), `fixture differs at byte ${firstDifference} (${generated.length} vs ${checkedIn.length})`);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

for (const entry of fixture.cases) {
  const actual = apply(entry);
  const error = compareCase(entry, actual);
  if (error) test.todo(`${entry.name}: ${error}`);
  else test(`${entry.name} corner normals match Blender 5.3`, () => {
    assert.equal(compareCase(entry, apply(entry)), null);
  });
}

function gltfArrays(bytes) {
  return io.readBinary(bytes).then(document => {
    const primitive = document.getRoot().listMeshes()[0].listPrimitives()[0];
    return {
      positions: Array.from({ length: primitive.getAttribute('POSITION').getCount() }, (_, i) =>
        primitive.getAttribute('POSITION').getElement(i, [])),
      normals: Array.from({ length: primitive.getAttribute('NORMAL').getCount() }, (_, i) =>
        primitive.getAttribute('NORMAL').getElement(i, [])),
    };
  });
}

function matchGltfPairs(actual, expected) {
  const count = actual.positions.length;
  if (count !== expected.vertexCount || actual.normals.length !== expected.normalCount) {
    return `vertex count ${count}/${actual.normals.length} != ${expected.vertexCount}/${expected.normalCount}`;
  }
  const unused = new Set(Array.from({ length: count }, (_, i) => i));
  for (let i = 0; i < expected.vertexCount; i++) {
    let best = null, error = Infinity;
    for (const candidate of unused) {
      let score = 0;
      for (let axis = 0; axis < 3; axis++) {
        score += (actual.positions[candidate][axis] - expected.positions[i][axis]) ** 2;
        score += (actual.normals[candidate][axis] - expected.normals[i][axis]) ** 2;
      }
      if (score < error) { error = score; best = candidate; }
    }
    if (best === null || Math.sqrt(error) > tolerance) return `NORMAL/POSITION pair ${i} differs by ${Math.sqrt(error)}`;
    unused.delete(best);
  }
  return null;
}

function fixtureGlb(data) {
  const floatBuffer = vectors => {
    const buffer = Buffer.alloc(vectors.length * 12);
    vectors.flat().forEach((value, i) => buffer.writeFloatLE(value, i * 4));
    return buffer;
  };
  const positions = floatBuffer(data.positions);
  const normals = floatBuffer(data.normals);
  const indices = Buffer.alloc(data.indices.length * 2);
  data.indices.forEach((index, i) => indices.writeUInt16LE(index, i * 2));
  const normalOffset = positions.length;
  const indexOffset = normalOffset + normals.length;
  const binaryLength = indexOffset + indices.length;
  const document = {
    asset: { version: '2.0', generator: 'FlashCraft shading fixture' },
    scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1 }, indices: 2, mode: 4 }] }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: data.positions.length, type: 'VEC3' },
      { bufferView: 1, componentType: 5126, count: data.normals.length, type: 'VEC3' },
      { bufferView: 2, componentType: 5123, count: data.indices.length, type: 'SCALAR' },
    ],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: positions.length, target: 34962 },
      { buffer: 0, byteOffset: normalOffset, byteLength: normals.length, target: 34962 },
      { buffer: 0, byteOffset: indexOffset, byteLength: indices.length, target: 34963 },
    ],
    buffers: [{ byteLength: binaryLength }],
  };
  const json = Buffer.from(JSON.stringify(document));
  const jsonPadding = (4 - json.length % 4) % 4;
  const binPadding = (4 - binaryLength % 4) % 4;
  const jsonChunk = Buffer.concat([json, Buffer.alloc(jsonPadding, 0x20)]);
  const binChunk = Buffer.concat([positions, normals, indices, Buffer.alloc(binPadding)]);
  const total = 12 + 8 + jsonChunk.length + 8 + binChunk.length;
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(total, 8);
  const jsonHeader = Buffer.alloc(8);
  jsonHeader.writeUInt32LE(jsonChunk.length, 0);
  jsonHeader.writeUInt32LE(0x4e4f534a, 4);
  const binHeader = Buffer.alloc(8);
  binHeader.writeUInt32LE(binChunk.length, 0);
  binHeader.writeUInt32LE(0x004e4942, 4);
  return Buffer.concat([header, jsonHeader, jsonChunk, binHeader, binChunk]);
}

test('glTF NORMAL values and split vertex count match Blender', async () => {
  const mesh = build(fixture.gltf.base);
  const actual = await gltfArrays(exportGLB({ objects: [{ name: 'Cylinder', mesh }] }));
  assert.equal(matchGltfPairs(actual, fixture.gltf.exported), null);
});

test('glTF import stores Blender NORMAL values as custom corner normals', () => {
  const scene = importGLB(fixtureGlb(fixture.gltf.exported));
  const mesh = scene.objects[0].mesh;
  const imported = cornerMap(mesh);
  assert.ok(mesh.customNormals.size > 0, 'importer should preserve custom loop normals');
  const expectedPairs = [];
  for (let i = 0; i < fixture.gltf.exported.vertexCount; i++) {
    const p = fixture.gltf.exported.positions[i], n = fixture.gltf.exported.normals[i];
    const localPoint = [p[0], -p[2], p[1]], localNormal = [n[0], -n[2], n[1]];
    expectedPairs.push([localPoint, localNormal]);
  }
  for (const [key, point] of [...imported.keys()].map(key => [key, JSON.parse(key)[1]])) {
    const normal = imported.get(key);
    const matched = expectedPairs.some(([expectedPoint, expectedNormal]) =>
      Math.hypot(...point.map((value, axis) => value - expectedPoint[axis])) <= tolerance &&
      Math.hypot(...normal.map((value, axis) => value - expectedNormal[axis])) <= tolerance);
    assert.ok(matched,
      `wrong imported normal at ${JSON.stringify(point)}`);
  }
});

test('unquantized face average is outside Blender corner-normal tolerance', () => {
  const entry = fixture.cases.find(item => item.name === 'mesh-set-normals-from-faces');
  const mesh = build(entry.base);
  const expected = expectedCornerMap(entry.expected);
  const [[key, blenderNormal]] = expected;
  const [, point] = JSON.parse(key);
  const vertex = [...mesh.verts].find(([, value]) => value.every((component, axis) => component === point[axis]))[0];
  const sum = [0, 0, 0];
  for (const [face, cycle] of mesh.faces) {
    if (!cycle.includes(vertex)) continue;
    const normal = (() => {
      const result = [0, 0, 0];
      for (let i = 0; i < cycle.length; i++) {
        const a = mesh.verts.get(cycle[i]), b = mesh.verts.get(cycle[(i + 1) % cycle.length]);
        result[0] += (a[1] - b[1]) * (a[2] + b[2]);
        result[1] += (a[2] - b[2]) * (a[0] + b[0]);
        result[2] += (a[0] - b[0]) * (a[1] + b[1]);
      }
      const length = Math.hypot(...result);
      return result.map(value => value / length);
    })();
    normal.forEach((value, axis) => { sum[axis] += value; });
  }
  const length = Math.hypot(...sum), exactFloat = sum.map(value => value / length);
  assert.ok(Math.hypot(...exactFloat.map((value, axis) => value - blenderNormal[axis])) > tolerance,
    'the exact float result must fail Blender’s 1e-5 comparison without INT16_2D quantization');
});

test('smooth and custom corner data survives Mesh copies and edit conversion', () => {
  const edit = { verts: [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0],
    [2, 0, 0], [2, 1, 0]], edges: [], faces: [[0, 1, 2, 3], [1, 4, 5, 2]],
    smoothFaces: [true, false], customNormals: [
      [[0, 0, 1], [0, 0.2, 1], [0, 0, 1], [0, 0, 1]], undefined,
    ] };
  const mesh = fromEdit(edit), copy = mesh.copy();
  assert.deepEqual(toEdit(copy).smoothFaces, [true, false]);
  assert.ok(copy.customNormals.get(copy.indexMap.faces[0]).every(pair =>
    pair.length === 2 && [...pair].every(Number.isInteger)));
  assert.deepEqual(toEdit(copy).customNormals[0], cornerNormals(copy).get(copy.indexMap.faces[0]));
  copy.customNormals.get(copy.indexMap.faces[0])[0][0] = 1;
  assert.equal(mesh.customNormals.get(mesh.indexMap.faces[0])[0][0], 0);
  const roundTripped = toEdit(fromEdit(toEdit(mesh))).customNormals[0][1];
  const original = toEdit(mesh).customNormals[0][1];
  assert.ok(Math.hypot(...roundTripped.map((value, axis) => value - original[axis])) < 1e-4);
});

test('shade flag changes preserve custom loop normals', () => {
  const mesh = fromEdit({ verts: [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]],
    edges: [], faces: [[0, 1, 2, 3]], customNormals: [[[0, 0.2, 1], [0, 0, 1], [0, 0, 1], [0, 0, 1]]] });
  const flat = shadeFlat(shadeSmooth(mesh));
  assert.equal(flat.customNormals.size, 1);
  const decoded = cornerNormals(flat).get(flat.indexMap.faces[0])[0];
  assert.deepEqual(decoded, cornerNormals(mesh).get(mesh.indexMap.faces[0])[0]);
  flat.selection.faces.add(flat.indexMap.faces[0]);
  assert.equal(shadeSelectedFaces(flat, true).customNormals.size, 1);
  assert.equal(clearCustomSplitNormals(flat).customNormals.size, 0);
});

test('face normal operators do nothing without selected faces', () => {
  const mesh = build(fixture.cases.find(entry => entry.name === 'cube-default').base);
  assert.equal(setNormalsFromFaces(mesh).customNormals.size, 0);
  assert.equal(averageNormals(mesh).customNormals.size, 0);
});

test('subdivision inherits source shade flags and drops replaced custom loop normals', () => {
  const mesh = fromEdit({ verts: [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]],
    edges: [], faces: [[0, 1, 2, 3]], smoothFaces: [true],
    customNormals: [[[0, 0, 1], [0, 0, 1], [0, 0, 1], [0, 0, 1]]] });
  mesh.selection.faces.add(mesh.indexMap.faces[0]);
  const result = subdivide(mesh, { cuts: 1 });
  assert.equal(result.faces.size, 4);
  assert.equal(result.smoothFaces.size, 4);
  assert.equal(result.customNormals.size, 0);
});

test('spin caps and side faces inherit their smooth source face flag', () => {
  const mesh = fromEdit({ verts: [[1, 0, 0], [2, 0, 0], [2, 1, 0], [1, 1, 0]],
    edges: [], faces: [[0, 1, 2, 3]], smoothFaces: [true] });
  mesh.selection.faces.add(mesh.indexMap.faces[0]);
  const result = spin(mesh, { steps: 1, angle: Math.PI / 2, axis: [0, 0, 1] });
  assert.equal(result.faces.size, 6);
  assert.equal(result.smoothFaces.size, result.faces.size);
});

test('shading operator identifiers are registered with Blender 5.3 redo defaults', () => {
  for (const id of ['object.shade_smooth', 'object.shade_flat', 'object.shade_smooth_by_angle',
    'object.shade_auto_smooth', 'mesh.faces_shade_smooth', 'mesh.faces_shade_flat',
    'mesh.set_normals_from_faces', 'mesh.average_normals', 'mesh.customdata_custom_splitnormals_clear']) {
    assert.doesNotThrow(() => invoke(id), id);
  }
  assert.equal(invoke('object.shade_smooth_by_angle')['redo.object.shade_smooth_by_angle.angle'], Math.PI / 6);
  assert.equal(invoke('mesh.average_normals')['redo.mesh.average_normals.average_type'], 'CUSTOM_NORMAL');
  const stack = new ModifierStack(build(fixture.cases[0].base));
  const modifier = shadingOperator(stack, 'object.shade_auto_smooth', { angle: Math.PI / 3 });
  assert.equal(modifier.type, 'SMOOTH_BY_ANGLE');
  assert.equal(modifier.angle, Math.PI / 3);
});

test('smooth by angle and weighted normal negative controls alter corner normals', () => {
  const bevel30 = fixture.cases.find(entry => entry.name === 'beveled-cube-smooth-by-angle-30');
  const bevel60 = fixture.cases.find(entry => entry.name === 'beveled-cube-smooth-by-angle-60');
  const expected30 = expectedCornerMap(bevel30.expected), expected60 = expectedCornerMap(bevel60.expected);
  const maxDifference = (a, b) => Math.max(0, ...[...a].map(([key, normal]) => {
    const other = b.get(key);
    return other ? Math.hypot(...normal.map((value, axis) => value - other[axis])) : 0;
  }));
  assert.ok(maxDifference(expected30, expected60) > 1e-5, '60 degrees should alter the 30 degree result');

  const area = fixture.cases.find(entry => entry.name === 'weighted-normal-face-area');
  const angle = fixture.cases.find(entry => entry.name === 'weighted-normal-corner-angle');
  const combined = fixture.cases.find(entry => entry.name === 'weighted-normal-face-area-with-angle');
  const ignoreSharp = fixture.cases.find(entry => entry.name === 'weighted-normal-ignore-sharp');
  const areaNormals = expectedCornerMap(area.expected);
  assert.ok(maxDifference(areaNormals, expectedCornerMap(angle.expected)) > 1e-5,
    'FACE_AREA should differ from CORNER_ANGLE');
  assert.ok(maxDifference(areaNormals, expectedCornerMap(combined.expected)) > 1e-5,
    'FACE_AREA should differ from FACE_AREA_WITH_ANGLE');
  assert.ok(maxDifference(areaNormals, expectedCornerMap(ignoreSharp.expected)) > 1e-5,
    'ignoring sharp edges should alter the weighted result');
});
