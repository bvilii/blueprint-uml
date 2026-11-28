import { expect, type Page } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
// pathToFileURL encodes spaces in the project path (for example "Blueprint UML" becomes Blueprint%20UML)
export const APP = resolve(root, 'dist', 'blueprint.html');
export const APP_URL = pathToFileURL(APP).href;
export const LEGACY_URL = pathToFileURL(resolve(root, 'legacy', 'index.html')).href;
export const hasLegacyApp = existsSync(resolve(root, 'legacy', 'index.html'));
export const fixturePath = (name: string) => resolve(root, 'tests', 'fixtures', 'legacy', name);
export const fixtureText = (name: string) => readFileSync(fixturePath(name), 'utf8');

if (!existsSync(APP)) throw new Error('dist/blueprint.html is missing: run `npm run build` first (npm run test:e2e does it for you).');

/** blocks everything that is not the file itself, and records any attempt */
export async function guardNetwork(page: Page): Promise<string[]> {
  const outside: string[] = [];
  page.on('request', r => { const u = r.url(); if (!/^(file|data|blob|about):/i.test(u)) outside.push(u); });
  await page.route(/^(https?|wss?|ftp):/i, route => route.abort());
  return outside;
}

/**
 * Waits until fn() returns something truthy in the page. (Playwright's waitForFunction evaluates a
 * string inside the page, which the app's Content-Security-Policy rightly forbids.)
 */
export async function waitInPage<T>(page: Page, fn: () => T, timeout = 10_000): Promise<T> {
  let value: T | undefined;
  await expect.poll(async () => (value = await page.evaluate(fn)) ? true : false, { timeout, intervals: [50, 100, 200] }).toBe(true);
  return value as T;
}
export const waitReady = (page: Page) => waitInPage(page, () => (window as any).__blueprintReady === true);

/** opens the app; the project overview that a project with several diagrams opens on stays off unless asked for */
export async function openApp(page: Page, opts: { overview?: boolean } = {}): Promise<void> {
  await page.goto(APP_URL);
  await waitReady(page);
  if (!opts.overview) await page.evaluate(() => localStorage.setItem('bp1.overview', '0'));
  await settle(page);
}

/** every embedded font face loaded, then two frames for the redraw */
export async function settle(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const faces = ['400 13px "IBM Plex Sans"', '500 13px "IBM Plex Sans"', '600 13px "IBM Plex Sans"', 'italic 400 13px "IBM Plex Sans"', 'italic 600 13px "IBM Plex Sans"',
      '400 13px "IBM Plex Mono"', '500 13px "IBM Plex Mono"', 'italic 400 13px "IBM Plex Mono"'];
    await Promise.all(faces.flatMap(f => [document.fonts.load(f, 'abcÁő'), document.fonts.load(f, 'ő')]));
    await document.fonts.ready;
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  });
}

/** drops files onto the window, the way dragging them from the file manager does */
export async function dropFiles(page: Page, files: { name: string; text: string }[]): Promise<void> {
  await page.evaluate(fs => {
    const dt = new DataTransfer();
    for (const f of fs) dt.items.add(new File([f.text], f.name, { type: 'application/json' }));
    document.body.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
    document.body.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
  }, files);
}

export const nodeCount = (page: Page) => page.locator('#world [data-node]').count();
export async function expectSaved(page: Page): Promise<void> {
  await expect(page.locator('#saveState')).toHaveText('Saved', { timeout: 5000 });
  await expect(page.locator('#saveState')).not.toHaveClass(/busy/);
}

export const maliciousPath = (name: string) => resolve(root, 'tests', 'fixtures', 'malicious', name);
export const maliciousText = (name: string) => readFileSync(maliciousPath(name), 'utf8');

/**
 * Clicks something that downloads a file and returns the file's name and text.
 * Edge's updater closes Edge after a completed download under test automation, so in Edge the file
 * is read from the blob behind the download link instead (the page's CSP forbids fetch).
 */
export async function captureDownload(page: Page, click: () => Promise<void>, edge: boolean): Promise<{ name: string; text: string }> {
  if (!edge) {
    const [dl] = await Promise.all([page.waitForEvent('download'), click()]);
    return { name: dl.suggestedFilename(), text: readFileSync((await dl.path())!, 'utf8') };
  }
  await page.evaluate(() => {
    const w = window as any;
    w.__download = null;
    if (w.__captureOn) return;
    w.__captureOn = true;
    const blobs = new Map<string, Blob>(), make = URL.createObjectURL;
    URL.createObjectURL = (o: Blob | MediaSource) => { const u = make(o); if (o instanceof Blob) blobs.set(u, o); return u; };
    const orig = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
      const blob = this.download && blobs.get(this.href);
      if (blob) { const name = this.download; blob.text().then(t => { w.__download = { name, text: t }; }); return; }
      orig.call(this);
    };
  });
  await click();
  return waitInPage(page, () => (window as any).__download as { name: string; text: string });
}
