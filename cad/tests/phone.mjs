// End-to-end check of the CAD editor in a phone-sized Chromium: engine start, the example part,
// a parameter change through the keypad, a fillet previewed and applied on the model, history,
// a sketch on a face cut through the part, export. Run against a dev or preview server:
//   node cad/tests/phone.mjs http://localhost:4191/
import assert from 'node:assert/strict';
import { chromium, devices } from '@playwright/test';

const url = process.argv[2] ?? 'http://localhost:4190/';
const browser = await chromium.launch();
const context = await browser.newContext({ ...devices['Pixel 7'] });
const page = await context.newPage();
const errors = [];
page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
page.on('pageerror', error => errors.push(String(error)));

const started = Date.now();
await page.goto(url);
await page.waitForFunction(() => window.__cad?.S.ready, null, { timeout: 90_000 });
const ready = await page.evaluate(() => window.__cadReady);
console.log(`engine ready: compile ${ready.compileMs.toFixed(0)} ms, start ${ready.startMs.toFixed(0)} ms, page to ready ${Date.now() - started} ms`);

const idle = () => page.waitForFunction(() => window.__cad.S.busy === 0).then(() => page.waitForTimeout(200));
const volume = () => page.evaluate(async () => (await window.__cad.cad.query('inspect.measure')).total.volume_mm3);
const tapWorld = async point => { const [x, y] = await page.evaluate(p => { const r = window.__cad.view.project(p); return [r.x, r.y]; }, point); await page.touchscreen.tap(x, y); await idle(); };
const plate = (w, l = 60, t = 8, r = 8, d = 22) => w * l * t - 4 * (r * r - Math.PI * r * r / 4) * t - Math.PI * (d / 2) ** 2 * t;

// The example part from the File sheet.
await page.getByRole('button', { name: 'Archivo y exportar' }).click();
await page.getByRole('button', { name: 'Pieza de ejemplo' }).click();
await page.waitForFunction(() => window.__cad.cad.timeline.length === 4);
await idle();
const v80 = await volume();
assert.ok(Math.abs(v80 - plate(80)) < 1, `example volume ${v80}`);

// W = 100 through the Parameters sheet and the keypad.
await page.getByRole('button', { name: 'Parámetros' }).click();
await page.getByRole('button', { name: 'Editar W' }).click();
for (const key of ['1', '0', '0']) await page.locator(`[data-act="kp"][data-id="${key}"]`).click();
await page.getByRole('button', { name: 'Aplicar' }).click();
await idle();
const v100 = await volume();
assert.ok(Math.abs(v100 - plate(100)) < 1, `W=100 volume ${v100}`);
await page.getByRole('button', { name: 'Cerrar' }).click();

// Tap a bottom edge, round it from the contextual bar, apply.
await tapWorld([0, -30, 0]);
await page.getByRole('button', { name: 'Redondeo' }).first().click();
await idle();
assert.equal(await page.evaluate(() => window.__cad.S.tool?.kind), 'fillet');
await page.getByRole('button', { name: 'Aplicar' }).click();
await idle();
assert.ok(await volume() < v100, 'the fillet removed material');
assert.equal(await page.evaluate(() => window.__cad.cad.timeline.length), 5);

// History: suppress the hole from the browser, then bring it back; undo and redo the fillet.
await page.getByRole('button', { name: 'Navegador del modelo' }).click();
await page.getByRole('button', { name: 'Más acciones de Hole1' }).click();
await page.getByRole('button', { name: 'Suprimir Hole1' }).click();
await page.waitForFunction(() => window.__cad.cad.timeline.find(f => f.name === 'Hole1')?.suppressed);
await page.getByRole('button', { name: 'Activar Hole1' }).click();
await page.waitForFunction(() => !window.__cad.cad.timeline.find(f => f.name === 'Hole1')?.suppressed);
await page.getByRole('button', { name: 'Cerrar navegador' }).click();
await page.getByRole('button', { name: 'Deshacer' }).first().click(); await idle();
await page.getByRole('button', { name: 'Rehacer' }).click(); await idle();

// Sketch a circle on the top face; finishing opens Extrude; cut through.
const before = await volume();
await tapWorld([30, -15, 8]);
await page.getByRole('button', { name: 'Croquis aquí' }).click();
await idle();
await page.getByRole('button', { name: 'Círculo' }).click();
const tapSketch = async (u, v) => { const [x, y] = await page.evaluate(([u, v]) => window.__cad.sp(u, v), [u, v]); await page.touchscreen.tap(x, y); await idle(); };
await tapSketch(30, -15);
await tapSketch(35, -15);
await page.getByRole('button', { name: 'Terminar croquis' }).click();
await idle();
assert.equal(await page.evaluate(() => window.__cad.S.tool?.kind), 'extrude');
await page.getByRole('button', { name: 'Cortar' }).click();
await idle();
await page.getByRole('button', { name: 'Aplicar' }).click();
await idle();
const cut = before - await volume();
assert.ok(Math.abs(cut - Math.PI * 25 * 8) < 2, `the circle cut ${cut} mm³`);

// Export bytes from the worker.
const exported = await page.evaluate(async () => {
  const stl = await window.__cad.cad.exportBytes('stl');
  const step = await window.__cad.cad.exportBytes('step');
  return { stl: stl.length, step: new TextDecoder().decode(step.slice(0, 13)) };
});
assert.equal(exported.step, 'ISO-10303-21;');
assert.ok(exported.stl > 84);

assert.equal(await page.evaluate(() => window.__cad.view.bodies.children.length), 1);
await page.screenshot({ path: new URL('./phone.png', import.meta.url).pathname });

assert.deepEqual(errors, [], `console errors: ${errors.join(' | ')}`);
console.log(`ok: volume W 80→100 ${v80.toFixed(1)} → ${v100.toFixed(1)} mm³, circle cut ${cut.toFixed(1)} mm³, STL ${exported.stl} bytes, no console errors`);
await browser.close();
