import { expect, test, type Page } from './support/e2e-test.ts';

/*
 * T-125: each Playwright project runs in its own worker with an isolated
 * CheckoutServer and SQLite data directory. Two phone projects mutating the
 * same ward-wide member note must neither see each other's writes nor collide.
 * Cal Sample is not mutated by any other integrated e2e spec.
 */

async function openCalProfile(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'Current' })).toBeVisible();
  await page.getByRole('button', { name: /^Bishopric,/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Bishopric' })).toBeVisible();
  await page.getByRole('button', { name: 'Cal Sample, Second Counselor' }).click();
  await page.getByRole('dialog', { name: /^Cal Sample/ }).getByRole('button', { name: 'Profile, note & photo' }).click();
  await expect(page.getByRole('dialog', { name: 'Profile · Cal Sample' })).toBeVisible();
}

test('two projects mutate ward-wide member note without colliding', async ({ page, baseURL }, testInfo) => {
  expect(baseURL).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
  const note = `Worker isolation note · ${testInfo.project.name}`;

  await openCalProfile(page);
  const profile = page.getByRole('dialog', { name: 'Profile · Cal Sample' });
  const noteBox = profile.getByRole('textbox', { name: 'Note' });
  if (testInfo.repeatEachIndex === 0) {
    await expect(noteBox).toHaveValue('');
  }
  await noteBox.fill(note);
  await profile.getByRole('button', { name: 'Save' }).click();
  await expect(profile).toHaveCount(0);

  await openCalProfile(page);
  await expect(page.getByRole('dialog', { name: 'Profile · Cal Sample' }).getByRole('textbox', { name: 'Note' })).toHaveValue(note);
});
