import path from 'node:path';
import { expect, type Page } from '@playwright/test';
import { test } from './capture-test.ts';
import { guiArtifactsDir } from '../checkout-server.ts';

const SCENARIO = 'auth';

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.clientWidth);
}

async function expectControlsAtLeast44(page: Page): Promise<void> {
  const controls = await page
    .locator('.wb-auth-card button, .wb-auth-card a')
    .evaluateAll((nodes) =>
      nodes.map((node) => {
        const rect = node.getBoundingClientRect();
        return {
          name: node.textContent.trim(),
          width: rect.width,
          height: rect.height,
        };
      }),
    );
  expect(controls.length).toBeGreaterThan(0);
  for (const control of controls) {
    expect(control.height, control.name).toBeGreaterThanOrEqual(44);
    expect(control.width, control.name).toBeGreaterThanOrEqual(44);
  }
}

test('auth sign-in preview states', async ({ page }, testInfo) => {
  const project = testInfo.project.name;
  const shot = async (state: string): Promise<void> => {
    await page.screenshot({
      path: path.join(guiArtifactsDir, SCENARIO, `${state}-${project}.png`),
      fullPage: true,
    });
  };

  await page.goto('/__preview/auth');
  await page.evaluate(async () => {
    await document.fonts.ready;
  });

  await expect(page.getByRole('heading', { level: 1, name: 'Sign in to WardBoard' })).toBeVisible();

  // 1. Google-only
  await page.getByRole('button', { name: 'Google only' }).click();
  await expect(page.getByRole('link', { name: 'Sign in with Google' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Sign in with Apple' })).toHaveCount(0);
  await expectNoHorizontalOverflow(page);
  await expectControlsAtLeast44(page);
  await shot('google-only');

  // 2. Google + Apple
  await page.getByRole('button', { name: 'Google + Apple' }).click();
  await expect(page.getByRole('link', { name: 'Sign in with Google' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Sign in with Apple' })).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await expectControlsAtLeast44(page);
  await shot('google-apple');

  // 3. Invite link banner
  await page.getByRole('button', { name: 'Invite link' }).click();
  await expect(page.getByText(/invited to WardBoard/i)).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await expectControlsAtLeast44(page);
  await shot('invite');

  // 4. Error alert (uninvited)
  await page.getByRole('button', { name: 'Error: uninvited' }).click();
  await expect(page.getByRole('alert')).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await expectControlsAtLeast44(page);
  await shot('error');

  // 5. Revoked session (403) with Sign out action
  await page.getByRole('button', { name: 'Revoked session (403)' }).click();
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await expectControlsAtLeast44(page);
  await shot('forbidden');
});
