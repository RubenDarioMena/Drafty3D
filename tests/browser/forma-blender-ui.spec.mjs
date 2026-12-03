import { test, expect } from '@playwright/test';

// The Blender-style layout drives the real engine with Blender's default keymap:
// default cube → Tab → face mode → click the top face → E, type 1.5, Enter → Object Mode →
// Shift A ▸ UV Sphere → Ctrl Z, plus the menus and the Adjust Last Operation panel.
test('Forma Blender-style UI: keymap, menus and modal extrude against the engine', async ({ page }) => {
  const external = [];
  const errors = [];
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.protocol !== 'data:' && !url.pathname.startsWith('/learn/')) external.push(request.url());
  });
  page.on('pageerror', error => errors.push(String(error)));
  await page.goto('/learn/forma-blender.html');
  await page.waitForFunction(() => window.formaUI);
  const snap = () => page.evaluate(() => window.formaUI.engine.snapshot());

  // Startup scene: one cube, listed in the Outliner and in the status bar.
  expect((await snap()).active).toBe('Cube');
  await expect(page.locator('#bl-outliner-tree')).toContainText('Cube');
  await expect(page.locator('#bl-status-stats')).toContainText('Objects');

  const canvas = await page.locator('#bl-canvas').boundingBox();
  await page.mouse.move(canvas.x + canvas.width / 2, canvas.y + canvas.height / 2);
  await page.keyboard.press('Tab');
  await page.keyboard.press('3');
  let state = await snap();
  expect(state.mode).toBe('EDIT');
  expect(state.selectMode).toBe('FACE');

  // Click empty space, then the top face (located through the engine's own view).
  await page.mouse.click(canvas.x + 120, canvas.y + canvas.height - 40);
  const top = await page.evaluate(() => window.formaUI.view.worldToScreen([0, 0, 1]));
  await page.mouse.click(canvas.x + top.x, canvas.y + top.y);
  expect((await snap()).edit.selectedFaces).toBe(1);

  // E starts extrude + modal move along the normal; typed input sets the distance.
  await page.keyboard.press('e');
  await expect(page.locator('#bl-modal-info')).toBeVisible();
  await page.keyboard.type('1.5');
  await expect(page.locator('#bl-modal-info')).toContainText('1.5');
  await page.keyboard.press('Enter');
  await expect(page.locator('#bl-modal-info')).toBeHidden();
  state = await snap();
  expect(state.edit.faces).toBe(10);
  const zMax = await page.evaluate(() => {
    const mesh = window.formaUI.engine.meshes().find(item => item.name === 'Cube');
    let max = -Infinity;
    for (let i = 2; i < mesh.positions.length; i += 3) max = Math.max(max, mesh.positions[i]);
    return max;
  });
  expect(zMax).toBeCloseTo(2.5, 4);
  // The drawn mesh follows too, not only the edit cage (the engine edits positions in place).
  await expect.poll(() => page.evaluate(() => {
    const geometry = window.formaUI.viewport.objects.get('Cube').mesh.geometry;
    geometry.computeBoundingBox();
    return geometry.boundingBox.max.z;
  })).toBeCloseTo(2.5, 4);

  // Back to Object Mode; Shift A opens the Add menu like Blender.
  await page.keyboard.press('Tab');
  expect((await snap()).mode).toBe('OBJECT');
  await page.keyboard.press('Shift+A');
  await page.locator('.bl-menu-item', { hasText: /^Mesh/ }).first().hover();
  await page.locator('.bl-menu-item', { hasText: 'UV Sphere' }).click();
  state = await snap();
  expect(state.active).toBe('Sphere');
  expect(state.history.lastCommand.id).toBe('mesh.primitive_uv_sphere_add');

  // Adjust Last Operation shows the operator's parameters.
  await expect(page.locator('#bl-adjust')).toBeVisible();
  await expect(page.locator('#bl-adjust-head')).toContainText('UV Sphere');

  await page.mouse.move(canvas.x + canvas.width / 2, canvas.y + canvas.height / 2);
  await page.keyboard.press('Control+z');
  expect((await snap()).objects.map(object => object.name)).toEqual(['Cube']);

  // R Z 45 rotates 45 degrees: Forma stores degrees, the Properties field shows degrees, and the
  // Adjust panel shows the angle in degrees too (the engine records it in radians).
  await page.mouse.move(canvas.x + canvas.width / 2, canvas.y + canvas.height / 2);
  for (const key of ['r', 'z', '4', '5', 'Enter']) await page.keyboard.press(key);
  const rotation = await page.evaluate(() => window.formaUI.engine.meshes().find(item => item.name === 'Cube').rotation);
  expect(rotation[2]).toBeCloseTo(45, 4);
  await expect(page.locator('#bl-props-content')).toContainText('45°');
  await expect(page.locator('#bl-adjust-body .fx-num-input').first()).toHaveValue(/^45(\.0+)?\s*°?$/);
  expect(errors).toEqual([]);

  // Top bar menus and the Properties editor.
  await page.locator('#bl-topmenus').getByText('Edit', { exact: true }).click();
  await expect(page.locator('.bl-menu').first()).toContainText('Undo History');
  await page.keyboard.press('Escape');
  await page.locator('#bl-props-tabs [data-tab="modifiers"]').click();
  await expect(page.locator('#bl-props-content')).toContainText('Add Modifier');

  expect(external).toEqual([]);
  expect(errors).toEqual([]);
});
