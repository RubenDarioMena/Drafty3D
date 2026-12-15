// Drafty3D Learn on a desktop with a mouse and keyboard (the course's first target): Level 1's
// interactive layer. Hints in steps (Hint → Show where → Show me), feedback that explains a wrong
// pick, the project blueprint, Watch's "your guess" moments and Blender's real shortcuts.
import { readFile } from 'node:fs/promises';
import { test as base, expect } from '@playwright/test';
import * as THREE from 'three';
import { applyCamera, toThree } from '../../learn/src/camera.js';

const test = base.extend({
  // Offline-first: the app may only ever fetch its own /learn/ files.
  requests: [async ({ page }, use) => {
    const outside = [];
    const errors = [];
    page.on('request', request => {
      const url = new URL(request.url());
      if (!url.pathname.startsWith('/learn/') && url.protocol !== 'data:' && url.protocol !== 'blob:') outside.push(request.url());
    });
    page.on('pageerror', error => errors.push(error.message));
    await use(outside);
    expect(outside, 'requests outside /learn/').toEqual([]);
    expect(errors, 'page errors').toEqual([]);
  }, { auto: true }],
});

test.use({ viewport: { width: 1440, height: 900 }, hasTouch: false, isMobile: false });

const timelineOf = async key => JSON.parse(await readFile(new URL(`../../learn/public/examples/${key}/timeline.json`, import.meta.url), 'utf8'));

async function screenPoint(page, camera, point) {
  const box = await page.locator('#viewport-canvas').boundingBox();
  const aspect = box.width / box.height;
  const view = camera.ortho ? new THREE.OrthographicCamera(-1, 1, 1, -1, -100, 100) : new THREE.PerspectiveCamera(30, aspect, 0.01, 100);
  applyCamera(view, camera, aspect);
  view.updateMatrixWorld();
  const projected = new THREE.Vector3(...toThree(point)).project(view);
  return { x: box.x + (projected.x + 1) / 2 * box.width, y: box.y + (1 - projected.y) / 2 * box.height };
}

async function clickAt(page, camera, point, options) {
  await page.waitForTimeout(900);
  const { x, y } = await screenPoint(page, camera, point);
  await page.mouse.click(x, y, options);
}

async function clickCenter(page, selector) {
  const box = await page.locator(selector).boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}

async function typeValue(page, id, value) {
  await page.locator(`[data-control="${id}"] .value`).click();
  await page.locator(`[data-control="${id}"] input`).fill(String(value));
  await page.keyboard.press('Enter');
}

test('desktop wording: mouse hints, click instead of tap, no on-screen Shift key', async ({ page }) => {
  await page.goto('/learn/#/lesson/basics/tower-tour');
  await expect(page.locator('#orbit-hint')).toHaveText(/Middle-drag to orbit/);
  await page.goto('/learn/#/lesson/basics/project-desk');
  await expect(page.locator('#viewport-keys')).toBeHidden();
});

test('a wrong pick explains itself: the object clicked, the menu item picked, the number typed', async ({ page }) => {
  const { steps } = await timelineOf('basics/arrange-blocks');
  await page.goto('/learn/#/lesson/basics/arrange-blocks');
  await expect(page.locator('#step-count')).toHaveText('Step 1 of 10');

  const canvas = await page.locator('#viewport-canvas').boundingBox();
  await page.waitForTimeout(900);
  await page.mouse.click(canvas.x + 40, canvas.y + 60);
  await expect(page.locator('#toast')).toHaveText('Click right on the object. Select the block.');
  // The marble is the other object: the learner hears which one they hit.
  const marble = steps[7].value;
  await clickAt(page, steps[0].camera, marble);
  await expect(page.locator('#toast')).toHaveText("That's Marble. Select the block.");
  await clickAt(page, steps[0].camera, steps[0].value);
  await expect(page.locator('#clue')).toHaveText('✓ Block selected.');

  // Rotate lives in the same submenu as Move: right menu, other item.
  await page.locator('[data-control="menu.object"]').click();
  await page.locator('[data-control="menu.object.transform"]').click();
  await page.locator('[data-control="menu.transform_object.rotate"]').click();
  await expect(page.locator('#toast')).toHaveText('Rotate turns the selection around an axis. Right menu: this step needs another item in it.');
  await page.locator('[data-control="menu.object"]').click();
  await page.locator('[data-control="menu.object.transform"]').click();
  await page.locator('[data-control="menu.transform_object.move"]').click();
  await expect(page.locator('#clue')).toHaveText('✓ Object ▸ Transform ▸ Move.');

  await typeValue(page, steps[2].id, 0.3);
  await expect(page.locator('#toast')).toHaveText('Move Z is 0.3 m now. The step asks for 0.5 m.');
  await typeValue(page, steps[2].id, 0.5);
  await expect(page.locator('#clue')).toHaveText('✓ Move Z: 0.5 m.');
});

test('hints in steps: the hint text with its keys, then "Show where", then Show me; the finish counts how', async ({ page }) => {
  await page.goto('/learn/#/lesson/basics/add-shapes');
  await expect(page.locator('#step-count')).toHaveText('Step 1 of 9');
  // In Level 1 the keys are part of what the learner recalls: hidden until a hint.
  await expect(page.locator('#shortcut')).toBeHidden();
  await expect(page.locator('#coach-hint')).toBeHidden();

  await page.locator('#hint').click();
  await expect(page.locator('#coach-hint')).toHaveText('Hint: Add menu in the header, then Mesh, then Cube. Shift A opens the Add menu.');
  await expect(page.locator('#hint')).toHaveText('Show where');
  await page.locator('#hint').click();
  await expect(page.locator('#hint')).toBeDisabled();
  await expect(page.locator('[data-control="menu.add"]')).toHaveClass(/coach-target/);
  await page.locator('[data-control="menu.add"]').click();
  await expect(page.locator('[data-control="menu.add.mesh"]')).toHaveClass(/coach-target/);
  await page.locator('[data-control="menu.add.mesh"]').click();
  await page.locator('[data-control="menu.mesh_add.cube"]').click();
  await expect(page.locator('#clue')).toHaveText('✓ Add ▸ Mesh ▸ Cube.');
  // A new step starts with a clean ladder.
  await expect(page.locator('#hint')).toHaveText('Hint');
  await expect(page.locator('.coach-target')).toHaveCount(0);

  await page.locator('#hint').click();
  await expect(page.locator('#coach-hint')).toHaveText('Hint: Size is the first field of the Adjust Last Operation panel.');
  await page.locator('#hint').click();
  await expect(page.locator('[data-control="redo.mesh.primitive_cube_add.size"]')).toHaveClass(/coach-target/);
  await page.locator('#help').click();
  await expect(page.locator('#clue')).toContainText('Shown:', { timeout: 15000 });
  await page.goto('/learn/#/');
  await expect(page.locator('[data-lesson="basics/add-shapes"]')).toContainText('Step 3 next');
  await page.goto('/learn/#/lesson/basics/add-shapes');
  await page.locator('#restart').click();
  await expect(page.locator('#step-count')).toHaveText('Step 1 of 9');
});

test('the project shows a blueprint and asks for goals, not paths', async ({ page }) => {
  await page.goto('/learn/#/lesson/basics/project-desk');
  await expect(page.locator('#blueprint')).toBeVisible();
  await expect(page.locator('#blueprint li.current')).toContainText('Desktop');
  await expect(page.locator('#step-text')).toHaveText('Start the desktop: add a cube.');
  await page.locator('[data-control="menu.add"]').click();
  await page.locator('[data-control="menu.add.mesh"]').click();
  await page.locator('[data-control="menu.mesh_add.cube"]').click();
  await expect(page.locator('#step-text')).toHaveText('Put it at the blueprint height.');
  await typeValue(page, 'redo.mesh.primitive_cube_add.location.z', 0.5);
  await expect(page.locator('#toast')).toHaveText('Location Z is 0.5 m now. The step asks for 0.7 m.');
});

test('Watch asks for a guess before key steps: a click answers, Next skips, the end counts the right ones', async ({ page }) => {
  await page.goto('/learn/#/lesson/basics/add-objects');
  await page.locator('#next').click();
  await expect(page.locator('#step-count')).toHaveText('Step 1 of 9 · Your guess');
  await expect(page.locator('#step-text')).toHaveText('Where would you go to add a cube?');
  await expect(page.locator('#next')).toHaveText('Skip ▶');
  // The click answers without opening the menu underneath.
  await clickCenter(page, '[data-control="menu.add"]');
  await expect(page.locator('#predict-banner')).toContainText('Right there');
  await expect(page.locator('.menu.header-menu h4')).toHaveText('Add', { timeout: 15000 });
  await expect(page.locator('#step-count')).toHaveText('Step 1 of 9', { timeout: 15000 });

  await page.locator('#next').click();
  await expect(page.locator('#step-count')).toHaveText('Step 2 of 9 · Your guess');
  await clickCenter(page, '.outliner-title');
  await expect(page.locator('#predict-banner')).toContainText('Not quite');
  await expect(page.locator('#step-count')).toHaveText('Step 2 of 9', { timeout: 15000 });

  // Skipping leaves no answer behind.
  await page.locator('#next').click();
  await expect(page.locator('#step-count')).toHaveText('Step 3 of 9', { timeout: 15000 });
  await page.locator('#next').click();
  await page.locator('#next').click();
  await page.locator('#next').click();
  await expect(page.locator('#step-count')).toHaveText('Step 6 of 9 · Your guess', { timeout: 15000 });
  await page.locator('#next').click();
  await expect(page.locator('#predict-banner')).toBeHidden();
  await page.locator('#scrubber').fill('8');
  await expect(page.locator('#step-text')).toContainText('Your guesses: 1 of 2 right.');
});

test('Blender\'s keys: G, an axis, a number and Enter, as in Blender; Tab and 3 in Edit Mode', async ({ page }) => {
  const { steps } = await timelineOf('basics/arrange-blocks');
  await page.goto('/learn/#/lesson/basics/arrange-blocks');
  await clickAt(page, steps[0].camera, steps[0].value);
  await expect(page.locator('#clue')).toHaveText('✓ Block selected.');

  await page.keyboard.press('g');
  await expect(page.locator('#clue')).toHaveText('✓ Object ▸ Transform ▸ Move.');
  await expect(page.locator('#keycast')).toContainText('Move · type a number');
  for (const key of ['z', '0', '.', '5', 'Enter']) await page.keyboard.press(key);
  await expect(page.locator('#clue')).toHaveText('✓ Move Z: 0.5 m.');
  await expect(page.locator('#keycast kbd')).toHaveText('Enter');

  // A key the lesson uses later explains itself like a menu pick.
  await page.keyboard.press('s');
  await expect(page.locator('#toast')).toHaveText('Scale makes the selection bigger or smaller. Right menu: this step needs another item in it.');
  // A key the lesson never uses says so.
  await page.keyboard.press('Shift+d');
  await expect(page.locator('#toast')).toHaveText('Duplicate Objects (Shift D) is not used in this lesson.');

  await page.keyboard.press('r');
  for (const key of ['z', '3', '0', 'Enter']) await page.keyboard.press(key);
  await expect(page.locator('#clue')).toHaveText('✓ Angle: 30°.');
  await page.keyboard.press('s');
  for (const key of ['z', '3', 'Enter']) await page.keyboard.press(key);
  await expect(page.locator('#clue')).toHaveText('✓ Scale Z: 3.000.');

  await clickAt(page, steps[6].camera, steps[7].value);
  await expect(page.locator('#clue')).toHaveText('✓ Marble selected.');
  // The wrong axis: the feedback names the field the step is about.
  await page.keyboard.press('g');
  for (const key of ['y', '1', '.', '5', 'Enter']) await page.keyboard.press(key);
  await expect(page.locator('#toast')).toHaveText('Move Y changed. This step is about Move X.');
  await page.keyboard.press('g');
  for (const key of ['x', '1', '.', '5', 'Enter']) await page.keyboard.press(key);
  await expect(page.locator('#step-count')).toHaveText('Finished');

  await page.goto('/learn/#/lesson/basics/modes-tower');
  await expect(page.locator('#step-count')).toHaveText('Step 1 of 8');
  await page.keyboard.press('Tab');
  await expect(page.locator('#clue')).toHaveText('✓ Edit Mode.');
  await page.keyboard.press('3');
  await expect(page.locator('#clue')).toHaveText('✓ Face select.');
});

test('free build in the Forma workspace: any order, Blender keys and Adjust Last Operation, goals judged on the bench itself', async ({ page }) => {
  await page.goto('/learn/#/');
  const card = page.locator('.build-card-home');
  await expect(card).toContainText('a park bench');
  await expect(card).toContainText('Build it your way · Not started');
  await card.getByRole('button', { name: 'Build' }).click();
  await expect(page).toHaveURL(/\/learn\/forma\.html\?challenge=bench$/);
  await expect(page.locator('#fx-outliner-list')).toContainText('The scene is empty.');
  await expect(page.locator('.fx-goals-count')).toHaveText('0 of 4');
  const goal = id => page.locator(`.fx-goal[data-goal="${id}"]`);
  const type = async (...keys) => { for (const key of keys) await page.keyboard.press(key); };
  const typed = async text => { await page.keyboard.type(text); await page.keyboard.press('Enter'); };
  const adjust = page.locator('#fx-adjust');

  await page.mouse.move(500, 450);
  await type('Shift+A');
  await page.locator('.fx-popup').getByRole('menuitem', { name: 'Cube', exact: true }).click();
  await type('s', 'x'); await typed('0.8');
  await type('s', 'y'); await typed('0.2');
  await type('s', 'z'); await typed('0.03');
  await type('g', 'z');
  await expect(page.locator('#fx-hints')).toContainText('Move along Z: move the mouse');
  await typed('0.4');
  await expect(goal('seat')).toContainText('Closest part is 1.6 m × 0.4 m × 0.06 m, top at 0.43 m.');
  // Adjust Last Operation reruns the move with the corrected number.
  await expect(adjust.locator('.fx-adjust-head span')).toHaveText('Move');
  const moveZ = adjust.locator('.fx-num-input').nth(2);
  await moveZ.click();
  await moveZ.fill('0.42');
  await moveZ.press('Enter');
  await expect(goal('seat')).toHaveClass(/is-done/);

  await goal('legs').getByRole('button', { name: 'Hint' }).click();
  await expect(goal('legs')).toContainText('Duplicate the seat with Shift D');
  await goal('legs').getByRole('button', { name: 'More help' }).click();
  await expect(goal('legs')).toContainText('From a new cube: S X 0.03');

  // A leg from a copy of the seat: Shift D, then the same keys.
  await type('Shift+D', 'x'); await typed('0.7');
  await type('s', 'x'); await typed('0.0375');
  await type('s', 'z'); await typed('6.5');
  await type('g', 'z', '-'); await typed('0.225');
  await expect(goal('legs')).toContainText('One leg is right. Put another under the other end.');
  await type('Shift+D', 'x', '-'); await typed('1.4');
  await expect(goal('legs')).toHaveClass(/is-done/);

  await page.locator('.fx-outliner-row[data-object="Cube"]').click();
  await type('Shift+D', 'y'); await typed('0.18');
  await type('s', 'y'); await typed('0.1');
  await type('s', 'z'); await typed('5');
  await type('g', 'z'); await typed('0.18');
  await type('r', 'x'); await typed('5');
  await expect(goal('back')).toContainText('The backrest is tilted 5° around X');
  await expect(adjust.locator('.fx-adjust-head span')).toHaveText('Rotate');
  const angle = adjust.locator('.fx-num-input').first();
  await angle.click();
  await angle.fill('15');
  await angle.press('Enter');
  await expect(goal('back')).toHaveClass(/is-done/);

  await page.locator('.fx-outliner-row[data-object="Cube"]').dblclick();
  await page.locator('.fx-popup input').fill('Seat');
  await page.locator('.fx-popup input').press('Enter');
  await expect(page.locator('#fx-toast')).toContainText('Bench built ✓ 2 hints used.');
  await expect(page.locator('#fx-goals')).toHaveClass(/is-complete/);

  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export for Blender (.glb)' }).click();
  expect((await download).suggestedFilename()).toBe('bench.glb');

  // Undo is Blender's: the name goes back, and the goal with it.
  await page.mouse.move(500, 450);
  await type('Control+z');
  await expect(goal('name')).not.toHaveClass(/is-done/);
  // The scene is saved in the browser: a reload brings it back.
  await page.waitForTimeout(1200);
  await page.reload();
  await expect(page.locator('.fx-outliner-row')).toHaveCount(4);
  await page.locator('.fx-brand').click();
  await expect(page.locator('.build-card-home')).toContainText('Done ✓');
});

test('"Where is it?": the real header menus and keys from memory; a miss explains, the round counts first tries', async ({ page }) => {
  const ui = JSON.parse(await readFile(new URL('../../learn/public/examples/blender-ui.json', import.meta.url), 'utf8'));
  const { pathText } = await import('../../learn/src/drill/drill.js');
  const { locate } = await import('../../learn/src/coach/feedback.js');
  await page.goto('/learn/#/');
  await page.locator('.drill-card-home').getByRole('button', { name: 'Drill' }).click();
  const keyOf = keys => keys.map(key => key.startsWith('Numpad ') ? key.replace(' ', '') : key.length === 1 ? key.toLowerCase() : key).join('+')
    .replace(/^Shift\+([a-z])$/, (_, letter) => `Shift+${letter.toUpperCase()}`);
  let first = null;
  for (let index = 1; index <= 8; index++) {
    await expect(page.locator('#drill-count')).toHaveText(`Question ${index} of 8`);
    const prompt = page.locator('#drill-prompt');
    const id = await prompt.getAttribute('data-item');
    const key = (await prompt.textContent()).startsWith('Press');
    if (index === 1) {
      first = locate(ui, id).label;
      if (key) {
        await page.keyboard.press('q');
        await expect(page.locator('#drill-feedback')).toHaveText('Q does nothing in Object Mode. Try again.');
      } else {
        await page.locator('#drill-header').getByRole('button', { name: 'Select' }).click();
        await page.locator('.drill-menu').getByRole('menuitem', { name: /^None/ }).click();
        await expect(page.locator('#drill-feedback')).toHaveClass(/wrong/);
      }
    }
    if (key) await page.keyboard.press(keyOf(locate(ui, id).shortcut));
    else {
      const [header, ...rest] = pathText(ui, id).split(' ▸ ');
      await page.locator('#drill-header').getByRole('button', { name: header, exact: true }).click();
      for (const [depth, label] of rest.entries()) {
        await page.locator('.drill-menu').nth(depth).getByRole('menuitem')
          .filter({ has: page.locator('span:first-child', { hasText: new RegExp(`^${label}$`) }) }).click();
      }
    }
    await expect(page.locator('#drill-feedback')).toHaveText(/^✓/);
  }
  await expect(page.locator('#drill-score')).toHaveText('7 of 8 on the first try.');
  await expect(page.locator('#drill-missed')).toContainText(first);
  await page.goto('/learn/#/');
  await expect(page.locator('.drill-card-home')).toContainText('Best: 7 of 8');
});

test('the skill map on the home page follows what was done, with a link to the next lesson', async ({ page }) => {
  await page.goto('/learn/#/');
  const skill = id => page.locator(`.skill-map li[data-skill="${id}"]`);
  await expect(page.locator('.skill-map li')).toHaveCount(7);
  await expect(skill('transform')).toContainText('Not yet');
  await page.evaluate(() => localStorage.setItem('drafty3d.learn.v1', JSON.stringify({ lessons: {
    'basics/move-rotate-scale': { completed: true }, 'basics/drill': { best: 7 } } })));
  await page.reload();
  await expect(skill('transform')).toContainText('Seen');
  await expect(skill('recall')).toContainText('On your own');
  await skill('transform').getByRole('link', { name: 'Practice' }).click();
  await expect(page).toHaveURL(/#\/lesson\/basics\/arrange-blocks$/);
});
