/* ------------------------------------------------------------------------------------------------
   Geometric checks for a laid-out thread tree. Pure: it looks only at the geometry.
   Used by the tests (the automatic layout must give no issues) and by the "To check" list
   (after a manual drag, overlaps show up there).
   ------------------------------------------------------------------------------------------------ */
import type { Pt } from './routing';
import { rectsOverlap, segHitsRect, type LabelRect } from './threadRoute';
import type { TreeGeom } from './threadTreeLayout';

export interface GeomIssue { kind: 'box-box' | 'text' | 'line-box' | 'line-line' | 'frame' | 'lane'; text: string; ids: string[] }

type Seg = { p: Pt; q: Pt; owner: string; kind: string };

const segsOf = (g: TreeGeom): Seg[] => {
  const out: Seg[] = [];
  for (const p of g.paths) for (let i = 1; i < p.pts.length; i++) out.push({ p: p.pts[i - 1], q: p.pts[i], owner: p.id, kind: p.type });
  return out;
};
/** every drawn line a label must keep off: paths, branch lines, end and close bars, frame borders */
const allLines = (g: TreeGeom): Seg[] => {
  const out = segsOf(g);
  for (const l of g.lanes) out.push({ p: [l.x1, l.y], q: [l.x2, l.y], owner: 'lane:' + l.branchId, kind: 'branch' });
  for (const b of g.bars) out.push({ p: [b.x, b.y1], q: [b.x, b.y2], owner: b.owner, kind: 'bar' });
  for (const f of g.frames) {
    const c: Pt[] = [[f.x, f.y], [f.x + f.w, f.y], [f.x + f.w, f.y + f.h], [f.x, f.y + f.h]];
    for (let i = 0; i < 4; i++) out.push({ p: c[i], q: c[(i + 1) % 4], owner: 'frame:' + f.objectId, kind: 'frame' });
  }
  return out;
};
const shrink = (r: LabelRect, m: number): LabelRect => ({ x: r.x + m, y: r.y + m, w: r.w - 2 * m, h: r.h - 2 * m });
const inside = (a: LabelRect, b: LabelRect, m = 0) => a.x >= b.x - m && a.y >= b.y - m && a.x + a.w <= b.x + b.w + m && a.y + a.h <= b.y + b.h + m;

/** two segments that lie on each other (same direction, within 3 px, overlapping by more than 2 px) */
function merged(a: Seg, b: Seg): boolean {
  const hA = a.p[1] === a.q[1], hB = b.p[1] === b.q[1], vA = a.p[0] === a.q[0], vB = b.p[0] === b.q[0];
  if (hA && hB && Math.abs(a.p[1] - b.p[1]) < 3) {
    const lo = Math.max(Math.min(a.p[0], a.q[0]), Math.min(b.p[0], b.q[0])), hi = Math.min(Math.max(a.p[0], a.q[0]), Math.max(b.p[0], b.q[0]));
    return hi - lo > 2;
  }
  if (vA && vB && Math.abs(a.p[0] - b.p[0]) < 3) {
    const lo = Math.max(Math.min(a.p[1], a.q[1]), Math.min(b.p[1], b.q[1])), hi = Math.min(Math.max(a.p[1], a.q[1]), Math.max(b.p[1], b.q[1]));
    return hi - lo > 2;
  }
  return false;
}

export function checkTreeGeom(g: TreeGeom): GeomIssue[] {
  const out: GeomIssue[] = [];
  const boxes = g.boxes;
  // boxes
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++)
    if (rectsOverlap(boxes[i], boxes[j], 2)) out.push({ kind: 'box-box', text: `Boxes ${boxes[i].method} and ${boxes[j].method} overlap.`, ids: [boxes[i].id, boxes[j].id] });
  // labels: against each other, boxes and every line
  const lines = allLines(g);
  for (let i = 0; i < g.texts.length; i++) {
    const t = g.texts[i];
    for (let j = i + 1; j < g.texts.length; j++) if (rectsOverlap(t, g.texts[j], 0)) out.push({ kind: 'text', text: `Labels "${t.text}" and "${g.texts[j].text}" overlap.`, ids: [t.owner, g.texts[j].owner] });
    for (const b of boxes) if (rectsOverlap(t, b, 0)) out.push({ kind: 'text', text: `Label "${t.text}" covers box ${b.method}.`, ids: [t.owner, b.id] });
    for (const s of lines) if (segHitsRect(s.p, s.q, t, 0)) out.push({ kind: 'text', text: `Label "${t.text}" crosses a line.`, ids: [t.owner, s.owner] });
  }
  // lines through boxes (a line may touch the boxes at its two ends; a branch line runs through its own boxes)
  for (const p of g.paths) for (let i = 1; i < p.pts.length; i++)
    for (const b of boxes) {
      if (p.ends.includes(b.id)) continue;
      if (segHitsRect(p.pts[i - 1], p.pts[i], shrink(b, 1))) { out.push({ kind: 'line-box', text: `A line goes through box ${b.method}.`, ids: [p.id, b.id] }); break; }
    }
  for (const l of g.lanes) for (const b of boxes) if (b.branchId !== l.branchId && segHitsRect([l.x1, l.y], [l.x2, l.y], shrink(b, 1)))
    out.push({ kind: 'line-box', text: `A branch line goes through box ${b.method}.`, ids: ['lane:' + l.branchId, b.id] });
  // lines on top of each other
  const segs = segsOf(g);
  for (const l of g.lanes) segs.push({ p: [l.x1, l.y], q: [l.x2, l.y], owner: 'lane:' + l.branchId, kind: 'branch' });
  for (let i = 0; i < segs.length; i++) for (let j = i + 1; j < segs.length; j++) {
    const a = segs[i], b = segs[j];
    if (a.owner === b.owner) continue;
    // a start arc runs into its own branch line: that is where it joins
    if (merged(a, b)) out.push({ kind: 'line-line', text: 'Two lines run on top of each other.', ids: [a.owner, b.owner] });
  }
  // frames: nested or apart; each box fully in or fully out; their own lanes' boxes inside
  for (let i = 0; i < g.frames.length; i++) for (let j = i + 1; j < g.frames.length; j++) {
    const a = g.frames[i], b = g.frames[j];
    if (rectsOverlap(a, b, 0) && !inside(a, b) && !inside(b, a)) out.push({ kind: 'frame', text: 'Two lifetime frames cross.', ids: [a.objectId, b.objectId] });
  }
  for (const f of g.frames) for (const b of boxes) {
    const own = f.lanes.includes(b.branchId);
    if (own && !inside(b, f)) out.push({ kind: 'frame', text: `Box ${b.method} sticks out of its frame.`, ids: [f.objectId, b.id] });
    if (!own && rectsOverlap(b, f, 0) && !inside(f, b)) out.push({ kind: 'frame', text: `Box ${b.method} overlaps a frame it is not in.`, ids: [f.objectId, b.id] });
  }
  // lanes: one branch per lane, boxes on their lane
  const ls = [...g.lanes].sort((a, b) => a.top - b.top);
  for (let i = 1; i < ls.length; i++) if (ls[i].top < ls[i - 1].bottom) out.push({ kind: 'lane', text: 'Two branches share a lane.', ids: [ls[i - 1].branchId, ls[i].branchId] });
  for (const b of boxes) {
    const l = g.lanes.find(x => x.branchId === b.branchId);
    if (l && (b.y < l.top - 0.5 || b.y + b.h > l.bottom + 0.5)) out.push({ kind: 'lane', text: `Box ${b.method} is off its lane.`, ids: [b.id] });
  }
  return out;
}
