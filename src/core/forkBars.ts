import type { Doc, REdge, RNode } from './doc';
import { computeGeom, type Geom } from './geometry';
import { howText, laneOfNode, orderLanes, spawnPairs } from './threadView';

/* ------------------------------------------------------------------------------------------------
   Thread diagrams: time runs down. Starting threads is a fork bar, not an arrow.
   - fork bar: a thick horizontal bar at the height of the step that starts threads, reaching to the
     lanes (or the "1 per …" group) it starts; they hang from it. One bar per starting step.
   - end bar: a short bar under each lane, labelled with what ends the thread.
   - join bar: a "wait" hand-off between a parent step and a thread it started; the children's ends
     rise to a bar at the waiting step.
   The data keeps its spawn and wait links; only the drawing changes.
   ------------------------------------------------------------------------------------------------ */

export interface Drop { target: string; x: number; y2: number }
export interface ForkBar { id: string; from: string; edges: string[]; y: number; x1: number; x2: number; drops: Drop[]; label: string }
export interface EndBar { lane: string; x1: number; x2: number; y: number; label: string }
export interface JoinBar { id: string; step: string; edges: string[]; y: number; x1: number; x2: number; rises: { x: number; y1: number }[]; label: string }
export interface ThreadBars { forks: ForkBar[]; ends: EndBar[]; joins: JoinBar[] }

/** how far below its fork bar a started lane (or group) begins */
export const FORK_GAP = 24;

const node = (doc: Doc, id: string) => doc.nodes.find(n => n.id === id);

/** what a spawn hangs from the bar: the lane, or its "1 per …" group (or a folded group the link points at) */
export function forkTarget(doc: Doc, e: REdge): RNode | null {
  const t = node(doc, e.to);
  if (t?.kind === 'tgroup') return t;
  const lane = laneOfNode(doc, e.to);
  if (!lane) return null;
  const g = lane.tgroup ? node(doc, lane.tgroup) : null;
  // a thread that starts another inside its own group starts that lane, not the group
  const src = laneOfNode(doc, e.from), inside = !!g && (src?.tgroup === g.id || node(doc, e.from)?.tgroup === g.id);
  return g && g.multi === 'per' && !inside ? g : lane;
}

/** the spawn links drawn as fork bars, by the step (or lane) that starts them */
function forkGroups(doc: Doc): Map<string, REdge[]> {
  const out = new Map<string, REdge[]>();
  for (const e of doc.edges) {
    if (e.type !== 'spawn' || e.from === e.to || !node(doc, e.from) || !forkTarget(doc, e)) continue;
    const src = laneOfNode(doc, e.from), tgt = forkTarget(doc, e)!;
    if (src && src.id === tgt.id) continue;   // a lane starting itself stays an arrow
    (out.get(e.from) || out.set(e.from, []).get(e.from)!).push(e);
  }
  return out;
}

/** the bar's text: how they start, "×2" for several, "for each client" for a "1 per client" group */
export function forkLabel(doc: Doc, edges: REdge[]): string {
  const hows = [...new Set(edges.map(e => howText(e)).filter(Boolean))];
  const parts: string[] = [];
  if (hows.length) parts.push(hows.join(', '));
  else { const labels = [...new Set(edges.map(e => (e.label || '').trim()).filter(Boolean))]; if (labels.length === 1) parts.push(labels[0]); }
  const targets = [...new Map(edges.map(e => [forkTarget(doc, e)!.id, forkTarget(doc, e)!])).values()];
  const lanes = targets.filter(t => t.kind === 'lane').length, count = edges.reduce((a, e) => a + (e.count || 1), 0);
  if (lanes > 1 || (lanes === targets.length && count > 1)) parts.push(`×${Math.max(lanes, count)}`);
  for (const g of targets) if (g.kind === 'tgroup' && g.multi === 'per') parts.push(`for each ${(g.of || '').trim() || 'one'}`);
  return [...new Set(parts)].join(' · ');
}

const cy = (g: Geom) => g.y + g.h / 2;

export function threadBars(doc: Doc, geom: Map<string, Geom>): ThreadBars {
  const forks: ForkBar[] = [], ends: EndBar[] = [], joins: JoinBar[] = [];
  if (doc.type !== 'threads') return { forks, ends, joins };
  for (const [from, edges] of forkGroups(doc)) {
    const s = geom.get(from);
    if (!s) continue;
    const y = node(doc, from)!.kind === 'lane' ? s.y + (s.lane?.headH ?? 40) : cy(s);
    const seen = new Set<string>(), drops: Drop[] = [];
    for (const e of edges) {
      const t = forkTarget(doc, e)!, g = geom.get(t.id);
      if (!g || seen.has(t.id)) continue;
      seen.add(t.id);
      drops.push({ target: t.id, x: g.x + Math.min(g.w / 2, 60), y2: g.y });
    }
    if (!drops.length) continue;
    const right = drops.filter(d => d.x >= s.x + s.w / 2).length >= drops.length / 2;
    const xs = drops.map(d => d.x);
    const x1 = right ? Math.min(s.x + s.w, ...xs) : Math.min(...xs), x2 = right ? Math.max(...xs) : Math.max(s.x, ...xs);
    forks.push({ id: 'fork:' + from, from, edges: edges.map(e => e.id), y, x1, x2, drops, label: forkLabel(doc, edges) });
  }
  for (const l of doc.nodes) if (l.kind === 'lane') {
    const g = geom.get(l.id);
    if (!g || l.collapsed) continue;
    ends.push({ lane: l.id, x1: g.x + g.w * 0.2, x2: g.x + g.w * 0.8, y: g.y + g.h, label: (l.endsWhen || '').trim() });
  }
  // joins: a wait between a parent's step and a thread that parent started
  const started = new Map<string, Set<string>>();
  for (const p of spawnPairs(doc)) (started.get(p.parent.id) || started.set(p.parent.id, new Set()).get(p.parent.id)!).add(p.child.id);
  const byStep = new Map<string, { edges: REdge[]; lanes: Set<string> }>();
  for (const e of doc.edges) {
    if (e.type !== 'wait') continue;
    for (const [stepId, otherId] of [[e.from, e.to], [e.to, e.from]]) {
      const st = node(doc, stepId), pl = laneOfNode(doc, stepId), cl = laneOfNode(doc, otherId);
      if (st?.kind !== 'step' || !pl || !cl || !started.get(pl.id)?.has(cl.id)) continue;
      const j = byStep.get(stepId) || byStep.set(stepId, { edges: [], lanes: new Set() }).get(stepId)!;
      j.edges.push(e); j.lanes.add(cl.id);
      break;
    }
  }
  for (const [stepId, j] of byStep) {
    const s = geom.get(stepId);
    if (!s) continue;
    const y = cy(s), rises: { x: number; y1: number }[] = [];
    for (const id of j.lanes) { const g = geom.get(id); if (g) rises.push({ x: g.x + g.w / 2, y1: g.y + g.h }); }
    if (!rises.length) continue;
    const xs = rises.map(r => r.x), right = xs[0] >= s.x + s.w / 2;
    const labels = [...new Set(j.edges.map(e => (e.label || '').trim()).filter(Boolean))];
    joins.push({ id: 'join:' + stepId, step: stepId, edges: j.edges.map(e => e.id), y,
      x1: right ? s.x + s.w : Math.min(...xs), x2: right ? Math.max(...xs) : s.x, rises, label: labels.join(', ') || 'waits for them' });
  }
  return { forks, ends, joins };
}

/** the links drawn as bars instead of arrows */
export function barEdgeIds(b: ThreadBars): Set<string> {
  return new Set([...b.forks.flatMap(f => f.edges), ...b.joins.flatMap(j => j.edges)]);
}

/** lanes whose box a fork bar passes through, other than the one it starts from and the ones it starts */
export function barCrossings(doc: Doc, geom: Map<string, Geom>, bars = threadBars(doc, geom)): { bar: string; lane: string }[] {
  const out: { bar: string; lane: string }[] = [];
  for (const f of bars.forks) {
    const src = laneOfNode(doc, f.from), targets = new Set(f.drops.map(d => d.target));
    for (const l of doc.nodes) {
      if (l.kind !== 'lane' || l.id === src?.id || targets.has(l.id) || (l.tgroup && targets.has(l.tgroup))) continue;
      const g = geom.get(l.id);
      if (g && g.x < f.x2 - 1 && g.x + g.w > f.x1 + 1 && g.y < f.y - 1 && g.y + g.h > f.y + 1) out.push({ bar: f.id, lane: l.id });
    }
  }
  return out;
}

/**
 * Time runs down: moves each started lane (or "1 per …" group), with everything in it, so that it begins
 * just below the fork bar that starts it. Parents first, so a grandchild follows its parent's move.
 * Returns true if anything moved.
 */
export function placeStartedLanes(doc: Doc, geomOf: (d: Doc) => Map<string, Geom>): boolean {
  let moved = false;
  const done = new Set<string>();
  for (let round = 0; round < 50; round++) {
    const geom = geomOf(doc), bars = threadBars(doc, geom);
    const targets = new Set(bars.forks.flatMap(f => f.drops.map(d => d.target)));
    // the next bar whose source is not itself waiting to be placed
    const pending = (id: string) => targets.has(id) && !done.has(id);
    const f = bars.forks.find(b => b.drops.some(d => !done.has(d.target)) && (() => { const sl = laneOfNode(doc, b.from); return !sl || (!pending(sl.id) && !(sl.tgroup && pending(sl.tgroup))); })());
    if (!f) break;
    for (const d of f.drops) {
      if (done.has(d.target)) continue;
      done.add(d.target);
      const dy = Math.round(f.y + FORK_GAP - d.y2);
      if (!dy) continue;
      const t = node(doc, d.target)!;
      const ids = new Set<string>([t.id]);
      if (t.kind === 'tgroup') for (const n of doc.nodes) if (n.tgroup === t.id) ids.add(n.id);
      for (const n of doc.nodes) if (n.kind === 'step' && n.lane && ids.has(n.lane)) ids.add(n.id);
      for (const n of doc.nodes) if (ids.has(n.id)) n.y += dy;
      moved = true;
      // a lane that moved down inside its group: the group grows to keep it
      const g = t.kind === 'lane' && t.tgroup ? node(doc, t.tgroup) : null;
      if (g) g.h = Math.max(geom.get(g.id)?.h ?? g.h ?? 0, t.y + (geom.get(t.id)?.h ?? t.h ?? 0) + 40 - g.y);
    }
  }
  return moved;
}

/**
 * Lays a thread diagram out along time: started lanes sit right after their parent (unless the user
 * ordered the lanes by hand), and each begins just below the bar that starts it.
 */
export function layoutThreads(doc: Doc, reorder = doc.laneOrder !== 'manual'): boolean {
  if (doc.type !== 'threads') return false;
  let moved = false;
  if (reorder) moved = orderLanes(doc, computeGeom(doc)) || moved;
  moved = placeStartedLanes(doc, computeGeom) || moved;
  return moved;
}
