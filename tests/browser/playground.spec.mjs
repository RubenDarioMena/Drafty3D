import { test as base, expect, devices } from '@playwright/test';

const test = base.extend({
  // Offline-first: the playground may only ever fetch its own /learn/ files.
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

test.use({ ...devices['Pixel 7'] });

const counts = page => Promise.all(['verts', 'edges', 'faces'].map(kind => page.locator('#n-' + kind).textContent())).then(values => values.join('/'));

test('Playground: extrude a tapped face, adjust the distance without chaining, undo', async ({ page }) => {
  await page.goto('/learn/playground.html');
  await expect.poll(() => counts(page)).toBe('8/12/6');

  // Nothing selected: a short toast, never a crash.
  await page.locator('#tool-extrude').click();
  await expect(page.locator('#toast')).toHaveText('Select a face to extrude');
  await expect.poll(() => counts(page)).toBe('8/12/6');

  const box = await page.locator('#canvas').boundingBox();
  await page.locator('#canvas').click({ position: { x: box.width / 2, y: box.height / 2 } });
  await page.locator('#tool-extrude').click();
  await expect.poll(() => counts(page)).toBe('12/20/10');

  const distance = page.locator('#adjust input').first();
  await expect(page.locator('#adjust')).toContainText('Adjust Last Operation');
  await expect(distance).toHaveValue('0.5');
  await distance.fill('1.25');
  await expect.poll(() => counts(page)).toBe('12/20/10');
  await distance.fill('0.75');
  await expect.poll(() => counts(page)).toBe('12/20/10');

  await page.locator('#undo').click();
  await expect.poll(() => counts(page)).toBe('8/12/6');
  await expect(page.locator('#undo')).toBeDisabled();
});
