import type { Doc, REdge, RNode } from './doc';
import { TG_HEAD, multiplicityText, type Geom } from './geometry';
import { ETYPES } from './vocab';

/* ------------------------------------------------------------------------------------------------
   Thread diagrams with many threads that start each other:
   - the "who starts whom" tree, built from the spawn arrows;
   - lanes ordered by that tree (parent on the left, its children right after it);
   - focus: what is connected to one lane;
   - a collapsed thread group drawn as one box, with the arrows to its lanes attached to the box.
   ------------------------------------------------------------------------------------------------ */

const KIND_WORD: Record<string, string> = { platform: 'platform', virtual: 'virtual', edt: 'Swing EDT', pool: 'pool' };

/** the lane a box belongs to: a lane itself, or the lane a step sits in */
export function laneOfNode(doc: Doc, id: string): RNode | null {
  const n = doc.nodes.find(x => x.id === id);
  if (!n) return null;
  if (n.kind === 'lane') return n;
  if (n.kind === 'step' && n.lane) return doc.nodes.find(x => x.id === n.lane) || null;
  return null;
}

export interface StartNode {
  lane: RNode;
  /** "virtual · 1 per client": the thread kind, and how many (the group's count when it is in one) */
  info: string;
  /** how the parent starts it (from the spawn arrow), if known */
  how: string;
  children: StartNode[];
  /** nothing starts it and it does not say what does */
  unknown: boolean;
}

/** how many of a lane there are: its thread group's multiplicity if it sits in one, otherwise its own */
export function laneCount(doc: Doc, l: RNode): string {
  const g = l.tgroup ? doc.nodes.find(n => n.id === l.tgroup) : null;
  return multiplicityText(g || l);
}

/** the spawn arrows as parent lane → child lane (the first parent wins; a lane starting itself is ignored) */
export function spawnPairs(doc: Doc): { parent: RNode; child: RNode; edge: REdge }[] {
  const out: { parent: RNode; child: RNode; edge: REdge }[] = [];
  for (const e of doc.edges) {
    if (e.type !== 'spawn' || e.instance || e.derived) continue;
    const p = laneOfNode(doc, e.from), c = laneOfNode(doc, e.to);
    if (p && c && p.id !== c.id) out.push({ parent: p, child: c, edge: e });
  }
  return out;
}

/** "who starts whom": roots are the lanes nothing starts, children follow the spawn arrows, both in left-to-right order */
export function startTree(doc: Doc): StartNode[] {
  const lanes = doc.nodes.filter(n => n.kind === 'lane' && !n.inst).sort((a, b) => a.x - b.x);
  const parentOf = new Map<string, { parent: RNode; edge: REdge }>();
  for (const p of spawnPairs(doc)) if (!parentOf.has(p.child.id)) parentOf.set(p.child.id, p);
  // a loop of spawns (a starts b starts a) would have no root: break it at its leftmost lane
  const rootOf = (id: string): string => { const seen = new Set<string>(); let cur = id; while (parentOf.has(cur) && !seen.has(cur)) { seen.add(cur); cur = parentOf.get(cur)!.parent.id; } return cur; };
  for (const l of lanes) { const r = rootOf(l.id); if (parentOf.has(r)) parentOf.delete(r); }
  const build = (l: RNode, seen: Set<string>): StartNode => {
    seen.add(l.id);
    const p = parentOf.get(l.id);
    return {
      lane: l, info: `${KIND_WORD[l.tkind || 'platform']} · ${laneCount(doc, l)}`, how: p ? spawnText(p.edge) : '',
      unknown: !p && !(l.startedBy || '').trim() && l.tkind !== 'edt',
      children: lanes.filter(c => parentOf.get(c.id)?.parent.id === l.id && !seen.has(c.id)).map(c => build(c, seen)),
    };
  };
  const seen = new Set<string>();
  return lanes.filter(l => !parentOf.has(l.id)).map(l => build(l, seen));
}

/** the lanes in tree order: a parent, then its children (and theirs), then the next root */
export function treeOrder(doc: Doc): string[] {
  const out: string[] = [];
  // time runs down: the child started last sits nearest its parent, so no fork bar crosses a sibling
  const startY = new Map<string, number>();
  for (const p of spawnPairs(doc)) if (!startY.has(p.child.id)) startY.set(p.child.id, doc.nodes.find(n => n.id === p.edge.from)?.y ?? 0);
  const walk = (n: StartNode) => { out.push(n.lane.id); n.children.slice().sort((a, b) => (startY.get(b.lane.id) ?? 0) - (startY.get(a.lane.id) ?? 0) || a.lane.x - b.lane.x).forEach(walk); };
  startTree(doc).forEach(walk);
  return out;
}

/** a fingerprint of the start tree: the lane order is only rearranged when this changes */
export const treeKey = (doc: Doc): string =>
  doc.nodes.filter(n => n.kind === 'lane').map(n => n.id).sort().join(',') + '|' + spawnPairs(doc).map(p => p.parent.id + '>' + p.child.id).sort().join(',');

/* ---------- lane order ---------- */
interface Unit { id: string; x: number; w: number; lanes: RNode[]; group: RNode | null }
/** what moves as one: a thread group with everything in it, or a lane outside any group */
function units(doc: Doc, geom: Map<string, Geom>): Unit[] {
  const lanes = doc.nodes.filter(n => n.kind === 'lane');
  const out: Unit[] = [];
  for (const g of doc.nodes.filter(n => n.kind === 'tgroup')) {
    const inside = lanes.filter(l => l.tgroup === g.id);
    if (inside.length) out.push({ id: g.id, x: g.x, w: geom.get(g.id)?.w ?? g.w ?? 600, lanes: inside, group: g });
  }
  for (const l of lanes.filter(l => !l.tgroup)) out.push({ id: l.id, x: l.x, w: geom.get(l.id)?.w ?? l.w ?? 240, lanes: [l], group: null });
  return out.sort((a, b) => a.x - b.x);
}
/** left-to-right order of the lanes and groups, e.g. to notice that the user dragged one past another */
export const unitOrder = (doc: Doc, geom: Map<string, Geom>): string => units(doc, geom).map(u => u.id + '(' + u.lanes.slice().sort((a, b) => a.x - b.x).map(l => l.id).join(',') + ')').join(' ');

/**
 * Puts the lanes in start-tree order (parent left, children right after it), keeping the gaps that
 * are there. A group moves with everything inside it; inside a group its lanes are ordered too.
 * Returns true if anything moved.
 */
export function orderLanes(doc: Doc, geom: Map<string, Geom>): boolean {
  const rank = new Map(treeOrder(doc).map((id, i) => [id, i]));
  const r = (l: RNode) => rank.get(l.id) ?? 1e9;
  let moved = false;
  const shift = (ids: Set<string>, dx: number) => {
    if (!dx) return;
    moved = true;
    for (const n of doc.nodes) if (ids.has(n.id)) n.x += dx;
  };
  const laneAndSteps = (l: RNode) => new Set([l.id, ...doc.nodes.filter(n => n.kind === 'step' && n.lane === l.id).map(n => n.id)]);
  /** lays out items in a new order from the first one's x, reusing the gaps between them */
  const relayout = <T extends { x: number; w: number }>(items: T[], want: T[], move: (it: T, dx: number) => void) => {
    if (items.every((it, i) => it === want[i])) return;
    const gaps = items.slice(1).map((it, i) => it.x - (items[i].x + items[i].w));
    let x = items[0].x;
    want.forEach((it, i) => { move(it, x - it.x); x += it.w + (gaps[i] ?? 30); });
  };
  // inside each group first
  for (const g of doc.nodes.filter(n => n.kind === 'tgroup')) {
    const ls = doc.nodes.filter(n => n.kind === 'lane' && n.tgroup === g.id).sort((a, b) => a.x - b.x);
    if (ls.length < 2) continue;
    const items = ls.map(l => ({ l, x: l.x, w: geom.get(l.id)?.w ?? l.w ?? 240 }));
    relayout(items, [...items].sort((a, b) => r(a.l) - r(b.l) || a.x - b.x), (it, dx) => shift(laneAndSteps(it.l), dx));
  }
  const us = units(doc, geom);
  if (us.length < 2) return moved;
  const urank = (u: Unit) => Math.min(...u.lanes.map(r));
  relayout(us, [...us].sort((a, b) => urank(a) - urank(b) || a.x - b.x), (u, dx) => {
    if (u.group) shift(new Set([u.group.id, ...doc.nodes.filter(n => n.tgroup === u.group!.id).map(n => n.id)]), dx);
    else shift(laneAndSteps(u.lanes[0]), dx);
  });
  return moved;
}

/* ---------- focus ---------- */
/** everything connected to a lane: the lane, its group, its steps, the arrows that touch them and what is at their other end */
export function focusSet(doc: Doc, laneId: string): Set<string> {
  const lane = doc.nodes.find(n => n.id === laneId);
  const keep = new Set<string>([laneId]);
  if (lane?.tgroup) keep.add(lane.tgroup);
  const own = new Set([laneId, ...doc.nodes.filter(n => n.kind === 'step' && n.lane === laneId).map(n => n.id)]);
  own.forEach(id => keep.add(id));
  for (const e of doc.edges) {
    if (!own.has(e.from) && !own.has(e.to)) continue;
    keep.add(e.id);
    const other = own.has(e.from) ? e.to : e.from;
    keep.add(other);
    const ol = laneOfNode(doc, other);
    if (ol) { keep.add(ol.id); if (ol.tgroup) keep.add(ol.tgroup); }
    const on = doc.nodes.find(n => n.id === other);
    if (on?.tgroup) keep.add(on.tgroup);
  }
  return keep;
}

/* ---------- spawn arrows: how the thread starts ---------- */
export const SPAWN_LABEL: Record<string, string> = {
  thread: 'new Thread(…).start()', virtual: 'Thread.ofVirtual().start(…)', startVirtual: 'Thread.startVirtualThread(…)',
  submit: 'executor.submit(…)', execute: 'executor.execute(…)',
};
/** short form shown on the arrow: "new Thread", "Thread.ofVirtual()", "clientPool.submit()" */
export function howText(e: Pick<REdge, 'how' | 'executor'>): string {
  const h = (e.how || '').trim();
  if (!h) return '';
  if (h === 'thread') return 'new Thread';
  if (h === 'virtual') return 'Thread.ofVirtual()';
  if (h === 'startVirtual') return 'startVirtualThread()';
  if (h === 'submit' || h === 'execute') return `${(e.executor || '').trim() || 'executor'}.${h}()`;
  return h;
}
/** the text a spawn arrow shows: its label and how it starts the thread */
export function spawnText(e: REdge): string {
  const how = e.type === 'spawn' ? howText(e) : '', label = (e.label || '').trim();
  return label && how ? `${label} · ${how}` : label || how;
}
/** an executor named on a spawn arrow that is a pool lane of this diagram: the arrow goes into that lane */
export function poolLaneFor(doc: Doc, executor: string): RNode | null {
  const want = executor.trim().toLowerCase().replace(/[\s_-]+/g, '');
  if (!want) return null;
  const pools = doc.nodes.filter(n => n.kind === 'lane' && n.tkind === 'pool');
  const key = (s: string) => s.toLowerCase().replace(/[\s_-]+/g, '');
  return pools.find(l => key(l.name || '') === want) || pools.find(l => { const k = key(l.name || ''); return !!k && (k.includes(want) || want.includes(k)); }) || null;
}

/* ---------- collapsed thread groups ---------- */
export const COLLAPSED_W = 320, COLLAPSED_H = TG_HEAD + 40;
/** "2 lanes · 5 steps · 2 objects": what a collapsed group holds */
export function groupSummary(doc: Doc, g: RNode): string {
  const inside = doc.nodes.filter(n => n.tgroup === g.id);
  const c = (k: string) => inside.filter(n => n.kind === k).length;
  const part = (n: number, one: string, many: string) => (n ? `${n} ${n === 1 ? one : many}` : '');
  return [part(c('lane'), 'lane', 'lanes'), part(c('step'), 'step', 'steps'), part(c('shared'), 'object', 'objects')].filter(Boolean).join(' · ') || 'empty';
}

/**
 * The diagram as drawn when thread groups are collapsed: their contents are left out, the group is a
 * small box, and arrows to anything inside attach to the box (several arrows of one type between the
 * same two ends become one, with a count). The stored diagram is not changed.
 */
export function collapsedView(doc: Doc, geom: Map<string, Geom>): { doc: Doc; geom: Map<string, Geom> } {
  const folded = doc.nodes.filter(n => n.kind === 'tgroup' && n.collapsed && !n.inst);
  if (!folded.length) return { doc, geom };
  const hiddenIn = new Map<string, string>();
  for (const g of folded) for (const n of doc.nodes) if (n.tgroup === g.id && n.id !== g.id) hiddenIn.set(n.id, g.id);
  const g2 = new Map(geom);
  for (const g of folded) {
    const old = geom.get(g.id)!;
    g2.set(g.id, { ...old, w: Math.min(old.w, COLLAPSED_W), h: COLLAPSED_H, tg: { headH: COLLAPSED_H, info: old.tg?.info || g.name || 'group', summary: groupSummary(doc, g) } });
  }
  const merged = new Map<string, REdge>();
  for (const e of doc.edges) {
    const from = hiddenIn.get(e.from) || e.from, to = hiddenIn.get(e.to) || e.to;
    if (from === to && (hiddenIn.has(e.from) || hiddenIn.has(e.to))) continue;   // inside one folded group
    if (from === e.from && to === e.to) { merged.set(e.id, e); continue; }
    const key = `${from}|${to}|${e.type}`, have = merged.get(key);
    if (have) { have.count = (have.count || 1) + 1; have.label = `${have.count} × ${ETYPES[e.type]?.label.toLowerCase() || 'arrow'}`; delete have.how; continue; }
    merged.set(key, { ...e, from, to, fromAnchor: null, toAnchor: null, count: 1 });
  }
  return { doc: { ...doc, nodes: doc.nodes.filter(n => !hiddenIn.has(n.id)), edges: [...merged.values()] }, geom: g2 };
}
