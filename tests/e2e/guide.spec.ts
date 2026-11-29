import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dropFiles, guardNetwork, openApp } from './util';

/* Help for a first-time reader: scenarios, "What this shows", Start here, the overview, the legend and the export note. */

const EXAMPLES = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'threads', 'chat-app.blueprint.json'), 'utf8');
const row = (page: Page, name: string) => page.locator('#tree .row.diagram').filter({ has: page.locator('.lbl', { hasText: new RegExp('^' + name + '$') }) });
const call = (page: Page, id: string) => page.locator(`#world [data-tcall="${id}"]`);
const card = (page: Page, name: string) => page.locator('#overview .ov-card').filter({ has: page.locator('.ov-main b', { hasText: new RegExp('^' + name + '$') }) });

/** clicks a start, hand-off or stop line halfway along */
async function clickLine(page: Page, id: string): Promise<void> {
  const p = await page.evaluate(i => {
    const path = document.querySelector<SVGPathElement>(`#world [data-tline="${i}"] .tt-hit`)!;
    const pt = path.getPointAtLength(path.getTotalLength() / 2).matrixTransform(path.getScreenCTM()!);
    return { x: pt.x, y: pt.y };
  }, id);
  await page.mouse.click(p.x, p.y);
}

async function openServer(page: Page): Promise<void> {
  await dropFiles(page, [{ name: 'chat-app.blueprint.json', text: EXAMPLES }]);
  await expect(page.locator('#projName')).toHaveValue('Chat app threads');
  await row(page, 'Server threads').click();
  await expect(page.locator('#world .tt-boxg')).toHaveCount(11);
}

test.beforeEach(async ({ page }) => { await guardNetwork(page); });

test('scenarios: play step by step with the keys, the rest faded', async ({ page }) => {
  await openApp(page);
  await openServer(page);
  await page.click('#scenBtn');
  await page.click('.menu [data-a="play:sc-send"]');
  const pl = page.locator('#player');
  await expect(pl).toBeVisible();
  await expect(pl).toContainText('Step 1 of 4');
  await expect(call(page, 'c-arl')).not.toHaveClass(/dim/);
  await expect(call(page, 'c-start')).toHaveClass(/dim/);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(pl).toContainText('Step 3 of 4');
  // a hand-off keeps both its calls at full strength
  await expect(page.locator('#world [data-tline="l-q"]')).not.toHaveClass(/dim/);
  await expect(call(page, 'c-send')).not.toHaveClass(/dim/);
  await expect(call(page, 'c-take')).not.toHaveClass(/dim/);
  await expect(call(page, 'c-arl')).toHaveClass(/dim/);
  await page.click('#plBack');
  await expect(pl).toContainText('Step 2 of 4');
  await page.keyboard.press('Escape');
  await expect(pl).toBeHidden();
  await expect(page.locator('#world .dim')).toHaveCount(0);
});

test('scenarios: make one from the selection, edit, play, delete', async ({ page }) => {
  await openApp(page);
  await openServer(page);
  await call(page, 'c-acc').click();
  await page.click('#scenBtn');
  await page.click('.menu [data-a="new"]');
  const ed = page.locator('#scenEd');
  await expect(ed).toBeVisible();
  await ed.locator('#seName').fill('A new client');
  await expect(ed.locator('.se-steps li')).toHaveCount(1);
  await ed.locator('.se-text').fill('Main accepts the connection.');
  await clickLine(page, 'l-rb');
  await expect(ed.locator('#seAdd')).toBeEnabled();
  await ed.locator('#seAdd').click();
  await expect(ed.locator('.se-steps li')).toHaveCount(2);
  await ed.locator('.se-steps li').nth(1).locator('[data-m="up"]').click();
  // the start line moved up to first place
  await expect(ed.locator('.se-ref').first()).toContainText('Reader (start)');
  await expect(ed.locator('.se-ref').nth(1)).toContainText('acceptLoop() (Main)');
  await expect(ed.locator('.se-ref').nth(1)).not.toContainText('(start)');
  await ed.locator('#sePlay').click();
  await expect(page.locator('#player')).toContainText('Step 1 of 2');
  await page.keyboard.press('Escape');
  await page.click('#scenBtn');
  await expect(page.locator('.menu')).toContainText('A new client');
  await page.click('.menu [data-a^="edit:"] >> nth=-1');
  await page.locator('#seDel').click();
  await page.click('#scenBtn');
  await expect(page.locator('.menu')).not.toContainText('A new client');
});

test('sequence diagrams: a scenario from the messages', async ({ page }) => {
  await openApp(page);
  await dropFiles(page, [{ name: 'chat-app.blueprint.json', text: EXAMPLES }]);
  await row(page, 'Client disconnect').click();
  await page.click('#scenBtn');
  await page.click('.menu [data-a="fromseq"]');
  await page.locator('#sePlay').click();
  await expect(page.locator('#player')).toContainText('Step 1 of');
  await expect(page.locator('#world .hl').first()).toBeVisible();
});

test('"What this shows", Start here, and the overview a project opens on', async ({ page }) => {
  await openApp(page, { overview: true });
  await dropFiles(page, [{ name: 'chat-app.blueprint.json', text: EXAMPLES }]);
  const ov = page.locator('#overview');
  await expect(ov).toBeVisible();
  await expect(ov.locator('.ov-card')).toHaveCount(8);
  const summary = 'Main accepts clients; each client has a reader and a writer thread';
  await expect(card(page, 'Server threads')).toContainText(summary);
  await expect(card(page, 'Server classes').locator('.ov-chips')).toContainText('Messages');
  await expect(card(page, 'Messages')).toContainText('Opened from');
  await card(page, 'Server threads').locator('.ov-main').click();
  await expect(ov).toBeHidden();
  await expect(page.locator('#sumInput')).toHaveValue(summary);
  await expect(call(page, 'c-start').locator('.sh-pill')).toHaveCount(1);
  await expect(page.locator('#world .sh-pill')).toHaveCount(1);
  // the summary is edited in place and undone with Ctrl+Z
  await page.fill('#sumInput', 'Server threads at a glance');
  await page.press('#sumInput', 'Enter');
  await expect(page.locator('#sumInput')).toHaveValue('Server threads at a glance');
  await page.locator('#stage').click({ position: { x: 600, y: 700 } });
  await page.keyboard.press('Control+z');
  await expect(page.locator('#sumInput')).toHaveValue(summary);
  // Start here moves with the checkbox in a call's inspector
  await call(page, 'c-acc').click();
  await page.check('#iStartHere');
  await expect(call(page, 'c-acc').locator('.sh-pill')).toHaveCount(1);
  await expect(page.locator('#world .sh-pill')).toHaveCount(1);
  // the Overview button opens it again; Escape closes it
  await page.click('#ovwBtn');
  await expect(ov).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(ov).toBeHidden();
});

test('the legend lists only what the diagram uses; Show all lists everything', async ({ page }) => {
  await openApp(page);
  await openServer(page);
  await page.click('#legendBtn');
  const lg = page.locator('#legend');
  await expect(lg).toContainText('Lifetime frame');
  await expect(lg).toContainText('Hand-off');
  await expect(lg).toContainText('Runs until exit');
  await expect(lg).toContainText('via callback');
  await expect(lg).not.toContainText('To check');   // the server has nothing left to check
  await page.check('#legendAll');
  await expect(lg).toContainText('To check');
  await page.uncheck('#legendAll');
  await expect(lg).not.toContainText('To check');
  // it follows the diagram
  await row(page, 'Server classes').click();
  await expect(lg).toContainText('Thread tags');
  await expect(lg).not.toContainText('Lifetime frame');
});

test('the export menu says what the Mermaid and PlantUML code leave out', async ({ page }) => {
  await openApp(page);
  await openServer(page);
  await page.click('#fileBtn');
  const note = page.locator('.menu #expNote');
  await expect(note).toContainText('Not in the Mermaid or PlantUML code');
  await expect(note).toContainText('scenarios');
  await expect(note).toContainText('where each object is born');
  await expect(note).toContainText('the Start here marker');
  await expect(note).toContainText('.blueprint.json file keeps everything');
});
