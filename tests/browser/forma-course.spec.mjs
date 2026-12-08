import { test, expect } from '@playwright/test';

// On a desktop browser, Levels 1 to 3 of the course run on the Forma engine inside the
// Blender-style workspace. These tests use the real UI: menus, Adjust Last Operation, Outliner.

const watchErrors = page => {
  const errors = [];
  page.on('pageerror', error => errors.push(String(error)));
  page.on('console', message => { if (message.type() === 'warning' && message.text().startsWith('Lesson')) errors.push(message.text()); });
  return errors;
};
const lesson = page => page.evaluate(() => {
  const player = window.formaUI.lesson;
  return { index: player.index, total: player.timeline.steps.length, misses: player.misses };
});

test('a Level 1 lesson opens in the Blender-style UI on desktop; ?player=simple keeps the simple player', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/learn/#/lesson/basics/add-objects');
  await expect(page).toHaveURL(/\/learn\/forma-blender\.html#\/lesson\/basics\/add-objects$/);
  await page.waitForFunction(() => window.formaUI?.lesson);
  await expect(page.locator('.bl-lesson')).toContainText('Watch');
  await expect(page.locator('#bl-statusbar')).toContainText('Lesson (not saved)');

  // The simple player stays available, and remembers the choice.
  await page.goto('/learn/?player=simple#/lesson/basics/add-objects');
  await expect(page.locator('#lesson')).toBeVisible();
  await expect(page).toHaveURL(/\/learn\/#\/lesson\/basics\/add-objects$/);
  await page.goto('/learn/#/lesson/basics/fence');
  await expect(page.locator('#lesson')).toBeVisible();
  await expect(page.locator('#player-switch')).toBeVisible();
  await page.locator('#player-switch').click();
  await expect(page).toHaveURL(/forma-blender\.html#\/lesson\/basics\/fence$/);

  // Sculpting (Level 4) stays on the prerecorded player.
  await page.goto('/learn/#/lesson/sculpt/pebble-buddy');
  await expect(page.locator('#lesson')).toBeVisible();
  await expect(page.locator('#player-switch')).toBeHidden();
  expect(errors).toEqual([]);
});

test('Watch plays each step on the live engine through the real menus and Adjust Last Operation', async ({ page }) => {
  const errors = watchErrors(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/learn/forma-blender.html#/lesson/basics/add-objects');
  await page.waitForFunction(() => window.formaUI?.lesson);
  const objects = () => page.evaluate(() => window.formaUI.engine.snapshot().objects.length);
  const before = await objects();
  const { total } = await lesson(page);
  for (let step = 0; step < total; step++) {
    await page.locator('.bl-lesson-btn.is-primary').click();
    await page.waitForFunction(() => !window.formaUI.lesson.busy);
    if (step === 0) {
      expect(await objects()).toBe(before + 1);
      await expect(page.locator('#bl-adjust')).toBeVisible();
    }
  }
  await expect(page.locator('.bl-lesson')).toContainText('Finished');
  expect((await lesson(page)).misses).toEqual([]);
  expect(errors).toEqual([]);

  // Progress is shared with the course map.
  await page.goto('/learn/#/level/basics');
  await expect(page.locator('#modules')).toContainText('Watched ✓');
});

test('Your turn: the Add menu and Adjust Last Operation by hand, then Show me', async ({ page }) => {
  const errors = watchErrors(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/learn/forma-blender.html#/lesson/basics/add-shapes');
  await page.waitForFunction(() => window.formaUI?.lesson);
  await expect(page.locator('.bl-lesson')).toContainText('Add a cube.');

  // Step 1: Add ▸ Mesh ▸ Cube in the 3D Viewport header.
  await page.locator('#bl-v3d-left .bl-menubar-item', { hasText: /^Add$/ }).click();
  await page.locator('.bl-menu .bl-menu-item', { hasText: /^Mesh/ }).first().click();
  await page.locator('.bl-menu .bl-menu-item', { hasText: /^Cube/ }).click();
  await expect.poll(async () => (await lesson(page)).index).toBe(1);

  // Step 2: Size 1.5 m in Adjust Last Operation.
  await expect(page.locator('.bl-lesson')).toContainText('Size to 1.5');
  const size = page.locator('#bl-adjust-body .fx-field', { hasText: /^Size/ }).locator('.fx-num-input');
  await size.click();
  await size.fill('1.5');
  await size.press('Enter');
  await expect.poll(async () => (await lesson(page)).index).toBe(2);

  // Step 3 with Show me: the cursor does it in the UI, and it counts as a help.
  await page.locator('button.bl-lesson-btn', { hasText: 'Show me' }).click();
  await expect.poll(async () => (await lesson(page)).index).toBe(3);
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('drafty3d.learn.v1')).lessons['basics/add-shapes']);
  expect(saved).toMatchObject({ solved: 3, helps: 1, completed: false });

  // Reopening the lesson resumes at step 4.
  await page.reload();
  await page.waitForFunction(() => window.formaUI?.lesson);
  expect((await lesson(page)).index).toBe(3);
  expect(errors).toEqual([]);
});

test('Your turn with modifier menus: Boolean\'s Object and Operation, picked in the Properties editor', async ({ page }) => {
  const errors = watchErrors(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  // Resume after step 2 (tab opened, Boolean added), as a learner coming back would.
  await page.goto('/learn/#/');
  await page.evaluate(() => localStorage.setItem('drafty3d.learn.v1', JSON.stringify({ lessons: { 'modifiers/boolean-lantern': { solved: 2, helps: 0, completed: false } } })));
  await page.goto('/learn/forma-blender.html#/lesson/modifiers/boolean-lantern');
  await page.waitForFunction(() => window.formaUI?.lesson);
  expect((await lesson(page)).index).toBe(2);

  const boolean = page.locator('#bl-props-content .bl-modifier', { hasText: 'Boolean' });
  const field = label => boolean.locator('.fx-field', { has: page.locator('.fx-field-label', { hasText: new RegExp(`^${label}$`) }) }).locator('select');
  await field('Object').selectOption('Window');
  await expect.poll(async () => (await lesson(page)).index).toBe(3);
  await field('Operation').selectOption('UNION');
  await expect.poll(async () => (await lesson(page)).index).toBe(4);
  await field('Operation').selectOption('DIFFERENCE');
  await expect(page.locator('.bl-lesson')).toContainText('Finished');
  const modifier = await page.evaluate(() => window.formaUI.engine.document.objects.find(o => o.name === window.formaUI.engine.snapshot().active).modifiers[0]);
  expect(modifier).toMatchObject({ type: 'BOOLEAN', object: 'Window', operation: 'DIFFERENCE' });
  expect(errors).toEqual([]);
});
