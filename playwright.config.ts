import { defineConfig } from '@playwright/test';

// The end-to-end tests open dist/blueprint.html straight from disk (file://), exactly like a
// double-click, with every network request blocked and counted. They run in Playwright's bundled
// Chromium (`npx playwright install chromium` once). `npm run test:e2e` runs them all;
// `npm run test:e2e -- threads` runs only the files whose name contains "threads".
// Every test has its own browser context (its own localStorage and IndexedDB), so they run in parallel.
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60_000,
  fullyParallel: true,
  workers: 8,
  reporter: 'list',
  use: { headless: true, viewport: { width: 1400, height: 860 }, acceptDownloads: true },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
});
