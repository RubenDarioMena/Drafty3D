// The course map: a "Continue" card, a rail to jump between levels, and each level as a section that
// opens to its chapters (Watch + Your turn) with a checkpoint after every second chapter. A level test
// lets someone who already knows a level skip it.
import { buildCourse, continueTarget, isNewLearner, lessonKey, levelProgress, LEVEL_TEST_CARDS, nextInLevel } from './course.js';
import { tallyText } from './coach/pointer.js';
import { allProgress } from './progress.js';
import { skillMap } from './skills.js';

const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

const link = (href, className, text) => {
  const node = el('a', className, text);
  node.href = href;
  return node;
};

const lessonHref = lesson => `#/lesson/${lessonKey(lesson)}`;
const quizHref = quiz => `#/quiz/${quiz.id}`;

function lessonStatus(lesson, progress) {
  const saved = progress.lessons[lessonKey(lesson)] ?? {};
  if (lesson.mode === 'watch') {
    if (saved.completed) return { text: 'Watched ✓', done: true };
    return { text: saved.lastStep >= 0 ? `Paused at step ${saved.lastStep + 1}` : 'Not started', started: saved.lastStep >= 0 };
  }
  if (saved.completed) {
    // How each step was solved: on your own, with a hint, or shown (Level 1's hint ladder).
    const detail = saved.levels?.some(level => level) ? ` · ${tallyText(saved.levels)}` : saved.helps ? ` · ${saved.helps} with help` : '';
    return { text: `Done ✓${detail}`, done: true };
  }
  return { text: saved.solved ? `Step ${saved.solved + 1} next` : 'Not started', started: Boolean(saved.solved) };
}

function bar(done, total, label) {
  const node = el('div', 'meter');
  node.setAttribute('role', 'progressbar');
  node.setAttribute('aria-valuemin', '0');
  node.setAttribute('aria-valuemax', String(total));
  node.setAttribute('aria-valuenow', String(done));
  node.setAttribute('aria-label', label);
  const fill = el('span');
  fill.style.width = `${total ? Math.round((done / total) * 100) : 0}%`;
  node.append(fill);
  return node;
}

export class CourseMap {
  constructor(root, catalog, quizzes) {
    this.root = root;
    this.course = buildCourse(catalog, quizzes);
    this.open = null;
  }

  /** Re-draws from storage; `focus` is a module to open and scroll to (from #/level/<module>). */
  render(focus) {
    const progress = allProgress();
    const target = continueTarget(this.course, progress);
    if (focus) this.open = focus;
    this.open ??= target?.level.module ?? this.course[0]?.module;
    this.root.replaceChildren(this.continueCard(target, progress), this.rail(progress), ...this.course.map(level => this.level(level, progress)));
    if (focus) this.root.querySelector(`.level[data-module="${focus}"]`)?.scrollIntoView({ block: 'start' });
  }

  continueCard(target, progress) {
    const card = el('section', 'continue');
    card.setAttribute('aria-label', 'Continue');
    const fresh = isNewLearner(progress);
    if (!target) {
      card.append(el('p', 'eyebrow', 'Course complete'), el('h2', '', 'You finished every level.'),
        el('p', 'continue-meta', 'Open any chapter to watch or practice it again, or retake a checkpoint.'));
      return card;
    }
    const { level } = target;
    if (target.type === 'quiz') {
      card.append(el('p', 'eyebrow', `Level ${level.number} · Checkpoint`), el('h2', '', target.quiz.title),
        el('p', 'continue-meta', `${target.quiz.cards.length} flashcards on what you just learned`),
        link(quizHref(target.quiz), 'primary big', 'Start checkpoint'));
      return card;
    }
    const { lesson, chapter } = target;
    const status = lessonStatus(lesson, progress);
    const kind = lesson.mode === 'watch' ? 'Watch' : 'Your turn';
    card.append(el('p', 'eyebrow', fresh ? 'Start here' : `Level ${level.number} · Chapter ${chapter.number}`),
      el('h2', '', lesson.title),
      el('p', 'continue-meta', fresh ? `Level 1 · ${level.title}` : `${kind} · ${status.text}`),
      link(lessonHref(lesson), 'primary big', fresh ? 'Start the course' : status.started ? 'Continue' : kind === 'Watch' ? 'Watch next' : 'Practice next'));
    if (fresh) {
      const hint = el('p', 'continue-hint');
      hint.append('Used Blender before? Each level has a short test: pass it and the course starts after that level. ');
      const jump = el('button', 'link-button', 'Find your level');
      jump.type = 'button';
      jump.addEventListener('click', () => this.root.querySelector('.rail')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
      hint.append(jump);
      card.append(hint);
    }
    return card;
  }

  /** One button per level: number, short name, progress. Opens that level and scrolls to it. */
  rail(progress) {
    const nav = el('nav', 'rail');
    nav.setAttribute('aria-label', 'Levels');
    for (const level of this.course) {
      const { done, total, known } = levelProgress(level, progress);
      const button = el('button', 'rail-level');
      button.type = 'button';
      button.dataset.module = level.module;
      button.setAttribute('aria-current', String(this.open === level.module));
      button.classList.toggle('complete', done === total);
      const number = el('span', 'rail-number', done === total ? '✓' : String(level.number));
      const text = el('span', 'rail-text');
      text.append(el('span', 'rail-name', level.short), el('span', 'rail-count', known ? 'Known' : `${done}/${total}`));
      button.append(number, text, bar(done, total, `Level ${level.number} progress`));
      button.addEventListener('click', () => {
        this.open = level.module;
        location.hash = `#/level/${level.module}`;
      });
      nav.append(button);
    }
    return nav;
  }

  level(level, progress) {
    const { done, total, known } = levelProgress(level, progress);
    const section = el('details', 'level module');
    section.dataset.module = level.module;
    section.id = `level-${level.module}`;
    section.open = this.open === level.module;
    section.addEventListener('toggle', () => {
      if (section.open) this.open = level.module;
    });
    const summary = el('summary', 'level-head');
    const badge = el('span', 'level-number', String(level.number));
    badge.setAttribute('aria-label', `Level ${level.number}`);
    const heading = el('span', 'level-heading');
    const title = el('h2', '', level.title);
    title.id = `module-${level.module}`;
    heading.append(title);
    const count = el('span', 'level-count', known ? 'Known ✓' : `${done}/${total}`);
    summary.append(badge, heading, count);
    section.append(summary);

    const body = el('div', 'level-body');
    body.append(bar(done, total, `Level ${level.number} progress`), el('p', 'level-blurb', level.blurb));
    const actions = el('div', 'level-actions');
    const next = nextInLevel(level, progress);
    if (next) {
      const href = next.type === 'quiz' ? quizHref(next.quiz) : lessonHref(next.lesson);
      const started = done > 0 && !known;
      actions.append(link(href, 'primary', started ? 'Continue level' : 'Start here'));
    }
    const test = link(`#/test/${level.module}`, known ? 'soft' : 'secondary', known ? 'Retake level test' : 'Test out');
    test.title = `${LEVEL_TEST_CARDS} flashcards; pass with 8 to mark this level as known`;
    actions.append(test);
    body.append(actions);
    if (known) body.append(el('p', 'level-known', 'You tested out of this level. Its chapters stay open to watch or practice.'));

    if (level.module === 'basics') body.append(this.skills(progress));
    const list = el('ol', 'chapters');
    for (const item of level.items) list.append(item.type === 'chapter' ? this.chapter(item.chapter, progress) : this.checkpoint(item.quiz, progress));
    if (level.module === 'basics') list.append(...this.practiceExtras(progress));
    body.append(list);
    section.append(body);
    return section;
  }

  chapter(chapter, progress) {
    const row = el('li', 'chapter');
    const lessons = [chapter.watch, ...chapter.practice];
    const complete = lessons.every(lesson => progress.lessons[lessonKey(lesson)]?.completed);
    row.classList.toggle('complete', complete);
    const head = el('div', 'chapter-head');
    head.append(el('span', 'chapter-number', complete ? '✓' : chapter.number), el('h3', '', chapter.watch.title));
    const steps = el('div', 'chapter-lessons');
    for (const lesson of lessons) {
      const status = lessonStatus(lesson, progress);
      const button = link(lessonHref(lesson), `lesson-link ${lesson.mode}`);
      button.dataset.lesson = lessonKey(lesson);
      button.classList.toggle('done', Boolean(status.done));
      button.append(el('span', 'lesson-kind', lesson.mode === 'watch' ? '▶ Watch' : '✋ Your turn'), el('span', 'lesson-status', status.text));
      button.setAttribute('aria-label', `${lesson.title}: ${lesson.mode === 'watch' ? 'Watch' : 'Your turn'}, ${status.text}`);
      button.title = lesson.title;
      steps.append(button);
    }
    row.append(head, steps);
    return row;
  }

  /** Level 1's skills, from what was done on this device, each with the best next lesson. */
  skills(progress) {
    const panel = el('section', 'skill-map');
    panel.setAttribute('aria-label', 'Your level 1 skills');
    const list = el('ul');
    for (const skill of skillMap(key => progress.lessons[key] ?? {})) {
      const row = el('li');
      row.dataset.skill = skill.id;
      row.dataset.state = skill.state;
      row.append(el('span', 'skill-name', skill.label), el('span', 'skill-state', skill.text));
      if (skill.next) row.append(link(skill.next.href, '', skill.next.label));
      list.append(row);
    }
    panel.append(el('h3', '', 'Your skills'), list);
    return panel;
  }

  /** After Level 1's chapters: the free build (any order, judged on the result) and the menus-and-keys drill. */
  practiceExtras(progress) {
    const bench = progress.lessons['basics/free-bench'] ?? {};
    const drill = progress.lessons['basics/drill'] ?? {};
    const rows = [
      { kind: 'build', title: 'Free build: a park bench', meta: `Build it your way · ${bench.completed ? 'Done ✓' : 'Not started'}`,
        href: 'forma.html?challenge=bench', action: bench.completed ? 'Open' : 'Build', done: bench.completed },
      { kind: 'drill', title: 'Where is it?', meta: `Menus and keys from memory · ${drill.best != null ? `Best: ${drill.best} of 8` : 'Not started'}`,
        href: '#/drill/basics', action: 'Drill', done: drill.best >= 6 },
      { kind: 'workspace', title: 'Forma workspace', meta: 'Model anything you like, with Blender\'s keys and mouse',
        href: 'forma.html', action: 'Open', done: false },
    ];
    return rows.map(item => {
      const row = el('li', `practice-extra ${item.kind}-card-home`);
      row.classList.toggle('complete', Boolean(item.done));
      const icon = el('span', 'checkpoint-icon', item.done ? '✓' : { build: '⬚', workspace: '◇' }[item.kind] ?? '?');
      icon.setAttribute('aria-hidden', 'true');
      const text = el('div', 'checkpoint-text');
      text.append(el('h3', '', item.title), el('p', '', item.meta));
      const open = link(item.href, item.done ? 'soft' : 'secondary', item.action);
      open.setAttribute('role', 'button');
      row.append(icon, text, open);
      return row;
    });
  }

  checkpoint(quiz, progress) {
    const row = el('li', 'checkpoint');
    const result = progress.quizzes[quiz.id];
    row.classList.toggle('complete', Boolean(result));
    const icon = el('span', 'checkpoint-icon', result ? '✓' : '◆');
    icon.setAttribute('aria-hidden', 'true');
    const text = el('div', 'checkpoint-text');
    text.append(el('h3', '', quiz.title),
      el('p', '', result ? `Best ${result.best}/${result.total} · ${quiz.cards.length} flashcards` : `${quiz.cards.length} flashcards`));
    row.append(icon, text, link(quizHref(quiz), result ? 'soft' : 'secondary', result ? 'Retake' : 'Start'));
    return row;
  }
}
