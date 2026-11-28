import { defineConfig } from '@playwright/test';

// The end-to-end tests open dist/blueprint.html straight from disk (file://), exactly like a
// double-click, with every network request blocked and counted. Run `npm run test:e2e` (Chrome).
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  reporter: 'list',
  use: { headless: true, viewport: { width: 1400, height: 860 }, acceptDownloads: true },
  // Chrome is the required browser. Edge (same engine) runs too where it is installed: `npx playwright test --project=edge`.
  projects: [
    { name: 'chrome', use: { browserName: 'chromium', channel: 'chrome' } },
    { name: 'edge', use: { browserName: 'chromium', channel: 'msedge' } },
  ],
});
