import { Cursor } from './cursor.js';
import { DualEditor } from './dual-editor.js';
import { LessonBar } from './lesson-bar.js';
import { Narrator } from './narrator.js';
import { AddModifierMenu, HeaderMenu, ModeMenu } from './menu.js';
import { PropertiesEditor } from './panel.js';
import { CourseMap } from './home.js';
import { saveLastLesson, saveLevelResult, saveQuizResult } from './progress.js';
import { LEVELS, buildCourse, levelTestCards, passed } from './course.js';
import { Quiz } from './quiz.js';
import { RenderEditor } from './render-editor.js';
import { RenderLook, loadMaterialGeometries } from './render-view.js';
import { SceneEditor } from './scene-editor.js';
import { Keys } from './scene-view.js';
import { SculptEditor } from './sculpt-editor.js';
import { isRenderLesson, isSceneLesson } from './state.js';
import { formaLessonHref, isFormaLesson, prefersBlenderUI } from './forma-course/lessons.js';
import { Viewer, createLoader, loadGeometries, loadSceneGeometries } from './viewer.js';
import { WatchMode } from './watch.js';
import { YourTurnMode } from './yourturn.js';

const examples = new URL('./examples/', document.baseURI);
const fetchJson = async path => {
  const response = await fetch(new URL(path, examples));
  if (!response.ok) throw new Error(`${path}: ${response.status}`);
  return response.json();
};

const [catalog, ui, { quizzes }] = await Promise.all([fetchJson('index.json'), fetchJson('blender-ui.json'), fetchJson('quizzes.json')]);
const home = document.getElementById('home');
const lessonView = document.getElementById('lesson');
const quizView = document.getElementById('quiz');
const courseMap = new CourseMap(document.getElementById('modules'), catalog, quizzes);
const course = buildCourse(catalog, quizzes);
const title = document.getElementById('lesson-title');
const editors = {
  modifiers: new PropertiesEditor(document.getElementById('tabs'), document.getElementById('panel'), ui),
  sculpt: new SculptEditor(document.getElementById('sculpt-tools'), ui),
};
// Levels 1 and 2 share one editor: the 3D Viewport header, Adjust Last Operation and the Outliner.
editors.basics = editors.modeling = new SceneEditor(document.getElementById('scene-tools'), ui);
// Level 5 uses the same place, with the top bar, shading buttons and the Properties editor Blender drew.
if (ui.render) editors.render = new RenderEditor(document.getElementById('scene-tools'), document.getElementById('render-layer'), ui);
const dualEditor = new DualEditor(editors.modifiers, editors.sculpt, lessonView);
const menu = new AddModifierMenu(document.getElementById('menu-layer'), ui);
const modeMenu = new ModeMenu(document.getElementById('menu-layer'), ui);
const headerMenu = new HeaderMenu(document.getElementById('menu-layer'), ui);
const keys = new Keys();
const cursor = new Cursor(document.getElementById('cursor'));
const narrator = new Narrator(document.getElementById('voice'));
const bar = new LessonBar(narrator);
const loader = createLoader();
const toastNode = document.getElementById('toast');
let viewer;
let mode;
let toastTimer;

// Inside the Android app there is no Drafty3D site to go back to.
const native = Boolean(window.Capacitor?.isNativePlatform?.());
document.getElementById('workspace-link').hidden = native;

// On a desktop browser, Levels 1 to 3 run on the Forma engine inside the Blender-style workspace
// (forma-blender.html). ?player=simple keeps this player; ?player=blender goes back to the default.
const PLAYER_KEY = 'drafty3d.learn.player';
const storage = {
  get: () => { try { return localStorage.getItem(PLAYER_KEY); } catch { return null; } },
  set: value => { try { value ? localStorage.setItem(PLAYER_KEY, value) : localStorage.removeItem(PLAYER_KEY); } catch { /* private mode */ } },
};
const requested = new URLSearchParams(location.search).get('player');
if (requested) {
  storage.set(requested === 'simple' ? 'simple' : null);
  history.replaceState(null, '', location.pathname + location.hash);
}
const playerSwitch = document.getElementById('player-switch');
playerSwitch.addEventListener('click', () => storage.set(null));
const desktop = () => !native && prefersBlenderUI({ width: innerWidth, coarse: matchMedia('(pointer: coarse)').matches });
const opensInBlenderUI = lesson => isFormaLesson(lesson) && storage.get() !== 'simple' && desktop();
const about = document.getElementById('about');
document.getElementById('about-open').addEventListener('click', () => about.showModal());

function toast(message) {
  toastNode.textContent = message;
  toastNode.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toastNode.hidden = true; }, 1400);
}

const keyOf = lesson => `${lesson.module}/${lesson.example}`;

async function openLesson(key) {
  const lesson = catalog.lessons.find(candidate => keyOf(candidate) === key);
  if (!lesson) {
    location.hash = '#/';
    return;
  }
  if (opensInBlenderUI(lesson)) {
    location.replace(formaLessonHref(lesson));
    return;
  }
  playerSwitch.hidden = !isFormaLesson(lesson) || !desktop();
  playerSwitch.href = formaLessonHref(lesson);
  const timeline = await fetchJson(lesson.timeline);
  const folder = new URL(lesson.timeline.replace(/[^/]+$/, ''), examples);
  const names = [timeline.initial.mesh, ...timeline.steps.map(step => step.mesh).filter(Boolean)];
  const rendering = isRenderLesson(timeline);
  const load = rendering ? loadMaterialGeometries : isSceneLesson(timeline) ? loadSceneGeometries : loadGeometries;
  const geometries = await load(loader, folder, names);
  saveLastLesson(key);
  home.hidden = true;
  quizView.hidden = true;
  lessonView.hidden = false;
  title.textContent = lesson.title;
  document.getElementById('object-name').textContent = timeline.object ?? timeline.initial.scene?.active ?? '';
  document.getElementById('viewport-mode').textContent = 'Object Mode';
  // Sculpt lessons swap the Properties editor for the 3D Viewport's tool header and brush shelf.
  lessonView.dataset.module = timeline.module;
  viewer ??= new Viewer(document.getElementById('viewport-canvas'));
  viewer.setHelpers(timeline.helpers ?? []);
  // Level 5 draws Material Preview with Blender's studio light and Rendered with the scene's lights.
  if (rendering) {
    viewer.renderLook ??= new RenderLook(viewer);
    viewer.renderLook.loadStudio(new URL('render/material-preview.hdr', examples).href);
  } else viewer.renderLook?.reset();
  headerMenu.ui = rendering ? ui.render : ui.view3d;
  document.getElementById('render-layer').replaceChildren();
  // Sculpt lessons with modifier steps (Multires) use both editors.
  const editor = timeline.module === 'sculpt' && timeline.steps.some(step => step.modifier)
    ? dualEditor : editors[timeline.module] ?? editors.modifiers;
  // The objects an Object field may point at: the lesson's helpers, as Blender would list them.
  editor.objects = (timeline.helpers ?? []).map(helper => helper.name);
  editor.openList = null;
  editor.renaming = null;
  editor.folder = folder;
  editor.renderClosed = null;
  const context = { timeline, ui, viewer, editor, menu, modeMenu, headerMenu, keys, cursor, bar, narrator, geometries, key, toast };
  mode = timeline.mode === 'watch' ? new WatchMode(context) : new YourTurnMode(context);
  mode.start();
}

const levelOf = module => course.find(level => level.module === module);

/** A checkpoint (#/quiz/<id>) or a level test (#/test/<module>). */
function openQuiz(kind, id) {
  let deck;
  if (kind === 'quiz') {
    const quiz = quizzes.find(candidate => candidate.id === id);
    if (!quiz) return false;
    const level = levelOf(quiz.module);
    const at = level.items.findIndex(item => item.quiz === quiz);
    const next = level.items.slice(at + 1).find(item => item.type === 'chapter');
    const nextLevel = course[course.indexOf(level) + 1];
    deck = {
      eyebrow: `Level ${level.number} · Checkpoint`, title: quiz.title, cards: quiz.cards, back: `#/level/${level.module}`,
      onFinish: (score, total) => {
        saveQuizResult(quiz.id, score, total);
        const onward = next ? { label: `Next: ${next.chapter.watch.title}`, href: `#/lesson/${keyOf(next.chapter.watch)}`, primary: true }
          : nextLevel ? { label: `Next: Level ${nextLevel.number}`, href: `#/level/${nextLevel.module}`, primary: true }
            : { label: 'Back to the course', href: '#/', primary: true };
        return passed(score, total)
          ? { title: 'Checkpoint passed', text: 'You remember how these work in Blender.', actions: [onward] }
          : { title: 'Almost there', text: 'Review the cards you missed, or rewatch the chapters, then try again.', actions: [{ ...onward, primary: false }, { label: 'Back to the level', href: `#/level/${level.module}` }] };
      },
    };
  } else {
    const level = levelOf(id);
    if (!level) return false;
    const nextLevel = course[course.indexOf(level) + 1];
    deck = {
      eyebrow: `Level ${level.number} test`, title: level.title, cards: levelTestCards(level), back: `#/level/${level.module}`,
      onFinish: (score, total) => {
        const known = passed(score, total);
        saveLevelResult(level.module, score, total, known);
        if (known) {
          return { title: `Level ${level.number} marked as known`, text: nextLevel
            ? `The course now continues at Level ${nextLevel.number}: ${nextLevel.title}.` : 'You know every level.',
          actions: nextLevel ? [{ label: `Test Level ${nextLevel.number} too`, href: `#/test/${nextLevel.module}` },
            { label: `Start Level ${nextLevel.number}`, href: `#/level/${nextLevel.module}`, primary: true }] : [{ label: 'Back to the course', href: '#/', primary: true }] };
        }
        return { title: `Start with Level ${level.number}`, text: `You need ${Math.ceil(total * 0.8)} of ${total} to skip it. This level is the right place to begin.`,
          actions: [{ label: `Start Level ${level.number}`, href: `#/level/${level.module}`, primary: true }] };
      },
    };
  }
  home.hidden = true;
  lessonView.hidden = true;
  quizView.hidden = false;
  playerSwitch.hidden = true;
  title.textContent = deck.title;
  quizView.quiz = new Quiz(quizView, deck);
  quizView.quiz.start();
  return true;
}

async function route() {
  mode?.stop();
  mode = null;
  quizView.quiz?.stop();
  quizView.quiz = null;
  narrator.reset();
  const match = location.hash.match(/^#\/lesson\/(.+)$/);
  if (match) {
    await openLesson(decodeURIComponent(match[1]));
    return;
  }
  const quiz = location.hash.match(/^#\/(quiz|test)\/(.+)$/);
  if (quiz && openQuiz(quiz[1], decodeURIComponent(quiz[2]))) return;
  lessonView.hidden = true;
  quizView.hidden = true;
  home.hidden = false;
  playerSwitch.hidden = true;
  title.textContent = '';
  const level = location.hash.match(/^#\/level\/(\w+)$/)?.[1];
  courseMap.render(LEVELS.some(candidate => candidate.module === level) ? level : null);
  if (!level) home.scrollTop = 0;
}

window.addEventListener('hashchange', route);
await route();
document.documentElement.dataset.ready = 'true';
