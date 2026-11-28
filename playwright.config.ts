import { defineConfig } from '@playwright/test';

// The end-to-end tests open dist/blueprint.html straight from disk (file://), exactly like a
// double-click, with every network request blocked and counted. Run `npm run test:e2e`.
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  reporter: 'list',
  use: { headless: true, viewport: { width: 1400, height: 860 }, acceptDownloads: true },
  projects: [
    { name: 'edge', use: { browserName: 'chromium', channel: 'msedge' } },
    { name: 'chrome', use: { browserName: 'chromium', channel: 'chrome' } },
    { name: 'firefox', use: { browserName: 'firefox' } },
  ],
});
