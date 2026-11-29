import { expect, test, type Page } from '@playwright/test';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dropFiles, guardNetwork, openApp } from './util';

/* New boxes never land on existing ones; Escape closes the inspector; callbacks; thread hints from Java. */

const here = dirname(fileURLToPath(import.meta.url));
const EXAMPLES = readFileSync(resolve(here, '..', 'fixtures', 'threads', 'chat-app.blueprint.json'), 'utf8');
const SERVER = readdirSync(resolve(here, '..', 'fixtures', 'java', 'server')).map(f => readFileSync(join(here, '..', 'fixtures', 'java', 'server', f), 'utf8')).join('\n\n');

/** every pair of boxes that overlap: lanes, thread groups (frames), steps, shared objects, the shared zone */
const overlaps = (page: Page) => page.evaluate(() => {
  type R = { name: string; x1: number; y1: number; x2: number; y2: number; kind: string; id: string };
  const rs: R[] = [];
  for (const g of document.querySelectorAll<SVGGElement>('#world [data-node]')) {
    const m = g.transform.baseVal.consolidate()!.matrix, kind = /k-(\w+)/.exec(g.getAttribute('class')!)![1];
    if (!['lane', 'step', 'shared', 'tgroup'].includes(kind)) continue;
    const body = kind === 'lane' ? document.querySelector(`[data-lanebody="${g.dataset.node}"] rect`) : kind === 'tgroup' ? document.querySelector(`[data-tgbody="${g.dataset.node}"] rect`) : g.querySelector('.st-box, .sh-box');
    const w = +body!.getAttribute('width')!, h = +body!.getAttribute('height')!;
    rs.push({ name: g.querySelector('.ln-name, .tg-name, .st-m, .sh-name')?.textContent || kind, x1: m.e, y1: m.f, x2: m.e + w, y2: m.f + h, kind, id: g.dataset.node! });
  }
  const z = document.querySelector('#world .sz-box');
  if (z) rs.push({ name: 'shared zone', x1: +z.getAttribute('x')!, y1: +z.getAttribute('y')!, x2: +z.getAttribute('x')! + +z.getAttribute('width')!, y2: +z.getAttribute('y')! + +z.getAttribute('height')!, kind: 'zone', id: 'zone' });
  const inside = (a: R, b: R) => a.x1 >= b.x1 - 1 && a.y1 >= b.y1 - 1 && a.x2 <= b.x2 + 1 && a.y2 <= b.y2 + 1;
  const out: string[] = [];
  for (let i = 0; i < rs.length; i++) for (let j = i + 1; j < rs.length; j++) {
    const a = rs[i], b = rs[j];
    if (!(a.x1 < b.x2 && a.x2 > b.x1 && a.y1 < b.y2 && a.y2 > b.y1)) continue;
    // things meant to sit inside others: steps in lanes, lanes and objects in groups, objects in the zone
    if (inside(a, b) || inside(b, a)) { const [s, l] = inside(a, b) ? [a, b] : [b, a]; if ((s.kind === 'step' && l.kind === 'lane') || (l.kind === 'tgroup' && ['lane', 'step', 'shared'].includes(s.kind)) || (l.kind === 'zone' && s.kind === 'shared')) continue; }
    out.push(`${a.name} overlaps ${b.name}`);
  }
  return out;
});

test.beforeEach(async ({ page }) => {
  await guardNetwork(page); await openApp(page);
  await dropFiles(page, [{ name: 'chat-app.blueprint.json', text: EXAMPLES }]);
  await expect(page.locator('#projName')).toHaveValue('Chat app threads');
});

test('new lanes, steps, shared objects and groups never land on existing boxes', async ({ page }) => {
  await page.locator('#tree .row.diagram', { hasText: 'Server threads' }).click();
  await expect.poll(() => overlaps(page)).toEqual([]);
  const zoneBefore = await page.evaluate(() => +document.querySelector('#world .sz-box')!.getAttribute('x')!);
  await page.click('#tools [data-add="lane"]');
  await page.keyboard.press('Escape');
  await expect.poll(() => overlaps(page)).toEqual([]);
  expect(await page.evaluate(() => +document.querySelector('#world .sz-box')!.getAttribute('x')!)).toBeGreaterThan(zoneBefore);   // the zone moved over
  // a step into the selected lane, a few times (the lane grows), a shared object, a group
  await page.locator('#world [data-node="writer"] .ln-name').click({ force: true });
  for (let i = 0; i < 4; i++) { await page.click('#tools [data-add="step"]'); await page.keyboard.press('Escape'); await page.locator('#world [data-node="writer"] .ln-name').click({ force: true }); }
  await page.keyboard.press('Escape');
  await page.click('#tools [data-add="step"]'); await page.keyboard.press('Escape');
  await page.click('#tools [data-add="shared"]'); await page.keyboard.press('Escape');
  await page.click('#tools [data-add="shared"]'); await page.keyboard.press('Escape');
  await page.click('#tools [data-add="tgroup"]'); await page.keyboard.press('Escape');
  await page.click('#tools [data-add="lane"]'); await page.keyboard.press('Escape');
  await expect.poll(() => overlaps(page)).toEqual([]);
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

test('a callback to a lane offers the called method as a step there', async ({ page }) => {
  await page.locator('#tree .row.diagram', { hasText: 'Server threads' }).click();
  // the example's callback and its step in the writer
  await expect(page.locator('#world [data-node="s-wdisc"]')).toContainText('via callback');
  await page.locator('#world g.ed .ed-label', { hasText: 'interrupt() on disconnect' }).click({ force: true });
  await page.click('#iType [data-t="callback"]');
  await page.fill('#iLabel', 'this::cleanup');
  await page.keyboard.press('Tab');
  await expect(page.locator('#insp .offer')).toContainText('Add MyClass.cleanup()'.replace('MyClass', 'ClientHandler'));
  await expect(page.locator('#iCbAdd')).toHaveCSS('white-space', 'nowrap');
  const h = await page.locator('#iCbAdd').evaluate(b => b.getBoundingClientRect().height);
  expect(h).toBeLessThan(40);   // one line
  await page.click('#iCbAdd');
  await expect(page.locator('#world .k-step', { hasText: 'cleanup()' })).toContainText('via callback');
});

test('Java import with thread hints: a summary with built-in icons and a draft that shows what it found', async ({ page }) => {
  await page.click('#fileBtn'); await page.click('.menu [data-a="import"]');
  await page.fill('#javaSrc', SERVER);
  await page.check('#optThreads');
  await page.click('#doImport');
  await page.click('.modal.confirm [data-choice="use"]');   // the example project has these classes already
  const report = page.locator('.sheet.report');
  await expect(report).toBeVisible();
  await expect(report).toContainText('4 lanes');
  await expect(report).toContainText('1 queue hand-off');
  await expect(report).toContainText('1 callback');
  await expect(report).toContainText('things to check');
  expect(await report.locator('li svg').count()).toBe(await report.locator('li').count());   // icons are inline SVG, not a font
  for (const b of await report.locator('footer .btn').all()) expect((await b.boundingBox())!.height).toBeLessThan(40);
  await report.locator('[data-report="ok"]').click();
  await expect(page.locator('#docName')).toHaveValue(/threads \(draft\)$/);
  await expect(page.locator('#world .k-lane')).toHaveCount(4);
  await expect(page.locator('#world .k-tgroup')).toContainText('connection · 1 per connection');
  await expect(page.locator('#world g.ed .ed-line')).not.toHaveCount(0);
  await expect(page.locator('#world')).toContainText('this::disconnect');
  await expect(page.locator('#world')).toContainText('offer(…)');
  await expect(page.locator('#world .k-note')).toContainText('To check');
});
