import { esc } from '../core/vocab';
import { TYPE_INFO, folderAndDescendants, folderPath, type Outline } from '../model/tree';
import type { DiagramType, Project } from '../model/types';
import { prefs } from '../store/kv';
import { applyView, hooks } from './canvas';
import { ICONS, TYPE_ICONS } from './icons';
import { I, closeMenus, confirmDelete, newDiagramItems, showMenu } from './menus';
import * as session from './session';
import { $, S } from './state';

/* ------------------------------------------------------------------------------------------------
   The projects sidebar: every project in this browser, its nested folders and its diagrams.
   Rows are built with DOM calls and textContent, so names can never turn into markup.
   ------------------------------------------------------------------------------------------------ */

type Kind = session.ItemKind;
interface RowInfo { kind: Kind; pid: string; id: string; name: string; parent: string | null }

const tree = () => $('#tree');
const rows = new Map<string, RowInfo>();          // row key → what it shows
const keyOf = (kind: Kind, pid: string, id: string) => `${kind}:${pid}:${id}`;
let focusKey: string | null = null;
let renaming: string | null = null;
let revealed: string | null = null;
const narrow = () => window.matchMedia('(max-width: 760px)').matches;

/* ---------- drawing ---------- */
export function renderTree(): void {
  if (renaming) return;   // drawn again when the rename ends
  const hadFocus = tree().contains(document.activeElement);
  const cur = session.currentProject();
  reveal();
  rows.clear();
  const frag = document.createDocumentFragment();
  for (const r of session.projectRows()) {
    const isCur = r.id === cur.id, outline = session.outlineFor(r.id), open = session.isExpanded(r.id);
    frag.append(makeRow({ kind: 'project', pid: r.id, id: r.id, name: isCur ? cur.name : r.name, parent: null }, 1, true, open, isCur));
    if (open && outline) frag.append(...children(r.id, outline, null, 2));
  }
  tree().replaceChildren(frag);
  // one row takes part in Tab order: the focused one, else the open diagram
  const target = (focusKey && rowEl(focusKey)) || (S.doc && rowEl(keyOf('diagram', cur.id, S.doc.id))) || tree().querySelector<HTMLElement>('.row');
  if (target) { target.tabIndex = 0; focusKey = target.dataset.key!; if (hadFocus) target.focus({ preventScroll: true }); }
  updateCrumb();
}

function children(pid: string, o: Outline, folderId: string | null, level: number): HTMLElement[] {
  const out: HTMLElement[] = [];
  const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
  const folders = o.folders.filter(f => f.parentId === folderId).sort(byName);
  const diagrams = o.diagrams.filter(d => d.folderId === folderId).sort(byName);
  const openId = pid === session.currentProject().id ? S.doc?.id : null;
  for (const f of folders) {
    const open = session.isExpanded(f.id);
    out.push(makeRow({ kind: 'folder', pid, id: f.id, name: f.name, parent: folderId }, level, true, open, false));
    if (open) out.push(...children(pid, o, f.id, level + 1));
  }
  for (const d of diagrams) out.push(makeRow({ kind: 'diagram', pid, id: d.id, name: d.name, parent: folderId }, level, false, false, d.id === openId, d.type));
  if (!folders.length && !diagrams.length && folderId) {
    const e = document.createElement('div'); e.className = 'empty-row'; e.textContent = 'Empty folder';
    e.style.paddingLeft = indent(level) + 22 + 'px'; out.push(e);
  }
  return out;
}

/** the open project's diagrams in sidebar order (folders first, by name), folded folders included */
function diagramOrder(o: Outline, folderId: string | null): string[] {
  const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
  const out: string[] = [];
  for (const f of o.folders.filter(x => x.parentId === folderId).sort(byName)) out.push(...diagramOrder(o, f.id));
  out.push(...o.diagrams.filter(d => d.folderId === folderId).sort(byName).map(d => d.id));
  return out;
}

/** opens the previous (-1) or next (1) diagram of the open project; it stops at the ends */
export function stepDiagram(dir: number): void {
  const p = session.currentProject(), o = session.outlineFor(p.id);
  if (!o || !S.doc) return;
  const ids = diagramOrder(o, null), i = ids.indexOf(S.doc.id), next = ids[i + dir];
  if (i < 0 || !next) return;
  void session.openDiagramAt(p.id, next);
}

const indent = (level: number) => 4 + (level - 1) * 14;

function makeRow(info: RowInfo, level: number, expandable: boolean, expanded: boolean, current: boolean, type?: DiagramType): HTMLElement {
  const key = keyOf(info.kind, info.pid, info.id);
  rows.set(key, info);
  const row = document.createElement('div');
  row.className = 'row ' + (info.kind === 'project' ? 'proj' : info.kind) + (info.kind === 'project' && current ? ' open-proj' : '') + (info.kind === 'diagram' && current ? ' cur' : '');
  row.setAttribute('role', 'treeitem');
  row.setAttribute('aria-level', String(level));
  if (expandable) row.setAttribute('aria-expanded', String(expanded));
  if (info.kind === 'diagram') row.setAttribute('aria-selected', String(current));
  row.tabIndex = -1;
  row.dataset.key = key;
  row.style.paddingLeft = indent(level) + 'px';
  if (info.kind !== 'project') row.draggable = true;
  const tw = document.createElement('span'); tw.className = 'tw'; if (expandable) tw.innerHTML = ICONS.chevron;
  const ic = document.createElement('span'); ic.className = 'ic';
  ic.innerHTML = info.kind === 'project' ? ICONS.project : info.kind === 'folder' ? ICONS.folder : TYPE_ICONS[type || 'class'];
  if (type) ic.title = TYPE_INFO[type].label;
  const lbl = document.createElement('span'); lbl.className = 'lbl'; lbl.textContent = info.name; lbl.title = info.name;
  const more = document.createElement('button'); more.className = 'btn ib more'; more.tabIndex = -1; more.innerHTML = ICONS.more;
  more.setAttribute('aria-label', 'Actions for ' + info.name); more.title = 'Actions';
  row.append(tw, ic, lbl, more);
  return row;
}

const rowEl = (key: string) => tree().querySelector<HTMLElement>(`.row[data-key="${CSS.escape(key)}"]`);
const infoOf = (row: Element | null) => (row ? rows.get((row as HTMLElement).dataset.key || '') : undefined) || null;

/** the open diagram's project and folders are expanded when it opens */
function reveal(): void {
  if (!S.doc || revealed === S.doc.id) return;
  revealed = S.doc.id;
  const p = session.currentProject(), d = p.diagrams.find(x => x.id === S.doc!.id);
  if (!session.isExpanded(p.id)) session.setExpanded(p.id, true);
  for (const f of folderPath(p, d?.folderId ?? null)) if (!session.isExpanded(f.id)) session.setExpanded(f.id, true);
  focusKey = keyOf('diagram', p.id, S.doc.id);
}

function updateCrumb(): void {
  const p = session.currentProject(), d = S.doc && p.diagrams.find(x => x.id === S.doc!.id);
  const path = folderPath(p, d?.folderId ?? null).map(f => f.name).join(' / ');
  const el = $('#folderCrumb'); el.hidden = !path; el.textContent = path; el.title = path;
}

/* ---------- actions ---------- */
function setFocus(row: HTMLElement | null): void {
  if (!row) return;
  tree().querySelectorAll<HTMLElement>('.row[tabindex="0"]').forEach(r => { r.tabIndex = -1; });
  row.tabIndex = 0; row.focus({ preventScroll: false }); focusKey = row.dataset.key!;
}
function toggle(info: RowInfo, on?: boolean): void {
  const open = on ?? !session.isExpanded(info.id);
  session.setExpanded(info.id, open);
  renderTree();
}
async function activate(info: RowInfo): Promise<void> {
  if (info.kind === 'diagram') {
    if (info.pid === session.currentProject().id && S.doc?.id === info.id) return;   // already open
    await session.openDiagramAt(info.pid, info.id);
    if (narrow()) setSide(false);
  } else toggle(info);
}

/** replaces the row's name with a text field; Enter or leaving the field keeps the new name, Escape keeps the old one */
export function startRename(key: string): void {
  const row = rowEl(key), info = rows.get(key);
  if (!row || !info) return;
  closeMenus();
  renaming = key; row.draggable = false;
  const lbl = row.querySelector('.lbl')!;
  const input = document.createElement('input');
  input.className = 'ren'; input.value = info.name; input.spellcheck = false; input.setAttribute('aria-label', 'New name');
  lbl.replaceWith(input);
  input.focus(); input.select();
  let done = false;
  const finish = async (keep: boolean) => {
    if (done) return; done = true;
    const name = input.value.trim();
    renaming = null; focusKey = key;
    if (keep && name && name !== info.name) await session.renameItem(info.pid, info.kind, info.id, name);
    renderTree();
    rowEl(key)?.focus();
  };
  input.addEventListener('keydown', ev => {
    ev.stopPropagation();   // typing here is not a canvas shortcut
    if (ev.key === 'Enter') { ev.preventDefault(); void finish(true); }
    else if (ev.key === 'Escape') { ev.preventDefault(); void finish(false); }
  });
  input.addEventListener('blur', () => void finish(true));
  input.addEventListener('click', ev => ev.stopPropagation());
  input.addEventListener('dblclick', ev => ev.stopPropagation());
}

async function newDiagramIn(pid: string, folderId: string | null, type: DiagramType): Promise<void> {
  if (folderId) session.setExpanded(folderId, true);
  const id = await session.createDiagram(pid, type, folderId);
  if (id) { renderTree(); startRename(keyOf('diagram', pid, id)); }
}
async function newFolderIn(pid: string, parentId: string | null): Promise<void> {
  session.setExpanded(parentId || pid, true);
  const id = await session.createFolder(pid, parentId);
  if (id) { renderTree(); startRename(keyOf('folder', pid, id)); }
}
async function newProject(): Promise<void> {
  const id = await session.newProject();
  renderTree(); startRename(keyOf('project', id, id));
}

/* ---------- menus ---------- */
function rowMenu(row: HTMLElement, at?: { x: number; y: number }): void {
  const info = infoOf(row); if (!info) return;
  const more = row.querySelector<HTMLElement>('.more')!;
  const anchor = at || more;
  more.classList.add('on');
  const isCur = info.pid === session.currentProject().id;
  const where = info.kind === 'folder' ? info.id : null;
  let html = '';
  if (info.kind === 'project') {
    html = `${isCur ? '' : `<button class="mi" data-a="open">${ICONS.open}Open project</button><div class="msep"></div>`}
      <div class="mh">New diagram</div>${newDiagramItems('new:')}
      <button class="mi" data-a="folder">${ICONS.folder}<span class="nm">New folder</span></button>
      <div class="msep"></div>
      <button class="mi" data-a="rename">${ICONS.rename}Rename<small>F2</small></button>
      <button class="mi" data-a="dup">${I.dup}Duplicate project</button>
      ${isCur ? `<button class="mi" data-a="save">${I.save}Save to file<small>Ctrl+S</small></button>` : ''}
      <div class="msep"></div>
      <button class="mi danger" data-a="del">${I.del}<span>Delete project…</span></button>`;
  } else if (info.kind === 'folder') {
    html = `<div class="mh">New diagram here</div>${newDiagramItems('new:')}
      <button class="mi" data-a="folder">${ICONS.folder}<span class="nm">New folder inside</span></button>
      <div class="msep"></div>
      <button class="mi" data-a="rename">${ICONS.rename}Rename<small>F2</small></button>
      <button class="mi" data-a="dup">${I.dup}Duplicate folder</button>
      <button class="mi" data-a="move">${ICONS.move}Move to…</button>
      <div class="msep"></div>
      <button class="mi danger" data-a="del">${I.del}<span>Delete folder…</span></button>`;
  } else {
    html = `<button class="mi" data-a="open">${ICONS.open}Open</button>
      <button class="mi" data-a="rename">${ICONS.rename}Rename<small>F2</small></button>
      <button class="mi" data-a="dup">${I.dup}Duplicate</button>
      <button class="mi" data-a="move">${ICONS.move}Move to…</button>
      <div class="msep"></div>
      <button class="mi danger" data-a="del">${I.del}<span>Delete diagram…</span></button>`;
  }
  showMenu(anchor, html, a => {
    if (a === 'move') { moveMenu(info, anchor); return; }
    closeMenus();
    if (a.startsWith('new:')) void newDiagramIn(info.pid, where, a.slice(4) as DiagramType);
    else if (a === 'folder') void newFolderIn(info.pid, where);
    else if (a === 'open') void (info.kind === 'project' ? session.switchProject(info.pid) : activate(info));
    else if (a === 'rename') startRename(row.dataset.key!);
    else if (a === 'dup') void session.duplicateItem(info.pid, info.kind, info.id);
    else if (a === 'save') void session.saveToFile();
    else if (a === 'del') void confirmDelete(info.pid, info.kind, info.id, info.name);
  }, false, () => more.classList.remove('on'));
}

/** where a folder or diagram can go: the project's top level or any folder (not into itself) */
function moveMenu(info: RowInfo, anchor: HTMLElement | { x: number; y: number }): void {
  const o = session.outlineFor(info.pid); if (!o) return;
  const p = { folders: o.folders } as unknown as Project;
  const banned = info.kind === 'folder' ? folderAndDescendants(p, info.id) : new Set<string>();
  const items: string[] = [];
  const walk = (parent: string | null, depth: number) => {
    for (const f of o.folders.filter(x => x.parentId === parent).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))) {
      const here = info.parent === f.id, no = banned.has(f.id);
      items.push(`<button class="mi${here ? ' on' : ''}" data-a="to:${esc(f.id)}"${here || no ? ' disabled' : ''} style="padding-left:${10 + depth * 16}px">${ICONS.folder}<span class="nm">${esc(f.name)}</span>${here ? '<small>here</small>' : ''}</button>`);
      if (!no) walk(f.id, depth + 1);
    }
  };
  walk(null, 0);
  const atTop = info.parent === null;
  const pname = session.projectRows().find(r => r.id === info.pid)?.name || '';
  showMenu(anchor, `<div class="mh">Move “${esc(info.name)}” to</div>
    <button class="mi${atTop ? ' on' : ''}" data-a="to:"${atTop ? ' disabled' : ''}>${ICONS.project}<span class="nm">${esc(pname)} (top level)</span>${atTop ? '<small>here</small>' : ''}</button>
    ${items.join('') || '<div class="mh" style="text-transform:none;letter-spacing:0">No folders yet</div>'}`, a => {
    closeMenus();
    const to = a.slice(3) || null;
    void move(info, to);
  });
}

async function move(info: RowInfo, to: string | null): Promise<void> {
  if (info.kind === 'project') return;
  if (to) session.setExpanded(to, true);
  if (await session.moveItem(info.pid, info.kind, info.id, to)) { focusKey = keyOf(info.kind, info.pid, info.id); renderTree(); }
}

/* ---------- drag and drop (inside one project) ---------- */
let dragging: RowInfo | null = null;
function dropTarget(ev: DragEvent): { row: HTMLElement; folder: string | null } | null {
  if (!dragging) return null;
  const row = (ev.target as Element).closest<HTMLElement>('.row'), info = infoOf(row);
  if (!row || !info || info.pid !== dragging.pid) return null;
  const folder = info.kind === 'project' ? null : info.kind === 'folder' ? info.id : info.parent;
  if (dragging.kind === 'folder') {
    const o = session.outlineFor(info.pid);
    if (folder && o && folderAndDescendants({ folders: o.folders } as unknown as Project, dragging.id).has(folder)) return null;
  }
  if (folder === dragging.parent) return null;
  // a diagram row stands for the folder it is in: light up that folder (or the project)
  const targetRow = info.kind === 'diagram' ? (rowEl(folder ? keyOf('folder', info.pid, folder) : keyOf('project', info.pid, info.pid)) || row) : row;
  return { row: targetRow, folder };
}
const clearDrop = () => tree().querySelectorAll('.dropon').forEach(r => r.classList.remove('dropon'));

/* ---------- sidebar on / off ---------- */
export function setSide(on: boolean): void {
  const was = !document.body.classList.contains('side-off');
  if (was === on) return;
  const w = $('#side').offsetWidth;
  document.body.classList.toggle('side-off', !on);
  $('#sideBtn').classList.toggle('on', on);
  $('#sideBtn').setAttribute('aria-expanded', String(on));
  if (!narrow()) {
    // keep the diagram where it is on screen while the canvas gets wider or narrower
    S.view.x += on ? -$('#side').offsetWidth : w;
    applyView(); hooks.persistView();
    prefs.set('side', on ? '1' : '0');
  }
  if (on) renderTree();
}
export const sideOpen = (): boolean => !document.body.classList.contains('side-off');

export function initSidebar(): void {
  const startOpen = !narrow() && prefs.get('side') !== '0';
  document.body.classList.toggle('side-off', !startOpen);
  $('#sideBtn').classList.toggle('on', startOpen);
  $('#sideBtn').setAttribute('aria-expanded', String(startOpen));
  $('#sideBtn').onclick = () => setSide(!sideOpen());
  $('#sideClose').onclick = () => setSide(false);
  $('#newProjectBtn').onclick = () => void newProject();
  window.addEventListener('keydown', ev => {
    if ((ev.ctrlKey || ev.metaKey) && !ev.altKey && ev.key.toLowerCase() === 'b') { ev.preventDefault(); setSide(!sideOpen()); if (sideOpen()) setTimeout(() => (rowEl(focusKey || '') || tree().querySelector<HTMLElement>('.row'))?.focus(), 0); }
  });
  // on small screens the sidebar lies over the canvas: touching the canvas puts it away
  $('#stage').addEventListener('pointerdown', () => { if (narrow() && sideOpen()) setSide(false); });

  const t = tree();
  // a second click on the same name soon after the first renames it (rows are redrawn in between,
  // so the browser's own dblclick would not always arrive)
  let last = { key: '', t: 0 };
  t.addEventListener('click', ev => {
    const target = ev.target as Element, row = target.closest<HTMLElement>('.row'), info = infoOf(row);
    if (!row || !info) return;
    if (target.closest('.more')) { ev.stopPropagation(); setFocus(row); rowMenu(row); return; }
    const key = row.dataset.key!, now = performance.now();
    if (target.closest('.lbl') && last.key === key && now - last.t < 450) { last = { key: '', t: 0 }; startRename(key); return; }
    last = { key, t: now };
    setFocus(row);
    void activate(info);
  });
  t.addEventListener('contextmenu', ev => {
    const row = (ev.target as Element).closest<HTMLElement>('.row');
    if (!row) return;
    ev.preventDefault(); setFocus(row); rowMenu(row, { x: ev.clientX, y: ev.clientY });
  });
  t.addEventListener('keydown', ev => {
    const row = (ev.target as Element).closest<HTMLElement>('.row'), info = infoOf(row);
    if (!row || !info || (ev.target as Element).tagName === 'INPUT') return;
    const all = [...t.querySelectorAll<HTMLElement>('.row')], i = all.indexOf(row);
    const expanded = row.getAttribute('aria-expanded');
    const parentRow = () => info.kind === 'project' ? null : rowEl(info.parent ? keyOf('folder', info.pid, info.parent) : keyOf('project', info.pid, info.pid));
    let handled = true;
    switch (ev.key) {
      case 'ArrowDown': case 'ArrowUp': {
        // moving onto a diagram of the open project opens it
        const to = all[i + (ev.key === 'ArrowDown' ? 1 : -1)] || row, toInfo = infoOf(to);
        setFocus(to);
        if (to !== row && toInfo?.kind === 'diagram' && toInfo.pid === session.currentProject().id) void session.openDiagramAt(toInfo.pid, toInfo.id);
        break;
      }
      case 'Home': setFocus(all[0]); break;
      case 'End': setFocus(all[all.length - 1]); break;
      case 'ArrowRight': if (expanded === 'false') toggle(info, true); else if (expanded === 'true') setFocus(all[i + 1]); break;
      case 'ArrowLeft': if (expanded === 'true') toggle(info, false); else setFocus(parentRow()); break;
      case 'Enter': case ' ': void activate(info); break;
      case 'F2': startRename(row.dataset.key!); break;
      case 'Delete': case 'Backspace': void confirmDelete(info.pid, info.kind, info.id, info.name).then(() => renderTree()); break;
      case 'ContextMenu': rowMenu(row); break;
      default:
        if (ev.shiftKey && ev.key === 'F10') rowMenu(row); else handled = false;
    }
    if (handled) { ev.preventDefault(); ev.stopPropagation(); }
  });
  t.addEventListener('dragstart', ev => {
    const row = (ev.target as Element).closest<HTMLElement>('.row'), info = infoOf(row);
    if (!row || !info || info.kind === 'project' || renaming) { ev.preventDefault(); return; }
    dragging = info;
    ev.dataTransfer!.effectAllowed = 'move';
    ev.dataTransfer!.setData('text/plain', info.name);
    row.classList.add('dragging');
  });
  t.addEventListener('dragover', ev => {
    const d = dropTarget(ev);
    clearDrop();
    if (!d) return;
    ev.preventDefault(); ev.dataTransfer!.dropEffect = 'move';
    d.row.classList.add('dropon');
  });
  t.addEventListener('dragleave', ev => { if (!t.contains(ev.relatedTarget as Node)) clearDrop(); });
  t.addEventListener('drop', ev => {
    const d = dropTarget(ev), info = dragging;
    clearDrop();
    if (!d || !info) return;
    ev.preventDefault(); ev.stopPropagation();
    void move(info, d.folder);
  });
  t.addEventListener('dragend', () => { dragging = null; clearDrop(); t.querySelectorAll('.dragging').forEach(r => r.classList.remove('dragging')); });

  session.treeHooks.changed = renderTree;
}
