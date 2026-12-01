function copyData(data) {
  if (typeof data === 'string') return data;
  if (data instanceof ArrayBuffer) return data.slice(0);
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength).slice();
  throw new TypeError('Storage data must be text or bytes');
}

function byteLength(data) {
  if (typeof data === 'string') return new TextEncoder().encode(data).byteLength;
  return data.byteLength;
}

function normalizePath(path = '') {
  const parts = String(path).replaceAll('\\', '/').split('/').filter(Boolean);
  if (parts.some(part => part === '.' || part === '..')) throw new TypeError('Invalid storage path');
  return parts.join('/');
}

/**
 * In-memory implementation of the Forma storage contract:
 * list, read, atomic write, rename, delete, and stat.
 */
export class MemoryStorageAdapter {
  constructor({ beforeRename, onWriteStep, now = Date.now } = {}) {
    this.files = new Map();
    this.beforeRename = beforeRename;
    this.onWriteStep = onWriteStep;
    this.now = now;
    this._writeId = 0;
  }

  async list(path = '') {
    const prefix = normalizePath(path);
    const base = prefix ? `${prefix}/` : '';
    const children = new Set();
    for (const file of this.files.keys()) {
      if (!file.startsWith(base)) continue;
      const rest = file.slice(base.length);
      if (rest) children.add(rest.split('/')[0]);
    }
    return [...children].sort();
  }

  async read(path, { binary = false } = {}) {
    const key = normalizePath(path);
    if (!this.files.has(key)) throw new Error(`Storage file not found: ${key}`);
    const { data } = this.files.get(key);
    return binary && typeof data === 'string' ? new TextEncoder().encode(data) : copyData(data);
  }

  async write(path, data) {
    const target = normalizePath(path);
    if (!target) throw new TypeError('Storage path is required');
    const temp = `${target}.tmp-${++this._writeId}`;
    const stored = copyData(data);
    const context = { from: temp, to: target, adapter: this };
    if (this.onWriteStep) await this.onWriteStep('beforeWrite', context);
    this.files.set(temp, { data: stored, mtime: this.now() });
    if (this.onWriteStep) await this.onWriteStep('afterTempWrite', context);
    if (this.beforeRename) await this.beforeRename(context);
    if (this.onWriteStep) await this.onWriteStep('beforeRename', context);
    const result = await this.rename(temp, target);
    if (this.onWriteStep) await this.onWriteStep('afterRename', context);
    return result;
  }

  async rename(from, to) {
    const source = normalizePath(from), target = normalizePath(to);
    if (!this.files.has(source)) throw new Error(`Storage file not found: ${source}`);
    if (source !== target) {
      this.files.set(target, this.files.get(source));
      this.files.delete(source);
    }
    return this.stat(target);
  }

  async delete(path) {
    this.files.delete(normalizePath(path));
  }

  async stat(path) {
    const key = normalizePath(path);
    const entry = this.files.get(key);
    return entry ? { path: key, size: byteLength(entry.data), mtime: entry.mtime } : null;
  }
}

function filesystemError(error, code, webMessage) {
  return error?.code == null ? webMessage.test(error?.message ?? '') : error.code === code;
}

function missingFile(error) {
  return filesystemError(error, 'OS-PLUG-FILE-0008', /^(File|Folder|Entry) does not exist\.?$/);
}

function encodeBase64(data) {
  const bytes = data instanceof ArrayBuffer ? new Uint8Array(data)
    : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  const chunks = [];
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    chunks.push(String.fromCharCode(...bytes.subarray(offset, offset + 0x8000)));
  }
  return btoa(chunks.join(''));
}

/** Create a Directory.Data adapter from the official Capacitor Filesystem API. */
export function createCapacitorFilesystemAdapter({ Filesystem, Directory, Encoding } = {}) {
  if (!Filesystem || !Directory?.Data || !Encoding?.UTF8) {
    throw new TypeError('Filesystem, Directory.Data, and Encoding.UTF8 from @capacitor/filesystem are required');
  }
  const options = path => ({ path: normalizePath(path), directory: Directory.Data });
  const stat = async path => {
    const args = options(path);
    try {
      return { ...await Filesystem.stat(args), path: args.path };
    } catch (error) {
      if (missingFile(error)) return null;
      throw error;
    }
  };
  const rename = (from, to) => Filesystem.rename({ from, to, directory: Directory.Data, toDirectory: Directory.Data });
  const ensureParent = async path => {
    const slash = path.lastIndexOf('/');
    if (slash < 0) return;
    const parent = path.slice(0, slash);
    try {
      await Filesystem.mkdir({ ...options(parent), recursive: true });
    } catch (error) {
      if (!filesystemError(error, 'OS-PLUG-FILE-0010', /^Current directory does already exist\.$/) ||
          (await stat(parent))?.type !== 'directory') throw error;
    }
  };
  return {
    async list(path = '') {
      const key = normalizePath(path);
      try {
        const result = await Filesystem.readdir(options(key));
        return result.files.map(file => file.name).sort();
      } catch (error) {
        if (missingFile(error)) return [];
        throw error;
      }
    },
    async read(path, { binary = false } = {}) {
      const { data } = await Filesystem.readFile({ ...options(path), ...(binary ? {} : { encoding: Encoding.UTF8 }) });
      if (typeof data !== 'string') return binary ? new Uint8Array(await data.arrayBuffer()) : data.text();
      return binary ? Uint8Array.from(atob(data), character => character.charCodeAt(0)) : data;
    },
    async write(path, data) {
      const isText = typeof data === 'string';
      if (!isText && !(data instanceof ArrayBuffer) && !ArrayBuffer.isView(data)) {
        throw new TypeError('Storage data must be text or bytes');
      }
      const target = normalizePath(path);
      if (!target) throw new TypeError('Storage path is required');
      const temp = `${target}.tmp-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      try {
        await Filesystem.writeFile({ ...options(temp), recursive: true,
          ...(isText ? { data, encoding: Encoding.UTF8 } : { data: encodeBase64(data) }) });
        await rename(temp, target);
        return await stat(target);
      } catch (error) {
        try { await Filesystem.deleteFile(options(temp)); } catch {}
        throw error;
      }
    },
    async rename(from, to) {
      const source = normalizePath(from), target = normalizePath(to);
      if (!source || !target) throw new TypeError('Storage path is required');
      await ensureParent(target);
      await rename(source, target);
    },
    async delete(path) {
      try { await Filesystem.deleteFile(options(path)); }
      catch (error) { if (!missingFile(error)) throw error; }
    },
    stat,
  };
}

/**
 * Load the optional native plugin only when the host app has installed it.
 * In bundlers that need to resolve it at build time, pass an importer such as
 * `() => import('@capacitor/filesystem')`. This offline core has no dependency.
 */
export async function loadCapacitorFilesystemAdapter(importPlugin = importOptionalModule) {
  let plugin;
  try {
    plugin = await importPlugin('@capacitor/filesystem');
  } catch (error) {
    throw new Error('@capacitor/filesystem is not installed; add it in the native app before requesting this adapter',
      { cause: error });
  }
  return createCapacitorFilesystemAdapter(plugin);
}

function importOptionalModule(specifier) {
  return import(/* @vite-ignore */ specifier);
}
