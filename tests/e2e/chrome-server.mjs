// Started (detached) by chrome-server.ts: runs the one Chrome the test workers share, prints its
// address, and closes it once the test run that started it has ended.
import { chromium } from '@playwright/test';

const runner = Number(process.argv[2]);
const server = await chromium.launchServer({ channel: 'chrome', headless: true });
process.stdout.write(server.wsEndpoint() + '\n');
const alive = () => { try { process.kill(runner, 0); return true; } catch { return false; } };
const timer = setInterval(async () => {
  if (alive()) return;
  clearInterval(timer);
  setTimeout(() => process.exit(0), 120_000).unref();   // never linger: Chrome exits by itself once its pipe closes
  await server.close().catch(() => {});
  process.exit(0);
}, 500);
