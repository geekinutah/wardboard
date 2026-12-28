import path from 'node:path';
import { expect, type Page } from '@playwright/test';
import { test } from './capture-test.ts';
import { guiArtifactsDir } from '../checkout-server.ts';

const SCENARIO = 'phone-app';

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.clientWidth);
}

test('phone app at the root', async ({ page }, testInfo) => {
  const project = testInfo.project.name;
  const shot = async (state: string): Promise<void> => {
    await page.screenshot({ path: path.join(guiArtifactsDir, SCENARIO, `${state}-${project}.png`), fullPage: true });
  };

  await page.goto('/');
  await page.evaluate(async () => {
    await document.fonts.ready;
  });

  if (!project.startsWith('phone')) {
    // Wide screens keep the desktop shell unchanged.
    await expect(page.getByRole('tablist', { name: 'Boards' })).toBeVisible();
    await expect(page.getByRole('status').filter({ hasText: 'Live' })).toBeVisible();
    await shot('desktop');
    return;
  }

  await expect(page.getByRole('heading', { level: 1, name: 'Current' })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Live' })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Primary,/ })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Current is read-only' })).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await shot('board');

  await page.getByRole('button', { name: /Switch board/ }).click();
  await expect(page.getByRole('dialog', { name: 'Boards' })).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Boards' }).getByRole('button', { name: 'Options for Spring adjustments' })).toBeVisible();
  await shot('switcher');

  await page.getByRole('dialog', { name: 'Boards' }).getByRole('button', { name: /^Spring adjustments/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Spring adjustments' })).toBeVisible();
  await expect(page.getByText(/\+[1-9]\d* callings? · −[1-9]\d* releases? · \d+ vacant/)).toBeVisible();
  await expect(
    page.getByRole('navigation', { name: 'Board sections' }).getByRole('button', { name: /^Changes · [1-9]\d*$/ }),
  ).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await shot('proposal');

  // The proposal tab reads "Changes · N". Current's tab is exactly "Changes".
  await page.getByRole('button', { name: /Switch board/ }).click();
  await page.getByRole('dialog', { name: 'Boards' }).getByRole('button', { name: /^Current/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Current' })).toBeVisible();
  await page.getByRole('navigation', { name: 'Board sections' }).getByRole('button', { name: 'Changes', exact: true }).click();
  await expect(
    page.getByText('Current is the baseline reference board and has no proposed changes.'),
  ).toBeVisible();
  await expect(page.getByRole('region', { name: 'Current is read-only' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Use desktop layout' })).toHaveCount(0);
  await expectNoHorizontalOverflow(page);
  await shot('changes-current');
});
