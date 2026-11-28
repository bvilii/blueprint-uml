import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { APP_URL, dropFiles, expectSaved, fixtureText, guardNetwork, nodeCount, openApp, settle } from './util';

/* The release opens from disk with no network, saves in the browser, and reads and writes files. */

test('opens from file:// with no network request at all', async ({ page }) => {
  const outside = await guardNetwork(page);
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await openApp(page);
  expect(page.url()).toBe(APP_URL);
  await expect(page).toHaveTitle('Blueprint UML');
  expect(await nodeCount(page)).toBe(11);   // the example diagram
  // fonts come from the file itself
  expect(await page.evaluate(() => document.fonts.check('600 14px "IBM Plex Sans"'))).toBe(true);
  expect(outside).toEqual([]);
  expect(errors).toEqual([]);
});

test('changes are saved in the browser and are still there after reopening', async ({ page }) => {
  const outside = await guardNetwork(page);
  await openApp(page);
  await page.click('#tools [data-add="class"]');
  const name = page.locator('#iName');
  await name.fill('PersistMe');
  await expectSaved(page);
  await page.reload();
  await page.waitForFunction(() => (window as any).__blueprintReady === true);
  await settle(page);
  await expect(page.locator('#world .nd-name', { hasText: 'PersistMe' })).toHaveCount(1);
  expect(outside).toEqual([]);
});

test('an old exported diagram opens, and a project file round-trips', async ({ page }) => {
  const outside = await guardNetwork(page);
  await openApp(page);
  const raw = JSON.parse(fixtureText('server.json'));
  await dropFiles(page, [{ name: 'server.json', text: fixtureText('server.json') }]);
  await expect(page.locator('#docName')).toHaveValue('server');
  expect(await nodeCount(page)).toBe(raw.nodes.length);

  // export this diagram as a project file, then open that file again
  let fileName: string, text: string;
  if (test.info().project.name === 'edge') {
    // Edge's updater closes Edge after a completed download under test automation, so read the file from the download link instead
    await page.evaluate(() => {
      const orig = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
        if (this.download) { const a = this; fetch(a.href).then(r => r.text()).then(t => { (window as any).__download = { name: a.download, text: t }; }); return; }
        orig.call(this);
      };
    });
    await page.click('#exportBtn');
    await page.click('.menu [data-a="json"]');
    const got = await (await page.waitForFunction(() => (window as any).__download)).jsonValue() as { name: string; text: string };
    ({ name: fileName, text } = got);
  } else {
    await page.click('#exportBtn');
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('.menu [data-a="json"]')]);
    fileName = dl.suggestedFilename();
    text = readFileSync((await dl.path())!, 'utf8');
  }
  expect(fileName).toBe('server.blueprint.json');
  const file = JSON.parse(text);
  expect(file).toMatchObject({ format: 'blueprint-project', schemaVersion: 1 });
  expect(file.project.diagrams).toHaveLength(1);
  await dropFiles(page, [{ name: 'server.blueprint.json', text }]);
  await expect(page.locator('#projName')).toHaveValue('server');
  expect(await nodeCount(page)).toBe(raw.nodes.length);
  expect(outside).toEqual([]);
});

test('diagrams left by the old version in this browser are offered for import', async ({ page }) => {
  const outside = await guardNetwork(page);
  const client = fixtureText('Client.json'), server = fixtureText('server.json');
  // what the old single-file versions stored: one under each key prefix
  await page.addInitScript(([c, s]) => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    localStorage.setItem('tervrajz.v1.index', JSON.stringify([{ id: 'c1', name: 'Client' }]));
    localStorage.setItem('tervrajz.v1.doc.c1', c);
    localStorage.setItem('blueprint-uml.v1.index', JSON.stringify([{ id: 's1', name: 'server' }]));
    localStorage.setItem('blueprint-uml.v1.doc.s1', s);
  }, [client, server]);
  await openApp(page);
  await expect(page.locator('#legacyBar')).toBeVisible();
  await expect(page.locator('#legacyText')).toContainText('Found 2 diagrams');
  await page.click('#legacyImport');
  await expect(page.locator('#projName')).toHaveValue('Imported diagrams');
  await page.click('#docMenuBtn');
  await expect(page.locator('.menu [data-a^="open:"]')).toHaveCount(2);
  await expect(page.locator('.menu')).toContainText('Client');
  await expect(page.locator('.menu')).toContainText('server');
  await page.keyboard.press('Escape');
  // not offered again
  await page.reload();
  await page.waitForFunction(() => (window as any).__blueprintReady === true);
  await expect(page.locator('#legacyBar')).toBeHidden();
  expect(outside).toEqual([]);
});

test('reminds to save to a file after a while, and "Later" snoozes it', async ({ page }) => {
  await guardNetwork(page);
  await page.addInitScript(() => localStorage.setItem('bp1.reminderMinutes', '0.01'));
  await openApp(page);
  await expect(page.locator('#reminder')).toBeHidden();   // the untouched example is not unsaved work
  await page.click('#tools [data-add="note"]');
  await page.waitForTimeout(800);
  await page.locator('#iText').fill('changed');
  await expect(page.locator('#reminder')).toBeVisible({ timeout: 5000 });
  await expect(page.locator('#remText')).toContainText('not been saved to a file yet');
  await page.click('#remLater');
  await expect(page.locator('#reminder')).toBeHidden();
});
