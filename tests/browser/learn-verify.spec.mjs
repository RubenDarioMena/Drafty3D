import { readFile } from 'node:fs/promises';
import { test, expect } from '@playwright/test';
import { fromEdit, toEdit } from '../../learn/src/mesh.js';
import { meshToGeometry } from '../../learn/src/mesh-three.js';
import { adjust, invoke } from '../../learn/src/operators.js';
import { extrudeRegion } from '../../learn/src/ops/extrude.js';
import { normalOffset } from '../../learn/src/ops/geometry.js';
import { insetRegion } from '../../learn/src/ops/inset.js';
import { lessonGesture } from '../operators.test.mjs';

// A step passes when three.js, with the app's own loader and camera code, draws the same
// world normals Blender rendered. Thresholds were measured over every lesson: matching steps use
// at most 70% of a limit (thin pieces, mostly edge, are the closest), while the previous step's
// mesh goes over at least one limit (the closest is the boulder's crack, 1% over). verify.js
// forgives a pixel of edge antialiasing, which is all a half-pixel camera shift changes.
const PASS = { iou: 0.99, meanDiff: 0.006, badFraction: 0.01 };
const passes = r => r.iou >= PASS.iou && r.meanDiff <= PASS.meanDiff && r.badFraction <= PASS.badFraction;
const fixture = async (lesson, file) => 'data:image/png;base64,' +
  (await readFile(new URL(`../fixtures/learn/${lesson}/${file.replace('.glb', '.png')}`, import.meta.url))).toString('base64');

const index = JSON.parse(await readFile(new URL('../../learn/public/examples/index.json', import.meta.url), 'utf8'));

for (const lesson of index.lessons.map(entry => `${entry.module}/${entry.example}`)) {
  test(`${lesson}: three.js shows exactly what Blender computed at every step, and every step changes the result`, async ({ page }) => {
    const timeline = JSON.parse(await readFile(new URL(`../../learn/public/examples/${lesson}/timeline.json`, import.meta.url), 'utf8'));
    // Steps that change the scene ship a mesh; steps that only move the view (orbit, View ▸ Viewpoint)
    // ship a render of the unchanged scene from the new camera instead, which checks the app's camera.
    const shots = [timeline.initial, ...timeline.steps.filter(step => step.mesh)];
    let current = timeline.initial.mesh;
    const views = [];
    for (const step of timeline.steps) {
      if (step.mesh) current = step.mesh;
      if (step.verify) views.push({ mesh: current, camera: step.camera, render: step.verify });
    }
    // A Mask stroke only paints Blender's mask: the shape must still match, but it cannot look different.
    // tests/learn.test.mjs proves instead that its mesh carries more mask than the step before.
    const masksOnly = shot => shot.stroke?.brushType === 'MASK';
    // Multires Subdivide on a smooth surface adds faces, not shape: tests/learn.test.mjs proves the
    // shipped mesh gains Blender's new level instead.
    const addsLevelsOnly = shot => shot.action === 'multires_subdivide';
    await page.goto('/learn/verify.html');
    await expect(page.locator('html')).toHaveAttribute('data-ready', 'true');
    const run = async (mesh, camera, reference) => page.evaluate(args => window.verifyStep(args), {
      timeline: `${lesson}/timeline.json`, mesh, camera, reference,
    });
    for (const [index, shot] of shots.entries()) {
      const reference = await fixture(lesson, shot.mesh);
      const result = await run(shot.mesh, shot.camera, reference);
      expect(passes(result), `${shot.mesh} ${JSON.stringify(result)}`).toBe(true);
      if (index === 0 || masksOnly(shot) || addsLevelsOnly(shot)) continue;
      const previous = await run(shots[index - 1].mesh, shot.camera, reference);
      if (passes(previous) && timeline.initial.scene) {
        // Scene steps can change what the picture cannot show: a name, a duplicate on top of the
        // original, edges from a Loop Cut or the Knife. Then the objects or their vertex counts differ.
        const structure = mesh => page.evaluate(args => window.sceneStructure(args), { timeline: `${lesson}/timeline.json`, mesh });
        expect(await structure(shot.mesh), `${shot.mesh} must change the scene`).not.toEqual(await structure(shots[index - 1].mesh));
        continue;
      }
      expect(passes(previous), `${shot.mesh} must look different from the step before ${JSON.stringify(previous)}`).toBe(false);
    }
    for (const view of views) {
      const result = await run(view.mesh, view.camera, await fixture(lesson, view.render));
      expect(passes(result), `${view.render} ${JSON.stringify(result)}`).toBe(true);
    }
  });
}

// Level 5: the base color of every face, unlit, after every step that changes a material or the mesh.
for (const lesson of index.lessons.filter(entry => entry.module === 'render').map(entry => `${entry.module}/${entry.example}`)) {
  test(`${lesson}: every face shows the material and base color Blender gave it`, async ({ page }) => {
    const timeline = JSON.parse(await readFile(new URL(`../../learn/public/examples/${lesson}/timeline.json`, import.meta.url), 'utf8'));
    const shots = [];
    let mesh = timeline.initial.mesh;
    let materials = timeline.initial.materials;
    shots.push({ mesh, materials, camera: timeline.initial.camera, albedo: timeline.initial.albedo });
    for (const step of timeline.steps) {
      if (step.mesh) mesh = step.mesh;
      materials = step.after.materials ?? materials;
      if (step.albedo) shots.push({ mesh, materials, camera: step.camera, albedo: step.albedo, id: step.id });
    }
    await page.goto('/learn/verify.html');
    await expect(page.locator('html')).toHaveAttribute('data-ready', 'true');
    const run = (shot, materialsOf, reference) => page.evaluate(args => window.verifyAlbedo(args), {
      timeline: `${lesson}/timeline.json`, mesh: shot.mesh, camera: shot.camera, materials: materialsOf, reference,
    });
    for (const [i, shot] of shots.entries()) {
      const reference = await fixture(lesson, shot.albedo);
      const result = await run(shot, shot.materials, reference);
      expect(passes(result), `${shot.albedo} ${JSON.stringify(result)}`).toBe(true);
      // A step that changes the base color of a material some face shows must look different with the
      // colors from before it. Roughness, or a material no face uses yet, leaves the albedo as it was.
      const before = shots[i - 1];
      const shown = before?.mesh === shot.mesh ? await page.evaluate(args => window.meshMaterials(args), { timeline: `${lesson}/timeline.json`, mesh: shot.mesh }) : [];
      const color = (materialsOf, name) => JSON.stringify(materialsOf?.[name]?.color);
      if (shown.some(name => color(before.materials, name) !== color(shot.materials, name))) {
        const previous = await run(shot, before.materials, reference);
        expect(passes(previous), `${shot.albedo} (${shot.id}) must change a color ${JSON.stringify(previous)}`).toBe(false);
      }
    }
  });
}

// These lessons start with a prebuilt object. Its first Edit Mode cage is the
// seed. Later taps and operations refer exclusively to the computed surface.
function computeModelingLesson({ initial, steps }, lesson) {
  const seed = steps[0].edit;
  let mesh = fromEdit(seed, initial.scene.objects.find(object => object.name === seed.object));
  let base, values;
  for (const [i, step] of steps.entries()) {
    if (step.action === 'set_mode' || step.action === 'select_mode') continue;
    if (step.action === 'tap') {
      const world = toEdit(mesh);
      const faceIds = [...mesh.faces.keys()];
      const hits = world.faces.flatMap((cycle, index) => {
        const center = [0, 1, 2].map(axis => cycle.reduce((sum, v) => sum + world.verts[v][axis], 0) / cycle.length);
        return center.every((x, axis) => Math.abs(x - step.value[axis]) < 1e-4) ? [faceIds[index]] : [];
      });
      expect(hits).toHaveLength(1);
      mesh.selection.faces = new Set(hits);
      continue;
    }
    if (step.action === 'menu') {
      base = mesh;
      values = invoke(step.operator, lessonGesture(lesson, i + 1));
    } else {
      expect(step.action).toBe('redo_value');
      values = adjust(values, step.id, step.value);
    }
    if (step.operator === 'mesh.inset') {
      mesh = insetRegion(base, { thickness: values['redo.mesh.inset.thickness'] });
    } else {
      expect(step.operator).toBe('mesh.extrude_region_move');
      const distance = values['redo.mesh.extrude_region_move.TRANSFORM_OT_translate.value.z'];
      mesh = extrudeRegion(base, { offset: normalOffset(base, base.selection.faces, distance) });
    }
  }
  return meshToGeometry(mesh);
}

for (const name of ['extrude-arm', 'inset-planter']) {
  const lesson = `modeling/${name}`;
  test(`${lesson}: computed final mesh matches Blender's render`, async ({ page }) => {
    const timeline = JSON.parse(await readFile(new URL(`../../learn/public/examples/${lesson}/timeline.json`, import.meta.url)));
    const shot = timeline.steps.at(-1);
    const geometry = computeModelingLesson(timeline, name).toJSON();
    await page.goto('/learn/verify.html');
    await expect(page.locator('html')).toHaveAttribute('data-ready', 'true');
    const result = await page.evaluate(args => window.verifyStep(args), {
      geometry, camera: shot.camera, reference: await fixture(lesson, shot.mesh),
    });
    expect(passes(result), JSON.stringify(result)).toBe(true);
  });
}
