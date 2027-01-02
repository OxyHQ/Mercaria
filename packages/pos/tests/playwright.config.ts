import { defineConfig } from '@playwright/test';

/** Acceptance against the app's real Metro module graph (dev server, or an `expo export` served statically). */
export default defineConfig({
  testDir: '.',
  testMatch: '*.spec.ts',
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: 'list',
  outputDir: '../../../test-results/pos',
  use: {
    baseURL: process.env.POS_BASE_URL ?? 'http://localhost:8162',
    browserName: 'chromium',
    viewport: { width: 1000, height: 800 },
    locale: 'en-US',
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
});
