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

// The same workspace on a desktop: Blender's mouse and keys, Outliner and Properties on the right.
test.describe('desktop', () => {
  test.use({ viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false, deviceScaleFactor: 1,
    userAgent: devices['Desktop Chrome'].userAgent });

  test('Forma workspace on a desktop: Blender mouse, keys, views and menus', async ({ page }) => {
    const external = [];
    const errors = [];
    page.on('request', request => {
      const url = new URL(request.url());
      if (url.protocol !== 'data:' && !url.pathname.startsWith('/learn/')) external.push(request.url());
    });
    page.on('pageerror', error => errors.push(String(error)));
    await page.goto('/learn/forma.html');
    await page.waitForFunction(() => window.formaUI);
    await expect(page.locator('body')).toHaveClass(/fx-desktop/);
    await expect(page.locator('#fx-hints')).toContainText('Shift A');
    const view = () => page.evaluate(() => ({ ...window.formaUI.view.state }));
    const snap = () => page.evaluate(() => window.formaUI.engine.snapshot());
    const canvas = await page.locator('#fx-canvas').boundingBox();
    const at = (x, y) => [canvas.x + x, canvas.y + y];
    const screenOf = point => page.evaluate(p => window.formaUI.view.worldToScreen(p), point).then(s => (Array.isArray(s) ? s : [s.x, s.y]));

    // Shift A adds at the 3D view; two cubes side by side.
    await page.mouse.move(...at(400, 400));
    await page.keyboard.press('Shift+A');
    await page.locator('.fx-popup').getByRole('menuitem', { name: 'Cube', exact: true }).click();
    await page.keyboard.press('Shift+D');
    await page.keyboard.press('x');
    await page.keyboard.type('3');
    await page.keyboard.press('Enter');
    expect((await snap()).objects.map(object => object.name)).toEqual(['Cube', 'Cube.001']);
    await page.keyboard.press('Home');

    // Middle drag orbits, Shift + middle drag pans, the wheel zooms, Alt + left drag orbits too.
    let before = await view();
    await page.mouse.move(...at(300, 300));
    await page.mouse.down({ button: 'middle' });
    await page.mouse.move(...at(380, 320), { steps: 5 });
    await page.mouse.up({ button: 'middle' });
    let after = await view();
    expect(after.azimuth).not.toBe(before.azimuth);
    expect(after.pivot).toEqual(before.pivot);
    before = after;
    await page.keyboard.down('Shift');
    await page.mouse.down({ button: 'middle' });
    await page.mouse.move(...at(330, 340), { steps: 5 });
    await page.mouse.up({ button: 'middle' });
    await page.keyboard.up('Shift');
    after = await view();
    expect(after.pivot).not.toEqual(before.pivot);
    expect(after.azimuth).toBe(before.azimuth);
    await page.mouse.wheel(0, 300);
    expect((await view()).distance).toBeGreaterThan(after.distance);
    before = await view();
    await page.keyboard.down('Alt');
    await page.mouse.move(...at(300, 300));
    await page.mouse.down();
    await page.mouse.move(...at(260, 300), { steps: 4 });
    await page.mouse.up();
    await page.keyboard.up('Alt');
    expect((await view()).azimuth).not.toBe(before.azimuth);
    await page.keyboard.press('Home');

    // Click selects, Shift click adds, empty space deselects, a left drag box selects.
    const [ax, ay] = await screenOf([0, 0, 0]);
    const [bx, by] = await screenOf([3, 0, 0]);
    await page.mouse.click(...at(ax, ay));
    expect((await snap()).selected).toEqual(['Cube']);
    await page.keyboard.down('Shift');
    await page.mouse.click(...at(bx, by));
    await page.keyboard.up('Shift');
    expect((await snap()).selected.sort()).toEqual(['Cube', 'Cube.001']);
    await page.mouse.click(...at(20, canvas.height - 20));
    expect((await snap()).selected).toEqual([]);
    await page.mouse.move(...at(Math.min(ax, bx) - 120, Math.min(ay, by) - 120));
    await page.mouse.down();
    await page.mouse.move(...at(Math.max(ax, bx) + 120, Math.max(ay, by) + 120), { steps: 6 });
    await expect(page.locator('.fx-box')).toBeVisible();
    await page.mouse.up();
    expect((await snap()).selected.sort()).toEqual(['Cube', 'Cube.001']);
    await expect(page.locator('.fx-outliner-row.is-selected')).toHaveCount(2);

    // Esc and right click cancel a move; the Item panel shows where the object is.
    await page.locator('.fx-outliner-row[data-object="Cube"]').click();
    await page.mouse.move(...at(400, 400));
    await page.keyboard.press('g');
    await page.mouse.move(...at(520, 380), { steps: 4 });
    await page.keyboard.press('Escape');
    await expect(page.locator('#fx-props-body')).toContainText('Location');
    await expect(page.locator('#fx-props-body .fx-item-value').first()).toHaveText('X0 m');
    await page.keyboard.press('g');
    await page.mouse.move(...at(520, 380), { steps: 4 });
    await page.mouse.click(...at(520, 380), { button: 'right' });
    await expect(page.locator('#fx-props-body .fx-item-value').first()).toHaveText('X0 m');
    await expect(page.locator('.fx-popup')).toHaveCount(0);

    // Numpad views are orthographic, as Blender's auto perspective; the gizmo's axes do the same.
    await page.keyboard.press('Numpad1');
    expect(await view()).toMatchObject({ azimuth: 0, elevation: 0, projection: 'ORTHO' });
    await page.locator('.fx-gizmo-axis[data-view="TOP"]').click();
    expect(await view()).toMatchObject({ elevation: 90, projection: 'ORTHO' });
    await page.mouse.move(...at(300, 300));
    await page.mouse.down({ button: 'middle' });
    await page.mouse.move(...at(340, 330), { steps: 4 });
    await page.mouse.up({ button: 'middle' });
    expect((await view()).projection).toBe('PERSP');
    await page.keyboard.press('Home');

    // Right click opens the context menu; F3 searches every operator of the mode.
    await page.mouse.click(...at(ax, ay), { button: 'right' });
    await expect(page.locator('.fx-popup h3')).toHaveText('Object Context Menu');
    await page.locator('.fx-popup').getByRole('menuitem', { name: 'Shade Smooth' }).click();
    expect((await snap()).history.lastCommand.id).toBe('object.shade_smooth');

    // Edit Mode: Tab, 3 for faces, click a face, E extrudes, Ctrl B bevels, X asks what to delete.
    await page.keyboard.press('Tab');
    await page.keyboard.press('3');
    expect(await snap()).toMatchObject({ mode: 'EDIT', selectMode: 'FACE' });
    await page.keyboard.press('Alt+a');
    const [fx, fy] = await screenOf([0, 0, 1]);
    await page.mouse.click(...at(fx, fy));
    expect((await snap()).edit.selectedFaces).toBe(1);
    await page.keyboard.press('e');
    expect((await snap()).history.lastCommand.id).toBe('mesh.extrude_region_shrink_fatten');
    await page.keyboard.press('Control+b');
    expect((await snap()).history.lastCommand.id).toBe('mesh.bevel');
    await page.keyboard.press('F3');
    await page.keyboard.type('subdivide');
    await expect(page.locator('.fx-popup-item.is-hot')).toContainText('Subdivide');
    await page.keyboard.press('Escape');
    await page.keyboard.press('x');
    await expect(page.locator('.fx-popup h3')).toHaveText('Delete');
    await page.locator('.fx-popup').getByRole('menuitem', { name: 'Faces' }).click();
    expect((await snap()).history.lastCommand.id).toBe('mesh.delete');

    // F1 lists the keys; the Learn link goes back to the course.
    await page.keyboard.press('F1');
    await expect(page.locator('.fx-keys')).toContainText('Keyboard and mouse, as in Blender');
    await page.keyboard.press('Escape');
    await expect(page.locator('.fx-keys')).toHaveCount(0);
    await expect(page.locator('.fx-brand')).toHaveAttribute('href', './#/');

    expect(external).toEqual([]);
    expect(errors).toEqual([]);
  });
});
