import { expect, test, type Page } from '@playwright/test';
import { guardNetwork, openApp, settle } from './util';

/* Drawing a whole thread lifecycle by hand: start, hand-off, stop, a lifetime frame, folding it. */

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

  // both run inside a ClientHandler's lifetime frame
  await box(page, 'readLoop()').click();
  await page.click('#tools [data-add="tobject"]');
  await page.locator('#insp #tCls').fill('ClientHandler');
  await page.locator('#insp #tInst').fill('Béla');
  await page.selectOption('#insp #tBorn', { label: 'acceptLoop() · Main' });
  await settle(page);
  for (const name of ['Reader', 'Writer']) {
    await page.locator('#world text[data-tbranch]', { hasText: new RegExp('^' + name) }).first().click();
    await page.selectOption('#insp #tIn', { label: 'ClientHandler · Béla' });
  }
  await expect(page.locator('#world .tt-fr')).toHaveCount(1);
  await page.locator('#world text[data-tbranch]', { hasText: /^Reader/ }).first().click();
  await page.click('#insp #tEnd [data-v="end"]');
  await page.fill('#insp #tReason', 'readLine() = null');

  // the object's inspector tells its story
  await page.locator('#world [data-tframe] text').first().click();
  await expect(page.locator('#insp #tSum')).toContainText('Reader');
  await expect(page.locator('#insp #tLifeF')).toContainText('Born in acceptLoop on Main');

  // fold the frame: one box, and the start lines land on it
  await page.check('#insp #tFold');
  await expect(page.locator('#world .tt-boxg .tt-m', { hasText: 'folded' })).toHaveCount(1);
  await expect(box(page, 'readLoop()')).toHaveCount(0);
  await expect(lines(page, 'start')).toHaveCount(1);
  await page.uncheck('#insp #tFold');
  await expect(box(page, 'readLoop()')).toHaveCount(1);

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
