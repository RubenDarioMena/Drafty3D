// The course map as data: levels made of chapters (a Watch lesson and its Your turn practice) with a
// checkpoint after every second chapter, and where a learner should go next. No DOM, so the unit tests
// can check it against the catalog.

export const LEVELS = [
  { module: 'basics', number: 1, short: 'Basics', title: 'Getting around & adding things',
    blurb: 'Look around the 3D Viewport, add shapes, then move, rotate, scale and copy them.' },
  { module: 'modeling', number: 2, short: 'Modeling', title: 'Modeling in Edit Mode',
    blurb: 'Change the shape itself: extrude, inset, loop cut, bevel and the knife.' },
  { module: 'modifiers', number: 3, short: 'Modifiers', title: 'Modifiers',
    blurb: 'Thickness, smoothing, mirror, array and boolean, all without touching the mesh.' },
  { module: 'sculpt', number: 4, short: 'Sculpting', title: 'Sculpting',
    blurb: 'Shape a mesh like clay: brushes, masks, remesh and fine wrinkles.' },
  { module: 'render', number: 5, short: 'Rendering', title: 'Materials, lights & rendering',
    blurb: 'Color and shine, lights, a camera, the final picture, and saving your work.' },
];

export const PASS = 0.8;
export const LEVEL_TEST_CARDS = 10;

export const lessonKey = lesson => `${lesson.module}/${lesson.example}`;

export function lessonDone(lesson, progress) {
  return Boolean(progress.lessons[lessonKey(lesson)]?.completed);
}

export function quizDone(quiz, progress) {
  return Boolean(progress.quizzes[quiz.id]);
}

/** Levels in course order, each with its chapters and checkpoints in reading order. */
export function buildCourse(catalog, quizzes) {
  return LEVELS.filter(level => catalog.lessons.some(lesson => lesson.module === level.module)).map(level => {
    const lessons = catalog.lessons.filter(lesson => lesson.module === level.module);
    const chapters = lessons.filter(lesson => lesson.mode === 'watch').map((watch, index) => ({
      number: `${level.number}.${index + 1}`,
      watch,
      practice: lessons.filter(lesson => lesson.variantOf === watch.example),
    }));
    const items = [];
    for (const chapter of chapters) {
      items.push({ type: 'chapter', chapter });
      for (const quiz of quizzes.filter(candidate => candidate.after === lessonKey(chapter.watch))) items.push({ type: 'quiz', quiz });
    }
    return { ...level, chapters, items, lessons, quizzes: quizzes.filter(quiz => quiz.module === level.module) };
  });
}

/** Lessons and checkpoints done out of all of them, for a level's bar. A known level counts as done. */
export function levelProgress(level, progress) {
  const total = level.lessons.length + level.quizzes.length;
  if (progress.levels[level.module]?.known) return { done: total, total, known: true };
  const done = level.lessons.filter(lesson => lessonDone(lesson, progress)).length
    + level.quizzes.filter(quiz => quizDone(quiz, progress)).length;
  return { done, total, known: false };
}

/** The first lesson or checkpoint of a level still to do, in course order. */
export function nextInLevel(level, progress) {
  for (const item of level.items) {
    if (item.type === 'quiz') {
      if (!quizDone(item.quiz, progress)) return item;
      continue;
    }
    for (const lesson of [item.chapter.watch, ...item.chapter.practice]) {
      if (!lessonDone(lesson, progress)) return { type: 'lesson', lesson, chapter: item.chapter };
    }
  }
  return null;
}

/**
 * Where "Continue" goes: the lesson opened last if it is unfinished, otherwise the first thing still to
 * do in the first level that is not known. Null when everything is done.
 */
export function continueTarget(course, progress) {
  if (progress.last) {
    for (const level of course) {
      for (const chapter of level.chapters) {
        const lesson = [chapter.watch, ...chapter.practice].find(candidate => lessonKey(candidate) === progress.last);
        if (lesson && !lessonDone(lesson, progress) && !progress.levels[level.module]?.known) return { type: 'lesson', lesson, chapter, level };
      }
    }
  }
  for (const level of course) {
    if (progress.levels[level.module]?.known) continue;
    const next = nextInLevel(level, progress);
    if (next) return { ...next, level };
  }
  return null;
}

/** Nothing opened, practiced or tested yet: the map offers to find the right level. */
export function isNewLearner(progress) {
  return !progress.last && !Object.keys(progress.lessons).length && !Object.keys(progress.quizzes).length
    && !Object.keys(progress.levels).length;
}

/** A level test: cards from every checkpoint of the level, shuffled, at most LEVEL_TEST_CARDS. */
export function levelTestCards(level, random = Math.random) {
  const cards = level.quizzes.flatMap(quiz => quiz.cards);
  for (let i = cards.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [cards[i], cards[j]] = [cards[j], cards[i]];
  }
  return cards.slice(0, LEVEL_TEST_CARDS);
}

export const passed = (score, total) => total > 0 && score / total >= PASS;
