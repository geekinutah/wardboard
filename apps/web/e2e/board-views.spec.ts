import { expect, test, type Page } from './support/e2e-test.ts';
import { createProposal, uniqueProposalName } from './support/proposals.ts';

/** Wait for canvas CSS transform transitions and layout to settle before zooming. */
async function waitForCanvasSettled(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const layers = Array.from(document.querySelectorAll('.wb-canvas-layer'));
    await Promise.all(
      layers.flatMap((el) => el.getAnimations().map((animation) => animation.finished.catch(() => undefined))),
    );
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          resolve();
        });
      });
    });
  });
}

async function openProposal(page: Page, name: string): Promise<void> {
  const tab = page.getByRole('tab', { name, exact: true });
  await expect(tab).toBeVisible({ timeout: 15_000 });
  await tab.scrollIntoViewIfNeeded();
  await tab.click();
  await expect(tab).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByText('PROPOSED', { exact: true })).toBeVisible();
}

async function enterAaronicPriesthood(page: Page): Promise<void> {
  const tile = page.getByRole('article', { name: 'Young Men / Aaronic Priesthood' });
  await expect(tile).toBeVisible();
  await tile.scrollIntoViewIfNeeded();
  await waitForCanvasSettled(page);
  await tile.dblclick();
  await expect(page.locator('.wb-canvas-level')).toHaveText('Organization');
  await expect(page.locator('.wb-aaronic')).toBeVisible();
  await waitForCanvasSettled(page);
}

test('zoom into Aaronic Priesthood and change a counselor oversight on the real server; change persists after reload', async ({
  page,
}, testInfo) => {
  const proposalName = uniqueProposalName('Views', testInfo);
  await page.goto('/?layout=desktop');
  await expect(page.getByRole('status').filter({ hasText: 'Live' })).toBeVisible();
  await expect(page.getByRole('main').getByText('Server: ok')).toBeVisible();

  await createProposal(page, proposalName);
  await openProposal(page, proposalName);

  // Double click Young Men / Aaronic Priesthood
  await enterAaronicPriesthood(page);
  await expect(page.getByText('Presides by office · linked from Bishopric')).toBeVisible();

  // Find the Change button in Teachers Quorum
  const teachersSection = page.locator('.wb-aaronic-quorum').filter({ hasText: 'Teachers Quorum' });
  await expect(teachersSection.locator('.wb-aaronic-overseer')).toContainText('Overseen by First Counselor');
  const changeButton = teachersSection.getByRole('button', { name: 'Change' });
  await changeButton.scrollIntoViewIfNeeded();
  await changeButton.click();

  // Wait for the oversight editor to open, select Second Counselor, and confirm checked state before submitting.
  const overseerEditor = teachersSection.getByRole('group', { name: 'Overseer' });
  await expect(overseerEditor).toBeVisible();
  const secondCounselorRadio = overseerEditor.getByRole('radio', { name: 'Second Counselor' });
  await secondCounselorRadio.scrollIntoViewIfNeeded();
  await secondCounselorRadio.check();
  await expect(secondCounselorRadio).toBeChecked();
  const confirmButton = overseerEditor.getByRole('button', { name: 'Confirm' });
  await confirmButton.scrollIntoViewIfNeeded();
  await confirmButton.click();

  // Verify editor closed and updated overseer text is shown in the UI
  await expect(overseerEditor).toHaveCount(0);
  await expect(teachersSection.locator('.wb-aaronic-overseer')).toContainText('Second Counselor');

  // Reload page to verify persistence
  await page.reload();
  await expect(page.getByRole('status').filter({ hasText: 'Live' })).toBeVisible({ timeout: 15_000 });

  await openProposal(page, proposalName);

  // Zoom back into Aaronic Priesthood
  await enterAaronicPriesthood(page);

  // Verify change persisted after reload
  const reloadedTeachers = page.locator('.wb-aaronic-quorum').filter({ hasText: 'Teachers Quorum' });
  await expect(reloadedTeachers.locator('.wb-aaronic-overseer')).toContainText('Second Counselor');
});
