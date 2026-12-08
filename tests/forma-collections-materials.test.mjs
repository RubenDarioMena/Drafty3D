import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FormaCommandError, FormaEngine } from '../learn/src/forma/index.js';
import { Mesh, fromEdit, toEdit } from '../learn/src/mesh.js';
import { createMaterial } from '../learn/src/materials/material.js';
import { clipNgon } from '../learn/src/modifiers/polyfill.js';
import { cube } from '../learn/src/primitives.js';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/forma-collections-materials-blender.json', import.meta.url), 'utf8'));

function engineWithCube({ mode = 'OBJECT', materialSlots = [], materials = [], activeMaterialIndex = 0,
  mesh = cube(), collections = [{ name: 'Collection' }] } = {}) {
  mesh.materialSlots = structuredClone(materialSlots);
  return new FormaEngine({ objects: [{ name: 'Cube', collection: 'Collection', mesh,
    materialSlots, activeMaterialIndex }], collections, materials, active: 'Cube', selected: ['Cube'], mode });
}

function executeWithHistory(engine, id, params = {}) {
  const before = engine.saveDesign();
  const revision = engine.snapshot().revision;
  engine.execute(id, params);
  const after = engine.saveDesign();
  if (before === after) {
    assert.equal(engine.snapshot().revision, revision, `${id} leaves history unchanged`);
    return;
  }
  assert.equal(engine.undo(), true, `${id} undo`);
  assert.equal(engine.saveDesign(), before, `${id} restores its input`);
  assert.equal(engine.redo(), true, `${id} redo`);
  assert.equal(engine.saveDesign(), after, `${id} restores its output`);
}

function memberships(engine) {
  return [...engine.state.objects[0].collections].filter(name => name != null).sort();
}

function materialIndices(engine) {
  return toEdit(fromEdit(engine.state.objects[0].mesh)).materialIndices;
}

test('material slot binding follows the active slot without reassigning faces', () => {
  const materials = ['Paint', 'Steel'].map(name => createMaterial({ name }));
  const mesh = cube();
  mesh.materialIndices = [0, 0, 0, 1, 1, 1];
  const engine = engineWithCube({ mesh, materials, materialSlots: [materials[0]] });
  const command = 'forma.material_slot_set';
  executeWithHistory(engine, 'object.material_slot_add');
  assert.deepEqual(engine.snapshot().objects[0].materialSlots, ['Paint', null]);
  executeWithHistory(engine, command, { material: 'Steel' });
  assert.deepEqual(engine.snapshot().objects[0].materialSlots, ['Paint', 'Steel']);
  assert.deepEqual(materialIndices(engine), [0, 0, 0, 1, 1, 1]);
  assert.deepEqual(engine.meshes()[0].groups.map(group => group.material.name), ['Paint', 'Steel']);

  const saved = engine.saveDesign();
  assert.throws(() => engine.execute(command, { material: 'Missing' }), FormaCommandError);
  assert.equal(engine.saveDesign(), saved);
  const loaded = new FormaEngine();
  loaded.loadDesign(saved);
  assert.deepEqual(loaded.snapshot().objects[0].materialSlots, ['Paint', 'Steel']);
});

test('Forma collection commands follow Blender 5.3 membership, hierarchy, visibility, and history behavior', () => {
  const engine = engineWithCube();

  executeWithHistory(engine, 'collection.create', { name: 'Created' });
  assert.deepEqual(memberships(engine), fixture.collections.after_create);
  executeWithHistory(engine, 'object.collection_remove', { collection: 'Created' });
  executeWithHistory(engine, 'object.collection_unlink', { collection: 'Created' });

  executeWithHistory(engine, 'collection.create', { name: 'Assembly' });
  executeWithHistory(engine, 'object.link_to_collection', { collection: 'Assembly' });
  assert.deepEqual(memberships(engine), fixture.collections.after_link);
  executeWithHistory(engine, 'object.move_to_collection', {
    is_new: true, new_collection_name: 'Nested', parent: 'Assembly' });
  assert.deepEqual(memberships(engine), fixture.collections.after_move);
  executeWithHistory(engine, 'object.link_to_collection', { collection: 'Assembly' });
  assert.deepEqual(memberships(engine), fixture.collections.after_relink);
  const nestedDesign = engine.saveDesign();
  const nestedReload = new FormaEngine();
  nestedReload.loadDesign(nestedDesign);
  assert.equal(nestedReload.saveDesign(), nestedDesign);
  assert.deepEqual(nestedReload.state.collections.map(({ name, parent }) => ({ name, parent })),
    engine.state.collections.map(({ name, parent }) => ({ name, parent })));
  assert.deepEqual(memberships(nestedReload), memberships(engine));
  executeWithHistory(engine, 'collection.objects_remove_active', { collection: 'Assembly' });
  assert.deepEqual(memberships(engine), fixture.collections.after_object_unlink);
  executeWithHistory(engine, 'object.collection_unlink', { collection: 'Assembly' });
  assert.deepEqual(memberships(engine), fixture.collections.after_collection_unlink.memberships);
  assert.deepEqual(engine.state.collections.map(collection => collection.name).sort(),
    fixture.collections.after_collection_unlink.collections);
  assert.equal(engine.state.collections.find(collection => collection.name === 'Nested').parent,
    fixture.collections.after_collection_unlink.nested_parent);

  executeWithHistory(engine, 'object.link_to_collection', {
    is_new: true, new_collection_name: 'Linked', parent: 'Collection' });
  executeWithHistory(engine, 'object.collection_add', { name: 'Extra' });
  executeWithHistory(engine, 'object.collection_link', { collection: 'Collection' });
  executeWithHistory(engine, 'collection.objects_remove', { collection: 'Linked' });
  executeWithHistory(engine, 'collection.objects_remove_active', { collection: 'Extra' });
  executeWithHistory(engine, 'collection.objects_remove_all');
  assert.deepEqual(memberships(engine), []);
  assert.equal(engine.meshes().length, 0);

  executeWithHistory(engine, 'object.move_to_collection', { collection: 'Nested' });
  executeWithHistory(engine, 'outliner.collection_hide', { collection: 'Nested', hide: true });
  assert.equal(engine.meshes().length, 0);
  executeWithHistory(engine, 'outliner.collection_hide', { collection: 'Nested', hide: false });
  assert.equal(engine.meshes().length, 1);
  executeWithHistory(engine, 'outliner.collection_exclude_set', { collection: 'Nested' });
  assert.equal(engine.meshes().length, 0);
  const excludedDesign = engine.saveDesign();
  const excludedReload = new FormaEngine();
  excludedReload.loadDesign(excludedDesign);
  assert.equal(excludedReload.saveDesign(), excludedDesign);
  assert.equal(excludedReload.state.collections.find(collection => collection.name === 'Nested').excluded, true);
  assert.equal(excludedReload.meshes().length, 0);
  executeWithHistory(engine, 'outliner.collection_exclude_clear', { collection: 'Nested' });
  assert.equal(engine.meshes().length, 1);
  executeWithHistory(engine, 'outliner.collection_hierarchy_delete', { collection: 'Nested' });
  assert.equal(engine.meshes().length, 0);

  const saved = engine.saveDesign();
  const loaded = new FormaEngine();
  loaded.loadDesign(saved);
  assert.equal(loaded.saveDesign(), saved);
});

test('material slot commands preserve Blender material indices and selection behavior', () => {
  const materials = ['MatA', 'MatB', 'MatC'].map(name => createMaterial({ name }));
  const mesh = cube();
  mesh.materialSlots = materials;
  mesh.materialIndices = [0, 1, 2, 1, 0, 2];
  const engine = engineWithCube({ mesh, materialSlots: materials, materials, activeMaterialIndex: 2 });

  executeWithHistory(engine, 'object.material_slot_move', { direction: 'UP' });
  const moved = engine.state.objects[0];
  assert.deepEqual(moved.materialSlots.map(material => material.name), fixture.materials.after_move_slots.names);
  assert.equal(moved.activeMaterialIndex, fixture.materials.after_move_slots.active);
  assert.deepEqual(materialIndices(engine), fixture.materials.after_move_slots.material_indices);

  executeWithHistory(engine, 'object.material_slot_remove');
  const removed = engine.state.objects[0];
  assert.deepEqual(removed.materialSlots.map(material => material.name), fixture.materials.after_remove_slot.names);
  assert.equal(removed.activeMaterialIndex, fixture.materials.after_remove_slot.active);
  assert.deepEqual(materialIndices(engine), fixture.materials.after_remove_slot.material_indices);

  executeWithHistory(engine, 'object.material_slot_add');
  assert.equal(engine.state.objects[0].materialSlots.length, 3);
  assert.equal(engine.state.objects[0].materialSlots[2], null);
  executeWithHistory(engine, 'material.new', { name: 'NewPaint', baseColor: [0.1, 0.2, 0.3, 1] });
  assert.equal(engine.state.objects[0].materialSlots[2].name, 'NewPaint');

  engine.state.mode = 'EDIT';
  engine.state.objects[0].activeMaterialIndex = 1;
  engine.state.objects[0].mesh.selection.faces = [0, 2];
  executeWithHistory(engine, 'object.material_slot_assign');
  assert.deepEqual(materialIndices(engine), fixture.materials.after_assign);

  engine.state.objects[0].mesh.selection.faces = [5];
  executeWithHistory(engine, 'object.material_slot_select');
  assert.deepEqual([...engine.state.objects[0].mesh.selection.faces].sort((a, b) => a - b), fixture.materials.after_slot_select);
  executeWithHistory(engine, 'object.material_slot_deselect');
  assert.deepEqual([...engine.state.objects[0].mesh.selection.faces].sort((a, b) => a - b), fixture.materials.after_slot_deselect);

  const design = engine.saveDesign();
  const loaded = new FormaEngine();
  loaded.loadDesign(design);
  assert.equal(loaded.saveDesign(), design);
  const display = loaded.meshes()[0];
  assert.deepEqual(display.groups.map(({ start, count, materialIndex }) => ({ start, count, materialIndex })), [
    { start: 0, count: 12, materialIndex: 0 },
    { start: 12, count: 24, materialIndex: 1 },
  ]);
  assert.deepEqual([...display.indices], Array.from({ length: 36 }, (_, index) => index));
  assert.equal(display.groups[0].material.name, 'MatA');
  assert.equal(display.groups[1].material.name, 'MatB');

  const bytes = loaded.exportBytes('glb');
  const jsonChunkLength = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(12, true);
  const gltf = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + jsonChunkLength)).trim());
  assert.deepEqual(gltf.meshes[0].primitives.map(primitive => primitive.material), [0, 1]);
  const imported = new FormaEngine();
  imported.importBytes('glb', bytes);
  assert.deepEqual(materialIndices(imported).reduce((counts, index) => {
    counts[index] = (counts[index] ?? 0) + 1;
    return counts;
  }, {}), { 0: 4, 1: 8 });
  assert.deepEqual(imported.state.objects[0].materialSlots.map(index => imported.state.materials[index].name),
    ['MatA', 'MatB']);
});

test('Forma display triangulation uses the Blender polyfill for concave n-gons', () => {
  const ngon = new Mesh();
  const points = [[0, 0, 0], [2, 0, 0], [2, 2, 0], [1, 1, 0], [0, 2, 0]];
  const ids = points.map(point => ngon.addVert(point));
  ngon.addFace(ids);
  const engine = new FormaEngine({ objects: [{ name: 'Concave', mesh: ngon }], active: 'Concave', selected: ['Concave'] });
  const display = engine.meshes()[0];
  const triangles = clipNgon(points.map((_, index) => index), points);
  const expected = triangles.flatMap(triangle => triangle.flatMap(index => points[index]));
  assert.deepEqual([...display.positions], expected);
  assert.equal(display.indices.length, (points.length - 2) * 3);
});

test('GLB export emits one primitive per material even when an object repeats a material slot', () => {
  const engine = new FormaEngine({ materials: [createMaterial({ name: 'Shared' })],
    objects: [{ name: 'Pair', materialSlots: [0, 0], mesh: {
      verts: [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [2, 0, 0], [2, 1, 0]],
      edges: [], faces: [[0, 1, 2, 3], [1, 4, 5, 2]], materialIndices: [0, 1],
    } }] });
  const bytes = engine.exportBytes('glb');
  const length = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(12, true);
  const gltf = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + length)).trim());
  assert.equal(gltf.meshes[0].primitives.length, 1);
  assert.equal(gltf.meshes[0].primitives[0].material, 0);
  const imported = new FormaEngine();
  imported.importBytes('glb', bytes);
  assert.equal(imported.state.materials[0].name, 'Shared');
  assert.deepEqual(materialIndices(imported), [0, 0, 0, 0]);
});
