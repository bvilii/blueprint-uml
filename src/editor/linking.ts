import { computeGeom } from '../core/geometry';
import type { RNode } from '../core/doc';
import { esc } from '../core/vocab';
import { blankDiagram, toDoc } from '../model/convert';
import { uid } from '../model/ids';
import { linkElements, linkedPlaces, unlinkNode, type LinkKeep } from '../model/links';
import { isArchKind, type Diagram, type DiagramType, type Element, type Project } from '../model/types';
import { alsoOn, detailsOf, elementUsage, linkCounts, relatedGroups, relationsWith, type RelatedItem } from '../model/usage';
import { centerOn, deleteSelection, hooks, placeElement, render } from './canvas';
import { choiceDialog, confirmDialog } from './dialog';
import { I, closeMenus, showMenu } from './menus';
import { ICONS, TYPE_ICONS } from './icons';
import * as session from './session';
import { $, S, doc, nodeById, toast } from './state';

/*
 * Linking: a box has an element of its own, unless the user links it to a box of another diagram
 * (the Link button): linked boxes show one element, so a change shows on all of them. A class linked
 * to a thread diagram's object shares its name. A box's go-to pill lists where else it is and what
 * it is related to.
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

/** the box of the open diagram that shows an element (after a commit, so a new box has its element) */
const boxOf = (elementId: string) => doc().nodes.find(n => n.elementId === elementId);
function selectBox(id: string): void { S.selN = new Set([id]); S.selE.clear(); S.selG.clear(); render(); hooks.buildInspector(); }

export function initLinking(): void {
  $('#detailsBar').addEventListener('click', ev => {
    const b = (ev.target as HTMLElement).closest<HTMLElement>("[data-from]");
    if (b) void session.followLink(b.dataset.from!, b.dataset.el || b.dataset.part);
  });
}

/* ---------- the box menu ---------- */

export function boxMenu(nodeId: string, at: At): void {
  const n = nodeById(nodeId);
  if (!isModelBox(n)) return;
  session.commitNow();
  const p = project(), e = elOf(n.elementId), c = e ? linkCounts(p, e.id, doc().id) : null;
  showMenu(at, `<div class="mh">${esc(n.name || 'Box')}</div>
    <button class="mi" data-a="rename">Rename</button>
    <button class="mi" data-a="showin">Show in another diagram…</button>
    ${c?.text ? `<button class="mi" data-a="goto">Go to…<small>${esc(c.text)}</small></button>` : ''}
    <div class="msep"></div>
    <button class="mi" data-a="remove">Remove from this diagram<small>keeps it in the project</small></button>
    <button class="mi danger" data-a="delete"><span>Delete from project…</span></button>`, a => {
    closeMenus();
    if (a === 'rename') { selectBox(nodeId); hooks.buildInspector(true); }
    else if (a === 'showin' && e) showInMenu(e.id, at);
    else if (a === 'goto') gotoMenu(nodeId, at);
    else if (a === 'remove') { selectBox(nodeId); deleteSelection(); toast(`${n.name || 'The box'} removed from this diagram; it is still in the project`); }
    else if (a === 'delete' && e) void deleteFromProject(e.id);
  });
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
      if (d.startHere && gone.has(d.startHere)) delete d.startHere;
      for (const s of d.scenarios || []) s.steps = s.steps.filter(st => !gone.has(st.ref));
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
    if (d.nodes.some(n => n.elementId === elementId)) return;
    const geom = computeGeom(toDoc(p, d));
    let x = 0, y = 0;
    if (geom.size) { const bs = [...geom.values()]; x = Math.max(...bs.map(b => b.x + b.w)) + 60; y = Math.min(...bs.map(b => b.y)); }
    const nid = uid();
    const here = new Map(d.nodes.map(n => [n.elementId, n.id]));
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

/* ---------- the Link button ---------- */

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
/** the diagrams a box can be linked into: class and thread diagrams for a class, architecture diagrams for an architecture box */
const linkTypes = (kind: string): DiagramType[] => (isArchKind(kind) ? ['architecture'] : ['class', 'threads']);
const typeWord = (t?: DiagramType) => (t === 'threads' ? 'thread diagram' : t === 'architecture' ? 'architecture' : 'class diagram');

interface Pick { elementId: string; name: string; small: string }
/** what a box can be linked with on diagram `d`: its boxes (or thread objects) whose element this diagram does not show yet */
function pickable(p: Project, d: Diagram, kind: string): Pick[] {
  const here = new Set(doc().nodes.map(n => n.elementId).filter(Boolean)), out = new Map<string, Pick>();
  const els = new Map(p.elements.map(e => [e.id, e]));
  if (d.type === 'threads') {
    if (isArchKind(kind)) return [];
    for (const o of d.tree?.objects || []) {
      const e = els.get(o.elementId);
      if (e && !here.has(e.id) && !out.has(e.id)) out.set(e.id, { elementId: e.id, name: e.name || '(unnamed)', small: 'object' });
    }
  } else for (const n of d.nodes) {
    const e = els.get(n.elementId);
    if (e && !here.has(e.id) && !out.has(e.id) && isArchKind(e.kind) === isArchKind(kind)) out.set(e.id, { elementId: e.id, name: e.name || '(unnamed)', small: kindWord(e.kind) });
  }
  return [...out.values()].sort(byName);
}

/** the Link button of a box: off → pick a diagram, then the box to link with; on → unlink this box */
export function linkButton(nodeId: string, _btn: HTMLElement): void {
  const n = nodeById(nodeId);
  if (!isModelBox(n) || !n.elementId) return;
  session.commitNow();
  if (linkedPlaces(project(), n.elementId, doc().id).length) { void unlink(nodeId); return; }
  linkPicker(nodeId);
}

/** folders the user opened in the link picker (kept while the app runs) */
const openFolders = new Set<string>();

/**
 * The link picker: a dialog near the top of the screen. First the project's folders (closed until
 * clicked) with the diagrams the box can be linked into, then the chosen diagram's boxes, with a filter.
 */
function linkPicker(nodeId: string): void {
  const n = nodeById(nodeId), p = project();
  if (!n) return;
  const types = linkTypes(n.kind), folderIds = new Set(p.folders.map(f => f.id)), name = n.name || 'this box';
  const fits = (d: Diagram) => d.id !== doc().id && types.includes(d.type || 'class') && pickable(p, d, n.kind).length > 0;
  const folderOf = (d: Diagram) => (d.folderId && folderIds.has(d.folderId) ? d.folderId : null);
  const has = new Map<string | null, boolean>();
  const any = (parent: string | null): boolean => {
    if (has.has(parent)) return has.get(parent)!;
    const v = p.diagrams.some(d => folderOf(d) === parent && fits(d)) || p.folders.some(f => (f.parentId ?? null) === parent && any(f.id));
    has.set(parent, v); return v;
  };
  if (!any(null)) { toast(`No other ${isArchKind(n.kind) ? 'architecture diagram' : 'class or thread diagram'} has anything to link ${name} with`); return; }

  const el = (tag: string, cls?: string, text?: string) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const modal = el('div', 'modal confirm linkpick-modal'), sheet = el('div', 'sheet small linkpick');
  sheet.setAttribute('role', 'dialog'); sheet.setAttribute('aria-modal', 'true'); sheet.setAttribute('aria-labelledby', 'linkTitle');
  const head = el('header'), h = el('h2', '', `Link ${name} with…`); h.id = 'linkTitle'; head.append(h);
  const body = el('div', 'sbody');
  const foot = el('footer'), cancel = el('button', 'btn', 'Cancel') as HTMLButtonElement; foot.append(cancel);
  sheet.append(head, body, foot); modal.append(sheet);
  const before = document.activeElement as HTMLElement | null;
  const done = () => { modal.remove(); window.removeEventListener('keydown', onKey, true); before?.focus?.(); };
  let onEnter: (() => void) | null = null;   // Enter in the search field picks the first box shown
  const onKey = (ev: KeyboardEvent) => {
    if (ev.key === 'Escape') { ev.preventDefault(); ev.stopImmediatePropagation(); done(); return; }
    if (ev.key === 'Enter' && onEnter && (ev.target as HTMLElement).tagName === 'INPUT') { ev.preventDefault(); ev.stopImmediatePropagation(); onEnter(); return; }
    if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
      const items = [...body.querySelectorAll<HTMLElement>('.mi:not([hidden])')], i = items.indexOf(document.activeElement as HTMLElement);
      ev.preventDefault(); items[(i + (ev.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
    }
    ev.stopImmediatePropagation();
  };
  const item = (label: string, small: string, icon: string, depth: number) => {
    const b = el('button', 'mi') as HTMLButtonElement; b.type = 'button'; b.style.paddingLeft = (10 + depth * 18) + 'px';
    b.innerHTML = icon; b.append(el('span', 'nm', label)); if (small) b.append(el('small', '', small)); return b;
  };

  const showTree = (focusId?: string) => {
    h.textContent = `Link ${name} with…`; onEnter = null;
    body.replaceChildren(el('p', 'muted', 'Pick a diagram, then the box on it.'));
    const list = el('div', 'lp-list'); body.append(list);
    const walk = (parent: string | null, depth: number) => {
      for (const f of p.folders.filter(f => (f.parentId ?? null) === parent && any(f.id)).sort(byName)) {
        const open = openFolders.has(f.id), b = item(f.name, '', `<span class="tw">${ICONS.chevron}</span>${I.open}`, depth);
        b.classList.add('lp-folder'); b.setAttribute('aria-expanded', String(open)); b.dataset.id = f.id;
        b.onclick = () => { if (open) openFolders.delete(f.id); else openFolders.add(f.id); showTree(f.id); };
        list.append(b);
        if (open) walk(f.id, depth + 1);
      }
      for (const d of p.diagrams.filter(d => folderOf(d) === parent && fits(d)).sort(byName)) {
        const b = item(d.name, typeWord(d.type), `<span class="tw"></span>${TYPE_ICONS[d.type || 'class']}`, depth);
        b.dataset.id = d.id; b.onclick = () => showBoxes(d); list.append(b);
      }
    };
    walk(null, 0);
    (list.querySelector<HTMLElement>(`[data-id="${CSS.escape(focusId || '')}"]`) || list.querySelector<HTMLElement>('.mi'))?.focus({ preventScroll: true });
  };

  const showBoxes = (d: Diagram) => {
    h.textContent = `Link ${name} with a box on “${d.name}”`;
    const back = el('button', 'btn ghost lp-back', '‹ All diagrams') as HTMLButtonElement; back.type = 'button'; back.onclick = () => showTree(d.id);
    const filter = el('input', 'in') as HTMLInputElement; filter.placeholder = 'Search by name…'; filter.spellcheck = false; filter.setAttribute('aria-label', 'Search by name');
    const list = el('div', 'lp-list'), none = el('p', 'muted', 'Nothing by that name.'); none.hidden = true;
    const choose = (id: string) => { done(); void link(nodeId, d.id, id); };
    for (const x of pickable(p, d, n.kind)) {
      const b = item(x.name, x.small, '', 0); b.dataset.name = x.name.toLowerCase(); b.onclick = () => choose(x.elementId); b.dataset.id = x.elementId; list.append(b);
    }
    filter.addEventListener('input', () => {
      const q = filter.value.trim().toLowerCase(); let shown = 0;
      list.querySelectorAll<HTMLElement>('.mi').forEach(b => { b.hidden = !!q && !b.dataset.name!.includes(q); if (!b.hidden) shown++; });
      none.hidden = shown > 0;
    });
    onEnter = () => { const b = list.querySelector<HTMLElement>('.mi:not([hidden])'); if (b) choose(b.dataset.id!); };
    body.replaceChildren(back, filter, list, none);
    filter.focus();
  };

  cancel.onclick = done;
  modal.addEventListener('pointerdown', ev => { if (ev.target === modal) done(); });
  window.addEventListener('keydown', onKey, true);
  document.body.append(modal);
  showTree();
}

const sameContent = (a: Element, b: Element) => a.kind === b.kind && a.name === b.name && JSON.stringify([a.attrs, a.methods, a.tech || '', a.description || '', a.icon || null]) === JSON.stringify([b.attrs, b.methods, b.tech || '', b.description || '', b.icon || null]);

/** links the box with element `toId` of diagram `diagramId`, asking first whose content stays when they differ */
async function link(nodeId: string, diagramId: string, toId: string): Promise<void> {
  session.commitNow();
  const n = nodeById(nodeId), p = project(), a = elOf(n?.elementId), b = elOf(toId), d = p.diagrams.find(x => x.id === diagramId);
  if (!n || !a || !b || !d) return;
  // a thread object that no class diagram shows shares only its name: the box keeps its members
  const nameOnly = d.type === 'threads' && !p.diagrams.some(x => x.type !== 'threads' && x.nodes.some(y => y.elementId === toId));
  let keep: LinkKeep = 'that';
  if (nameOnly ? a.name !== b.name : !sameContent(a, b)) {
    const r = await choiceDialog({
      title: `Link ${a.name || 'this box'} with ${b.name || 'that one'}`,
      message: nameOnly
        ? `The two have different names. Which name do they both take?`
        : `The two are different. Linked, they are one ${kindWord(b.kind)}: a change to one shows on the other. Which one's content do they keep?`,
      choices: [
        { id: 'that', label: nameOnly ? `${b.name || '(unnamed)'} (from “${d.name}”)` : `The one on “${d.name}”`, primary: true },
        { id: 'this', label: nameOnly ? `${a.name || '(unnamed)'} (this box)` : 'This box' },
      ],
    });
    if (!r || r.id === 'cancel') return;
    keep = r.id as LinkKeep;
  }
  const here = doc().id;
  session.changeOpenProject(pr => linkElements(pr, here, a.id, b.id, keep, nameOnly));
  const box = boxOf(b.id);
  if (box) selectBox(box.id);
  toast(nameOnly ? `${elOf(b.id)?.name || 'The class'} is linked with the object on “${d.name}”: the name is shared` : `Linked with “${d.name}”: a change shows on both (Ctrl+Z undoes it)`);
}

async function unlink(nodeId: string): Promise<void> {
  const n = nodeById(nodeId), p = project(), e = elOf(n?.elementId);
  if (!n || !e) return;
  const on = linkedPlaces(p, e.id, doc().id);
  const ok = await confirmDialog({
    title: `Unlink ${e.name || 'this box'}`,
    message: `Make this box independent? It keeps what it has now, and a change to it no longer shows on ${listNames(on.map(x => `“${x.name}”`))}.`,
    ok: 'Unlink',
  });
  if (!ok) return;
  const here = doc().id;
  session.changeOpenProject(pr => unlinkNode(pr, here, nodeId));
  selectBox(nodeId);
  toast(`${e.name || 'The box'} is independent now (Ctrl+Z undoes it)`);
}
