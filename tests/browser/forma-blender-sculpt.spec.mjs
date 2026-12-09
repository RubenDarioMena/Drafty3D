import { test, expect } from '@playwright/test';

// Sculpt Mode in the desktop Blender-like UI: the Sculpting workspace enters Sculpt Mode, Ctrl R remeshes,
// a brush drag is one undoable stroke, B masks with a box, Alt M clears it, and Line Trim cuts the mesh.
test('Forma Blender-style UI: Sculpt Mode brushes, masks and trims', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(String(error)));
  await page.goto('/learn/forma-blender.html');
  await page.waitForFunction(() => window.formaUI);
  const snap = () => page.evaluate(() => window.formaUI.engine.snapshot());
  const mesh = () => page.evaluate(() => {
    const { engine } = window.formaUI;
    const object = engine.state.objects.find(item => item.name === engine.state.active);
    return { verts: object.mesh.verts, faces: object.mesh.faces.length, mask: object.mesh.attributes?.['.sculpt_mask']?.values ?? null };
  });
  const screen = point => page.evaluate(p => window.formaUI.view.worldToScreen(p), point);
  const canvas = await page.locator('#bl-canvas').boundingBox();
  const at = p => [canvas.x + p.x, canvas.y + p.y];

  await page.locator('.bl-ws-tab', { hasText: 'Sculpting' }).click();
  expect((await snap()).mode).toBe('SCULPT');
  await expect(page.locator('.bl-mode')).toContainText('Sculpt Mode');
  await expect(page.locator('#bl-toolbar [data-tool="brush"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#bl-toolbar [data-tool="box_trim"]')).toBeEnabled();
  await expect(page.locator('#bl-v3d-left')).toContainText('Mask');

  // Ctrl R: voxel remesh, so brushes have vertices to move.
  await page.mouse.move(...at(await screen([0, 0, 0])));
  await page.keyboard.press('Control+r');
  const remeshed = await mesh();
  expect(remeshed.faces).toBeGreaterThan(500);

  // A drag across the front of the cube with the Draw brush: one history step, undone by Ctrl Z.
  await page.evaluate(() => window.formaUI.view.setView('FRONT'));
  const left = await screen([-0.6, -1, 0]), right = await screen([0.6, -1, 0]);
  const undoDepth = () => page.evaluate(() => window.formaUI.engine.undoStack.length);
  const depth = await undoDepth();
  await page.mouse.move(...at(left));
  await page.mouse.down();
  for (let i = 1; i <= 12; i++) await page.mouse.move(...at({ x: left.x + (right.x - left.x) * i / 12, y: left.y }));
  await page.mouse.up();
  const drawn = await mesh();
  const moved = drawn.verts.filter((v, i) => Math.hypot(v[0] - remeshed.verts[i][0], v[1] - remeshed.verts[i][1], v[2] - remeshed.verts[i][2]) > 1e-4);
  expect(moved.length).toBeGreaterThan(5);
  // Draw pushes out along the normal: the front face (-Y) moves towards -Y.
  expect(Math.min(...moved.map(v => v[1]))).toBeLessThan(-1.0001);
  expect((await snap()).history.lastCommand.id).toBe('sculpt.brush_stroke');
  expect(await undoDepth()).toBe(depth + 1);
  await page.keyboard.press('Control+z');
  expect((await mesh()).verts).toEqual(remeshed.verts);

  // B: Box Mask over the left half, then Alt M clears it.
  await page.keyboard.press('b');
  await expect(page.locator('#bl-toolbar [data-tool="box_mask"]')).toHaveAttribute('aria-pressed', 'true');
  const corner = await screen([-1.5, -1, 1.5]), middle = await screen([0, -1, -1.5]);
  await page.mouse.move(...at(corner));
  await page.mouse.down();
  await page.mouse.move(...at({ x: (corner.x + middle.x) / 2, y: (corner.y + middle.y) / 2 }));
  await page.mouse.move(...at(middle));
  await page.mouse.up();
  const masked = await mesh();
  expect(masked.mask?.some(value => value > 0)).toBe(true);
  const maskedLeft = masked.verts.filter((v, i) => masked.mask[i] > 0.5);
  expect(Math.max(...maskedLeft.map(v => v[0]))).toBeLessThan(0.2);
  await page.keyboard.press('Alt+m');
  expect((await mesh()).mask ?? []).not.toContain(1);

  // Line Trim, picked from the toolbar flyout: a left-to-right line at z = 0.3 cuts away what is below it.
  await page.locator('#bl-toolbar [data-tool="box_trim"]').click();
  await page.locator('#bl-toolbar [data-tool="box_trim"]').click();
  await page.getByRole('menuitem', { name: 'Line Trim', exact: true }).click();
  await expect(page.locator('#bl-toolsettings')).toContainText('Line Trim');
  const a = await screen([-2, -1, 0.3]), b = await screen([2, -1, 0.3]);
  await page.mouse.move(...at(a));
  await page.mouse.down();
  await page.mouse.move(...at({ x: (a.x + b.x) / 2, y: a.y }));
  await page.mouse.move(...at(b));
  await page.mouse.up();
  const trimmed = await mesh();
  expect((await snap()).history.lastCommand.id).toBe('sculpt.trim_line_gesture');
  expect(Math.min(...trimmed.verts.map(v => v[2]))).toBeGreaterThan(0.25);

  // Tab leaves for Edit Mode, the mode menu returns to Sculpt Mode.
  await page.keyboard.press('Tab');
  expect((await snap()).mode).toBe('EDIT');
  await page.locator('.bl-mode').click();
  await page.getByRole('menuitem', { name: 'Sculpt Mode', exact: true }).click();
  expect((await snap()).mode).toBe('SCULPT');
  expect(errors).toEqual([]);
});
