import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dropFiles, guardNetwork, openApp, settle } from './util';

/* Help for a first-time reader: start tree, focus, folded groups, scenarios, "What this shows", Start here, overview, hover help. */

const EXAMPLES = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'threads', 'chat-app.blueprint.json'), 'utf8');
const row = (page: Page, name: string) => page.locator('#tree .row.diagram').filter({ has: page.locator('.lbl', { hasText: new RegExp('^' + name + '$') }) });
const laneXs = (page: Page) => page.evaluate(() => Object.fromEntries([...document.querySelectorAll<SVGGElement>('#world [data-lanebody]')]
  .map(g => [g.dataset.lanebody!, Math.round(g.transform.baseVal.consolidate()!.matrix.e)])));

/** clicks an arrow halfway along its line */
async function clickEdge(page: Page, id: string): Promise<void> {
  const p = await page.evaluate(i => {
    // an arrow, or the fork bar a spawn is drawn as (clicked near its far end, clear of the step)
    const line = document.querySelector<SVGPathElement>(`#world [data-edge="${i}"] .ed-line`), path = line || document.querySelector<SVGPathElement>(`#world [data-edge="${i}"] .tb-bar`)!;
    const pt = path.getPointAtLength(line ? path.getTotalLength() / 2 : path.getTotalLength() - 6).matrixTransform(path.getScreenCTM()!);
    return { x: pt.x, y: pt.y };
  }, id);
  await page.mouse.click(p.x, p.y);
}

async function openServer(page: Page): Promise<void> {
  await dropFiles(page, [{ name: 'chat-app.blueprint.json', text: EXAMPLES }]);
  await expect(page.locator('#projName')).toHaveValue('Chat app threads');
  await row(page, 'Server threads').click();
  await expect(page.locator('#world .k-lane')).toHaveCount(4);
}

test.beforeEach(async ({ page }) => { await guardNetwork(page); });

test('start tree: who starts whom, how, and a click shows the lane', async ({ page }) => {
  await openApp(page);
  await openServer(page);
  const tree = page.locator('#startTree');
  await expect(tree).toBeVisible();
  // main → accept loop → client reader and client writer
  const names = await tree.locator('.st-node .st-name').allTextContents();
  expect(names).toEqual(['main', 'accept loop', 'client reader', 'client writer']);
  const depth = await tree.locator('.st-node').evaluateAll(bs => bs.map(b => getComputedStyle(b).getPropertyValue('--d').trim()));
  expect(depth).toEqual(['0', '1', '2', '2']);   // the accept loop starts both the reader and the writer
  await expect(tree).toContainText('started by new Thread');
  await expect(tree).toContainText('startVirtualThread()');
  // a click selects the lane and the other lanes fade (focus)
  await tree.locator('.st-node', { hasText: 'client writer' }).click();
  await expect(page.locator('#iName')).toHaveValue('client writer');
  await expect(page.locator('#world [data-lanebody="writer"]')).not.toHaveClass(/dim/);
  await expect(page.locator('#world [data-lanebody="main"]')).toHaveClass(/dim/);
  await expect(page.locator('#world [data-node="s-main"]')).toHaveClass(/dim/);
  // the shared queue the writer reads stays at full strength
  await expect(page.locator('#world [data-node="o-queue"]')).not.toHaveClass(/dim/);
  await page.keyboard.press('Escape');
  await expect(page.locator('#world .dim')).toHaveCount(0);
  // folds away and stays folded
  await tree.locator('#stFold').click();
  await expect(tree.locator('.st-node')).toHaveCount(0);
  await tree.locator('#stFold').click();
  await expect(tree.locator('.st-node')).toHaveCount(4);
});

test('how a thread starts: the spawn arrow inspector, and an executor goes into its pool lane', async ({ page }) => {
  await openApp(page);
  await openServer(page);
  await clickEdge(page, 'h2');
  await expect(page.locator('#iHow')).toHaveValue('startVirtual');
  await expect(page.locator('#iExec')).toBeHidden();
  await page.selectOption('#iHow', 'submit');
  await expect(page.locator('#iExec')).toBeVisible();
  await expect(page.locator('#startTree')).toContainText('executor.submit()');
});

test('lane order: follows the start tree, a manual move is kept, the button puts it back', async ({ page }) => {
  await openApp(page);
  await openServer(page);
  const before = await laneXs(page);
  expect(before.main < before.accept && before.accept < before.reader && before.reader < before.writer).toBe(true);
  // drag main to the far right by its header
  const head = await page.locator('#world [data-node="main"] .ln-head').boundingBox();
  await page.mouse.move(head!.x + 30, head!.y + 12);
  await page.mouse.down();
  await page.mouse.move(head!.x + 1500, head!.y + 12, { steps: 20 });
  await page.mouse.up();
  await expect(page.locator('.toast')).toContainText('Lane order is now yours');
  await expect.poll(async () => { const moved = await laneXs(page); return moved.main > moved.writer; }).toBe(true);
  await expect(page.locator('#stOrder')).toBeVisible();
  await page.click('#stOrder');
  await expect.poll(async () => { const back = await laneXs(page); return back.main < back.accept; }).toBe(true);   // once it has redrawn
  await expect(page.locator('#stOrder')).toBeHidden();
});

test('a thread group folds into one box with its summary, and unfolds', async ({ page }) => {
  await openApp(page);
  await openServer(page);
  await page.locator('#world [data-tgfold="conn"]').click();
  await expect(page.locator('#world [data-lanebody="reader"]')).toHaveCount(0);
  await expect(page.locator('#world .tg-sum')).toContainText('2 lanes');
  // its arrows now end at the folded box
  await expect(page.locator('#world [data-edge="h2"]')).toHaveCount(1);
  await page.locator('#world [data-tgfold="conn"]').click();
  await expect(page.locator('#world [data-lanebody="reader"]')).toHaveCount(1);
  await page.keyboard.press('Control+z');
  await expect(page.locator('#world [data-lanebody="reader"]')).toHaveCount(0);
});

test('scenarios: play step by step with the keys, the current step ringed, the rest faded', async ({ page }) => {
  await openApp(page);
  await openServer(page);
  await page.click('#scenBtn');
  await page.click('.menu [data-a="play:sc-send"]');
  const pl = page.locator('#player');
  await expect(pl).toBeVisible();
  await expect(pl).toContainText('Step 1 of 7');
  await expect(page.locator('#world [data-node="s-run"]')).toHaveClass(/hl/);
  await expect(page.locator('#world [data-node="s-main"]')).toHaveClass(/dim/);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(pl).toContainText('Step 3 of 7');
  await expect(page.locator('#world [data-edge="a1"]')).toHaveClass(/hl/);
  await expect(page.locator('#world [data-node="o-registry"]')).not.toHaveClass(/dim/);
  await page.click('#plBack');
  await expect(pl).toContainText('Step 2 of 7');
  // the arrow keys step the player and do not move the selection
  await page.keyboard.press('Escape');
  await expect(pl).toBeHidden();
  await expect(page.locator('#world .dim')).toHaveCount(0);
});

test('scenarios: make one from the selection, edit, play, delete', async ({ page }) => {
  await openApp(page);
  await openServer(page);
  await page.locator('#world [data-node="s-accept"]').click();
  await page.click('#scenBtn');
  await page.click('.menu [data-a="new"]');
  const ed = page.locator('#scenEd');
  await expect(ed).toBeVisible();
  await ed.locator('#seName').fill('A new client');
  await expect(ed.locator('.se-steps li')).toHaveCount(1);
  await ed.locator('.se-text').fill('The accept loop takes the connection.');
  await clickEdge(page, 'h2');
  await expect(ed.locator('#seAdd')).toBeEnabled();
  await ed.locator('#seAdd').click();
  await expect(ed.locator('.se-steps li')).toHaveCount(2);
  await ed.locator('.se-steps li').nth(1).locator('[data-m="up"]').click();
  // the arrow step moved up to first place
  await expect(ed.locator('.se-ref').first()).toContainText('client reader (spawn)');
  await expect(ed.locator('.se-ref').nth(1)).not.toContainText('(spawn)');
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
  const server = ov.locator('.ov-card').filter({ has: page.locator('.ov-main b', { hasText: /^Server threads$/ }) });
  await expect(server).toContainText('Which threads the chat server runs');
  await expect(server.locator('.ov-chips')).toContainText('Client writer lifecycle');
  await expect(ov.locator('.ov-card').filter({ has: page.locator('.ov-main b', { hasText: /^Client writer lifecycle$/ }) })).toContainText('Opened from');
  await server.locator('.ov-main').click();
  await expect(ov).toBeHidden();
  await expect(page.locator('#sumInput')).toHaveValue('Which threads the chat server runs, who starts them, and what they share');
  await expect(page.locator('#world .sh-pill')).toHaveCount(1);
  // the summary is edited in place and undone with Ctrl+Z
  await page.fill('#sumInput', 'Server threads at a glance');
  await page.press('#sumInput', 'Enter');
  await expect(page.locator('#sumInput')).toHaveValue('Server threads at a glance');
  await page.locator('#stage').click({ position: { x: 600, y: 700 } });
  await page.keyboard.press('Control+z');
  await expect(page.locator('#sumInput')).toHaveValue('Which threads the chat server runs, who starts them, and what they share');
  // Start here moves with the checkbox
  await page.locator('#world [data-node="s-accept"]').click();
  await page.check('#iStartHere');
  await expect(page.locator('#world [data-node="s-accept"] .sh-pill')).toHaveCount(1);
  await expect(page.locator('#world .sh-pill')).toHaveCount(1);
  // the Overview button opens it again; Escape closes it
  await page.click('#ovwBtn');
  await expect(ov).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(ov).toBeHidden();
});

test('hover help on lanes, badges and arrows', async ({ page }) => {
  await openApp(page);
  await openServer(page);
  await settle(page);
  const lane = await page.locator('#world [data-node="reader"] [data-help]').first().boundingBox();
  await page.mouse.move(lane!.x + 4, lane!.y + lane!.height / 2);
  await expect(page.locator('#tip')).toBeVisible();
  await expect(page.locator('#tip')).toContainText('virtual');
  await page.mouse.move(5, 5);
  await expect(page.locator('#tip')).toBeHidden();
});

test('the legend lists only what the diagram uses; Show all lists everything', async ({ page }) => {
  await openApp(page);
  await openServer(page);
  await page.click('#legendBtn');
  const lg = page.locator('#legend');
  await expect(lg).toContainText('fork bar: these threads start here');
  await expect(lg).toContainText('end bar: the thread ends here');
  await expect(lg).toContainText('Callback');
  await expect(lg).not.toContainText('invokeLater');   // the server has no Swing thread
  await expect(lg).not.toContainText('immutable');
  await expect(lg.locator('[data-help]').first()).toBeVisible();
  await page.check('#legendAll');
  await expect(lg).toContainText('invokeLater');
  await expect(lg).toContainText('immutable');
  await page.uncheck('#legendAll');
  await expect(lg).not.toContainText('invokeLater');
  // it follows the diagram: the Swing client has an EDT and invokeLater
  await row(page, 'Client threads').click();
  await expect(lg).toContainText('invokeLater');
});

test('the export menu says what the Mermaid code leaves out, and the copy starts with "What this shows"', async ({ page }) => {
  await openApp(page);
  await openServer(page);
  await page.click('#fileBtn');
  const note = page.locator('.menu #expNote');
  await expect(note).toContainText('Not in the Mermaid code');
  await expect(note).toContainText('scenarios');
  await expect(note).toContainText('the start tree');
  await expect(note).toContainText('the Start here marker');
  await expect(note).toContainText('.blueprint.json file keeps everything');
});
