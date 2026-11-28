import { expect, test, type Page } from '@playwright/test';
import { captureDownload, expectSaved, guardNetwork, nodeCount, openApp, waitReady } from './util';

/* Phase 2: architecture diagrams. */

async function newArchitectureDiagram(page: Page, name: string): Promise<void> {
  await page.locator('#tree .row.proj .more').first().click();
  await page.click('.menu [data-a="new:architecture"]');
  await page.locator('#tree input.ren').fill(name);
  await page.locator('#tree input.ren').press('Enter');
  await expect(page.locator('body')).toHaveAttribute('data-dtype', 'architecture');
}
async function addBox(page: Page, kind: string, name: string, tech: string, description = ''): Promise<void> {
  await page.click(`#tools [data-add="${kind}"]`);
  await page.fill('#iName', name);
  await page.fill('#iTech', tech);
  if (description) await page.fill('#iDesc', description);
  await page.click('#iClose');
}
/** drags from the right edge of one box (its port) to the middle of another */
async function connect(page: Page, from: number, to: number): Promise<void> {
  const box = (i: number) => page.evaluate(i => { const r = document.querySelectorAll('#world [data-node]')[i].getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; }, i);
  const a = await box(from), b = await box(to);
  await page.mouse.move(a.x + a.w / 2, a.y + a.h / 2);
  await page.mouse.move(a.x + a.w - 5, a.y + a.h / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.w / 2, b.y + b.h / 2, { steps: 10 });
  await page.mouse.up();
}
/** a point on the canvas with nothing near it */
const emptySpot = (page: Page) => page.evaluate(() => {
  const st = document.getElementById('stage')!.getBoundingClientRect();
  const boxes = [...document.querySelectorAll('#world [data-node], #world g.ed, #insp, #legend, .zoom')].map(e => e.getBoundingClientRect()).filter(r => r.width);
  for (let y = st.top + 100; y < st.bottom - 100; y += 40) for (let x = st.left + 100; x < st.right - 100; x += 40)
    if (boxes.every(r => x < r.left - 90 || x > r.right + 90 || y < r.top - 90 || y > r.bottom + 90)) return { x, y };
  throw new Error('no empty spot on the canvas');
});
const stubClipboard = (page: Page) => page.evaluate(() => {
  (window as any).__clip = [];
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t: string) => { (window as any).__clip.push(t); } } });
});

test.beforeEach(async ({ page }) => { await guardNetwork(page); await openApp(page); });

test('build an architecture diagram: boxes, technology, arrows, legend, export, and it is all still there', async ({ page }) => {
  await newArchitectureDiagram(page, 'Deployment');
  // its own tools: the six boxes, notes and groups; no class tools
  for (const k of ['component', 'container', 'database', 'external', 'person', 'machine']) await expect(page.locator(`#tools [data-add="${k}"]`)).toBeVisible();
  await expect(page.locator('#tools [data-add="class"]')).toBeHidden();
  await expect(page.locator('#empty .only-arch')).toBeVisible();

  await addBox(page, 'container', 'Chat server', 'Java 21', 'Routes messages between clients');
  await addBox(page, 'database', 'Users DB', 'PostgreSQL 16');
  await addBox(page, 'person', 'Chat user', 'Swing');
  await addBox(page, 'component', 'AuthService', 'Java');
  await addBox(page, 'external', 'Mail provider', 'SMTP');
  await addBox(page, 'machine', 'Oracle VM', 'Ubuntu 24.04');
  await expect(page.locator('#world [data-node]')).toHaveCount(6);
  await page.click('#layoutBtn');
  await page.waitForTimeout(150);   // the layout is drawn on the next frame; boxes are measured below
  await expect(page.locator('#world')).toContainText('database · PostgreSQL 16');
  await expect(page.locator('#world')).toContainText('Routes messages between clients');
  await expect(page.locator('#world .k-database path.ak-shape')).toHaveCount(1);

  // a solid arrow, then made dashed and labelled in the inspector
  await connect(page, 0, 1);
  await expect(page.locator('#world g.ed')).toHaveCount(1);
  await expect(page.locator('#insp .chip')).toHaveText('arrow');
  await expect(page.locator('#iType [data-t]')).toHaveCount(2);
  await expect(page.locator('#iFM')).toBeHidden();
  await page.fill('#iLabel', 'JDBC');
  await page.click('#iType [data-t="async"]');
  await expect(page.locator('#world g.ed .ed-line')).toHaveClass(/dash/);
  await expect(page.locator('#world')).toContainText('JDBC');
  await page.keyboard.press('Escape');

  // dragging from a port into empty space makes a new box of the same kind, already connected
  const before = await nodeCount(page);
  const db = await page.evaluate(() => { const r = document.querySelectorAll('#world [data-node]')[1].getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; });
  await page.mouse.move(db.x + db.w / 2, db.y + db.h / 2);
  await page.mouse.move(db.x + db.w - 5, db.y + db.h / 2);   // the right-hand port
  await page.mouse.down();
  const spot = await emptySpot(page);
  await page.mouse.move(spot.x, spot.y, { steps: 10 });
  await page.mouse.up();
  await expect(page.locator('#world [data-node]')).toHaveCount(before + 1);
  await expect(page.locator('#world .k-database')).toHaveCount(2);
  await expect(page.locator('#world g.ed')).toHaveCount(2);
  await expect(page.locator('#iName')).toBeFocused();   // ready to be named
  await page.keyboard.press('Escape');                   // leave the name field, then undo on the canvas
  await page.keyboard.press('Control+z');
  await expect(page.locator('#world [data-node]')).toHaveCount(before);
  await page.keyboard.press('Escape');

  // the kind of a box can change in the inspector
  // the canvas may be redrawing just now (after the undo): try until the box's inspector is open
  await expect(async () => {
    await page.locator('#world [data-node]').nth(3).locator('.nd-name').click({ force: true, timeout: 1000 });
    await expect(page.locator('#iKind')).toBeVisible({ timeout: 500 });
  }).toPass({ timeout: 8000 });
  await page.click('#iKind [data-k="container"]');
  await expect(page.locator('#world .k-container')).toHaveCount(2);
  await page.keyboard.press('Escape');

  // the legend explains the boxes and lines of this diagram type
  await page.click('#legendBtn');
  await expect(page.locator('#legend')).toContainText('Architecture diagram');
  await expect(page.locator('#legend')).toContainText('stored data: a database');
  await expect(page.locator('#legend')).toContainText('Dashed arrow');

  // Mermaid flowchart to the clipboard; no PlantUML for architecture
  await stubClipboard(page);
  await page.click('#exportBtn');
  await expect(page.locator('.menu [data-a="puml"]')).toHaveCount(0);
  await page.click('.menu [data-a="mermaid"]');
  const clip = await page.evaluate(() => (window as any).__clip[0] as string);
  expect(clip.startsWith('flowchart LR')).toBe(true);
  expect(clip).toContain('Users_DB[("Users DB<br/>[database: PostgreSQL 16]")]');
  expect(clip).toContain('Chat_server -.->|"JDBC"| Users_DB');

  // the project file needs format 2 now
  const file = await captureDownload(page, async () => { await page.click('#exportBtn'); await page.click('.menu [data-a="json"]'); }, test.info().project.name === 'edge');
  expect(JSON.parse(file.text).schemaVersion).toBe(2);

  await expectSaved(page);
  await page.reload(); await waitReady(page);
  await expect(page.locator('body')).toHaveAttribute('data-dtype', 'architecture');
  await expect(page.locator('#world [data-node]')).toHaveCount(6);
  await expect(page.locator('#world')).toContainText('container · Java 21');
  await expect(page.locator('#world g.ed .ed-line')).toHaveClass(/dash/);
});

test('boxes stay with their own diagram type when pasted', async ({ page }) => {
  // copy a class from the example class diagram
  await page.locator('#world [data-node]').first().click({ force: true });
  await page.keyboard.press('Control+c');
  await newArchitectureDiagram(page, 'Deployment');
  await page.locator('#stage').click({ position: { x: 700, y: 400 } });
  await page.keyboard.press('Control+v');
  await expect(page.locator('.toast')).toHaveText('Only architecture boxes and notes can be pasted here');
  await expect(page.locator('#world [data-node]')).toHaveCount(0);
  // and an architecture box does not go into a class diagram
  await addBox(page, 'database', 'Users DB', 'PostgreSQL');
  await expect(page.locator('#world .k-database')).toBeVisible();
  await page.locator('#world .k-database .nd-name').click();
  await page.keyboard.press('Control+c');
  await page.locator('#tree .row.diagram', { hasText: 'Example' }).click();
  const before = await nodeCount(page);
  await page.locator('#stage').click({ position: { x: 700, y: 600 } });
  await page.keyboard.press('Control+v');
  await expect(page.locator('.toast')).toHaveText('Only classes and notes can be pasted here');
  await expect(page.locator('#world [data-node]')).toHaveCount(before);
});

test('your deployment: generic kinds, icons, technology, protocol and port, boundaries', async ({ page }) => {
  const { readFileSync } = await import('node:fs');
  const { dirname, resolve } = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const text = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'threads', 'chat-app.blueprint.json'), 'utf8');
  const { dropFiles } = await import('./util');
  await dropFiles(page, [{ name: 'chat-app.blueprint.json', text }]);
  await page.locator('#tree .row.diagram', { hasText: 'Deployment' }).click();
  await expect(page.locator('body')).toHaveAttribute('data-dtype', 'architecture');
  await expect(page.locator('#groupBtn .lbl')).toHaveText('Boundary');
  for (const k of ['system', 'queue']) await expect(page.locator(`#tools [data-add="${k}"]`)).toBeVisible();
  await expect(page.locator('#world .ak-icon')).toHaveCount(3);
  await expect(page.locator('#world')).toContainText('connects (TLS 1.3 · TCP 9099)');
  await expect(page.locator('#world')).toContainText('node · firewall · ingress TCP 9099');
  await expect(page.locator('#world .grp')).toHaveCount(2);

  // give the client an icon, and the DNS lookup a port
  await page.locator('#world [data-node="d-client"] .nd-name').click();
  await page.click('#iIcon [data-i="phone"]');
  await expect(page.locator('#world [data-node="d-client"] .ak-icon')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await page.locator('#world g.ed', { hasText: 'connects' }).locator('.ed-hit').click({ force: true });
  await page.fill('#iPort', 'TCP 443');
  await expect(page.locator('#world')).toContainText('connects (TLS 1.3 · TCP 443)');
  await page.keyboard.press('Escape');

  await expectSaved(page);
  await page.reload(); await waitReady(page);
  await expect(page.locator('#world [data-node="d-client"] .ak-icon')).toHaveCount(1);
  await expect(page.locator('#world')).toContainText('connects (TLS 1.3 · TCP 443)');
  await stubClipboard(page);
  await page.click('#exportBtn'); await page.click('.menu [data-a="mermaid"]');
  const m = await page.evaluate(() => (window as any).__clip[0] as string);
  expect(m).toContain('|"connects (TLS 1.3 · TCP 443)"|');
});
