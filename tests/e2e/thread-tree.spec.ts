import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { captureDownload, dropFiles, guardNetwork, openApp, settle } from './util';

/* The thread diagrams of the chat app example, drawn with real fonts: nothing overlapping, the legend in exports. */

const EXAMPLES = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'threads', 'chat-app.blueprint.json'), 'utf8');

async function openSample(page: Page, which: 'server' | 'client'): Promise<void> {
  await dropFiles(page, [{ name: 'chat-app.blueprint.json', text: EXAMPLES }]);
  await expect(page.locator('#projName')).toHaveValue('Chat app threads');
  const name = which === 'server' ? 'Server threads' : 'Client threads';
  await page.locator('#tree .row.diagram').filter({ has: page.locator('.lbl', { hasText: new RegExp('^' + name + '$') }) }).click();
  await expect(page.locator('#world .tt-boxg').first()).toBeVisible();
  await settle(page);
}

/** overlaps between boxes, labels and box texts, as the browser lays them out */
const overlaps = (page: Page) => page.evaluate(() => {
  type R = { x: number; y: number; w: number; h: number; what: string };
  const rect = (el: Element, what: string): R => { const b = el.getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height, what }; };
  const boxes = [...document.querySelectorAll('#world .tt-box')].map(e => rect(e, 'box ' + e.parentElement!.querySelector('.tt-m')!.textContent));
  const labels = [...document.querySelectorAll('#world .tt > text, #world .tt > g:not(.tt-boxg):not(.tt-legend) > text')].map(e => rect(e, 'label ' + e.textContent));
  const hit = (a: R, b: R) => a.x < b.x + b.w - 0.5 && b.x < a.x + a.w - 0.5 && a.y < b.y + b.h - 0.5 && b.y < a.y + a.h - 0.5;
  const out: string[] = [];
  const all = [...boxes, ...labels];
  for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) if (hit(all[i], all[j])) out.push(`${all[i].what} × ${all[j].what}`);
  // the texts inside each box stay inside it
  for (const g of document.querySelectorAll('#world .tt-boxg')) {
    const b = rect(g.querySelector('.tt-box')!, '');
    for (const t of g.querySelectorAll('text')) { const r = rect(t, ''); if (r.x + r.w > b.x + b.w + 0.5 || r.x < b.x - 0.5) out.push(`text "${t.textContent}" sticks out of its box`); }
    const chips = [...g.querySelectorAll('.tt-chip rect')].map(c => rect(c, 'chip'));
    const m = rect(g.querySelector('.tt-m')!, '');
    for (const c of chips) if (hit(c, m)) out.push(`a chip covers "${g.querySelector('.tt-m')!.textContent}"`);
  }
  return out;
});

for (const width of [1280, 1920]) for (const which of ['server', 'client'] as const) {
  test(`the chat ${which} sample has no overlap at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 1280 ? 800 : 1080 });
    const outside = await guardNetwork(page);
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    await openApp(page);
    await openSample(page, which);
    expect(await overlaps(page)).toEqual([]);
    expect(await page.locator('#world .tt-boxg').count()).toBe(which === 'server' ? 11 : 8);
    expect(errors).toEqual([]);
    expect(outside).toEqual([]);
  });
}

test('the SVG export has the legend', async ({ page }) => {
  await openApp(page);
  await openSample(page, 'server');
  await page.click('#fileBtn');
  const { name, text } = await captureDownload(page, () => page.click('.mi[data-a="svg"]'));
  expect(name).toMatch(/\.svg$/);
  expect(text).toContain('tt-legend');
  expect(text).toContain('hands work over');
  expect(text).toContain('ClientHandler · Béla – 1 per client');
});
