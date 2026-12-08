import { FormaEngine } from './engine.js';
import { saveLibraryProject } from '../io/project.js';
import { FormaAutosave, afterTransform } from './autosave.js';
import { readProjectState, timeValue, writeProjectState } from './recovery.js';
import { hasOpenTransform } from './transform-session.js';

const PROJECTS = 'forma/projects';
const RECOVERY = 'forma/recovery';
const TRASH = 'forma/trash';
const currentTime = () => Date.now();

function timestamp(value) { return new Date(value).toISOString(); }

function nextTimestamp(now, ...prior) {
  return timestamp(Math.max(now, ...prior.map(timeValue).map(value => value + 1)));
}

function generatedId() {
  return globalThis.crypto?.randomUUID?.() ?? `forma-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

function countItems(value) {
  return Array.isArray(value) ? value.length : value?.size ?? 0;
}

export function projectCounts(scene) {
  const objects = scene?.objects ?? [];
  return { objectCount: objects.length,
    faceCount: objects.reduce((total, object) => total + countItems(object.mesh?.faces), 0) };
}

function asBytes(value) {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  if (typeof value === 'string') return new TextEncoder().encode(value);
  throw new TypeError('Import data must be text or bytes');
}

export function sniffImportFormat(input) {
  const bytes = asBytes(input);
  if (bytes.length >= 4 && bytes[0] === 0x67 && bytes[1] === 0x6c && bytes[2] === 0x54 && bytes[3] === 0x46) {
    return 'glb';
  }
  const text = new TextDecoder().decode(bytes).replace(/^\uFEFF/, '').trimStart();
  if (/^(?:#.*\n\s*)*(?:v|vt|vn|f|o|g|s|usemtl|mtllib)\s+[^\r\n]+/m.test(text)) return 'obj';
  throw new TypeError('Unable to detect import format; expected OBJ text or GLB magic');
}

function safeFileStem(name) {
  return String(name || 'forma-project').normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'forma-project';
}

function projectPath(id, folder = PROJECTS) {
  if (typeof id !== 'string' || !id || id === '.' || id === '..' || /[/\\\0]/.test(id)) {
    throw new TypeError('Invalid Forma project ID');
  }
  return `${folder}/${id}.forma`;
}
function recoveryPath(id) { return `${RECOVERY}/${id}.autosave`; }

function assertStorage(storage) {
  for (const method of ['list', 'read', 'write', 'rename', 'delete', 'stat']) {
    if (typeof storage?.[method] !== 'function') throw new TypeError(`Storage adapter must implement ${method}()`);
  }
}

/**
 * Non-UI document library for Forma projects. It owns project files, recovery
 * slots, metadata, and export/import results; UI code can hand export bytes to
 * the platform share sheet.
 */
export class FormaLibrary {
  constructor({ storage, autosaveEveryEdits = Infinity, autosaveIntervalMs = 750,
    now = currentTime, setTimer, clearTimer, onAutosaveError } = {}) {
    assertStorage(storage);
    if (autosaveEveryEdits !== Infinity && (!Number.isInteger(autosaveEveryEdits) || autosaveEveryEdits < 1)) {
      throw new RangeError('autosaveEveryEdits must be a positive integer');
    }
    if (!Number.isFinite(autosaveIntervalMs) || autosaveIntervalMs < 0) {
      throw new RangeError('autosaveIntervalMs must be a non-negative number');
    }
    this.storage = storage;
    this.autosaveEveryEdits = autosaveEveryEdits;
    this.autosaveIntervalMs = autosaveIntervalMs;
    this.now = now;
    this.setTimer = setTimer;
    this.clearTimer = clearTimer;
    this.onAutosaveError = onAutosaveError;
    this.sessions = new Map();
    this.queues = new Map();
  }

  async create(name = 'Untitled', document = new FormaEngine()) {
    const engine = document instanceof FormaEngine ? document : new FormaEngine(document);
    return this._create(name, engine);
  }

  async _create(name, engine, fields) {
    if (hasOpenTransform(engine)) throw new Error('Finish the Forma transform before creating a project');
    const id = generatedId();
    const now = this.now();
    const metadata = { ...fields, id, name: String(name || 'Untitled'), created: timestamp(now), modified: timestamp(now),
      thumbnail: fields?.thumbnail ?? null, ...projectCounts(engine.document) };
    const next = engine.saveDesign(metadata);
    // Subscribe before the first asynchronous write so edits made during creation are tracked.
    const session = this._attach(id, engine, this._withSize(metadata, next));
    return this._enqueue(id, async () => {
      try {
        await this._write(id, next, { write: task => afterTransform(engine, task) });
        return this._result(session);
      } catch (error) {
        this._detach(id);
        throw error;
      }
    });
  }

  async open(id) {
    projectPath(id);
    const active = this.sessions.get(id);
    if (active) return this._result(active);
    return this._enqueue(id, async () => this._result(await this._openSession(id)));
  }

  async recover(id) {
    projectPath(id);
    return this._enqueue(id, async () => {
      const session = await this._openSession(id);
      const { committed, pending } = await this._read(id);
      if (!pending || session.recovered) return this._result(session);
      if (hasOpenTransform(session.engine)) throw new Error('Finish the Forma transform before applying recovery');
      session.engine.loadDesign(saveLibraryProject(pending.scene,
        { ...pending.metadata, ...committed.metadata }, pending.fields));
      session.recovered = true;
      session.recovery = null;
      return this._result(session);
    });
  }

  async save(id) {
    const session = await this._session(id);
    if (!await session.autosave.flush({ force: true })) return false;
    return { id, metadata: { ...session.metadata } };
  }

  async saveAs(id, name) {
    const source = await this._session(id);
    if (hasOpenTransform(source.engine)) throw new Error('Finish the Forma transform before duplicating a project');
    const duplicate = new FormaEngine();
    duplicate.loadDesign(source.engine.saveDesign());
    const { size, ...metadata } = source.metadata;
    return this._create(name ?? `${metadata.name} copy`, duplicate, metadata);
  }

  async duplicate(id, name) { return this.saveAs(id, name); }

  async rename(id, name) {
    projectPath(id);
    return this._enqueue(id, async () => {
      const { committed, pending } = await this._read(id);
      const metadata = this._metadata(id, committed);
      metadata.name = String(name || 'Untitled');
      metadata.modified = nextTimestamp(this.now(), metadata.modified);
      const next = saveLibraryProject(committed.scene, metadata, committed.fields);
      await this._write(id, next, { lastGood: committed.text, staged: pending?.text ?? null, pending: pending?.text });
      const result = this._withSize(metadata, next);
      const session = this.sessions.get(id);
      if (session) session.metadata = result;
      return { ...result };
    });
  }

  async delete(id) {
    const path = projectPath(id);
    const trash = projectPath(id, TRASH);
    return this._enqueue(id, async () => {
      if (!await this.storage.stat(path)) {
        if (await this.storage.stat(trash)) {
          this._detach(id);
          return;
        }
        const { committed } = await readProjectState(this.storage, path, recoveryPath(id));
        if (!committed) return;
        await this.storage.write(path, committed.text);
      }
      if (await this.storage.stat(trash)) throw new Error(`Forma project ${id} already exists in trash`);
      try {
        await this.storage.rename(path, trash);
      } catch (error) {
        if (!await this.storage.stat(path) && await this.storage.stat(trash)) this._detach(id);
        throw error;
      }
      this._detach(id);
    });
  }

  async restore(id) {
    const path = projectPath(id);
    const trash = projectPath(id, TRASH);
    return this._enqueue(id, async () => {
      if (await this.storage.stat(trash)) {
        if (await this.storage.stat(path)) throw new Error(`Forma project ${id} already exists`);
        const { committed } = await this._read(id, TRASH);
        await this.storage.rename(trash, path);
        return this._withSize(this._metadata(id, committed), committed.text);
      }
      const { committed } = await this._read(id);
      return this._withSize(this._metadata(id, committed), committed.text);
    });
  }

  async listRecent() { return this._list(PROJECTS); }

  async recent() { return this.listRecent(); }

  async listTrash() { return this._list(TRASH); }

  async importBytes(id, input, format) {
    const session = await this._session(id);
    const bytes = asBytes(input);
    const detected = format == null ? sniffImportFormat(bytes) : String(format).toLowerCase();
    if (!['obj', 'glb'].includes(detected)) throw new RangeError(`Unsupported import format: ${format}`);
    const objects = session.engine.importBytes(detected, bytes);
    return { format: detected, objects, metadata: { ...session.metadata } };
  }

  async importProject(input, { format, name = 'Imported project' } = {}) {
    const bytes = asBytes(input);
    const detected = format == null ? sniffImportFormat(bytes) : String(format).toLowerCase();
    if (!['obj', 'glb'].includes(detected)) throw new RangeError(`Unsupported import format: ${format}`);
    const engine = new FormaEngine();
    const objects = engine.importBytes(detected, bytes);
    return { ...await this.create(name, engine), format: detected, objects };
  }

  async exportProject(id, format, objects) {
    const session = await this._session(id);
    const kind = String(format).toLowerCase();
    if (!['obj', 'glb'].includes(kind)) throw new RangeError(`Unsupported export format: ${format}`);
    const bytes = session.engine.exportBytes(kind, objects);
    const extension = kind === 'obj' ? 'obj' : 'glb';
    const fileName = `${safeFileStem(session.metadata.name)}.${extension}`;
    return { bytes, fileName, suggestedFileName: fileName,
      mimeType: kind === 'obj' ? 'text/plain' : 'model/gltf-binary', format: kind };
  }

  async close(id) {
    const session = this.sessions.get(id);
    while (session && this.sessions.get(id) === session) {
      if (!await session.autosave.flush()) return false;
      const closed = await this._enqueue(id, () => {
        if (hasOpenTransform(session.engine)) return false;
        if (session.autosave.editCount) return false;
        if (this.sessions.get(id) === session) this._detach(id);
        return true;
      });
      if (closed) break;
    }
    return true;
  }

  async flushAutosave(id) {
    const session = await this._session(id);
    return session.autosave.flush();
  }

  async markEdited(id) {
    const session = await this._session(id);
    return session.autosave.markEdited();
  }

  async _session(id) {
    const existing = this.sessions.get(id);
    if (existing) return existing;
    projectPath(id);
    return this._enqueue(id, () => this._openSession(id));
  }

  async _openSession(id) {
    const existing = this.sessions.get(id);
    if (existing) return existing;
    const { committed, pending } = await this._read(id);
    const engine = new FormaEngine();
    engine.loadDesign(committed.text);
    return this._attach(id, engine, this._withSize(this._metadata(id, committed), committed.text),
      this._recoveryInfo(id, pending));
  }

  _metadata(id, { metadata: input, scene, mtime }) {
    const fileTime = Number.isFinite(mtime) ? mtime : this.now();
    return { ...input, id, name: String(input.name || 'Untitled'),
      created: timestamp(input.created == null ? fileTime : timeValue(input.created)),
      modified: timestamp(input.modified == null ? fileTime : timeValue(input.modified)),
      thumbnail: input.thumbnail ?? null, ...projectCounts(scene) };
  }

  _withSize(metadata, text) {
    return { ...metadata, size: new TextEncoder().encode(text).byteLength };
  }

  _recoveryInfo(id, record) {
    return record ? { metadata: this._withSize(this._metadata(id, record), record.text) } : null;
  }

  _attach(id, engine, metadata, recovery = null) {
    const session = { id, engine, metadata, recovery, recovered: false };
    session.autosave = new FormaAutosave({ engine, delayMs: this.autosaveIntervalMs, maxEdits: this.autosaveEveryEdits,
      setTimer: this.setTimer, clearTimer: this.clearTimer, persist: () => this._persist(session) });
    session.autosave.onStatus(({ status, error }) => {
      if (status === 'error') this.onAutosaveError?.(error, { id });
    });
    this.sessions.set(id, session);
    return session;
  }

  _result({ id, engine, autosave, metadata, recovery, recovered }) {
    return { id, engine, autosave, metadata: { ...metadata }, recovered,
      recovery: recovery ? { metadata: { ...recovery.metadata } } : null };
  }

  async _persist(session) {
    const { id, engine } = session;
    return this._enqueue(id, async () => {
      if (this.sessions.get(id) !== session) return;
      const { committed, pending } = await this._read(id);
      const write = task => afterTransform(engine, task);
      const { metadata, next } = await write(() => {
        const metadata = this._metadata(id, committed);
        metadata.modified = nextTimestamp(this.now(), metadata.modified, pending?.metadata.modified);
        Object.assign(metadata, projectCounts(engine.document));
        return { metadata, next: engine.saveDesign(metadata) };
      });
      await this._write(id, next, { lastGood: committed.text, write });
      session.metadata = this._withSize(metadata, next);
      session.recovery = null;
    });
  }

  async _read(id, folder = PROJECTS) {
    const path = projectPath(id, folder);
    if (folder === PROJECTS && !await this.storage.stat(path) && await this.storage.stat(projectPath(id, TRASH))) {
      throw new Error(`Forma project ${id} is in trash`);
    }
    const state = await readProjectState(this.storage, path, recoveryPath(id));
    if (!state.committed) throw new Error(`No readable Forma project ${id}`, { cause: state.primaryError });
    return state;
  }

  _write(id, next, options) {
    return writeProjectState({ storage: this.storage, path: projectPath(id), journalPath: recoveryPath(id),
      next, ...options });
  }

  async _list(folder) {
    const files = await this.storage.list(folder);
    const ids = new Set(files.filter(name => name.endsWith('.forma')).map(name => name.slice(0, -'.forma'.length)));
    if (folder === PROJECTS) {
      for (const name of await this.storage.list(RECOVERY)) {
        if (name.endsWith('.autosave')) ids.add(name.slice(0, -'.autosave'.length));
      }
    }
    const projects = [];
    for (const id of ids) {
      try {
        const { committed } = await this._read(id, folder);
        projects.push(this._withSize(this._metadata(id, committed), committed.text));
      } catch {
        // Keep readable projects visible while a single file is damaged or being moved.
      }
    }
    return projects.sort((a, b) => timeValue(b.modified) - timeValue(a.modified) || a.name.localeCompare(b.name));
  }

  _enqueue(id, task) {
    const operation = (this.queues.get(id) ?? Promise.resolve()).then(task);
    const tail = operation.catch(() => {}).finally(() => {
      if (this.queues.get(id) === tail) this.queues.delete(id);
    });
    this.queues.set(id, tail);
    return operation;
  }

  _detach(id) {
    const session = this.sessions.get(id);
    if (!session) return;
    session.autosave.dispose();
    this.sessions.delete(id);
  }
}

export { FormaLibrary as FormaProjectLibrary };
