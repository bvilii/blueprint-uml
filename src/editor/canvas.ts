import { prefs } from '../store/kv';
import type { RNode } from '../core/doc';
import { TG_HEAD as GROUP_HEAD, bbox, computeGeom, contents, sharedZone, GTAB, nodeGeom, visibleGroups } from '../core/geometry';
import { diagramBox, renderWorld, type BoxLinks, type RenderCtx } from '../core/render';
import { uid } from '../model/ids';
import { EDGE_TYPES_FOR, GCOLORS, NODE_KINDS_FOR, clamp } from '../core/vocab';
import { isArchKind } from '../model/types';
import { elementUsage, leadsElsewhere, linkCounts, relationsWith } from '../model/usage';
import { freshDefaultName, nameKey, uniqueName } from '../model/merge';
import { $, S, doc, refs, nodeById, edgeById, groupById, clearSel, toast } from './state';
import type { EdgeType } from '../core/doc';
import type { RGroup, REdge } from '../core/doc';
import { collapsedView, focusSet, treeKey } from '../core/threadView';
import { stepFocus } from '../core/scenario';
import { layoutThreads } from '../core/forkBars';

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
  if (d.type === 'threads' && S.focusOn && S.selN.size === 1 && !S.selE.size) {
    const id = [...S.selN][0];
    if (nodeById(id)?.kind === 'lane') return { focus: focusSet(d, id), hl: null };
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
  const peek = new Set([...S.selN, ...(S.hover ? [S.hover] : [])]);
  // folded thread groups are drawn as one box; S.geom keeps the full layout for editing
  const shown = d.type === 'threads' ? collapsedView(d, S.geom) : { doc: d, geom: S.geom };
  const { focus, hl } = currentFocus();
  const links = boxLinks();
  linkSig = sigOf(links);
  const ctx: RenderCtx = { doc: shown.doc, geom: shown.geom, interactive: true, selN: S.selN, selE: S.selE, selG: S.selG, k: S.view.k, edgeRaw: S.edgeRaw, peek, selSeq: S.seqSel, focus, hl, links };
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
  if (!p || S.inst || (d.type !== 'class' && d.type !== 'architecture')) return out;
  const keys = new Map<string, Set<string>>();
  for (const n of d.nodes) if (n.elementId && n.name?.trim() && !isRole(n)) { const k = nameKey({ kind: n.kind, name: n.name, package: n.package }); keys.set(k, (keys.get(k) || new Set()).add(n.elementId)); }
  for (const e of p.elements) { if (!e.name.trim() || d.nodes.some(n => n.elementId === e.id)) continue; const k = nameKey(e); if (keys.has(k)) keys.get(k)!.add(e.id); }
  for (const n of d.nodes) {
    if (!n.elementId || isRole(n) || n.kind === 'note' || n.kind === 'state' || n.kind === 'initial' || n.kind === 'final' || n.kind === 'lane' || n.kind === 'tgroup') continue;
    const c = linkCounts(p, n.elementId, d.id);
    const shared = elementUsage(p, n.elementId).some(u => u.diagramId !== d.id);
    const dup = !!n.name?.trim() && (keys.get(nameKey({ kind: n.kind, name: n.name, package: n.package }))?.size || 0) > 1;
    // the pill shows only where it leads somewhere else: a diagram where every neighbour is already in view looks as before
    const text = leadsElsewhere(p, n.elementId, d.id) ? c.text : '';
    if (text || shared || dup) out.set(n.id, { text, shared, dup });
  }
  return out;
}
const isRole = (n: RNode) => n.kind === 'step' || n.kind === 'shared';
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
export const snap = (): string => { const d = doc(); return JSON.stringify({ nodes: d.nodes, edges: d.edges, groups: d.groups || [], routing: d.routing, seq: d.seq, summary: d.summary ?? null, startHere: d.startHere ?? null, scenarios: d.scenarios ?? null, laneOrder: d.laneOrder ?? null, tree: d.tree ?? null }); };
export function pushUndo(s?: string): void { S.undo.push(s || snap()); if (S.undo.length > 150) S.undo.shift(); S.redo = []; }
function restore(s: string): void { const o = JSON.parse(s), d = doc(); d.nodes = o.nodes; d.edges = o.edges; d.groups = o.groups || []; d.routing = o.routing || d.routing; if (o.seq) d.seq = o.seq;
  if (o.tree) d.tree = o.tree;
  for (const k of ['summary', 'startHere', 'scenarios', 'laneOrder'] as const) { if (o[k] == null) delete d[k]; else (d as unknown as Record<string, unknown>)[k] = o[k]; }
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
  // thread diagrams follow the start tree until the user orders the lanes by hand
  // (time runs down: a started lane begins under the fork bar that starts it)
  if (d.type === 'threads' && !S.inst) {
    const key = treeKey(d);
    if (key !== S.treeKey) { if (S.treeKey !== null) layoutThreads(d); S.treeKey = key; }
  }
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
  // the start tree panel sits on the left of a thread diagram: the diagram starts to its right
  const treeW = d.type === 'threads' && !S.inst && r.width > 640 && prefs.get('stree') !== '0' && d.nodes.some(n => n.kind === 'lane') ? 250 : 0;
  const pad = 56, W = r.width - inspW - treeW - pad * 2, H = r.height - pad * 2;
  const k = clamp(Math.min(W / (b.x2 - b.x1 + 40), H / (b.y2 - b.y1 + 60)), 0.2, 1);
  v.k = k;
  v.x = treeW + pad + (W - (b.x2 - b.x1) * k) / 2 - b.x1 * k;
  v.y = pad + (H - (b.y2 - b.y1) * k) / 2 - b.y1 * k;
  applyView(); hooks.persistView();
}

/* ---------- editing ops ---------- */
/** a new box's default name, numbered so that it is a new element and not another view of one (NewClass2…) */
function newName(base: string, kind: string): string {
  const p = hooks.project();
  return p ? freshDefaultName(p, base, kind, doc().nodes.filter(o => o.name && !(o.kind === 'step' || o.kind === 'shared')).map(o => o.name!)) : base;
}
export function addNode(kind: RNode['kind'], at?: [number, number]): RNode | null {
  if (S.inst) { toast('Switch back to the type view to add things'); return null; }
  if (doc().type === 'sequence') { seqAdd(kind as string); return null; }
  if (doc().type === 'threads') { treeHooks.add(kind as string); return null; }
  pushUndo();
  const p = at || centerWorld();
  if (kind === 'lane' || kind === 'step' || kind === 'shared' || kind === 'tgroup') return addThreadPart(kind, at);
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
/** lanes line up to the right of the last lane; a step goes into the selected lane; shared objects sit to the right of the lanes */
function addThreadPart(kind: 'lane' | 'step' | 'shared' | 'tgroup', at?: [number, number]): RNode {
  const d = doc(), lanes = d.nodes.filter(n => n.kind === 'lane');
  const geo = (n: RNode) => S.geom.get(n.id) || nodeGeom(n, d);
  const right = lanes.length ? Math.max(...lanes.map(l => geo(l).x + geo(l).w)) : null;
  const top = lanes.length ? Math.min(...lanes.map(l => l.y)) : null;
  const c = centerWorld();
  let n: RNode;
  if (kind === 'tgroup') {
    // wraps the selected lanes (and what sits in them), or starts empty: drag lanes into it
    const picked = lanes.filter(l => S.selN.has(l.id));
    n = { id: uid(), kind, name: 'connection', multi: 'per', of: 'client', color: 'gray', instances: ['A', 'B'], x: 0, y: 0, w: 600, h: 620 };
    if (picked.length) {
      const b = bbox(picked, S.geom)!;
      Object.assign(n, { x: b.x1 - 20, y: b.y1 - GROUP_HEAD - 16, w: b.x2 - b.x1 + 40, h: b.y2 - b.y1 + GROUP_HEAD + 36 });
    } else if (at) { n.x = Math.round(at[0] / 10) * 10; n.y = Math.round(at[1] / 10) * 10; }
    else [n.x, n.y] = freeSpot(n.w!, n.h!, right != null ? right + 40 : c[0] - 300, right != null ? top! - GROUP_HEAD - 16 : c[1] - 310);
    d.nodes.unshift(n);   // behind the lanes
    S.selN = new Set([n.id]); S.selE.clear(); S.selG.clear();
    changed(); hooks.buildInspector(true);
    return n;
  }
  if (kind === 'lane') {
    const used = new Set(lanes.map(l => l.color));
    n = { id: uid(), kind, threadId: uid(), name: 'New thread', tkind: 'platform', multi: 'app', of: '', color: GCOLORS.find(x => !used.has(x)) || 'blue', startedBy: '', endsWhen: '', w: 240, h: 480, x: 0, y: 0 };
    const groups = d.nodes.filter(x => x.kind === 'tgroup');
    const edge = Math.max(right ?? -Infinity, ...groups.map(g => geo(g).x + geo(g).w));
    if (!at && Number.isFinite(edge)) {
      // the new lane goes after the last lane (or group); the shared zone and everything else to its right moves over
      n.x = Math.round((edge + 30) / 10) * 10; n.y = Math.round((top ?? geo(groups[0]).y) / 10) * 10;
      const shift = (n.w || 240) + 30, from = n.x - 60;
      for (const o of d.nodes) if (o.kind !== 'lane' && o.kind !== 'tgroup' ? o.x >= from : o.x >= n.x) o.x += shift;
      for (const gp of d.groups) if (gp.x >= from) gp.x += shift;
    } else {
      const [x, y] = at || [c[0] - 120, c[1] - 240];
      [n.x, n.y] = at ? [Math.round(x / 10) * 10, Math.round(y / 10) * 10] : freeSpot(n.w || 240, n.h || 480, x, y);
    }
  } else if (kind === 'step') {
    n = { id: uid(), kind, name: 'MyClass', member: 'run()', x: 0, y: 0 };
    const lane = lanes.find(l => S.selN.has(l.id)) || d.nodes.find(x => S.selN.has(x.id) && x.kind === 'step' && x.lane) && lanes.find(l => l.id === d.nodes.find(x => S.selN.has(x.id) && x.kind === 'step')!.lane);
    let x: number, y: number;
    if (at) [x, y] = [at[0] - 70, at[1] - 23];
    else if (lane) {
      const lg = geo(lane), inLane = d.nodes.filter(x => x.kind === 'step' && x.lane === lane.id);
      x = lg.x + 20; y = Math.max(lg.y + lg.lane!.headH + 20, ...inLane.map(s => geo(s).y + geo(s).h + 20));
      n.lane = lane.id;
      // a lane that is full grows to take the new step; what sits below it moves down, its group grows
      if (y + 66 > lg.y + lg.h) {
        const bottom = lg.y + lg.h, grow = Math.ceil((y + 66 - bottom) / 10) * 10;
        lane.h = lg.h + grow;
        const grp = lane.tgroup ? d.nodes.find(x => x.id === lane.tgroup) : null, gg = grp ? geo(grp) : null;
        const x1 = gg ? gg.x : lg.x, x2 = gg ? gg.x + gg.w : lg.x + lg.w;
        for (const o of d.nodes) {
          if (o === lane || o.kind === 'lane' || o.kind === 'tgroup' || (o.kind === 'step' && o.lane)) continue;
          const og = geo(o);
          if (og.y >= bottom - 1 && og.x < x2 && og.x + og.w > x1) o.y += grow;
        }
        if (grp) grp.h = (grp.h || gg!.h) + grow;
      }
    } else [x, y] = freeSpot(150, 46, c[0] - 70, c[1] - 23);
    n.x = Math.round(x / 10) * 10; n.y = Math.round(y / 10) * 10;
  } else {
    n = { id: uid(), kind, name: 'SharedObject', member: '', badge: null, owner: null, x: 0, y: 0 };
    const shared = d.nodes.filter(x => x.kind === 'shared');
    const [x, y] = at ? [at[0] - 85, at[1] - 35]
      : shared.length ? [shared[shared.length - 1].x, geo(shared[shared.length - 1]).y + geo(shared[shared.length - 1]).h + 30]
      : right != null ? [right + 90, top! + 80] : [c[0] - 85, c[1] - 35];
    // in the shared zone, but on top of nothing
    [n.x, n.y] = at ? [Math.round(x / 10) * 10, Math.round(y / 10) * 10] : freeSpot(190, 90, x, y, undefined, true);
  }
  d.nodes.push(n);
  S.selN = new Set([n.id]); S.selE.clear(); S.selG.clear();
  changed(); hooks.buildInspector(true);
  return n;
}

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
  if (S.inst) e.instance = true;   // drawn in instance view: it joins single instances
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
  const g = nodeGeom(n, d);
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
 * The first spot near (x0, y0) where a box of this size overlaps nothing: no box, no lane, no thread group,
 * no boundary, and not the shared zone (lanes and groups count as solid here, except `inside`, the lane or
 * group the box is meant to go into).
 */
export function freeSpot(w: number, h: number, x0: number, y0: number, inside?: string, inZone = false): [number, number] {
  const d = doc(), M = 24;
  const boxes = d.nodes.filter(o => o.id !== inside && !(inside && (o.lane === inside || o.tgroup === inside) && o.kind !== 'step' && o.kind !== 'shared' && o.kind !== 'note'))
    .filter(o => !(inside && o.kind === 'tgroup' && d.nodes.find(x => x.id === inside)?.tgroup === o.id))
    .map(o => S.geom.get(o.id) || nodeGeom(o, d)).map(b => ({ x: b.x, y: b.y, w: b.w, h: b.h }));
  for (const gp of visibleGroups(d)) if (gp.id !== inside) boxes.push({ x: gp.x, y: gp.y - GTAB, w: gp.w, h: gp.h + GTAB });
  const z = inZone ? null : sharedZone(d, S.geom.size ? S.geom : computeGeom(d)); if (z) boxes.push({ x: z.x1, y: z.y1, w: z.x2 - z.x1, h: z.y2 - z.y1 });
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
  if (S.inst) {
    // instance view: only the arrows drawn here can go; boxes and type-view arrows belong to the type view
    const mine = d.edges.filter(e => selE.has(e.id) && !e.derived);
    if (!mine.length) { toast('Switch back to the type view to delete this'); return; }
    pushUndo();
    d.edges = d.edges.filter(e => !mine.includes(e));
    clearSel(); changed(); hooks.buildInspector(); return;
  }
  pushUndo();
  d.groups = (d.groups || []).filter(g => !selG.has(g.id));
  d.nodes = d.nodes.filter(n => !selN.has(n.id));
  d.nodes.forEach(n => { if (n.owner && selN.has(n.owner)) n.owner = null; });
  const base = (id: string) => id.split('~')[0];   // instance arrows end at "<id>~A"
  d.edges = d.edges.filter(e => !selE.has(e.id) && !selN.has(base(e.from)) && !selN.has(base(e.to)) && !selG.has(e.from) && !selG.has(e.to));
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
    if (n.elementId && n.kind !== 'step' && n.kind !== 'shared' && usedEl.has(n.elementId)) {
      delete n.elementId; fresh.add(n.id);
      // a copy is a new element: it gets a name of its own (Circle → Circle2), so it is never the same class by name
      if (pr && n.name) { n.name = uniqueName(pr, n.name, n.kind, n.package, taken); taken.push(n.name); }
    }
  });
  o.edges.forEach((e: REdge) => { if (e.relationId && (usedRel.has(e.relationId) || fresh.has(e.from) || fresh.has(e.to))) delete e.relationId; });
  o.nodes.forEach((n: RNode) => {
    // a pasted lane next to its original becomes a new thread type; elsewhere it shows the same one
    if (n.kind === 'lane' && doc().nodes.some(x => x.kind === 'lane' && x.threadId === n.threadId)) { n.threadId = uid(); n.name = (n.name || 'Thread') + ' (copy)'; }
  });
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

/** folds a thread group into one box, or unfolds it */
export function toggleFold(id: string): void {
  const g = nodeById(id);
  if (!g || g.kind !== 'tgroup') return;
  pushUndo();
  if (g.collapsed) delete g.collapsed; else g.collapsed = true;
  // what is inside a folded group cannot stay selected
  if (g.collapsed) for (const n of doc().nodes) if (n.tgroup === id && n.id !== id) S.selN.delete(n.id);
  changed(); hooks.buildInspector();
}
