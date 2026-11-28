import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dropFiles, expectSaved, guardNetwork, openApp, waitReady } from './util';

/* Phase 4: sequence and state diagrams. */

const EXAMPLES = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'threads', 'chat-app.blueprint.json'), 'utf8');
const box = (page: Page, sel: string) => page.evaluate(s => { const r = document.querySelector(s)!.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; }, sel);
const clip = async (page: Page) => {
  await page.evaluate(() => { (window as any).__clip = []; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t: string) => { (window as any).__clip.push(t); } } }); });
  await page.click('#exportBtn'); await page.click('.menu [data-a="mermaid"]');
  return page.evaluate(() => (window as any).__clip[0] as string);
};
const row = (page: Page, name: string) => page.locator('#tree .row.diagram').filter({ has: page.locator('.lbl', { hasText: new RegExp('^' + name + '$') }) });

test.beforeEach(async ({ page }) => { await guardNetwork(page); await openApp(page); });

test('your client disconnect: participants, frames, activations, Mermaid, and renames stay in sync', async ({ page }) => {
  await dropFiles(page, [{ name: 'chat-app.blueprint.json', text: EXAMPLES }]);
  await row(page, 'Client disconnect').click();
  await expect(page.locator('body')).toHaveAttribute('data-dtype', 'sequence');
  await expect(page.locator('#world [data-sp] .sq-name')).toHaveText(['client reader', 'client writer', 'ClientHandler', 'ClientRegistry', 'the socket']);
  await expect(page.locator('#world .sq-fk')).toHaveText(['alt', 'opt', 'opt']);
  await expect(page.locator('#world')).toContainText('[the writer gets an IOException]');
  await expect(page.locator('#world [data-sp].lc-green')).toHaveCount(1);   // a thread in its lane colour
  const m = await clip(page);
  // the diagram's "What this shows" line comes first, as a Mermaid comment
  const lines = m.split(/\r?\n/);
  expect(lines[0]).toBe('%% What this shows: What happens, thread by thread, when a client goes away');
  expect(lines[1]).toBe('sequenceDiagram');
  expect(m).toContain('P1->>+P3: finally → disconnect()');

  // rename the class in the class diagram and the thread in the thread diagram: the sequence follows
  await row(page, 'Server classes').click();
  await page.locator('#world .k-class .nd-name').click();
  await page.fill('#iName', 'ConnectionHandler'); await page.keyboard.press('Escape');
  await row(page, 'Server threads').click();
  await page.locator('#world [data-node="reader"] .ln-name').click();
  await page.fill('#iName', 'socket reader'); await page.keyboard.press('Escape');
  await row(page, 'Client disconnect').click();
  await expect(page.locator('#world [data-sp] .sq-name')).toHaveText(['socket reader', 'client writer', 'ConnectionHandler', 'ClientRegistry', 'the socket']);

  // the lifecycle as a state diagram
  await row(page, 'Client connection').click();
  await expect(page.locator('#world .k-state')).toHaveCount(3);
  const s = await clip(page);
  expect(s).toContain('Authenticated --> Connected: logout');
});

test('draw a sequence: participants, a message by dragging, a frame with an else branch, undo', async ({ page }) => {
  await page.locator('#tree .row.proj .more').first().click();
  await page.click('.menu [data-a="new:sequence"]');
  await page.locator('#tree input.ren').fill('Login'); await page.locator('#tree input.ren').press('Enter');
  await expect(page.locator('#empty .only-seq')).toBeVisible();
  for (const name of ['Client', 'Server']) {
    await page.click('#tools [data-add="participant"]');
    await page.fill('#sName', name); await page.keyboard.press('Tab');
  }
  await expect(page.locator('#world [data-sp] .sq-name')).toHaveText(['Client', 'Server']);
  // drag from the client's lifeline to the server's
  const a = await box(page, '#world [data-sl]:nth-of-type(1)'), lifes = await page.locator('#world [data-sl]').all();
  const la = await lifes[0].boundingBox(), lb = await lifes[1].boundingBox();
  await page.mouse.move(la!.x + la!.width / 2, la!.y + 80); await page.mouse.down();
  await page.mouse.move(lb!.x + lb!.width / 2, lb!.y + 80, { steps: 8 }); await page.mouse.up();
  expect(a).toBeTruthy();
  await expect(page.locator('#world [data-sm]')).toHaveCount(1);
  await page.fill('#sLabel', 'login(user)');
  await page.click('#sType [data-v="sync"]');
  // and a return
  await page.mouse.move(lb!.x + lb!.width / 2, lb!.y + 160); await page.mouse.down();
  await page.mouse.move(la!.x + la!.width / 2, lb!.y + 160, { steps: 8 }); await page.mouse.up();
  await page.click('#sType [data-v="return"]');
  await page.fill('#sLabel', 'ok');
  await expect(page.locator('#world .sq-act')).toHaveCount(1);   // the server is busy from the call to the return

  // wrap both messages in alt, add an else branch
  await page.locator('#world [data-sm]').first().click();
  await page.locator('#world [data-sm]').nth(1).click({ modifiers: ['Shift'] });
  await page.click('#sWrap [data-v="alt"]');
  await page.fill('#sGuard', 'valid password');
  await page.click('#sAddElse');
  await page.fill('#sGuard', 'wrong password');
  await expect(page.locator('#world .sq-fk')).toHaveText(['alt']);
  await expect(page.locator('#world')).toContainText('[wrong password]');
  const mm = await clip(page);
  expect(mm).toContain('alt valid password');
  expect(mm).toContain('else wrong password');

  // delete a message, undo brings it back
  await page.locator('#world [data-sm]').first().click();
  await page.keyboard.press('Delete');
  await expect(page.locator('#world [data-sm]')).toHaveCount(1);
  await page.keyboard.press('Control+z');
  await expect(page.locator('#world [data-sm]')).toHaveCount(2);

  await expectSaved(page);
  await page.reload(); await waitReady(page);
  await expect(page.locator('#world [data-sm]')).toHaveCount(2);
  await expect(page.locator('#world')).toContainText('login(user)');
});

test('a state diagram: states, start and end, transitions', async ({ page }) => {
  await page.locator('#tree .row.proj .more').first().click();
  await page.click('.menu [data-a="new:state"]');
  await page.locator('#tree input.ren').fill('Lifecycle'); await page.locator('#tree input.ren').press('Enter');
  await page.click('#tools [data-add="initial"]'); await page.keyboard.press('Escape');
  await page.click('#tools [data-add="state"]'); await page.fill('#iName', 'Open'); await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
  await page.click('#layoutBtn');
  await page.waitForTimeout(150);   // the layout is drawn on the next frame
  const s0 = await box(page, '#world .k-initial'), s1 = await box(page, '#world .k-state');
  await page.mouse.move(s0.x + s0.w / 2, s0.y + s0.h / 2);
  await page.mouse.move(s0.x + s0.w - 5, s0.y + s0.h / 2); await page.mouse.down();
  await page.mouse.move(s1.x + s1.w / 2, s1.y + s1.h / 2, { steps: 8 }); await page.mouse.up();
  await expect(page.locator('#world g.ed')).toHaveCount(1);
  await expect(page.locator('#insp .chip')).toHaveText('transition');
  await page.fill('#iLabel', 'created');
  await page.keyboard.press('Escape');
  const m = await clip(page);
  expect(m).toContain('[*] --> Open: created');
});
