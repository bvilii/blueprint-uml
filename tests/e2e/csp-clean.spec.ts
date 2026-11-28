import { expect, test } from '@playwright/test';
import { APP_URL, captureDownload, dropFiles, fixtureText, waitReady, settle } from './util';

test('the app itself never trips its own Content-Security-Policy', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', e => errors.push(String(e)));
  await page.addInitScript(() => {
    (window as any).__blocked = [];
    document.addEventListener('securitypolicyviolation', e => (window as any).__blocked.push(`${e.violatedDirective} ${e.blockedURI}`));
  });
  await page.goto(APP_URL);
  await waitReady(page);
  await settle(page);
  await dropFiles(page, [{ name: 'server.json', text: fixtureText('server.json') }]);
  await expect(page.locator('#docName')).toHaveValue('server');
  const edge = test.info().project.name === 'edge';
  for (const kind of ['png', 'svg']) {
    const f = await captureDownload(page, async () => { await page.click('#exportBtn'); await page.click(`.menu [data-a="${kind}"]`); }, edge);
    expect(f.name.endsWith('.' + kind)).toBe(true);
  }
  await page.click('#themeBtn'); await page.waitForTimeout(100);
  expect(await page.evaluate(() => (window as any).__blocked)).toEqual([]);
  expect(errors).toEqual([]);
});
