// Progress lives only on this device; storage can be unavailable (private mode), so every access is guarded.
// { lessons: { key: {...} }, quizzes: { id: { best, total, last } }, levels: { module: { known, score, total } }, last }
const KEY = 'drafty3d.learn.v1';

function read() {
  try {
    const data = JSON.parse(localStorage.getItem(KEY)) || {};
    return { lessons: {}, quizzes: {}, levels: {}, ...data };
  } catch {
    return { lessons: {}, quizzes: {}, levels: {} };
  }
}

function write(data) {
  try {
    localStorage.setItem(KEY, JSON.stringify(data));
  } catch {}
}

/** Everything saved, for the course map (one read per render). */
export function allProgress() {
  return read();
}

export function lessonProgress(key) {
  return read().lessons[key] || {};
}

export function saveLessonProgress(key, patch) {
  const data = read();
  data.lessons[key] = { ...data.lessons[key], ...patch };
  write(data);
}

/** The lesson opened last: the course map offers to continue it. */
export function saveLastLesson(key) {
  const data = read();
  data.last = key;
  write(data);
}

/** A checkpoint keeps its best score. */
export function saveQuizResult(id, score, total) {
  const data = read();
  const previous = data.quizzes[id];
  data.quizzes[id] = { best: Math.max(score, previous?.best ?? 0), total, last: score };
  write(data);
}

/** A level test passed marks the level as known, so the course map starts after it. */
export function saveLevelResult(module, score, total, known) {
  const data = read();
  const previous = data.levels[module];
  data.levels[module] = { known: known || Boolean(previous?.known), score, total };
  write(data);
}

export function forgetLevel(module) {
  const data = read();
  delete data.levels[module];
  write(data);
}
