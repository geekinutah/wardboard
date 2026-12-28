import { expect, test } from './support/e2e-test.ts';

test('switches boards through the sheet', async ({ page }) => {
  await page.goto('/__preview/phone-shell');
  await expect(page.getByRole('heading', { level: 1, name: 'Spring adjustments' })).toBeVisible();

  // Tap header button
  const headerBtn = page.getByRole('button', { name: /Switch board/i });
  await headerBtn.click();

  const dialog = page.getByRole('dialog', { name: 'Boards' });
  await expect(dialog).toBeVisible();

  // Tap Current
  await dialog.getByRole('button', { name: /Current/ }).click();
  await expect(dialog).not.toBeVisible();

  // Header shows CURRENT and Current
  const header = page.locator('header.wb-phone-shell-header');
  await expect(header).toContainText('CURRENT');
  await expect(header.getByRole('heading', { level: 1, name: 'Current' })).toBeVisible();

  // Changes tab has no count
  const nav = page.getByRole('navigation', { name: 'Board sections' });
  await expect(nav.getByRole('button', { name: 'Changes' })).toBeVisible();
  await expect(nav.getByRole('button', { name: /Changes ·/ })).toHaveCount(0);
});

test('bottom tabs switch content and stay visible', async ({ page }) => {
  await page.goto('/__preview/phone-shell');

  const nav = page.getByRole('navigation', { name: 'Board sections' });
  await expect(nav).toBeVisible();

  // Tap Dugout
  await nav.getByRole('button', { name: /Dugout/ }).click();
  await expect(page.getByText('Dugout tab content')).toBeVisible();

  // The nav's bounding box bottom equals the viewport bottom (within 1px)
  const navBox = await nav.boundingBox();
  expect(navBox).not.toBeNull();
  const viewportSize = page.viewportSize();
  expect(viewportSize).not.toBeNull();
  if (navBox !== null && viewportSize !== null) {
    const bottom = navBox.y + navBox.height;
    expect(Math.abs(bottom - viewportSize.height)).toBeLessThanOrEqual(1);
  }

  // and document.documentElement.scrollWidth <= innerWidth
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.innerWidth);
});

test('Settings link is visible on phone, meets 44px touch target, and navigates to /settings', async ({ page }, testInfo) => {
  test.skip(!testInfo.project.name.startsWith('phone'), 'phone layout applies to the phone projects');

  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'Current' })).toBeVisible();

  const header = page.locator('header.wb-phone-shell-header');
  const settingsLink = header.getByRole('link', { name: 'Settings' });
  await expect(settingsLink).toBeVisible();
  await expect(settingsLink).toHaveAttribute('href', '/settings');

  const box = await settingsLink.boundingBox();
  expect(box).not.toBeNull();
  if (box !== null) {
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.width).toBeGreaterThanOrEqual(44);
  }

  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.innerWidth);

  await page.evaluate(() => {
    (window as unknown as { __noReload?: boolean }).__noReload = true;
  });

  await settingsLink.click();
  await expect(page).toHaveURL(/\/settings$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { __noReload?: boolean }).__noReload)).toBe(true);

  await page.getByRole('button', { name: '← Back to board' }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('navigation', { name: 'Board sections' })).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { __noReload?: boolean }).__noReload)).toBe(true);
});
