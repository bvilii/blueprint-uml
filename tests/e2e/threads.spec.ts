import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dropFiles, expectSaved, guardNetwork, openApp, waitReady } from './util';

/* Phase 3: thread diagrams. */

const EXAMPLES = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'threads', 'chat-app.blueprint.json'), 'utf8');
const nodeBox = (page: Page, sel: string) => page.evaluate(s => { const r = document.querySelector(s)!.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; }, sel);
/** drags from the right-hand port of one box to the middle of another */
async function connect(page: Page, from: string, to: string): Promise<void> {
  const a = await nodeBox(page, from), b = await nodeBox(page, to);
  await page.mouse.move(a.x + a.w / 2, a.y + a.h / 2);
  await page.mouse.move(a.x + a.w - 5, a.y + a.h / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.w / 2, b.y + b.h / 2, { steps: 12 });
  await page.mouse.up();
}
const row = (page: Page, name: string) => page.locator('#tree .row.diagram').filter({ has: page.locator('.lbl', { hasText: new RegExp('^' + name + '$') }) });

test.beforeEach(async ({ page }) => { await guardNetwork(page); await openApp(page); });

test('draw a thread diagram: lanes, steps, a shared object, a warning until it gets a badge', async ({ page }) => {
  await page.locator('#tree .row.proj .more').first().click();
  await page.click('.menu [data-a="new:threads"]');
  await page.locator('#tree input.ren').fill('Threads'); await page.locator('#tree input.ren').press('Enter');
  await expect(page.locator('#empty .only-threads')).toBeVisible();
  for (const k of ['lane', 'step', 'shared']) await expect(page.locator(`#tools [data-add="${k}"]`)).toBeVisible();

  // a lane: one virtual reader per client
  await page.click('#tools [data-add="lane"]');
  await page.fill('#iName', 'client reader');
  await page.click('#iTKind [data-v="virtual"]');
  await page.click('#iMulti [data-v="per"]');
  await page.fill('#iOf', 'client');
  await page.fill('#iStart', 'the accept loop');
  await expect(page.locator('#world .k-lane')).toContainText('virtual · 1 per client');
  await expect(page.locator('#world .k-lane .ln-card')).toHaveCount(2);   // several at once: stacked header

  // a step in the selected lane, its class picked from the project
  await page.click('#tools [data-add="step"]');
  await page.fill('#iCls', 'ClientHandler'); await page.press('#iCls', 'Enter');
  await page.fill('#iMember', 'run()');
  await expect(page.locator('#iWhere')).toHaveText('Runs on: client reader');
  await page.click('#iClose');

  // a shared object it writes to, with no badge yet: several readers use it, so it warns
  await page.click('#tools [data-add="shared"]');
  await page.fill('#iCls', 'ClientRegistry'); await page.press('#iCls', 'Enter');
  await page.click('#iClose');
  await connect(page, '#world .k-step', '#world .k-shared');
  await expect(page.locator('#world g.ed')).toHaveCount(1);
  await page.click('#iType [data-t="readwrite"]');
  await page.keyboard.press('Escape');
  await expect(page.locator('#world .k-shared .bd-warn')).toBeVisible();
  await page.locator('#world .k-shared .sh-name').click();
  await expect(page.locator('#iStatus')).toContainText('no thread-safety badge');
  await page.click('#iBadge [data-b="concurrent"]');
  await expect(page.locator('#world .k-shared .bd-warn')).toHaveCount(0);
  await expect(page.locator('#world .k-shared')).toContainText('concurrent collection');
  await page.keyboard.press('Escape');

  // moving the lane by its header carries its step
  const before = await nodeBox(page, '#world .k-step');
  const head = await nodeBox(page, '#world .k-lane .ln-name');
  await page.mouse.move(head.x + 5, head.y + 5); await page.mouse.down();
  await page.mouse.move(head.x + 5, head.y + 85, { steps: 6 }); await page.mouse.up();
  await expect.poll(async () => (await nodeBox(page, '#world .k-step')).y - before.y).toBeGreaterThan(40);

  // the legend explains it all
  await page.click('#legendBtn');
  await expect(page.locator('#legend')).toContainText('Thread diagram');
  // it lists what this diagram uses; Show all lists the rest too
  await expect(page.locator('#legend')).toContainText('concurrent collection');
  await expect(page.locator('#legend')).not.toContainText('invokeLater');
  await page.check('#legendAll');
  await expect(page.locator('#legend')).toContainText('invokeLater');
  await expect(page.locator('#legend')).toContainText('no thread-safety');
  await page.uncheck('#legendAll');

  await expectSaved(page);
  await page.reload(); await waitReady(page);
  await expect(page.locator('body')).toHaveAttribute('data-dtype', 'threads');
  await expect(page.locator('#world .k-lane')).toContainText('client reader');
  await expect(page.locator('#world .k-step')).toContainText('ClientHandler');
  await expect(page.locator('#world .k-shared')).toContainText('concurrent collection');
});

test('your chat server: instance view, instance arrows, thread tags, Mermaid', async ({ page }) => {
  await dropFiles(page, [{ name: 'chat-app.blueprint.json', text: EXAMPLES }]);
  await expect(page.locator('#projName')).toHaveValue('Chat app threads');
  await row(page, 'Server threads').click();
  await expect(page.locator('#world .k-lane')).toHaveCount(4);
  await expect(page.locator('#world g.ed.inst')).toHaveCount(0);   // instance arrows only show in instance view

  // instance view: two readers and two writers; reader A queues into writer B's queue
  await page.click('#instBtn');
  await expect(page.locator('#instBanner')).toBeVisible();
  // left to right: two copies of the whole connection, each with its reader and writer
  expect(await page.evaluate(() => [...document.querySelectorAll<SVGGElement>('#world .k-lane')].map(g => [g.transform.baseVal.consolidate()!.matrix.e, g.querySelector('.ln-name')!.textContent] as const).sort((a, b) => a[0] - b[0]).map(x => x[1])))
    .toEqual(['main', 'accept loop', 'client reader', 'client writer', 'client reader', 'client writer']);
  await expect(page.locator('#world .k-tgroup .tg-name')).toHaveText(['client connection · Alice', 'client connection · Bob']);
  await expect(page.locator('#world g.ed.inst')).toHaveCount(1);
  await expect(page.locator('#world')).toContainText('chat message to Bob');
  // boxes cannot move here
  const step = '#world [data-node="s-handle~B"]', b0 = await nodeBox(page, step);
  await page.mouse.move(b0.x + 30, b0.y + 20); await page.mouse.down(); await page.mouse.move(b0.x + 30, b0.y + 120, { steps: 5 }); await page.mouse.up();
  expect((await nodeBox(page, step)).y).toBe(b0.y);
  // draw another instance arrow: reader B signals writer A
  // time runs down, so the diagram is tall and drawn smaller: drag from the step's left port itself
  {
    const a = await nodeBox(page, '#world [data-node="s-handle~B"]'), b = await nodeBox(page, '#world [data-node="s-write~A"]');
    await page.mouse.move(a.x + a.w / 2, a.y + a.h / 2);
    const p = await page.evaluate(() => { const r = document.querySelectorAll('#world [data-node="s-handle~B"] .port')[3].getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
    await page.mouse.move(p.x, p.y); await page.mouse.down();
    await page.mouse.move(b.x + b.w / 2, b.y + b.h / 2, { steps: 12 }); await page.mouse.up();
  }
  await page.click('#iType [data-t="signal"]');   // (as a spawn it was a fork bar)
  await expect(page.locator('#world g.ed.inst')).toHaveCount(2);
  await page.fill('#iLabel', 'kick A');
  await page.keyboard.press('Escape');

  // back to the type view and in again: the arrows are kept
  await page.click('#instBtn');
  await expect(page.locator('#world .k-lane')).toHaveCount(4);
  await page.click('#instBtn');
  await expect(page.locator('#world g.ed.inst')).toHaveCount(2);
  await expect(page.locator('#world')).toContainText('kick A');
  await page.click('#instBtn');

  // Mermaid flowchart
  await page.evaluate(() => { (window as any).__clip = []; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t: string) => { (window as any).__clip.push(t); } } }); });
  await page.click('#fileBtn'); await page.click('.menu [data-a="mermaid"]');
  const m = await page.evaluate(() => (window as any).__clip[0] as string);
  expect(m).toContain('subgraph G1["client connection · 1 per client"]');
  expect(m).toContain('subgraph L3["client reader<br/>virtual"]');
  expect(m).toContain('subgraph SHARED["Shared objects"]');

  // instance names are edited on the group, and show in instance view
  await page.locator('#world .k-tgroup .tg-name').click();
  await page.fill('#iIns1', 'Carol'); await page.keyboard.press('Escape');
  await page.click('#instBtn');
  await expect(page.locator('#world .k-tgroup .tg-name').first()).toHaveText('client connection · Carol');
  await page.click('#instBtn');

  // the class diagram shows ClientHandler's thread as a coloured tag; renaming the class shows in the thread diagram
  await row(page, 'Server classes').click();
  await expect(page.locator('#world circle.tg-green')).toHaveCount(1);
  await page.locator('#world .k-class .nd-name').click();
  await page.fill('#iName', 'ConnectionHandler');
  await page.keyboard.press('Escape');
  await row(page, 'Server threads').click();
  await expect(page.locator('#world [data-node="s-run"]')).toContainText('ConnectionHandler');
  await expect(page.locator('#world [data-node="o-user"]')).toContainText('ConnectionHandler');

  await expectSaved(page);
  await page.reload(); await waitReady(page);
  await page.click('#instBtn');
  await expect(page.locator('#world g.ed.inst')).toHaveCount(2);
});

test('starting a thread by hand draws a fork bar, not an arrow; the started lane moves below it; undo puts it back', async ({ page }) => {
  await page.locator('#tree .row.proj .more').first().click();
  await page.click('.menu [data-a="new:threads"]');
  await page.locator('#tree input.ren').fill('Fork'); await page.locator('#tree input.ren').press('Enter');
  await page.click('#tools [data-add="lane"]');
  await page.fill('#iName', 'main');
  await page.click('#tools [data-add="step"]');
  await page.fill('#iCls', 'Server'); await page.press('#iCls', 'Enter');
  await page.fill('#iMember', 'start()');
  await page.click('#iClose');
  await page.click('#tools [data-add="lane"]');
  await page.fill('#iName', 'worker');
  await page.click('#iClose');
  const lanes = page.locator('#world .k-lane');
  await expect(lanes).toHaveCount(2);
  const laneTop = () => page.evaluate(() => [...document.querySelectorAll<SVGGElement>('#world .k-lane')].find(g => g.textContent!.includes('worker'))!.getBoundingClientRect().y);
  const before = await laneTop();

  await page.evaluate(() => [...document.querySelectorAll('#world .k-lane')].find(g => g.textContent!.includes('worker'))!.classList.add('t-worker'));
  await connect(page, '#world .k-step', '#world .t-worker');
  await page.click('#iType [data-t="spawn"]');
  await page.keyboard.press('Escape');
  await expect(page.locator('#world .fork-bar')).toHaveCount(1);
  await expect(page.locator('#world g.ed')).toHaveCount(0);   // no arrow for the start
  const bar = (await page.locator('#world .fork-bar .tb-bar').boundingBox())!;
  const after = await laneTop();
  expect(after).toBeGreaterThan(bar.y);   // the worker begins under the bar
  expect(after).not.toBe(before);
  await expect(page.locator('#world .end-bar')).toHaveCount(2);

  // the bar selects its spawn link, which says how the thread starts
  await page.mouse.click(bar.x + bar.width - 4, bar.y + bar.height / 2);
  await expect(page.locator('#world .fork-bar.sel')).toHaveCount(1);
  await page.selectOption('#iHow', 'virtual');
  await expect(page.locator('#world .fork-bar .tb-label')).toHaveText('Thread.ofVirtual()');
  await page.keyboard.press('Escape');

  for (let i = 0; i < 4 && await page.locator('#world .fork-bar').count(); i++) { await page.locator('#world .bg, #world').first().click({ position: { x: 5, y: 5 } }).catch(() => {}); await page.keyboard.press('Control+z'); }
  await expect(page.locator('#world .fork-bar')).toHaveCount(0);
  expect(await laneTop()).toBeCloseTo(before, 0);
});
