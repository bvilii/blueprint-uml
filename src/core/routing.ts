import type { Doc, REdge } from './doc';
import type { Geom } from './geometry';
import type { Anchor, Side } from '../model/types';
import { ETYPES } from './vocab';
import { clamp } from './vocab';

/* ------------------------------------------------------------------------------------------------
   Arrow routing, ported unchanged. Edge ends sit on a side of the box at a fraction t along it.
   A locked end (e.fromAnchor / e.toAnchor = {side, t}) stays where the user put it;
   free ends that share a side are spread out so they never meet in one point.
   ------------------------------------------------------------------------------------------------ */

export type Pt = [number, number];
type Box = { x: number; y: number; w: number; h: number };
export interface EndRec { a: { side: Side; t: number | null }; b: { side: Side; t: number | null }; overlap: boolean }

export const MARK_LEN: Record<string, number> = { tri: 13, triF: 13, diamond: 18, diamondF: 18, arrow: 0, dot: 8 };
export const SIDE_DIR: Record<Side, Pt> = { top: [0, -1], bottom: [0, 1], left: [-1, 0], right: [1, 0] };

export function clipRect(R: Box, px: number, py: number): Pt {
  const cx = R.x + R.w / 2, cy = R.y + R.h / 2, dx = px - cx, dy = py - cy;
  if (!dx && !dy) return [cx, cy];
  const s = Math.min((R.w / 2) / Math.abs(dx || 1e-9), (R.h / 2) / Math.abs(dy || 1e-9));
  return [cx + dx * s, cy + dy * s];
}
export function sidePoint(g: Box, side: Side, t: number): Pt {
  if (side === 'top') return [g.x + g.w * t, g.y];
  if (side === 'bottom') return [g.x + g.w * t, g.y + g.h];
  if (side === 'left') return [g.x, g.y + g.h * t];
  return [g.x + g.w, g.y + g.h * t];
}
function autoSides(A: Box, B: Box): [Side, Side] | null {
  const gapY = Math.max(B.y - (A.y + A.h), A.y - (B.y + B.h));
  const gapX = Math.max(B.x - (A.x + A.w), A.x - (B.x + B.w));
  if (gapY > 0 && (gapY >= gapX || gapX <= 0)) return B.y > A.y ? ['bottom', 'top'] : ['top', 'bottom'];
  if (gapX > 0) return B.x > A.x ? ['right', 'left'] : ['left', 'right'];
  return null;
}
function facingSide(G: Box, p: Pt): Side {
  const dx = p[0] - (G.x + G.w / 2), dy = p[1] - (G.y + G.h / 2);
  return Math.abs(dx) / G.w > Math.abs(dy) / G.h ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'bottom' : 'top');
}

export function computeEnds(doc: Doc, geom: Map<string, Geom>): Map<string, EndRec> {
  const ends = new Map<string, EndRec>();
  const groups = new Map<string, { end: { t: number | null }; key: number }[]>();
  const center = (g: Box): Pt => [g.x + g.w / 2, g.y + g.h / 2];
  for (const e of doc.edges) {
    const A = geom.get(e.from), B = geom.get(e.to);
    if (!A || !B || e.from === e.to) continue;
    const auto = autoSides(A, B);
    const sa = e.fromAnchor?.side || (auto ? auto[0] : facingSide(A, center(B)));
    const sb = e.toAnchor?.side || (auto ? auto[1] : facingSide(B, center(A)));
    const rec: EndRec = { a: { side: sa, t: e.fromAnchor?.t ?? null }, b: { side: sb, t: e.toAnchor?.t ?? null }, overlap: !auto };
    ends.set(e.id, rec);
    ([[rec.a, e.from, B], [rec.b, e.to, A]] as const).forEach(([end, nid, other]) => {
      if (end.t != null) return;
      const k = nid + '|' + end.side, horiz = end.side === 'top' || end.side === 'bottom';
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k)!.push({ end, key: horiz ? other.x + other.w / 2 : other.y + other.h / 2 });
    });
  }
  groups.forEach((list, k) => {
    const [nid, side] = k.split('|'), g = geom.get(nid)!;
    const len = side === 'top' || side === 'bottom' ? g.w : g.h;
    list.sort((a, b) => a.key - b.key);
    const n = list.length, gap = Math.min(26, len / (n + 1));
    list.forEach((it, i) => { it.end.t = 0.5 + (i - (n - 1) / 2) * gap / len; });
  });
  return ends;
}

function simplify(pts: Pt[]): Pt[] {
  const out: Pt[] = [];
  for (const p of pts) {
    const q = out[out.length - 1];
    if (q && Math.abs(q[0] - p[0]) < 0.5 && Math.abs(q[1] - p[1]) < 0.5) continue;
    out.push(p);
  }
  for (let i = out.length - 2; i > 0; i--) {
    const a = out[i - 1], b = out[i], c = out[i + 1];
    if ((Math.abs(a[0] - b[0]) < 0.5 && Math.abs(b[0] - c[0]) < 0.5) || (Math.abs(a[1] - b[1]) < 0.5 && Math.abs(b[1] - c[1]) < 0.5)) out.splice(i, 1);
  }
  return out;
}

function orthoRoute(P0: Pt, s0: Side, P1: Pt, s1: Side, A: Box, B: Box, m0 = 0, m1 = 0): Pt[] {
  const d0 = SIDE_DIR[s0], d1 = SIDE_DIR[s1];
  // the short stubs out of each box must not cross when two facing boxes sit closer than two stubs apart,
  // or the router thinks they face away and takes a detour around them
  // m0 / m1: arrowhead or diamond length at each end, so a short gap still leaves room for the marker before the jog
  let st0 = 18, st1 = 18;
  const facingGap = d0[0] === -d1[0] && d0[1] === -d1[1] ? (P1[0] - P0[0]) * d0[0] + (P1[1] - P0[1]) * d0[1] : -1;
  if (facingGap > 0 && facingGap < 36) {
    const free = facingGap - m0 - m1;
    if (free > 0) { st0 = m0 + free / 2; st1 = m1 + free / 2; } else st0 = st1 = facingGap / 2;
  }
  const S0: Pt = [P0[0] + d0[0] * st0, P0[1] + d0[1] * st0], S1: Pt = [P1[0] + d1[0] * st1, P1[1] + d1[1] * st1];
  const v0 = d0[0] === 0, v1 = d1[0] === 0;
  let mid: Pt[];
  if (v0 && v1) {
    if ((S1[1] - S0[1]) * d0[1] >= 0 && (S0[1] - S1[1]) * d1[1] >= 0) { const my = (S0[1] + S1[1]) / 2; mid = [[S0[0], my], [S1[0], my]]; }
    else if (d0[1] === d1[1]) { const y = d0[1] < 0 ? Math.min(S0[1], S1[1]) : Math.max(S0[1], S1[1]); mid = [[S0[0], y], [S1[0], y]]; }
    else {
      const gl = Math.min(A.x + A.w, B.x + B.w), gr = Math.max(A.x, B.x);
      const mx = gr - gl > 20 ? (gl + gr) / 2 : Math.max(A.x + A.w, B.x + B.w) + 30;
      mid = [[S0[0], S0[1]], [mx, S0[1]], [mx, S1[1]]];
    }
  } else if (!v0 && !v1) {
    if ((S1[0] - S0[0]) * d0[0] >= 0 && (S0[0] - S1[0]) * d1[0] >= 0) { const mx = (S0[0] + S1[0]) / 2; mid = [[mx, S0[1]], [mx, S1[1]]]; }
    else if (d0[0] === d1[0]) { const x = d0[0] < 0 ? Math.min(S0[0], S1[0]) : Math.max(S0[0], S1[0]); mid = [[x, S0[1]], [x, S1[1]]]; }
    else {
      const gt = Math.min(A.y + A.h, B.y + B.h), gb = Math.max(A.y, B.y);
      const my = gb - gt > 20 ? (gt + gb) / 2 : Math.max(A.y + A.h, B.y + B.h) + 30;
      mid = [[S0[0], my], [S1[0], my]];
    }
  } else if (v0) mid = [[S0[0], S1[1]]];
  else mid = [[S1[0], S0[1]]];
  return simplify([P0, S0, ...mid, S1, P1]);
}

export function edgePoints(doc: Doc, geom: Map<string, Geom>, ends: Map<string, EndRec>, e: REdge): Pt[] | null {
  const A = geom.get(e.from), B = geom.get(e.to);
  if (!A || !B) return null;
  if (e.from === e.to) {
    const x = A.x + A.w, y = A.y;
    return [[x - 24, y], [x - 24, y - 28], [x + 28, y - 28], [x + 28, y + 24], [x, y + 24]];
  }
  const acx = A.x + A.w / 2, acy = A.y + A.h / 2, bcx = B.x + B.w / 2, bcy = B.y + B.h / 2;
  const r = ends.get(e.id);
  if (doc.routing === 'straight' || !r) {
    const pa = e.fromAnchor ? sidePoint(A, e.fromAnchor.side, e.fromAnchor.t) : null;
    const pb = e.toAnchor ? sidePoint(B, e.toAnchor.side, e.toAnchor.t) : null;
    return [pa || clipRect(A, ...(pb || [bcx, bcy])), pb || clipRect(B, ...(pa || [acx, acy]))];
  }
  if (r.overlap && !e.fromAnchor && !e.toAnchor) return [clipRect(A, bcx, bcy), clipRect(B, acx, acy)];
  const P0 = sidePoint(A, r.a.side, r.a.t!), P1 = sidePoint(B, r.b.side, r.b.t!);
  // facing ends that are only a few pixels apart: slide a free end so the line runs straight instead of jogging
  const opp: Record<Side, Side> = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' };
  if (opp[r.a.side] === r.b.side) {
    const ax = r.a.side === 'top' || r.a.side === 'bottom' ? 0 : 1;
    const inside = (g: Box, v: number) => ax === 0 ? v > g.x + g.w * 0.05 && v < g.x + g.w * 0.95 : v > g.y + g.h * 0.05 && v < g.y + g.h * 0.95;
    if (Math.abs(P0[ax] - P1[ax]) < 16) {
      if (!e.toAnchor && inside(B, P0[ax])) P1[ax] = P0[ax];
      else if (!e.fromAnchor && inside(A, P1[ax])) P0[ax] = P1[ax];
    }
  }
  const T = ETYPES[e.type] || {};
  return orthoRoute(P0, r.a.side, P1, r.b.side, A, B, T.start ? MARK_LEN[T.start] : 0, T.end ? MARK_LEN[T.end] : 0);
}

/** nearest point on a box's outline, snapped to the 10px grid and to the side's middle */
export function perimeterAnchor(g: Box, p: Pt, exact?: boolean, alignTo?: Pt | null): Anchor {
  let best: { side: Side; t: number; d: number; horiz: boolean } | null = null;
  for (const side of ['top', 'bottom', 'left', 'right'] as Side[]) {
    const horiz = side === 'top' || side === 'bottom';
    const t = clamp(horiz ? (p[0] - g.x) / g.w : (p[1] - g.y) / g.h, 0.06, 0.94);
    const q = sidePoint(g, side, t), d = Math.hypot(p[0] - q[0], p[1] - q[1]);
    if (!best || d < best.d) best = { side, t, d, horiz };
  }
  const b = best!;
  if (!exact) {
    // snap in world space: first onto the other end (a straight line), then the side's middle, then the 10px grid
    const o = b.horiz ? g.x : g.y, len = b.horiz ? g.w : g.h, c = o + len / 2;
    const al = alignTo ? alignTo[b.horiz ? 0 : 1] : null;
    let w = o + b.t * len;
    if (al != null && Math.abs(w - al) < 10 && al > o + len * 0.06 && al < o + len * 0.94) w = al;
    else if (Math.abs(w - c) < 9) w = c;
    else w = Math.round(w / 10) * 10;
    b.t = clamp((w - o) / len, 0.06, 0.94);
  }
  return { side: b.side, t: b.t };
}

export function unit(a: Pt, b: Pt): Pt { const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1; return [dx / l, dy / l]; }
