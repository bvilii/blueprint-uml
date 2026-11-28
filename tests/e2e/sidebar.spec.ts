import { expect, test, type Page } from '@playwright/test';
import { expectSaved, guardNetwork, nodeCount, openApp, waitReady } from './util';

/* Phase 1: projects, nested folders and typed diagrams in the sidebar. */

const exact = (s: string) => new RegExp('^' + s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$');
const row = (page: Page, kind: 'proj' | 'folder' | 'diagram', name: string) =>
  page.locator(`#tree .row.${kind}`).filter({ has: page.locator('.lbl', { hasText: exact(name) }) });

async function menu(page: Page, r: ReturnType<typeof row>, action: string): Promise<void> {
  await r.hover();
  await r.locator('.more').click();
  await page.click(`.menu [data-a="${action}"]`);
}
/** types a name into the inline rename field that a new item opens with */
async function typeName(page: Page, name: string): Promise<void> {
  const input = page.locator('#tree input.ren');
  await expect(input).toBeFocused();
  await input.fill(name);
  await input.press('Enter');
  await expect(page.locator('#tree input.ren')).toHaveCount(0);
}

test.beforeEach(async ({ page }) => { await guardNetwork(page); await openApp(page); });

test('folders nest, diagrams get a type, and everything is still there after reopening', async ({ page }) => {
  const proj = row(page, 'proj', 'My project');
  await expect(proj).toHaveAttribute('aria-expanded', 'true');
  await expect(row(page, 'diagram', 'Example: chat server')).toHaveClass(/cur/);

  await menu(page, proj, 'folder'); await typeName(page, 'Backend');
  await menu(page, row(page, 'folder', 'Backend'), 'folder'); await typeName(page, 'Services');
  await menu(page, row(page, 'folder', 'Services'), 'new:architecture'); await typeName(page, 'Deployment');

  // the new architecture diagram is open: its own empty state, no class tools, notes and groups
  await expect(page.locator('#docName')).toHaveValue('Deployment');
  await expect(page.locator('body')).toHaveAttribute('data-dtype', 'architecture');
  await expect(page.locator('#empty .only-arch')).toContainText('Architecture diagram');
  await expect(page.locator('#tools [data-add="class"]')).toBeHidden();
  await expect(page.locator('#tools [data-add="component"]')).toBeVisible();   // its own boxes (Phase 2)
  await expect(page.locator('#tools [data-add="note"]')).toBeVisible();
  await expect(page.locator('#folderCrumb')).toHaveText('Backend / Services');

  await menu(page, proj, 'new:sequence'); await typeName(page, 'Login flow');
  await expect(page.locator('#edgeTypeBtn')).toBeHidden();   // sequence diagrams have no line types of their own yet
  await menu(page, proj, 'new:threads'); await typeName(page, 'Threads');
  await expect(page.locator('body')).toHaveAttribute('data-dtype', 'threads');
  await expect(page.locator('#tools [data-add="lane"]')).toBeVisible();   // its own parts (Phase 3)
  await expect(page.locator('#folderCrumb')).toBeHidden();

  await expectSaved(page);
  await page.reload(); await waitReady(page);
  await expect(page.locator('#docName')).toHaveValue('Threads');
  await expect(page.locator('#tree .row.folder .lbl')).toHaveText(['Backend', 'Services']);
  await expect(page.locator('#tree .row.diagram .lbl')).toHaveText(['Deployment', 'Example: chat server', 'Login flow', 'Threads']);
  await row(page, 'diagram', 'Deployment').click();
  await expect(page.locator('body')).toHaveAttribute('data-dtype', 'architecture');
  await row(page, 'diagram', 'Example: chat server').click();
  await expect(page.locator('body')).toHaveAttribute('data-dtype', 'class');
  await expect(page.locator('#tools [data-add="class"]')).toBeVisible();
});

test('rename, move, duplicate and delete (with confirmation)', async ({ page }) => {
  const proj = row(page, 'proj', 'My project');
  await menu(page, proj, 'folder'); await typeName(page, 'Docs');
  await menu(page, proj, 'folder'); await typeName(page, 'Archive');

  // rename by double-click; Escape keeps the old name
  await row(page, 'diagram', 'Example: chat server').locator('.lbl').dblclick();
  await page.locator('#tree input.ren').fill('Chat');
  await page.locator('#tree input.ren').press('Escape');
  await expect(row(page, 'diagram', 'Example: chat server')).toHaveCount(1);
  await row(page, 'diagram', 'Example: chat server').locator('.lbl').dblclick();
  await page.locator('#tree input.ren').fill('Chat server');
  await page.locator('#tree input.ren').press('Enter');
  await expect(page.locator('#docName')).toHaveValue('Chat server');

  // move by drag and drop, then with the menu
  await row(page, 'diagram', 'Chat server').dragTo(row(page, 'folder', 'Docs'));
  await expect(page.locator('#folderCrumb')).toHaveText('Docs');
  await menu(page, row(page, 'folder', 'Docs'), 'move');
  await page.click('.menu .mi:has-text("Archive")');
  await expect(page.locator('#folderCrumb')).toHaveText('Archive / Docs');
  // a folder cannot go into a folder inside it
  await menu(page, row(page, 'folder', 'Archive'), 'move');
  await expect(page.locator('.menu .mi:has-text("Archive")')).toBeDisabled();
  await expect(page.locator('.menu .mi:has-text("Docs")')).toHaveCount(0);
  await page.keyboard.press('Escape');

  // duplicate a diagram: the copy opens and looks the same
  const before = await nodeCount(page);
  await menu(page, row(page, 'diagram', 'Chat server'), 'dup');
  await expect(page.locator('#docName')).toHaveValue('Chat server (copy)');
  expect(await nodeCount(page)).toBe(before);
  // duplicate a folder with what is inside
  await menu(page, row(page, 'folder', 'Docs'), 'dup');
  await row(page, 'folder', 'Docs (copy)').click();
  await expect(row(page, 'diagram', 'Chat server')).toHaveCount(2);

  // delete asks first; Cancel keeps it
  await menu(page, row(page, 'folder', 'Docs (copy)'), 'del');
  await expect(page.locator('.modal.confirm')).toContainText('Delete the folder “Docs (copy)” and the 2 diagrams inside it?');
  await page.click('.modal.confirm [data-confirm="no"]');
  await expect(row(page, 'folder', 'Docs (copy)')).toHaveCount(1);
  await menu(page, row(page, 'folder', 'Docs (copy)'), 'del');
  await page.click('.modal.confirm [data-confirm="yes"]');
  await expect(row(page, 'folder', 'Docs (copy)')).toHaveCount(0);
  await expect(page.locator('#tree .row.diagram .lbl')).toHaveText(['Chat server', 'Chat server (copy)']);
});

test('the keyboard works in the tree', async ({ page }) => {
  await row(page, 'diagram', 'Example: chat server').click();
  await page.keyboard.press('ArrowUp');
  await expect(row(page, 'proj', 'My project')).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(row(page, 'proj', 'My project')).toHaveAttribute('aria-expanded', 'false');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowDown');
  await expect(row(page, 'diagram', 'Example: chat server')).toBeFocused();
  await page.keyboard.press('F2');
  await page.keyboard.type('Renamed');
  await page.keyboard.press('Enter');
  await expect(row(page, 'diagram', 'Renamed')).toBeFocused();
  const n = await nodeCount(page);
  // Delete in the tree asks about the diagram; it never deletes boxes on the canvas
  await page.keyboard.press('Delete');
  await expect(page.locator('.modal.confirm')).toContainText('Delete the diagram “Renamed”?');
  await page.keyboard.press('Escape');
  await expect(page.locator('.modal.confirm')).toHaveCount(0);
  expect(await nodeCount(page)).toBe(n);
  // Ctrl+B hides and shows the sidebar
  await page.keyboard.press('Control+b');
  await expect(page.locator('#side')).toBeHidden();
  await page.keyboard.press('Control+b');
  await expect(page.locator('#side')).toBeVisible();
});

test('projects stay apart, and a diagram type changes only while the diagram is empty', async ({ page }) => {
  await page.click('#newProjectBtn');
  await typeName(page, 'Second');
  await expect(page.locator('#projName')).toHaveValue('Second');
  expect(await nodeCount(page)).toBe(0);
  await expect(page.locator('#tree .row.proj .lbl')).toHaveText(['My project', 'Second']);

  // the blank diagram can become a sequence diagram, and back
  await menu(page, row(page, 'diagram', 'Untitled diagram'), 'type');
  await page.click('.menu [data-a="t:sequence"]');
  await expect(page.locator('body')).toHaveAttribute('data-dtype', 'sequence');
  // a class diagram full of classes cannot
  await row(page, 'diagram', 'Example: chat server').click();   // in the other project, which stays expanded
  await expect(page.locator('#projName')).toHaveValue('My project');
  const classes = await nodeCount(page);
  expect(classes).toBeGreaterThan(0);
  await menu(page, row(page, 'diagram', 'Example: chat server'), 'type');
  await expect(page.locator('.menu [data-a="t:architecture"]')).toBeDisabled();
  await page.keyboard.press('Escape');

  // classes copied from here are not pasted into the sequence diagram of the other project
  await page.locator('#world [data-node]').first().click({ force: true });
  await page.keyboard.press('Control+c');
  await row(page, 'diagram', 'Untitled diagram').click();
  await expect(page.locator('#projName')).toHaveValue('Second');
  await page.locator('#stage').click({ position: { x: 600, y: 400 } });
  await page.keyboard.press('Control+v');
  await expect(page.locator('.toast')).toHaveText('Classes can only be pasted into class diagrams');
  expect(await nodeCount(page)).toBe(0);

  // deleting a project that is not open leaves the open one alone
  await menu(page, row(page, 'proj', 'My project'), 'del');
  await expect(page.locator('.modal.confirm')).toContainText('Delete the project “My project” and its 1 diagram from this browser?');
  await page.click('.modal.confirm [data-confirm="yes"]');
  await expect(page.locator('#tree .row.proj .lbl')).toHaveText(['Second']);
  await expect(page.locator('#projName')).toHaveValue('Second');
});
