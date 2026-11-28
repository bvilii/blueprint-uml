import type { Doc } from './doc';
import { wrapText, type NoteLine } from './geometry';
import { F_AKIND, F_ELABEL, F_NAME, F_NOTE, tw } from './measure';
import type { FrameKind, SeqRow } from '../model/types';

/* ------------------------------------------------------------------------------------------------
   Sequence diagram layout. Participants are columns (left to right), rows run top to bottom.
   Activation bars are worked out: a call opens one on its receiver, a return from the receiver
   closes it, and anything still open ends with the frame branch it started in (alt/else/end),
   so a bar never leaks from one alternative into the next.
   ------------------------------------------------------------------------------------------------ */

export const SEQ = { headH: 52, firstRow: 100, gap: 56, minCol: 150, act: 10 };

export interface SeqCol { id: string; x: number; w: number; name: string; sub: string; color: string | null; kind: string }
export interface SeqRowBox {
  id: string; kind: SeqRow['kind']; y: number; h: number;
  /** messages: the line (x1 → x2 at y), or a loop for a message to itself */
  x1?: number; x2?: number; ly?: number; self?: boolean;
  /** notes: the box and its wrapped text */
  nx?: number; nw?: number; lines?: NoteLine[];
}
export interface SeqAct { pid: string; x: number; y1: number; y2: number; depth: number }
export interface SeqFrame { id: string; frame: FrameKind; guard: string; x1: number; x2: number; y1: number; y2: number; depth: number; elses: { id: string; y: number; guard: string }[] }
export interface SeqLayout { cols: SeqCol[]; rows: SeqRowBox[]; acts: SeqAct[]; frames: SeqFrame[]; width: number; height: number }

export function layoutSeq(doc: Doc): SeqLayout {
  const parts = doc.seq?.participants || [], rows = doc.seq?.rows || [];
  const cols: SeqCol[] = [];
  let x = 0;
  for (const p of parts) {
    const w = Math.ceil(Math.max(SEQ.minCol, tw(p.name || ' ', F_NAME) + 36, tw(p.sub || '', F_AKIND) + 36) / 10) * 10;
    cols.push({ id: p.id, x: x + w / 2, w, name: p.name, sub: p.sub || '', color: p.color || null, kind: p.kind });
    x += w + SEQ.gap;
  }
  // messages need room for their labels: widen the gaps where a label is longer than the space
  const colIx = new Map(cols.map((c, i) => [c.id, i]));
  for (const r of rows) {
    if (r.kind !== 'msg' || r.from === r.to) continue;
    const a = colIx.get(r.from), b = colIx.get(r.to);
    if (a == null || b == null) continue;
    const [lo, hi] = a < b ? [a, b] : [b, a], need = tw(r.label, F_ELABEL) + 40, have = cols[hi].x - cols[lo].x;
    if (need > have) for (let k = hi; k < cols.length; k++) cols[k].x += need - have;
  }
  const cx = (id: string) => cols[colIx.get(id) ?? 0]?.x ?? 0;

  type OpenFrame = SeqFrame & { branch: string; lo: number; hi: number };
  const out: SeqRowBox[] = [], acts: SeqAct[] = [], frames: OpenFrame[] = [];
  const open = new Map<string, { y1: number; branch: string; depth: number; caller: string }[]>();
  /** a caller that carries on has its earlier calls answered: their bars end here (a call nobody returns from, like close()) */
  const callerResumes = (who: string, y: number, except: string) => {
    for (const [pid, list] of open) {
      if (pid === who || pid === except) continue;
      for (let i = list.length - 1; i >= 0; i--) if (list[i].caller === who) { acts.push({ pid, x: cx(pid), y1: list[i].y1, y2: y, depth: list[i].depth }); list.splice(i, 1); }
    }
  };
  const stack: OpenFrame[] = [];
  const branch = () => stack.length ? stack[stack.length - 1].branch : '';
  const closeBranch = (b: string, y: number) => {
    for (const [pid, list] of open) for (let i = list.length - 1; i >= 0; i--) if (list[i].branch === b) { acts.push({ pid, x: cx(pid), y1: list[i].y1, y2: y, depth: list[i].depth }); list.splice(i, 1); }
  };
  const touch = (ids: string[]) => { for (const f of stack) for (const id of ids) { const i = colIx.get(id); if (i != null) { f.lo = Math.min(f.lo, i); f.hi = Math.max(f.hi, i); } } };
  const edge = (pid: string, toward: number) => { const d = open.get(pid)?.length || 0; return cx(pid) + (d ? Math.sign(toward - cx(pid)) * (SEQ.act / 2 + (d - 1) * 5) : 0); };
  let y = SEQ.firstRow;
  for (const r of rows) {
    if (r.kind === 'msg') {
      if (!colIx.has(r.from) || !colIx.has(r.to)) continue;
      touch([r.from, r.to]);
      const self = r.from === r.to, h = self ? 52 : 40, ly = y + 26;
      callerResumes(r.from, y + 8, r.type === 'return' ? r.to : '');
      const box: SeqRowBox = { id: r.id, kind: 'msg', y, h, ly, self };
      if (self) {
        const d = open.get(r.from)?.length || 0;
        box.x1 = cx(r.from) + (d ? SEQ.act / 2 + (d - 1) * 5 : 0);
        if (r.type === 'sync') { const list = open.get(r.from) || []; acts.push({ pid: r.from, x: cx(r.from), y1: ly + 8, y2: ly + 22, depth: list.length }); }
      } else {
        box.x1 = edge(r.from, cx(r.to));
        if (r.type === 'return') {
          // a return closes the sender's newest activation
          const list = open.get(r.from); const a = list?.pop();
          if (a) acts.push({ pid: r.from, x: cx(r.from), y1: a.y1, y2: ly, depth: a.depth });
          box.x1 = edge(r.from, cx(r.to)) + (a ? Math.sign(cx(r.to) - cx(r.from)) * SEQ.act / 2 : 0);
        }
        if (r.type === 'sync') {
          const list = open.get(r.to) || []; open.set(r.to, list);
          list.push({ y1: ly, branch: branch(), depth: list.length, caller: r.from });
        }
        box.x2 = edge(r.to, cx(r.from));
      }
      out.push(box); y += h;
    } else if (r.kind === 'note') {
      const ids = r.over.filter(o => colIx.has(o)); if (!ids.length) continue;
      touch(ids);
      const xs = ids.map(cx), lo = Math.min(...xs), hi = Math.max(...xs);
      const nw = Math.max(160, hi - lo + 60), lines = wrapText(r.text || ' ', nw - 24, F_NOTE), h = 20 + lines.length * 18;
      out.push({ id: r.id, kind: 'note', y: y + 6, h, nx: (lo + hi) / 2 - nw / 2, nw, lines });
      y += h + 14;
    } else if (r.kind === 'begin') {
      stack.push({ id: r.id, frame: r.frame, guard: r.guard, x1: 0, x2: 0, y1: y + 4, y2: 0, depth: stack.length, elses: [], branch: r.id, lo: Infinity, hi: -Infinity });
      out.push({ id: r.id, kind: 'begin', y, h: 34 }); y += 34;
    } else if (r.kind === 'else') {
      const f = stack[stack.length - 1]; if (!f) continue;
      closeBranch(f.branch, y + 4);
      f.elses.push({ id: r.id, y: y + 8, guard: r.guard }); f.branch = r.id;
      out.push({ id: r.id, kind: 'else', y, h: 34 }); y += 34;
    } else {
      const f = stack.pop(); if (!f) continue;
      closeBranch(f.branch, y + 4);
      out.push({ id: r.id, kind: 'end', y, h: 16 }); y += 16;
      f.y2 = y - 4; frames.push(f);
      // an outer frame spans at least what the inner one did
      for (const o of stack) { o.lo = Math.min(o.lo, f.lo); o.hi = Math.max(o.hi, f.hi); }
    }
  }
  // frames left open, and activations still running, end at the bottom
  while (stack.length) { const f = stack.pop()!; f.y2 = y + 6; frames.push(f); }
  for (const [pid, list] of open) for (const a of list) acts.push({ pid, x: cx(pid), y1: a.y1, y2: y + 6, depth: a.depth });
  for (const f of frames) {
    const lo = f.lo === Infinity ? 0 : f.lo, hi = f.hi === -Infinity ? cols.length - 1 : f.hi, pad = Math.max(8, 30 - f.depth * 10);
    f.x1 = (cols[lo]?.x ?? 0) - (cols[lo]?.w ?? 150) / 2 - pad + 20;
    f.x2 = (cols[hi]?.x ?? 0) + (cols[hi]?.w ?? 150) / 2 + pad - 20;
    // room for the frame's own label and guard
    f.x2 = Math.max(f.x2, f.x1 + tw(`[${f.guard}]`, F_ELABEL) + 70);
  }
  const width = cols.length ? cols[cols.length - 1].x + cols[cols.length - 1].w / 2 : 0;
  // lifelines run well past the last row: room to draw the next message
  return { cols, rows: out, acts, frames: frames.sort((a, b) => a.depth - b.depth), width, height: y + 160 };
}

/** which row a point at height y falls before (for inserting and moving rows) */
export function rowIndexAt(layout: SeqLayout, rows: SeqRow[], y: number): number {
  for (const b of layout.rows) if (y < b.y + b.h / 2) return rows.findIndex(r => r.id === b.id);
  return rows.length;
}
