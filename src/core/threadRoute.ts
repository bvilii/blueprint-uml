import type { Doc, REdge } from './doc';
import type { Geom } from './geometry';
import { F_ELABEL, tw } from './measure';
import type { Pt } from './routing';
import { ETYPES, arrowText } from './vocab';
import { spawnText } from './threadView';
import type { Side } from '../model/types';

/* ------------------------------------------------------------------------------------------------
   Arrow routing for thread diagrams, where many arrows cross lanes full of steps.
   - Every step, shared object, note and lane header is an obstacle: arrows go around them on an
     orthogonal grid built from the obstacles' outlines (A* with a penalty for each bend).
   - An arrow that starts or ends at a lane is attached to the lane's header, so it is always clear
     which lane it belongs to.
   - Arrows avoid running on top of each other, except access arrows into the same shared object,
     which are bundled: they share the last stretch and the entry point.
   - Labels (with the hand-off icon) are put where they overlap no box and no other label.
   ------------------------------------------------------------------------------------------------ */

export interface Route { pts: Pt[]; label?: { x: number; y: number; anchor: 'start' | 'middle' | 'end' }; icon?: Pt }
type Box = { x: number; y: number; w: number; h: number };

const M = 10;            // clearance around obstacles
const STUB = M + 4;      // first straight stretch out of a box
const BEND = 36;         // cost of a bend, in pixels
const SIDES: Side[] = ['top', 'right', 'bottom', 'left'];
const DIR: Record<Side, Pt> = { top: [0, -1], bottom: [0, 1], left: [-1, 0], right: [1, 0] };

/** the box an arrow attaches to: a lane's header, otherwise the whole box */
export function attachBox(doc: Doc, geom: Map<string, Geom>, id: string): Box | null {
  const g = geom.get(id); if (!g) return null;
  const n = doc.nodes.find(x => x.id === id);
  if (n?.kind === 'tgroup' && g.tg) return { x: g.x, y: g.y, w: g.w, h: g.tg.headH };
  return n?.kind === 'lane' && g.lane ? { x: g.x, y: g.y, w: g.w, h: g.lane.headH } : g;
}
const sidePt = (b: Box, s: Side, t: number): Pt =>
  s === 'top' ? [b.x + b.w * t, b.y] : s === 'bottom' ? [b.x + b.w * t, b.y + b.h] : s === 'left' ? [b.x, b.y + b.h * t] : [b.x + b.w, b.y + b.h * t];
const inside = (p: Pt, r: Box) => p[0] > r.x + 0.5 && p[0] < r.x + r.w - 0.5 && p[1] > r.y + 0.5 && p[1] < r.y + r.h - 0.5;
const inflate = (b: Box, m: number): Box => ({ x: b.x - m, y: b.y - m, w: b.w + 2 * m, h: b.h + 2 * m });

/** a small binary heap for A* */
class Heap { a: [number, number][] = [];
  push(k: number, v: number) { const a = this.a; a.push([k, v]); let i = a.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (a[p][0] <= a[i][0]) break; [a[p], a[i]] = [a[i], a[p]]; i = p; } }
  pop(): [number, number] | undefined { const a = this.a; if (!a.length) return; const top = a[0], last = a.pop()!; if (a.length) { a[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < a.length && a[l][0] < a[m][0]) m = l; if (r < a.length && a[r][0] < a[m][0]) m = r; if (m === i) break; [a[m], a[i]] = [a[i], a[m]]; i = m; } } return top; }
}

interface Port { side: Side; p: Pt; stub: Pt }
const portOf = (b: Box, side: Side, t: number): Port => { const p = sidePt(b, side, t), d = DIR[side]; return { side, p, stub: [p[0] + d[0] * STUB, p[1] + d[1] * STUB] }; };

/** used grid segments, by owner (an edge, or a bundle of access arrows into one object) */
type Used = Map<string, Set<string>>;
const segKey = (a: Pt, b: Pt) => { const [p, q] = a[0] < b[0] || (a[0] === b[0] && a[1] < b[1]) ? [a, b] : [b, a]; return `${p[0]},${p[1]},${q[0]},${q[1]}`; };

/** orthogonal A* from any of the start ports to any of the end ports, around the obstacles */
function search(starts0: Port[], ends0: Port[], obstacles: Box[], used: Used, owner: string): { path: Pt[]; s: Port; e: Port } | null {
  // a side whose first stretch would run into a neighbouring box is not used, unless no side is left
  const clear = (p: Port) => !obstacles.some(o => inside(p.stub, o));
  const starts = starts0.filter(clear).length ? starts0.filter(clear) : starts0, ends = ends0.filter(clear).length ? ends0.filter(clear) : ends0;
  const xs = new Set<number>(), ys = new Set<number>();
  for (const o of obstacles) { xs.add(o.x); xs.add(o.x + o.w); ys.add(o.y); ys.add(o.y + o.h); }
  for (const p of [...starts, ...ends]) { xs.add(p.stub[0]); ys.add(p.stub[1]); }
  const add = (set: Set<number>) => { const v = [...set].sort((a, b) => a - b), out = [...v]; for (let i = 1; i < v.length; i++) if (v[i] - v[i - 1] > 24) out.push((v[i] + v[i - 1]) / 2); return [...new Set(out)].sort((a, b) => a - b); };
  const X = add(xs), Y = add(ys), W = X.length, H = Y.length;
  const free = (p: Pt) => !obstacles.some(o => inside(p, o));
  const idx = (i: number, j: number) => j * W + i;
  const ix = new Map(X.map((v, i) => [v, i])), iy = new Map(Y.map((v, j) => [v, j]));
  // state = grid point × incoming direction (0 none, 1 horizontal, 2 vertical), so bends can be counted
  const N = W * H * 3, dist = new Float64Array(N).fill(Infinity), prev = new Int32Array(N).fill(-1);
  const heap = new Heap();
  const goal = new Map<number, Port>();
  for (const e of ends) goal.set(idx(ix.get(e.stub[0])!, iy.get(e.stub[1])!), e);
  const startOf = new Map<number, Port>();
  const gx = ends.reduce((s, e) => s + e.stub[0], 0) / ends.length, gy = ends.reduce((s, e) => s + e.stub[1], 0) / ends.length;
  for (const s of starts) {
    const k = idx(ix.get(s.stub[0])!, iy.get(s.stub[1])!), dir = s.side === 'left' || s.side === 'right' ? 1 : 2;
    const st = k * 3 + dir;
    if (dist[st] > 0) { dist[st] = 0; startOf.set(st, s); heap.push(Math.abs(s.stub[0] - gx) + Math.abs(s.stub[1] - gy), st); }
  }
  let found = -1;
  for (let it = heap.pop(); it; it = heap.pop()) {
    const [, st] = it, k = (st / 3) | 0, dir = st % 3, d = dist[st];
    if (goal.has(k)) {
      // the last stretch must come in along the end port's direction
      const e = goal.get(k)!, need = e.side === 'left' || e.side === 'right' ? 1 : 2;
      if (dir === need || dir === 0) { found = st; break; }
    }
    const i = k % W, j = (k / W) | 0;
    for (const [di, dj, nd] of [[1, 0, 1], [-1, 0, 1], [0, 1, 2], [0, -1, 2]] as const) {
      const ni = i + di, nj = j + dj;
      if (ni < 0 || nj < 0 || ni >= W || nj >= H) continue;
      const a: Pt = [X[i], Y[j]], b: Pt = [X[ni], Y[nj]];
      if (!free(b) || !free([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2])) continue;
      const len = Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]);
      const others = used.get(segKey(a, b));
      const shared = others && [...others].some(o => o !== owner) ? len * 2.5 : 0;
      const bundled = others?.has(owner) ? -len * 0.4 : 0;
      const cost = d + len + shared + bundled + (dir && dir !== nd ? BEND : 0);
      const ns = idx(ni, nj) * 3 + nd;
      if (cost < dist[ns]) { dist[ns] = cost; prev[ns] = st; heap.push(cost + Math.abs(b[0] - gx) + Math.abs(b[1] - gy), ns); }
    }
  }
  if (found < 0) return null;
  const pts: Pt[] = [];
  let st = found;
  while (st >= 0) { const k = (st / 3) | 0; pts.unshift([X[k % W], Y[(k / W) | 0]]); if (startOf.has(st)) break; st = prev[st]; }
  return { path: pts, s: startOf.get(st)!, e: goal.get((found / 3) | 0)! };
}

function simplify(pts: Pt[]): Pt[] {
  const out: Pt[] = [];
  for (const p of pts) { const q = out[out.length - 1]; if (!q || Math.abs(q[0] - p[0]) > 0.5 || Math.abs(q[1] - p[1]) > 0.5) out.push(p); }
  for (let i = out.length - 2; i > 0; i--) {
    const a = out[i - 1], b = out[i], c = out[i + 1];
    if ((Math.abs(a[0] - b[0]) < 0.5 && Math.abs(b[0] - c[0]) < 0.5) || (Math.abs(a[1] - b[1]) < 0.5 && Math.abs(b[1] - c[1]) < 0.5)) out.splice(i, 1);
  }
  return out;
}

const isAccess = (e: REdge) => !!ETYPES[e.type]?.access;
/** access arrows into the same shared object form one bundle */
const ownerOf = (e: REdge, doc: Doc) => {
  if (!isAccess(e) && e.type !== 'queue') return e.id;
  const sharedEnd = [e.to, e.from].find(id => doc.nodes.find(n => n.id === id)?.kind === 'shared');
  return sharedEnd ? 'to:' + sharedEnd : e.id;
};

/** routes every shown arrow of a thread diagram, then places the labels */
export function routeThreads(doc: Doc, geom: Map<string, Geom>, edges: REdge[]): Map<string, Route> {
  const boxes = new Map<string, Box>();
  for (const n of doc.nodes) { const b = attachBox(doc, geom, n.id); if (b) boxes.set(n.id, b); }
  const obstacles = [...boxes.values()].map(b => inflate(b, M));
  const used: Used = new Map();
  const out = new Map<string, Route>();
  const centre = (b: Box): Pt => [b.x + b.w / 2, b.y + b.h / 2];

  // 1. choose sides: the cheapest route from any side to any side, ends in the middle of their sides
  const chosen = new Map<string, { a: Side; b: Side; owner: string }>();
  const order = [...edges].sort((x, y) => Number(isAccess(x)) - Number(isAccess(y)));   // hand-offs first, they matter most
  for (const e of order) {
    const A = boxes.get(e.from), B = boxes.get(e.to);
    if (!A || !B || e.from === e.to) continue;
    const owner = ownerOf(e, doc);
    const sa = e.fromAnchor ? [e.fromAnchor.side] : SIDES, sb = e.toAnchor ? [e.toAnchor.side] : SIDES;
    const r = search(sa.map(s => portOf(A, s, 0.5)), sb.map(s => portOf(B, s, 0.5)), obstacles, used, owner);
    if (r) chosen.set(e.id, { a: r.s.side, b: r.e.side, owner });
  }
  // 2. spread the ends that share a side (bundled access arrows keep one shared entry point)
  const slots = new Map<string, { e: REdge; end: 'a' | 'b'; key: number; owner: string }[]>();
  for (const e of order) {
    const c = chosen.get(e.id); if (!c) continue;
    for (const end of ['a', 'b'] as const) {
      const id = end === 'a' ? e.from : e.to, other = boxes.get(end === 'a' ? e.to : e.from)!, side = c[end];
      const k = id + '|' + side, horiz = side === 'top' || side === 'bottom';
      if (!slots.has(k)) slots.set(k, []);
      slots.get(k)!.push({ e, end, key: horiz ? centre(other)[0] : centre(other)[1], owner: c.owner });
    }
  }
  const tOf = new Map<string, number>();
  for (const [k, list] of slots) {
    const [id, side] = k.split('|'), b = boxes.get(id)!, len = side === 'top' || side === 'bottom' ? b.w : b.h;
    // one slot per bundle
    const groups: string[] = [];
    list.sort((x, y) => x.key - y.key).forEach(s => { const g = s.owner.startsWith('to:') && s.owner === 'to:' + id ? s.owner : s.e.id + s.end; if (!groups.includes(g)) groups.push(g); });
    const n = groups.length, gap = Math.min(22, len / (n + 1));
    list.forEach(s => {
      const g = s.owner.startsWith('to:') && s.owner === 'to:' + id ? s.owner : s.e.id + s.end;
      tOf.set(s.e.id + s.end, 0.5 + (groups.indexOf(g) - (n - 1) / 2) * gap / len);
    });
  }
  // 3. route again with the final ends, marking the track each arrow takes
  for (const e of order) {
    const c = chosen.get(e.id); if (!c) continue;
    const A = boxes.get(e.from)!, B = boxes.get(e.to)!;
    const ta = e.fromAnchor?.t ?? tOf.get(e.id + 'a') ?? 0.5, tb = e.toAnchor?.t ?? tOf.get(e.id + 'b') ?? 0.5;
    const pa = portOf(A, c.a, ta), pb = portOf(B, c.b, tb);
    const r = search([pa], [pb], obstacles, used, c.owner);
    const pts = simplify(r ? [pa.p, ...r.path, pb.p] : [pa.p, pa.stub, pb.stub, pb.p]);
    // mark the grid stretches this arrow uses, so later arrows keep off them (or join them, in a bundle)
    if (r) for (let i = 1; i < r.path.length; i++) { const k = segKey(r.path[i - 1], r.path[i]); if (!used.has(k)) used.set(k, new Set()); used.get(k)!.add(c.owner); }
    out.set(e.id, { pts });
  }
  // a transition back into the same state: a small loop over its top-right corner
  for (const e of edges) {
    const b = e.from === e.to ? boxes.get(e.from) : null;
    if (b) out.set(e.id, { pts: [[b.x + b.w * 0.7, b.y], [b.x + b.w * 0.7, b.y - 26], [b.x + b.w + 26, b.y - 26], [b.x + b.w + 26, b.y + b.h * 0.35], [b.x + b.w, b.y + b.h * 0.35]] });
  }
  // lane borders (and thread group borders): a label stays on one side of them
  const borders = doc.nodes.filter(n => n.kind === 'lane' || n.kind === 'tgroup').map(n => geom.get(n.id)!).filter(Boolean);
  placeLabels(doc, edges, out, [...boxes.values()], borders);
  return out;
}

/* ---------- labels ---------- */
type Rect = { x1: number; y1: number; x2: number; y2: number };
const overlapArea = (a: Rect, b: Rect) => Math.max(0, Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1)) * Math.max(0, Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1));
const ICON_R = 8.5;

/** the label box and icon box for a label placed at point P on a horizontal or vertical stretch */
function candidate(P: Pt, horiz: boolean, textW: number, hasIcon: boolean, above: boolean, lift = 0, before = false): { label?: Route['label']; icon?: Pt; rects: Rect[] } {
  const rects: Rect[] = [];
  const icon: Pt | undefined = hasIcon ? P : undefined;
  if (icon) rects.push({ x1: P[0] - ICON_R, y1: P[1] - ICON_R, x2: P[0] + ICON_R, y2: P[1] + ICON_R });
  if (!textW) return { icon, rects };
  let label: Route['label'];
  if (horiz) {
    // over or under the line, starting just after the icon
    // after the icon, or (before) ending just before it
    const x = before ? P[0] - (hasIcon ? ICON_R + 6 : 0) - textW : P[0] + (hasIcon ? ICON_R + 6 : -textW / 2), y = above ? P[1] - 6 - lift : P[1] + 15 + lift;
    // before the icon the text is anchored at its end, so it stops short of the icon whatever its drawn width
    label = before ? { x: x + textW, y, anchor: 'end' } : { x, y, anchor: 'start' };
    rects.push({ x1: x - 1, y1: y - 12, x2: x + textW + 1, y2: y + 4 });
  } else {
    const x = above ? P[0] + (hasIcon ? ICON_R + 4 : 6) : P[0] - (hasIcon ? ICON_R + 4 : 6) - textW, y = P[1] + 4 + (lift ? (above ? -lift : lift) : 0);
    label = above ? { x, y, anchor: 'start' } : { x: x + textW, y, anchor: 'end' };
    rects.push({ x1: x - 1, y1: y - 12, x2: x + textW + 1, y2: y + 4 });
  }
  return { label, icon, rects };
}

function placeLabels(doc: Doc, edges: REdge[], routes: Map<string, Route>, boxes: Box[], borders: Box[] = []): void {
  const taken: Rect[] = boxes.map(b => ({ x1: b.x - 2, y1: b.y - 2, x2: b.x + b.w + 2, y2: b.y + b.h + 2 }));
  const lines: [Pt, Pt][] = [];
  for (const r of routes.values()) for (let i = 1; i < r.pts.length; i++) lines.push([r.pts[i - 1], r.pts[i]]);
  const crossLen = (R: Rect) => lines.reduce((s, [a, b]) => {
    const x1 = Math.max(Math.min(a[0], b[0]), R.x1), x2 = Math.min(Math.max(a[0], b[0]), R.x2), y1 = Math.max(Math.min(a[1], b[1]), R.y1), y2 = Math.min(Math.max(a[1], b[1]), R.y2);
    return s + (x1 <= x2 && y1 <= y2 ? Math.max(x2 - x1, y2 - y1, 1) : 0);
  }, 0);
  // longer labels first: they have the fewest places to go
  const list = edges.filter(e => routes.has(e.id)).sort((a, b) => (b.label || '').length - (a.label || '').length);
  for (const e of list) {
    const r = routes.get(e.id)!, T = ETYPES[e.type] || {}, text = e.protocol || e.port ? arrowText(e) : spawnText(e);
    const hasIcon = !!T.icon, textW = text ? Math.ceil(tw(text, F_ELABEL)) + 2 : 0;
    if (!hasIcon && !textW) continue;
    let best: { score: number; c: ReturnType<typeof candidate> } | null = null;
    const total = r.pts.slice(1).reduce((s, p, i) => s + Math.abs(p[0] - r.pts[i][0]) + Math.abs(p[1] - r.pts[i][1]), 0);
    let run = 0;
    for (let i = 1; i < r.pts.length; i++) {
      const a = r.pts[i - 1], b = r.pts[i], len = Math.abs(b[0] - a[0]) + Math.abs(b[1] - a[1]), horiz = Math.abs(b[1] - a[1]) < 0.5;
      // every 8px along the stretch (at most 60 places), so a label finds a gap even between close boxes
      const steps = Math.min(60, Math.max(1, Math.floor(len / 8)));
      for (let q = 0; q <= steps; q++) {
        const f = steps ? q / steps : 0.5, along = run + f * len;
        if (along < 16 || total - along < 22) continue;   // not on top of the ends
        const P: Pt = [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
        // right by the line first; further off (up to 36px) only when nothing closer is free
        for (const [above, lift, before] of [[true, 0, false], [false, 0, false], [true, 0, true], [false, 0, true], [true, 12, false], [false, 12, false], [true, 12, true], [false, 12, true], [true, 24, false], [false, 24, false], [true, 36, false], [false, 36, false]] as const) {
          if ((lift || before) && !textW) continue;
          if (before && !horiz) continue;
          const c = candidate(P, horiz, textW, hasIcon, above, lift, before);
          let score = Math.abs(along - total / 2) * 0.02 + lift * 1.5;
          for (const R of c.rects) {
            for (const t of taken) score += overlapArea(R, t) * 50;
            // across a lane's or group's side edge: as bad as covering a box
            for (const b of borders) for (const x of [b.x, b.x + b.w]) if (R.x1 < x && R.x2 > x && R.y2 > b.y && R.y1 < b.y + b.h) score += (R.y2 - R.y1) * Math.min(x - R.x1, R.x2 - x) * 50;
            if (R !== c.rects[0] || !hasIcon) score += crossLen(R) * 2;   // the icon sits on its own line
          }
          if (!best || score < best.score) best = { score, c };
        }
      }
      run += len;
    }
    if (!best) { const m = r.pts[Math.floor(r.pts.length / 2)]; best = { score: 0, c: candidate(m, true, textW, hasIcon, true) }; }
    r.label = best.c.label; r.icon = best.c.icon;
    taken.push(...best.c.rects);
  }
}

/* ------------------------------------------------------------------------------------------------
   Helpers for the thread tree (format 11): hand-off and stop lines run orthogonally in the gaps
   between lanes and in the channels between columns. Parallel stretches get their own track.
   ------------------------------------------------------------------------------------------------ */

/** Interval tracks: each interval gets the lowest track no overlapping interval uses. Returns track numbers in input order. */
export function allocTracks(intervals: { a: number; b: number }[], gap = 0.05): number[] {
  const order = intervals.map((_, i) => i).sort((i, j) => intervals[i].a - intervals[j].a || intervals[i].b - intervals[j].b);
  const ends: number[] = [];   // the right end of the last interval on each track
  const out = new Array<number>(intervals.length).fill(0);
  for (const i of order) {
    const { a, b } = intervals[i];
    let t = ends.findIndex(e => e + gap < Math.min(a, b));
    if (t < 0) { t = ends.length; ends.push(0); }
    ends[t] = Math.max(a, b); out[i] = t;
  }
  return out;
}

export interface LabelRect { x: number; y: number; w: number; h: number }
export const rectsOverlap = (a: LabelRect, b: LabelRect, m = 0): boolean =>
  a.x < b.x + b.w + m && b.x < a.x + a.w + m && a.y < b.y + b.h + m && b.y < a.y + a.h + m;
/** does the segment p–q pass through rect r (axis-aligned segments and short polyline pieces) */
export function segHitsRect(p: Pt, q: Pt, r: LabelRect, m = 0): boolean {
  const x1 = r.x - m, y1 = r.y - m, x2 = r.x + r.w + m, y2 = r.y + r.h + m;
  // Liang–Barsky clipping
  let t0 = 0, t1 = 1;
  const dx = q[0] - p[0], dy = q[1] - p[1];
  for (const [pp, qq] of [[-dx, p[0] - x1], [dx, x2 - p[0]], [-dy, p[1] - y1], [dy, y2 - p[1]]] as const) {
    if (pp === 0) { if (qq <= 0) return false; continue; }
    const t = qq / pp;
    if (pp < 0) { if (t > t1) return false; if (t > t0) t0 = t; } else { if (t < t0) return false; if (t < t1) t1 = t; }
  }
  return t1 - t0 > 1e-6;
}

/**
 * Puts a label of size w×h beside a horizontal stretch (y, from x1 to x2): above it first,
 * then below, sliding along; the first place that covers no obstacle and no line wins.
 */
export function placeOnStretch(y: number, x1: number, x2: number, w: number, h: number, free: (r: LabelRect) => boolean, sides: ('above' | 'below')[] = ['above', 'below']): LabelRect {
  const lo = Math.min(x1, x2) + 6, hi = Math.max(x1, x2) - 6 - w;
  const xs: number[] = [];
  for (let x = lo; x <= hi; x += 6) xs.push(x);
  if (!xs.length) xs.push(lo);
  for (const side of sides) for (const x of xs) {
    const r = { x, y: side === 'above' ? y - h - 2 : y + 2, w, h };
    if (free(r)) return r;
  }
  return { x: xs[0], y: y - h - 2, w, h };
}
