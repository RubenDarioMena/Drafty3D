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
  constructor({ beforeRename } = {}) {
    this.files = new Map();
    this.beforeRename = beforeRename;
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

  async read(path) {
    const key = normalizePath(path);
    if (!this.files.has(key)) throw new Error(`Storage file not found: ${key}`);
    return copyData(this.files.get(key).data);
  }

  async write(path, data) {
    const target = normalizePath(path);
    if (!target) throw new TypeError('Storage path is required');
    const temp = `${target}.tmp-${++this._writeId}`;
    const stored = copyData(data);
    this.files.set(temp, { data: stored, mtime: Date.now() });
    await this.beforeRename?.({ from: temp, to: target, adapter: this });
    await this.rename(temp, target);
    return this.stat(target);
  }

  async rename(from, to) {
    const source = normalizePath(from), target = normalizePath(to);
    if (!this.files.has(source)) throw new Error(`Storage file not found: ${source}`);
    const entry = this.files.get(source);
    this.files.set(target, entry);
    this.files.delete(source);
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

function missingFile(error) {
  return /not found|does not exist|no such file|doesn't exist/i.test(String(error?.message ?? error));
}

/** Create a Directory.Data adapter from the official Capacitor Filesystem API. */
export function createCapacitorFilesystemAdapter({ Filesystem, Directory, Encoding } = {}) {
  if (!Filesystem || !Directory?.Data) {
    throw new TypeError('Filesystem and Directory.Data from @capacitor/filesystem are required');
  }
  const options = path => ({ path: normalizePath(path), directory: Directory.Data });
  const ensureParent = async path => {
    const key = normalizePath(path), slash = key.lastIndexOf('/');
    if (slash < 0) return;
    await Filesystem.mkdir({ path: key.slice(0, slash), directory: Directory.Data, recursive: true });
  };
  return {
    async list(path = '') {
      const key = normalizePath(path);
      try {
        const result = await Filesystem.readdir(options(key));
        return (result.files ?? []).map(file => typeof file === 'string' ? file : file.name).sort();
      } catch (error) {
        if (missingFile(error)) return [];
        throw error;
      }
    },
    async read(path) {
      const result = await Filesystem.readFile({ ...options(path), ...(Encoding?.UTF8 ? { encoding: Encoding.UTF8 } : {}) });
      return result.data;
    },
    async write(path, data) {
      if (typeof data !== 'string') throw new TypeError('Capacitor project storage expects UTF-8 text');
      const target = normalizePath(path);
      await ensureParent(target);
      const temp = `${target}.tmp-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      try {
        await Filesystem.writeFile({ ...options(temp), data, recursive: true,
          ...(Encoding?.UTF8 ? { encoding: Encoding.UTF8 } : {}) });
        await Filesystem.rename({ from: temp, to: target, directory: Directory.Data });
        return await this.stat(target);
      } catch (error) {
        try { await Filesystem.deleteFile(options(temp)); } catch {}
        throw error;
      }
    },
    async rename(from, to) {
      const target = normalizePath(to);
      await ensureParent(target);
      return Filesystem.rename({ from: normalizePath(from), to: target, directory: Directory.Data });
    },
    async delete(path) {
      try { await Filesystem.deleteFile(options(path)); }
      catch (error) { if (!missingFile(error)) throw error; }
    },
    async stat(path) {
      try {
        const result = await Filesystem.stat(options(path));
        return { ...result, path: normalizePath(path) };
      } catch (error) {
        if (missingFile(error)) return null;
        throw error;
      }
    },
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
