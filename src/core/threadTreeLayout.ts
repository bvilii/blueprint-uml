/* ------------------------------------------------------------------------------------------------
   Layout of a thread tree (format 11). Time runs left to right on a shared column grid.
   - Lanes: start-tree order, regrouped so each object's frame is one block (frames nest).
   - Columns: the smallest grid that keeps the order rules (see solveColumns).
   - Lines: start arcs leave the source box and curve into their branch; hand-off and stop lines
     run in the gap under (or over) the source lane, then down (or up) a channel between columns,
     and come in from the left. Parallel stretches get their own track.
   Deterministic: the same tree always gives the same picture.
   ------------------------------------------------------------------------------------------------ */
import type { DocTree } from './doc';
import { F_AKIND, F_BADGE, F_GLABEL, F_LIFE, F_SNAME, F_STEPM, F_STEREO, tw } from './measure';
import type { Pt } from './routing';
import { allocTracks, placeOnStretch, rectsOverlap, segHitsRect, type LabelRect } from './threadRoute';
import { branchLabel, callFlags, frameChain, frameTitle, indexTree, laneOrder, objectColors, objectLabel, type TreeIndex } from './threadTreeInfo';
import type { GroupColor, TreeLine } from '../model/types';

export const TL = {
  PAD: 24,          // around the picture
  BOX_H: 40,
  PX: 10,           // inside a box, left and right
  BOX_MIN: 96,
  COLGAP: 52,       // between columns
  GAP_MIN: 60,      // between lanes
  SEP: 26,          // more between lanes of two different families (neither parent and child nor siblings)
  TRACK: 10,        // a track for a line without a label
  TRACK_L: 22,      // a track whose line has a label
  HEAD_H: 24,       // a frame's header row
  FPAD: 10,         // a frame's inner margin
  R: 48,            // a start curve reaches at least this far right of where it leaves its box
  R_MAX: 150,       // and at most this far (about 1.2 times its drop in between)
  SLOT: 12,         // spacing of lines leaving one box side
  CH: 10,           // spacing of channel tracks
  CH_IN: 14,        // the channel track next to a column, from its left edge
  ENTRY: 8,         // a line coming into a box from the left: this far above or below the branch line
  BAR_H: 15,        // an end bar, above and below the branch line
  LEAD: 26,         // from the lane labels to the first column
  CHIP_H: 15,
};

export const KIND_LABEL: Record<string, string> = { platform: 'platform', virtual: 'virtual', edt: 'EDT', pool: 'pool' };
export const EXIT_TEXT = 'runs until app exit';
export const SWING_TEXT = 'started by Swing';

export interface TText extends LabelRect { text: string; font: string; cls: string; /** what it belongs to, for the checker */ owner: string }
export interface TChip { text: string; x: number; w: number; cls: string }
export interface TBox { id: string; branchId: string; objectId: string; x: number; y: number; w: number; h: number; color: GroupColor;
  method: string; obj: string; chips: TChip[]; foreign: boolean;
  /** its column's x, and the leftmost x it may move to */ gx: number; minX: number }
export interface TLane { branchId: string; index: number; y: number; top: number; bottom: number; x1: number; x2: number; color: GroupColor;
  end: 'bar' | 'exit' | 'open' | 'close'; barX: number | null }
export interface TFrame { objectId: string; x: number; y: number; w: number; h: number; color: GroupColor; title: string; closeX: number;
  depth: number; lanes: string[]; mark: Pt | null;
  /** placed and sized by hand (an object's `box`): drawn behind everything, laid out around nothing */ free?: boolean }
export interface TPath { id: string; type: 'start' | 'handoff' | 'stop' | 'mark'; d: string; pts: Pt[]; from: string; to: string;
  /** the boxes it may touch: where it starts and ends */ ends: string[] }
export interface TreeGeom {
  lanes: TLane[]; boxes: TBox[]; frames: TFrame[]; paths: TPath[]; texts: TText[];
  bars: { x: number; y1: number; y2: number; color: GroupColor | null; owner: string }[];
  width: number; height: number; cols: { x: number; w: number }[]; gutter: number;
}

/* ---------- columns ---------- */

export interface Columns { call: Map<string, number>; end: Map<string, number>; close: Map<string, number>; exit: number }

/** the frame a branch ends in (its own object's), if that object has a frame */
const ownFrame = (ix: TreeIndex, branchId: string): string | null => { const o = ix.branches.get(branchId)?.objectId; return o && ix.framed.has(o) ? o : null; };

/**
 * The column of every call, end bar and frame close bar: the smallest that keeps these rules.
 * - calls on a branch in order; a branch's first call after the call that starts it;
 * - a hand-off's target after its source; an end bar after the last call and after any stop into it;
 * - a frame's close bar after everything inside it; a frame's calls after the call that creates the object;
 * - nothing sits in the column of a start arc on the lanes the arc goes past (it would be crossed).
 */
export function solveColumns(t: DocTree, ix: TreeIndex, lanes: string[], lines = t.lines): Columns {
  const call = new Map(t.calls.map(c => [c.id, 0]));
  const end = new Map<string, number>(), close = new Map<string, number>();
  for (const b of t.branches) if (b.end === 'end' && !ownFrame(ix, b.id)) end.set(b.id, 0);
  for (const o of ix.framed) close.set(o, 0);
  const laneIx = new Map(lanes.map((b, i) => [b, i]));
  let changed = true;
  const atLeast = (m: Map<string, number>, k: string, v: number) => { if ((m.get(k) ?? 0) < v) { m.set(k, v); changed = true; } };
  const inFrame = (bId: string, o: string) => frameChain(ix, ix.branches.get(bId)?.objectId).includes(o);
  // the column of whatever ends a branch (its bar, or its frame's close bar)
  const endKey = (bId: string): [Map<string, number>, string] | null => {
    const b = ix.branches.get(bId); if (!b || b.end !== 'end') return null;
    const f = ownFrame(ix, bId);
    return f ? [close, f] : [end, bId];
  };
  // the vertical stretches that cross lanes: start arcs, and the marks from a birth box to its frame
  const crossers: { col: () => number; from: number; to: number }[] = [];
  for (const [bId, l] of ix.startOf) {
    const s = ix.calls.get(l.from)!, a = laneIx.get(s.branchId)!, z = laneIx.get(bId)!;
    crossers.push({ col: () => call.get(s.id)!, from: Math.min(a, z), to: Math.max(a, z) });
  }
  for (const o of ix.framed) {
    const born = ix.calls.get(ix.objects.get(o)!.bornAt || ''); if (!born) continue;
    const own = lanes.map((b, i) => [b, i] as const).filter(([b]) => inFrame(b, o)).map(([, i]) => i);
    if (!own.length) continue;
    const a = laneIx.get(born.branchId)!, lo = Math.min(...own), hi = Math.max(...own);
    if (a < lo) crossers.push({ col: () => call.get(born.id)!, from: a, to: lo });
    else if (a > hi) crossers.push({ col: () => call.get(born.id)!, from: hi, to: a });
  }
  for (let iter = 0; changed && iter < 400; iter++) {
    changed = false;
    for (const b of t.branches) {
      const list = ix.callsOf.get(b.id)!;
      const st = ix.startOf.get(b.id);
      let prev = st ? call.get(st.from)! : -1;
      for (const c of list) { atLeast(call, c.id, prev + 1); prev = call.get(c.id)!; }
      const ek = endKey(b.id);
      if (ek) atLeast(ek[0], ek[1], prev + 1);
    }
    for (const l of lines) {
      const s = call.get(l.from); if (s == null) continue;
      if (l.type === 'handoff' && call.has(l.to)) atLeast(call, l.to, s + 1);
      if (l.type === 'stop') { const ek = endKey(l.to); if (ek) atLeast(ek[0], ek[1], s + 1); }
    }
    for (const o of ix.framed) {
      const born = ix.calls.get(ix.objects.get(o)!.bornAt || '');
      const bc = born && !inFrame(born.branchId, o) ? call.get(born.id)! : null;
      for (const b of t.branches) {
        if (!inFrame(b.id, o)) continue;
        for (const c of ix.callsOf.get(b.id)!) { if (bc != null) atLeast(call, c.id, bc + 1); atLeast(close, o, call.get(c.id)! + 1); }
        const st = ix.startOf.get(b.id);
        if (st) atLeast(close, o, call.get(st.from)! + 2);
        if (end.has(b.id)) atLeast(close, o, end.get(b.id)! + 1);
      }
      for (const inner of ix.framed) if (inner !== o && frameChain(ix, inner).includes(o)) atLeast(close, o, close.get(inner)! + 1);
    }
    // the push rule
    for (const x of crossers) {
      const c = x.col();
      for (let li = x.from; li <= x.to; li++) {
        const bId = lanes[li];
        for (const k of ix.callsOf.get(bId)!) if (call.get(k.id) === c && li !== x.from && li !== x.to) atLeast(call, k.id, c + 1);
        // on the arc's own lanes (source and target) the arc only touches the source box; later calls are already after it
        if (li === x.from || li === x.to) continue;
        if (end.get(bId) === c) atLeast(end, bId, c + 1);
        const f = ownFrame(ix, bId);
        for (const o of f ? frameChain(ix, f) : []) if (close.get(o) === c) atLeast(close, o, c + 1);
      }
    }
  }
  // hand-offs that go round in a loop (one points back in time): lay out without them rather than stretch
  if (changed && lines.length) return solveColumns(t, ix, lanes, []);
  let exit = 0;
  for (const v of [...call.values(), ...end.values(), ...close.values()]) exit = Math.max(exit, v + 1);
  return { call, end, close, exit };
}

/* ---------- the whole picture ---------- */

interface Route { line: TreeLine; ls: number; lt: number; cs: number; ct: number; down: boolean; gap: number;
  hTrack: number; cTrack: number; exitSlot: number; entry: number; label: string; target: 'call' | 'bar' }

const chipW = (text: string) => Math.ceil(tw(text, F_BADGE)) + 10;

/** a folded frame's box and branch ids: the object's id behind a prefix */
export const FOLD_CALL = 'fold:', FOLD_BRANCH = 'foldb:';

/**
 * Folds each collapsed frame into one branch with one box. Lines from outside come into that box;
 * lines inside the frame go. Objects born inside are born at the box.
 */
export function foldTree(t: DocTree): DocTree {
  const ix0 = indexTree(t);
  const folded = t.objects.filter(o => o.collapsed && ix0.framed.has(o.id)).map(o => o.id);
  if (!folded.length) return t;
  // a folded frame inside another folded frame goes with the outer one
  const top = folded.filter(o => !frameChain(ix0, o).slice(0, -1).some(p => folded.includes(p)));
  const into = new Map<string, string>();   // branch id → the object whose fold takes it
  for (const b of t.branches) { const ch = frameChain(ix0, b.objectId); const f = ch.find(o => top.includes(o)); if (f) into.set(b.id, f); }
  const callInto = new Map<string, string>();
  for (const c of t.calls) { const f = into.get(c.branchId); if (f) callInto.set(c.id, f); }
  const mapCall = (id: string) => (callInto.has(id) ? FOLD_CALL + callInto.get(id) : id);
  const mapBranch = (id: string) => (into.has(id) ? FOLD_BRANCH + into.get(id) : id);
  const branches: DocTree['branches'] = [], calls: DocTree['calls'] = [];
  const done = new Set<string>();
  for (const b of t.branches) {
    const f = into.get(b.id);
    if (!f) { branches.push(b); continue; }
    if (done.has(f)) continue;
    done.add(f);
    const inner = t.branches.filter(x => into.get(x.id) === f), o = ix0.objects.get(f)!;
    const outer = frameChain(ix0, f).slice(0, -1).pop() || null;
    branches.push({ id: FOLD_BRANCH + f, threadId: '', name: inner.map(x => x.name || 'thread').join(', '), kind: inner[0].kind, color: inner[0].color,
      objectId: outer, end: inner.some(x => x.end === 'exit') ? 'exit' : inner.every(x => x.end === 'end') ? 'end' : null, reason: '' });
    calls.push({ id: FOLD_CALL + f, branchId: FOLD_BRANCH + f, objectId: o.id, method: inner.length + (inner.length === 1 ? ' thread' : ' threads') + ' (folded)' });
  }
  for (const c of t.calls) if (!callInto.has(c.id)) calls.push(c);
  const lines: DocTree['lines'] = [];
  const seen = new Set<string>();
  for (const l of t.lines) {
    const from = mapCall(l.from), to = l.type === 'handoff' ? mapCall(l.to) : mapBranch(l.to);
    const src = calls.find(c => c.id === from);
    if (!src || from === to || src.branchId === to) continue;
    const key = l.type + from + '>' + to;
    if (seen.has(key)) continue;
    seen.add(key);
    lines.push({ ...l, from, to });
  }
  const objects = t.objects.map(o => (o.bornAt && callInto.has(o.bornAt) ? { ...o, bornAt: mapCall(o.bornAt) } : o));
  return { objects, branches, calls, lines };
}

export function layoutTree(t0: DocTree): TreeGeom {
  const t = foldTree(t0);
  const ix = indexTree(t);
  const lanes = laneOrder(t, ix);
  const laneIx = new Map(lanes.map((b, i) => [b, i]));
  const cols = solveColumns(t, ix, lanes);
  const flags = callFlags(t, ix);
  const colors = objectColors(t);
  const frames = [...ix.framed].filter(o => lanes.some(b => frameChain(ix, ix.branches.get(b)!.objectId).includes(o)));
  const framesOf = (bId: string) => frameChain(ix, ix.branches.get(bId)?.objectId);

  /* boxes: their size */
  const boxSize = new Map<string, { w: number; chips: TChip[] }>();
  for (const c of t.calls) {
    const f = flags.get(c.id)!, chips: TChip[] = [];
    if (f.foreign) chips.push({ text: 'foreign thread', x: 0, w: chipW('foreign thread'), cls: 'foreign' });
    if (c.via === 'callback') chips.push({ text: 'via callback', x: 0, w: chipW('via callback'), cls: 'callback' });
    const o = ix.objects.get(c.objectId);
    const chipsW = chips.reduce((s, ch) => s + ch.w + 4, 0);
    const w = Math.max(TL.BOX_MIN, Math.ceil(Math.max(tw(c.method || '?', F_STEPM) + (chipsW ? 8 + chipsW : 0), tw(o ? objectLabel(o) : '?', F_STEREO))) + 2 * TL.PX);
    boxSize.set(c.id, { w, chips });
  }

  /* start arcs and birth marks: slots around the middle of the source box (bottom when going down, top when going up), the farthest leftmost */
  const slotsOf = new Map<string, { key: string; kind: 'arc' | 'mark'; id: string; order: number; down: boolean }[]>();
  const addSlot = (callId: string, s: { key: string; kind: 'arc' | 'mark'; id: string; order: number; down: boolean }) => {
    if (!slotsOf.has(callId)) slotsOf.set(callId, []); slotsOf.get(callId)!.push(s);
  };
  // a start line the user placed keeps its own spot (fromAt, 0..1 along the side); the rest share slots around the middle
  const placedAt = new Map<string, number>();
  for (const [bId, l] of ix.startOf) {
    const s = ix.calls.get(l.from)!, a = laneIx.get(s.branchId)!, z = laneIx.get(bId)!;
    if (l.fromAt != null) { placedAt.set('arc:' + l.id, l.fromAt); continue; }
    addSlot(s.id, { key: 'arc:' + l.id, kind: 'arc', id: l.id, order: Math.abs(z - a), down: z > a });
  }
  const frameLanes = new Map(frames.map(o => [o, lanes.filter(b => framesOf(b).includes(o))]));
  for (const o of frames) {
    const born = ix.calls.get(ix.objects.get(o)!.bornAt || ''); if (!born) continue;
    const own = frameLanes.get(o)!.map(b => laneIx.get(b)!), a = laneIx.get(born.branchId)!;
    const lo = Math.min(...own), hi = Math.max(...own);
    if (a >= lo && a <= hi) continue;
    // left of every arc into the frame, right of every arc that goes past it
    addSlot(born.id, { key: 'mark:' + o, kind: 'mark', id: o, order: a < lo ? hi - a + 0.5 : a - lo + 0.5, down: a < lo });
  }
  for (const list of slotsOf.values()) list.sort((p, q) => q.order - p.order || p.key.localeCompare(q.key));
  /* hand-off and stop lines */
  const routes: Route[] = [];
  for (const l of t.lines) {
    if (l.type === 'start') continue;
    const s = ix.calls.get(l.from); if (!s) continue;
    const ls = laneIx.get(s.branchId)!;
    let lt: number, ct: number, target: Route['target'];
    if (l.type === 'handoff') { const tc = ix.calls.get(l.to); if (!tc) continue; lt = laneIx.get(tc.branchId)!; ct = cols.call.get(tc.id)!; target = 'call'; }
    else {
      const b = ix.branches.get(l.to); if (!b) continue;
      lt = laneIx.get(b.id)!; target = 'bar';
      const f = ownFrame(ix, b.id);
      ct = b.end === 'end' ? (f ? cols.close.get(f)! : cols.end.get(b.id)!) : cols.exit;
    }
    const cs = cols.call.get(s.id)!, down = lt > ls;
    routes.push({ line: l, ls, lt, cs, ct: Math.max(ct, cs + 1), down, gap: down ? ls + 1 : ls, hTrack: 0, cTrack: 0, exitSlot: 0, entry: 0, label: l.how?.trim() || '', target });
  }
  // tracks in each gap, and in each channel
  for (let g = 0; g <= lanes.length; g++) {
    const rs = routes.filter(r => r.gap === g);
    // the lines that turn into the nearest channel go on the track nearest the lane they come from
    const tr = allocTracks(rs.map(r => ({ a: r.cs + 0.6, b: r.ct - 0.3 })));
    rs.forEach((r, i) => (r.hTrack = tr[i]));
  }
  const channelTracks = new Map<number, number>();
  for (const ct of new Set(routes.map(r => r.ct))) {
    const rs = routes.filter(r => r.ct === ct);
    const tr = allocTracks(rs.map(r => { const a = r.gap - 0.5, b = r.lt + (r.down ? -0.2 : 0.2); return { a: Math.min(a, b), b: Math.max(a, b) }; }));
    rs.forEach((r, i) => (r.cTrack = tr[i]));
    channelTracks.set(ct, Math.max(...tr) + 1);
  }
  // where they leave the source box (right half) and come into the target (left side, above or below the branch line)
  const exitsOf = new Map<string, Route[]>(), entriesOf = new Map<string, Route[]>();
  for (const r of routes) {
    const k = r.line.from + (r.down ? ':b' : ':t');
    if (!exitsOf.has(k)) exitsOf.set(k, []); exitsOf.get(k)!.push(r);
    const e = r.line.to + (r.down ? ':a' : ':u');
    if (!entriesOf.has(e)) entriesOf.set(e, []); entriesOf.get(e)!.push(r);
  }
  for (const list of exitsOf.values()) { list.sort((p, q) => q.ct - p.ct || q.lt - p.lt); list.forEach((r, i) => (r.exitSlot = i)); }
  for (const list of entriesOf.values()) { list.sort((p, q) => p.cTrack - q.cTrack); list.forEach((r, i) => (r.entry = i)); }

  /* x: the lane labels, then the columns */
  const kindOf = (bId: string) => KIND_LABEL[ix.branches.get(bId)!.kind] || '';
  const gutter = TL.PAD + Math.ceil(Math.max(60, ...lanes.map(b => Math.max(tw(branchLabel(ix, ix.branches.get(b)!), F_SNAME), tw(kindOf(b), F_BADGE) + 10)))) + 14;
  const swingRoots = lanes.filter(b => ix.branches.get(b)!.kind === 'edt' && !ix.startOf.has(b));
  const lead = TL.LEAD + (swingRoots.length ? Math.ceil(tw(SWING_TEXT, F_AKIND)) + 10 : 0);
  const nCols = cols.exit + 1;
  const colW = new Array<number>(nCols).fill(0);
  // a box moved right does not widen its column: only its own thread (and what it starts or hands work to) makes room, below
  for (const c of t.calls) { const k = cols.call.get(c.id)!; colW[k] = Math.max(colW[k], boxSize.get(c.id)!.w); }
  const reasonW = (bId: string) => { const r = ix.branches.get(bId)!.reason?.trim(); return r ? Math.ceil(tw(r, F_LIFE)) : 0; };
  for (const [bId, k] of cols.end) colW[k] = Math.max(colW[k], 16 + reasonW(bId));
  for (const [o, k] of cols.close) colW[k] = Math.max(colW[k], 16 + Math.max(0, ...frameLanes.get(o)!.filter(b => ownFrame(ix, b) === o && ix.branches.get(b)!.end === 'end').map(reasonW)));
  const anyExit = t.branches.some(b => b.end === 'exit');
  colW[cols.exit] = anyExit ? 28 + Math.ceil(tw(EXIT_TEXT, F_LIFE)) : 8;
  // how far a start arc's label reaches past its source column
  const slotX = (callId: string, key: string) => {
    const w = boxSize.get(callId)!.w, at = placedAt.get(key);
    if (at != null) return Math.round(Math.min(w - 6, Math.max(6, at * w)));
    const list = slotsOf.get(callId) || [], i = list.findIndex(s => s.key === key);
    return Math.max(TL.PX + 2, Math.round(w / 2 + (i - (list.length - 1) / 2) * TL.SLOT));
  };
  /* y: gaps (frames closing, tracks, frames opening) and lanes */
  const opens = (i: number) => frames.filter(o => frameLanes.get(o)![0] === lanes[i]).sort((a, b) => framesDepth(a) - framesDepth(b));
  const closes = (i: number) => frames.filter(o => { const fl = frameLanes.get(o)!; return fl[fl.length - 1] === lanes[i]; });
  function framesDepth(o: string) { return frameChain(ix, o).length; }
  const trackH = (g: number) => {
    const rs = routes.filter(r => r.gap === g), n = Math.max(0, ...rs.map(r => r.hTrack + 1));
    let h = 0;
    for (let k = 0; k < n; k++) h += rs.some(r => r.hTrack === k && r.label) ? TL.TRACK_L : TL.TRACK;
    return h;
  };
  const trackY = new Map<string, number>();   // `${gap}:${track}` → y of the line
  const laneTop: number[] = [], frameTop = new Map<string, number>(), frameBottom = new Map<string, number>();
  let y = TL.PAD;
  for (let g = 0; g <= lanes.length; g++) {
    const before = y;
    if (g > 0) for (const o of closes(g - 1).sort((a, b) => framesDepth(b) - framesDepth(a))) { y += TL.FPAD; frameBottom.set(o, y); }
    const th = trackH(g);
    if (th) {
      y += 8;
      const rs = routes.filter(r => r.gap === g), n = Math.max(...rs.map(r => r.hTrack + 1));
      for (let k = 0; k < n; k++) { y += rs.some(r => r.hTrack === k && r.label) ? TL.TRACK_L : TL.TRACK; trackY.set(`${g}:${k}`, y - 3); }
      y += 6;
    }
    if (g < lanes.length) {
      const op = opens(g);
      for (const o of op) { frameTop.set(o, y + (g === 0 && !th ? 0 : 4)); y = frameTop.get(o)! + TL.HEAD_H; }
      if (g > 0) {
        // threads above one lane and below the next never touch: two families get extra room
        const a = lanes[g - 1], b = lanes[g], pa = ix.parent.get(a), pb = ix.parent.get(b);
        const kin = pa === b || pb === a || (pa != null && pa === pb);
        const min = TL.GAP_MIN + (kin ? 0 : TL.SEP);
        if (y - before < min) y = before + min;
      }
      if (op.length) y += 4;
      laneTop.push(y);
      y += TL.BOX_H;
    }
  }
  const height = Math.max(y, ...t.objects.map(o => (o.box ? o.box.y + o.box.h : 0))) + TL.PAD;
  const lineY = (i: number) => laneTop[i] + TL.BOX_H / 2;

  /* a start curve: one soft bend from its box into the new thread, leaving at a slant. Threads in
     between were started later, so they begin further right and the curve passes left of them. */
  const curveOf = (l: TreeLine) => {
    const si = laneIx.get(ix.calls.get(l.from)!.branchId)!, li = laneIx.get(l.to)!, down = li > si;
    const y0 = down ? laneTop[si] + TL.BOX_H : laneTop[si], h = Math.max(4, Math.abs(lineY(li) - y0));
    return { h, w: Math.round(Math.min(TL.R_MAX, Math.max(TL.R, h * 1.2))) };
  };
  const need = new Array<number>(nCols).fill(0);
  for (const [, l] of ix.startOf) {
    const k = cols.call.get(l.from)!, how = l.how?.trim();
    const reach = slotX(l.from, 'arc:' + l.id) + curveOf(l).w + 6 + (how ? Math.ceil(tw(how, F_AKIND)) : 0) + 8;
    need[k] = Math.max(need[k], reach - colW[k]);
  }
  // a labelled hand-off into the next column needs room for its label in the gap
  for (const r of routes) if (r.label && r.ct === r.cs + 1) {
    const n = channelTracks.get(r.ct) || 1;
    need[r.cs] = Math.max(need[r.cs], Math.ceil(tw(r.label, F_AKIND)) + 24 + TL.CH_IN + (n - 1) * TL.CH - TL.COLGAP);
  }
  const colX: number[] = [];
  let x = gutter + lead;
  for (let k = 0; k < nCols; k++) {
    colX.push(x);
    const n = channelTracks.get(k + 1) || 0;
    const gap = Math.max(TL.COLGAP + Math.max(0, need[k] - TL.COLGAP + (n ? TL.CH_IN + (n - 1) * TL.CH + 12 : 0)), n ? TL.CH_IN + (n - 1) * TL.CH + 16 : 0);
    x += colW[k] + gap;
  }
  const channelX = (ct: number, track: number) => colX[ct] - TL.CH_IN - track * TL.CH;


  /* boxes */
  // at their column, moved by dx; never left of the box before them on their thread, or of where their thread starts
  const boxes: TBox[] = [];
  const boxOf = new Map<string, TBox>();
  // `push`: right of a hand-off's source, for a box not moved by hand (one moved by hand may go left of it)
  const makeBox = (c: DocTree['calls'][number], min: number, push: number): TBox => {
    const sz = boxSize.get(c.id)!, li = laneIx.get(c.branchId)!, o = ix.objects.get(c.objectId), f = flags.get(c.id)!;
    const gx = colX[cols.call.get(c.id)!], bx = Math.max(min, c.dx ? gx + c.dx : Math.max(push, gx)), by = laneTop[li];
    let cx = bx + sz.w - TL.PX;
    const chips = sz.chips.map(ch => { cx -= ch.w; const r = { ...ch, x: cx }; cx -= 4; return r; }).reverse();
    return { id: c.id, branchId: c.branchId, objectId: c.objectId, x: bx, y: by, w: sz.w, h: TL.BOX_H, color: colors.get(c.objectId) || 'gray',
      method: c.method || '?', obj: o ? objectLabel(o) : '?', chips, foreign: f.foreign,
      gx, minX: min };
  };
  const placeLane = (bId: string) => {
    const st = ix.startOf.get(bId), sb = st && boxOf.get(st.from);
    let min = gutter + 12;
    if (st && sb) {
      const how = st.how?.trim();
      min = sb.x + slotX(st.from, 'arc:' + st.id) + curveOf(st).w + 8 + (how ? Math.ceil(tw(how, F_AKIND)) + 10 : 0);
    }
    for (const c of ix.callsOf.get(bId) || []) {
      // a hand-off comes in from the left: its box stays right of the box it comes from, until moved by hand
      let push = min;
      for (const r of routes) if (r.target === 'call' && r.line.to === c.id) {
        const s = prev.get(r.line.from);
        if (s) push = Math.max(push, s.x + s.w + Math.max(TL.COLGAP, r.label ? Math.ceil(tw(r.label, F_AKIND)) + 24 + TL.CH_IN : 0));
      }
      const b = makeBox(c, min, push); boxes.push(b); boxOf.set(c.id, b); min = b.x + b.w + 16;
    }
    placed.add(bId);
  };
  // a thread after the one that starts it; again while a moved box still pushes a hand-off's target
  let prev = new Map<string, TBox>();
  const placed = new Set<string>();
  for (let pass = 0; pass < 4; pass++) {
    boxes.length = 0; boxOf.clear(); placed.clear();
    for (let round = 0; placed.size < lanes.length && round <= lanes.length; round++)
      for (const bId of lanes) {
        if (placed.has(bId)) continue;
        const st = ix.startOf.get(bId), src = st && ix.calls.get(st.from);
        if (!src || placed.has(src.branchId) || round === lanes.length) placeLane(bId);
      }
    const same = boxes.every(b => prev.get(b.id)?.x === b.x);
    prev = new Map(boxOf);
    if (same) break;
  }
  // a thread's end stays right of its last box, and of every box that stops it
  const laneEnd = new Map<string, number>();
  for (const bId of lanes) {
    let e = Math.max(0, ...(ix.callsOf.get(bId) || []).map(c => { const b = boxOf.get(c.id)!; return b.x + b.w + 16; }));
    for (const r of routes) if (r.target === 'bar' && r.line.to === bId) { const s = boxOf.get(r.line.from); if (s) e = Math.max(e, s.x + s.w + 30); }
    laneEnd.set(bId, e);
  }
  const exitX = Math.max(colX[cols.exit], ...lanes.filter(b => ix.branches.get(b)!.end === 'exit').map(b => laneEnd.get(b)! + 8));

  /* start arcs, birth marks */
  const paths: TPath[] = [];
  const texts: TText[] = [];
  const begin = new Map<string, number>();   // where each branch line starts
  for (const [bId, l] of ix.startOf) {
    const sb = boxOf.get(l.from)!, li = laneIx.get(bId)!, si = laneIx.get(sb.branchId)!, down = li > si;
    const x0 = sb.x + slotX(l.from, 'arc:' + l.id), y0 = down ? sb.y + sb.h : sb.y, y1 = lineY(li);
    // one soft curve that leaves the box at a slant and ends level with the new thread
    const cv = curveOf(l), r = cv.w, h = cv.h, sg = down ? 1 : -1;
    const c1: Pt = [x0 + r * 0.22, y0 + sg * h * 0.6], c2: Pt = [x0 + r * 0.45, y1], e: Pt = [x0 + r, y1];
    const pts: Pt[] = [[x0, y0]];
    for (let k = 1; k <= 12; k++) {
      const u = k / 12, v = 1 - u, a = v * v * v, b = 3 * v * v * u, c = 3 * v * u * u, q = u * u * u;
      pts.push([a * x0 + b * c1[0] + c * c2[0] + q * e[0], a * y0 + b * c1[1] + c * c2[1] + q * e[1]]);
    }
    const d = `M${x0},${y0} C${c1[0]},${c1[1]} ${c2[0]},${c2[1]} ${e[0]},${e[1]}`;
    paths.push({ id: l.id, type: 'start', d, pts, from: l.from, to: bId, ends: [l.from] });
    begin.set(bId, x0 + r);
    const how = l.how?.trim();
    if (how) {
      const w = Math.ceil(tw(how, F_AKIND)) + 2, h = 13;
      texts.push({ text: how, font: F_AKIND, cls: 'tt-how', owner: l.id, x: x0 + r + 6, y: y1 - h - 3, w, h });
    }
  }
  const marks = new Map<string, Pt>();
  for (const o of frames) {
    const born = ix.calls.get(ix.objects.get(o)!.bornAt || '');
    if (!born || !slotsOf.get(born.id)?.some(s => s.key === 'mark:' + o)) continue;
    const sb = boxOf.get(born.id)!, down = slotsOf.get(born.id)!.find(s => s.key === 'mark:' + o)!.down;
    const mx = sb.x + slotX(born.id, 'mark:' + o);
    marks.set(o, [mx, down ? sb.y + sb.h : sb.y]);
  }

  /* frames: left at the birth mark (or just left of their first branch), right at the close bar */
  const frameGeom = new Map<string, TFrame>();
  for (const o of [...frames].sort((a, b) => framesDepth(b) - framesDepth(a))) {
    const fl = frameLanes.get(o)!;
    const mk = marks.get(o);
    const inner = frames.filter(q => q !== o && frameChain(ix, q).includes(o)).map(q => frameGeom.get(q)!).filter(Boolean);
    const firstX = Math.min(...fl.map(b => begin.get(b) ?? gutter), ...inner.map(f => f.x)) - 12;
    const fx = mk ? Math.min(mk[0], firstX) : firstX;
    const closeX = Math.max(colX[cols.close.get(o)!] + 2, ...fl.filter(b => ix.branches.get(b)!.end === 'end').map(b => laneEnd.get(b)!), ...inner.map(f => f.closeX + 12));
    const ft = frameTop.get(o)!, fb = frameBottom.get(o)!;
    frameGeom.set(o, { objectId: o, x: fx, y: ft, w: closeX - fx, h: fb - ft, color: colors.get(o) || 'gray', title: frameTitle(ix.objects.get(o)!), closeX,
      depth: framesDepth(o), lanes: fl, mark: mk || null });
    if (mk) {
      const down = mk[1] < ft;
      const pts: Pt[] = [mk, [mk[0], down ? ft : ft + frameGeom.get(o)!.h]];
      paths.push({ id: 'mark:' + o, type: 'mark', d: `M${pts[0][0]},${pts[0][1]} L${pts[1][0]},${pts[1][1]}`, pts, from: born(o), to: o, ends: [born(o)] });
    }
  }
  function born(o: string) { return ix.objects.get(o)!.bornAt || ''; }
  // free frames: where the user put them, behind the rest
  for (const o of t.objects) if (o.box) {
    const { x, y, w, h } = o.box;
    frameGeom.set(o.id, { objectId: o.id, x, y, w, h, color: colors.get(o.id) || 'gray', title: frameTitle(o), closeX: x + w, depth: -1, lanes: [], mark: null, free: true });
  }

  /* lanes: the branch line, its start and its end */
  const bars: TreeGeom['bars'] = [];
  const laneGeom: TLane[] = lanes.map((bId, i) => {
    const b = ix.branches.get(bId)!, ly = lineY(i), list = ix.callsOf.get(bId)!;
    const x1 = begin.get(bId) ?? gutter;
    const f = ownFrame(ix, bId);
    let end: TLane['end'], x2: number, barX: number | null = null;
    const lastRight = list.length ? Math.max(...list.map(c => { const bx = boxOf.get(c.id)!; return bx.x + bx.w; })) : x1 + 20;
    if (b.end === 'exit') { end = 'exit'; x2 = exitX + 18; }
    else if (b.end === 'end') { barX = f ? frameGeom.get(f)!.closeX : Math.max(colX[cols.end.get(bId)!] + 2, laneEnd.get(bId)!); end = f ? 'close' : 'bar'; x2 = barX; }
    else { end = 'open'; x2 = lastRight + 24; }
    if (end === 'bar') bars.push({ x: barX!, y1: ly - TL.BAR_H, y2: ly + TL.BAR_H, color: null, owner: 'end:' + bId });
    if (end === 'exit') texts.push({ text: EXIT_TEXT, font: F_LIFE, cls: 'tt-exit', owner: 'lane:' + bId, x: x2 + 8, y: ly - 8, w: Math.ceil(tw(EXIT_TEXT, F_LIFE)) + 2, h: 15 });
    const reason = b.reason?.trim();
    if (b.end === 'end' && reason) texts.push({ text: reason, font: F_LIFE, cls: 'tt-reason', owner: 'lane:' + bId, x: barX! + 8, y: ly - 8, w: Math.ceil(tw(reason, F_LIFE)) + 2, h: 15 });
    // the lane's name and kind, at the left
    const name = branchLabel(ix, b);
    texts.push({ text: name, font: F_SNAME, cls: 'tt-lane', owner: 'lane:' + bId, x: TL.PAD, y: ly - 19, w: Math.ceil(tw(name, F_SNAME)) + 2, h: 16 });
    const kind = kindOf(bId);
    texts.push({ text: kind, font: F_BADGE, cls: 'tt-kind', owner: 'lane:' + bId, x: TL.PAD, y: ly + 4, w: Math.ceil(tw(kind, F_BADGE)) + 10, h: 14 });
    if (b.kind === 'edt' && !ix.startOf.has(bId))
      texts.push({ text: SWING_TEXT, font: F_AKIND, cls: 'tt-how', owner: 'lane:' + bId, x: gutter + 6, y: ly - 16, w: Math.ceil(tw(SWING_TEXT, F_AKIND)) + 2, h: 13 });
    return { branchId: bId, index: i, y: ly, top: laneTop[i], bottom: laneTop[i] + TL.BOX_H, x1, x2, color: ix.branches.get(bId)!.color, end, barX };
  });
  for (const o of frames) {
    const f = frameGeom.get(o)!;
    bars.push({ x: f.closeX, y1: f.y + TL.HEAD_H, y2: f.y + f.h - TL.FPAD / 2, color: f.color, owner: 'frame:' + o });
  }

  /* hand-off and stop lines */
  const free = (own: string) => (r: LabelRect) =>
    !boxes.some(b => rectsOverlap(r, b, 3)) && !texts.some(q => rectsOverlap(r, q, 2))
    && !paths.some(p => p.id !== own && p.pts.some((q, i) => i > 0 && segHitsRect(p.pts[i - 1], q, r, 2)))
    && !laneGeom.some(l => l.y > r.y - 2 && l.y < r.y + r.h + 2 && l.x2 > r.x && l.x1 < r.x + r.w)
    && !bars.some(b => b.x > r.x - 2 && b.x < r.x + r.w + 2 && b.y2 > r.y && b.y1 < r.y + r.h);
  const pending: { id: string; y: number; x1: number; x2: number; how: string }[] = [];
  // a route may not run through a box, except where it leaves its source and comes into its target
  const clear = (pts: Pt[], sb: TBox, tb: TBox | null) => !pts.some((q, i) => i > 0 && boxes.some(b => {
    if ((b === sb && i === 1) || (b === tb && i === pts.length - 1)) return false;
    return segHitsRect(pts[i - 1], q, b, 2);
  }));
  for (const r of routes) {
    const sb = boxOf.get(r.line.from)!, tb = r.target === 'call' ? boxOf.get(r.line.to)! : null;
    const ty0 = trackY.get(`${r.gap}:${r.hTrack}`)!;
    const ly = lineY(r.lt), sg = r.down ? -1 : 1;
    // where it leaves: the top or bottom (facing the target), or the right side
    const right = r.line.fromSide === 'right';
    const S: Pt = right
      ? [sb.x + sb.w, r.line.fromAt != null ? sb.y + r.line.fromAt * sb.h : sb.y + sb.h / 2 - sg * (TL.ENTRY + r.exitSlot * 6)]
      : [r.line.fromAt != null ? sb.x + r.line.fromAt * sb.w : sb.x + sb.w - TL.PX - 4 - r.exitSlot * TL.SLOT, r.down ? sb.y + sb.h : sb.y];
    // where it comes in: the left side (or the end bar), or the top or bottom of the target box
    const vert = tb && r.line.toSide ? r.line.toSide : null;
    const T: Pt = tb && vert
      ? [tb.x + (r.line.toAt != null ? r.line.toAt * tb.w : Math.min(tb.w / 2 + r.entry * TL.SLOT, tb.w - 8)), vert === 'top' ? tb.y : tb.y + tb.h]
      : [tb ? tb.x : laneGeom[r.lt].barX ?? (r.ct === cols.exit ? exitX : colX[r.ct]), tb && r.line.toAt != null ? tb.y + r.line.toAt * tb.h : ly + sg * (TL.ENTRY + r.entry * 6)];
    // the plain shapes first (a straight line, an L, a Z); each must leave and arrive the right way and miss the other boxes
    const leaves = (p: Pt) => (right ? p[0] > S[0] + 4 : r.down ? p[1] > S[1] + 4 : p[1] < S[1] - 4);
    const arrives = (p: Pt) => (vert === 'top' ? p[1] < T[1] - 4 : vert === 'bottom' ? p[1] > T[1] + 4 : p[0] < T[0] - 8);
    const tries: Pt[][] = [];
    if (!right && vert) {
      if (Math.abs(S[0] - T[0]) < 1) tries.push([S, T]);
      for (const ym of [ty0, (S[1] + T[1]) / 2]) tries.push([S, [S[0], ym], [T[0], ym], T]);
    }
    if (!right && !vert) { tries.push([S, [S[0], T[1]], T]); tries.push([S, [S[0], ty0], [T[0] - 16, ty0], [T[0] - 16, T[1]], T]); }
    if (right && vert) tries.push([S, [T[0], S[1]], T]);
    if (right && !vert) {
      if (Math.abs(S[1] - T[1]) < 1) tries.push([S, T]);
      const xm = Math.round((S[0] + T[0]) / 2);
      tries.push([S, [xm, S[1]], [xm, T[1]], T]);
    }
    let pts = tries.find(p => leaves(p[1]) && arrives(p[p.length - 2]) && clear(p, sb, tb));
    if (!pts) {
      // otherwise: along the track under (or over) the source lane, then down (or up) a channel before the target
      // right of the source box, and of the boxes on the target's thread before where it comes in
      const before = boxes.filter(b => b.branchId === lanes[r.lt] && b.x < T[0] - 1 && b !== tb).map(b => b.x + b.w + 10);
      const cx = Math.min(Math.max(channelX(r.ct, r.cTrack), sb.x + sb.w + 12 + r.cTrack * TL.CH, ...before), vert ? Infinity : T[0] - 14);
      pts = right ? [S, [Math.min(S[0] + 10 + r.exitSlot * 6, cx - 6), S[1]]] : [S];
      const sx = pts[pts.length - 1][0];
      pts.push([sx, ty0], [cx, ty0]);
      if (vert) { const ya = vert === 'top' ? T[1] - 12 - r.entry * 6 : T[1] + 12 + r.entry * 6; pts.push([cx, ya], [T[0], ya], T); }
      else pts.push([cx, T[1]], T);
    }
    paths.push({ id: r.line.id, type: r.line.type as 'handoff' | 'stop', d: 'M' + pts.map(p => `${p[0]},${p[1]}`).join(' L'), pts,
      from: r.line.from, to: r.line.to, ends: [r.line.from, r.line.to] });
    if (r.label) {
      // on its longest level stretch; on a straight drop, beside it
      let best = -1, at = 0;
      for (let i = 1; i < pts.length; i++) if (Math.abs(pts[i][1] - pts[i - 1][1]) < 1 && Math.abs(pts[i][0] - pts[i - 1][0]) > best) { best = Math.abs(pts[i][0] - pts[i - 1][0]); at = i; }
      const w = Math.ceil(tw(r.label, F_AKIND)) + 2;
      if (best > w / 2) pending.push({ id: r.line.id, y: pts[at][1], x1: pts[at - 1][0], x2: pts[at][0], how: r.label });
      else { const my = (pts[0][1] + pts[pts.length - 1][1]) / 2 + 8, x = pts[Math.max(0, pts.length - 2)][0]; pending.push({ id: r.line.id, y: my, x1: x, x2: x + w + 16, how: r.label }); }
    }
  }
  for (const p of pending) {
    const w = Math.ceil(tw(p.how, F_AKIND)) + 2, h = 13;
    const at = placeOnStretch(p.y, p.x1, p.x2, w, h, free(p.id), ['above', 'below']);
    texts.push({ text: p.how, font: F_AKIND, cls: 'tt-how', owner: p.id, ...at });
  }

  // frame titles last: in the header row, slid right past any line that crosses it
  for (const f of frameGeom.values()) {
    const w = Math.ceil(tw(f.title, F_GLABEL)) + 2, h = 15;
    const hit = (r: LabelRect) => paths.some(p => p.pts.some((q, i) => i > 0 && segHitsRect(p.pts[i - 1], q, r, 3)))
      || texts.some(q => rectsOverlap(r, q, 2));
    let r: LabelRect = { x: f.x + 10, y: f.y + 5, w, h };
    for (let k = 0; k < 200 && hit(r); k++) r = { ...r, x: r.x + 6 };
    texts.push({ text: f.title, font: F_GLABEL, cls: 'tt-ftitle', owner: 'frame:' + f.objectId, ...r });
  }
  const width = Math.max(colX[nCols - 1] + colW[nCols - 1], ...texts.map(q => q.x + q.w), ...boxes.map(b => b.x + b.w), ...laneGeom.map(l => l.x2), ...[...frameGeom.values()].map(f => f.x + f.w)) + TL.PAD;
  return { lanes: laneGeom, boxes, frames: [...frameGeom.values()].sort((a, b) => a.depth - b.depth), paths, texts, bars, width, height,
    cols: colX.map((cx2, k) => ({ x: cx2, w: colW[k] })), gutter };
}
