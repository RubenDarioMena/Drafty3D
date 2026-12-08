// Which lessons run on the Forma engine inside the Blender-like UI (learn/forma-blender.html).
// Levels 1–3 (basics, modeling, modifiers) are replayed live; Level 4 (sculpt) and Level 5 (render)
// stay on the prerecorded player until Forma has Sculpt Mode and a renderer (docs/learn/ROADMAP.md).

export const FORMA_MODULES = ['basics', 'modeling', 'modifiers'];

export const isFormaLesson = lesson => FORMA_MODULES.includes(lesson?.module);

/** Address of a lesson in the Blender-like UI. */
export const formaLessonHref = (lesson, base = '') =>
  `${base}forma-blender.html#/lesson/${encodeURIComponent(lesson.module)}/${encodeURIComponent(lesson.example)}`;

/** `#/lesson/<module>/<example>` → { module, example }, or null. */
export function parseLessonHash(hash = '') {
  const match = /^#\/lesson\/([^/]+)\/([^/?#]+)/.exec(hash);
  return match ? { module: decodeURIComponent(match[1]), example: decodeURIComponent(match[2]) } : null;
}

/** The desktop course opens Forma lessons in the Blender-like UI; phones keep the adapted player. */
export function prefersBlenderUI({ width = 0, coarse = false } = {}) {
  return width >= 1024 && !coarse;
}
