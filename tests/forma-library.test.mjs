import test from 'node:test';
import assert from 'node:assert/strict';
import { FormaLibrary, sniffImportFormat } from '../learn/src/forma/library.js';
import { MemoryStorageAdapter } from '../learn/src/forma/storage.js';
import { loadLibraryProject, saveProject } from '../learn/src/io/project.js';

const projectFile = id => `forma/projects/${id}.forma`;

test('Forma library saves, reopens, duplicates, renames, exports, imports, and sorts projects', async () => {
  let clock = Date.UTC(2026, 0, 1);
  const storage = new MemoryStorageAdapter();
  const library = new FormaLibrary({ storage, autosaveIntervalMs: 0, now: () => clock += 10 });
  const created = await library.create('Test Cube');
  created.engine.execute('mesh.primitive_cube_add');
  const saved = await library.save(created.id);
  assert.equal(saved.metadata.objectCount, 1);
  assert.equal(saved.metadata.faceCount, 6);

  const obj = await library.exportProject(created.id, 'obj');
  assert.equal(obj.suggestedFileName, 'Test-Cube.obj');
  assert.equal(obj.mimeType, 'text/plain');
  assert.equal(sniffImportFormat(obj.bytes), 'obj');
  const glb = await library.exportProject(created.id, 'glb');
  assert.equal(glb.mimeType, 'model/gltf-binary');
  assert.equal(sniffImportFormat(glb.bytes), 'glb');

  const reopened = await library.open(created.id);
  assert.equal(reopened.recovered, false);
  assert.equal(reopened.engine.document.objects.length, 1);
  assert.equal(reopened.metadata.faceCount, 6);

  const duplicate = await library.duplicate(created.id, 'Cube Copy');
  assert.equal(duplicate.engine.document.objects.length, 1);
  await library.rename(duplicate.id, 'Renamed Cube');
  const recent = await library.listRecent();
  assert.deepEqual(recent.map(project => project.name), ['Renamed Cube', 'Test Cube']);

  const imported = await library.importProject(obj.bytes, { name: 'From OBJ' });
  assert.equal(imported.format, 'obj');
  assert.equal(imported.metadata.objectCount, 1);
  assert.equal(imported.metadata.faceCount, 6);
  await library.delete(duplicate.id);
  assert.equal(await storage.stat(projectFile(duplicate.id)), null);
  assert.equal((await library.listRecent()).length, 2);

  await Promise.all([library.close(created.id), library.close(imported.id)]);
});

test('autosave recovers a newer edit after the primary atomic write crashes', async () => {
  const failure = { enabled: false, target: null };
  const storage = new MemoryStorageAdapter({ beforeRename: ({ to }) => {
    if (failure.enabled && to === failure.target) throw new Error('simulated crash before atomic rename');
  } });
  let clock = Date.UTC(2026, 1, 1);
  const library = new FormaLibrary({ storage, autosaveEveryEdits: 1, autosaveIntervalMs: 0,
    now: () => clock += 10 });
  const project = await library.create('Recover Me');
  project.engine.execute('mesh.primitive_cube_add');
  await library.save(project.id);
  const lastGood = await storage.read(projectFile(project.id));

  project.engine.execute('transform.translate', { value: [2, 0, 0] });
  await library.flushAutosave(project.id);
  failure.enabled = true;
  failure.target = projectFile(project.id);
  await assert.rejects(library.save(project.id), /simulated crash/);
  assert.equal(await storage.read(projectFile(project.id)), lastGood);

  await library.close(project.id);
  const afterCrash = new FormaLibrary({ storage, autosaveIntervalMs: 0, now: () => clock += 10 });
  const recovered = await afterCrash.open(project.id);
  assert.equal(recovered.recovered, true);
  assert.deepEqual(recovered.engine.document.objects[0].location, [2, 0, 0]);
  assert.equal(recovered.metadata.objectCount, 1);

  failure.enabled = false;
  await afterCrash.save(project.id);
  assert.equal(await storage.stat(`forma/recovery/${project.id}.autosave`), null);
  await afterCrash.close(project.id);
});

test('library migrates v1 engine projects through the project migration hook', async () => {
  const storage = new MemoryStorageAdapter();
  const oldScene = { objects: [{ name: 'Legacy', mesh: { verts: [[0, 0, 0], [1, 0, 0], [0, 1, 0]],
    edges: [], faces: [[0, 1, 2]] } }], collections: [], active: 'Legacy', selected: ['Legacy'] };
  await storage.write(projectFile('legacy'), saveProject(oldScene));
  const library = new FormaLibrary({ storage, autosaveIntervalMs: 0 });
  const opened = await library.open('legacy');
  assert.equal(opened.engine.document.objects[0].name, 'Legacy');
  assert.equal(opened.metadata.objectCount, 1);
  assert.equal(opened.metadata.faceCount, 1);
  await library.save('legacy');
  const migrated = loadLibraryProject(await storage.read(projectFile('legacy')));
  assert.equal(migrated.version, 2);
  assert.equal(migrated.metadata.id, 'legacy');
  assert.equal(migrated.metadata.name, 'Untitled');
  await library.close('legacy');
});

test('format sniffing recognizes OBJ text and GLB magic and rejects unrelated bytes', () => {
  assert.equal(sniffImportFormat('# triangle\nv 0 0 0\nv 1 0 0\nf 1 2 3\n'), 'obj');
  assert.equal(sniffImportFormat(new Uint8Array([0x67, 0x6c, 0x54, 0x46, 2, 0, 0, 0])), 'glb');
  assert.throws(() => sniffImportFormat('just words'), /Unable to detect/);
});
