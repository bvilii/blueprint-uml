import type { Pt } from './routing';

/* Small geometry helpers for laying out thread diagrams: tracks for lines, and label rectangles
   that keep clear of boxes, lines and each other. */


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
