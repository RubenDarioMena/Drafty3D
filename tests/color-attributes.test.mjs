import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fromEdit, toEdit } from '../learn/src/mesh.js';
import { translate } from '../learn/src/ops/transform.js';
import { exportGLB } from '../learn/src/io/gltf.js';
import { importGLB } from '../learn/src/io/gltf-import.js';
import { loadProject, saveProject } from '../learn/src/io/project.js';

const fixtureDirectory = new URL('./fixtures/color-attributes/', import.meta.url);
const fixture = JSON.parse(await readFile(new URL('color-attributes-blender.json', fixtureDirectory), 'utf8'));
const blenderScript = fileURLToPath(new URL('color-attributes-blender.py', fixtureDirectory));
const blenderPath = process.env.BLENDER_BIN ?? '/Applications/Blender.app/Contents/MacOS/Blender';

function colorScene() {
  const mesh = fromEdit({
    verts: fixture.vertices,
    edges: [],
    faces: fixture.faces,
    selection: { verts: [0, 1, 2, 3, 4], edges: [], faces: [] },
    colorAttributes: {
      PointPaint: { domain: 'POINT', dataType: 'BYTE_COLOR', values: fixture.point.values },
      CornerPaint: { domain: 'CORNER', dataType: 'FLOAT_COLOR', values: fixture.corner.values.reduce((faces, value, index) => {
        const face = Math.floor(index / 3);
        (faces[face] ??= []).push(value);
        return faces;
      }, []) },
      CornerBytePaint: { domain: 'CORNER', dataType: 'BYTE_COLOR',
        values: fixture.faces.map(face => face.map(vertex => fixture.point.values[vertex])) },
      Alternate: { domain: 'POINT', dataType: 'FLOAT_COLOR', values: fixture.vertices.map((_, i) => [0.9, 0.2 + i / 20, 0.1, 0.8]) },
    },
    activeColorAttribute: 'PointPaint',
    renderColorAttribute: 'CornerPaint',
  });
  return { objects: [{ name: 'Color Attribute Fixture', location: [0, 0, 0], rotation: [0, 0, 0],
    scale: [1, 1, 1], mesh }], materials: [] };
}

function layerValues(mesh, name) {
  const layer = mesh.colorAttributes.get(name);
  return [...layer.data].map(([id, value]) => [id, layer.domain === 'POINT'
    ? Array.from(value) : value.map(color => Array.from(color))]);
}

function near(actual, expected, tolerance, label) {
  assert.equal(actual.length, expected.length, `${label} length`);
  actual.forEach((value, index) => assert.ok(Math.abs(value - expected[index]) <= tolerance,
    `${label}[${index}]: ${value} != ${expected[index]} (tol ${tolerance})`));
}

function sourceVertexIndex(point) {
  let best = -1, distance = Infinity;
  fixture.vertices.forEach((candidate, index) => {
    const current = Math.hypot(...point.map((value, axis) => value - candidate[axis]));
    if (current < distance) { best = index; distance = current; }
  });
  assert.ok(distance < 1e-5, `fixture vertex match: ${point.join(', ')}`);
  return best;
}

function assertFixtureColors(mesh, expected, tolerance, domain) {
  const name = 'Color';
  const layer = mesh.colorAttributes.get(name);
  assert.ok(layer, 'COLOR_0 imported as Color');
  assert.equal(layer.domain, 'CORNER');
  assert.equal(layer.dataType, 'FLOAT_COLOR');
  assert.equal(mesh.activeColorAttribute, name);
  assert.equal(mesh.renderColorAttribute, name);
  for (const [faceId, cycle] of mesh.faces) {
    const colors = layer.data.get(faceId);
    assert.equal(colors.length, cycle.length);
    cycle.forEach((vertexId, corner) => {
      const sourceVertex = sourceVertexIndex(Array.from(mesh.verts.get(vertexId)));
      let wanted;
      if (domain === 'POINT') wanted = expected[sourceVertex];
      else {
        // Find source face by its vertex set, then use the source loop order.
        const sourceFace = fixture.faces.findIndex(face => face.length === cycle.length &&
          face.every(index => cycle.some(id => sourceVertexIndex(Array.from(mesh.verts.get(id))) === index)));
        assert.notEqual(sourceFace, -1, 'source face found');
        const sourceCorner = fixture.faces[sourceFace].indexOf(sourceVertex);
        wanted = expected[sourceFace * 3 + sourceCorner];
      }
      near(Array.from(colors[corner]), wanted, tolerance, `${domain} face ${faceId} corner ${corner}`);
    });
  }
}

function glbParts(input) {
  const bytes = Buffer.from(input);
  let offset = 12, document, binary;
  while (offset < bytes.length) {
    const length = bytes.readUInt32LE(offset), type = bytes.readUInt32LE(offset + 4);
    const chunk = bytes.subarray(offset + 8, offset + 8 + length);
    if (type === 0x4e4f534a) document = JSON.parse(chunk.toString('utf8').trim());
    if (type === 0x004e4942) binary = chunk;
    offset += 8 + length;
  }
  return { bytes, document, binary };
}

function replaceGlbDocument(document, binary) {
  const json = Buffer.from(JSON.stringify(document));
  const paddedJson = Buffer.concat([json, Buffer.alloc((4 - json.length % 4) % 4, 0x20)]);
  const paddedBinary = Buffer.concat([binary, Buffer.alloc((4 - binary.length % 4) % 4)]);
  const total = 12 + 8 + paddedJson.length + 8 + paddedBinary.length;
  const output = Buffer.alloc(total);
  output.writeUInt32LE(0x46546c67, 0);
  output.writeUInt32LE(2, 4);
  output.writeUInt32LE(total, 8);
  output.writeUInt32LE(paddedJson.length, 12);
  output.writeUInt32LE(0x4e4f534a, 16);
  paddedJson.copy(output, 20);
  const binHeader = 20 + paddedJson.length;
  output.writeUInt32LE(paddedBinary.length, binHeader);
  output.writeUInt32LE(0x004e4942, binHeader + 4);
  paddedBinary.copy(output, binHeader + 8);
  return output;
}

function remapColorSemantic(input, semantic) {
  const { document, binary } = glbParts(input);
  const attributes = document.meshes[0].primitives[0].attributes;
  attributes[semantic] = attributes.COLOR_0;
  delete attributes.COLOR_0;
  return replaceGlbDocument(document, binary);
}

function glbColorValues(input) {
  const { document, binary } = glbParts(input);
  const accessor = document.accessors[document.meshes[0].primitives[0].attributes.COLOR_0];
  assert.equal(accessor.type, 'VEC4');
  assert.equal(accessor.componentType, 5126);
  assert.equal(accessor.normalized, undefined);
  const view = document.bufferViews[accessor.bufferView];
  const values = [];
  const start = view.byteOffset ?? 0;
  for (let i = 0; i < accessor.count; i++) {
    values.push(Array.from({ length: 4 }, (_, channel) => binary.readFloatLE(start + (accessor.byteOffset ?? 0) + (i * 4 + channel) * 4)));
  }
  return values;
}

test('color attributes survive mesh copy, edit conversion, project save/load, and a mesh edit', () => {
  const mesh = colorScene().objects[0].mesh;
  const copy = mesh.copy();
  assert.deepEqual(layerValues(copy, 'PointPaint'), layerValues(mesh, 'PointPaint'));
  assert.deepEqual(layerValues(copy, 'CornerPaint'), layerValues(mesh, 'CornerPaint'));
  copy.colorAttributes.get('PointPaint').data.get(0)[0] = 0;
  assert.notEqual(copy.colorAttributes.get('PointPaint').data.get(0)[0], mesh.colorAttributes.get('PointPaint').data.get(0)[0],
    'mesh copy owns independent color data');

  const editRoundTrip = fromEdit(toEdit(mesh));
  assert.deepEqual(layerValues(editRoundTrip, 'PointPaint'), layerValues(mesh, 'PointPaint'));
  assert.deepEqual(layerValues(editRoundTrip, 'CornerPaint'), layerValues(mesh, 'CornerPaint'));
  assert.equal(editRoundTrip.activeColorAttribute, 'PointPaint');
  assert.equal(editRoundTrip.renderColorAttribute, 'CornerPaint');

  const restored = loadProject(saveProject(colorScene())).objects[0].mesh;
  assert.deepEqual(layerValues(restored, 'PointPaint'), layerValues(mesh, 'PointPaint'));
  assert.deepEqual(layerValues(restored, 'CornerPaint'), layerValues(mesh, 'CornerPaint'));
  assert.equal(restored.activeColorAttribute, 'PointPaint');
  assert.equal(restored.renderColorAttribute, 'CornerPaint');

  const moved = translate(mesh, { value: [0.37, -0.21, 0.14] });
  assert.deepEqual(layerValues(moved, 'CornerPaint'), layerValues(mesh, 'CornerPaint'));
  assert.notDeepEqual([...moved.verts.values()], [...mesh.verts.values()], 'selected vertices moved');
  assert.throws(() => fromEdit({ verts: [], edges: [], faces: [], colorAttributes: {
    Broken: { domain: 'POINT', dataType: 'BYTE', values: [] },
  } }), RangeError, 'unsupported color data type is rejected (wrong mode negative control)');
});

test('color data removal follows POINT and CORNER domains', () => {
  const mesh = colorScene().objects[0].mesh;
  const [faceId] = mesh.faces.keys();
  const sharedVertex = mesh.faces.get(faceId)[1];
  mesh.removeFace(faceId);
  assert.equal(mesh.colorAttributes.get('CornerPaint').data.has(faceId), false,
    'removed face corners leave no stale color data');
  assert.equal(mesh.colorAttributes.get('PointPaint').data.has(sharedVertex), true,
    'removing one face keeps colors for its remaining vertex (wrong-domain negative control)');

  const isolated = fromEdit({ verts: [[0.2, 0.3, 0.4]], edges: [], faces: [], colorAttributes: {
    Isolated: { domain: 'POINT', dataType: 'BYTE_COLOR', values: [[0.17, 0.29, 0.83, 0.61]] },
  } });
  const vertexId = isolated.indexMap.verts[0];
  isolated.removeVert(vertexId);
  assert.equal(isolated.colorAttributes.get('Isolated').data.has(vertexId), false,
    'removed vertex leaves no stale POINT color');
});

test('Blender exports point byte colors that import within 1/255', async () => {
  assert.equal(fixture.blender, '5.3.0');
  assert.ok(fixture.exportVertexColorChoices.includes('ACTIVE'), 'script read ACTIVE from operator properties');
  assert.equal(fixture.point.activeColorAttribute, 'PointPaint');
  assert.equal(fixture.point.renderColorAttribute, 'PointPaint');
  assert.equal(fixture.corner.activeColorAttribute, 'CornerPaint');
  assert.equal(fixture.corner.renderColorAttribute, 'CornerPaint');
  const pointGlb = new Uint8Array(await readFile(new URL(fixture.point.glb, fixtureDirectory)));
  const pointMesh = importGLB(pointGlb).objects[0].mesh;
  assertFixtureColors(pointMesh, fixture.point.values, 1 / 255, 'POINT');
  const wrongPointValues = fixture.point.values.map(() => [1, 1, 1, 1]);
  assert.throws(() => assertFixtureColors(pointMesh, wrongPointValues, 1 / 255, 'POINT'),
    assert.AssertionError, 'white/default colors fail the point byte fixture assertion');
});

// Blender 5.3 stores FLOAT_COLOR in COLOR_0 as normalized UNSIGNED_SHORT, so the best any
// reader can do is half a quantization step (0.5 / 65535), plus float32 rounding.
test('Blender exports corner float colors that import within half a 16-bit step', async () => {
  const cornerGlb = new Uint8Array(await readFile(new URL(fixture.corner.glb, fixtureDirectory)));
  const { document: json } = glbParts(cornerGlb);
  const color = json.accessors[json.meshes[0].primitives[0].attributes.COLOR_0];
  assert.equal(color.componentType, 5123);
  assert.equal(color.normalized, true);
  const cornerMesh = importGLB(cornerGlb).objects[0].mesh;
  const tolerance = 0.5 / 65535 + 1e-7;
  assertFixtureColors(cornerMesh, fixture.corner.values, tolerance, 'CORNER');
  const wrongCornerValues = fixture.corner.values.map(([r, g, b, a]) => [r, g, b, Math.max(0, a - 1 / 255)]);
  assert.throws(() => assertFixtureColors(cornerMesh, wrongCornerValues, tolerance, 'CORNER'),
    assert.AssertionError, 'an alpha one byte step off fails the float fixture assertion');
});

test('glTF exports the render attribute as linear float COLOR_0 and imports COLOR_n', () => {
  const scene = colorScene();
  const expected = fixture.corner.values;
  const glb = exportGLB(scene);
  const exportedValues = glbColorValues(glb);
  assert.equal(exportedValues.length, expected.length);
  exportedValues.forEach((color, index) => near(color, expected[index], 1e-6, `COLOR_0 ${index}`));

  const imported = importGLB(glb).objects[0].mesh;
  assertFixtureColors(imported, expected, 1e-6, 'CORNER');

  const renamed = remapColorSemantic(glb, 'COLOR_1');
  const color1 = importGLB(renamed).objects[0].mesh;
  assert.ok(color1.colorAttributes.has('Color.001'), 'COLOR_1 imports as its own named layer');
  assert.equal(color1.activeColorAttribute, 'Color.001');
  assert.equal(color1.renderColorAttribute, 'Color.001');
  assert.deepEqual([...color1.colorAttributes.get('Color.001').data.values()].flat(), expected);

  const wrongMode = exportGLB({ ...scene, objects: scene.objects.map(object => ({ ...object,
    mesh: Object.assign(object.mesh.copy(), { renderColorAttribute: 'PointPaint' }) })) });
  assert.throws(() => {
    const values = glbColorValues(wrongMode);
    values.forEach((color, index) => near(color, expected[index], 1e-6, `wrong render attribute ${index}`));
  }, assert.AssertionError, 'active point layer does not accidentally replace the render CORNER layer');
});

test('Blender imports FlashCraft COLOR_0 as the exported corner colors',
  { skip: !existsSync(blenderPath) && 'Blender not found' }, async () => {
    const scene = colorScene();
    scene.objects[0].mesh.renderColorAttribute = 'CornerBytePaint';
    const temporary = await mkdtemp(join(tmpdir(), 'flashcraft-color-attributes-'));
    try {
      const glbPath = join(temporary, 'flashcraft.glb');
      const reportPath = join(temporary, 'report.json');
      const ours = exportGLB(scene);
      await writeFile(glbPath, ours);
      const result = spawnSync(blenderPath, ['--background', '--factory-startup', '--python', blenderScript,
        '--', 'inspect', glbPath, reportPath], { encoding: 'utf8' });
      assert.equal(result.status, 0, `Blender import failed:\n${result.stdout}\n${result.stderr}`);
      const report = JSON.parse(await readFile(reportPath, 'utf8'));
      assert.equal(report.blender, '5.3.0');
      assert.equal(report.attributes.length, 1);
      const [attribute] = report.attributes;
      assert.equal(attribute.name, 'Color');
      assert.equal(attribute.domain, 'CORNER');
      assert.equal(attribute.dataType, 'BYTE_COLOR');
      const expected = glbColorValues(ours);
      assert.equal(attribute.values.length, expected.length);
      attribute.values.forEach((color, index) => near(color, expected[index], 1e-6, `Blender imported color ${index}`));
      assert.throws(() => near(attribute.values[0], [1, 1, 1, 1], 1e-6, 'wrong Blender import mode'),
        assert.AssertionError, 'default white color does not pass the Blender import check');
    } finally {
      await rm(temporary, { recursive: true, force: true });
    }
  });
