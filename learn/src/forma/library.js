import { FormaEngine } from './engine.js';
import { sameValue } from './history.js';
import { loadLibraryProject, saveLibraryProject } from '../io/project.js';

const PROJECTS = 'forma/projects';
const RECOVERY = 'forma/recovery';
const currentTime = () => Date.now();

function timeValue(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return 0;
}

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

function projectPath(id) { return `${PROJECTS}/${id}.forma`; }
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
  constructor({ storage, autosaveEveryEdits = 10, autosaveIntervalMs = 30_000,
    now = currentTime, onAutosaveError } = {}) {
    assertStorage(storage);
    if (!Number.isInteger(autosaveEveryEdits) || autosaveEveryEdits < 1) {
      throw new RangeError('autosaveEveryEdits must be a positive integer');
    }
    if (!Number.isFinite(autosaveIntervalMs) || autosaveIntervalMs < 0) {
      throw new RangeError('autosaveIntervalMs must be a non-negative number');
    }
    this.storage = storage;
    this.autosaveEveryEdits = autosaveEveryEdits;
    this.autosaveIntervalMs = autosaveIntervalMs;
    this.now = now;
    this.onAutosaveError = onAutosaveError;
    this.sessions = new Map();
  }

  async create(name = 'Untitled', document = new FormaEngine()) {
    const engine = document instanceof FormaEngine ? document : new FormaEngine(document);
    const id = generatedId();
    const now = this.now();
    const metadata = { id, name: String(name || 'Untitled'), created: timestamp(now), modified: timestamp(now),
      ...projectCounts(engine.document) };
    await this.storage.write(projectPath(id), saveLibraryProject(engine.document, metadata));
    return this._attach(id, engine, metadata, false);
  }

  async open(id) {
    const active = this.sessions.get(id);
    if (active) return { id, engine: active.engine, metadata: { ...active.metadata }, recovered: active.recovered };
    const text = await this.storage.read(projectPath(id));
    const loaded = loadLibraryProject(text);
    const metadata = this._normalizeMetadata(id, loaded.metadata, loaded.scene);
    const persistedModified = timeValue(loaded.metadata?.modified);
    let recovered = false;
    let scene = loaded.scene;
    try {
      const recovery = loadLibraryProject(await this.storage.read(recoveryPath(id)));
      if (timeValue(recovery.metadata?.modified) > persistedModified) {
        scene = recovery.scene;
        Object.assign(metadata, this._normalizeMetadata(id, recovery.metadata, recovery.scene));
        recovered = true;
      }
    } catch (error) {
      if (!/not found/i.test(String(error?.message ?? error))) {
        // A corrupt recovery slot must not make the last good project unreadable.
      }
    }
    return this._attach(id, new FormaEngine(scene), metadata, recovered);
  }

  async save(id) {
    const session = await this._session(id);
    return this._enqueue(session, async () => {
      clearTimeout(session.timer);
      session.timer = null;
      const revision = session.revision;
      const metadata = { ...session.metadata, modified: nextTimestamp(this.now(), session.metadata.modified),
        ...projectCounts(session.engine.document) };
      await this.storage.write(projectPath(id), saveLibraryProject(session.engine.document, metadata));
      session.metadata = metadata;
      session.persistedModified = timeValue(metadata.modified);
      if (session.revision === revision) {
        session.editsSinceAutosave = 0;
        await this.storage.delete(recoveryPath(id));
      }
      return { id, metadata: { ...metadata } };
    });
  }

  async saveAs(id, name) {
    const source = await this._session(id);
    const duplicate = new FormaEngine(source.engine.document);
    return this.create(name ?? `${source.metadata.name} copy`, duplicate);
  }

  async duplicate(id, name) { return this.saveAs(id, name ?? `${(await this._session(id)).metadata.name} copy`); }

  async rename(id, name) {
    const session = await this._session(id);
    session.metadata.name = String(name || 'Untitled');
    await this.save(id);
    return { ...session.metadata };
  }

  async delete(id) {
    const session = this.sessions.get(id);
    this._detach(id);
    await session?.writeQueue;
    await Promise.all([this.storage.delete(projectPath(id)), this.storage.delete(recoveryPath(id))]);
  }

  async listRecent() {
    const files = await this.storage.list(PROJECTS);
    const projects = [];
    for (const file of files.filter(name => name.endsWith('.forma'))) {
      const id = file.slice(0, -'.forma'.length);
      try {
        const loaded = loadLibraryProject(await this.storage.read(projectPath(id)));
        let metadata = this._normalizeMetadata(id, loaded.metadata, loaded.scene);
        try {
          const recovery = loadLibraryProject(await this.storage.read(recoveryPath(id)));
          if (timeValue(recovery.metadata?.modified) > timeValue(loaded.metadata?.modified)) {
            metadata = this._normalizeMetadata(id, recovery.metadata, recovery.scene);
          }
        } catch {}
        projects.push(metadata);
      } catch {}
    }
    return projects.sort((a, b) => timeValue(b.modified) - timeValue(a.modified) || a.name.localeCompare(b.name));
  }

  async recent() { return this.listRecent(); }

  async importBytes(id, input, format) {
    const session = await this._session(id);
    const bytes = asBytes(input);
    const detected = format == null ? sniffImportFormat(bytes) : String(format).toLowerCase();
    if (!['obj', 'glb'].includes(detected)) throw new RangeError(`Unsupported import format: ${format}`);
    const objects = session.engine.importBytes(detected, bytes);
    return { format: detected, objects, metadata: { ...session.metadata } };
  }

  async importProject(input, { format, name = 'Imported project' } = {}) {
    const project = await this.create(name);
    const imported = await this.importBytes(project.id, input, format);
    await this.save(project.id);
    return { ...project, ...imported, metadata: { ...project.metadata, ...imported.metadata } };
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
    if (session?.editsSinceAutosave && !await this._autosave(session)) {
      throw session.lastAutosaveError ?? new Error(`Could not autosave Forma project ${id}`);
    }
    this._detach(id);
    await session?.writeQueue;
  }

  async flushAutosave(id) {
    const session = await this._session(id);
    return this._autosave(session);
  }

  async markEdited(id) {
    const session = await this._session(id);
    this._recordEdit(session);
    return session.editsSinceAutosave;
  }

  async _session(id) {
    const existing = this.sessions.get(id);
    if (existing) return existing;
    const opened = await this.open(id);
    return this.sessions.get(opened.id);
  }

  _attach(id, engine, metadata, recovered) {
    const session = { id, engine, metadata: { ...metadata }, recovered,
      persistedModified: timeValue(metadata.modified), revision: 0, editsSinceAutosave: 0,
      timer: null, writeQueue: Promise.resolve(), lastAutosaveError: null, unsubscribe: null };
    let beforeTransform = null;
    session.unsubscribe = engine.onChange(({ type, changes }) => {
      if (type === 'view') return;
      if (type === 'transform') {
        if (engine._transformSession) {
          beforeTransform = engine._transformSession.beforeState;
          return;
        }
        const before = beforeTransform;
        beforeTransform = null;
        if (!changes.has('history') && (!before || sameValue(before, engine.document))) return;
      }
      this._recordEdit(session);
    });
    this.sessions.set(id, session);
    return { id, engine, metadata: { ...metadata }, recovered };
  }

  _normalizeMetadata(id, input = {}, scene) {
    const now = this.now();
    const counts = projectCounts(scene);
    return { ...input, id, name: String(input.name || 'Untitled'),
      created: input.created ? timestamp(timeValue(input.created)) : timestamp(now),
      modified: input.modified ? timestamp(timeValue(input.modified)) : timestamp(now), ...counts };
  }

  _recordEdit(session) {
    session.revision++;
    session.editsSinceAutosave++;
    session.metadata = { ...session.metadata,
      modified: nextTimestamp(this.now(), session.metadata.modified), ...projectCounts(session.engine.document) };
    if (session.editsSinceAutosave >= this.autosaveEveryEdits) {
      this._autosave(session);
    } else {
      this._setAutosaveTimer(session);
    }
  }

  _setAutosaveTimer(session) {
    if (!this.autosaveIntervalMs) return;
    clearTimeout(session.timer);
    session.timer = setTimeout(() => this._autosave(session), this.autosaveIntervalMs);
    session.timer.unref?.();
  }

  _autosave(session) {
    clearTimeout(session.timer);
    session.timer = null;
    if (!session.editsSinceAutosave) return session.writeQueue;
    return this._enqueue(session, async () => {
      if (!session.editsSinceAutosave) return false;
      const revision = session.revision;
      const metadata = { ...session.metadata,
        modified: nextTimestamp(this.now(), session.metadata.modified, timestamp(session.persistedModified)),
        ...projectCounts(session.engine.document) };
      await this.storage.write(recoveryPath(session.id), saveLibraryProject(session.engine.document, metadata));
      session.metadata = metadata;
      session.lastAutosaveError = null;
      if (session.revision === revision) session.editsSinceAutosave = 0;
      else this._setAutosaveTimer(session);
      return true;
    }).catch(error => {
      session.lastAutosaveError = error;
      this.onAutosaveError?.(error, { id: session.id });
      return false;
    });
  }

  _enqueue(session, task) {
    const operation = session.writeQueue.then(task);
    session.writeQueue = operation.catch(() => {});
    return operation;
  }

  _detach(id) {
    const session = this.sessions.get(id);
    if (!session) return;
    clearTimeout(session.timer);
    session.unsubscribe?.();
    this.sessions.delete(id);
  }
}

export { FormaLibrary as FormaProjectLibrary };
