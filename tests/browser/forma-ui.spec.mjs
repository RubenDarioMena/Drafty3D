import { test, expect, devices } from '@playwright/test';

// The hybrid UI prototype runs the brief's reference flow against the real engine:
// add a cube → Edit Mode → select a face → extrude → adjust the distance → bevel.
test.use({ ...devices['Pixel 7'] });

test('Forma hybrid UI: reference flow on a phone, offline, through the engine contract', async ({ page }) => {
  const external = [];
  const errors = [];
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.protocol !== 'data:' && !url.pathname.startsWith('/learn/')) external.push(request.url());
  });
  page.on('pageerror', error => errors.push(String(error)));
  await page.goto('/learn/forma.html');
  await page.waitForFunction(() => window.formaUI);
  const engine = fn => page.evaluate(fn);

  await page.locator('[data-sheet="add"]').click();
  await page.locator('.fx-tile', { hasText: /^Cube$/ }).click();
  expect(await engine(() => window.formaUI.engine.snapshot().active)).toBe('Cube');

  await page.selectOption('#fx-mode', 'EDIT');
  await page.locator('[data-select-mode="FACE"]').click();
  expect(await engine(() => window.formaUI.engine.snapshot().selectMode)).toBe('FACE');

  // Tap empty space (deselect), then the top face, located through the engine's own view.
  const canvas = await page.locator('#fx-canvas').boundingBox();
  await page.mouse.click(canvas.x + 70, canvas.y + canvas.height - 12);
  const [x, y] = await engine(() => {
    const point = window.formaUI.view.worldToScreen([0, 0, 1]);
    return Array.isArray(point) ? point : [point.x, point.y];
  });
  await page.mouse.click(canvas.x + x, canvas.y + y);
  expect(await engine(() => window.formaUI.engine.snapshot().edit.selectedFaces)).toBe(1);

  await page.getByRole('button', { name: 'Extrude Region' }).click();
  await expect(page.locator('#fx-adjust')).toBeVisible();
  const offset = page.locator('#fx-adjust-body .fx-num-input').first();
  await offset.click();
  await offset.fill('0.8');
  await offset.press('Enter');
  const extrude = await engine(() => window.formaUI.engine.snapshot().history.lastCommand);
  expect(extrude.id).toBe('mesh.extrude_region_shrink_fatten');
  expect(extrude.params['TRANSFORM_OT_shrink_fatten.value']).toBeCloseTo(0.8, 6);

  await page.getByRole('button', { name: 'Bevel' }).click();
  const after = await engine(() => window.formaUI.engine.snapshot());
  expect(after.history.lastCommand.id).toBe('mesh.bevel');
  expect(after.edit.faces).toBeGreaterThan(10);

  // History sheet jumps back one step through undo().
  await page.locator('[data-sheet="history"]').click();
  await page.locator('.fx-row', { hasText: 'Extrude Region and Shrink/Fatten' }).click();
  expect(await engine(() => window.formaUI.engine.snapshot().history.redoLabel)).toBe('Bevel');

  expect(external).toEqual([]);
  expect(errors).toEqual([]);
});
