// Builds learn/public/examples/quizzes.json from quizzes.mjs: every answer that names a recorded step
// is read from that step (Blender's menu path, label and shortcut), and every card must point at a
// lesson and a step that exist, so a re-recorded lesson that drops a step fails here, not in the app.
//
// A card may set `label` to word a field's answer with its place (World tab ▸ Color).
//
//   node learn/pipeline/build-quizzes.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { QUIZZES } from './quizzes.mjs';

const EXAMPLES = fileURLToPath(new URL('../public/examples/', import.meta.url));
const readJson = path => JSON.parse(readFileSync(join(EXAMPLES, path), 'utf8'));

/** id → label for everything Blender's UI data and the lessons name (menus, tabs, brushes, fields). */
function labelIndex(...sources) {
  const labels = {};
  const walk = node => {
    if (Array.isArray(node)) return node.forEach(walk);
    if (!node || typeof node !== 'object') return;
    const label = node.label ?? node.name;
    if (typeof node.id === 'string' && typeof label === 'string' && !(node.id in labels)) labels[node.id] = label;
    Object.values(node).forEach(walk);
  };
  sources.forEach(walk);
  return labels;
}

export function buildQuizzes() {
  const catalog = readJson('index.json');
  const ui = readJson('blender-ui.json');
  const lessons = new Map(catalog.lessons.map(lesson => [`${lesson.module}/${lesson.example}`, lesson]));
  const timelines = new Map();
  const timeline = key => {
    if (!timelines.has(key)) timelines.set(key, readJson(lessons.get(key).timeline));
    return timelines.get(key);
  };
  const quizzes = QUIZZES.map(quiz => {
    const after = lessons.get(quiz.after);
    if (!after || after.mode !== 'watch') throw new Error(`${quiz.id}: ${quiz.after} is not a Watch lesson`);
    const cards = quiz.cards.map((card, index) => {
      const where = `${quiz.id} card ${index + 1}`;
      const lesson = lessons.get(card.lesson);
      if (!lesson) throw new Error(`${where}: no lesson ${card.lesson}`);
      if (lesson.module !== after.module) throw new Error(`${where}: ${card.lesson} is not in ${after.module}`);
      let answer;
      if (card.a) answer = { text: card.a };
      else {
        const recorded = timeline(card.lesson);
        const step = recorded.steps.find(candidate => candidate.id === card.step);
        if (!step) throw new Error(`${where}: ${card.lesson} has no step ${card.step}`);
        const labels = labelIndex(ui, recorded);
        const label = id => {
          if (!labels[id]) throw new Error(`${where}: no label for ${id}`);
          return labels[id];
        };
        // A step with no label of its own (the Knife's Enter) is answered by its shortcut alone.
        answer = step.path ? { path: step.path.map(label) } : step.shortcut && !labels[step.id] ? {} : { label: label(step.id) };
        // `label` words the answer better than the bare field (Symmetry ▸ X); the step still has to exist.
        if (card.label) answer = { label: card.label };
        // Shift A opens the Add Modifier menu; it is not the answer to "which modifier".
        if (step.shortcut && step.action !== 'add_modifier') Object.assign(answer, { keys: step.shortcut.keys, context: step.shortcut.context });
      }
      return { q: card.q, answer, ...(card.note ? { note: card.note } : {}), lesson: card.lesson, lessonTitle: lesson.title };
    });
    return { id: quiz.id, module: after.module, after: quiz.after, title: quiz.title, cards };
  });
  const ids = quizzes.map(quiz => quiz.id);
  if (new Set(ids).size !== ids.length) throw new Error('quiz ids repeat');
  return { quizzes };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const data = buildQuizzes();
  writeFileSync(join(EXAMPLES, 'quizzes.json'), `${JSON.stringify(data, null, 1)}\n`);
  console.log(`${data.quizzes.length} checkpoints, ${data.quizzes.reduce((n, quiz) => n + quiz.cards.length, 0)} cards`);
}
