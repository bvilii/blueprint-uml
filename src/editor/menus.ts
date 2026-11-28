import type { EdgeType } from '../core/doc';
import { computeGeom } from '../core/geometry';
import { layoutAll } from '../core/layout';
import { ETYPES, clamp, esc } from '../core/vocab';
import { buildSvg, fileBase, pngBlob } from '../export/image';
import { toMermaid, toPlantUml } from '../export/text';
import { canPickFiles, download } from '../store/files';
import { prefs } from '../store/kv';
import { applyView, changed, fitView, hooks, pushUndo, redo, undo, zoomCenter } from './canvas';
import { edgeIcon } from './inspector';
import { openImport } from './importJava';
import * as session from './session';
import { $, S, doc, edgeById, toast } from './state';

/* Menus, the top bar and the zoom corner. */

let openMenu: HTMLElement | null = null;
export function closeMenus(): boolean { if (!openMenu) return false; openMenu.remove(); openMenu = null; return true; }
function showMenu(anchor: HTMLElement, html: string, onClick: (a: string, it: HTMLElement) => void, alignRight?: boolean): void {
  closeMenus();
  const m = document.createElement('div'); m.className = 'menu'; m.innerHTML = html;
  document.body.appendChild(m); openMenu = m;
  const r = anchor.getBoundingClientRect(), mw = m.offsetWidth;
  let left = alignRight ? r.right - mw : r.left;
  left = clamp(left, 12, window.innerWidth - mw - 12);
  m.style.left = left + 'px'; m.style.top = (r.bottom + 6) + 'px';
  m.addEventListener('click', ev => { const it = (ev.target as Element).closest<HTMLElement>('[data-a]'); if (it) onClick(it.dataset.a!, it); });
}

const I = {
  plus: '<svg viewBox="0 0 16 16"><path d="M8 3v10M3 8h10" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
  dup: '<svg viewBox="0 0 16 16"><rect x="5" y="5" width="8.5" height="8.5" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M3 10.5V3.5A1 1 0 014 2.5h6.5" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>',
  open: '<svg viewBox="0 0 16 16"><path d="M1.5 4.5v8h13v-6.5h-7l-1.5-1.5z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>',
  save: '<svg viewBox="0 0 16 16"><path d="M2.5 2.5h9l2 2v9h-11z M5 2.5v3.5h5V2.5 M5 13.5V9.5h6v4" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>',
  del: '<svg viewBox="0 0 16 16"><path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.7 9h5.6l.7-9" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>',
};

function docMenu(anchor: HTMLElement): void {
  void session.saveNow();
  const p = session.currentProject(), ws = session.workspace(), fm = ws.files[p.id];
  const rows = [...p.diagrams].sort((a, b) => (b.updated || 0) - (a.updated || 0));
  const projects = [...ws.projects].sort((a, b) => b.updated - a.updated);
  const fileNote = fm?.savedAt ? `${esc(fm.name || '')} · ${session.fmtTime(fm.savedAt)}` : 'not saved yet';
  showMenu(anchor, `<div class="mh">Diagrams in ${esc(p.name)}</div>${rows.map(r => `<button class="mi${r.id === doc().id ? ' on' : ''}" data-a="open:${esc(r.id)}"><span class="nm">${esc(r.name)}</span><small>${session.fmtTime(r.updated)}</small></button>`).join('')}
    <div class="msep"></div>
    <button class="mi" data-a="new">${I.plus}New blank diagram</button>
    <button class="mi" data-a="dup">${I.dup}Duplicate diagram</button>
    <button class="mi danger" data-a="del">${I.del}<span>Delete diagram</span></button>
    <div class="msep"></div><div class="mh">Project file</div>
    <button class="mi" data-a="save">${I.save}Save to file<small>${fileNote}</small></button>
    ${canPickFiles() ? `<button class="mi" data-a="saveas">${I.save}Save to a new file…</button>` : ''}
    <button class="mi" data-a="openfile">${I.open}Open file…<small>.blueprint.json, old .json</small></button>
    <div class="msep"></div><div class="mh">Projects in this browser</div>
    ${projects.map(r => `<button class="mi${r.id === p.id ? ' on' : ''}" data-a="proj:${esc(r.id)}"><span class="nm">${esc(r.name)}</span><small>${session.fmtTime(r.updated)}</small></button>`).join('')}
    <button class="mi" data-a="newproj">${I.plus}New project</button>
    <button class="mi danger" data-a="delproj">${I.del}<span>Delete project from this browser</span></button>`, (a, it) => {
    if (a.startsWith('open:')) { closeMenus(); session.openDiagram(a.slice(5)); }
    else if (a.startsWith('proj:')) { closeMenus(); void session.switchProject(a.slice(5)); }
    else if (a === 'new') { closeMenus(); session.newDiagram(); setTimeout(() => { $<HTMLInputElement>('#docName').focus(); $<HTMLInputElement>('#docName').select(); }, 0); }
    else if (a === 'dup') { closeMenus(); session.duplicateDiagram(); }
    else if (a === 'save') { closeMenus(); void session.saveToFile(); }
    else if (a === 'saveas') { closeMenus(); void session.saveToFile(true); }
    else if (a === 'openfile') { closeMenus(); void session.openFromFile(); }
    else if (a === 'newproj') { closeMenus(); void session.newProject(); }
    else if (a === 'del' || a === 'delproj') {
      // deleting asks once more, inside the menu
      if (!it.dataset.sure) { it.dataset.sure = '1'; it.lastElementChild!.textContent = a === 'del' ? `Really delete “${doc().name}”?` : `Really delete “${p.name}” and all its diagrams from this browser?`; return; }
      closeMenus();
      if (a === 'del') session.deleteDiagram(); else void session.deleteProject();
    }
  });
}

function exportMenu(anchor: HTMLElement): void {
  showMenu(anchor, `<div class="mh">File</div>
    <button class="mi" data-a="png">PNG image<small>.png</small></button>
    <button class="mi" data-a="svg">SVG vector image<small>.svg</small></button>
    <button class="mi" data-a="json">This diagram as a file<small>.blueprint.json</small></button>
    <div class="msep"></div><div class="mh">Clipboard</div>
    <button class="mi" data-a="mermaid">Mermaid code<small>README</small></button>
    <button class="mi" data-a="puml">PlantUML code<small>@startuml</small></button>`, async a => {
    closeMenus();
    const name = fileBase(doc().name);
    if (a === 'png') {
      let b: Blob | null = null;
      try { b = await pngBlob(doc()); } catch { b = null; }
      if (!doc().nodes.length && !doc().groups.length) toast('The diagram is empty'); else if (b) download(name + '.png', b, 'image/png'); else toast('Could not create the image');
    } else if (a === 'svg') {
      const s = buildSvg(doc()); if (!s) { toast('The diagram is empty'); return; }
      download(name + '.svg', s.text, 'image/svg+xml');
    } else if (a === 'json') download(name + '.blueprint.json', session.diagramAsProjectText(), 'application/json');
    else if (a === 'mermaid') copyText(toMermaid(doc(), computeGeom(doc())), 'Mermaid code');
    else if (a === 'puml') copyText(toPlantUml(doc(), computeGeom(doc())), 'PlantUML code');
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

export function updateEdgeBtn(): void {
  $('#edgeTypeIcon').innerHTML = edgeIcon(S.edgeMode); $('#edgeTypeLbl').textContent = ETYPES[S.edgeMode].label;
  $('#edgeTypeBtn').title = 'New relationship type: ' + ETYPES[S.edgeMode].label; prefs.set('edge', S.edgeMode);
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

export function initMenus(): void {
  document.addEventListener('pointerdown', ev => { if (openMenu && !openMenu.contains(ev.target as Node) && !(ev.target as Element).closest('#docMenuBtn,#exportBtn,#edgeTypeBtn')) closeMenus(); });
  $('#docMenuBtn').onclick = ev => { if (openMenu) { closeMenus(); return; } docMenu(ev.currentTarget as HTMLElement); };
  $('#exportBtn').onclick = ev => { if (openMenu) { closeMenus(); return; } exportMenu(ev.currentTarget as HTMLElement); };
  $('#edgeTypeBtn').onclick = ev => {
    if (openMenu) { closeMenus(); return; }
    showMenu(ev.currentTarget as HTMLElement, `<div class="mh">New relationship type</div>` + (Object.keys(ETYPES) as EdgeType[]).filter(k => k !== 'note').map(k => `<button class="mi${k === S.edgeMode ? ' on' : ''}" data-a="${k}">${edgeIcon(k).replace('class="eicon"', 'class="eicon" style="width:34px;height:12px"')}${ETYPES[k].label}<small>${esc(ETYPES[k].hint)}</small></button>`).join(''), a => {
      S.edgeMode = a as typeof S.edgeMode; updateEdgeBtn(); closeMenus();
      if (S.selE.size) { pushUndo(); S.selE.forEach(id => { const e = edgeById(id); if (e && e.type !== 'note') e.type = a as EdgeType; }); changed(); hooks.buildInspector(); }
    });
  };
  $('#groupToggle').onclick = () => { const d = doc(); d.hideGroups = !d.hideGroups; if (d.hideGroups) S.selG.clear(); changed(); hooks.buildInspector(); };
  $('#routeBtn').onclick = () => { pushUndo(); doc().routing = doc().routing === 'straight' ? 'ortho' : 'straight'; changed(); };
  $('#undoBtn').onclick = undo; $('#redoBtn').onclick = redo;
  $('#layoutBtn').onclick = () => { if (!doc().nodes.length) return; pushUndo(); layoutAll(doc()); changed(); fitView(); };
  $('#importBtn').onclick = openImport; $('#emptyImport').onclick = openImport;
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
