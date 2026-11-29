import { defineConfig } from '@playwright/test';
import { availableParallelism } from 'node:os';

// The end-to-end tests open dist/blueprint.html straight from disk (file://), exactly like a
// double-click, with every network request blocked and counted. Run `npm run test:e2e` (Chrome);
// `npm run test:e2e -- threads` runs only the files whose name contains "threads".
// Every test has its own browser context (its own localStorage and IndexedDB), so they run in parallel:
// one worker per CPU core, at least 4. They all share one Chrome, started in chrome-server.ts.
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60_000,
  fullyParallel: true,
  workers: Math.max(4, availableParallelism()),
  reporter: 'list',
  globalSetup: './tests/e2e/chrome-server.ts',
  use: { headless: true, viewport: { width: 1400, height: 860 }, acceptDownloads: true,
    connectOptions: process.env.BP_CHROME_WS ? { wsEndpoint: process.env.BP_CHROME_WS } : undefined },
  projects: [{ name: 'chrome', use: { browserName: 'chromium', channel: 'chrome' } }],
});
