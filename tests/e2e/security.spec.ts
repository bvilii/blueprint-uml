import { expect, test, type Page } from '@playwright/test';
import { captureDownload, dropFiles, guardNetwork, maliciousText, nodeCount, openApp } from './util';

/* Files full of HTML and script must open as plain text: nothing in them may ever run. */

/** records every attempt that would mean injected code ran, and every CSP block */
async function arm(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as any;
    w.__pwned = false;
    w.__blocked = [];
    document.addEventListener('securitypolicyviolation', e => w.__blocked.push(e.violatedDirective));
    // any alert/confirm/prompt would also count
    w.alert = w.confirm = w.prompt = () => { w.__pwned = 'dialog'; };
  });
}
const pwned = (page: Page) => page.evaluate(() => (window as any).__pwned);
const edge = () => test.info().project.name === 'edge';

/** the SVG export, parsed as a document: no scripts, no foreign HTML, no event handlers, no javascript: links */
async function svgProblems(page: Page, svg: string): Promise<string[]> {
  return page.evaluate(text => {
    const d = new DOMParser().parseFromString(text, 'image/svg+xml'), out: string[] = [];
    if (d.querySelector('parsererror')) out.push('not well-formed');
    for (const el of d.querySelectorAll('*')) {
      if (/^(script|foreignObject|iframe|object|embed|img|a|use|image)$/i.test(el.localName)) out.push('element ' + el.localName);
      for (const a of el.attributes) {
        if (/^on/i.test(a.name)) out.push(`${el.localName}[${a.name}]`);
        if (/javascript:/i.test(a.value) || (/href$/i.test(a.name) && !a.value.startsWith('#'))) out.push(`${el.localName}[${a.name}=${a.value}]`);
      }
    }
    return out;
  }, svg);
}

test('a malicious old diagram and project file open as plain text, and nothing in them runs', async ({ page }) => {
  const outside = await guardNetwork(page);
  await openApp(page);
  await arm(page);

  // an old diagram, under a file name that is itself HTML
  await dropFiles(page, [{ name: '<img src=x onerror="window.__pwned=\'filename\'">.json', text: maliciousText('diagram.json') }]);
  await expect(page.locator('#world [data-node]')).toHaveCount(3);
  await expect(page.locator('#docName')).toHaveValue(/^Evil <img src=x onerror=/);   // the payload is shown as text
  await expect(page.locator('#world')).toContainText('<script>window.__pwned');

  // select every box (fills the inspector with the payloads), then the diagram menu and the export menu
  for (const n of await page.locator('#world [data-node]').all()) { await n.click({ force: true }); await page.waitForTimeout(50); }
  await page.click('#docMenuBtn'); await page.waitForTimeout(100); await page.keyboard.press('Escape');
  await page.mouse.click(5, 300);

  const svg = await captureDownload(page, async () => { await page.click('#exportBtn'); await page.click('.menu [data-a="svg"]'); }, edge());
  expect(svg.name).toMatch(/\.svg$/);
  expect(svg.name).not.toMatch(/[<>"]/);
  expect(await svgProblems(page, svg.text)).toEqual([]);
  expect(svg.text).toContain('&lt;script&gt;');

  // a project file
  await dropFiles(page, [{ name: 'project.blueprint.json', text: maliciousText('project.blueprint.json') }]);
  await expect(page.locator('#projName')).toHaveValue(/^Evil project /);
  expect(await nodeCount(page)).toBe(3);
  await page.click('#docMenuBtn'); await page.waitForTimeout(100); await page.keyboard.press('Escape');
  for (const n of await page.locator('#world [data-node]').all()) { await n.click({ force: true }); await page.waitForTimeout(50); }

  // the sidebar shows the project, folder and diagram names; open their menus too (move lists every folder)
  await expect(page.locator('#tree .row.folder .lbl').first()).toContainText('<img src=x');
  for (const r of await page.locator('#tree .row.proj, #tree .row.folder, #tree .row.diagram').all()) {
    await r.click({ button: 'right' }); await page.waitForTimeout(50);
    const move = page.locator('.menu [data-a="move"]');
    if (await move.count()) { await move.click(); await page.waitForTimeout(50); }
    await page.keyboard.press('Escape');
  }
  await page.click('#legendBtn');
  expect(await page.evaluate(() => document.querySelectorAll('#tree img, #tree script, .menu img, #folderCrumb *').length)).toBe(0);

  // hover everything too, in case an onmouseover had slipped into an attribute
  for (const el of await page.locator('#world [data-node], #world [data-edge], #world [data-group]').all()) await el.hover({ force: true }).catch(() => {});
  await page.waitForTimeout(300);

  expect(await pwned(page)).toBe(false);
  expect(await page.evaluate(() => document.querySelectorAll('#world script, #world foreignObject, #world img, body img').length)).toBe(0);
  expect(outside).toEqual([]);
});

test('the Content-Security-Policy stops injected scripts and event handlers', async ({ page }) => {
  await openApp(page);
  await arm(page);
  // pretend something got past the escaping: the policy must still refuse to run it
  await page.evaluate(() => {
    const s = document.createElement('script'); s.textContent = "window.__pwned = 'inline script'"; document.body.appendChild(s);
    const div = document.createElement('div');
    div.innerHTML = `<img src="data:image/png;base64,AAAA" onerror="window.__pwned='onerror'"><svg><rect onclick="window.__pwned='onclick'" width="9" height="9"/></svg>`;
    document.body.appendChild(div);
    (div.querySelector('rect') as SVGRectElement).dispatchEvent(new MouseEvent('click', { bubbles: true }));
    const a = document.createElement('a'); a.href = "javascript:window.__pwned='javascript url'"; document.body.appendChild(a); a.click();
  });
  await page.waitForTimeout(300);
  expect(await pwned(page)).toBe(false);
  const blocked = await page.evaluate(() => (window as any).__blocked as string[]);
  expect(blocked.some(d => d.startsWith('script-src'))).toBe(true);
  // and the network is closed even to the app's own code
  expect(await page.evaluate(() => new Promise(res => { const x = new XMLHttpRequest(); x.onerror = () => res('blocked'); x.onload = () => res('loaded'); try { x.open('GET', 'https://example.com/'); x.send(); } catch { res('blocked'); } }))).toBe('blocked');
});
