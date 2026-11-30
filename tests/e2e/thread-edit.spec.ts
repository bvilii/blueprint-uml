import { expect, test, type Page } from '@playwright/test';
import { guardNetwork, openApp, settle } from './util';

/* Drawing a whole thread lifecycle by hand: start, hand-off, stop, a lifetime frame; and the one link handle on each box. */

const box = (page: Page, method: string) => page.locator('#world .tt-boxg').filter({ has: page.locator('.tt-m', { hasText: method }) }).first();
const lines = (page: Page, type: string) => page.locator(`#world [data-tline] .tt-${type}`);

async function menu(page: Page, method: string, action: string): Promise<void> {
  await box(page, method).click({ button: 'right' });
  await page.click(`.menu .mi[data-a="${action}"]`);
}

test('draw a full thread lifecycle by hand', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  const outside = await guardNetwork(page);
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await openApp(page);
  await page.locator('#tree .row.proj .more').first().click();
  await page.click('.menu [data-a="new:threads"]');
  await page.locator('#tree input.ren').fill('Chat'); await page.locator('#tree input.ren').press('Enter');
  await expect(page.locator('#empty .only-threads')).toBeVisible();
  for (const k of ['thread', 'tobject']) await expect(page.locator(`#tools [data-add="${k}"]`)).toBeVisible();
  await expect(page.locator('#tools #groupBtn')).toBeHidden();

  // Main, with its first call
  await page.click('#empty [data-add="thread"]');
  await expect(page.locator('#insp #tName')).toHaveValue('Main');
  await box(page, 'main()').click();
  await page.fill('#insp #tMethod', 'acceptLoop()');
  await page.selectOption('#insp #tObj', '+');
  await page.locator('#insp #tCls').fill('ChatServer');
  await page.locator('#insp #tCls').press('Tab');

  // start a reader from the accept loop
  await menu(page, 'acceptLoop()', 'start');
  await page.fill('#insp #tName', 'Reader');
  await expect(lines(page, 'start')).toHaveCount(1);
  await box(page, 'run()').click();
  await page.fill('#insp #tMethod', 'readLoop()');

  // and a writer, which gets work handed over from the reader
  await menu(page, 'acceptLoop()', 'start');
  await page.fill('#insp #tName', 'Writer');
  await box(page, 'run()').click();
  await page.fill('#insp #tMethod', 'take()');
  await menu(page, 'readLoop()', 'handoff');
  await box(page, 'take()').click();
  await expect(lines(page, 'handoff')).toHaveCount(1);
  await expect(page.locator('#insp #tHow')).toHaveValue('queue');

  // the reader stops the writer when the client leaves
  await menu(page, 'readLoop()', 'stop');
  await box(page, 'take()').click();
  await expect(lines(page, 'stop')).toHaveCount(1);

  // an object made from a box: it starts a thread that runs inside its lifetime frame
  await box(page, 'acceptLoop()').click();
  await page.click('#tools [data-add="tobject"]');
  await page.locator('#insp #tCls').fill('ClientHandler');
  await page.locator('#insp #tInst').fill('Béla');
  await page.locator('#insp #tInst').press('Tab');
  await expect(page.locator('#insp #tBorn option:checked')).toHaveText('acceptLoop() · Main');
  await expect(page.locator('#world .tt-fr')).toHaveCount(1);
  await expect(lines(page, 'start')).toHaveCount(3);

  // a thread's inspector: no side, no "runs inside" and no warnings
  await page.locator('#world text[data-tbranch]', { hasText: /^Reader/ }).first().click();
  await expect(page.locator('#insp #tName')).toHaveValue('Reader');
  await expect(page.locator('#insp #tSide, #insp #tIn, #insp .tocheck')).toHaveCount(0);
  await page.click('#insp #tEnd [data-v="end"]');
  await page.fill('#insp #tReason', 'readLine() = null');
  await expect(page.locator('#insp .tocheck')).toHaveCount(0);

  // undo works on the tree too
  await page.keyboard.press('Escape');
  await box(page, 'take()').click();
  await page.keyboard.press('Delete');
  await expect(box(page, 'take()')).toHaveCount(0);
  await page.keyboard.press('Control+z');
  await expect(box(page, 'take()')).toHaveCount(1);

  expect(errors).toEqual([]);
  expect(outside).toEqual([]);
});

/** drags from a box's link handle to a point, and returns what the tip said just before letting go */
async function dragHandle(page: Page, method: string, to: { x: number; y: number }): Promise<string> {
  const port = await box(page, method).locator('[data-tport]').boundingBox();
  await page.mouse.move(port!.x + port!.width / 2, port!.y + port!.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 8 });
  const tip = (await page.locator('body > .tip').last().textContent()) || '';
  await page.mouse.up();
  await settle(page);
  return tip;
}
const centre = async (page: Page, selector: string) => { const b = (await page.locator(selector).first().boundingBox())!; return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };

test('one handle on each box: drop it to start a thread, hand work over or stop a thread', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  const outside = await guardNetwork(page);
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await openApp(page);
  await page.locator('#tree .row.proj .more').first().click();
  await page.click('.menu [data-a="new:threads"]');
  await page.locator('#tree input.ren').press('Enter');
  await page.click('#empty [data-add="thread"]');
  await expect(box(page, 'main()')).toHaveCount(1);
  await expect(box(page, 'main()').locator('[data-tport]')).toHaveCount(1);

  // empty space below: a new thread below
  let m = await centre(page, '#world [data-tcall] .tt-box');
  expect(await dragHandle(page, 'main()', { x: m.x + 40, y: m.y + 130 })).toBe('New thread below');
  await expect(lines(page, 'start')).toHaveCount(1);
  await page.fill('#insp #tName', 'Reader');
  await box(page, 'run()').click();
  await page.fill('#insp #tMethod', 'readLoop()');

  // empty space above: a new thread above Main
  m = await centre(page, `#world [data-tcall="${await box(page, 'main()').getAttribute('data-tcall')}"] .tt-box`);
  expect(await dragHandle(page, 'main()', { x: m.x + 40, y: m.y - 110 })).toBe('New thread above');
  await expect(lines(page, 'start')).toHaveCount(2);
  await page.fill('#insp #tName', 'Writer');
  await box(page, 'run()').click();
  await page.fill('#insp #tMethod', 'take()');
  const y = async (name: string) => (await page.locator('#world text[data-tbranch]', { hasText: new RegExp('^' + name) }).first().boundingBox())!.y;
  expect(await y('Writer')).toBeLessThan(await y('Main'));
  expect(await y('Main')).toBeLessThan(await y('Reader'));

  // a box on another thread: a hand-off
  const take = (await box(page, 'take()').locator('.tt-box').boundingBox())!;
  expect(await dragHandle(page, 'readLoop()', { x: take.x + take.width / 2, y: take.y + take.height / 2 })).toBe('Hand over to take() · Writer');
  await expect(lines(page, 'handoff')).toHaveCount(1);
  await expect(page.locator('#insp #tHow')).toHaveValue('queue');

  // another thread's line: a stop, and the stopped thread ends
  const lane = await page.evaluate(() => {
    const id = [...document.querySelectorAll<SVGElement>('#world text[data-tbranch]')].find(t => /^Writer/.test(t.textContent || ''))!.dataset.tbranch!;
    const r = document.querySelector(`#world .tt-ln[data-tbranch="${id}"]`)!.getBoundingClientRect();
    // a point on the line clear of its box: after the box when the line goes on, else before it
    const b = [...document.querySelectorAll('#world .tt-boxg')].find(g => g.querySelector('.tt-m')!.textContent === 'take()')!.getBoundingClientRect();
    return { x: r.right - b.right > 16 ? (b.right + r.right) / 2 : (r.left + b.left) / 2, y: r.top + r.height / 2 };
  });
  expect(await dragHandle(page, 'readLoop()', lane)).toBe('Stop Writer');
  await expect(lines(page, 'stop')).toHaveCount(1);
  await page.locator('#world text[data-tbranch]', { hasText: /^Writer/ }).first().click();
  await expect(page.locator('#insp #tEnd [data-v="end"]')).toHaveClass(/on/);

  // undo takes the stop back
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+z');
  await expect(lines(page, 'stop')).toHaveCount(0);

  expect(errors).toEqual([]);
  expect(outside).toEqual([]);
});
