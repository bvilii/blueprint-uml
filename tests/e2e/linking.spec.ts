import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dropFiles, guardNetwork, openApp } from './util';

/* One class = one element: reuse on a name, merge duplicates, show in another diagram, go to, details diagrams. */

const EXAMPLES = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'threads', 'chat-app.blueprint.json'), 'utf8');
const row = (page: Page, name: string) => page.locator('#tree .row.diagram').filter({ has: page.locator('.lbl', { hasText: new RegExp('^' + name + '$') }) });
const box = (page: Page, name: string) => page.locator('#world [data-node]').filter({ has: page.locator('.nd-name', { hasText: new RegExp('^' + name + '$') }) });
const menuItem = (page: Page, text: string | RegExp) => page.locator('.menu .mi').filter({ hasText: text });

/* a project file written by hand: elements, relations and diagrams with only the parts a test needs */
type N = { id: string; elementId: string; x: number; y: number; linkTo?: string };
const diagram = (id: string, name: string, nodes: N[], edges: { id: string; relationId: string }[] = [], type = 'class') => ({
  id, name, type, folderId: null, updated: 1, view: null, settings: { routing: 'ortho', showGroups: true },
  nodes, notes: [], edges, noteLinks: [], groups: [], lanes: [], tgroups: [], links: [], participants: [], messages: [], states: [], frames: [],
});
const el = (id: string, name: string, kind = 'class', attrs: string[] = []) => ({ id, kind, name, attrs, methods: [] });
const file = (name: string, elements: unknown[], relations: unknown[], diagrams: unknown[]) => JSON.stringify({
  format: 'blueprint-project', schemaVersion: 10, savedAt: '2026-01-01T00:00:00.000Z', app: '0.3.0',
  project: { id: 'p-' + name, name, created: 1, updated: 1, folders: [], threads: [], elements, relations, diagrams },
});
async function open(page: Page, name: string, text: string) {
  await dropFiles(page, [{ name: name + '.blueprint.json', text }]);
  await expect(page.locator('#projName')).toHaveValue(name);
}

test.beforeEach(async ({ page }) => { await guardNetwork(page); await openApp(page); });

test('a new box named like an existing class offers to use it, the same everywhere', async ({ page }) => {
  await open(page, 'Chat app threads', EXAMPLES);
  await row(page, 'Server classes').click();
  await page.click('#tools [data-add="class"]');
  await page.fill('#iName', 'LoginRequest');
  await page.locator('#iName').press('Enter');
  const use = page.locator('.modal [data-choice="use"]');
  await expect(use).toHaveText('Use the existing LoginRequest (the same everywhere)');
  await use.click();
  await expect(page.locator('.modal.confirm')).toHaveCount(0);
  await box(page, 'LoginRequest').locator('.nd-name').click({ force: true });
  await expect(page.locator('#iUsage')).toContainText('Messages');          // it is the LoginRequest of the Messages diagram
  await expect(page.locator('#iAttrs')).toHaveValue(/username/);            // with its fields
  await expect(page.locator('#dupBar')).toBeHidden();
});

test('a project with duplicates warns, merges on request, and undo brings them back', async ({ page }) => {
  await open(page, 'Dups', file('Dups',
    [el('a', 'LoginRequest', 'class', ['- username: String']), el('b', 'LoginRequest', 'class', ['- password: String']), el('s', 'SendChat'), el('o', 'Logout')],
    [{ id: 'r1', type: 'dep', from: 's', to: 'a', label: '', fromMult: '', toMult: '' }, { id: 'r2', type: 'dep', from: 'o', to: 'b', label: '', fromMult: '', toMult: '' }],
    [diagram('d1', 'Chat', [{ id: 'n1', elementId: 'a', x: 0, y: 0 }, { id: 'n2', elementId: 's', x: 300, y: 0 }], [{ id: 'e1', relationId: 'r1' }]),
     diagram('d2', 'Session', [{ id: 'm1', elementId: 'b', x: 40, y: 80 }, { id: 'm2', elementId: 'o', x: 300, y: 80 }], [{ id: 'e2', relationId: 'r2' }])]));
  // nothing is merged on its own
  await expect(page.locator('#dupBar')).toBeVisible();
  await expect(page.locator('#dupText')).toContainText('LoginRequest (2)');
  await row(page, 'Session').click();
  await box(page, 'LoginRequest').locator('.nd-name').click({ force: true });
  await expect(page.locator('#iAttrs')).toHaveValue('- password: String');
  await expect(page.locator('#iDupName')).toBeVisible();

  await page.click('#dupMerge');
  await page.click('.modal [data-choice="merge"]');
  await expect(page.locator('#dupBar')).toBeHidden();
  await box(page, 'LoginRequest').locator('.nd-name').click({ force: true });
  await expect(page.locator('#iAttrs')).toHaveValue(/username[\s\S]*password|password[\s\S]*username/);
  await expect(page.locator('#iUsage')).toContainText('Chat');
  await expect(page.locator('#world g.ed')).toHaveCount(1);                  // relations kept
  const at = await box(page, 'LoginRequest').getAttribute('transform');
  expect(at).toContain('40');                                               // position kept

  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+z');
  await expect(page.locator('#dupBar')).toBeVisible();
  await box(page, 'LoginRequest').locator('.nd-name').click({ force: true });
  await expect(page.locator('#iAttrs')).toHaveValue('- password: String');
});

test('show in another diagram: relations come along and a member edit shows there too', async ({ page }) => {
  await open(page, 'Chat app threads', EXAMPLES);
  await row(page, 'Messages').click();
  await box(page, 'LoginRequest').click({ button: 'right', force: true });
  await menuItem(page, 'Show in another diagram').click();
  await menuItem(page, 'Server classes').click();
  await expect(page.locator('.toast')).toContainText('Server classes');
  await row(page, 'Server classes').click();
  await expect(box(page, 'LoginRequest')).toHaveCount(1);
  await expect(page.locator('#world g.ed')).toHaveCount(2);                 // reads, and LoginRequest realizes ClientMessage
  await box(page, 'LoginRequest').locator('.nd-name').click({ force: true });
  await expect(page.locator('#iUsage')).toContainText('Messages');
  await page.locator('#iAttrs').fill('- username: String\n- password: String\n- remember: boolean');
  await page.keyboard.press('Escape');
  await row(page, 'Messages').click();
  await expect(box(page, 'LoginRequest')).toContainText('remember: boolean');

  // "Remove from this diagram" removes only the box
  await row(page, 'Server classes').click();
  await box(page, 'LoginRequest').click({ button: 'right', force: true });
  await menuItem(page, 'Remove from this diagram').click();
  await expect(box(page, 'LoginRequest')).toHaveCount(0);
  await row(page, 'Messages').click();
  await expect(box(page, 'LoginRequest')).toContainText('remember: boolean');
});

test('an interface with five implementers lists all five, and each opens its own diagram', async ({ page }) => {
  const impl = ['Circle', 'Square', 'Triangle', 'Hexagon', 'Ellipse'];
  await open(page, 'Shapes', file('Shapes',
    [el('shape', 'Shape', 'interface'), ...impl.map(n => el(n, n))],
    impl.map(n => ({ id: 'r-' + n, type: 'realize', from: n, to: 'shape', label: '', fromMult: '', toMult: '' })),
    [diagram('d-shape', 'Shape API', [{ id: 's', elementId: 'shape', x: 0, y: 0 }]),
     ...impl.map(n => diagram('d-' + n, n + ' view', [{ id: 'x', elementId: n, x: 0, y: 0 }]))]));
  await row(page, 'Shape API').click();
  await box(page, 'Shape').locator('[data-goto]').click();
  await expect(page.locator('.menu .mh').first()).toHaveText('Go to · 5 related');
  await expect(page.locator('.menu .mh', { hasText: 'Implemented by' })).toHaveCount(1);
  await expect(page.locator('.menu .mi .nm')).toHaveText(['Circle', 'Ellipse', 'Hexagon', 'Square', 'Triangle']);
  await menuItem(page, 'Square').click();
  await expect(page.locator('#docName')).toHaveValue('Square view');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Alt+ArrowLeft');
  await expect(page.locator('#docName')).toHaveValue('Shape API');

  // from an implementer: one place to go, so it goes there
  await row(page, 'Circle view').click();
  await box(page, 'Circle').locator('[data-goto]').click();
  await expect(page.locator('.menu .mh', { hasText: 'Implements' })).toHaveCount(1);
  await menuItem(page, 'Shape').click();
  await expect(page.locator('#docName')).toHaveValue('Shape API');
});

test('a related element on no diagram can be shown here', async ({ page }) => {
  await open(page, 'Loose', file('Loose',
    [el('shape', 'Shape', 'interface'), el('c', 'Circle'), el('sq', 'Square')],
    [{ id: 'r1', type: 'realize', from: 'c', to: 'shape', label: '', fromMult: '', toMult: '' }, { id: 'r2', type: 'realize', from: 'sq', to: 'shape', label: '', fromMult: '', toMult: '' }],
    [diagram('d', 'Shapes', [{ id: 's', elementId: 'shape', x: 0, y: 0 }, { id: 'c1', elementId: 'c', x: 0, y: 200 }], [{ id: 'e1', relationId: 'r1' }])]));
  await box(page, 'Shape').locator('[data-goto]').click();
  await expect(menuItem(page, 'Square')).toContainText('on no diagram');
  await menuItem(page, 'Square').click();
  await menuItem(page, 'Show in this diagram').click();
  await expect(box(page, 'Square')).toHaveCount(1);
  await expect(page.locator('#world g.ed')).toHaveCount(2);
  // and "Existing…" lists what is on no diagram in its own section (nothing is left there now)
  await page.click('#existingBtn');
  await expect(page.locator('.menu')).not.toContainText('On no diagram');
});

test('details diagrams work both ways, with a banner back', async ({ page }) => {
  await open(page, 'Yapper', file('Yapper',
    [el('srv', 'yapper-server', 'container'), el('ch', 'ClientHandler'), el('cm', 'ChatRoom')],
    [],
    [diagram('dep', 'Deployment', [{ id: 'b', elementId: 'srv', x: 0, y: 0, linkTo: 'inside' }], [], 'architecture'),
     diagram('inside', 'Server inside', [{ id: 'k', elementId: 'ch', x: 0, y: 0 }]),
     diagram('rooms', 'Rooms', [{ id: 'k', elementId: 'ch', x: 0, y: 0 }, { id: 'r', elementId: 'cm', x: 300, y: 0 }])]));
  await row(page, 'Deployment').click();
  await box(page, 'yapper-server').locator('.nd-link').click();
  await expect(page.locator('#docName')).toHaveValue('Server inside');
  await expect(page.locator('#detailsBar')).toBeVisible();
  await expect(page.locator('#detailsBar')).toHaveText('Details of:yapper-server (Deployment)');
  // a class box is offered only the diagrams that do not show it already
  await page.keyboard.press('Escape');
  await box(page, 'ClientHandler').locator('.nd-name').click({ force: true });
  await expect(page.locator('#iLink option')).toHaveText(['none', 'Deployment']);
  await page.click('#detailsBar .detlink');
  await expect(page.locator('#docName')).toHaveValue('Deployment');
  await expect(page.locator('#detailsBar')).toBeHidden();
  await expect(page.locator('#insp')).toBeVisible();
  await expect(page.locator('#iName')).toHaveValue('yapper-server');
  await expect(page.locator('#iLink')).toHaveValue('inside');
});

test('an old file with links and duplicates opens with nothing lost', async ({ page }) => {
  const raw = JSON.parse(EXAMPLES);
  // an older copy of a message class that one diagram made its own
  raw.project.elements.push({ id: 'e-Logout-old', kind: 'class', name: 'Logout', attrs: ['- reason: String'], methods: [] });
  raw.project.diagrams.find((d: { id: string }) => d.id === 'classes').nodes.push({ id: 'k9', elementId: 'e-Logout-old', x: 600, y: 0 });
  await open(page, 'Chat app threads', JSON.stringify(raw));
  await expect(page.locator('#dupText')).toContainText('Logout (2)');
  await row(page, 'Server classes').click();
  await expect(box(page, 'ClientMessage').locator('.nd-link')).toHaveCount(1);   // the old link is kept
  await box(page, 'Logout').locator('.nd-name').click({ force: true });
  await expect(page.locator('#iAttrs')).toHaveValue('- reason: String');
  await page.keyboard.press('Escape');
  await row(page, 'Messages').click();
  await expect(box(page, 'Logout')).toHaveCount(1);
  await page.click('#dupDismiss');
  await expect(page.locator('#dupBar')).toBeHidden();
});
