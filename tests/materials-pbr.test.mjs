import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { deflateSync } from 'node:zlib';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fromEdit } from '../learn/src/mesh.js';
import { createMaterial } from '../learn/src/materials/material.js';
import { exportGLB } from '../learn/src/io/gltf.js';
import { importGLB } from '../learn/src/io/gltf-import.js';
import { loadProject, saveProject } from '../learn/src/io/project.js';

const directory = new URL('./fixtures/materials/', import.meta.url);
const glb = new Uint8Array(await readFile(new URL('pbr.glb', directory)));
const reference = JSON.parse(await readFile(new URL('pbr.json', directory), 'utf8'));
const blenderScript = fileURLToPath(new URL('./fixtures/materials/pbr-blender.py', import.meta.url));
const blenderPath = process.env.BLENDER_BIN ?? '/Applications/Blender.app/Contents/MacOS/Blender';

function near(actual, expected, label, tolerance = 1e-5) {
  assert.equal(actual.length, expected.length, label + ' length');
  actual.forEach((value, index) => assert.ok(Math.abs(value - expected[index]) <= tolerance,
    `${label}[${index}] ${value} != ${expected[index]}`));
}

function infoTexCoord(info) {
  return info?.extensions?.KHR_texture_transform?.texCoord ?? info?.texCoord ?? 0;
}

function assertSlotTexCoord(slot, info, label) {
  assert.ok(slot, label + ' texture slot');
  assert.equal(slot.texCoord, infoTexCoord(info), label + ' texCoord');
}

function assertPng(image, label) {
  assert.ok(image, label + ' image exists');
  assert.ok(image.bytes instanceof Uint8Array, label + ' has PNG bytes');
  assert.deepEqual([...image.bytes.slice(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10], label + ' PNG signature');
  assert.ok(image.width > 0 && image.height > 0, label + ' PNG dimensions');
}

function fixtureInfo(material, key) {
  if (key === 'baseColorTexture' || key === 'metallicRoughnessTexture') return material.pbrMetallicRoughness[key];
  return material[key];
}

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(name, data) {
  const type = Buffer.from(name, 'ascii');
  const crcInput = Buffer.concat([type, data]);
  const chunk = Buffer.alloc(12 + data.length);
  chunk.writeUInt32BE(data.length, 0);
  type.copy(chunk, 4);
  data.copy(chunk, 8);
  chunk.writeUInt32BE(crc32(crcInput), 8 + data.length);
  return chunk;
}

function solidPng(rgba) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(2, 0);
  header.writeUInt32BE(2, 4);
  header[8] = 8;
  header[9] = 6;
  const pixels = Buffer.from([
    0, ...rgba, ...rgba,
    0, ...rgba, ...rgba,
  ]);
  return new Uint8Array(Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', header), pngChunk('IDAT', deflateSync(pixels)), pngChunk('IEND', Buffer.alloc(0)),
  ]));
}

function image(name, rgba) {
  return { name, width: 2, height: 2, bytes: solidPng(rgba) };
}

function flashCraftScene() {
  const gltfMaterial = reference.exportedMaterial;
  const mapping = gltfMaterial.pbrMetallicRoughness.baseColorTexture.extensions.KHR_texture_transform;
  const baseUv = [[[0, 0], [1, 0], [1, 1], [0, 1]]];
  const detailUv = [[[0.1, 0.2], [0.9, 0.1], [0.8, 0.95], [0.05, 0.85]]];
  const mesh = fromEdit({
    verts: [[-1, -1, 0], [1, -1, 0], [1, 1, 0], [-1, 1, 0]],
    edges: [], faces: [[0, 1, 2, 3]],
    uvLayers: { UVMap: baseUv, 'UVMap.001': detailUv }, activeUVLayer: 'UVMap',
  });
  const material = createMaterial({
    name: 'PBR FlashCraft',
    baseColor: [1, 1, 1, 1], metallic: 0.35, roughness: 0.6,
    emissionColor: [1, 1, 1], emissionStrength: 1.75,
    baseColorTexture: { image: image('PBR Base', [204, 64, 26, 255]), texCoord: 0,
      transform: { offset: mapping.offset, rotation: mapping.rotation, scale: mapping.scale } },
    metallicRoughnessTexture: { image: image('PBR MetallicRoughness', [0, 64, 191, 255]), texCoord: 1 },
    normalTexture: { image: image('PBR Normal', [128, 128, 255, 255]), texCoord: 0,
      scale: reference.exportedMaterial.normalTexture.scale },
    occlusionTexture: { image: image('PBR Occlusion', [179, 179, 179, 255]), texCoord: 0,
      strength: reference.exportedMaterial.occlusionTexture.strength },
    emissiveTexture: { image: image('PBR Emissive', [51, 102, 204, 255]), texCoord: 1 },
  });
  return {
    materials: [material],
    objects: [{ name: 'PBR FlashCraft', location: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1],
      materialSlots: [0], mesh }],
  };
}

function assertMaterialSlots(material, report) {
  const gltfMaterial = reference.exportedMaterial;
  const slotKeys = ['baseColorTexture', 'metallicRoughnessTexture', 'normalTexture', 'occlusionTexture', 'emissiveTexture'];
  for (const key of slotKeys) {
    const info = fixtureInfo(gltfMaterial, key);
    const slot = material[key];
    assertSlotTexCoord(slot, info, key);
    assertPng(slot.image, key);
    const roundTripImage = report[key === 'baseColorTexture' ? 'baseColor'
      : key === 'metallicRoughnessTexture' ? 'metallicRoughness'
        : key === 'normalTexture' ? 'normal'
          : key === 'occlusionTexture' ? 'occlusion' : 'emissive'].image;
    assert.equal(slot.image.name, roundTripImage, key + ' Blender image');
  }
  near(material.baseColorTexture.transform.offset, gltfMaterial.pbrMetallicRoughness.baseColorTexture.extensions.KHR_texture_transform.offset,
    'base color transform offset');
  assert.ok(Math.abs(material.baseColorTexture.transform.rotation -
    gltfMaterial.pbrMetallicRoughness.baseColorTexture.extensions.KHR_texture_transform.rotation) < 1e-5);
  near(material.baseColorTexture.transform.scale, gltfMaterial.pbrMetallicRoughness.baseColorTexture.extensions.KHR_texture_transform.scale,
    'base color transform scale');
  assert.equal(material.normalTexture.scale, gltfMaterial.normalTexture.scale);
  assert.equal(material.occlusionTexture.strength, gltfMaterial.occlusionTexture.strength);
  assert.equal(material.emissionStrength, gltfMaterial.extensions.KHR_materials_emissive_strength.emissiveStrength);
  assert.equal(material.metallic, gltfMaterial.pbrMetallicRoughness.metallicFactor ?? 1);
  assert.equal(material.roughness, gltfMaterial.pbrMetallicRoughness.roughnessFactor ?? 1);
}

test('Blender 5.3 GLB imports the five PBR texture slots, UV sets, transforms, and strengths', () => {
  assert.equal(reference.blender, '5.3.0');
  const scene = importGLB(glb);
  assert.equal(scene.materials.length, 1);
  const material = scene.materials[0];
  assert.equal(material.name, reference.exportedMaterial.name);
  assertMaterialSlots(material, reference.afterGltfRoundTrip[0]);
  const uvNames = [...scene.objects[0].mesh.uvLayers.keys()];
  assert.deepEqual(uvNames, reference.roundTripUVMaps);
  for (const name of uvNames) {
    const layer = scene.objects[0].mesh.uvLayers.get(name);
    assert.equal(layer.size, scene.objects[0].mesh.faces.size, name + ' has per-face corners');
  }
  assert.notDeepEqual([...scene.objects[0].mesh.uvLayers.get('UVMap').values()],
    [...scene.objects[0].mesh.uvLayers.get('UVMap.001').values()], 'TEXCOORD_1 has distinct UV values');

  const mrInfo = fixtureInfo(reference.exportedMaterial, 'metallicRoughnessTexture');
  assert.throws(() => assertSlotTexCoord({ ...material.metallicRoughnessTexture, texCoord: 0 }, mrInfo, 'negative control'),
    assert.AssertionError, 'wrong texCoord fails the fixture assertion');
});

test('PBR slots and embedded PNG bytes survive FlashCraft GLB export and import', () => {
  const source = importGLB(glb);
  source.objects[0].mesh.activeUVLayer = 'UVMap.001';
  const restored = importGLB(exportGLB(source));
  const original = source.materials[0], copied = restored.materials[0];
  for (const key of ['baseColorTexture', 'metallicRoughnessTexture', 'normalTexture', 'occlusionTexture', 'emissiveTexture']) {
    assert.deepEqual(copied[key], original[key], key + ' round trip');
  }
  assert.deepEqual([...restored.objects[0].mesh.uvLayers.keys()], [...source.objects[0].mesh.uvLayers.keys()]);
  for (const name of source.objects[0].mesh.uvLayers.keys()) {
    assert.deepEqual([...restored.objects[0].mesh.uvLayers.get(name)], [...source.objects[0].mesh.uvLayers.get(name)], name + ' round trip');
  }
  assert.equal(copied.baseColorTexture.texCoord, 0, 'active UV does not remap base color coordinates');
  assert.equal(copied.metallicRoughnessTexture.texCoord, 1, 'active UV does not remap metallic roughness coordinates');

  const authored = flashCraftScene();
  const project = loadProject(saveProject(authored));
  for (const key of ['baseColorTexture', 'metallicRoughnessTexture', 'normalTexture', 'occlusionTexture', 'emissiveTexture']) {
    assert.deepEqual(project.materials[0][key], authored.materials[0][key], key + ' project round trip');
  }
});

// Runs Blender itself, so it is skipped where Blender is not installed (set BLENDER_BIN to point at it).
test('Blender 5.3 reads FlashCraft PBR GLB into the expected material nodes',
  { skip: !existsSync(blenderPath) && 'Blender not found' }, async () => {
  const scene = flashCraftScene();
  const source = importGLB(exportGLB(scene));
  const material = source.materials[0];
  const layerNames = [...source.objects[0].mesh.uvLayers.keys()];
  assert.deepEqual(layerNames, ['UVMap', 'UVMap.001']);
  assert.equal(material.baseColorTexture.texCoord, 0);
  assert.equal(material.metallicRoughnessTexture.texCoord, 1);
  assert.equal(material.normalTexture.texCoord, 0);
  assert.equal(material.occlusionTexture.texCoord, 0);
  assert.equal(material.emissiveTexture.texCoord, 1);

  const temporary = await mkdtemp(join(tmpdir(), 'flashcraft-pbr-'));
  try {
    const glbPath = join(temporary, 'flashcraft.glb');
    const reportPath = join(temporary, 'report.json');
    await writeFile(glbPath, exportGLB(scene));
    const result = spawnSync(blenderPath, ['--background', '--factory-startup', '--python', blenderScript,
      '--', 'inspect', glbPath, reportPath], { encoding: 'utf8' });
    assert.equal(result.status, 0, `Blender import failed:\n${result.stdout}\n${result.stderr}`);
    const blenderReport = JSON.parse(await readFile(reportPath, 'utf8'));
    if (process.env.UPDATE_PBR_IMPORT_REPORT === '1') {
      await writeFile(new URL('./fixtures/materials/pbr-flashcraft.json', import.meta.url), JSON.stringify(blenderReport, null, 2) + '\n');
    } else {
      const expected = JSON.parse(await readFile(new URL('./fixtures/materials/pbr-flashcraft.json', import.meta.url), 'utf8'));
      assert.deepEqual(blenderReport, expected);
    }
    assert.equal(blenderReport.blender, '5.3.0');
    assert.deepEqual(blenderReport.uvMaps['PBR FlashCraft'], ['UVMap', 'UVMap.001']);
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
});
