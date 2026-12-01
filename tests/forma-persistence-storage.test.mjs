import assert from 'node:assert/strict';
import test from 'node:test';
import { Directory, Encoding } from '@capacitor/filesystem';
import { loadCapacitorFilesystemAdapter } from '../learn/src/forma/storage.js';

const missing = () => Object.assign(new Error('Native operation failed'), { code: 'OS-PLUG-FILE-0008' });
const alreadyExists = () => Object.assign(new Error('Native operation failed'), { code: 'OS-PLUG-FILE-0010' });

class FakeFilesystem {
  entries = new Map([['', { type: 'directory', size: 0 }]]);
  writes = [];
  moves = [];

  checkDirectory(directory) { assert.equal(directory, 'DATA'); }

  requireEntry(path) {
    if (!this.entries.has(path)) throw missing();
    return this.entries.get(path);
  }

  info(path, { type, size }) {
    return { name: path.split('/').at(-1), type, size, mtime: 1234, uri: `file:///data/${path}` };
  }

  async mkdir({ path, directory, recursive }) {
    this.checkDirectory(directory);
    assert.equal(recursive, true);
    if (this.entries.has(path)) throw alreadyExists();
    let current = '';
    for (const name of path.split('/')) {
      current = current ? `${current}/${name}` : name;
      if (!this.entries.has(current)) this.entries.set(current, { type: 'directory', size: 0 });
      assert.equal(this.entries.get(current).type, 'directory');
    }
  }

  async readdir({ path, directory }) {
    this.checkDirectory(directory);
    assert.equal(this.requireEntry(path).type, 'directory');
    const base = path ? `${path}/` : '';
    const files = [...this.entries].filter(([name]) => name.startsWith(base) &&
      name.length > base.length && !name.slice(base.length).includes('/'));
    return { files: files.map(([name, entry]) => this.info(name, entry)) };
  }

  async writeFile(options) {
    const { path, directory, data, encoding, recursive } = options;
    this.checkDirectory(directory);
    assert.equal(recursive, true);
    const parent = path.slice(0, Math.max(0, path.lastIndexOf('/')));
    if (!this.entries.has(parent)) await this.mkdir({ path: parent, directory, recursive });
    assert.equal(typeof data, 'string');
    const bytes = encoding === undefined ? Buffer.from(data, 'base64') : Buffer.from(data, 'utf8');
    if (encoding === undefined) assert.equal(data, bytes.toString('base64'));
    else assert.equal(encoding, 'utf8');
    this.writes.push(options);
    this.entries.set(path, { type: 'file', bytes, size: bytes.length });
    return { uri: `file:///data/${path}` };
  }

  async readFile({ path, directory, encoding }) {
    this.checkDirectory(directory);
    const { bytes } = this.requireEntry(path);
    if (encoding === undefined) return { data: bytes.toString('base64') };
    assert.equal(encoding, 'utf8');
    return { data: new TextDecoder('utf-8', { fatal: true }).decode(bytes) };
  }

  async rename(options) {
    const { from, to, directory, toDirectory = directory } = options;
    this.checkDirectory(directory);
    this.checkDirectory(toDirectory);
    this.moves.push(options);
    if (this.renameError) throw this.renameError;
    const parent = to.slice(0, Math.max(0, to.lastIndexOf('/')));
    assert.equal(this.requireEntry(parent).type, 'directory');
    const entry = this.requireEntry(from);
    assert.notEqual(this.entries.get(to)?.type, 'directory');
    if (from !== to) {
      this.entries.set(to, entry);
      this.entries.delete(from);
    }
  }

  async deleteFile({ path, directory }) {
    this.checkDirectory(directory);
    this.requireEntry(path);
    this.entries.delete(path);
  }

  async stat({ path, directory }) {
    this.checkDirectory(directory);
    if (this.statError) throw this.statError;
    return this.info(path, this.requireEntry(path));
  }
}

async function adapter(Filesystem) {
  return loadCapacitorFilesystemAdapter(specifier => {
    assert.equal(specifier, '@capacitor/filesystem');
    return { Filesystem, Directory, Encoding };
  });
}

test('Capacitor 8.1.6 options round-trip text and binary through Directory.Data', async () => {
  const filesystem = new FakeFilesystem();
  const storage = await adapter(filesystem);
  const text = 'Diseño 🐈';
  const stat = await storage.write('forma/projects/gato.forma', text);
  assert.equal(stat.path, 'forma/projects/gato.forma');
  assert.equal(stat.size, Buffer.byteLength(text));
  assert.equal(stat.mtime, 1234);
  assert.equal(filesystem.writes[0].encoding, Encoding.UTF8);
  assert.match(filesystem.moves[0].from, /gato\.forma\.tmp-/);
  assert.equal(await storage.read(stat.path), text);
  assert.deepEqual(await storage.read(stat.path, { binary: true }), new TextEncoder().encode(text));
  await storage.write(stat.path, 'replaced');
  assert.equal(await storage.read(stat.path), 'replaced');

  const bytes = new Uint8Array([1, 0, 255, 128, 2]);
  await storage.write('forma/projects/gato.bin', new DataView(bytes.buffer, 1, 3));
  assert.equal(Object.hasOwn(filesystem.writes.at(-1), 'encoding'), false);
  assert.equal(filesystem.writes.at(-1).data, 'AP+A');
  assert.deepEqual(await storage.read('forma/projects/gato.bin', { binary: true }), bytes.slice(1, 4));
  assert.deepEqual(await storage.list('forma/projects'), ['gato.bin', 'gato.forma']);
  await storage.rename(stat.path, 'forma/trash/gato.forma');
  await storage.rename('forma/trash/gato.forma', stat.path);
  assert.deepEqual(await storage.list('forma/projects'), ['gato.bin', 'gato.forma']);
  assert.deepEqual(await storage.list('forma/trash'), []);
});

test('Capacitor errors distinguish a missing file, permissions, and a failed replace', async () => {
  const filesystem = new FakeFilesystem();
  const storage = await adapter(filesystem);
  assert.deepEqual(await storage.list('missing'), []);
  assert.equal(await storage.stat('missing'), null);
  await storage.delete('missing');
  await assert.rejects(storage.read('missing'), { code: 'OS-PLUG-FILE-0008' });
  await assert.rejects(storage.rename('missing', 'another'), { code: 'OS-PLUG-FILE-0008' });

  filesystem.statError = Object.assign(new Error('File does not exist.'), { code: 'OS-PLUG-FILE-0007' });
  await assert.rejects(storage.stat('test.forma'), error => error === filesystem.statError);
  filesystem.statError = null;

  await storage.write('test.forma', 'last good');
  filesystem.renameError = Object.assign(new Error('Native operation failed'), { code: 'OS-PLUG-FILE-0013' });
  await assert.rejects(storage.write('test.forma', 'pending'), error => error === filesystem.renameError);
  assert.deepEqual(await storage.list(), ['test.forma']);
  assert.equal(await storage.read('test.forma'), 'last good');
});
