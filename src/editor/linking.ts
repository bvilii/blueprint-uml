import { computeGeom } from '../core/geometry';
import type { RNode } from '../core/doc';
import { esc } from '../core/vocab';
import { blankDiagram, toDoc } from '../model/convert';
import { uid } from '../model/ids';
import { familyOf, findDuplicates, mergeConflicts, mergeElements, sameNamed, uniqueName, type MergeChoices } from '../model/merge';
import { isArchKind, type DiagramType, type Element, type Project } from '../model/types';
import { alsoOn, detailsOf, elementUsage, linkCounts, relatedGroups, relationsWith, type RelatedItem } from '../model/usage';
import { centerOn, changed, deleteSelection, hooks, placeElement, pushUndo, render } from './canvas';
import { choiceDialog, confirmDialog } from './dialog';
import { closeMenus, showMenu } from './menus';
import * as session from './session';
import { $, S, doc, nodeById, toast } from './state';

/*
 * Linking: one class is one element, wherever it is shown. A box can be shown on another diagram,
 * its go-to pill lists where else it is and what it is related to, a name that is already taken
 * asks before it makes a second element, and a project that has duplicates anyway can merge them.
 */

type At = HTMLElement | { x: number; y: number };
const CLASS_KINDS = ['class', 'interface', 'abstract', 'enum', 'record'];
const isModelBox = (n: RNode | null | undefined): n is RNode => !!n && (CLASS_KINDS.includes(n.kind) || isArchKind(n.kind));
const project = (): Project => session.currentProject();
const elOf = (id?: string) => (id ? project().elements.find(e => e.id === id) : undefined);
const kindWord = (k: string) => (isArchKind(k) ? 'box' : k === 'interface' ? 'interface' : k === 'enum' ? 'enum' : k === 'record' ? 'record' : 'class');
const diagramTypeFor = (k: string): DiagramType => (isArchKind(k) ? 'architecture' : 'class');
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
const listNames = (xs: string[]) => (xs.length <= 1 ? xs.join('') : xs.slice(0, -1).join(', ') + ' and ' + xs[xs.length - 1]);
const whereText = (p: Project, id: string) => { const u = elementUsage(p, id); return u.length ? 'on ' + listNames(u.map(x => `“${x.name}”`)) : 'on no diagram'; };

/** the box of the open diagram that shows an element (after a commit, so a new box has its element) */
const boxOf = (elementId: string) => doc().nodes.find(n => n.elementId === elementId && n.kind !== 'step' && n.kind !== 'shared');
function selectBox(id: string): void { S.selN = new Set([id]); S.selE.clear(); S.selG.clear(); render(); hooks.buildInspector(); }

/* ---------- a name that is already taken ---------- */

/** after a box's name was committed: if another element has that name, ask whether this box shows it */
export async function nameCommitted(nodeId: string, before: string): Promise<void> {
  const n = nodeById(nodeId);
  if (!isModelBox(n) || !n.name?.trim() || n.name === before) return;
  session.commitNow();
  const p = project(), e = elOf(n.elementId), other = e && sameNamed(p, e);
  if (!e || !other) return;
  const w = kindWord(other.kind), name = other.name;
  const r = await choiceDialog({
    title: `${name} already exists`,
    message: `This project already has the ${w} ${name}, ${whereText(p, other.id)}.`,
    detail: 'Using it makes this box another view of the same element: a change shows everywhere it is shown.',
    choices: [{ id: 'use', label: `Use the existing ${name} (the same everywhere)`, primary: true }, { id: 'separate', label: 'Make a separate one' }],
  });
  if (!r || r.id === 'cancel') { const m = nodeById(nodeId); if (m) { m.name = before; changed(); hooks.buildInspector(); } return; }
  if (r.id === 'use') { await mergeFlow(other.id, [e.id], true); return; }
  // a separate element of the same name needs something that tells them apart: a package
  const taken = [...new Set(p.elements.filter(x => x.id !== e.id && x.name.trim() === name.trim() && familyOf(x.kind) === familyOf(e.kind)).map(x => x.package || ''))];
  const pk = await choiceDialog({
    title: `A separate ${name}`,
    message: `Two elements may share the name ${name} only in different packages. Which package is this one in?`,
    input: { label: 'Package', value: '', placeholder: 'e.g. com.example.client', required: taken },
    choices: [{ id: 'ok', label: 'Make it separate', primary: true }],
  });
  const m = nodeById(nodeId);
  if (!m) return;
  if (!pk || pk.id === 'cancel') { m.name = before; changed(); hooks.buildInspector(); return; }
  pushUndo(); m.package = pk.value; changed(); hooks.buildInspector();
}

/* ---------- merging ---------- */

/**
 * Merges `dropIds` into `keepId`, asking first about every field they disagree on. Nothing changes
 * until every question is answered; the merge is one undo step.
 */
export async function mergeFlow(keepId: string, dropIds: string[], quiet = false): Promise<boolean> {
  session.commitNow();
  const trial = structuredClone(project()) as Project, picks: MergeChoices[] = [];
  const keep = trial.elements.find(e => e.id === keepId);
  if (!keep) return false;
  for (const id of dropIds) {
    // "use the existing one" already answered what kind it is; only member disagreements are asked
    const c = mergeConflicts(trial, keepId, id).filter(x => !(quiet && x.key === 'kind'));
    let ch: MergeChoices = {};
    if (c.length) {
      const r = await choiceDialog({
        title: `Merge ${keep.name}`,
        message: `The two ${keep.name} elements disagree on ${plural(c.length, 'point')}. Pick what the merged one keeps; everything else is combined.`,
        picks: { a: 'Keep', b: 'Other', rows: c.map(x => ({ key: x.key, label: x.label, a: x.a, b: x.b })) },
        choices: [{ id: 'merge', label: 'Merge', primary: true }],
      });
      if (!r || r.id === 'cancel') return false;
      ch = r.picks;
    }
    picks.push(ch);
    mergeElements(trial, keepId, id, ch);
  }
  session.changeOpenProject(p => dropIds.forEach((id, i) => mergeElements(p, keepId, id, picks[i])));
  const b = boxOf(keepId);
  if (b) selectBox(b.id);
  syncDupBar();
  toast(quiet ? `Now the same ${keep.name} everywhere` : `Merged into one ${keep.name} (Ctrl+Z undoes it)`);
  return true;
}

/** the element to keep from a group of duplicates: the one on most diagrams, then the one with most members */
function keeper(p: Project, g: Element[]): Element {
  return [...g].sort((a, b) => elementUsage(p, b.id).length - elementUsage(p, a.id).length || (b.attrs.length + b.methods.length) - (a.attrs.length + a.methods.length))[0];
}

/** the duplicate warning in the inspector's box: merge this element with the other one of its name */
export async function mergeDuplicate(nodeId: string): Promise<void> {
  session.commitNow();
  const n = nodeById(nodeId), p = project(), e = elOf(n?.elementId);
  if (!e) return;
  const group = p.elements.filter(x => x.id !== e.id && x.name.trim() === e.name.trim() && familyOf(x.kind) === familyOf(e.kind) && (x.package || '') === (e.package || ''));
  if (!group.length) return;
  const ok = await confirmDialog({ title: `Merge ${e.name}`, message: `Make the ${plural(group.length + 1, 'element')} named ${e.name} one element?`, detail: `Members are combined, relations and positions are kept. ${listNames([e, ...group].map(x => whereText(p, x.id)))}.`, ok: 'Merge…' });
  if (ok) await mergeFlow(e.id, group.map(x => x.id));
}

/* ---------- the warning when a project with duplicates opens ---------- */

export function syncDupBar(): void {
  const bar = document.getElementById('dupBar');
  if (!bar) return;
  const groups = findDuplicates(project());
  bar.hidden = !groups.length || dismissed.has(project().id);
  if (groups.length) $('#dupText').textContent = `${groups.length === 1 ? 'One name is' : groups.length + ' names are'} used by more than one element: ${listNames(groups.slice(0, 4).map(g => `${g[0].name} (${g.length})`))}${groups.length > 4 ? '…' : ''}. A change to one does not show on the other.`;
}
const dismissed = new Set<string>();
async function mergeAll(): Promise<void> {
  session.commitNow();
  const groups = findDuplicates(project());
  let done = 0;
  for (const g of groups) {
    const p = project(), k = keeper(p, g);
    const r = await choiceDialog({
      title: `Merge ${k.name}`,
      message: `${plural(g.length, 'element')} are named ${k.name}: ${listNames(g.map(x => whereText(p, x.id)))}. Merge them into one?`,
      detail: 'Members are combined, relations and positions are kept, and you choose where they disagree. Ctrl+Z undoes it.',
      choices: [{ id: 'merge', label: 'Merge', primary: true }, { id: 'skip', label: 'Skip' }],
    });
    if (!r || r.id === 'cancel') break;
    if (r.id === 'skip') continue;
    if (await mergeFlow(k.id, g.filter(x => x !== k).map(x => x.id))) done++;
  }
  if (done) toast(`Merged ${plural(done, 'name')}`);
  syncDupBar();
}
export function initLinking(): void {
  $('#dupMerge').onclick = () => void mergeAll();
  $('#dupDismiss').onclick = () => { dismissed.add(project().id); syncDupBar(); };
  $('#detailsBar').addEventListener('click', ev => {
    const b = (ev.target as HTMLElement).closest<HTMLElement>("[data-from]");
    if (b) void session.followLink(b.dataset.from!, b.dataset.el || b.dataset.part);
  });
}

/* ---------- the box menu ---------- */

export function boxMenu(nodeId: string, at: At): void {
  const n = nodeById(nodeId);
  if (!isModelBox(n) || S.inst) return;
  session.commitNow();
  const p = project(), e = elOf(n.elementId), c = e ? linkCounts(p, e.id, doc().id) : null;
  const w = kindWord(n.kind);
  showMenu(at, `<div class="mh">${esc(n.name || 'Box')}</div>
    <button class="mi" data-a="rename">Rename</button>
    <button class="mi" data-a="dupnew">Duplicate as a new ${w}…</button>
    <button class="mi" data-a="showin">Show in another diagram…</button>
    ${c?.text ? `<button class="mi" data-a="goto">Go to…<small>${esc(c.text)}</small></button>` : ''}
    <div class="msep"></div>
    <button class="mi" data-a="remove">Remove from this diagram<small>keeps it in the project</small></button>
    <button class="mi danger" data-a="delete"><span>Delete from project…</span></button>`, a => {
    closeMenus();
    if (a === 'rename') { selectBox(nodeId); hooks.buildInspector(true); }
    else if (a === 'dupnew') void duplicateAsNew(nodeId);
    else if (a === 'showin' && e) showInMenu(e.id, at);
    else if (a === 'goto') gotoMenu(nodeId, at);
    else if (a === 'remove') { selectBox(nodeId); deleteSelection(); toast(`${n.name || 'The box'} removed from this diagram; it is still in the project`); }
    else if (a === 'delete' && e) void deleteFromProject(e.id);
  });
}

async function duplicateAsNew(nodeId: string): Promise<void> {
  const n = nodeById(nodeId);
  if (!n) return;
  session.commitNow();
  const p = project(), taken = p.elements.filter(x => familyOf(x.kind) === familyOf(n.kind) && (x.package || '') === (n.package || '')).map(x => x.name.trim());
  const r = await choiceDialog({
    title: `Duplicate ${n.name}`,
    message: `The copy is a new ${kindWord(n.kind)} with the same members. A change to one does not show on the other.`,
    input: { label: 'Name of the copy', value: uniqueName(p, (n.name || 'NewClass') + 'Copy', n.kind, n.package), required: taken },
    choices: [{ id: 'ok', label: 'Duplicate', primary: true }],
  });
  const m = nodeById(nodeId);
  if (!r || r.id === 'cancel' || !m) return;
  pushUndo();
  const copy: RNode = { ...structuredClone(m), id: uid(), name: r.value, x: m.x + 30, y: m.y + 30 };
  delete copy.elementId; delete copy.linkTo;
  doc().nodes.push(copy);
  S.selN = new Set([copy.id]); S.selE.clear(); S.selG.clear();
  changed(); hooks.buildInspector();
}

async function deleteFromProject(elementId: string): Promise<void> {
  session.commitNow();
  const p = project(), e = elOf(elementId);
  if (!e) return;
  const on = elementUsage(p, elementId), rels = p.relations.filter(r => r.from === elementId || r.to === elementId).length;
  const ok = await confirmDialog({
    title: `Delete ${e.name} from the project`,
    message: `Delete ${e.name} everywhere? It is removed from ${on.length ? listNames(on.map(u => `“${u.name}”`)) : 'the project'}${rels ? `, with its ${plural(rels, 'relationship')}` : ''}.`,
    detail: 'Ctrl+Z undoes it. To take it off this diagram only, use “Remove from this diagram”.',
    ok: 'Delete', danger: true,
  });
  if (!ok) return;
  session.changeOpenProject(pr => {
    const relIds = new Set(pr.relations.filter(r => r.from === elementId || r.to === elementId).map(r => r.id));
    pr.relations = pr.relations.filter(r => !relIds.has(r.id));
    pr.elements = pr.elements.filter(x => x.id !== elementId);
    for (const d of pr.diagrams) {
      const gone = new Set(d.nodes.filter(n => n.elementId === elementId).map(n => n.id));
      d.nodes = d.nodes.filter(n => !gone.has(n.id));
      d.edges = d.edges.filter(x => !relIds.has(x.relationId));
      d.noteLinks = d.noteLinks.filter(x => !gone.has(x.from) && !gone.has(x.to));
      d.links = d.links.filter(x => !gone.has(x.from) && !gone.has(x.to));
      if (d.startHere && gone.has(d.startHere)) delete d.startHere;
      for (const s of d.scenarios || []) s.steps = s.steps.filter(st => !gone.has(st.ref));
      // a sequence participant keeps its messages: it becomes a participant from outside the model
      for (const x of d.participants) if (x.kind === 'element' && x.ref === elementId) { x.kind = 'external'; x.ref = null; x.name = e.name; }
    }
  });
  toast(`${e.name} deleted from the project (Ctrl+Z undoes it)`);
}

/* ---------- showing an element on another diagram ---------- */

export function showInMenu(elementId: string, at: At): void {
  const p = project(), e = elOf(elementId);
  if (!e) return;
  const type = diagramTypeFor(e.kind), shows = new Set(elementUsage(p, elementId).map(u => u.diagramId));
  const ds = p.diagrams.filter(d => d.type === type && d.id !== doc().id).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
  showMenu(at, `<div class="mh">Show ${esc(e.name)} in</div>
    ${ds.map(d => `<button class="mi${shows.has(d.id) ? ' on' : ''}" data-a="${shows.has(d.id) ? 'go:' : 'to:'}${esc(d.id)}"><span class="nm">${esc(d.name)}</span>${shows.has(d.id) ? '<small>already there</small>' : ''}</button>`).join('')}
    ${ds.length ? '<div class="msep"></div>' : ''}
    <button class="mi" data-a="new">New ${type === 'class' ? 'class' : 'architecture'} diagram…</button>`, a => {
    closeMenus();
    if (a.startsWith('go:')) void session.followLink(a.slice(3), elementId);
    else if (a.startsWith('to:')) showIn(elementId, a.slice(3));
    else void showInNew(elementId);
  });
}

async function showInNew(elementId: string): Promise<void> {
  const e = elOf(elementId);
  if (!e) return;
  const r = await choiceDialog({
    title: 'New diagram',
    message: `A new ${diagramTypeFor(e.kind) === 'class' ? 'class' : 'architecture'} diagram that shows ${e.name}, with its relations to what you add there later.`,
    input: { label: 'Diagram name', value: e.name },
    choices: [{ id: 'ok', label: 'Create', primary: true }],
  });
  if (!r || r.id === 'cancel') return;
  showIn(elementId, null, r.value);
}

/**
 * Puts a box for the element on another diagram (to the right of what is there), with the relations
 * to the elements that diagram already shows. One undo step; the open diagram stays open.
 */
export function showIn(elementId: string, diagramId: string | null, newName?: string): void {
  const e = elOf(elementId);
  if (!e) return;
  let name = '', added = 0;
  session.changeOpenProject(p => {
    let d = diagramId ? p.diagrams.find(x => x.id === diagramId) : undefined;
    if (!d) {
      d = blankDiagram(uid(), newName || e.name);
      d.type = diagramTypeFor(e.kind);
      d.folderId = p.diagrams.find(x => x.id === doc().id)?.folderId ?? null;
      p.diagrams.push(d);
    }
    name = d.name;
    if (d.nodes.some(n => !n.role && n.elementId === elementId)) return;
    const geom = computeGeom(toDoc(p, d));
    let x = 0, y = 0;
    if (geom.size) { const bs = [...geom.values()]; x = Math.max(...bs.map(b => b.x + b.w)) + 60; y = Math.min(...bs.map(b => b.y)); }
    const nid = uid();
    const here = new Map(d.nodes.filter(n => !n.role).map(n => [n.elementId, n.id]));
    d.nodes.push({ id: nid, elementId, x: Math.round(x / 10) * 10, y: Math.round(y / 10) * 10 });
    for (const r of relationsWith(p, elementId, new Set(here.keys()))) {
      if (d.edges.some(x2 => x2.relationId === r.id)) continue;
      d.edges.push({ id: uid(), relationId: r.id }); added++;
    }
    d.updated = Date.now();
  });
  toast(`${e.name} is now also on “${name}”${added ? `, with ${plural(added, 'relationship')}` : ''}`);
}

/* ---------- the go-to list ---------- */

interface Target { label: string; small?: string; run: () => void }

/** where a related element can be opened: here, on one diagram, on several (pick), or on none (offer to show it) */
function relatedTarget(it: RelatedItem, at: At): () => void {
  return () => {
    if (it.diagramId) { void session.followLink(it.diagramId, it.nodeId); return; }
    const here = boxOf(it.elementId);
    if (here) { selectBox(here.id); centerOn(here.id); return; }
    const on = alsoOn(project(), it.elementId, doc().id);
    if (on.length === 1) { void session.followLink(on[0].diagramId, it.elementId); return; }
    if (on.length > 1) {
      showMenu(at, `<div class="mh">${esc(it.name)} is on</div>${on.map(u => `<button class="mi" data-a="${esc(u.diagramId)}"><span class="nm">${esc(u.name)}</span></button>`).join('')}`,
        a => { closeMenus(); void session.followLink(a, it.elementId); });
      return;
    }
    const e = elOf(it.elementId), fits = e && diagramTypeFor(e.kind) === (doc().type || 'class');
    showMenu(at, `<div class="mh">${esc(it.name)} is on no diagram</div>
      ${fits ? '<button class="mi" data-a="here">Show in this diagram</button>' : ''}
      <button class="mi" data-a="other">Show in another diagram…</button>`, a => {
      closeMenus();
      if (a === 'here') placeElement(it.elementId); else showInMenu(it.elementId, at);
    });
  };
}

export function gotoMenu(nodeId: string, at: At): void {
  const n = nodeById(nodeId);
  if (!n?.elementId) return;
  session.commitNow();
  const p = project(), id = n.elementId, c = linkCounts(p, id, doc().id);
  const also = alsoOn(p, id, doc().id), groups = relatedGroups(p, id);
  const targets: Target[] = [];
  let html = `<div class="mh">Go to · ${esc(c.text || 'nothing else')}</div>`;
  if (also.length) {
    html += '<div class="mh">Also on</div>';
    for (const u of also) { html += `<button class="mi" data-a="${targets.length}"><span class="nm">${esc(u.name)}</span><small>diagram</small></button>`; targets.push({ label: u.name, run: () => void session.followLink(u.diagramId, id) }); }
  }
  for (const g of groups) {
    html += `<div class="msep"></div><div class="mh">${esc(g.label)}</div>`;
    for (const it of g.items) {
      const where = it.detail || (boxOf(it.elementId) ? 'here' : (() => { const k = alsoOn(p, it.elementId, doc().id).length; return k ? plural(k, 'diagram') : 'on no diagram'; })());
      html += `<button class="mi" data-a="${targets.length}"><span class="nm">${esc(it.name)}</span><small>${esc(where)}</small></button>`;
      targets.push({ label: it.name, run: relatedTarget(it, at) });
    }
  }
  if (!targets.length) { toast('Not on any other diagram, and nothing is related to it yet'); return; }
  if (targets.length === 1 && also.length === 1) { targets[0].run(); return; }   // one place to go: go there
  showMenu(at, html, a => { closeMenus(); targets[+a]?.run(); });
}

/* ---------- "Details of: …" on a diagram that another diagram's box zooms into ---------- */

let detKey = '';
export function syncDetails(): void {
  const bar = document.getElementById('detailsBar');
  if (!bar || !S.doc) return;
  const p = project(), key = S.doc.id + '|' + p.updated + '|' + p.diagrams.length;
  if (key === detKey) return;
  detKey = key;
  const from = detailsOf(p, S.doc.id);
  bar.hidden = !from.length;
  bar.innerHTML = from.length ? '<span>Details of:</span>' + from.slice(0, 4).map(f => `<button class="detlink" data-from="${esc(f.diagramId)}"${f.elementId ? ` data-el="${esc(f.elementId)}"` : ` data-part="${esc(f.partId)}"`} title="Back to ${esc(f.diagramName)}">${esc(f.name)} <em>(${esc(f.diagramName)})</em></button>`).join('') : '';
}
export const resetDetails = (): void => { detKey = ''; };
