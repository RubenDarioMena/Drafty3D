import { loadLibraryProject, UnsupportedProjectVersionError } from '../io/project.js';

const journalFormat = 'forma-recovery';

export function timeValue(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  return typeof value === 'string' ? Date.parse(value) || 0 : 0;
}

async function readOptional(storage, path) {
  const info = await storage.stat(path);
  return info ? { text: await storage.read(path), mtime: info.mtime } : null;
}

function decodeProject(text, mtime) {
  if (text === null) return { record: null };
  try {
    return { record: { ...loadLibraryProject(text), text, mtime } };
  } catch (error) {
    return { record: null, error };
  }
}

function decodeJournal(file) {
  if (!file) return {};
  const { text, mtime } = file;
  let journal;
  try { journal = JSON.parse(text); } catch { return {}; }
  if (journal?.format === journalFormat && journal.version === 1) {
    return {
      lastGood: decodeProject(journal.lastGood ?? null, mtime).record,
      pending: decodeProject(journal.pending ?? null, mtime).record,
    };
  }
  return { legacy: decodeProject(text, mtime).record };
}

export async function readProjectState(storage, path, journalPath) {
  const file = await readOptional(storage, path);
  const primary = decodeProject(file?.text ?? null, file?.mtime);
  if (primary.error instanceof UnsupportedProjectVersionError) throw primary.error;
  const journal = decodeJournal(await readOptional(storage, journalPath));
  const committed = primary.record ?? journal.lastGood ?? null;
  let pending = journal.pending ?? null;
  if (pending?.text === committed?.text) pending = null;
  if (primary.record && journal.legacy &&
      timeValue(journal.legacy.metadata.modified) > timeValue(primary.record.metadata.modified)) {
    pending = journal.legacy;
  }
  return { committed, pending, primaryError: primary.error };
}

export async function writeProjectState({ storage, path, journalPath, lastGood = null, next,
  staged = next, pending = null, write = task => task() }) {
  const journal = (lastGood, pending) => JSON.stringify({ format: journalFormat, version: 1, lastGood, pending });
  await write(() => storage.write(journalPath, journal(lastGood, staged)));
  // Reaching the atomic rename of the project file commits the staged design.
  await write(() => storage.write(path, next));
  await write(() => storage.write(journalPath, journal(next, pending)));
}
