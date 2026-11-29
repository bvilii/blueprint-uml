import { expect, test } from '@playwright/test';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dropFiles, guardNetwork, openApp } from './util';

/* Escape closes the inspector; thread hints from Java become a draft thread tree. */

const here = dirname(fileURLToPath(import.meta.url));
const EXAMPLES = readFileSync(resolve(here, '..', 'fixtures', 'threads', 'chat-app.blueprint.json'), 'utf8');
const SERVER = readdirSync(resolve(here, '..', 'fixtures', 'java', 'server')).map(f => readFileSync(join(here, '..', 'fixtures', 'java', 'server', f), 'utf8')).join('\n\n');

test.beforeEach(async ({ page }) => {
  await guardNetwork(page); await openApp(page);
  await dropFiles(page, [{ name: 'chat-app.blueprint.json', text: EXAMPLES }]);
  await expect(page.locator('#projName')).toHaveValue('Chat app threads');
});

test('Escape closes the inspector and clears the selection, also from inside a field', async ({ page }) => {
  await page.locator('#tree .row.diagram', { hasText: 'Server classes' }).click();
  await page.locator('#world .k-class .nd-name').first().click({ force: true });
  await expect(page.locator('#insp')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#insp')).toBeHidden();
  await expect(page.locator('#world .nd.sel')).toHaveCount(0);
  await page.locator('#world .k-class .nd-name').first().click({ force: true });
  await page.click('#iName');
  await page.keyboard.press('Escape');
  await expect(page.locator('#insp')).toBeHidden();
  await expect(page.locator('#world .nd.sel')).toHaveCount(0);
});

test('Java import with thread hints: a summary with built-in icons and a draft thread tree', async ({ page }) => {
  await page.click('#fileBtn'); await page.click('.menu [data-a="import"]');
  await page.fill('#javaSrc', SERVER);
  await page.check('#optThreads');
  await page.click('#doImport');
  await page.click('.modal.confirm [data-choice="use"]');   // the example project has these classes already
  const report = page.locator('.sheet.report');
  await expect(report).toBeVisible();
  await expect(report).toContainText('4 threads');
  await expect(report).toContainText('1 queue hand-off');
  await expect(report).toContainText('1 callback');
  await expect(report).toContainText('things to check');
  expect(await report.locator('li svg').count()).toBe(await report.locator('li').count());   // icons are inline SVG, not a font
  for (const b of await report.locator('footer .btn').all()) expect((await b.boundingBox())!.height).toBeLessThan(40);
  await report.locator('[data-report="ok"]').click();
  await expect(page.locator('#docName')).toHaveValue(/threads \(draft\)$/);
  await expect(page.locator('#world .tt-ln')).toHaveCount(4);
  await expect(page.locator('#world .tt-fr').first()).toBeVisible();
  await expect(page.locator('#world')).toContainText('1 per connection');
  await expect(page.locator('#world [data-tline] .tt-start')).not.toHaveCount(0);
  await expect(page.locator('#world [data-tline] .tt-handoff')).not.toHaveCount(0);
  await expect(page.locator('#world')).toContainText('via callback');
  // what the import was not sure about is listed in the inspector
  await expect(page.locator('#insp')).toContainText('From the Java import');
});
