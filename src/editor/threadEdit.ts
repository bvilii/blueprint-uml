import type { DocBranch, DocObject, DocTree } from '../core/doc';
import { branchLabel, freeStarter, indexTree, objectColors, orderLoops } from '../core/threadTreeInfo';
import { FOLD_CALL } from '../core/threadTreeLayout';
import { treeGeom } from '../core/render';
import { GCOLORS, esc, safeColor } from '../core/vocab';
import { uid } from '../model/ids';
import { type GroupColor, type ThreadKind, type TreeCall, type TreeLine, type TreeLineType } from '../model/types';
import { applyView, beginEdit, changed, hooks, pushUndo, render, renderNow, toWorld, touchEdit } from './canvas';
import { ICON_CLOSE, startHereField } from './inspector';
import { showMenu } from './menus';
import { $, S, doc, refs, toast } from './state';

/* ------------------------------------------------------------------------------------------------
   Editing thread trees (format 11). Click a box, a branch, a frame or a line to select it and edit
   it in the inspector. Drag a box to move it by hand ("Tidy up" puts it back). A box's menu (right
   click, or the inspector) starts a thread there, hands work over or stops a thread: the next click
   picks the target. Or drag from the dot on a box's right edge: onto a box on another thread for a
   hand-off, onto a thread to stop it, onto empty space to start a new thread. With nothing selected
   the inspector shows only the notes from a Java import, if any.
   ------------------------------------------------------------------------------------------------ */

const isTree = () => doc().type === 'threads' && !!doc().tree;
const tree = (): DocTree => (doc().tree ||= { objects: [], branches: [], calls: [], lines: [] });
const sel = () => S.seqSel;
const KINDS: [ThreadKind, string][] = [['platform', 'Platform'], ['virtual', 'Virtual'], ['edt', 'EDT'], ['pool', 'Pool']];
const LINE_NAME: Record<TreeLineType, string> = { start: 'start', handoff: 'hand-off', stop: 'stop' };

function select(ids: string[]): void {
  S.seqSel = new Set(ids);
  render(); hooks.buildInspector();
}
/** pans so that a new box is not hidden under the inspector or off the screen */
function reveal(id: string): void {
  renderNow();
  const el = refs.world.querySelector(`[data-tcall="${CSS.escape(id)}"],[data-tbranch="${CSS.escape(id)}"] text`);
  if (!el) return;
  const r = refs.svg.getBoundingClientRect(), b = el.getBoundingClientRect(), pad = 40;
  const right = r.right - (!refs.insp.hidden && r.width > 640 ? 340 : 0);
  let dx = 0, dy = 0;
  if (b.right > right - pad) dx = right - pad - b.right; if (b.left + dx < r.left + pad) dx = r.left + pad - b.left;
  if (b.bottom > r.bottom - pad) dy = r.bottom - pad - b.bottom; if (b.top + dy < r.top + pad) dy = r.top + pad - b.top;
  if (dx || dy) { S.view.x += dx; S.view.y += dy; applyView(); hooks.persistView(); }
}
/** a folded frame's box stands for its object */
const idOf = (callId: string) => (callId.startsWith(FOLD_CALL) ? callId.slice(FOLD_CALL.length) : callId);

/* ---------- adding ---------- */
function nextName(base: string, taken: string[]): string {
  if (!taken.includes(base)) return base;
  for (let i = 2; ; i++) if (!taken.includes(base + ' ' + i)) return base + ' ' + i;
}
function newObject(): DocObject {
  const t = tree(), taken = t.objects.map(o => o.cls);
  const o: DocObject = { id: uid(), elementId: uid(), cls: nextName('NewClass', taken).replace(' ', ''), name: '', color: null, bornAt: null };
  t.objects.push(o);
  return o;
}
/** a new thread: started from the selected box when there is one */
export function addBranch(from?: string, above = false): void {
  const t = tree();
  pushUndo();
  const pick = from ?? [...sel()].find(id => t.calls.some(c => c.id === id));
  // one box starts one thread: a second start gets its own copy of the box
  const src = pick ? freeStarter(t, pick, uid) : null;
  const objectId = src?.objectId || t.objects[0]?.id || newObject().id;
  const b: DocBranch = { id: uid(), threadId: '', name: nextName(t.branches.length ? 'Thread' : 'Main', t.branches.map(x => x.name)), kind: 'platform', color: GCOLORS[t.branches.length % GCOLORS.length] as GroupColor, objectId: null, end: null, reason: '' };
  if (src && above) b.side = 'above';
  t.branches.push(b);
  t.calls.push({ id: uid(), branchId: b.id, objectId, method: src ? 'run()' : 'main()' });
  if (src) t.lines.push({ id: uid(), type: 'start', from: src.id, to: b.id, how: 'start()' });
  changed(); select([b.id]); reveal(t.calls[t.calls.length - 1].id);
  focusFirst();
}
/** a new object: a free frame, placed where it was dropped (or under the picture), that the user moves
    and sizes to sit behind the threads it stands for. It starts no thread. */
export function addObject(at?: { x: number; y: number }): void {
  const t = tree();
  pushUndo();
  const o = newObject();
  const W = 320, H = 160;
  let x: number, y: number;
  if (at) { const p = toWorld(at.x, at.y); x = p[0] - 40; y = p[1] - 12; }
  else { const g = treeGeom(t); x = TL_PAD; y = t.branches.length || t.objects.some(q => q.box) ? g.height : TL_PAD; }
  o.box = { x: Math.round(x / 10) * 10, y: Math.round(y / 10) * 10, w: W, h: H };
  changed(); select([o.id]); revealFrame(o.id); focusFirst();
}
const TL_PAD = 30;
/** pans so that a new frame's header is on the screen */
function revealFrame(id: string): void {
  renderNow();
  const el = refs.world.querySelector(`[data-tframe="${CSS.escape(id)}"] .tt-hit`);
  if (!el) return;
  const r = refs.svg.getBoundingClientRect(), b = el.getBoundingClientRect(), pad = 40;
  let dx = 0, dy = 0;
  if (b.bottom > r.bottom - pad) dy = r.bottom - pad - b.bottom - 140; if (b.top + dy < r.top + pad) dy = r.top + pad - b.top;
  if (b.left < r.left + pad) dx = r.left + pad - b.left;
  if (dx || dy) { S.view.x += dx; S.view.y += dy; applyView(); hooks.persistView(); }
}
/** puts a call on its branch, after `after` (or at the end of the branch) */
function insertAfter(c: TreeCall, after: string | null): void {
  const calls = tree().calls;
  let ix = after ? calls.findIndex(x => x.id === after) : -1;
  if (ix < 0) { const same = calls.map((x, i) => (x.branchId === c.branchId ? i : -1)).filter(i => i >= 0); ix = same.length ? same[same.length - 1] : calls.length - 1; }
  calls.splice(ix + 1, 0, c);
}
function addCallAfter(callId: string): void {
  const src = tree().calls.find(c => c.id === callId); if (!src) return;
  pushUndo();
  const c: TreeCall = { id: uid(), branchId: src.branchId, objectId: src.objectId, method: 'call()' };
  insertAfter(c, src.id);
  changed(); select([c.id]); reveal(c.id); focusFirst();
}
function addCallOn(branchId: string): void {
  const t = tree(), last = [...t.calls].reverse().find(c => c.branchId === branchId);
  pushUndo();
  const c: TreeCall = { id: uid(), branchId, objectId: last?.objectId || t.objects[0]?.id || newObject().id, method: 'call()' };
  insertAfter(c, last?.id || null);
  changed(); select([c.id]); reveal(c.id); focusFirst();
}

/** what lies under a screen point: a box, or the box on that thread nearest to the left of the point */
function dropAt(at: { x: number; y: number }): { branch: string; call: string | null; before: boolean } | null {
  const el = document.elementFromPoint(at.x, at.y)?.closest<HTMLElement>('[data-tcall],[data-tbranch]');
  if (!el || !refs.svg.contains(el)) return null;
  const t = tree();
  if (el.dataset.tcall) {
    if (el.dataset.tcall.startsWith(FOLD_CALL)) return null;
    const c = t.calls.find(x => x.id === el.dataset.tcall);
    return c ? { branch: c.branchId, call: c.id, before: false } : null;
  }
  const branch = el.dataset.tbranch!;
  if (branch.includes(':') || !t.branches.some(b => b.id === branch)) return null;
  const boxes = t.calls.filter(c => c.branchId === branch).map(c => {
    const r = refs.svg.querySelector(`[data-tcall="${CSS.escape(c.id)}"]`)?.getBoundingClientRect();
    return { id: c.id, mid: r ? r.left + r.width / 2 : 0 };
  });
  const left = boxes.filter(b => b.mid <= at.x);
  if (left.length) return { branch, call: left[left.length - 1].id, before: false };
  return { branch, call: boxes[0]?.id || null, before: true };
}
/** a toolbar button dropped on the canvas (or clicked, with no point) */
export function dropTree(kind: string, at?: { x: number; y: number }): void {
  const d = at ? dropAt(at) : null;
  if (kind === 'tcall') {
    if (d) { addCallAt(d.branch, d.call, d.before); return; }
    if (at) { toast('Drop the call on a thread'); return; }
    const t = tree(), s = [...sel()];
    const c = t.calls.find(x => s.includes(x.id)), b = t.branches.find(x => s.includes(x.id));
    if (c) addCallAfter(c.id);
    else if (b || t.branches[0]) addCallOn((b || t.branches[0]).id);
    else addBranch();
    return;
  }
  if (kind === 'tobject') { addObject(at); return; }
  // a thread dropped on a thread starts from the box there
  const from = d?.call ?? undefined;
  if (kind === 'thread' || kind === 'lane') addBranch(at ? from ?? '' : undefined);
}
function addCallAt(branchId: string, near: string | null, before: boolean): void {
  const t = tree(), ref = t.calls.find(x => x.id === near);
  pushUndo();
  const c: TreeCall = { id: uid(), branchId, objectId: ref?.objectId || t.objects[0]?.id || newObject().id, method: 'call()' };
  if (ref && before) t.calls.splice(t.calls.indexOf(ref), 0, c); else insertAfter(c, ref?.id || null);
  changed(); select([c.id]); reveal(c.id); focusFirst();
}

/* ---------- deleting ---------- */
export function deleteTree(): void {
  if (!sel().size) return;
  pushUndo();
  const t = tree(), gone = new Set(sel());
  for (const o of t.objects) if (gone.has(o.id)) for (const c of t.calls) if (c.objectId === o.id) gone.add(c.id);
  // a deleted call takes the threads it starts with it, and what those start in turn
  for (let n = -1; n !== gone.size;) {
    n = gone.size;
    for (const l of t.lines) if (l.type === 'start' && gone.has(l.from)) gone.add(l.to);
    for (const b of t.branches) if (gone.has(b.id)) for (const c of t.calls) if (c.branchId === b.id) gone.add(c.id);
  }
  // objects that only the deleted threads used go too
  const had = new Set([...t.calls.filter(c => gone.has(c.id)).map(c => c.objectId), ...t.branches.filter(b => gone.has(b.id)).map(b => b.objectId)]);
  const keeps = new Set([...t.calls.filter(c => !gone.has(c.id)).map(c => c.objectId), ...t.branches.filter(b => !gone.has(b.id)).map(b => b.objectId)]);
  for (const o of t.objects) if (had.has(o.id) && !keeps.has(o.id)) gone.add(o.id);
  t.objects = t.objects.filter(o => !gone.has(o.id));
  t.branches = t.branches.filter(b => !gone.has(b.id));
  for (const b of t.branches) if (b.objectId && gone.has(b.objectId)) b.objectId = null;
  t.calls = t.calls.filter(c => !gone.has(c.id));
  for (const o of t.objects) if (o.bornAt && gone.has(o.bornAt)) o.bornAt = null;
  t.lines = t.lines.filter(l => !gone.has(l.id) && !gone.has(l.from) && !gone.has(l.to));
  // a branch with no calls left goes too
  const used = new Set(t.calls.map(c => c.branchId));
  const empty = new Set(t.branches.filter(b => !used.has(b.id)).map(b => b.id));
  t.branches = t.branches.filter(b => !empty.has(b.id));
  t.lines = t.lines.filter(l => !empty.has(l.to));
  sel().clear(); changed(); hooks.buildInspector();
}

/* ---------- picking a target for a new line ---------- */
let pick: { type: TreeLineType; from: string } | null = null;
function startPick(type: TreeLineType, from: string): void {
  if (type === 'start') { addBranch(from); return; }
  pick = { type, from };
  document.body.classList.add('picking');
  toast(type === 'handoff' ? 'Click the box that takes the work over (Esc to cancel)' : 'Click the thread to stop (Esc to cancel)');
}
function endPick(): void { pick = null; document.body.classList.remove('picking'); }
function finishPick(target: { call?: string; branch?: string }): void {
  const p = pick!; endPick();
  const t = tree(), src = t.calls.find(c => c.id === p.from); if (!src) return;
  const branch = target.branch || t.calls.find(c => c.id === target.call)?.branchId;
  if (p.type === 'handoff') {
    if (!target.call || target.call.startsWith(FOLD_CALL)) { toast('Click a box to hand the work to'); return; }
    if (branch === src.branchId) { toast('A hand-off goes to another thread'); return; }
  } else if (!branch || branch === src.branchId || branch.includes(':')) { toast('Click another thread to stop'); return; }
  pushUndo();
  const l: TreeLine = { id: uid(), type: p.type, from: src.id, to: p.type === 'handoff' ? target.call! : branch!, how: p.type === 'handoff' ? 'queue' : 'cancel(true)' };
  t.lines.push(l);
  // a stopped thread ends
  if (p.type === 'stop') { const b = t.branches.find(x => x.id === branch); if (b && b.end !== 'end') b.end = 'end'; }
  changed(); select([l.id]); focusFirst();
}

/* ---------- mouse ---------- */
/** dragging a box (left and right along its line) or a thread's label or line; either one, pulled over or
    under the thread that starts it, moves the thread to that side */
let drag: { id: string; branch: string; start: [number, number]; dx0: number; moved: boolean; undo: boolean; warned?: boolean } | null = null;
/** dragging one end of a selected start, hand-off or stop line to a side of its box */
let endDrag: { line: string; which: 'from' | 'to'; undo: boolean } | null = null;
/** the end follows the pointer along the sides of its box it may use, like an arrow end in a class diagram */
function moveEnd(ev: PointerEvent): void {
  const e = endDrag!, t = tree(), l = t.lines.find(x => x.id === e.line); if (!l) return;
  const box = (id: string) => refs.svg.querySelector(`[data-tcall="${CSS.escape(id)}"]`)?.getBoundingClientRect();
  const r = box(e.which === 'from' ? l.from : l.to); if (!r) return;
  const x = ev.clientX, y = ev.clientY;
  const along = (v: number, a: number, len: number) => Math.round(Math.min(0.92, Math.max(0.08, (v - a) / len)) * 100) / 100;
  let side: string, at: number;
  if (l.type === 'start') {
    // a start line leaves the bottom (or top) of its box, anywhere along it
    const at = along(x, r.left, r.width);
    if (at === l.fromAt) return;
    if (!e.undo) { pushUndo(); e.undo = true; }
    l.fromAt = at;
  } else if (e.which === 'from') {
    // it leaves the side that faces its target (top or bottom), or the right side
    const tr = l.type === 'handoff' ? box(l.to) : refs.svg.querySelector(`[data-tbranch="${CSS.escape(l.to)}"]`)?.getBoundingClientRect();
    const down = !!tr && tr.top + tr.height / 2 > r.top + r.height / 2;
    const dv = Math.abs(y - (down ? r.bottom : r.top)), dr = Math.abs(x - r.right);
    side = dr < dv ? 'right' : 'auto';
    at = side === 'right' ? along(y, r.top, r.height) : along(x, r.left, r.width);
    if (side === (l.fromSide || 'auto') && at === l.fromAt) return;
    if (!e.undo) { pushUndo(); e.undo = true; }
    if (side === 'right') l.fromSide = 'right'; else delete l.fromSide;
    l.fromAt = at;
  } else {
    const d = { left: Math.abs(x - r.left), top: Math.abs(y - r.top), bottom: Math.abs(y - r.bottom) };
    side = d.left <= Math.min(d.top, d.bottom) ? 'left' : d.top < d.bottom ? 'top' : 'bottom';
    at = side === 'left' ? along(y, r.top, r.height) : along(x, r.left, r.width);
    if (side === (l.toSide || 'left') && at === l.toAt) return;
    if (!e.undo) { pushUndo(); e.undo = true; }
    if (side === 'left') delete l.toSide; else l.toSide = side as 'top' | 'bottom';
    l.toAt = at;
  }
  render();
}
function finishEnd(): void {
  const e = endDrag!; endDrag = null;
  if (e.undo) changed();
}
/** puts a started thread above or below its parent, by where the pointer is; true when it changed */
function sideAt(branchId: string, clientY: number, before: () => void): boolean {
  const t = tree(), b = t.branches.find(x => x.id === branchId), st = indexTree(t).startOf.get(branchId);
  if (!b || !st) return false;
  const r = refs.svg.querySelector(`[data-tcall="${CSS.escape(st.from)}"]`)?.getBoundingClientRect(); if (!r) return false;
  const up = clientY < r.top + r.height / 2;
  if (up === (b.side === 'above')) return false;
  before();
  if (up) b.side = 'above'; else delete b.side;
  return true;
}
/** the dragged call swaps places with a box of its thread when the pointer is over that box */
/** where a box stands now, as a move from its column (a box pushed right by a hand-off starts from there) */
function startDx(id: string): number {
  const gb = treeGeom(tree()).boxes.find(b => b.id === id);
  return gb ? Math.round(gb.x - gb.gx) : 0;
}
function swapOver(c: TreeCall, clientX: number): boolean {
  const t = tree();
  for (const o of t.calls) {
    if (o === c || o.branchId !== c.branchId) continue;
    const r = refs.svg.querySelector(`[data-tcall="${CSS.escape(o.id)}"]`)?.getBoundingClientRect();
    if (!r || clientX < r.left + r.width * 0.25 || clientX > r.right - r.width * 0.25) continue;
    const i = t.calls.indexOf(c), j = t.calls.indexOf(o);
    t.calls[i] = o; t.calls[j] = c;
    // a swap that would put a hand-off back in time is not made
    if (orderLoops(t)) {
      t.calls[i] = c; t.calls[j] = o;
      if (drag && !drag.warned) { drag.warned = true; toast('These two cannot swap: a hand-off would go back in time'); }
      return false;
    }
    delete o.dx;
    return true;
  }
  return false;
}
/** dragging from a box's dots. The right dot starts a new thread above or below, by where you let go.
    The top and bottom dots hand work over (drop on another thread's box) or stop a thread (drop on its line). */
/* One handle on each call box. Where it is dropped decides what it makes:
   empty space (or the box's own thread) starts a thread above or below,
   a box on another thread is a hand-off, another thread's line is a stop. */
let link: { from: string; start: [number, number]; sx: number; sy: number; over: Element | null; tip: HTMLElement } | null = null;
interface LinkAim { kind: 'start' | 'handoff' | 'stop' | 'none'; el: HTMLElement | null; text: string; call?: string; branch?: string; above?: boolean }
function linkAim(ev: PointerEvent, l: NonNullable<typeof link>): LinkAim {
  const t = tree(), src = t.calls.find(c => c.id === l.from);
  if (!src) return { kind: 'none', el: null, text: '' };
  if (Math.hypot(ev.clientX - l.sx, ev.clientY - l.sy) < 6) return { kind: 'none', el: null, text: '' };
  const el = document.elementFromPoint(ev.clientX, ev.clientY)?.closest<HTMLElement>('[data-tcall],[data-tbranch]') || null;
  const call = el?.dataset.tcall, branch = el?.dataset.tbranch || t.calls.find(c => c.id === call)?.branchId;
  if (call === src.id) return { kind: 'none', el: null, text: '' };
  if (call?.startsWith(FOLD_CALL)) return { kind: 'none', el: null, text: 'Unfold the frame first' };
  if (el && branch && branch !== src.branchId) {
    const ix = indexTree(t), b = ix.branches.get(branch), name = b ? branchLabel(ix, b) : 'thread';
    if (call) {
      const c = ix.calls.get(call);
      return { kind: 'handoff', el, call, branch, text: `Hand over to ${c?.method || '?'} · ${name}` };
    }
    return { kind: 'stop', el, branch, text: `Stop ${name}` };
  }
  const r = refs.svg.querySelector(`[data-tcall="${CSS.escape(src.id)}"]`)?.getBoundingClientRect();
  const above = !!r && ev.clientY < r.top + r.height / 2;
  return { kind: 'start', el: null, above, text: above ? 'New thread above' : 'New thread below' };
}
function endLink(l: NonNullable<typeof link>): void {
  refs.svg.classList.remove('tt-linking'); refs.overlay.innerHTML = '';
  l.over?.classList.remove('tt-over'); l.tip.remove();
}
function finishLink(ev: PointerEvent): void {
  const l = link!; link = null;
  endLink(l);
  const aim = linkAim(ev, l);
  if (aim.kind === 'none') { if (aim.text) toast(aim.text); return; }
  if (aim.kind === 'start') { addBranch(l.from, !!aim.above); return; }
  pick = { type: aim.kind, from: l.from };
  finishPick({ call: aim.call, branch: aim.branch });
}
const hit = (ev: Event) => (ev.target as Element).closest<HTMLElement>('[data-tcall],[data-tline],[data-tbranch],[data-tframe]');

function boxMenu(callId: string, at: { x: number; y: number }): void {
  const fold = callId.startsWith(FOLD_CALL);
  const items = fold
    ? `<button class="mi" data-a="unfold">Unfold the frame</button>`
    : `<button class="mi" data-a="start">Start a thread here…</button><button class="mi" data-a="handoff">Hand work over…</button><button class="mi" data-a="stop">Stop a thread…</button>
       <button class="mi" data-a="after">Add a call after this</button><button class="mi danger" data-a="del">Delete</button>`;
  showMenu(at, items, a => {
    document.querySelector('.menu')?.remove();
    if (a === 'unfold') { setFold(idOf(callId), false); return; }
    if (a === 'start' || a === 'handoff' || a === 'stop') startPick(a, callId);
    else if (a === 'after') addCallAfter(callId);
    else if (a === 'del') { S.seqSel = new Set([callId]); deleteTree(); }
  });
}
function setFold(objectId: string, on: boolean): void {
  const o = tree().objects.find(x => x.id === objectId); if (!o) return;
  pushUndo(); o.collapsed = on || undefined; if (!on) delete o.collapsed; changed(); select([objectId]);
}

/* ---------- free frames ---------- */
const FRAME_MIN_W = 120, FRAME_MIN_H = 60;
let fdrag: { id: string; corner: string; start: [number, number]; box0: { x: number; y: number; w: number; h: number }; undo: boolean } | null = null;
/** moves a free frame, or (from a corner) sizes it; on a 10 px grid unless Alt is held */
function moveFrame(ev: PointerEvent): void {
  const f = fdrag!, o = tree().objects.find(x => x.id === f.id);
  if (!o?.box) { fdrag = null; return; }
  const p = toWorld(ev.clientX, ev.clientY), dx = p[0] - f.start[0], dy = p[1] - f.start[1];
  if (!f.undo) { if (Math.hypot(dx, dy) * S.view.k < 3) return; pushUndo(); f.undo = true; }
  const r = (v: number) => (ev.altKey ? Math.round(v) : Math.round(v / 10) * 10), b = f.box0;
  if (!f.corner) { o.box = { ...b, x: r(b.x + dx), y: r(b.y + dy) }; render(); return; }
  let x1 = b.x, y1 = b.y, x2 = b.x + b.w, y2 = b.y + b.h;
  if (f.corner.includes('w')) x1 = Math.min(r(x1 + dx), x2 - FRAME_MIN_W); else x2 = Math.max(r(x2 + dx), x1 + FRAME_MIN_W);
  if (f.corner.includes('n')) y1 = Math.min(r(y1 + dy), y2 - FRAME_MIN_H); else y2 = Math.max(r(y2 + dy), y1 + FRAME_MIN_H);
  o.box = { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
  render();
}

export function initThreadEdit(): void {
  const svg = refs.svg;
  svg.addEventListener('pointerdown', ev => {
    if (!isTree() || ev.button !== 0) return;
    const el = hit(ev);
    if (pick) {
      ev.stopImmediatePropagation(); ev.preventDefault();
      if (!el) { endPick(); toast('Cancelled'); return; }
      finishPick({ call: el.dataset.tcall, branch: el.dataset.tbranch });
      return;
    }
    const endh = (ev.target as Element).closest<SVGElement>('[data-tend]');
    if (endh) {
      ev.stopImmediatePropagation(); ev.preventDefault();
      const [line, which] = endh.dataset.tend!.split(':');
      svg.setPointerCapture?.(ev.pointerId);
      endDrag = { line, which: which === 'to' ? 'to' : 'from', undo: false };
      return;
    }
    const port = (ev.target as Element).closest<SVGElement>('[data-tport]');
    const from = port?.dataset.tport;
    if (port && from && !from.startsWith(FOLD_CALL)) {
      ev.stopImmediatePropagation(); ev.preventDefault();
      const r = port.getBoundingClientRect();
      svg.setPointerCapture?.(ev.pointerId);
      const tip = document.createElement('div');
      tip.className = 'tip'; tip.hidden = true; document.body.append(tip);
      link = { from, start: toWorld(r.left + r.width / 2, r.top + r.height / 2), sx: ev.clientX, sy: ev.clientY, over: null, tip };
      svg.classList.add('tt-linking');
      return;
    }
    // a free frame: its corners size it, anywhere else on it moves it
    const grip = (ev.target as Element).closest<SVGElement>('[data-tfgrip]');
    const freeId = grip?.dataset.tfgrip || el?.dataset.tframe;
    const fo = freeId ? tree().objects.find(o => o.id === freeId && o.box) : null;
    if (fo?.box) {
      ev.stopImmediatePropagation(); ev.preventDefault();
      if (!(sel().size === 1 && sel().has(fo.id))) select([fo.id]);
      svg.setPointerCapture?.(ev.pointerId);
      fdrag = { id: fo.id, corner: grip?.dataset.corner || '', start: toWorld(ev.clientX, ev.clientY), box0: { ...fo.box }, undo: false };
      return;
    }
    if (!el) { if (sel().size) { sel().clear(); render(); hooks.buildInspector(); } return; }
    ev.stopImmediatePropagation(); ev.preventDefault();
    const id = el.dataset.tcall ? idOf(el.dataset.tcall) : el.dataset.tline || el.dataset.tbranch || el.dataset.tframe!;
    if (!(sel().size === 1 && sel().has(id))) select([id]);
    const c = el.dataset.tcall && tree().calls.find(x => x.id === el.dataset.tcall);
    const branch = c ? c.branchId : el.dataset.tbranch;
    if (branch && (c || tree().branches.some(b => b.id === branch))) {
      svg.setPointerCapture?.(ev.pointerId);
      drag = { id: c ? c.id : '', branch, start: toWorld(ev.clientX, ev.clientY), dx0: c ? startDx(c.id) : 0, moved: false, undo: false };
    }
  }, true);
  svg.addEventListener('pointermove', ev => {
    if (endDrag) { moveEnd(ev); return; }
    if (fdrag) { moveFrame(ev); return; }
    if (link) {
      const p = toWorld(ev.clientX, ev.clientY), s0 = link.start;
      const aim = linkAim(ev, link);
      // a new thread is a solid line; a hand-off or a stop is dashed, as drawn
      refs.overlay.innerHTML = `<path class="tmp-link${aim.kind === 'start' ? ' solid' : ''}" d="M${s0[0]},${s0[1]} L${p[0]},${p[1]}"/>`;
      if (aim.el !== link.over) { link.over?.classList.remove('tt-over'); aim.el?.classList.add('tt-over'); link.over = aim.el; }
      link.tip.hidden = !aim.text; link.tip.textContent = aim.text;
      link.tip.style.left = `${ev.clientX + 14}px`; link.tip.style.top = `${ev.clientY + 16}px`;
      return;
    }
    if (!drag || !isTree()) return;
    const p = toWorld(ev.clientX, ev.clientY), dx = p[0] - drag.start[0], dy = p[1] - drag.start[1];
    if (!drag.moved && Math.hypot(dx, dy) < 4) return;
    const c = drag.id ? tree().calls.find(x => x.id === drag!.id) : null;
    if (drag.id && !c) { drag = null; return; }
    const once = () => { if (!drag!.undo) { pushUndo(); drag!.undo = true; } };
    drag.moved = true;
    // a call stays on its branch line: only left and right
    if (c) {
      once(); const gb = treeGeom(tree()).boxes.find(b => b.id === c.id);
      c.dx = Math.max(gb ? Math.floor(gb.minX - gb.gx) : 0, Math.round(drag.dx0 + dx)) || undefined; delete c.dy; if (!c.dx) delete c.dx;
      // over another box on the same thread: they swap places
      if (swapOver(c, ev.clientX)) { delete c.dx; drag.dx0 = 0; drag.start = p; }
    }
    if (sideAt(drag.branch, ev.clientY, once) || c) render();
  });
  const end = (ev: PointerEvent) => { if (fdrag) { if (fdrag.undo) { changed(); hooks.buildInspector(); } fdrag = null; return; } if (endDrag) { finishEnd(); return; } if (link) { finishLink(ev); return; } if (drag?.undo) { changed(); hooks.buildInspector(); } drag = null; };
  svg.addEventListener('pointerup', end, true);
  svg.addEventListener('pointercancel', () => { drag = null; if (fdrag?.undo) changed(); fdrag = null; if (endDrag) { if (endDrag.undo) changed(); endDrag = null; } if (link) { endLink(link); link = null; } }, true);
  svg.addEventListener('contextmenu', ev => {
    if (!isTree()) return;
    const el = (ev.target as Element).closest<HTMLElement>('[data-tcall]'); if (!el) return;
    ev.preventDefault(); ev.stopImmediatePropagation();
    select([idOf(el.dataset.tcall!)]);
    boxMenu(el.dataset.tcall!, { x: ev.clientX, y: ev.clientY });
  }, true);
  document.addEventListener('keydown', ev => { if (pick && ev.key === 'Escape') { endPick(); toast('Cancelled'); } }, true);
  hooks.treeInspector = treeInspector;
}

/* ---------- inspector ---------- */
const insp = () => refs.insp;
function focusFirst(): void { setTimeout(() => insp().querySelector<HTMLInputElement>('input.in')?.focus(), 0); }
function bind(sel2: string, apply: (v: string) => void): void {
  const el = $<HTMLInputElement>(sel2); if (!el) return;
  el.addEventListener('focus', beginEdit);
  el.addEventListener('input', () => { touchEdit(); apply(el.value); doc().updated = Date.now(); render(); hooks.scheduleSave(); });
}
const seg = (id: string, items: [string, string][], cur: string) =>
  `<div class="seg" id="${id}" style="grid-template-columns:repeat(${items.length},1fr)">${items.map(([v, l]) => `<button data-v="${v}" class="${v === cur ? 'on' : ''}">${l}</button>`).join('')}</div>`;
const onSeg = (id: string, f: (v: string) => void) => { const el = $(id); if (el) el.onclick = ev => { const b = (ev.target as Element).closest<HTMLElement>('[data-v]'); if (b) f(b.dataset.v!); }; };
const swatches = (id: string, cur: string | null, auto: boolean) =>
  `<div class="swatches" id="${id}">${auto ? `<button class="sw${cur ? '' : ' on'}" data-c="" title="Automatic" aria-label="automatic" style="--sw:var(--panel-2);--swb:var(--line)"></button>` : ''}${GCOLORS.map(c => `<button class="sw${c === cur ? ' on' : ''}" data-c="${c}" style="--sw:var(--gs-${c});--swb:var(--gb-${c})" title="${c[0].toUpperCase() + c.slice(1)}" aria-label="${c}"></button>`).join('')}</div>`;
const onSwatch = (id: string, f: (c: string) => void) => { const el = $(id); if (el) el.onclick = ev => { const b = (ev.target as Element).closest<HTMLElement>('[data-c]'); if (b) f(b.dataset.c!); }; };
const edit = (f: () => void, rebuild = true) => { pushUndo(); f(); changed(); if (rebuild) treeInspector(); };

function callLabel(t: DocTree, id: string): string {
  const ix = indexTree(t), c = ix.calls.get(id); if (!c) return '?';
  const b = ix.branches.get(c.branchId);
  return `${c.method || '?'} · ${b ? branchLabel(ix, b) : '?'}`;
}
const callOptions = (t: DocTree, cur: string | null | undefined, none?: string) =>
  (none ? `<option value="">${none}</option>` : '') + t.calls.map(c => `<option value="${esc(c.id)}"${c.id === cur ? ' selected' : ''}>${esc(callLabel(t, c.id))}</option>`).join('');
const branchOptions = (t: DocTree, cur: string | null | undefined) => {
  const ix = indexTree(t);
  return t.branches.map(b => `<option value="${esc(b.id)}"${b.id === cur ? ' selected' : ''}>${esc(branchLabel(ix, b))}</option>`).join('');
};

/** notes kept from a Java import: they stay until dismissed */
function importNotes(): string {
  const notes = tree().check || [];
  if (!notes.length) return '';
  return `<p class="muted">From the Java import:</p><ul class="tocheck notes">${notes.map((n, i) => `<li><span>${esc(n)}</span><button class="lnk dis" data-n="${i}" title="Dismiss">Done</button></li>`).join('')}</ul>`;
}

export function treeInspector(): void {
  const el = insp(), t = tree(), ids = [...sel()];
  const head = (chip: string, color = 'var(--ink)') => `<div class="ih"><span class="chip" style="--c:${color}">${chip}</span><h3></h3><button class="btn ib" id="iClose" aria-label="Close">${ICON_CLOSE}</button></div>`;
  const del = '<div class="row"><button class="btn ghost danger" id="tDel">Delete</button></div>';
  const done = () => { $('#iClose').onclick = () => { sel().clear(); render(); treeInspector(); }; const d = $('#tDel'); if (d) d.onclick = deleteTree; };
  if (!ids.length) {
    // only the notes from a Java import show here; nothing pops up while drawing
    if (!t.check?.length) { el.hidden = true; el.innerHTML = ''; return; }
    el.hidden = false;
    el.innerHTML = `${head('To check')}${importNotes()}`;
    el.querySelectorAll<HTMLElement>('[data-n]').forEach(b => (b.onclick = () => {
      pushUndo();
      t.check!.splice(Number(b.dataset.n), 1);
      if (!t.check!.length) delete t.check;
      changed(); treeInspector();
    }));
    $('#iClose').onclick = () => { el.hidden = true; };
    return;
  }
  el.hidden = false;
  const id = ids[0], ix = indexTree(t);
  const c = ix.calls.get(id), b = ix.branches.get(id), o = ix.objects.get(id), l = t.lines.find(x => x.id === id);
  const colors = objectColors(t);
  if (c) {
    el.innerHTML = `${head('call', `var(--gt-${safeColor(colors.get(c.objectId) || 'gray')})`)}
      <label class="fld"><span>Method</span><input class="in" id="tMethod" spellcheck="false" placeholder="readLoop()" value="${esc(c.method)}"></label>
      <label class="fld"><span>Class</span><input class="in" id="tObj" spellcheck="false" placeholder="ClientHandler" value="${esc(ix.objects.get(c.objectId)?.cls || '')}"></label>
      ${del}`;
    bind('#tMethod', v => { c.method = v; });
    // typing a class puts the call on that class's object; a new class makes a new object
    $<HTMLInputElement>('#tObj').addEventListener('change', ev => {
      const v = (ev.target as HTMLInputElement).value.trim(), cur = ix.objects.get(c.objectId);
      if (!v || v === cur?.cls) return;
      const same = t.objects.find(x => x.cls === v);
      edit(() => {
        if (same) { c.objectId = same.id; return; }
        // an object only this call uses is renamed rather than left behind (a linked class box takes the new name too)
        const alone = cur && !t.calls.some(x => x !== c && x.objectId === cur.id) && !t.branches.some(x => x.objectId === cur.id);
        if (alone) { cur!.cls = v; return; }
        const n = newObject(); n.cls = v; c.objectId = n.id;
      });
    });
    startHereField(c.id);
  } else if (b) {
    const start = ix.startOf.get(b.id);
    el.innerHTML = `${head('thread', `var(--gt-${safeColor(b.color)})`)}
      <label class="fld"><span>Name</span><input class="in" id="tName" spellcheck="false" placeholder="Reader" value="${esc(b.name)}"></label>
      <div class="fld"><span>Kind</span>${seg('tKind', KINDS, b.kind)}</div>
      ${start ? `<label class="fld"><span>Started by<em>${esc(callLabel(t, start.from))}</em></span><input class="in" id="tHow" spellcheck="false" placeholder="execute, submit, new Thread" value="${esc(start.how || '')}"></label>` : ''}
      <div class="fld"><span>How it ends</span>${seg('tEnd', [['end', 'It ends'], ['exit', 'Until app exit'], ['', 'Not said']], b.end || '')}</div>
      ${b.end === 'end' ? `<label class="fld"><span>Why it ends</span><input class="in" id="tReason" spellcheck="false" placeholder="readLine() = null / IOException" value="${esc(b.reason || '')}"></label>` : ''}
      <div class="fld"><span>Color</span>${swatches('tColor', b.color, false)}</div>
      ${del}`;
    // branches of one thread type share its name, kind and colour
    const same = () => t.branches.filter(x => x === b || (!!b.threadId && x.threadId === b.threadId));
    bind('#tName', v => { for (const x of same()) x.name = v; });
    if (start) bind('#tHow', v => { start.how = v; });
    if (b.end === 'end') bind('#tReason', v => { b.reason = v; });
    onSeg('#tKind', v => edit(() => { for (const x of same()) x.kind = v as ThreadKind; }));
    onSeg('#tEnd', v => edit(() => { b.end = (v || null) as DocBranch['end']; }));
    onSwatch('#tColor', v => edit(() => { for (const x of same()) x.color = v as GroupColor; }));
  } else if (o) {
    el.innerHTML = `${head('object', `var(--gt-${safeColor(colors.get(o.id) || 'gray')})`)}
      <label class="fld"><span>Class</span><input class="in" id="tCls" spellcheck="false" value="${esc(o.cls)}"></label>
      <div class="two"><label class="fld"><span>Instance<em>optional</em></span><input class="in" id="tInst" spellcheck="false" placeholder="Béla" value="${esc(o.name)}"></label>
      <label class="fld"><span>How many<em>optional</em></span><input class="in" id="tCount" spellcheck="false" placeholder="1 per client" value="${esc(o.count || '')}"></label></div>
      ${o.box ? '' : `<label class="fld"><span>Born in<em>where "new" runs</em></span><select class="in" id="tBorn">${callOptions(t, o.bornAt, 'not shown')}</select></label>`}
      <div class="fld"><span>Color</span>${swatches('tColor', o.color || null, true)}</div>
      ${o.box ? '<p class="muted">Drag the frame to move it, its corners to size it.</p>' : ''}
      ${del}`;
    bind('#tCls', v => { o.cls = v; });
    bind('#tInst', v => { o.name = v; });
    bind('#tCount', v => { o.count = v; });
    const born = $<HTMLSelectElement>('#tBorn');
    if (born) born.onchange = ev => edit(() => { o.bornAt = (ev.target as HTMLSelectElement).value || null; });
    onSwatch('#tColor', v => edit(() => { o.color = (v || null) as GroupColor | null; }));
  } else if (l) {
    el.innerHTML = `${head(LINE_NAME[l.type] + ' line', l.type === 'stop' ? 'var(--danger, #c0392b)' : 'var(--ink)')}
      <label class="fld"><span>How<em>${l.type === 'start' ? 'execute, submit, new Thread' : l.type === 'handoff' ? 'queue, invokeLater, signal' : 'cancel(true), interrupt(), close()'}</em></span><input class="in" id="tHow" spellcheck="false" value="${esc(l.how || '')}"></label>
      <label class="fld"><span>From</span><select class="in" id="tFrom">${callOptions(t, l.from)}</select></label>
      <label class="fld"><span>To</span><select class="in" id="tTo">${l.type === 'handoff' ? callOptions(t, l.to) : branchOptions(t, l.to)}</select></label>
      ${del}`;
    bind('#tHow', v => { l.how = v; });
    $<HTMLSelectElement>('#tFrom').onchange = ev => edit(() => {
      const v = (ev.target as HTMLSelectElement).value;
      // a box that already starts a thread gets a copy for this one
      l.from = l.type === 'start' ? freeStarter(t, v, uid, l.id)?.id || v : v;
      if (l.type === 'start') delete l.fromAt;
    });
    $<HTMLSelectElement>('#tTo').onchange = ev => edit(() => { l.to = (ev.target as HTMLSelectElement).value; });
  } else { sel().clear(); treeInspector(); return; }
  done();
}
