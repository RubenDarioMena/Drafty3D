// Browser storage for the Forma library: the in-memory adapter, mirrored to localStorage so a
// project survives a reload. Projects are small (a level 1 scene is a few KB). If the browser
// refuses to store (private mode, quota), the library keeps working in memory.
import { MemoryStorageAdapter } from '../forma/index.js';

const PREFIX = 'forma.fs:';

const encode = data => {
  if (typeof data === 'string') return JSON.stringify({ t: data });
  const bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  let text = '';
  for (let offset = 0; offset < bytes.length; offset += 0x8000) text += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  return JSON.stringify({ b: btoa(text) });
};
const decode = value => {
  const parsed = JSON.parse(value);
  if ('t' in parsed) return parsed.t;
  return Uint8Array.from(atob(parsed.b), char => char.charCodeAt(0));
};

export class LocalStorageAdapter extends MemoryStorageAdapter {
  constructor(store = globalThis.localStorage) {
    super();
    this.store = store;
    this.persistent = true;
    for (let index = 0; index < store.length; index++) {
      const key = store.key(index);
      if (!key?.startsWith(PREFIX)) continue;
      try { this.files.set(key.slice(PREFIX.length), { data: decode(store.getItem(key)), mtime: Date.now() }); } catch { /* skip a damaged entry */ }
    }
  }

  async rename(from, to) {
    const result = await super.rename(from, to);
    this.forget(from);
    this.keep(result.path);
    return result;
  }

  async delete(path) {
    await super.delete(path);
    this.forget(path);
  }

  keep(path) {
    try { this.store.setItem(PREFIX + path, encode(this.files.get(path).data)); } catch { this.persistent = false; }
  }

  forget(path) {
    try { this.store.removeItem(PREFIX + String(path).replaceAll('\\', '/').split('/').filter(Boolean).join('/')); } catch { /* nothing stored */ }
  }
}

/** The adapter to use in a browser: localStorage when it works, memory otherwise. */
export function webStorage() {
  try {
    const probe = `${PREFIX}probe`;
    localStorage.setItem(probe, '1');
    localStorage.removeItem(probe);
    return new LocalStorageAdapter();
  } catch {
    return null;
  }
}
