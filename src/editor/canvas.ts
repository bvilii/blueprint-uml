import type { RNode } from '../core/doc';
import { bbox, computeGeom, contents, GTAB, nodeGeom, visibleGroups } from '../core/geometry';
import { diagramBox, renderWorld, type BoxLinks, type RenderCtx } from '../core/render';
import { uid } from '../model/ids';
import { EDGE_TYPES_FOR, GCOLORS, NODE_KINDS_FOR, clamp } from '../core/vocab';
import { isArchKind } from '../model/types';
import { elementUsage, leadsElsewhere, linkCounts, relationsWith } from '../model/usage';
import { freshDefaultName, nameKey, uniqueName } from '../model/merge';
import { $, S, doc, refs, nodeById, edgeById, groupById, clearSel, toast } from './state';
import type { EdgeType } from '../core/doc';
import type { RGroup, REdge } from '../core/doc';
import { stepFocus } from '../core/scenario';

/* Drawing, view, history and the basic editing operations, ported from the single-file version. */

// hooks other modules plug in (avoids import cycles at start-up)
export const hooks = {
  buildInspector: (_focus?: boolean): void => {},
  scheduleSave: (): void => {},
  updateRouteBtn: (): void => {},
  updateEdgeBtn: (): void => {},
  updateGroupToggle: (): void => {},
  persistView: (): void => {},
  /** the project's classes, for picking the class of a step or shared object */
  elements: (): { id: string; name: string }[] => [],
  /** every element (classes and architecture boxes) and the thread types, for sequence participants */
  allElements: (): { id: string; name: string; kind: string }[] => [],
  threads: (): { id: string; name: string; color: string }[] => [],
  seqInspector: (): void => {},
  treeInspector: (): void => {},
  /** Phase 5: the project's model, for placing existing elements, "appears on" lists and links */
  project: (): import('../model/types').Project | null => null,
  openLink: (_diagramId: string, _elementId?: string): void => {},
  /** after every redraw: the start-tree panel, the player and the legend follow the diagram */
  afterRender: (): void => {},
  /** project-level undo: the whole project (after a commit) and putting one back */
  projectSnap: (): string => '',
  restoreProject: (_s: string): void => {},
  /** linking: a box's menu (right-click or ⋯), its go-to list, a committed rename, merging a duplicate */
  boxMenu: (_nodeId: string, _at: HTMLElement | { x: number; y: number }): void => {},
  gotoMenu: (_nodeId: string, _at: HTMLElement | { x: number; y: number }): void => {},
  nameCommitted: (_nodeId: string, _before: string): void => {},
  mergeDuplicate: (_nodeId: string): void => {},
};

/**
 * What is drawn at full strength: the scenario player's current step, or else, in a thread diagram,
 * the one selected lane and everything connected to it (focus mode).
 */
export function currentFocus(): { focus: Set<string> | null; hl: Set<string> | null } {
  const d = doc();
  if (S.play) {
    const st = d.scenarios?.find(s => s.id === S.play!.id)?.steps[S.play.step];
    if (st) return stepFocus(d, st.ref);
  }
  return { focus: null, hl: null };
}

/* ---------- render ---------- */
let rafId = 0;
export function render(): void { if (!rafId) rafId = requestAnimationFrame(() => { rafId = 0; renderNow(); }); }
export function renderNow(): void {
  const d = doc();
  const isNoteEdge = (e: { from: string; to: string }) => nodeById(e.from)?.kind === 'note' || nodeById(e.to)?.kind === 'note';
  // anything attached to a note is a note link; older diagrams may have used another type
  d.edges.forEach(e => { if (isNoteEdge(e)) { if (e.type !== 'note') e.type = 'note'; } else if (e.type === 'note') e.type = plainLine(); });
  S.geom = computeGeom(d);
  const { focus, hl } = currentFocus();
  const links = boxLinks();
  linkSig = sigOf(links);
  const ctx: RenderCtx = { doc: d, geom: S.geom, interactive: true, selN: S.selN, selE: S.selE, selG: S.selG, k: S.view.k, edgeRaw: S.edgeRaw, selSeq: S.seqSel, focus, hl, links };
  refs.world.innerHTML = renderWorld(ctx);
  S.ends = ctx.ends!;
  applyView();
  hooks.afterRender();
  $('#empty').hidden = d.nodes.length > 0 || visibleGroups(d).length > 0 || !!d.seq?.participants.length || !!d.tree?.calls.length;
  hooks.updateGroupToggle();
  ($('#undoBtn') as HTMLButtonElement).disabled = !S.undo.length;
  ($('#redoBtn') as HTMLButtonElement).disabled = !S.redo.length;
}
/* ---------- linking marks (go-to pill, ⧉, duplicate name) ---------- */
let linkSig = '';
const sigOf = (m: Map<string, BoxLinks>) => [...m].map(([id, l]) => id + ':' + l.text + (l.shared ? 's' : '') + (l.dup ? 'd' : '')).join('|');
/** per class or architecture box: where else its element is, from the project as last written */
export function boxLinks(): Map<string, BoxLinks> {
  const d = doc(), p = hooks.project(), out = new Map<string, BoxLinks>();
  if (!p || (d.type !== 'class' && d.type !== 'architecture')) return out;
  const keys = new Map<string, Set<string>>();
  for (const n of d.nodes) if (n.elementId && n.name?.trim()) { const k = nameKey({ kind: n.kind, name: n.name, package: n.package }); keys.set(k, (keys.get(k) || new Set()).add(n.elementId)); }
  for (const e of p.elements) { if (!e.name.trim() || d.nodes.some(n => n.elementId === e.id)) continue; const k = nameKey(e); if (keys.has(k)) keys.get(k)!.add(e.id); }
  for (const n of d.nodes) {
    if (!n.elementId || n.kind === 'note' || n.kind === 'state' || n.kind === 'initial' || n.kind === 'final') continue;
    const c = linkCounts(p, n.elementId, d.id);
    const shared = elementUsage(p, n.elementId).some(u => u.diagramId !== d.id);
    const dup = !!n.name?.trim() && (keys.get(nameKey({ kind: n.kind, name: n.name, package: n.package }))?.size || 0) > 1;
    // the pill shows only where it leads somewhere else: a diagram where every neighbour is already in view looks as before
    const text = leadsElsewhere(p, n.elementId, d.id) ? c.text : '';
    if (text || shared || dup) out.set(n.id, { text, shared, dup });
  }
  return out;
}
/** after the open diagram was written into the project: redraw only if a box's marks changed */
export function refreshLinks(): void { if (S.doc && sigOf(boxLinks()) !== linkSig) render(); }

export function applyView(): void {
  const { x, y, k } = S.view;
  refs.world.setAttribute('transform', `translate(${x},${y}) scale(${k})`);
  refs.overlay.setAttribute('transform', `translate(${x},${y}) scale(${k})`);
  $('#dots').setAttribute('patternTransform', `translate(${x},${y}) scale(${k})`);
  $('#zoomPct').textContent = Math.round(k * 100) + '%';
}

/* ---------- history ---------- */
export const snap = (): string => { const d = doc(); return JSON.stringify({ nodes: d.nodes, edges: d.edges, groups: d.groups || [], routing: d.routing, seq: d.seq, summary: d.summary ?? null, startHere: d.startHere ?? null, scenarios: d.scenarios ?? null, tree: d.tree ?? null }); };
export function pushUndo(s?: string): void { S.undo.push(s || snap()); if (S.undo.length > 150) S.undo.shift(); S.redo = []; }
function restore(s: string): void { const o = JSON.parse(s), d = doc(); d.nodes = o.nodes; d.edges = o.edges; d.groups = o.groups || []; d.routing = o.routing || d.routing; if (o.seq) d.seq = o.seq;
  if (o.tree) d.tree = o.tree;
  for (const k of ['summary', 'startHere', 'scenarios'] as const) { if (o[k] == null) delete d[k]; else (d as unknown as Record<string, unknown>)[k] = o[k]; }
}
/** an undo step for a change that reaches beyond the open diagram (merging, showing a box on another diagram, deleting from the project) */
export function pushProjectUndo(): void { pushUndo('P:' + hooks.projectSnap()); }
const isProjectSnap = (s: string) => s.startsWith('P:');
function step(from: string[], to: string[]): void {
  const s = from.pop()!;
  to.push(isProjectSnap(s) ? 'P:' + hooks.projectSnap() : snap());
  if (isProjectSnap(s)) hooks.restoreProject(s.slice(2)); else restore(s);
  pruneSel(); changed(); hooks.buildInspector();
}
export function undo(): void { if (S.undo.length) step(S.undo, S.redo); }
export function redo(): void { if (S.redo.length) step(S.redo, S.undo); }
function pruneSel(): void {
  S.selN = new Set([...S.selN].filter(id => nodeById(id)));
  S.selE = new Set([...S.selE].filter(id => edgeById(id)));
  S.selG = new Set([...S.selG].filter(id => groupById(id)));
}
export function changed(): void {
  const d = doc();
  delete d.sample;
  d.updated = Date.now();
  render();
  hooks.scheduleSave();
  hooks.updateRouteBtn();
}
/* one-shot undo snapshot per edit session (text fields, drags) */
let editSnap: string | null = null;
export const beginEdit = (): void => { editSnap = snap(); };
export const touchEdit = (): void => { if (editSnap) { pushUndo(editSnap); editSnap = null; } };

/* ---------- view ---------- */
export function toWorld(cx: number, cy: number): [number, number] { const r = refs.svg.getBoundingClientRect(); return [(cx - r.left - S.view.x) / S.view.k, (cy - r.top - S.view.y) / S.view.k]; }
export function centerWorld(): [number, number] { const r = refs.svg.getBoundingClientRect(); return toWorld(r.left + r.width / 2, r.top + r.height / 2); }
export function zoomAt(cx: number, cy: number, f: number): void {
  const r = refs.svg.getBoundingClientRect(), sx = cx - r.left, sy = cy - r.top, v = S.view;
  const k = clamp(v.k * f, 0.15, 3);
  v.x = sx - (sx - v.x) * (k / v.k); v.y = sy - (sy - v.y) * (k / v.k); v.k = k;
  applyView(); hooks.persistView();
}
export function zoomCenter(f: number): void { const r = refs.svg.getBoundingClientRect(); zoomAt(r.left + r.width / 2, r.top + r.height / 2, f); }
export function fitView(): void {
  const d = doc();
  S.geom = computeGeom(d);
  const r = refs.svg.getBoundingClientRect(), b = diagramBox(d, S.geom), v = S.view;
  if (!b) { v.x = r.width / 2; v.y = r.height / 2; v.k = 1; applyView(); return; }
  const inspW = !refs.insp.hidden && r.width > 640 ? 320 : 0;
  const pad = 56, W = r.width - inspW - pad * 2, H = r.height - pad * 2;
  const k = clamp(Math.min(W / (b.x2 - b.x1 + 40), H / (b.y2 - b.y1 + 60)), 0.2, 1);
  v.k = k;
  v.x = pad + (W - (b.x2 - b.x1) * k) / 2 - b.x1 * k;
  v.y = pad + (H - (b.y2 - b.y1) * k) / 2 - b.y1 * k;
  applyView(); hooks.persistView();
}

/* ---------- editing ops ---------- */
/** a new box's default name, numbered so that it is a new element and not another view of one (NewClass2…) */
function newName(base: string, kind: string): string {
  const p = hooks.project();
  return p ? freshDefaultName(p, base, kind, doc().nodes.filter(o => o.name).map(o => o.name!)) : base;
}
export function addNode(kind: RNode['kind'], at?: [number, number]): RNode | null {
  if (doc().type === 'sequence') { seqAdd(kind as string); return null; }
  if (doc().type === 'threads') { treeHooks.add(kind as string); return null; }
  pushUndo();
  const p = at || centerWorld();
  const names: Record<string, string> = {
    class: 'NewClass', interface: 'NewInterface', abstract: 'AbstractClass', enum: 'NewEnum', record: 'NewRecord',
    component: 'Component', container: 'Service', database: 'Database', external: 'External system', person: 'User', machine: 'Server', system: 'My system', queue: 'Queue',
  };
  const n: RNode = kind === 'note' ? { id: uid(), kind, text: 'Note', w: 180, x: 0, y: 0 } :
    kind === 'state' || kind === 'initial' || kind === 'final' ? { id: uid(), kind, name: kind === 'state' ? 'State' : '', x: 0, y: 0 } :
    isArchKind(kind) ? { id: uid(), kind, name: newName(names[kind], kind), tech: '', description: '', x: 0, y: 0 } :
    { id: uid(), kind, name: newName(names[kind], kind), attrs: kind === 'enum' ? ['FIRST', 'SECOND'] : kind === 'record' ? ['- id: long'] : [], methods: [], x: 0, y: 0 };
  const g = nodeGeom(n);
  let x = Math.round((p[0] - g.w / 2) / 10) * 10, y = Math.round((p[1] - g.h / 2) / 10) * 10;
  if (!at) while (doc().nodes.some(o => Math.abs(o.x - x) < 8 && Math.abs(o.y - y) < 8)) { x += 30; y += 30; }
  n.x = x; n.y = y;
  doc().nodes.push(n);
  S.selN = new Set([n.id]); S.selE.clear(); S.selG.clear();
  changed(); hooks.buildInspector(true);
  return n;
}
/** the plain line of the open diagram's type, and whether a line type belongs to it */
const lineTypes = () => EDGE_TYPES_FOR[doc().type || 'class'];
const plainLine = (): EdgeType => (doc().type === 'architecture' ? 'flow' : 'assoc');
function smartType(type: EdgeType, from: string, to: string): EdgeType {
  const a = nodeById(from), b = nodeById(to);
  if (!a || !b) return type;
  if (a.kind === 'note' || b.kind === 'note') return 'note';
  if (type === 'note' || (lineTypes().length && !(lineTypes() as EdgeType[]).includes(type))) type = plainLine();
  if (type === 'inherit' && b.kind === 'interface' && a.kind !== 'interface') return 'realize';
  if (type === 'realize' && (b.kind !== 'interface' || a.kind === 'interface')) return 'inherit';
  return type;
}
export function addEdge(from: string, to: string, type?: EdgeType) {
  const t = smartType(type || S.edgeMode, from, to);
  if (doc().edges.some(e => e.from === from && e.to === to && e.type === t)) return null;
  const e: REdge = { id: uid(), type: t, from, to, label: '', fromMult: '', toMult: '' };
  doc().edges.push(e);
  return e;
}
/** places an element of the project on this diagram (another view of it), with its relations to what is already here */
export function placeElement(elementId: string): void {
  const p = hooks.project(), e = p?.elements.find(x => x.id === elementId);
  if (!p || !e) return;
  const d = doc(), have = d.nodes.find(n => n.elementId === elementId);
  if (have) { S.selN = new Set([have.id]); S.selE.clear(); S.selG.clear(); render(); hooks.buildInspector(); centerOn(have.id); toast('Already on this diagram'); return; }
  pushUndo();
  const c = centerWorld();
  const n: RNode = isArchKind(e.kind)
    ? { id: uid(), kind: e.kind, name: e.name, tech: e.tech || '', description: e.description || '', ...(e.icon ? { icon: e.icon } : {}), x: 0, y: 0, elementId }
    : { id: uid(), kind: e.kind, name: e.name, attrs: [...e.attrs], methods: [...e.methods], x: 0, y: 0, elementId };
  if (e.package) n.package = e.package;
  const g = nodeGeom(n);
  [n.x, n.y] = freeSpot(g.w, g.h, c[0] - g.w / 2, c[1] - g.h / 2);
  const here = new Map(d.nodes.filter(o => o.elementId).map(o => [o.elementId!, o.id]));
  d.nodes.push(n);
  let added = 0;
  for (const r of relationsWith(p, elementId, new Set(here.keys()))) {
    if (d.edges.some(x2 => x2.relationId === r.id)) continue;
    const from = r.from === elementId ? n.id : here.get(r.from)!, to = r.to === elementId ? n.id : here.get(r.to)!;
    d.edges.push({ id: uid(), type: r.type, from, to, label: r.label, fromMult: r.fromMult, toMult: r.toMult, relationId: r.id, ...(r.protocol ? { protocol: r.protocol } : {}), ...(r.port ? { port: r.port } : {}) });
    added++;
  }
  S.selN = new Set([n.id]); S.selE.clear(); S.selG.clear();
  changed(); hooks.buildInspector();
  toast(added ? `${e.name} placed, with ${added} relationship${added === 1 ? '' : 's'}` : `${e.name} placed`);
}

/**
 * The first spot near (x0, y0) where a box of this size overlaps nothing: no box and no boundary.
 */
export function freeSpot(w: number, h: number, x0: number, y0: number): [number, number] {
  const d = doc(), M = 24;
  const boxes = d.nodes.map(o => S.geom.get(o.id) || nodeGeom(o)).map(b => ({ x: b.x, y: b.y, w: b.w, h: b.h }));
  for (const gp of visibleGroups(d)) boxes.push({ x: gp.x, y: gp.y - GTAB, w: gp.w, h: gp.h + GTAB });
  const free = (x: number, y: number) => boxes.every(b => x + w + M <= b.x || x >= b.x + b.w + M || y + h + M <= b.y || y >= b.y + b.h + M);
  const sx = Math.round(x0 / 10) * 10, sy = Math.round(y0 / 10) * 10;
  for (let ring = 0; ring < 60; ring++) for (let dy = -ring; dy <= ring; dy++) for (let dx = -ring; dx <= ring; dx++) {
    if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
    const x = sx + dx * 40, y = sy + dy * 40;
    if (free(x, y)) return [x, y];
  }
  return [sx, sy];
}

/** brings a box into the middle of the view */
export function centerOn(id: string): void {
  const g = S.geom.get(id); if (!g) return;
  const r = refs.svg.getBoundingClientRect();
  S.view.x = r.width / 2 - (g.x + g.w / 2) * S.view.k; S.view.y = r.height / 2 - (g.y + g.h / 2) * S.view.k;
  applyView(); hooks.persistView();
}

/** the sequence editor plugs in its own adding and deleting */
export const seqHooks = { add: (_k: string): void => {}, del: (): void => {} };
const seqAdd = (k: string) => seqHooks.add(k);
/** and so does the thread tree editor */
export const treeHooks = { add: (_k: string): void => {}, del: (): void => {} };
export function deleteSelection(): void {
  if (doc().type === 'sequence') { seqHooks.del(); return; }
  if (doc().type === 'threads') { treeHooks.del(); return; }
  const { selN, selE, selG } = S;
  if (!selN.size && !selE.size && !selG.size) return;
  const d = doc();
  pushUndo();
  d.groups = (d.groups || []).filter(g => !selG.has(g.id));
  d.nodes = d.nodes.filter(n => !selN.has(n.id));
  d.edges = d.edges.filter(e => !selE.has(e.id) && !selN.has(e.from) && !selN.has(e.to) && !selG.has(e.from) && !selG.has(e.to));
  clearSel();
  changed(); hooks.buildInspector();
}
export function copySel(): boolean {
  if (!S.selN.size) return false;
  const nodes = doc().nodes.filter(n => S.selN.has(n.id));
  const edges = doc().edges.filter(e => S.selN.has(e.from) && S.selN.has(e.to));
  S.clip = JSON.stringify({ nodes, edges }); S.pasteN = 0;
  return true;
}
export function paste(): void {
  if (!S.clip) return;
  const o = JSON.parse(S.clip), map: Record<string, string> = {};
  // each diagram type takes only its own boxes (and notes, which fit everywhere)
  const fits = NODE_KINDS_FOR[doc().type || 'class'], all = o.nodes.length;
  o.nodes = o.nodes.filter((n: RNode) => fits.includes(n.kind));
  if (!o.nodes.length) {
    if (all) toast(doc().type === 'architecture' ? 'Only architecture boxes and notes can be pasted here' : doc().type === 'class' || !doc().type ? 'Only classes and notes can be pasted here' : 'Classes can only be pasted into class diagrams');
    return;
  }
  pushUndo(); S.pasteN++;
  clearSel();
  // pasted into another diagram, a box shows the same element (a second view of it);
  // pasted where that element is already shown, it becomes a copy with an element (and relations) of its own
  const usedEl = new Set(doc().nodes.map(n => n.elementId).filter(Boolean)), usedRel = new Set(doc().edges.map(e => e.relationId).filter(Boolean));
  const fresh = new Set<string>();
  const pr = hooks.project(), taken = doc().nodes.map(x => x.name || '').filter(Boolean);
  o.nodes.forEach((n: RNode) => {
    if (n.elementId && usedEl.has(n.elementId)) {
      delete n.elementId; fresh.add(n.id);
      // a copy is a new element: it gets a name of its own (Circle → Circle2), so it is never the same class by name
      if (pr && n.name) { n.name = uniqueName(pr, n.name, n.kind, n.package, taken); taken.push(n.name); }
    }
  });
  o.edges.forEach((e: REdge) => { if (e.relationId && (usedRel.has(e.relationId) || fresh.has(e.from) || fresh.has(e.to))) delete e.relationId; });
  o.nodes.forEach((n: RNode) => { map[n.id] = uid(); n.id = map[n.id]; n.x += 30 * S.pasteN; n.y += 30 * S.pasteN; doc().nodes.push(n); S.selN.add(n.id); });
  o.edges.filter((e: any) => map[e.from] && map[e.to]).forEach((e: any) => { e.id = uid(); e.from = map[e.from]; e.to = map[e.to]; doc().edges.push(e); });
  changed(); hooks.buildInspector();
}
export function duplicate(): void { if (copySel()) paste(); }

/* ---------- groups ---------- */
/* keep nesting clean when a group is created: it wraps groups it mostly covers, and a group it mostly sits in grows to wrap it.
   Frames keep a margin around the inner one, name tab included, so "inside" stays unambiguous. */
function nestGroups(fresh: RGroup): void {
  const M = 20;
  const inFrac = (a: RGroup, b: RGroup) => {   // share of a's area that lies inside b
    const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
    return w > 0 && h > 0 ? (w * h) / (a.w * a.h) : 0;
  };
  const wrap = (outer: RGroup, inner: RGroup) => {
    const x1 = Math.min(outer.x, inner.x - M), y1 = Math.min(outer.y, inner.y - GTAB - M);
    const x2 = Math.max(outer.x + outer.w, inner.x + inner.w + M), y2 = Math.max(outer.y + outer.h, inner.y + inner.h + M);
    if (x1 === outer.x && y1 === outer.y && x2 === outer.x + outer.w && y2 === outer.y + outer.h) return false;
    outer.x = Math.floor(x1 / 10) * 10; outer.y = Math.floor(y1 / 10) * 10;
    outer.w = Math.ceil((x2 - outer.x) / 10) * 10; outer.h = Math.ceil((y2 - outer.y) / 10) * 10;
    return true;
  };
  const all = doc().groups || [];
  for (const o of all) if (o !== fresh && inFrac(o, fresh) > 0.5 && o.w * o.h <= fresh.w * fresh.h) wrap(fresh, o);
  // grow parents outward until every nested frame fits (a few rounds cover any depth)
  for (let round = 0; round < 12; round++) {
    let moved = false;
    for (const a of all) for (const b of all) {
      if (a === b || a.w * a.h >= b.w * b.h || inFrac(a, b) <= 0.5) continue;
      if (a !== fresh && b !== fresh && round === 0) continue;   // only groups touched by this creation, then whatever they push
      if (wrap(b, a)) moved = true;
    }
    if (!moved) break;
  }
}
export function addGroup(at?: [number, number]): void {
  pushUndo(); S.geom = computeGeom(doc());
  const d = doc();
  const sel = at ? [] : [...S.selN].map(nodeById).filter((n): n is RNode => !!n), n = (d.groups || []).length;
  let gp: Omit<RGroup, 'id' | 'label' | 'color'>;
  if (sel.length) {
    const b = bbox(sel, S.geom)!, x = Math.floor((b.x1 - 30) / 10) * 10, y = Math.floor((b.y1 - 30) / 10) * 10;
    gp = { x, y, w: Math.ceil((b.x2 + 30 - x) / 10) * 10, h: Math.ceil((b.y2 + 30 - y) / 10) * 10 };
  } else {
    const c = at || centerWorld();
    gp = { x: Math.round((c[0] - 180) / 10) * 10, y: Math.round((c[1] - 120) / 10) * 10, w: 360, h: 240 };
  }
  const g: RGroup = { ...gp, id: uid(), label: 'Group', color: GCOLORS[n % GCOLORS.length] };
  d.groups = [...(d.groups || []), g];
  nestGroups(g);
  d.hideGroups = false;
  S.selG = new Set([g.id]); S.selN.clear(); S.selE.clear();
  changed(); hooks.buildInspector(true);
}
/** fits a group's frame around whatever sits inside it */
export function fitGroup(gp: RGroup): boolean {
  S.geom = computeGeom(doc());
  const c = contents(doc(), S.geom, gp), items = c.nodes.map(n => S.geom.get(n.id)!).concat(c.groups.map(o => ({ x: o.x, y: o.y - GTAB, w: o.w, h: o.h + GTAB })));
  if (!items.length) return false;
  pushUndo();
  const x1 = Math.min(...items.map(i => i.x)), y1 = Math.min(...items.map(i => i.y)), x2 = Math.max(...items.map(i => i.x + i.w)), y2 = Math.max(...items.map(i => i.y + i.h));
  Object.assign(gp, { x: Math.floor((x1 - 30) / 10) * 10, y: Math.floor((y1 - 30) / 10) * 10 });
  Object.assign(gp, { w: Math.ceil((x2 + 30 - gp.x) / 10) * 10, h: Math.ceil((y2 + 30 - gp.y) / 10) * 10 });
  changed();
  return true;
}

