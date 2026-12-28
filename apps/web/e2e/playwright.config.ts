import { defineConfig } from '@playwright/test';
import { GUI_CAPTURE_ENV } from './checkout-server.ts';

// Viewports and projects follow docs/gui-verification.md exactly.
// `WARDBOARD_GUI_CAPTURE=1` (set by `gui:capture`) runs only the capture
// scenarios in e2e/gui/; otherwise the e2e suite runs and e2e/gui/ is excluded.
const capture = process.env[GUI_CAPTURE_ENV] === '1';

const phone = {
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
  deviceScaleFactor: 3,
} as const;

const PHONE_ONLY_SPECS = [
  'phone-changes-live.spec.ts',
  'phone-editing.spec.ts',
  'phone-profile.spec.ts',
  'phone-search-live.spec.ts',
  'worker-isolation.spec.ts',
];

const DESKTOP_ONLY_SPECS = ['capture-isolation.spec.ts', 'person-photo.spec.ts'];

const DESKTOP_AND_PHONE_CHROMIUM_SPECS = [
  'first-import.spec.ts',
  'import-review.spec.ts',
  'import-settings.spec.ts',
  'member-list-import.spec.ts',
  'photo-bundle.spec.ts',
];

const DESKTOP_AND_TV_SPECS = ['portraits.spec.ts'];

const NON_TV_SPECS = ['accepted.spec.ts', 'summary.spec.ts', 'tags.spec.ts'];

function projectIgnore(extra: string[]): { testIgnore: string[] } | Record<string, never> {
  if (capture) return {};
  return { testIgnore: ['gui/**', ...extra] };
}

export default defineConfig({
  testDir: '.',
  testMatch: capture ? ['gui/**/*.capture.ts'] : ['**/*.spec.ts'],
  testIgnore: capture ? [] : ['gui/**'],
  outputDir: '../test-results',
  forbidOnly: true,
  retries: 0,
  reporter: 'list',
  globalSetup: './global-setup.ts',
  use: {
    headless: true,
  },
  projects: [
    {
      name: 'desktop-chromium',
      use: { browserName: 'chromium', viewport: { width: 1440, height: 900 } },
      ...projectIgnore([...PHONE_ONLY_SPECS]),
    },
    {
      name: 'phone-chromium',
      use: { browserName: 'chromium', ...phone },
      ...projectIgnore([...DESKTOP_ONLY_SPECS, ...DESKTOP_AND_TV_SPECS]),
    },
    {
      name: 'phone-webkit',
      use: { browserName: 'webkit', ...phone },
      ...projectIgnore([...DESKTOP_ONLY_SPECS, ...DESKTOP_AND_TV_SPECS, ...DESKTOP_AND_PHONE_CHROMIUM_SPECS]),
    },
    {
      name: 'tv-chromium',
      use: { browserName: 'chromium', viewport: { width: 1920, height: 1080 } },
      ...projectIgnore([
        ...PHONE_ONLY_SPECS,
        ...DESKTOP_ONLY_SPECS,
        ...DESKTOP_AND_PHONE_CHROMIUM_SPECS,
        ...NON_TV_SPECS,
      ]),
    },
  ],
});
