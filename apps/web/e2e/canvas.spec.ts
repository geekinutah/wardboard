import { expect, test, type Locator, type Page } from './support/e2e-test.ts';

async function openGallery(page: Page): Promise<Locator> {
  await page.goto('/__gallery');
  const section = page.getByRole('region', { name: 'Canvas', exact: true });
  await section.scrollIntoViewIfNeeded();
  await expect(section.locator('.wb-canvas-level')).toHaveText('Ward');
  return section;
}

function levelLabel(section: Locator): Locator {
  return section.locator('.wb-canvas-level');
}

async function pageOverflow(page: Page): Promise<{ scrollWidth: number; clientWidth: number }> {
  return page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
}

test('double-click tile, then group, then Esc twice', async ({ page }) => {
  const section = await openGallery(page);
  const level = levelLabel(section);

  await section.locator('[data-zoom-target="org:primary"]').dblclick();
  await expect(level).toHaveText('Organization');

  await section.locator('[data-zoom-target="group:teachers"]').dblclick();
  await expect(level).toHaveText('Group');

  await section.locator('.wb-canvas').focus();
  await page.keyboard.press('Escape');
  await expect(level).toHaveText('Organization');

  await section.locator('.wb-canvas').focus();
  await page.keyboard.press('Escape');
  await expect(level).toHaveText('Ward');
});

test('mouse wheel does not zoom the canvas', async ({ page }, testInfo) => {
  const section = await openGallery(page);
  const level = levelLabel(section);
  const layer = section.locator('.wb-canvas-layer');
  const primary = section.locator('[data-zoom-target="org:primary"]');
  await primary.scrollIntoViewIfNeeded();
  const initialStyle = await layer.getAttribute('style');

  const prevented = await primary.evaluate((el) => {
    const event = new WheelEvent('wheel', { deltaY: -500, bubbles: true, cancelable: true });
    el.dispatchEvent(event);
    return event.defaultPrevented;
  });
  expect(prevented).toBe(false);

  // Playwright rejects page.mouse.wheel on mobile WebKit; the synthetic check above covers it.
  if (testInfo.project.name !== 'phone-webkit') {
    const box = await primary.boundingBox();
    if (box === null) throw new Error('Primary tile has no box');
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, -500);
    await page.mouse.wheel(0, 500);
  }

  await expect(level).toHaveText('Ward');
  expect(await layer.getAttribute('style')).toBe(initialStyle);
});

test('Zoom in button enters level 2 for selected tile', async ({ page }) => {
  const section = await openGallery(page);
  const level = levelLabel(section);
  const zoomIn = section.getByRole('button', { name: 'Zoom in' });

  await section.locator('[data-zoom-target="org:primary"]').click();
  await expect(section.getByText('Selected: Primary', { exact: true })).toBeVisible();

  await zoomIn.click();
  await expect(level).toHaveText('Ward');
  await zoomIn.click();
  await expect(level).toHaveText('Ward');
  await zoomIn.click();
  await expect(level).toHaveText('Organization');
  await expect(section.locator('[data-zoom-target="group:teachers"]')).toBeVisible();
});

test('Fit ward from level 3', async ({ page }) => {
  const section = await openGallery(page);
  const level = levelLabel(section);

  await section.locator('[data-zoom-target="org:primary"]').dblclick();
  await expect(level).toHaveText('Organization');
  await section.locator('[data-zoom-target="group:teachers"]').dblclick();
  await expect(level).toHaveText('Group');

  await section.getByRole('button', { name: 'Fit ward' }).click();
  await expect(level).toHaveText('Ward');
  await expect(section.locator('[data-zoom-target="org:primary"]')).toBeVisible();
});

test('canvas viewport allows vertical touch scroll without horizontal overflow', async ({ page }) => {
  const section = await openGallery(page);
  const touchAction = await section
    .locator('.wb-canvas-viewport')
    .evaluate((el) => getComputedStyle(el).touchAction);
  expect(touchAction).toBe('pan-y');

  const overflow = await pageOverflow(page);
  expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.clientWidth);
});
