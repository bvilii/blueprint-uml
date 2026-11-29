import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dropFiles, openApp } from './util';

/* Readability of thread diagrams: no arrow through a box, no label on top of another label or a box. */

const fixture = (f: string) => readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'threads', f), 'utf8');
const EXAMPLES = fixture('chat-app.blueprint.json'), TWELVE = fixture('twelve-lanes.blueprint.json');

/** measures the drawn diagram in world coordinates and lists every problem found */
const problems = (page: Page) => page.evaluate(() => {
  type R = { name: string; x1: number; y1: number; x2: number; y2: number };
  const out: string[] = [];
  // boxes: steps, shared objects and lane headers
  const boxes: R[] = [...document.querySelectorAll<SVGGElement>('#world [data-node]')].flatMap(g => {
    const shape = g.querySelector<SVGGraphicsElement>('.st-box, .sh-box, .ln-head, .ak-shape'); if (!shape) return [];
    const m = g.transform.baseVal.consolidate()!.matrix, b = shape.getBBox();
    const label = g.querySelector('.st-m, .sh-name, .ln-name, .nd-name')?.textContent || g.dataset.node!;
    return [{ name: label, x1: m.e + b.x, y1: m.f + b.y, x2: m.e + b.x + b.width, y2: m.f + b.y + b.height }];
  });
  // arrows: their path as a polyline
  for (const g of document.querySelectorAll<SVGGElement>('#world g.ed')) {
    const d = g.querySelector('.ed-line')!.getAttribute('d')!;
    const nums = (d.match(/-?\d+(\.\d+)?/g) || []).map(Number), pts: [number, number][] = [];
    for (let i = 0; i + 1 < nums.length; i += 2) pts.push([nums[i], nums[i + 1]]);
    const label = g.querySelector('.ed-label')?.textContent || g.dataset.edge!;
    for (let i = 1; i < pts.length; i++) {
      const [a, b] = [pts[i - 1], pts[i]];
      const sx1 = Math.min(a[0], b[0]), sx2 = Math.max(a[0], b[0]), sy1 = Math.min(a[1], b[1]), sy2 = Math.max(a[1], b[1]);
      for (const r of boxes) {
        // strictly inside the box (a line may touch its own box's outline where it starts or ends)
        if (sx2 > r.x1 + 1.5 && sx1 < r.x2 - 1.5 && sy2 > r.y1 + 1.5 && sy1 < r.y2 - 1.5) out.push(`arrow "${label}" passes through "${r.name}"`);
      }
    }
  }
  // labels and hand-off icons
  const tags: R[] = [
    ...[...document.querySelectorAll<SVGTextElement>('#world .ed-label')].map(t => { const b = t.getBBox(); return { name: 'label "' + t.textContent + '"', x1: b.x, y1: b.y, x2: b.x + b.width, y2: b.y + b.height }; }),
    ...[...document.querySelectorAll<SVGGElement>("#world g.ed > .ed-icon")].map(g => { const m = g.transform.baseVal.consolidate()!.matrix; return { name: 'icon of "' + (g.parentElement!.querySelector('.ed-label')?.textContent || g.parentElement!.dataset.edge) + '"', x1: m.e - 8.5, y1: m.f - 8.5, x2: m.e + 8.5, y2: m.f + 8.5 }; }),
  ];
  // lane and group frames: a label may not cross their left or right edge
  const frames: R[] = [...document.querySelectorAll<SVGGElement>('#world [data-lanebody], #world [data-tgbody]')].map(g => {
    const m = g.transform.baseVal.consolidate()!.matrix, r = g.querySelector('rect')!;
    return { name: (g.dataset.lanebody ? 'lane ' : 'group ') + (g.dataset.lanebody || g.dataset.tgbody), x1: m.e, y1: m.f, x2: m.e + +r.getAttribute('width')!, y2: m.f + +r.getAttribute('height')! };
  });
  for (const t of document.querySelectorAll<SVGTextElement>('#world .ed-label')) {
    const b = t.getBBox();
    for (const f of frames) for (const x of [f.x1, f.x2])
      if (b.x < x - 1 && b.x + b.width > x + 1 && b.y + b.height > f.y1 && b.y < f.y2) out.push(`label "${t.textContent}" crosses the border of ${f.name}`);
  }
  const hit = (a: R, b: R, pad: number) => a.x1 < b.x2 - pad && a.x2 > b.x1 + pad && a.y1 < b.y2 - pad && a.y2 > b.y1 + pad;
  tags.forEach((t, i) => {
    tags.slice(i + 1).forEach(u => { if (hit(t, u, 1)) out.push(`${t.name} overlaps ${u.name}`); });
    if (t.name.startsWith('label')) boxes.forEach(b => { if (hit(t, b, 1)) out.push(`${t.name} overlaps the box "${b.name}"`); });
  });
  return out;
});

test.beforeEach(async ({ page }) => {
  await openApp(page);
  await dropFiles(page, [{ name: 'chat-app.blueprint.json', text: EXAMPLES }]);
  await expect(page.locator('#projName')).toHaveValue('Chat app threads');
});

for (const diagram of ['Server threads', 'Client threads']) {
  test(`${diagram}: no arrow through a box, no overlapping labels, in type view and instance view`, async ({ page }) => {
    await page.locator('#tree .row.diagram').filter({ hasText: diagram }).click();
    await expect(page.locator('#world .k-lane')).toHaveCount(4);
    expect(await problems(page)).toEqual([]);
    await page.click('#instBtn');
    await expect(page.locator('#instBanner')).toBeVisible();
    expect(await problems(page)).toEqual([]);
  });
}

test('Deployment (architecture): no arrow through a box, no overlapping labels', async ({ page }) => {
  await page.locator('#tree .row.diagram').filter({ hasText: 'Deployment' }).click();
  await expect(page.locator('#world .ak-icon')).toHaveCount(3);
  expect(await problems(page)).toEqual([]);
});

test('arrows that start at a lane start at its header', async ({ page }) => {
  await page.locator('#tree .row.diagram').filter({ hasText: 'Server threads' }).click();
  const bad = await page.evaluate(() => {
    const out: string[] = [];
    for (const g of document.querySelectorAll<SVGGElement>('#world g.ed')) {
      const d = g.querySelector('.ed-line')!.getAttribute('d')!, n = (d.match(/-?\d+(\.\d+)?/g) || []).map(Number);
      const ends: [number, number][] = [[n[0], n[1]], [n[n.length - 2], n[n.length - 1]]];
      for (const lane of document.querySelectorAll<SVGGElement>('#world .k-lane')) {
        const m = lane.transform.baseVal.consolidate()!.matrix, head = lane.querySelector('.ln-head')!, body = document.querySelector(`[data-lanebody="${lane.dataset.node}"] .ln-body`)!;
        const w = +head.getAttribute('width')!, hh = +head.getAttribute('height')!, H = +body.getAttribute('height')!;
        // an end on the lane's outline below the header would leave it unclear where the arrow belongs
        for (const [x, y] of ends) {
          const onSide = (Math.abs(x - m.e) < 1 || Math.abs(x - m.e - w) < 1) && y > m.f + hh + 1 && y < m.f + H;
          if (onSide) out.push(`${g.querySelector('.ed-label')?.textContent || g.dataset.edge} ends on the side of ${lane.querySelector('.ln-name')!.textContent} below its header`);
        }
      }
    }
    return out;
  });
  expect(bad).toEqual([]);
});

test('folded access arrows: a "used by" list, arrows shown on hover', async ({ page }) => {
  await page.locator('#tree .row.diagram').filter({ hasText: 'Server threads' }).click();
  const all = await page.locator('#world g.ed').count();
  await page.locator('#world [data-node="o-registry"] .sh-name').click();
  await page.check('#iFold');
  await page.keyboard.press('Escape');
  await page.mouse.move(5, 300);
  await expect(page.locator('#world [data-node="o-registry"]')).toContainText('used by: client reader (R/W)');
  await expect(page.locator('#world g.ed')).toHaveCount(all - 1);
  await page.locator('#world [data-node="o-registry"] .sh-name').hover();
  await expect(page.locator('#world g.ed')).toHaveCount(all);
  expect(await problems(page)).toEqual([]);
});

test('twelve lanes in three groups: readable, in start-tree order, each group folds', async ({ page }) => {
  await dropFiles(page, [{ name: 'twelve-lanes.blueprint.json', text: TWELVE }]);
  await expect(page.locator('#projName')).toHaveValue('Twelve lanes');
  await page.locator('#tree .row.diagram').filter({ hasText: 'Twelve lanes' }).click();
  await expect(page.locator('#world .k-lane')).toHaveCount(13);
  expect(await problems(page)).toEqual([]);
  // the start tree: main, then each service's four lanes one level deeper each time
  const tree = page.locator('#startTree');
  await expect(tree.locator('.st-node')).toHaveCount(13);
  const depth = await tree.locator('.st-node').evaluateAll(bs => bs.map(b => getComputedStyle(b).getPropertyValue('--d').trim()));
  expect(depth).toEqual(['0', '1', '2', '3', '4', '1', '2', '3', '4', '1', '2', '3', '4']);
  // lanes left to right in that same order
  const order = await page.evaluate(() => [...document.querySelectorAll<SVGGElement>('#world [data-lanebody]')]
    .map(g => [g.dataset.lanebody!, g.transform.baseVal.consolidate()!.matrix.e] as const).sort((a, b) => a[1] - b[1]).map(a => a[0]));
  expect(order).toEqual(['main', ...['mail', 'billing', 'orders'].flatMap(s => [0, 1, 2, 3].map(i => s + i))]);
  // the executor arrow goes into the worker pool lane
  await expect(tree).toContainText('workerPool.submit()');
  // fold all three: three small boxes, no lane of theirs left, still nothing overlapping
  for (const g of ['g-orders', 'g-billing', 'g-mail']) // the diagram is wider than the window, so the button may be off screen: press it where it is
    await page.locator(`#world [data-tgfold="${g}"]`).dispatchEvent('pointerdown', { button: 0, pointerId: 1, isPrimary: true });
  await expect(page.locator('#world .k-lane')).toHaveCount(1);
  await expect(page.locator('#world .tg-sum')).toHaveCount(3);
  await expect(page.locator('#world .tg-sum').first()).toContainText('4 lanes');
  expect(await problems(page)).toEqual([]);
});
