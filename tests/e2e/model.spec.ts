import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dropFiles, guardNetwork, openApp } from './util';

/* Phase 5: one model, many views; links between diagrams; back and forward. */

const EXAMPLES = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'threads', 'chat-app.blueprint.json'), 'utf8');
const row = (page: Page, name: string) => page.locator('#tree .row.diagram').filter({ has: page.locator('.lbl', { hasText: new RegExp('^' + name + '$') }) });
const box = (page: Page, name: string) => page.locator('#world [data-node]').filter({ has: page.locator('.nd-name', { hasText: new RegExp('^' + name + '$') }) });

test.beforeEach(async ({ page }) => {
  await guardNetwork(page); await openApp(page);
  await dropFiles(page, [{ name: 'chat-app.blueprint.json', text: EXAMPLES }]);
  await expect(page.locator('#projName')).toHaveValue('Chat app threads');
});

test('a box links to another diagram; back and forward; the same element everywhere', async ({ page }) => {
  await row(page, 'Server classes').click();
  await expect(box(page, 'ClientMessage').locator('.nd-link')).toHaveCount(1);
  await box(page, 'ClientMessage').locator('.nd-link').click();
  await expect(page.locator('#docName')).toHaveValue('Messages');
  await expect(page.locator('#insp')).toBeVisible();                       // ClientMessage is selected there
  await expect(page.locator('#iName')).toHaveValue('ClientMessage');

  await page.click('#navBack');
  await expect(page.locator('#docName')).toHaveValue('Server classes');
  await page.click('#navFwd');
  await expect(page.locator('#docName')).toHaveValue('Messages');
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
  await page.keyboard.press('Alt+ArrowLeft');
  await expect(page.locator('#docName')).toHaveValue('Server classes');
  await page.keyboard.press('Alt+ArrowRight');
  await expect(page.locator('#docName')).toHaveValue('Messages');

  // renaming in one view renames it everywhere
  await box(page, 'ClientMessage').locator('.nd-name').click();
  await page.fill('#iName', 'Message'); await page.keyboard.press('Escape');
  await row(page, 'Server classes').click();
  await expect(box(page, 'Message')).toHaveCount(1);
});

test('place an existing element: its relations come along; paste makes a view elsewhere, a copy here', async ({ page }) => {
  await page.locator('#tree .row.proj .more').first().click();
  await page.click('.menu [data-a="new:class"]');
  await page.locator('#tree input.ren').fill('Login flow'); await page.locator('#tree input.ren').press('Enter');
  await page.click('#existingBtn');
  await page.fill('.menu .mfilter', 'loginr');
  await page.keyboard.press('Enter');
  await expect(box(page, 'LoginRequest')).toHaveCount(1);
  await page.click('#existingBtn');
  await page.fill('.menu .mfilter', 'clientmessage');
  await page.keyboard.press('Enter');
  await expect(page.locator('#world g.ed')).toHaveCount(1);                 // LoginRequest realizes ClientMessage: shown at once
  await expect(page.locator('.toast')).toContainText('with 1 relationship');

  // duplicated on the same diagram: a copy with its own element, and a name of its own
  await box(page, 'LoginRequest').locator('.nd-name').click({ force: true });
  await page.click('#iDup');
  await expect(box(page, 'LoginRequest')).toHaveCount(1);
  await expect(box(page, 'LoginRequest2')).toHaveCount(1);
});

test('Java import reuses the classes the project already has', async ({ page }) => {
  await page.click('#fileBtn'); await page.click('.menu [data-a="import"]');
  await page.fill('#javaSrc', 'public record SendChat(long roomId, String text, long sentAt) implements ClientMessage {}');
  await page.click('#doImport');
  // SendChat is in the project already: use them (the default)
  await expect(page.locator('.modal.confirm [data-choice="use"]')).toHaveText('Use the existing SendChat (the same everywhere)');
  await page.click('.modal.confirm [data-choice="use"]');
  await expect(box(page, 'SendChat')).toHaveCount(1);
  await row(page, 'Messages').click();
  await expect(page.locator('#docName')).toHaveValue('Messages');
  await expect(box(page, 'SendChat')).toContainText('sentAt');           // the one class, updated from the code
});
