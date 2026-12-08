// Levels 1–3 of the course replayed on the Forma engine: every recorded step is turned into Forma
// commands (learn/src/forma-course/steps.js) and the result is compared with what Blender recorded.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { loadGLB } from './helpers/glb.mjs';
import { FormaEngine } from '../learn/src/forma/index.js';
import { editSnapshots, lessonDocument } from '../learn/src/forma-course/scene.js';
import { applyPlan, mergeRedo, menuIndex, redoParams, stepPlan } from '../learn/src/forma-course/steps.js';
import { cageDifferences, engineDifferences, evaluatedWorld, pointSetDistance, sceneDifferences } from '../learn/src/forma-course/compare.js';
import { FORMA_MODULES, isFormaLesson } from '../learn/src/forma-course/lessons.js';

const examples = fileURLToPath(new URL('../learn/public/examples/', import.meta.url));
const readJson = async path => JSON.parse(await readFile(examples + path, 'utf8'));
const catalog = await readJson('index.json');
const menus = menuIndex(await readJson('blender-ui.json'));

// Known engine differences (docs/learn/forma-course.md): Forma's exact Boolean leaves two extra
// collinear vertices on the cut, about 13 mm away from any vertex Blender keeps. Same shape.
const MESH_TOLERANCE = { 'modifiers/boolean-birdhouse': 0.02 };

async function replay(lesson, check) {
  const dir = examples + lesson.timeline.replace(/[^/]+$/, '');
  const timeline = await readJson(lesson.timeline);
  const glb = await loadGLB(dir + timeline.initial.mesh);
  const { document } = lessonDocument(timeline, new Map([...glb].map(([name, object]) => [name, object.local])));
  const engine = new FormaEngine(document);
  const cages = new Map(editSnapshots(timeline).map(cage => [cage.index, cage]));
  const name = `${lesson.module}/${lesson.example}`;
  let tolerance = 1e-3;
  for (let index = 0; index < timeline.steps.length; index++) {
    const step = timeline.steps[index];
    applyPlan(engine, stepPlan(engine, timeline, index, { menus }));
    // Blender rounds knife clicks to whole pixels; Forma cuts exactly at the recorded points.
    if (step.action === 'knife') tolerance = 4e-3;
    const differences = [];
    if (step.after) differences.push(...sceneDifferences(engine, step.after, { tolerance }));
    if (cages.has(index)) differences.push(...cageDifferences(engine, step.edit, step.after, { tolerance }));
    if (step.mesh) {
      for (const [objectName, object] of await loadGLB(dir + step.mesh)) {
        const distance = pointSetDistance(evaluatedWorld(engine, objectName), object.world.flat(), 0.05);
        if (distance > Math.max(2e-3, tolerance, MESH_TOLERANCE[name] ?? 0)) differences.push(`mesh ${objectName} ${distance.toFixed(4)}`);
      }
    }
    check?.(engine, index);
    assert.deepEqual(differences, [], `${name} step ${index} (${step.id})`);
  }
  return { engine, timeline };
}

const lessons = catalog.lessons.filter(isFormaLesson);

test('the Forma course covers levels 1–3 and nothing else', () => {
  assert.deepEqual(FORMA_MODULES, ['basics', 'modeling', 'modifiers']);
  assert.ok(lessons.length >= 40);
  assert.ok(catalog.lessons.some(lesson => lesson.module === 'sculpt' && !isFormaLesson(lesson)));
  assert.ok(catalog.lessons.some(lesson => lesson.module === 'render' && !isFormaLesson(lesson)));
});

for (const lesson of lessons) {
  test(`Forma reproduces ${lesson.module}/${lesson.example}`, async () => {
    // A Your turn check against the same replay never reports a difference.
    const states = [];
    const { engine } = await replay(lesson, engine => states.push(engine.saveDesign()));
    const reference = new FormaEngine();
    reference.loadDesign(states.at(-1));
    assert.deepEqual(engineDifferences(engine, reference), []);
  });
}

test('redo values: components, degrees and the stored vector', () => {
  const params = redoParams('transform.rotate', { 'redo.transform.rotate.value': 90, 'redo.other.x': 1 }, new Set(['redo.transform.rotate.value']));
  assert.ok(Math.abs(params.value - Math.PI / 2) < 1e-12);
  assert.deepEqual(redoParams('transform.translate', { 'redo.transform.translate.value.z': 2 }), { value: [0, 0, 2] });
  assert.deepEqual(mergeRedo({ value: [1, 1, 1] }, { 'value.z': 3 }), { value: [1, 1, 3], 'value.z': 3 });
});

test('recorded Blender cameras become FormaView states that look from the same place', async () => {
  const { FormaView } = await import('../learn/src/forma/view.js');
  const { applyViewState, axisView, blendViews, viewState } = await import('../learn/src/forma-course/camera.js');
  const records = [
    { position: [9.5, -12, 7], target: [0, 0, 0.8], fov: 30 },
    { position: [-7.0189, -13.6009, 7], target: [0, 0, 0.8], up: [0.1722, 0.3336, 0.9268], fov: 30 },
    { position: [0.4977, -9.7063, 1.0343], target: [0.4977, -0.15, 1.0343], up: [0, 0, 1], ortho: 2.5607 },
    { position: [0, 0, 12], target: [0, 0, 0], up: [0, 1, 0], ortho: 3 },
  ];
  for (const record of records) {
    const view = new FormaView({ width: 1600, height: 900 });
    const { state, axis } = viewState(record, 16 / 9);
    applyViewState(view, state);
    const position = view.cameraPosition.toArray();
    position.forEach((value, i) => assert.ok(Math.abs(value - record.position[i]) < 1e-6, `${axis} position ${i}`));
    if (record.up) {
      const up = view.up.toArray();
      up.forEach((value, i) => assert.ok(Math.abs(value - record.up[i]) < 2e-3, `${axis} up ${i}`));
    }
    if (record.ortho) assert.equal(view.state.projection, 'ORTHO');
  }
  assert.equal(axisView(records[2]), 'FRONT');
  assert.equal(axisView(records[3]), 'TOP');
  assert.equal(axisView(records[0]), null);
  const halfway = blendViews({ pivot: [0, 0, 0], distance: 10, azimuth: 350, elevation: 0, fov: 30 }, { pivot: [2, 0, 0], distance: 10, azimuth: 10, elevation: 20, fov: 30 }, 0.5);
  assert.ok(Math.abs(halfway.azimuth - 360) < 1e-9 && halfway.pivot[0] === 1 && halfway.elevation === 10);
});

test('Watch can start from any saved step: replaying a plan on a reloaded design gives the next state', async () => {
  const { replayLesson, ReferenceStates, seekStep } = await import('../learn/src/forma-course/replay.js');
  for (const lesson of lessons) {
    const dir = examples + lesson.timeline.replace(/[^/]+$/, '');
    const timeline = await readJson(lesson.timeline);
    const glb = await loadGLB(dir + timeline.initial.mesh);
    const { states, plans } = replayLesson(timeline, new Map([...glb].map(([name, object]) => [name, object.local])), menus);
    const references = new ReferenceStates(states);
    const live = new FormaEngine();
    for (let index = 0; index < plans.length; index++) {
      seekStep(live, states, plans, index);
      assert.deepEqual(engineDifferences(live, references.at(index)), [], `${lesson.example} before step ${index}`);
      applyPlan(live, plans[index]);
      assert.deepEqual(engineDifferences(live, references.at(index + 1)), [], `${lesson.example} step ${index}`);
    }
  }
});
