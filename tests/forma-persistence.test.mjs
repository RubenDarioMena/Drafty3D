import assert from 'node:assert/strict';
import test from 'node:test';
import { FormaEngine, FormaLibrary, MemoryStorageAdapter } from '../learn/src/forma/index.js';
import { LIBRARY_PROJECT_VERSION, loadLibraryProject, registerProjectMigration, saveProject } from '../learn/src/io/project.js';

const epoch = Date.UTC(2026, 0, 1);
const projectPath = id => `forma/projects/${id}.forma`;
const journalPath = id => `forma/recovery/${id}.autosave`;
const trashPath = id => `forma/trash/${id}.forma`;
const noTimer = storage => new FormaLibrary({ storage, now: () => epoch, autosaveIntervalMs: 0 });
const addCube = engine => engine.execute('mesh.primitive_cube_add');
const move = (engine, x) => engine.execute('transform.translate', { value: [x, 0, 0] });
const sceneX = scene => scene.objects[0].location[0];
const savedX = async (storage, id) => sceneX(loadLibraryProject(await storage.read(projectPath(id))).scene);

function fakeTime() {
  let time = 0, nextId = 0;
  const timers = new Map();
  return {
    now: () => epoch + time,
    setTimer(callback, delay) {
      const id = nextId++;
      timers.set(id, { callback, due: time + delay });
      return id;
    },
    clearTimer: id => timers.delete(id),
    async advance(ms) {
      const until = time + ms;
      for (;;) {
        const next = [...timers].filter(([, timer]) => timer.due <= until).sort((a, b) => a[1].due - b[1].due)[0];
        if (!next) break;
        const [id, { callback, due }] = next;
        time = due;
        timers.delete(id);
        await callback();
      }
      time = until;
    },
  };
}

test('autosave debounces bursts, reports status, and flushes for app pause', async () => {
  const time = fakeTime();
  const saves = [];
  const storage = new MemoryStorageAdapter({ now: time.now, onWriteStep: (step, { to }) => {
    if (step === 'afterRename' && to.endsWith('.forma')) saves.push(to);
  } });
  const library = new FormaLibrary({ storage, autosaveIntervalMs: 100, ...time });
  const project = await library.create('Debounced');
  assert.deepEqual(project.autosave.status, { status: 'idle', error: null });
  const events = [];
  const unsubscribe = project.autosave.onStatus(event => events.push(event));
  addCube(project.engine);
  await time.advance(90);
  move(project.engine, 2);
  move(project.engine, 3);
  await time.advance(99);
  assert.equal(saves.length, 1);
  await time.advance(1);
  assert.equal(saves.length, 2);
  assert.equal(await savedX(storage, project.id), 5);
  assert.deepEqual(events.map(event => event.status), ['pending', 'saving', 'saved']);

  unsubscribe();
  move(project.engine, 4);
  const results = await Promise.all([library.flushAutosave(project.id), library.flushAutosave(project.id)]);
  assert.deepEqual(results, [true, true]);
  assert.equal(await savedX(storage, project.id), 9);
  assert.equal(saves.length, 3);
  await time.advance(1000);
  assert.equal(saves.length, 3);
  assert.equal(events.length, 3);
  await library.close(project.id);
});

test('a failed background save reports the original error and can be retried on pause', async () => {
  const time = fakeTime();
  const error = new Error('write failed');
  let failing = true;
  const storage = new MemoryStorageAdapter({ now: time.now, onWriteStep: (step, { to }) => {
    if (failing && step === 'beforeRename' && to === path) throw error;
  } });
  let path;
  const errors = [];
  const library = new FormaLibrary({ storage, autosaveIntervalMs: 100, ...time,
    onAutosaveError: (failure, { id }) => errors.push([failure, id]) });
  const { id, engine, autosave } = await library.create();
  path = projectPath(id);
  addCube(engine);
  await time.advance(100);
  assert.deepEqual(errors, [[error, id]]);
  assert.deepEqual(autosave.status, { status: 'error', error });
  assert.equal((await library.listRecent())[0].objectCount, 0);
  failing = false;
  assert.equal(await library.flushAutosave(id), true);
  assert.deepEqual(autosave.status, { status: 'saved', error: null });
  assert.equal(await savedX(storage, id), 0);
});

test('autosave waits through TransformSession previews and resumes on confirm or cancel', async () => {
  const time = fakeTime();
  const storage = new MemoryStorageAdapter({ now: time.now });
  const library = new FormaLibrary({ storage, autosaveIntervalMs: 100, ...time });
  const { id, engine, autosave } = await library.create();
  const view = engine.createView({ width: 320, height: 320 });
  addCube(engine);
  const cancelled = engine.beginTransform('G', [160, 160], { view, axis: 'X' });
  cancelled.inputNumber('7');
  assert.equal(sceneX(engine.document), 7);
  await time.advance(200);
  assert.equal(await library.flushAutosave(id), false);
  assert.equal(await library.save(id), false);
  assert.equal((await library.listRecent())[0].objectCount, 0);
  assert.equal(autosave.status.status, 'pending');
  cancelled.cancel();
  await time.advance(100);
  assert.equal(await savedX(storage, id), 0);

  const confirmed = engine.beginTransform('G', [160, 160], { view, axis: 'X' });
  confirmed.inputNumber('3');
  await time.advance(100);
  assert.equal(await savedX(storage, id), 0);
  confirmed.confirm();
  await time.advance(100);
  assert.equal(await savedX(storage, id), 3);
  await library.close(id);
});

test('an in-flight journal write completes while future writes wait for an open transform', async () => {
  let gate;
  const writes = [];
  const storage = new MemoryStorageAdapter({ now: () => epoch, onWriteStep: async (step, { to }) => {
    if (step !== 'beforeWrite') return;
    writes.push(to);
    if (gate && to.endsWith('.autosave')) {
      const { reached, resume } = gate;
      gate = null;
      reached();
      await resume;
    }
  } });
  const library = noTimer(storage);
  const { id, engine } = await library.create();
  addCube(engine);
  await library.save(id);
  move(engine, 1);
  const reached = Promise.withResolvers();
  const resume = Promise.withResolvers();
  gate = { reached: reached.resolve, resume: resume.promise };
  writes.length = 0;
  const flushing = library.flushAutosave(id);
  await reached.promise;
  const view = engine.createView({ width: 320, height: 320 });
  const transform = engine.beginTransform('G', [160, 160], { view, axis: 'X' });
  transform.inputNumber('2');
  resume.resolve();
  assert.equal(await library.flushAutosave(id), false);
  assert.equal(await savedX(storage, id), 0);
  assert.deepEqual(writes, [journalPath(id)]);
  transform.confirm();
  assert.equal(await flushing, true);
  assert.equal(await savedX(storage, id), 3);
});

const writeSteps = ['beforeWrite', 'afterTempWrite', 'beforeRename', 'afterRename'];
for (const phase of ['prepare', 'project', 'finalize']) {
  for (const step of writeSteps) {
    test(`journal reopens the committed state after a crash at ${phase}/${step}`, async () => {
      let armed = false, journalWrites = 0;
      const failure = new Error(`simulated crash at ${phase}/${step}`);
      const storage = new MemoryStorageAdapter({ now: () => epoch, onWriteStep: (event, { to }) => {
        if (!armed) return;
        if (event === 'beforeWrite' && to.endsWith('.autosave')) journalWrites++;
        const writing = to.endsWith('.forma') ? 'project' : journalWrites === 1 ? 'prepare' : 'finalize';
        if (writing === phase && event === step) throw failure;
      } });
      const library = noTimer(storage);
      const { id, engine, autosave } = await library.create('Recover me');
      addCube(engine);
      await library.save(id);
      move(engine, 2);
      armed = true;
      await assert.rejects(library.flushAutosave(id), error => error === failure);
      assert.deepEqual(autosave.status, { status: 'error', error: failure });
      armed = false;

      const restarted = noTimer(storage);
      const reopened = await restarted.open(id);
      const committed = phase === 'finalize' || phase === 'project' && step === 'afterRename';
      const staged = phase === 'project' || phase === 'prepare' && step === 'afterRename';
      assert.equal(sceneX(reopened.engine.document), committed ? 2 : 0);
      assert.equal(reopened.recovered, false);
      assert.equal(Boolean(reopened.recovery), staged && !committed);
      if (reopened.recovery) {
        assert.ok(reopened.recovery.metadata.modified > reopened.metadata.modified);
        const recovered = await restarted.recover(id);
        assert.equal(recovered.recovered, true);
        assert.equal(sceneX(recovered.engine.document), 2);
        assert.equal(await savedX(storage, id), 0);
        await restarted.flushAutosave(id);
      }
      assert.equal((await noTimer(storage).open(id)).recovery, null);
    });
  }
}

test('truncated files use the journal backup or readable primary and never apply a broken candidate', async () => {
  let failPath;
  const storage = new MemoryStorageAdapter({ now: () => epoch, beforeRename: ({ to }) => {
    if (to === failPath) throw new Error('interrupted publish');
  } });
  const library = noTimer(storage);
  const { id, engine } = await library.create('Valid');
  addCube(engine);
  await library.save(id);
  const primary = await storage.read(projectPath(id));
  await storage.write(journalPath(id), '{"pending":');
  assert.equal((await noTimer(storage).open(id)).recovery, null);
  move(engine, 4);
  failPath = projectPath(id);
  await assert.rejects(library.flushAutosave(id), /interrupted publish/);
  failPath = null;
  const journal = JSON.parse(await storage.read(journalPath(id)));
  await storage.write(projectPath(id), primary.slice(0, -10));
  const reopened = await noTimer(storage).open(id);
  assert.equal(sceneX(reopened.engine.document), 0);
  assert.ok(reopened.recovery);
  await storage.write(journalPath(id), JSON.stringify({ ...journal, pending: journal.pending.slice(0, -10) }));
  assert.equal((await noTimer(storage).open(id)).recovery, null);
  await storage.delete(projectPath(id));
  assert.equal((await noTimer(storage).listRecent())[0].name, 'Valid');
  await storage.write(journalPath(id), '{');
  await assert.rejects(noTimer(storage).open(id), /No readable Forma project/);
});

test('designs upgrade unversioned and v1 files and preserve extension fields', () => {
  const original = new FormaEngine();
  addCube(original);
  const legacy = JSON.parse(saveProject(original.document));
  legacy.extension = { options: [{ 'future-option': 4 }] };
  legacy.metadata = { plugin: { mode: 'special' } };
  legacy.scene.extension = { nested: [false, null, { value: 'á' }] };
  legacy.scene.objects[0].extension = { object: true };
  legacy.scene.objects[0].mesh.extension = { mesh: true };
  for (const versioned of [true, false]) {
    if (!versioned) delete legacy.version;
    const engine = new FormaEngine();
    engine.loadDesign(JSON.stringify(legacy));
    const saved = JSON.parse(engine.saveDesign());
    assert.equal(saved.version, LIBRARY_PROJECT_VERSION);
    assert.deepEqual(saved.extension, legacy.extension);
    assert.deepEqual(saved.metadata, legacy.metadata);
    assert.deepEqual(saved.scene, legacy.scene);
    assert.throws(() => engine.loadDesign(JSON.stringify({ ...saved, version: LIBRARY_PROJECT_VERSION + 1 })),
      /Unsupported FlashCraft project version: 3 \(current version: 2\)/);
    assert.deepEqual(JSON.parse(engine.saveDesign()), saved);
  }
});

test('registered migrations handle one version at a time and retain other envelope fields', () => {
  const legacy = { format: 'flashcraft-project', version: 1, scene: { objects: [] }, extension: 'keep' };
  const engine = new FormaEngine();
  const steps = [];
  const unregister = registerProjectMigration(1, project => {
    steps.push(project.version);
    return { version: 2, metadata: { migrated: true } };
  });
  try {
    engine.loadDesign(JSON.stringify(legacy));
    assert.deepEqual(steps, [1]);
    const current = JSON.parse(engine.saveDesign());
    assert.equal(current.metadata.migrated, true);
    assert.equal(current.extension, 'keep');
    engine.loadDesign(JSON.stringify(current));
    assert.deepEqual(steps, [1]);
  } finally { unregister(); }

  const unregisterInvalid = registerProjectMigration(1, () => ({ version: 3 }));
  try {
    assert.throws(() => engine.loadDesign(JSON.stringify(legacy)), /must advance exactly one version/);
  } finally { unregisterInvalid(); }
});

test('library metadata, copies, rename, trash and restore survive reload', async () => {
  const storage = new MemoryStorageAdapter({ now: () => epoch });
  const library = noTimer(storage);
  const original = await library.create('Árbol');
  addCube(original.engine);
  await library.flushAutosave(original.id);
  const copy = await library.duplicate(original.id);
  const renamed = await library.rename(copy.id, 'Árbol 2');
  assert.equal(renamed.thumbnail, null);
  assert.equal(renamed.size, (await storage.stat(projectPath(copy.id))).size);
  assert.ok(renamed.modified > copy.metadata.modified);
  move(copy.engine, 7);
  await library.flushAutosave(copy.id);
  assert.equal(await savedX(storage, original.id), 0);

  const bytes = await storage.read(projectPath(copy.id));
  await library.delete(copy.id);
  assert.equal(await storage.stat(projectPath(copy.id)), null);
  assert.equal(await storage.read(trashPath(copy.id)), bytes);
  const restarted = noTimer(storage);
  await assert.rejects(restarted.open(copy.id), /is in trash/);
  assert.deepEqual((await restarted.listRecent()).map(({ name }) => name), ['Árbol']);
  assert.deepEqual((await restarted.listTrash()).map(({ name }) => name), ['Árbol 2']);
  await restarted.restore(copy.id);
  assert.equal(await storage.stat(trashPath(copy.id)), null);
  assert.equal(await storage.read(projectPath(copy.id)), bytes);
  assert.equal(sceneX((await restarted.open(copy.id)).engine.document), 7);
});

test('failed copy, trash, and restore operations have a single visible commit point', async () => {
  const failure = new Error('simulated interruption');
  let failCopy = false, moveFault;
  const storage = new MemoryStorageAdapter({ now: () => epoch, onWriteStep: (step, { to }) => {
    if (failCopy && step === 'beforeRename' && to.endsWith('.forma')) throw failure;
  } });
  const rename = storage.rename.bind(storage);
  storage.rename = async (from, to) => {
    const fault = from.endsWith('.forma') ? moveFault : null;
    if (fault === 'before') throw failure;
    const result = await rename(from, to);
    if (fault === 'after') throw failure;
    return result;
  };
  const library = noTimer(storage);
  const { id } = await library.create('Original');
  failCopy = true;
  await assert.rejects(library.duplicate(id), error => error === failure);
  assert.deepEqual((await library.listRecent()).map(project => project.id), [id]);
  failCopy = false;

  moveFault = 'before';
  await assert.rejects(library.delete(id), error => error === failure);
  assert.equal((await library.open(id)).metadata.name, 'Original');
  assert.deepEqual(await library.listTrash(), []);
  moveFault = 'after';
  await assert.rejects(library.delete(id), error => error === failure);
  await assert.rejects(library.open(id), /is in trash/);
  assert.deepEqual((await library.listTrash()).map(project => project.id), [id]);

  moveFault = 'before';
  await assert.rejects(library.restore(id), error => error === failure);
  assert.deepEqual(await library.listRecent(), []);
  moveFault = 'after';
  await assert.rejects(library.restore(id), error => error === failure);
  assert.deepEqual(await library.listTrash(), []);
  assert.equal((await library.restore(id)).name, 'Original');
});

test('a failed rename leaves the old name visible and preserves an offered recovery through trash', async () => {
  let failPath;
  const storage = new MemoryStorageAdapter({ now: () => epoch, beforeRename: ({ to }) => {
    if (failPath === to) throw new Error('interrupted rename');
  } });
  const library = noTimer(storage);
  const { id, engine } = await library.create('Before');
  addCube(engine);
  await library.save(id);
  move(engine, 5);
  failPath = projectPath(id);
  await assert.rejects(library.flushAutosave(id), /interrupted rename/);
  await assert.rejects(library.rename(id, 'Failed'), /interrupted rename/);
  assert.equal((await noTimer(storage).listRecent())[0].name, 'Before');
  failPath = null;
  await library.rename(id, 'After');
  await library.delete(id);
  await library.restore(id);
  const reopened = await library.open(id);
  assert.equal(reopened.metadata.name, 'After');
  assert.equal(sceneX(reopened.engine.document), 0);
  assert.ok(reopened.recovery);
  assert.equal(sceneX((await library.recover(id)).engine.document), 5);
  await library.flushAutosave(id);
  assert.equal((await library.listRecent())[0].name, 'After');
});
