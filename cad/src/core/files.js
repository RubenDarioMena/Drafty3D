// Keeping and sharing designs on the device. Web: IndexedDB and a download. Inside the Android app
// (Capacitor): the app's Documents folder through @capacitor/filesystem, already a dependency.
const DB = 'flashcraft-cad';
const STORE = 'designs';

function openDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function tx(mode, run) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const result = run(t.objectStore(STORE));
    t.oncomplete = () => resolve(result.result);
    t.onerror = () => reject(t.error);
  });
}

/** Autosave slot: the design JSON as the engine's saveDesign() writes it. */
export const autosave = {
  write: json => tx('readwrite', store => store.put({ json, savedAt: Date.now() }, 'autosave')),
  read: async () => (await tx('readonly', store => store.get('autosave')))?.json ?? null,
  clear: () => tx('readwrite', store => store.delete('autosave')),
};

const MIME = { stl: 'model/stl', step: 'model/step', stp: 'model/step', json: 'application/json', '3mf': 'model/3mf', obj: 'model/obj' };

/** Hand a file to the person: saved to Documents in the app, downloaded in a browser. */
export async function shareFile(name, bytes) {
  const capacitor = globalThis.Capacitor;
  if (capacitor?.isNativePlatform?.()) {
    const { Filesystem, Directory } = await import('@capacitor/filesystem');
    const data = typeof bytes === 'string' ? btoa(unescape(encodeURIComponent(bytes))) : toBase64(bytes);
    const { uri } = await Filesystem.writeFile({ path: `FlashCraft/${name}`, data, directory: Directory.Documents, recursive: true });
    return { saved: uri };
  }
  const extension = name.split('.').pop().toLowerCase();
  const blob = new Blob([bytes], { type: MIME[extension] ?? 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  const link = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return { downloaded: name };
}

function toBase64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}
