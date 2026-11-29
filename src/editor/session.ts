import type { Doc } from '../core/doc';
import { treeKey } from '../core/threadView';
import { addDocAsNewDiagram, blankDiagram, blankProject, fromDoc, toDoc } from '../model/convert';
import { uid } from '../model/ids';
import { scanLegacyStorage, type LegacyStored } from '../model/legacy';
import { expandInstances, mergeInstances } from '../core/instances';
import { FileFormatError, parseOpenedFile, readProjectFile, serializeProject, toProjectFile } from '../model/migrate';
import type { DiagramType, Project } from '../model/types';
import * as tree from '../model/tree';
import type { Outline } from '../model/tree';
import { pickProjectFile, projectFileName, saveText, type FileHandle } from '../store/files';
import { openKV, prefs, type KV } from '../store/kv';
import { centerOn, fitView, hooks, pushProjectUndo, refreshLinks, renderNow, snap } from './canvas';
import { layoutThreads } from '../core/forkBars';
import { sampleDoc } from './sample';
import { chatClientTree, chatServerTree } from '../core/threadSamples';
import { $, S, clearSel, toast } from './state';

/* ------------------------------------------------------------------------------------------------
   Projects, autosave and files. Browser storage holds many projects; a .blueprint.json file always
   holds exactly one. The open diagram is edited as a Doc and written back into its project.
   ------------------------------------------------------------------------------------------------ */

interface FileMeta { name: string | null; savedAt: number | null; dirtySince: number | null; snoozeUntil?: number }
interface Workspace {
  schemaVersion: 1;
  projects: { id: string; name: string; updated: number; outline?: Outline }[];
  /** projects and folders expanded in the sidebar */
  open?: string[];
  current: string | null;
  lastDiagram: Record<string, string>;
  files: Record<string, FileMeta>;
  legacyDone: string[];
  legacyDismissed?: boolean;
}

const WS_KEY = 'bp1:workspace', PKEY = (id: string) => 'bp1:project:' + id, HKEY = (id: string) => 'bp1:handle:' + id;
const UNLOAD_KEY = 'bp1.unload';   // localStorage copy written synchronously when the page closes

let kv: KV;
let ws: Workspace;
let project: Project;

export const currentProject = (): Project => project;
export const workspace = (): Workspace => ws;
export const storageKind = (): KV['kind'] => kv.kind;

/** the sidebar plugs in here: redraw the tree, and adapt the tools to the open diagram's type */
export const treeHooks = { changed: (): void => {}, applyType: (_t: DiagramType): void => {}, projectOpened: (): void => {} };
const fileMeta = (id = project.id): FileMeta => (ws.files[id] ||= { name: null, savedAt: null, dirtySince: null });

/* ---------- start-up ---------- */
export async function boot(): Promise<void> {
  kv = await openKV();
  ws = await readWorkspace();
  let p: Project | null = null;
  const ids = [ws.current, ...ws.projects.slice().sort((a, b) => b.updated - a.updated).map(x => x.id)].filter((x): x is string => !!x);
  for (const id of ids) { p = await loadProject(id); if (p) break; }
  if (!p) {
    p = blankProject('My project');
    const d = sampleDoc();
    fromDoc(p, d);
    await persistProject(p);
  }
  setProject(p, ws.lastDiagram[p.id]);
  void fillOutlines();
  checkLegacy();
  checkReminder();
  setInterval(checkReminder, 60_000);
  window.addEventListener('beforeunload', saveOnUnload);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') saveNow(); });
  if (kv.kind === 'memory') toast('This browser does not allow saving here. Use Save to file to keep your work.');
}

/** workspaces from before the sidebar have no outlines of the other projects yet */
async function fillOutlines(): Promise<void> {
  let changed = false;
  for (const row of ws.projects) {
    if (row.outline || row.id === project.id) continue;
    const q = await loadProject(row.id);
    if (q) { row.outline = tree.outlineOf(q); changed = true; }
  }
  if (changed) { await writeWorkspace(); treeHooks.changed(); }
}

async function readWorkspace(): Promise<Workspace> {
  const fresh: Workspace = { schemaVersion: 1, projects: [], current: null, lastDiagram: {}, files: {}, legacyDone: [] };
  try {
    const raw = JSON.parse((await kv.get(WS_KEY)) || 'null');
    if (raw && raw.schemaVersion === 1 && Array.isArray(raw.projects)) return { ...fresh, ...raw, legacyDone: raw.legacyDone || [], files: raw.files || {}, lastDiagram: raw.lastDiagram || {} };
  } catch { /* start fresh */ }
  return fresh;
}

async function loadProject(id: string): Promise<Project | null> {
  let stored: Project | null = null;
  try { const t = await kv.get(PKEY(id)); if (t) stored = readProjectFile(JSON.parse(t)); } catch { stored = null; }
  // a copy written while the page was closing wins if it is newer than what autosave managed to store
  try {
    const u = JSON.parse(localStorage.getItem(UNLOAD_KEY) || 'null');
    if (u && u.project?.id === id) {
      const p = readProjectFile(u);
      if (!stored || p.updated > stored.updated) stored = p;
      localStorage.removeItem(UNLOAD_KEY);
    }
  } catch { /* ignore */ }
  return stored;
}

/** opens a project and one of its diagrams (or its most recent one) */
function setProject(p: Project, diagramId?: string): void {
  if (S.inst) setInstanceView(false);
  remember();
  project = p;
  if (!project.diagrams.length) project.diagrams.push(blankDiagram(uid(), 'Untitled diagram'));
  ws.current = p.id;
  upsertWsProject();
  const d = project.diagrams.find(x => x.id === diagramId) || [...project.diagrams].sort((a, b) => b.updated - a.updated)[0];
  S.doc = null;
  openDiagram(d.id);
  $<HTMLInputElement>('#projName').value = project.name;
  writeWorkspace();
  checkReminder();
  treeHooks.changed();
  treeHooks.projectOpened();
}

/** shows a diagram of the current project in the editor */
/* ---------- back and forward (Phase 5) ---------- */
const back: string[] = [], fwd: string[] = [];
let navigating = false;
const here = () => (project && S.doc ? project.id + '|' + S.doc.id : '');
function remember(): void {
  const k = here();
  if (!k || navigating || back[back.length - 1] === k) return;
  back.push(k); fwd.length = 0;
  if (back.length > 100) back.shift();
}
export function updateNav(): void {
  const b = document.getElementById('navBack') as HTMLButtonElement | null, f = document.getElementById('navFwd') as HTMLButtonElement | null;
  if (b) b.disabled = !back.length; if (f) f.disabled = !fwd.length;
}
async function go(from: string[], to: string[]): Promise<void> {
  while (from.length) {
    const k = from.pop()!, [pid, did] = k.split('|');
    if (!ws.projects.some(x => x.id === pid)) continue;   // a deleted project or diagram is skipped
    if (pid === project.id && !project.diagrams.some(d => d.id === did)) continue;
    to.push(here());
    navigating = true;
    try { await openDiagramAt(pid, did); } finally { navigating = false; }
    break;
  }
  updateNav();
}
export const goBack = (): Promise<void> => go(back, fwd);
export const goForward = (): Promise<void> => go(fwd, back);

/** follows a link to another diagram of this project; the same element there is selected and centred */
export async function followLink(did: string, elementId?: string): Promise<void> {
  if (!project.diagrams.some(d => d.id === did)) { toast('The linked diagram no longer exists'); return; }
  await openDiagramAt(project.id, did);
  if (elementId) revealElement(elementId);
}
export function revealElement(elementId: string): void {
  const n = S.doc?.nodes.find(x => x.elementId === elementId) || S.doc?.nodes.find(x => x.id === elementId);
  if (!n) return;
  S.selN = new Set([n.id]); S.selE.clear(); S.selG.clear();
  renderNow(); hooks.buildInspector();
  setTimeout(() => centerOn(n.id), 0);
}

export function openDiagram(id: string): void {
  if (S.doc?.id === id) return;   // already open: keep its unsaved edits and its undo history
  remember();
  if (S.inst) setInstanceView(false);
  if (S.doc) commit();
  const d = project.diagrams.find(x => x.id === id);
  if (!d) return;
  S.doc = toDoc(project, d);
  S.treeKey = treeKey(S.doc); S.play = null;
  S.undo = []; S.redo = []; clearSel();
  // spawn arrows of older files are drawn as fork bars: lay the lanes out along time (undo puts them back)
  if (S.doc.type === 'threads') { const before = snap(); if (layoutThreads(S.doc)) S.undo.push(before); }
  ws.lastDiagram[project.id] = id;
  $<HTMLInputElement>('#docName').value = S.doc.name;
  if (S.doc.view) Object.assign(S.view, S.doc.view); else setTimeout(fitView, 0);
  treeHooks.applyType(d.type);
  updateNav();
  renderNow(); hooks.buildInspector(); hooks.updateRouteBtn();
  writeWorkspace();
  treeHooks.changed();
}

/** project-level undo (merging, showing a box on another diagram, deleting from the project) */
export function projectSnap(): string { commit(); return JSON.stringify({ p: project, d: S.doc?.id }); }
export function restoreProject(s: string): void {
  const o = JSON.parse(s) as { p: Project; d?: string };
  if (S.inst) setInstanceView(false);
  for (const k of Object.keys(project)) delete (project as unknown as Record<string, unknown>)[k];
  Object.assign(project, o.p);
  const d = project.diagrams.find(x => x.id === (o.d || S.doc?.id)) || project.diagrams[0];
  const view = S.doc?.view;
  S.doc = toDoc(project, d);
  if (view && !S.doc.view) S.doc.view = view;
  scheduleSave(); treeHooks.changed();
}
/** writes the open diagram into the project (before reading or changing the project directly) */
export const commitNow = (): void => commit();
/**
 * A change to the open project beyond the open diagram (one undo step for all of it): the open
 * diagram is written first, `fn` changes the project, and the editor reloads the open diagram.
 */
export function changeOpenProject<T>(fn: (p: Project) => T): T {
  if (S.inst) setInstanceView(false);
  pushProjectUndo();   // commits
  const r = fn(project);
  const d = project.diagrams.find(x => x.id === S.doc?.id) || project.diagrams[0];
  const view = S.doc?.view;
  S.doc = toDoc(project, d);
  if (view && !S.doc.view) S.doc.view = view;
  S.selN = new Set([...S.selN].filter(id => S.doc!.nodes.some(n => n.id === id))); S.selE.clear(); S.selG.clear();
  project.updated = Date.now();
  renderNow(); hooks.buildInspector();
  scheduleSave(); treeHooks.changed();
  return r;
}

/* ---------- autosave ---------- */
function commit(): void {
  if (!S.doc) return;
  // in instance view the open doc is a derived copy: the arrows drawn there go back into the real diagram
  const d = S.inst && typeDoc ? syncTypeDoc() : S.doc;
  d.view = { ...S.view };
  fromDoc(project, d);
}

/* ---------- instance view (thread diagrams) ---------- */
let typeDoc: Doc | null = null;
function syncTypeDoc(): Doc {
  const t = typeDoc!;
  mergeInstances(t, S.doc!);
  t.name = S.doc!.name; t.updated = S.doc!.updated;
  return t;
}
export function setInstanceView(on: boolean): void {
  if (on === S.inst || !S.doc) return;
  if (on) {
    if (S.doc.type !== 'threads') return;
    commit();
    typeDoc = S.doc;
    S.doc = expandInstances(typeDoc);
    S.inst = true;
  } else {
    const t = syncTypeDoc();
    S.doc = t; typeDoc = null; S.inst = false;
    scheduleSave();
  }
  S.undo = []; S.redo = []; clearSel();
  document.body.classList.toggle('inst-view', S.inst);
  // a hint while instance view is on, so it is never mistaken for the real layout
  document.getElementById('instBanner')?.remove();
  if (S.inst) {
    const b = document.createElement('div'); b.id = 'instBanner'; b.className = 'inst-banner'; b.setAttribute('role', 'status');
    b.textContent = 'Instance view: two examples of each “1 per X” group or lane. Arrows you draw here join single instances.';
    $('#stage').append(b);
  }
  $('#instBtn').classList.toggle('on', S.inst);
  $('#instBtn').setAttribute('aria-pressed', String(S.inst));
  renderNow(); hooks.buildInspector();
}

let saveTimer = 0, viewTimer = 0;
export function setSave(state: '' | 'busy' | 'err', txt: string, title?: string): void {
  const el = $('#saveState'); el.className = 'save' + (state ? ' ' + state : '');
  (el.firstElementChild as HTMLElement).textContent = txt; el.title = title || '';
}
export function scheduleSave(): void {
  setSave('busy', 'Saving…');
  const m = fileMeta();
  if (!m.dirtySince) m.dirtySince = Date.now();
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => saveNow(), 700);
}
/** pans and zooms are remembered too, but do not count as unsaved work */
export function persistViewSoon(): void { clearTimeout(viewTimer); viewTimer = window.setTimeout(() => saveNow(), 600); }

export async function saveNow(): Promise<boolean> {
  clearTimeout(saveTimer);
  commit();
  refreshLinks();
  const ok = await persistProject(project);
  if (ok) setSave('', 'Saved', statusTitle());
  else setSave('err', 'Not saved', 'This browser refused to store the project (private window or storage full). Use Save to file to keep a copy.');
  checkReminder();
  return ok;
}
async function persistProject(p: Project): Promise<boolean> {
  try {
    await kv.set(PKEY(p.id), JSON.stringify(toProjectFile(p)));
    upsertRow(p);
    await writeWorkspace();
    return kv.kind !== 'memory';
  } catch { return false; }
}
function saveOnUnload(): void {
  try { commit(); localStorage.setItem(UNLOAD_KEY, JSON.stringify(toProjectFile(project))); } catch { /* storage full or blocked */ }
  void saveNow();
}
function upsertRow(p: Project): void {
  const row = { id: p.id, name: p.name, updated: p.updated, outline: tree.outlineOf(p) };
  const i = ws.projects.findIndex(x => x.id === p.id);
  if (i >= 0) ws.projects[i] = row; else ws.projects.push(row);
}
const upsertWsProject = () => upsertRow(project);
async function writeWorkspace(): Promise<void> { try { await kv.set(WS_KEY, JSON.stringify(ws)); } catch { /* reported by the next save */ } }
function statusTitle(): string {
  const m = fileMeta(), where = kv.kind === 'indexeddb' || kv.kind === 'localstorage' ? 'Saved in this browser' : 'Not stored in this browser';
  if (!m.savedAt) return where + ' · not saved to a file yet';
  return `${where} · file ${m.name || ''} saved ${fmtTime(m.savedAt)}${m.dirtySince ? ' (changed since)' : ''}`;
}
const fmtTime = (t: number) => { const d = new Date(t), now = new Date(); return d.toDateString() === now.toDateString() ? d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : d.toLocaleDateString('en-GB', { month: 'short', day: 'numeric' }); };
export { fmtTime };

/* ---------- the tree: projects, folders and diagrams ---------- */

export type ItemKind = 'project' | 'folder' | 'diagram';

/** the outline of any project in this browser (the open one is always current) */
export function outlineFor(pid: string): Outline | null {
  if (project && pid === project.id) {
    const o = tree.outlineOf(project);
    const open = S.doc && o.diagrams.find(d => d.id === S.doc!.id);
    if (open) open.name = S.doc!.name;
    return o;
  }
  return ws.projects.find(x => x.id === pid)?.outline || null;
}
export const projectRows = () => [...ws.projects].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
export const isExpanded = (id: string): boolean => (ws.open || []).includes(id);
export function setExpanded(id: string, on: boolean): void {
  const s = new Set(ws.open || []);
  if (on) s.add(id); else s.delete(id);
  ws.open = [...s]; void writeWorkspace();
}
/** the folder the open diagram sits in (new diagrams go next to it) */
export const currentFolderId = (): string | null => project.diagrams.find(d => d.id === S.doc?.id)?.folderId ?? null;

/** after a change to the open project: the editor follows renames, type changes and deletions */
function afterEdit(): void {
  const d = S.doc && project.diagrams.find(x => x.id === S.doc!.id);
  if (d) {
    S.doc!.name = d.name; S.doc!.type = d.type;
    if (!d.sample) delete S.doc!.sample;
    $<HTMLInputElement>('#docName').value = d.name;
    treeHooks.applyType(d.type);
  } else {
    S.doc = null;
    if (!project.diagrams.length) project.diagrams.push(blankDiagram(uid(), 'Untitled diagram'));
    openDiagram([...project.diagrams].sort((a, b) => b.updated - a.updated)[0].id);
  }
  $<HTMLInputElement>('#projName').value = project.name;
  scheduleSave();
  treeHooks.changed();
}

/** changes any project in this browser; the open one is changed in place, others are loaded and stored */
export async function editProject<T>(pid: string, fn: (p: Project) => T): Promise<T | undefined> {
  if (pid === project.id) { commit(); const r = fn(project); afterEdit(); return r; }
  const p = await loadProject(pid);
  if (!p) { toast('That project could not be read from browser storage'); return undefined; }
  const r = fn(p);
  const m = fileMeta(pid); if (!m.dirtySince) m.dirtySince = Date.now();
  await persistProject(p);
  treeHooks.changed();
  return r;
}

export async function openDiagramAt(pid: string, did: string): Promise<void> {
  if (pid === project.id) openDiagram(did); else await switchProject(pid, did);
}

export async function createDiagram(pid: string, type: DiagramType, folderId: string | null): Promise<string | null> {
  const d = await editProject(pid, p => tree.newDiagram(p, type, folderId));
  if (!d) return null;
  await openDiagramAt(pid, d.id);
  return d.id;
}
export const createFolder = (pid: string, parentId: string | null): Promise<string | undefined> =>
  editProject(pid, p => tree.createFolder(p, 'New folder', parentId).id);

export async function renameItem(pid: string, kind: ItemKind, id: string, name: string): Promise<void> {
  if (kind === 'project') {
    if (pid === project.id) { renameProject(name); $<HTMLInputElement>('#projName').value = project.name; return; }
    await editProject(pid, p => { p.name = name.trim() || 'Untitled project'; p.updated = Date.now(); });
  } else if (kind === 'folder') await editProject(pid, p => tree.renameFolder(p, id, name));
  else await editProject(pid, p => tree.renameDiagram(p, id, name));
}

export const moveItem = (pid: string, kind: 'folder' | 'diagram', id: string, folderId: string | null): Promise<boolean | undefined> =>
  editProject(pid, p => kind === 'folder' ? tree.moveFolder(p, id, folderId) : tree.moveDiagram(p, id, folderId));

export async function duplicateItem(pid: string, kind: ItemKind, id: string): Promise<void> {
  if (kind === 'project') { await duplicateProjectById(pid); return; }
  if (kind === 'folder') { await editProject(pid, p => tree.duplicateFolder(p, id)); toast('Folder duplicated'); return; }
  const copy = await editProject(pid, p => tree.duplicateDiagram(p, id));
  if (copy) await openDiagramAt(pid, copy.id);
}

export async function deleteItem(pid: string, kind: ItemKind, id: string): Promise<void> {
  if (kind === 'project') { await deleteProjectById(pid); return; }
  const ok = await editProject(pid, p => kind === 'folder' ? tree.deleteFolder(p, id) : tree.deleteDiagram(p, id));
  if (ok) toast(kind === 'folder' ? 'Folder deleted' : 'Diagram deleted');
}

export async function setType(pid: string, did: string, type: DiagramType): Promise<boolean> {
  return !!(await editProject(pid, p => tree.setDiagramType(p, did, type)));
}

/** a diagram's type and whether it can still change (for menus) */
export async function diagramInfo(pid: string, did: string): Promise<{ type: DiagramType; canChange: boolean } | null> {
  if (pid === project.id) commit();
  const p = pid === project.id ? project : await loadProject(pid);
  const d = p?.diagrams.find(x => x.id === did);
  return d ? { type: d.type, canChange: tree.canChangeType(d) } : null;
}

/** what a folder holds, for the delete confirmation */
export async function folderInfo(pid: string, fid: string): Promise<{ folders: number; diagrams: number }> {
  const o = outlineFor(pid);
  if (!o) return { folders: 0, diagrams: 0 };
  return tree.countInside({ folders: o.folders, diagrams: o.diagrams } as unknown as Project, fid);
}

/* ---------- diagrams (the open one) ---------- */
export function renameDiagram(name: string): void {
  if (!S.doc) return;
  S.doc.name = name || 'Untitled diagram'; delete S.doc.sample; S.doc.updated = Date.now();
  scheduleSave(); treeHooks.changed();
}
export async function newDiagram(type: DiagramType = 'class'): Promise<void> {
  await createDiagram(project.id, type, currentFolderId());
}
export function addDiagramFromDoc(doc: Doc): void {
  commit();
  const id = addDocAsNewDiagram(project, doc, { folderId: currentFolderId(), type: 'class' });
  // the open diagram was saved above; saving its (now older) copy again would undo what the new diagram
  // changed in elements both show (one model, many views)
  remember(); S.doc = null;
  openDiagram(id); fitView(); scheduleSave();
}
/** adds a diagram made elsewhere (e.g. a thread draft from Java import) next to the open one, without opening it */
export function addDraftDiagram(doc: Doc): string {
  commit();
  const id = addDocAsNewDiagram(project, doc, { folderId: currentFolderId(), type: doc.type || 'threads' });
  scheduleSave(); treeHooks.changed();
  return id;
}
/** opens one of the sample thread diagrams as a new diagram of this project */
export function openThreadSample(which: 'server' | 'client'): void {
  commit();
  const tree = which === 'server' ? chatServerTree() : chatClientTree();
  const doc: Doc = { id: uid(), name: which === 'server' ? 'Chat server threads' : 'Chat client threads', nodes: [], edges: [], groups: [], routing: 'ortho', type: 'threads', tree, view: null, updated: Date.now() };
  const id = addDocAsNewDiagram(project, doc, { folderId: currentFolderId(), type: 'threads' });
  remember(); S.doc = null;
  openDiagram(id); fitView(); scheduleSave(); treeHooks.changed();
}
export const duplicateDiagram = (): Promise<void> => duplicateItem(project.id, 'diagram', S.doc!.id);
export const deleteDiagram = (): Promise<void> => deleteItem(project.id, 'diagram', S.doc!.id);

/* ---------- projects ---------- */
export function renameProject(name: string): void { project.name = name || 'Untitled project'; project.updated = Date.now(); scheduleSave(); treeHooks.changed(); }
export async function newProject(): Promise<string> {
  await saveNow();
  const p = blankProject('New project');
  p.diagrams.push(blankDiagram(uid(), 'Untitled diagram'));
  await persistProject(p);
  setExpanded(p.id, true);
  setProject(p);
  return p.id;
}
export async function switchProject(id: string, diagramId?: string): Promise<void> {
  if (id === project.id) { if (diagramId) openDiagram(diagramId); return; }
  await saveNow();
  const p = await loadProject(id);
  if (!p) { toast('That project could not be read from browser storage'); return; }
  setProject(p, diagramId || ws.lastDiagram[id]);
}
export async function duplicateProjectById(pid: string): Promise<void> {
  if (pid === project.id) await saveNow();
  const src = pid === project.id ? project : await loadProject(pid);
  if (!src) { toast('That project could not be read from browser storage'); return; }
  const q = tree.duplicateProject(src);
  await persistProject(q);
  treeHooks.changed();
  toast(`Duplicated as “${q.name}”`);
}
export async function deleteProjectById(pid: string): Promise<void> {
  if (pid === project.id) { await deleteProject(); return; }
  await kv.del(PKEY(pid));
  ws.projects = ws.projects.filter(x => x.id !== pid);
  delete ws.files[pid]; delete ws.lastDiagram[pid];
  await writeWorkspace();
  treeHooks.changed();
  toast('Project deleted from this browser');
}
export async function deleteProject(): Promise<void> {
  const gone = project.id;
  await kv.del(PKEY(gone));
  ws.projects = ws.projects.filter(x => x.id !== gone);
  delete ws.files[gone]; delete ws.lastDiagram[gone];
  const next = ws.projects.slice().sort((a, b) => b.updated - a.updated)[0];
  const p = (next && await loadProject(next.id)) || (() => { const q = blankProject('My project'); q.diagrams.push(blankDiagram(uid(), 'Untitled diagram')); return q; })();
  await persistProject(p);
  setProject(p);
  toast('Project deleted from this browser');
}

/* ---------- files ---------- */
const isAbort = (e: unknown) => (e as { name?: string })?.name === 'AbortError';

export async function saveToFile(asNew = false): Promise<void> {
  await saveNow();
  const text = serializeProject(project);
  try {
    const old = (await kv.getHandle(HKEY(project.id))) as FileHandle | null;
    const h = await saveText(text, projectFileName(project.name), old, asNew);
    const m = fileMeta();
    if (h) { await kv.setHandle(HKEY(project.id), h); m.name = h.name; toast('Saved to ' + h.name); }
    else { m.name = projectFileName(project.name); toast('Downloaded ' + m.name); }
    m.savedAt = Date.now(); m.dirtySince = null;
    await writeWorkspace();
    setSave('', 'Saved', statusTitle());
    checkReminder();
  } catch (e) {
    if (!isAbort(e)) toast('Could not save the file: ' + ((e as Error)?.message || 'unknown error'));
  }
}

export async function openFromFile(): Promise<void> {
  try {
    const f = await pickProjectFile(MAX_OPEN_BYTES);
    if (f) await openText(f.text, f.name, f.handle);
  } catch (e) {
    if (!isAbort(e)) toast('Could not open the file: ' + ((e as Error)?.message || 'unknown error'));
  }
}

/** a .blueprint.json opens as a project; an old exported diagram is added to the current project */
export async function openText(text: string, name: string, handle: FileHandle | null): Promise<void> {
  let opened;
  try { opened = parseOpenedFile(text, name); } catch (e) { toast(e instanceof FileFormatError ? e.message : 'Could not open the file'); return; }
  if (opened.kind === 'legacy') { addDiagramFromDoc(opened.doc); toast(`Imported “${opened.doc.name}”`); return; }
  await saveNow();
  const p = opened.project;
  await persistProject(p);
  const m = fileMeta(p.id);
  m.name = handle?.name || name; m.savedAt = Date.now(); m.dirtySince = null; delete m.snoozeUntil;
  if (handle) await kv.setHandle(HKEY(p.id), handle);
  setProject(p, ws.lastDiagram[p.id]);
  toast(`Opened “${p.name}”`);
}

const MAX_OPEN_BYTES = 50 * 2 ** 20;
export function openJsonFile(f: File): void {
  if (f.size > MAX_OPEN_BYTES) { toast('That file is larger than 50 MB, so it was not opened.'); return; }
  f.text().then(t => openText(t, f.name, null));
}

/** the open diagram on its own, as a one-project file */
export function diagramAsProjectText(): string {
  commit();
  const d = S.inst && typeDoc ? typeDoc : S.doc!;
  const p = blankProject(d.name);
  addDocAsNewDiagram(p, d);
  // a thread diagram brings its thread types along
  p.threads = project.threads.filter(t => d.nodes.some(n => n.kind === 'lane' && n.threadId === t.id));
  return serializeProject(p);
}

/* ---------- reminder ---------- */
export function checkReminder(): void {
  const bar = $('#reminder'); if (!project) return;
  const m = fileMeta(), now = Date.now(), wait = (Number(prefs.get('reminderMinutes')) || 30) * 60_000;
  const due = !!m.dirtySince && now - m.dirtySince >= wait && now >= (m.snoozeUntil || 0);
  bar.hidden = !due;
  if (due) $('#remText').textContent = (m.savedAt
    ? `Changes since ${fmtTime(m.savedAt)} are only in this browser.`
    : 'This project has not been saved to a file yet.') + ' Browser storage can be cleared.';
}
export function snoozeReminder(): void { fileMeta().snoozeUntil = Date.now() + 30 * 60_000; writeWorkspace(); checkReminder(); }

/* ---------- diagrams from the single-file version ---------- */
let legacyFound: LegacyStored[] = [];
function checkLegacy(): void {
  if (ws.legacyDismissed) return;
  try { legacyFound = scanLegacyStorage(localStorage).filter(x => !ws.legacyDone.includes(x.prefix + x.id)); } catch { legacyFound = []; }
  const bar = $('#legacyBar');
  bar.hidden = !legacyFound.length;
  if (legacyFound.length) $('#legacyText').textContent = `Found ${legacyFound.length} diagram${legacyFound.length === 1 ? '' : 's'} from the previous version of Blueprint UML in this browser.`;
}
export async function importLegacy(): Promise<void> {
  if (!legacyFound.length) return;
  await saveNow();
  const wasSample = project.diagrams.length === 1 && !!project.diagrams[0].sample;
  const p = blankProject('Imported diagrams');
  for (const item of legacyFound.slice().reverse()) {
    const id = addDocAsNewDiagram(p, item.doc);
    const d = p.diagrams.find(x => x.id === id)!;
    d.updated = item.updated || Date.now();
    ws.legacyDone.push(item.prefix + item.id);
  }
  await persistProject(p);
  if (wasSample) { await kv.del(PKEY(project.id)); ws.projects = ws.projects.filter(x => x.id !== project.id); }
  $('#legacyBar').hidden = true;
  setProject(p);
  toast(`Imported ${legacyFound.length} diagram${legacyFound.length === 1 ? '' : 's'}`);
  legacyFound = [];
}
export function dismissLegacy(): void { ws.legacyDismissed = true; $('#legacyBar').hidden = true; writeWorkspace(); }
