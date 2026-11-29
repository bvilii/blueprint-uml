import type { EdgeType } from '../core/doc';
import { computeGeom } from '../core/geometry';
import { layoutAll } from '../core/layout';
import { EDGE_TYPES_FOR, ETYPES, clamp, esc } from '../core/vocab';
import { buildSvg, fileBase, pngBlob } from '../export/image';
import { notExported, toMermaid, toMermaidFlow, toMermaidSequence, toMermaidState, toMermaidTree, toPlantUml, toPlantUmlTree, withSummary } from '../export/text';
import { canPickFiles, download } from '../store/files';
import { prefs } from '../store/kv';
import { applyView, changed, fitView, hooks, placeElement, pushUndo, redo, undo, zoomCenter } from './canvas';
import { elementUsage, placeable } from '../model/usage';
import { edgeIcon } from './inspector';
import { openImport } from './importJava';
import * as session from './session';
import { confirmDialog } from './dialog';
import { CREATABLE_TYPES, TYPE_INFO } from '../model/tree';
import type { DiagramType } from '../model/types';
import { TYPE_ICONS } from './icons';
import { $, S, doc, edgeById, toast } from './state';

/* Menus, the top bar and the zoom corner. */

let openMenu: HTMLElement | null = null;
export function closeMenus(): boolean { if (!openMenu) return false; openMenu.remove(); openMenu = null; const c = menuClosed; menuClosed = null; c?.(); return true; }
/** opens a menu under an element, or at a point (for right-clicks). Text in `html` must already be escaped. */
export function showMenu(anchor: HTMLElement | { x: number; y: number }, html: string, onClick: (a: string, it: HTMLElement) => void, alignRight?: boolean, onClose?: () => void): void {
  closeMenus();
  const m = document.createElement('div'); m.className = 'menu'; m.innerHTML = html; m.setAttribute('role', 'menu');
  document.body.appendChild(m); openMenu = m; menuClosed = onClose || null;
  const r = anchor instanceof HTMLElement ? anchor.getBoundingClientRect() : { left: anchor.x, right: anchor.x, top: anchor.y, bottom: anchor.y - 6 };
  const mw = m.offsetWidth, mh = m.offsetHeight;
  const left = clamp(alignRight ? r.right - mw : r.left, 12, window.innerWidth - mw - 12);
  let top = r.bottom + 6;
  if (top + mh > window.innerHeight - 12) top = Math.max(12, (anchor instanceof HTMLElement ? r.top - 6 : r.bottom) - mh);
  m.style.left = left + 'px'; m.style.top = top + 'px';
  m.addEventListener('click', ev => { const it = (ev.target as Element).closest<HTMLElement>('[data-a]'); if (it && !(it as HTMLButtonElement).disabled) onClick(it.dataset.a!, it); });
  (m.querySelector('[data-a]:not([disabled])') as HTMLElement | null)?.focus({ preventScroll: true });
  m.addEventListener('keydown', ev => {
    const items = [...m.querySelectorAll<HTMLElement>('[data-a]:not([disabled])')], i = items.indexOf(document.activeElement as HTMLElement);
    if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') { ev.preventDefault(); items[(i + (ev.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus(); }
  });
}
let menuClosed: (() => void) | null = null;

export const I = {
  plus: '<svg viewBox="0 0 16 16"><path d="M8 3v10M3 8h10" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
  dup: '<svg viewBox="0 0 16 16"><rect x="5" y="5" width="8.5" height="8.5" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M3 10.5V3.5A1 1 0 014 2.5h6.5" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>',
  open: '<svg viewBox="0 0 16 16"><path d="M1.5 4.5v8h13v-6.5h-7l-1.5-1.5z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>',
  save: '<svg viewBox="0 0 16 16"><path d="M2.5 2.5h9l2 2v9h-11z M5 2.5v3.5h5V2.5 M5 13.5V9.5h6v4" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>',
  del: '<svg viewBox="0 0 16 16"><path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.7 9h5.6l.7-9" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>',
};

/** "New diagram" items for every type (used here and in the sidebar) */
export const newDiagramItems = (prefix: string): string => CREATABLE_TYPES.map(t =>
  `<button class="mi" data-a="${prefix}${t}">${TYPE_ICONS[t]}<span class="nm">${TYPE_INFO[t].label}</span></button>`).join('');

function docMenu(anchor: HTMLElement): void {
  void session.saveNow();
  const p = session.currentProject(), ws = session.workspace(), fm = ws.files[p.id];
  const fileNote = fm?.savedAt ? `${esc(fm.name || '')} · ${session.fmtTime(fm.savedAt)}` : 'not saved yet';
  showMenu(anchor, `<div class="mh">New diagram</div>${newDiagramItems('new:')}
    <div class="msep"></div>
    <button class="mi" data-a="dup">${I.dup}Duplicate this diagram</button>
    <button class="mi danger" data-a="del">${I.del}<span>Delete this diagram…</span></button>
    <div class="msep"></div><div class="mh">Project file</div>
    <button class="mi" data-a="save">${I.save}Save to file<small>${fileNote}</small></button>
    ${canPickFiles() ? `<button class="mi" data-a="saveas">${I.save}Save to a new file…</button>` : ''}
    <button class="mi" data-a="openfile">${I.open}Open file…<small>.blueprint.json, old .json</small></button>
    <div class="msep"></div><div class="mh">Project</div>
    <button class="mi" data-a="newproj">${I.plus}New project</button>
    <button class="mi danger" data-a="delproj">${I.del}<span>Delete this project…</span></button>`, a => {
    closeMenus();
    if (a.startsWith('new:')) void session.newDiagram(a.slice(4) as DiagramType);
    else if (a === 'dup') void session.duplicateDiagram();
    else if (a === 'save') void session.saveToFile();
    else if (a === 'saveas') void session.saveToFile(true);
    else if (a === 'openfile') void session.openFromFile();
    else if (a === 'newproj') void session.newProject().then(() => { const el = $<HTMLInputElement>('#projName'); el.focus(); el.select(); });
    else if (a === 'del') void confirmDelete(p.id, 'diagram', doc().id, doc().name);
    else if (a === 'delproj') void confirmDelete(p.id, 'project', p.id, p.name);
  });
}

/** asks first, then deletes a project, folder or diagram */
export async function confirmDelete(pid: string, kind: session.ItemKind, id: string, name: string): Promise<boolean> {
  let message: string, detail: string | undefined;
  if (kind === 'diagram') message = `Delete the diagram “${name}”?`;
  else if (kind === 'folder') {
    const c = await session.folderInfo(pid, id);
    const parts = [c.folders && `${c.folders} folder${c.folders === 1 ? '' : 's'}`, c.diagrams && `${c.diagrams} diagram${c.diagrams === 1 ? '' : 's'}`].filter(Boolean);
    message = `Delete the folder “${name}”${parts.length ? ' and the ' + parts.join(' and ') + ' inside it' : ''}?`;
  } else {
    const o = session.outlineFor(pid), n = o?.diagrams.length || 0;
    message = `Delete the project “${name}” and its ${n} diagram${n === 1 ? '' : 's'} from this browser?`;
    detail = 'Project files you saved stay where they are.';
  }
  const yes = await confirmDialog({ title: 'Delete ' + kind, message, detail: detail || 'This cannot be undone.', ok: 'Delete', danger: true });
  if (yes) await session.deleteItem(pid, kind, id);
  return yes;
}

const CODE_ICON = '<svg viewBox="0 0 16 16"><path d="M5 4L1.5 8 5 12M11 4l3.5 4-3.5 4M9.3 2.5l-2.6 11" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';

/** the File menu: open a project file, import Java, export this diagram, save the project */
function fileMenu(anchor: HTMLElement): void {
  void session.saveNow();
  const p = session.currentProject(), fm = session.workspace().files[p.id];
  const fileNote = fm?.savedAt ? `${esc(fm.name || '')} · ${session.fmtTime(fm.savedAt)}` : 'not saved yet';
  showMenu(anchor, `<button class="mi" data-a="openfile">${I.open}Open project file…<small>.blueprint.json, old .json</small></button>
    <button class="mi" data-a="import">${CODE_ICON}Java import…<small>.java files or a folder</small></button>
    <div class="msep"></div><div class="mh">Samples</div>
    <button class="mi" data-a="s-server">Chat server threads<small>thread diagram</small></button>
    <button class="mi" data-a="s-client">Chat client threads<small>thread diagram</small></button>
    <div class="msep"></div><div class="mh">Export this diagram</div>
    <button class="mi" data-a="png">PNG image<small>.png</small></button>
    <button class="mi" data-a="svg">SVG vector image<small>.svg</small></button>
    <button class="mi" data-a="json">This diagram as a file<small>.blueprint.json</small></button>
    <div class="msep"></div><div class="mh">Clipboard</div>
    <button class="mi" data-a="mermaid">${({ architecture: 'Mermaid flowchart', threads: 'Mermaid flowchart', sequence: 'Mermaid sequenceDiagram', state: 'Mermaid stateDiagram' } as Record<string, string>)[doc().type || ''] || 'Mermaid code'}<small>README</small></button>
    ${['class', 'threads'].includes(doc().type || 'class') ? '<button class="mi" data-a="puml">PlantUML code<small>@startuml</small></button>' : ''}
    ${notExported(doc()).length ? `<p class="mnote" id="expNote">Not in the ${['class', 'threads'].includes(doc().type || 'class') ? 'Mermaid or PlantUML' : 'Mermaid'} code: ${esc(notExported(doc()).join(', '))}. The .blueprint.json file keeps everything.</p>` : ''}
    <div class="msep"></div><div class="mh">Project file</div>
    <button class="mi" data-a="save">${I.save}Save project file<small>${fileNote}</small></button>
    ${canPickFiles() ? `<button class="mi" data-a="saveas">${I.save}Save to a new file…</button>` : ''}`, async a => {
    closeMenus();
    if (a === 'openfile') { void session.openFromFile(); return; }
    if (a === 'import') { openImport(); return; }
    if (a === 's-server' || a === 's-client') { session.openThreadSample(a === 's-server' ? 'server' : 'client'); return; }
    if (a === 'save') { void session.saveToFile(); return; }
    if (a === 'saveas') { void session.saveToFile(true); return; }
    const name = fileBase(doc().name);
    if (a === 'png') {
      let b: Blob | null = null;
      try { b = await pngBlob(doc()); } catch { b = null; }
      if (!doc().nodes.length && !doc().groups.length && !doc().tree?.calls.length) toast('The diagram is empty'); else if (b) download(name + '.png', b, 'image/png'); else toast('Could not create the image');
    } else if (a === 'svg') {
      const s = buildSvg(doc()); if (!s) { toast('The diagram is empty'); return; }
      download(name + '.svg', s.text, 'image/svg+xml');
    } else if (a === 'json') download(name + '.blueprint.json', session.diagramAsProjectText(), 'application/json');
    else if (a === 'mermaid') {
      const d = doc(), t = d.type || 'class', g = computeGeom(d);
      copyText(withSummary(d, t === 'architecture' ? toMermaidFlow(d, g) : t === 'threads' ? toMermaidTree(d) : t === 'sequence' ? toMermaidSequence(d) : t === 'state' ? toMermaidState(d) : toMermaid(d, g), 'mermaid'), 'Mermaid code');
    }
    else if (a === 'puml') copyText(withSummary(doc(), doc().type === 'threads' ? toPlantUmlTree(doc()) : toPlantUml(doc(), computeGeom(doc())), 'plantuml'), 'PlantUML code');
  }, true);
}

async function copyText(t: string, what: string): Promise<void> {
  try { await navigator.clipboard.writeText(t); toast(what + ' copied'); }
  catch {
    const ta = document.createElement('textarea'); ta.value = t; ta.style.position = 'fixed'; ta.style.opacity = '0'; document.body.appendChild(ta); ta.select();
    let ok = false; try { ok = document.execCommand('copy'); } catch { ok = false; }
    ta.remove(); toast(ok ? what + ' copied' : 'Copy failed');
  }
}

/** where each diagram type remembers its last line type */
export const edgePref = (t?: string): string => (t === 'architecture' ? 'edgeArch' : t === 'threads' ? 'edgeThreads' : t === 'sequence' || t === 'state' ? 'edge_' + t : 'edge');
export function updateEdgeBtn(): void {
  $('#edgeTypeIcon').innerHTML = edgeIcon(S.edgeMode); $('#edgeTypeLbl').textContent = ETYPES[S.edgeMode].label;
  $('#edgeTypeBtn').title = 'New line type: ' + ETYPES[S.edgeMode].label;
  prefs.set(edgePref(S.doc?.type), S.edgeMode);   // each diagram type remembers its own
}
export function updateRouteBtn(): void {
  const o = S.doc?.routing !== 'straight';
  $('#routeBtn').innerHTML = o ? '<svg viewBox="0 0 16 16"><path d="M2.5 13.5V8h11V2.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>' : '<svg viewBox="0 0 16 16"><path d="M2.5 13.5l11-11" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>';
  $('#routeBtn').title = o ? 'Lines: orthogonal (switch to straight)' : 'Lines: straight (switch to orthogonal)';
}
const EYE_ON = '<svg viewBox="0 0 16 16"><rect x="2" y="3.5" width="12" height="9" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.4" stroke-dasharray="2.5 1.8"/><rect x="5" y="6.5" width="6" height="3" rx=".6" fill="currentColor"/></svg>';
const EYE_OFF = '<svg viewBox="0 0 16 16"><rect x="5" y="6.5" width="6" height="3" rx=".6" fill="currentColor"/><path d="M2.5 13.5l11-11" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>';
export function updateGroupToggle(): void {
  const b = $('#groupToggle'); if (!b || !S.doc) return;
  const has = (S.doc.groups || []).length > 0, shown = !S.doc.hideGroups;
  b.hidden = !has;
  b.innerHTML = shown ? EYE_ON : EYE_OFF;
  b.title = shown ? 'Groups shown (click to hide)' : 'Groups hidden (click to show)';
}

/* fullscreen, or a "zen" mode without the top bar where the browser refuses fullscreen */
const fsEl = () => document.fullscreenElement || (document as any).webkitFullscreenElement;
const fsApi = !!(document.fullscreenEnabled || (document as any).webkitFullscreenEnabled);
function updateFs(): void {
  const on = !!fsEl() || document.body.classList.contains('zen'), b = $('#fsBtn');
  b.innerHTML = on
    ? '<svg viewBox="0 0 16 16"><path d="M6 2.5V6H2.5M13.5 6H10V2.5M10 13.5V10h3.5M2.5 10H6v3.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>'
    : '<svg viewBox="0 0 16 16"><path d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  b.title = on ? 'Exit fullscreen (Esc)' : 'Fullscreen';
}
export function toggleZen(): void { document.body.classList.toggle('zen'); updateFs(); applyView(); }

/** Phase 5: place an element the project already has, as another view of it */
function existingMenu(anchor: HTMLElement): void {
  const p = session.currentProject(), here = new Set(doc().nodes.map(n => n.elementId).filter(Boolean));
  const list = placeable(p, doc().type || 'class');
  if (!list.length) { toast('This project has no elements of this kind yet'); return; }
  const others = elementUsage;
  const item = (e: (typeof list)[number], small: string) => `<button class="mi${here.has(e.id) ? ' on' : ''}" data-a="el:${esc(e.id)}" data-name="${esc(e.name.toLowerCase())}"><span class="nm">${esc(e.name || '(unnamed)')}${e.package ? ` <em class="muted">${esc(e.package)}</em>` : ''}</span><small>${small}</small></button>`;
  const onOther = list.filter(e => !here.has(e.id) && others(p, e.id).length), onNone = list.filter(e => !here.has(e.id) && !others(p, e.id).length), onHere = list.filter(e => here.has(e.id));
  const sect = (title: string, xs: typeof list, small: (e: (typeof list)[number]) => string) => (xs.length ? `<div class="mh" data-sect>${title}</div>` + xs.map(e => item(e, small(e))).join('') : '');
  showMenu(anchor, `<div class="mh">Place an existing element</div><input class="mfilter" placeholder="Filter…" spellcheck="false" aria-label="Filter">
    ${sect('On other diagrams', onOther, e => { const k = others(p, e.id).length; return `on ${k} diagram${k === 1 ? '' : 's'}`; })}
    ${sect('On no diagram', onNone, () => 'in the project')}
    ${sect('On this diagram', onHere, () => 'here')}`, a => { closeMenus(); placeElement(a.slice(3)); });
  const m = document.querySelector('.menu')!, f = m.querySelector<HTMLInputElement>('.mfilter')!;
  f.focus();
  f.addEventListener('input', () => { const q = f.value.trim().toLowerCase(); m.querySelectorAll<HTMLElement>('[data-name]').forEach(b => { b.hidden = !!q && !b.dataset.name!.includes(q); }); });
  f.addEventListener('keydown', ev => { if (ev.key === 'Enter') { const b = m.querySelector<HTMLElement>('[data-name]:not([hidden])'); if (b) { closeMenus(); placeElement(b.dataset.a!.slice(3)); } } });
}

export function initMenus(): void {
  $('#existingBtn').onclick = ev => { if (openMenu) { closeMenus(); return; } existingMenu(ev.currentTarget as HTMLElement); };
  document.addEventListener('pointerdown', ev => { if (openMenu && !openMenu.contains(ev.target as Node) && !(ev.target as Element).closest('#docMenuBtn,#fileBtn,#edgeTypeBtn,#existingBtn,#scenBtn')) closeMenus(); });
  $('#docMenuBtn').onclick = ev => { if (openMenu) { closeMenus(); return; } docMenu(ev.currentTarget as HTMLElement); };
  initBarFit();
  $('#fileBtn').onclick = ev => { if (openMenu) { closeMenus(); return; } fileMenu(ev.currentTarget as HTMLElement); };
  $('#edgeTypeBtn').onclick = ev => {
    if (openMenu) { closeMenus(); return; }
    showMenu(ev.currentTarget as HTMLElement, `<div class="mh">New line type</div>` + EDGE_TYPES_FOR[S.doc?.type || 'class'].map(k => `<button class="mi${k === S.edgeMode ? ' on' : ''}" data-a="${k}">${edgeIcon(k).replace('class="eicon"', 'class="eicon" style="width:34px;height:12px"')}${ETYPES[k].label}<small>${esc(ETYPES[k].hint)}</small></button>`).join(''), a => {
      S.edgeMode = a as typeof S.edgeMode; updateEdgeBtn(); closeMenus();
      if (S.selE.size) { pushUndo(); S.selE.forEach(id => { const e = edgeById(id); if (e && e.type !== 'note') e.type = a as EdgeType; }); changed(); hooks.buildInspector(); }
    });
  };
  $('#groupToggle').onclick = () => { const d = doc(); d.hideGroups = !d.hideGroups; if (d.hideGroups) S.selG.clear(); changed(); hooks.buildInspector(); };
  $('#routeBtn').onclick = () => { pushUndo(); doc().routing = doc().routing === 'straight' ? 'ortho' : 'straight'; changed(); };
  $('#undoBtn').onclick = undo; $('#redoBtn').onclick = redo;
  $('#layoutBtn').onclick = () => {
    const t = doc().tree;
    if (t) { pushUndo(); for (const c of t.calls) { delete c.dx; delete c.dy; } changed(); fitView(); return; }
    if (!doc().nodes.length) return; pushUndo(); layoutAll(doc()); changed(); fitView(); };
  $('#emptyImport').onclick = openImport;
  $('#zoomIn').onclick = () => zoomCenter(1.2);
  $('#zoomOut').onclick = () => zoomCenter(1 / 1.2);
  $('#zoomPct').onclick = () => zoomCenter(1 / S.view.k);
  $('#fsBtn').onclick = async () => {
    const root = document.documentElement as any;
    if (!fsApi || document.body.classList.contains('zen')) { toggleZen(); return; }
    try {
      if (fsEl()) await (document.exitFullscreen || (document as any).webkitExitFullscreen).call(document);
      else await (root.requestFullscreen || root.webkitRequestFullscreen).call(root);
    } catch { toggleZen(); }
  };
  document.addEventListener('fullscreenchange', updateFs);
  document.addEventListener('webkitfullscreenchange', updateFs);
  updateFs();

  const nameEl = $<HTMLInputElement>('#docName');
  nameEl.addEventListener('input', () => session.renameDiagram(nameEl.value));
  nameEl.addEventListener('keydown', ev => { if (ev.key === 'Enter') nameEl.blur(); });
  nameEl.addEventListener('blur', () => { if (!nameEl.value.trim()) nameEl.value = doc().name = 'Untitled diagram'; });
  const projEl = $<HTMLInputElement>('#projName');
  projEl.addEventListener('input', () => session.renameProject(projEl.value));
  projEl.addEventListener('keydown', ev => { if (ev.key === 'Enter') projEl.blur(); });
  projEl.addEventListener('blur', () => { if (!projEl.value.trim()) projEl.value = session.currentProject().name = 'Untitled project'; });

  $('#themeBtn').onclick = () => {
    const root = document.documentElement;
    const dark = root.dataset.theme ? root.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
    root.dataset.theme = dark ? 'light' : 'dark';
    prefs.set('theme', root.dataset.theme);
  };
  $('#remSave').onclick = () => void session.saveToFile();
  $('#remLater').onclick = () => session.snoozeReminder();
  $('#legacyImport').onclick = () => void session.importLegacy();
  $('#legacyDismiss').onclick = () => session.dismissLegacy();
  window.addEventListener('resize', () => applyView());
}

/**
 * Keeps every top-bar button visible: when the bar's content is wider than the window (a long name,
 * a diagram type with many tools, the sidebar open), the labels go and the buttons show their icons.
 */
function fitBar(): void {
  const bar = document.querySelector<HTMLElement>('.bar');
  if (!bar) return;
  bar.classList.remove('compact');
  if (bar.scrollWidth > bar.clientWidth + 1) bar.classList.add('compact');
}
function initBarFit(): void {
  let queued = false;
  const later = () => { if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; fitBar(); }); } };
  window.addEventListener('resize', later);
  new MutationObserver(later).observe(document.body, { attributes: true, attributeFilter: ['data-dtype', 'class'] });
  // a renamed or newly opened project or diagram changes how much room the names need
  const ro = new ResizeObserver(later);
  for (const id of ['#projName', '#docName', '#folderCrumb', '#tools']) ro.observe($(id));
  document.fonts?.ready.then(later);
  later();
}
