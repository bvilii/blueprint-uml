import type { Doc, RNode } from '../core/doc';
import { bbox, computeGeom } from '../core/geometry';
import { autoLayout, layoutClusters } from '../core/layout';
import { GCOLORS, baseName } from '../core/vocab';
import { javaRelations, parseJava, type ParseOptions } from '../java/parser';
import { ZIP_LIMITS, ZipLimitError, unzipJava } from '../java/zip';
import { uid } from '../model/ids';
import { analyzeThreads, hintCounts } from '../java/threads';
import { threadDraftDoc } from '../java/threadDraft';
import { choiceDialog, reportDialog } from './dialog';
import { changed, fitView, hooks, pushUndo } from './canvas';
import { CLASS_KINDS } from '../model/types';
import { $, S, doc, nodeById, toast } from './state';

/* The Java import dialog: files, folders, .zip and pasted code. Ported from the single-file version. */

export const importHooks = {
  /** adds a draft thread diagram next to the open one (without opening it); returns its id */
  addDraft: (_d: Doc): string => '',
  /** opens a diagram of the current project */
  open: (_id: string): void => {},
  /** opens a freshly built diagram as a new diagram of the current project */
  openNewDiagram: (_d: Doc): void => {},
  /** a single dropped .json file (project or old diagram) */
  openJsonFile: (_f: File): void => {},
};

let impFiles: { path: string; text: string }[] = [];
let impNote = '';
const impModal = () => $('#importModal');
export const importOpen = (): boolean => !impModal().hidden;
export function openImport(): void {
  // only a class diagram can be updated from Java; otherwise the import makes a new class diagram
  const cls = (doc().type || 'class') === 'class', merge = document.querySelector<HTMLInputElement>('input[name="impMode"][value="merge"]')!;
  merge.disabled = !cls; (merge.closest('label') as HTMLElement).style.opacity = cls ? '' : '.45';
  if (!cls) document.querySelector<HTMLInputElement>('input[name="impMode"][value="new"]')!.checked = true;
  impModal().hidden = false; updateParseInfo(); setTimeout(() => $<HTMLTextAreaElement>('#javaSrc').focus(), 0); }
export function closeImport(): void { impModal().hidden = true; }
const chk = (s: string) => $<HTMLInputElement>(s).checked;
const impOpts = (): ParseOptions => ({ priv: chk('#optPriv'), meth: chk('#optMeth'), acc: chk('#optAcc'), deps: chk('#optDeps'), rels: chk('#optRels'), pkg: chk('#optPkg') });
function impSources(): { src: string[]; count: number } {
  const skipTests = chk('#optTests');
  const files = impFiles.filter(f => !(skipTests && /(^|\/)(test|tests)\//i.test(f.path)));
  const src = files.map(f => f.text); const ta = $<HTMLTextAreaElement>('#javaSrc').value; if (ta.trim()) src.push(ta);
  return { src, count: files.length };
}
let parseTimer = 0;
function updateParseInfo(): void {
  clearTimeout(parseTimer);
  parseTimer = window.setTimeout(() => {
    const { src, count } = impSources();
    const types = parseJava(src, impOpts());
    const c = (k: string) => types.filter(t => t.kind === k).length;
    const parts: string[] = [];
    const pl = (n: number, w: string) => n + ' ' + w + (n === 1 ? '' : w.endsWith('s') ? 'es' : 's');
    if (count) parts.push(pl(count, 'file'));
    if (types.length) {
      parts.push(pl(c('class') + c('abstract'), 'class'));
      if (c('interface')) parts.push(pl(c('interface'), 'interface'));
      if (c('enum')) parts.push(pl(c('enum'), 'enum'));
      if (c('record')) parts.push(pl(c('record'), 'record'));
    }
    $('#parseInfo').textContent = types.length ? parts.join(' · ') : (src.length ? 'No type declarations found' : '—');
    $<HTMLButtonElement>('#doImport').disabled = !types.length;
    $('#fileInfo').textContent = impNote || (impFiles.length ? impFiles.length + (impFiles.length === 1 ? ' .java file' : ' .java files') + ' loaded' : 'or drop .java files, a folder or a .zip anywhere on this window');
    impNote = '';
    $('#clearFiles').hidden = !impFiles.length;
  }, 120);
}
async function addFiles(list: (File & { relPath?: string })[]): Promise<void> {
  const before = impFiles.length, seen = new Set(impFiles.map(f => f.path));
  const seenText = new Set(impFiles.map(f => f.text));
  let dup = 0;
  const push = (path: string, text: string) => {
    path = path.replace(/\\/g, '/');
    if (seen.has(path) || seenText.has(text)) { dup++; return; }   // the same file again, possibly under another path
    seen.add(path); seenText.add(text); impFiles.push({ path, text });
  };
  for (const f of [...list]) {
    try {
      if (/\.java$/i.test(f.name)) {
        if (f.size > ZIP_LIMITS.maxFileBytes) { impNote = `${f.name} is larger than 5 MB and was skipped`; continue; }
        push(f.webkitRelativePath || f.relPath || f.name, await f.text());
      } else if (/\.zip$/i.test(f.name)) (await unzipJava(f)).forEach(e => push(e.path, e.text));
    } catch (e) { impNote = e instanceof ZipLimitError ? `${f.name}: ${e.message} Nothing was imported from it.` : `Could not read ${f.name}`; }
  }
  if (impFiles.length === before && !impNote) impNote = dup ? 'Those files are already loaded' : 'No .java files found in that selection';
  updateParseInfo();
}
async function filesFromDrop(dt: DataTransfer): Promise<(File & { relPath?: string })[]> {
  const out: (File & { relPath?: string })[] = [];
  const walk = (entry: any, path: string): Promise<void> => new Promise(res => {
    if (entry.isFile) entry.file((f: File & { relPath?: string }) => { f.relPath = path + f.name; out.push(f); res(); }, () => res());
    else if (entry.isDirectory) {
      const rd = entry.createReader(), all: any[] = [];
      const read = () => rd.readEntries(async (es: any[]) => { if (!es.length) { for (const e of all) await walk(e, path + entry.name + '/'); res(); } else { all.push(...es); read(); } }, () => res());
      read();
    } else res();
  });
  // the drop must be read synchronously, before the first await
  const entries = [...(dt.items || [])].map(i => (i as any).webkitGetAsEntry?.()).filter(Boolean);
  if (entries.length) { for (const e of entries) await walk(e, ''); } else out.push(...(dt.files || []));
  return out;
}

/** thread hints: a draft thread diagram next to the class diagram, and a short report of what was found */
function threadDraft(src: string[], name: string): void {
  const hints = analyzeThreads(src);
  if (!hints.lanes.length) { void reportDialog({ title: 'Thread hints', lines: [{ ok: false, text: 'No thread starts found (new Thread, Thread.ofVirtual(), executor.submit…), so no draft was made.' }], ok: 'Close' }); return; }
  const els = hooks.project()?.elements || [];
  const draft = threadDraftDoc(hints, `${name} threads (draft)`, c => els.find(e => e.name === c || e.name.startsWith(c + '<'))?.id);
  const id = importHooks.addDraft(draft);
  const lines = hintCounts(hints).map(c => ({ ok: c.ok, text: `${c.count} ${c.label}` }));
  void reportDialog({
    title: `Thread hints found in ${src.length} file${src.length === 1 ? '' : 's'}`, lines,
    note: `Added "${draft.name}" next to the class diagram. ${draft.tree?.check?.length ? 'Its "To check" list (in the inspector, when nothing is selected) says what to look at.' : ''} Nothing leaves your computer.`,
    ok: 'Open draft', other: 'Close',
  }).then(v => { if (v === 'ok') importHooks.open(id); });
}

async function doImport(): Promise<void> {
  const { src } = impSources(), opts = impOpts();
  const types = parseJava(src, opts), rels = opts.rels ? javaRelations(types, opts) : [];
  const mode = (document.querySelector('input[name="impMode"]:checked') as HTMLInputElement).value;
  const folder = impFiles[0]?.path.split('/')[0];
  if (mode === 'new' || !doc().nodes.length || (doc().type || 'class') !== 'class') {
    const d: Doc = { id: uid(), name: folder && impFiles[0].path.includes('/') ? folder : (types[0]?.simple || 'Java import'), nodes: [], edges: [], groups: [], routing: 'ortho', view: null, updated: Date.now() };
    const idOf: Record<string, string> = {};
    // a class the project already has is the same class: the new diagram shows it (and updates it) instead of making a copy
    const classes = (hooks.project()?.elements || []).filter(e => (CLASS_KINDS as string[]).includes(e.kind));
    const known = new Map(classes.map(e => [baseName(e), e.id]));
    const hits = types.filter(t => known.has(t.simple));
    let reuse = true;
    if (hits.length) {
      const names = hits.slice(0, 5).map(t => t.simple).join(', ') + (hits.length > 5 ? '…' : '');
      const r = await choiceDialog({
        title: hits.length === 1 ? `${hits[0].simple} already exists` : `${hits.length} classes already exist`,
        message: `This project already has ${names}.`,
        detail: 'Using them makes the new diagram show the same classes: their members are updated from the code, and a change shows everywhere they are shown.',
        choices: [{ id: 'use', label: hits.length === 1 ? `Use the existing ${hits[0].simple} (the same everywhere)` : 'Use the existing ones (the same everywhere)', primary: true }, { id: 'separate', label: 'Make separate ones (in their Java package)' }],
      });
      if (!r || r.id === 'cancel') return;
      reuse = r.id === 'use';
    }
    const pkgOf = (t: (typeof types)[number]) => { const ex = classes.find(e => e.id === known.get(t.simple)); const pk = t.pkg || 'imported'; return pk === (ex?.package || '') ? pk + '.copy' : pk; };
    types.forEach(t => {
      const n: RNode = { id: uid(), kind: t.kind, name: t.name, attrs: t.attrs, methods: t.methods, x: 0, y: 0 };
      const same = known.get(t.simple); if (same && reuse) n.elementId = same; else if (same) n.package = pkgOf(t);
      idOf[t.simple] = n.id; d.nodes.push(n);
    });
    rels.forEach(r => d.edges.push({ id: uid(), type: r.type, from: idOf[r.from], to: idOf[r.to], label: '', fromMult: r.fromMult, toMult: r.toMult }));
    const pkgs = [...new Set(types.map(t => t.pkg || ''))];
    if (opts.pkg && pkgs.length > 1) {
      // one group per Java package, laid out block by block
      const byPkg = new Map(pkgs.map((pk, i) => [pk, { group: { id: uid(), label: pk || '(default package)', color: GCOLORS[i % GCOLORS.length], x: 0, y: 0, w: 0, h: 0 }, nodes: [] as RNode[] }]));
      types.forEach(t => byPkg.get(t.pkg || '')!.nodes.push(d.nodes.find(n => n.id === idOf[t.simple])!));
      d.groups = [...byPkg.values()].map(c => c.group);
      layoutClusters([...byPkg.values()], d.edges);
    } else autoLayout(d.nodes, d.edges);
    importHooks.openNewDiagram(d);
    toast(`Imported ${types.length} types`);
    if (chk('#optThreads')) threadDraft(src, d.name);
  } else {
    pushUndo();
    const idOf: Record<string, string> = {}, fresh: RNode[] = [];
    doc().nodes.forEach(n => { if (n.kind !== 'note') idOf[baseName(n)] = n.id; });
    types.forEach(t => {
      const ex = idOf[t.simple] && nodeById(idOf[t.simple]);
      if (ex) Object.assign(ex, { kind: t.kind, name: t.name, attrs: t.attrs, methods: t.methods });
      else { const n: RNode = { id: uid(), kind: t.kind, name: t.name, attrs: t.attrs, methods: t.methods, x: 0, y: 0 }; idOf[t.simple] = n.id; doc().nodes.push(n); fresh.push(n); }
    });
    rels.forEach(r => { const f = idOf[r.from], to = idOf[r.to]; if (f && to && !doc().edges.some(e => e.from === f && e.to === to && e.type === r.type)) doc().edges.push({ id: uid(), type: r.type, from: f, to, label: '', fromMult: r.fromMult, toMult: r.toMult }); });
    if (fresh.length) {
      S.geom = computeGeom(doc());
      const old = doc().nodes.filter(n => !fresh.includes(n)), b = bbox(old, S.geom);
      autoLayout(fresh, doc().edges);
      if (b) fresh.forEach(n => { n.x += b.x2 + 80; n.y += b.y1 - 40; });
    }
    changed(); fitView();
    toast(`Updated ${types.length} types, ${fresh.length} new`);
    if (chk('#optThreads')) threadDraft(src, doc().name);
  }
  closeImport();
}

export function initImport(): void {
  impModal().addEventListener('click', ev => { const t = ev.target as Element; if (t === impModal() || t.closest('[data-close]')) closeImport(); });
  ['#javaSrc', '#optPriv', '#optMeth', '#optAcc', '#optDeps', '#optTests'].forEach(s => $(s).addEventListener('input', updateParseInfo));
  // with relationship arrows off, nothing is connected, so the usage switch has no meaning
  $('#optRels').addEventListener('change', () => { const on = chk('#optRels'); $<HTMLInputElement>('#optDeps').disabled = !on; ($('#optDeps').closest('label') as HTMLElement).style.opacity = on ? '' : '.45'; });
  $('#pickFolder').onclick = () => $('#folderInput').click();
  $('#pickFiles').onclick = () => $('#filesInput').click();
  $('#clearFiles').onclick = () => { impFiles = []; updateParseInfo(); };
  $<HTMLInputElement>('#folderInput').onchange = ev => { const inp = ev.target as HTMLInputElement, fs = [...(inp.files || [])]; inp.value = ''; addFiles(fs); };
  $<HTMLInputElement>('#filesInput').onchange = ev => { const inp = ev.target as HTMLInputElement, fs = [...(inp.files || [])]; inp.value = ''; addFiles(fs); };
  $('#doImport').onclick = () => void doImport();
  const drop = $('#drop');
  const hasFiles = (ev: DragEvent) => [...(ev.dataTransfer?.types || [])].includes('Files');
  window.addEventListener('dragover', ev => {
    if (!hasFiles(ev)) return;
    ev.preventDefault(); ev.dataTransfer!.dropEffect = 'copy';
    if (importOpen()) drop.classList.add('over');
  });
  window.addEventListener('dragleave', ev => { if (!ev.relatedTarget) drop.classList.remove('over'); });
  window.addEventListener('drop', async ev => {
    if (!hasFiles(ev)) return;
    ev.preventDefault(); drop.classList.remove('over');
    const files = await filesFromDrop(ev.dataTransfer!);
    if (!importOpen()) {
      const json = files.find(f => /\.json$/i.test(f.name));
      if (json && files.length === 1) { importHooks.openJsonFile(json); return; }
      impFiles = []; openImport();
    }
    addFiles(files);
  });
}
