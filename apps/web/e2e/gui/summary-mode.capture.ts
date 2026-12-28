import path from 'node:path';
import { expect } from '@playwright/test';
import { test } from './capture-test.ts';
import { guiArtifactsDir } from '../checkout-server.ts';

const SCENARIO = 'summary-mode';

test('summary-mode', async ({ page }, testInfo) => {
  await page.goto('/?layout=desktop');
  await expect(page.getByRole('status').filter({ hasText: 'Live' })).toBeVisible();

  // Switch to the fixture proposal
  await page.getByRole('tab', { name: 'Spring adjustments' }).click();
  await expect(page.getByRole('tab', { name: 'Spring adjustments' })).toHaveAttribute('aria-selected', 'true');

  // Open Summary (verify seeded non-zero diff is rendered before screenshot)
  await page.getByRole('button', { name: 'Summary' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Spring adjustments' })).toBeVisible();
  await expect(page.getByText('Jay Storybook')).toBeVisible();
  await expect(page.getByText('Ezra Imaginary')).toBeVisible();

  // Project names are `<viewport>-<browser>` (docs/gui-verification.md).
  await page.screenshot({
    path: path.join(guiArtifactsDir, SCENARIO, `${testInfo.project.name}.png`),
    fullPage: true,
  });
});
