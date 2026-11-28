import type { Doc } from '../core/doc';
import { addDocAsNewDiagram, blankDiagram, blankProject, fromDoc, toDoc } from '../model/convert';
import { uid } from '../model/ids';
import { scanLegacyStorage, type LegacyStored } from '../model/legacy';
import { FileFormatError, parseOpenedFile, readProjectFile, serializeProject, toProjectFile } from '../model/migrate';
import type { Project } from '../model/types';
import { pickProjectFile, projectFileName, saveText, type FileHandle } from '../store/files';
import { openKV, prefs, type KV } from '../store/kv';
import { fitView, hooks, renderNow } from './canvas';
import { sampleDoc } from './sample';
import { $, S, clearSel, toast } from './state';

/* ------------------------------------------------------------------------------------------------
   Projects, autosave and files. Browser storage holds many projects; a .blueprint.json file always
   holds exactly one. The open diagram is edited as a Doc and written back into its project.
   ------------------------------------------------------------------------------------------------ */

interface FileMeta { name: string | null; savedAt: number | null; dirtySince: number | null; snoozeUntil?: number }
interface Workspace {
  schemaVersion: 1;
  projects: { id: string; name: string; updated: number }[];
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
  checkLegacy();
  checkReminder();
  setInterval(checkReminder, 60_000);
  window.addEventListener('beforeunload', saveOnUnload);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') saveNow(); });
  if (kv.kind === 'memory') toast('This browser does not allow saving here. Use Save to file to keep your work.');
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
}

/** shows a diagram of the current project in the editor */
export function openDiagram(id: string): void {
  if (S.doc && S.doc.id !== id) commit();
  const d = project.diagrams.find(x => x.id === id);
  if (!d) return;
  S.doc = toDoc(project, d);
  S.undo = []; S.redo = []; clearSel();
  ws.lastDiagram[project.id] = id;
  $<HTMLInputElement>('#docName').value = S.doc.name;
  if (S.doc.view) Object.assign(S.view, S.doc.view); else setTimeout(fitView, 0);
  renderNow(); hooks.buildInspector(); hooks.updateRouteBtn();
  writeWorkspace();
}

/* ---------- autosave ---------- */
function commit(): void { if (S.doc) { S.doc.view = { ...S.view }; fromDoc(project, S.doc); } }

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
  const ok = await persistProject(project);
  if (ok) setSave('', 'Saved', statusTitle());
  else setSave('err', 'Not saved', 'This browser refused to store the project (private window or storage full). Use Save to file to keep a copy.');
  checkReminder();
  return ok;
}
async function persistProject(p: Project): Promise<boolean> {
  try {
    await kv.set(PKEY(p.id), JSON.stringify(toProjectFile(p)));
    if (p === project) upsertWsProject();
    await writeWorkspace();
    return kv.kind !== 'memory';
  } catch { return false; }
}
function saveOnUnload(): void {
  try { commit(); localStorage.setItem(UNLOAD_KEY, JSON.stringify(toProjectFile(project))); } catch { /* storage full or blocked */ }
  void saveNow();
}
function upsertWsProject(): void {
  const row = { id: project.id, name: project.name, updated: project.updated };
  const i = ws.projects.findIndex(x => x.id === project.id);
  if (i >= 0) ws.projects[i] = row; else ws.projects.push(row);
}
async function writeWorkspace(): Promise<void> { try { await kv.set(WS_KEY, JSON.stringify(ws)); } catch { /* reported by the next save */ } }
function statusTitle(): string {
  const m = fileMeta(), where = kv.kind === 'indexeddb' || kv.kind === 'localstorage' ? 'Saved in this browser' : 'Not stored in this browser';
  if (!m.savedAt) return where + ' · not saved to a file yet';
  return `${where} · file ${m.name || ''} saved ${fmtTime(m.savedAt)}${m.dirtySince ? ' (changed since)' : ''}`;
}
const fmtTime = (t: number) => { const d = new Date(t), now = new Date(); return d.toDateString() === now.toDateString() ? d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : d.toLocaleDateString('en-GB', { month: 'short', day: 'numeric' }); };
export { fmtTime };

/* ---------- diagrams ---------- */
export function renameDiagram(name: string): void { if (!S.doc) return; S.doc.name = name || 'Untitled diagram'; delete S.doc.sample; S.doc.updated = Date.now(); scheduleSave(); }
export function newDiagram(): void {
  commit();
  const d = blankDiagram(uid(), 'Untitled diagram');
  project.diagrams.push(d);
  openDiagram(d.id); fitView(); scheduleSave();
}
export function addDiagramFromDoc(doc: Doc): void {
  commit();
  const id = addDocAsNewDiagram(project, doc);
  openDiagram(id); fitView(); scheduleSave();
}
export function duplicateDiagram(): void {
  commit();
  const copy: Doc = JSON.parse(JSON.stringify(S.doc));
  copy.name = S.doc!.name + ' (copy)'; delete copy.sample;
  addDiagramFromDoc(copy);
}
export function deleteDiagram(): void {
  const gone = S.doc!.id;
  project.diagrams = project.diagrams.filter(d => d.id !== gone);
  S.doc = null;
  if (!project.diagrams.length) project.diagrams.push(blankDiagram(uid(), 'Untitled diagram'));
  fromDocGarbage();
  const next = [...project.diagrams].sort((a, b) => b.updated - a.updated)[0];
  openDiagram(next.id);
  scheduleSave();
  toast('Diagram deleted');
}
function fromDocGarbage(): void {
  const usedEl = new Set(project.diagrams.flatMap(d => d.nodes.map(n => n.elementId)));
  const usedRel = new Set(project.diagrams.flatMap(d => d.edges.map(e => e.relationId)));
  project.elements = project.elements.filter(e => usedEl.has(e.id));
  project.relations = project.relations.filter(r => usedRel.has(r.id));
}

/* ---------- projects ---------- */
export function renameProject(name: string): void { project.name = name || 'Untitled project'; project.updated = Date.now(); scheduleSave(); }
export async function newProject(): Promise<void> {
  await saveNow();
  const p = blankProject('New project');
  p.diagrams.push(blankDiagram(uid(), 'Untitled diagram'));
  await persistProject(p);
  setProject(p);
  setTimeout(() => { const el = $<HTMLInputElement>('#projName'); el.focus(); el.select(); }, 0);
}
export async function switchProject(id: string): Promise<void> {
  if (id === project.id) return;
  await saveNow();
  const p = await loadProject(id);
  if (!p) { toast('That project could not be read from browser storage'); return; }
  setProject(p, ws.lastDiagram[id]);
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
  const p = blankProject(S.doc!.name);
  addDocAsNewDiagram(p, S.doc!);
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
