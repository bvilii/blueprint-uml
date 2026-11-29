import { expect, test, type Page } from '@playwright/test';
import { dropFiles, guardNetwork, openApp } from './util';

/* The top bar: every tool for the diagram type is visible and inside the bar at common screen widths. */

const TYPES = ['class', 'architecture', 'threads', 'sequence', 'state'] as const;
const diagram = (type: string) => ({
  id: 'd-' + type, name: `A rather long ${type} diagram name for the top bar`, type, folderId: null, updated: 1, view: null,
  settings: { routing: 'ortho', showGroups: true },
  nodes: [], notes: [], edges: [], noteLinks: [], groups: [], lanes: [], tgroups: [], links: [], participants: [], messages: [], states: [], frames: [],
});
const PROJECT = JSON.stringify({
  format: 'blueprint-project', schemaVersion: 10, savedAt: '2026-01-01T00:00:00.000Z', app: '0.3.0',
  project: { id: 'p-bar', name: 'A project with quite a long name', created: 1, updated: 1, folders: [], threads: [], elements: [], relations: [], diagrams: TYPES.map(diagram) },
});

/** every button the bar shows: visible, not covered, inside the bar and the window; nothing scrolls */
async function barProblems(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    const bar = document.querySelector('.bar') as HTMLElement, b = bar.getBoundingClientRect();
    for (const g of bar.querySelectorAll<HTMLElement>('.grp')) if (g.scrollWidth > g.clientWidth + 1) out.push(`${g.className} scrolls (${g.scrollWidth} > ${g.clientWidth})`);
    if (bar.scrollWidth > bar.clientWidth + 1) out.push(`the bar overflows (${bar.scrollWidth} > ${bar.clientWidth})`);
    for (const btn of bar.querySelectorAll<HTMLElement>('button')) {
      if (getComputedStyle(btn).display === 'none' || btn.closest('[hidden]')) continue;
      const r = btn.getBoundingClientRect(), name = btn.dataset.add || btn.id || btn.title;
      if (r.width < 20) { out.push(`${name} is squeezed (${r.width}px)`); continue; }
      if (r.left < b.left || r.right > b.right || r.right > window.innerWidth) out.push(`${name} is outside the bar`);
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      if (!hit || !btn.contains(hit)) out.push(`${name} is covered`);
      if (!btn.title) out.push(`${name} has no tooltip`);
    }
    return out;
  });
}

test.beforeEach(async ({ page }) => { await guardNetwork(page); await openApp(page); });

for (const width of [1920, 1366, 1280]) {
  test(`at ${width} px every tool button is visible and inside the bar`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await dropFiles(page, [{ name: 'bar.blueprint.json', text: PROJECT }]);
    await expect(page.locator('#projName')).toHaveValue('A project with quite a long name');
    for (const type of TYPES) {
      await page.locator('#tree .row.diagram').filter({ hasText: `A rather long ${type} diagram` }).click();
      await expect(page.locator('body')).toHaveAttribute('data-dtype', type);
      await page.waitForTimeout(50);   // the fit check runs on the next frame
      const tools = page.locator(`#tools .only-${type === 'architecture' ? 'arch' : type === 'sequence' ? 'seq' : type}`);
      expect(await tools.count(), type).toBeGreaterThan(0);
      for (const t of await tools.all()) await expect(t).toBeInViewport({ ratio: 1 });
      expect(await barProblems(page), `${type} at ${width}`).toEqual([]);
      if (width < 1920) await expect(page.locator('#tools .lbl').first()).toBeHidden();   // icons only, names in the tooltips
    }
    // the same with the sidebar closed
    await page.click('#sideBtn');
    expect(await barProblems(page), `sidebar closed at ${width}`).toEqual([]);
  });
}

test('at 1920 px the class tools show their names; the name fields fit their text', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 900 });
  await expect(page.locator('#tools [data-add="record"] .lbl')).toBeVisible();
  const w = async () => (await page.locator('#docName').boundingBox())!.width;
  const before = await w();
  await page.fill('#docName', 'UI');
  expect(await w()).toBeLessThan(before);
  await page.fill('#docName', 'A diagram name far longer than any field should ever grow to be, really');
  expect(await w()).toBeLessThanOrEqual(281);
  expect(await barProblems(page)).toEqual([]);
});

test('the File menu holds open, Java import, export and save', async ({ page }) => {
  await page.click('#fileBtn');
  const items = await page.locator('.menu .mi').allInnerTexts();
  for (const want of [/^Open project file…/, /^Java import…/, /^PNG image/, /^SVG vector image/, /^Mermaid/, /^PlantUML code/, /^Save project file/])
    expect(items.some(t => want.test(t)), String(want)).toBe(true);
  await page.click('.menu [data-a="import"]');
  await expect(page.locator('#impTitle')).toBeVisible();
});
