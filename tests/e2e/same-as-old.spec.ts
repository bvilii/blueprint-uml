import { expect, test, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { LEGACY_URL, dropFiles, fixturePath, fixtureText, guardNetwork, hasLegacyApp, openApp, settle } from './util';

/* Your real diagrams must look exactly as they did in the old single-file app:
   the same SVG for every box, line and group, and the same Mermaid and PlantUML text. */

test.skip(!hasLegacyApp, 'legacy/index.html (the old app) is needed for this comparison');

async function captureClipboard(page: Page): Promise<void> {
  await page.evaluate(() => {
    (window as any).__clip = [];
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t: string) => { (window as any).__clip.push(t); } } });
  });
}
/** the old app has an Export button; the new one keeps export in its File menu */
async function exportTexts(page: Page, button: string): Promise<string[]> {
  await captureClipboard(page);
  for (const a of ['mermaid', 'puml']) {
    await page.click(button);
    await page.click(`.menu [data-a="${a}"]`);
  }
  await expect.poll(() => page.evaluate(() => (window as any).__clip.length)).toBe(2);
  return page.evaluate(() => (window as any).__clip);
}
// hover help (data-help) is not drawn, so it is left out of the comparison
const world = (page: Page) => page.evaluate(() => document.querySelector("#world")!.innerHTML.replace(/ data-help="[^"]*"/g, ""));

for (const name of ['Client.json', 'server.json']) {
  test(`${name} renders the same as in the old app`, async ({ browser }) => {
    const raw = JSON.parse(fixtureText(name));

    const oldPage = await (await browser.newContext({ viewport: { width: 1400, height: 860 } })).newPage();
    const oldOutside = await guardNetwork(oldPage);
    await oldPage.goto(LEGACY_URL);
    await settle(oldPage);
    await oldPage.setInputFiles('#jsonInput', fixturePath(name));
    await expect(oldPage.locator('#docName')).toHaveValue(raw.name);
    await settle(oldPage);
    const oldSvg = await world(oldPage);
    const oldText = await exportTexts(oldPage, '#exportBtn');

    const newPage = await (await browser.newContext({ viewport: { width: 1400, height: 860 } })).newPage();
    const newOutside = await guardNetwork(newPage);
    await openApp(newPage);
    await dropFiles(newPage, [{ name, text: fixtureText(name) }]);
    await expect(newPage.locator('#docName')).toHaveValue(raw.name);
    await settle(newPage);
    // the one thing the old app could not show: a mark on boxes that are a second element of the same name
    const newSvg = (await world(newPage)).replace(/<g class="nd-dup"[^>]*>.*?<\/text><\/g>/g, '');
    const newText = await exportTexts(newPage, '#fileBtn');

    if (oldSvg !== newSvg) {
      mkdirSync('test-results', { recursive: true });
      writeFileSync(`test-results/${name}.old.svg.txt`, oldSvg.replace(/></g, '>\n<'));
      writeFileSync(`test-results/${name}.new.svg.txt`, newSvg.replace(/></g, '>\n<'));
    }
    expect(newSvg.length).toBeGreaterThan(1000);
    expect(newSvg, 'canvas SVG differs from the old app (see test-results/*.svg.txt)').toBe(oldSvg);
    expect(newText).toEqual(oldText);
    expect([...oldOutside, ...newOutside]).toEqual([]);
  });
}
