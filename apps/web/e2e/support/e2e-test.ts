import {
  expect,
  test as base,
  type Browser,
  type BrowserContext,
  type Locator,
  type Page,
  type TestInfo,
} from '@playwright/test';
import { startCheckoutServer, type CheckoutServer } from '../checkout-server.ts';

type WorkerFixtures = {
  e2eServer: CheckoutServer;
};

/**
 * Playwright `test` extended with a worker-scoped CheckoutServer fixture.
 * Each Playwright worker gets its own ephemeral server and SQLite data
 * directory, avoiding cross-worker state contention.
 */
export const test = base.extend<object, WorkerFixtures>({
  e2eServer: [
    // Playwright requires object destructuring for the first fixture parameter.
    // eslint-disable-next-line no-empty-pattern
    async ({}, use) => {
      const server = await startCheckoutServer();
      try {
        await use(server);
      } finally {
        await server.stop();
      }
    },
    { auto: true, scope: 'worker' },
  ],
  baseURL: async ({ e2eServer }, use) => {
    await use(e2eServer.url);
  },
});

export { expect, type Browser, type BrowserContext, type Locator, type Page, type TestInfo };
