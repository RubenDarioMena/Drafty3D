// Regenerates the Drafty3D Learn examples: Blender (bpy 5.3) records each lesson,
// then gltf-transform Draco-compresses the step meshes for the app.
import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { draco } from '@gltf-transform/functions';
import draco3d from 'draco3dgltf';
import { buildQuizzes } from './build-quizzes.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const pipeline = resolve(root, 'learn/pipeline');
const out = resolve(pipeline, '.out');
const examples = resolve(root, 'learn/public/examples');
const fixtures = resolve(root, 'tests/fixtures/learn');
const python = resolve(pipeline, '.venv/bin/python');
const blenderApp = process.env.BLENDER_APP ?? resolve(pipeline, '.blender/blender-5.3.0-linux-x64/blender');

// --skip-blender reuses everything in .out; --only=modifiers|sculpt|scene|render records one module again
// (scene = Levels 1 and 2: the basics and modeling modules; render = Level 5). Modules missing from .out
// keep what learn/public/examples already has, so one module can be recorded on another machine.
const only = process.argv.find(arg => arg.startsWith('--only='))?.slice('--only='.length);
const record = module => !process.argv.includes('--skip-blender') && (!only || only === module);
const exists = path => stat(path).then(() => true, () => false);

if (record('modifiers')) {
  if (!(await exists(python))) {
    throw new Error('Falta el entorno de Blender. Crear con: python3.13 -m venv learn/pipeline/.venv && learn/pipeline/.venv/bin/pip install -r learn/pipeline/requirements.txt');
  }
  await rm(join(out, 'modifiers'), { recursive: true, force: true });
  execFileSync(python, [resolve(pipeline, 'blender/build.py'), '--', out], { stdio: 'inherit' });
}

/**
 * Records lessons in the full Blender app on a virtual display (xdotool drives strokes and clicks).
 * A fixed 1920×1080 screen keeps brush sizes and click points in pixels, and therefore the
 * recordings, reproducible. One Blender process per lesson, so each starts from factory settings.
 * `<VAR>=<lesson>` records that lesson again and keeps the others.
 */
async function recordWindowed({ script, variable, folders, first = [] }) {
  if (!(await exists(blenderApp))) throw new Error('Falta Blender 5.3 (app completa). Descargar con: learn/pipeline/get-blender.sh');
  for (const tool of ['xvfb-run', 'xdotool']) {
    try { execFileSync('which', [tool]); } catch { throw new Error(`Falta ${tool}: apt-get install -y xvfb xdotool`); }
  }
  if (!process.env[variable]) for (const folder of folders) await rm(join(out, folder), { recursive: true, force: true });
  await mkdir(out, { recursive: true });
  const start = join(out, 'start.blend');
  execFileSync(blenderApp, ['-b', '--factory-startup', '--python-expr',
    `import bpy; bpy.ops.wm.read_factory_settings(use_empty=True); bpy.ops.wm.save_as_mainfile(filepath=${JSON.stringify(start)})`],
  { stdio: 'ignore' });
  const source = await readFile(resolve(pipeline, 'blender', script), 'utf8');
  const names = [...first, ...(process.env[variable] ?? source.match(/^LESSONS = \(([^)]*)\)/m)[1]).match(/\w+/g)];
  for (const lesson of names) {
    execFileSync('xvfb-run', ['-a', '-s', '-screen 0 1920x1080x24', blenderApp, '--factory-startup', '--gpu-backend', 'opengl',
      start, '--python', resolve(pipeline, 'blender', script), '--', out],
    { stdio: 'inherit', env: { ...process.env, [variable]: lesson } });
  }
}

if (record('sculpt')) await recordWindowed({ script: 'build_sculpt.py', variable: 'LEARN_SCULPT_ONLY', folders: ['sculpt'] });

// Levels 1 and 2 click menus, the Outliner and the 3D Viewport; `ui` first reads the 3D Viewport's
// header menus, operators and Outliner from Blender (scene-ui.json).
if (record('scene')) {
  await recordWindowed({ script: 'build_scene.py', variable: 'LEARN_SCENE_ONLY', folders: ['basics', 'modeling'], first: ['ui'] });
}

/**
 * Level 5 renders, saves files and opens the Render window, so it runs in the full Blender app with a
 * real window: Blender.app on a Mac (an unlocked screen keeps its timers running), xvfb-run elsewhere.
 * `ui` reads the menus and Properties tabs, `window` the Render window's Image menu, then each lesson.
 */
async function recordRender() {
  const mac = process.platform === 'darwin';
  const app = process.env.BLENDER_APP ?? (mac ? '/Applications/Blender.app/Contents/MacOS/Blender' : blenderApp);
  if (!(await exists(app))) throw new Error(`Falta Blender 5.3 en ${app}`);
  if (!process.env.LEARN_RENDER_ONLY) await rm(join(out, 'render'), { recursive: true, force: true });
  await mkdir(out, { recursive: true });
  const start = join(out, 'start.blend');
  execFileSync(app, ['-b', '--factory-startup', '--python-expr',
    `import bpy; bpy.ops.wm.read_factory_settings(use_empty=True); bpy.ops.wm.save_as_mainfile(filepath=${JSON.stringify(start)})`],
  { stdio: 'ignore' });
  const source = await readFile(resolve(pipeline, 'blender/build_render.py'), 'utf8');
  const names = ['ui', 'window', ...(process.env.LEARN_RENDER_ONLY ?? source.match(/^LESSONS = \(([^)]*)\)/m)[1]).match(/\w+/g)];
  for (const lesson of names) {
    const args = [start, '--python', resolve(pipeline, 'blender/build_render.py'), '--', out];
    const env = { ...process.env, LEARN_RENDER_ONLY: lesson };
    if (mac) execFileSync(app, ['--factory-startup', '--window-geometry', '0', '0', '1280', '800', '--no-window-focus', ...args], { stdio: 'inherit', env });
    else execFileSync('xvfb-run', ['-a', '-s', '-screen 0 1920x1080x24', app, '--factory-startup', '--gpu-backend', 'opengl', ...args], { stdio: 'inherit', env });
  }
}

if (record('render')) await recordRender();

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
  'draco3d.decoder': await draco3d.createDecoderModule(),
  'draco3d.encoder': await draco3d.createEncoderModule(),
});

await mkdir(examples, { recursive: true });
const recorded = (await readdir(out, { withFileTypes: true })).filter(entry => entry.isDirectory()).map(entry => entry.name);
for (const module of recorded) {
  await rm(join(examples, module), { recursive: true, force: true });
  await rm(join(fixtures, module), { recursive: true, force: true });
}
const readJson = async path => JSON.parse(await readFile(path, 'utf8'));
const optional = async path => ((await exists(path)) ? readJson(path) : undefined);
const ui = (await optional(join(out, 'blender-ui.json'))) ?? (await readJson(join(examples, 'blender-ui.json')));
ui.sculpt = (await optional(join(out, 'sculpt-ui.json'))) ?? ui.sculpt;
ui.view3d = (await optional(join(out, 'scene-ui.json'))) ?? ui.view3d;
ui.render = (await optional(join(out, 'render-ui.json'))) ?? ui.render;
await writeFile(join(examples, 'blender-ui.json'), JSON.stringify(ui, null, 2) + '\n');
if (await exists(join(out, 'material-preview.hdr'))) {
  // Blender's default Material Preview light (forest.exr), the studio light the app's viewport uses.
  await mkdir(join(examples, 'render'), { recursive: true });
  await copyFile(join(out, 'material-preview.hdr'), join(examples, 'render', 'material-preview.hdr'));
}

for (const module of recorded) {
  for (const example of await readdir(join(out, module))) {
    const source = join(out, module, example);
    if (!(await exists(join(source, 'timeline.json')))) {
      console.warn(`${module}/${example}: sin timeline.json (grabación incompleta), se omite`);
      continue;
    }
    const target = join(examples, module, example);
    const fixtureDir = join(fixtures, module, example);
    await mkdir(target, { recursive: true });
    await mkdir(fixtureDir, { recursive: true });
    const timeline = JSON.parse(await readFile(join(source, 'timeline.json'), 'utf8'));
    if (timeline.initial.scene) {
      // Scene lessons have no single object; their intro sits with the starting state, as in the other modules.
      timeline.initial.text ??= timeline.text;
      delete timeline.text;
      timeline.object ??= null;
    }
    let raw = 0;
    let packed = 0;
    for (const file of await readdir(join(source, 'raw'))) {
      const document = await io.read(join(source, 'raw', file));
      // An empty scene (before the first Add) has nothing to compress.
      const meshes = document.getRoot().listMeshes().length > 0;
      if (meshes) await document.transform(draco({ method: 'edgebreaker' }));
      const bytes = await io.writeBinary(document);
      // bpy's own exporter reports success while skipping Draco; never trust a flag, check the file.
      if (meshes && !(await io.readBinary(bytes)).getRoot().listExtensionsUsed().some(ext => ext.extensionName === 'KHR_draco_mesh_compression')) {
        throw new Error(`Draco no se aplicó a ${module}/${example}/${file}`);
      }
      await writeFile(join(target, file), bytes);
      raw += (await stat(join(source, 'raw', file))).size;
      packed += bytes.byteLength;
    }
    if (timeline.module === 'sculpt') await checkSharedTopology(target, timeline);
    for (const file of await readdir(join(source, 'renders'))) {
      await copyFile(join(source, 'renders', file), join(fixtureDir, file));
    }
    // Level 5: the images Blender rendered (shown in the Render window), as JPEGs.
    for (const file of (await exists(join(source, 'images'))) ? await readdir(join(source, 'images')) : []) {
      await copyFile(join(source, 'images', file), join(target, file));
    }
    await writeFile(join(target, 'timeline.json'), JSON.stringify(timeline, null, 2) + '\n');
    console.log(`${module}/${example}: ${timeline.steps.length} pasos, mallas ${(raw / 1024).toFixed(0)} KiB → ${(packed / 1024).toFixed(0)} KiB con Draco`);
  }
}
const lessons = [];
for (const module of await readdir(examples, { withFileTypes: true })) {
  if (!module.isDirectory()) continue;
  for (const example of await readdir(join(examples, module.name))) {
    const file = join(examples, module.name, example, 'timeline.json');
    if (!(await exists(file))) continue;
    const timeline = await readJson(file);
    lessons.push({
      module: timeline.module, example: timeline.example, mode: timeline.mode, title: timeline.title,
      variantOf: timeline.variantOf ?? null, timeline: `${module.name}/${example}/timeline.json`,
    });
  }
}
// Home lists modules in this order, then each Watch lesson (easiest first) followed by its Your turn variant.
const MODULE_ORDER = ['basics', 'modeling', 'modifiers', 'sculpt', 'render'];
const WATCH_ORDER = ['look-around', 'add-objects', 'move-rotate-scale', 'fence', 'modes', 'project-table',
  'select-parts', 'extrude-arm', 'inset-planter', 'loop-cut-barrel', 'bevel-edges', 'cut-and-join', 'proportional-hill', 'project-mug',
  'cup', 'twisted-column', 'mirror-table', 'array-stairs', 'boolean-birdhouse', 'curve-garden-path', 'stack-block', 'project-ladder', 'pebble-buddy', 'horned-buddy', 'rock', 'belted-pebble', 'leaning-buddy', 'bobble-pebble', 'wrinkled-pebble', 'troll-head',
  'first-material', 'two-materials', 'lights', 'camera', 'render-image', 'world', 'save-export', 'project-product-photo'];
const rank = (list, item) => (list.indexOf(item) + list.length + 1) % (list.length + 1);
lessons.sort((a, b) => (rank(MODULE_ORDER, a.module) - rank(MODULE_ORDER, b.module))
  || (rank(WATCH_ORDER, a.variantOf ?? a.example) - rank(WATCH_ORDER, b.variantOf ?? b.example))
  || (a.mode === b.mode ? 0 : a.mode === 'watch' ? -1 : 1));
await writeFile(join(examples, 'index.json'), JSON.stringify({ lessons }, null, 2) + '\n');
// Checkpoint answers come from the recorded steps: rebuild them, and fail if a card's step is gone.
await writeFile(join(examples, 'quizzes.json'), JSON.stringify(buildQuizzes(), null, 1) + '\n');

// A stroke moves vertices but never changes the mesh's connectivity (no Dyntopo), so the app plays
// it as a morph between two of Blender's results. Prove each stroke's pair still shares one topology
// after Draco, which is free to reorder vertices. Remesh and Multires Subdivide rebuild the mesh on
// purpose; the app swaps those meshes instead of morphing.
async function checkSharedTopology(folder, timeline) {
  const signature = async name => {
    const primitive = (await io.read(join(folder, name))).getRoot().listMeshes()[0].listPrimitives()[0];
    return `${primitive.getAttribute('POSITION').getCount()}:${Array.from(primitive.getIndices().getArray()).join(',')}`;
  };
  let previous = timeline.initial.mesh;
  for (const step of timeline.steps) {
    if (!step.mesh) continue;
    if (step.action === 'stroke' && (await signature(previous)) !== (await signature(step.mesh))) {
      throw new Error(`${folder}/${step.mesh}: Draco cambió el orden de los vértices`);
    }
    previous = step.mesh;
  }
}
