/* What a thread tree means, without any geometry: the start tree, the lane order, which calls are
   shared or foreign, the "To check" warnings and the object summary. Pure functions. */
import type { DocBranch, DocObject, DocTree } from './doc';
import type { GroupColor, TreeCall, TreeLine } from '../model/types';

/** the object palette, by order; gray is kept for helper objects */
export const OBJECT_PALETTE: GroupColor[] = ['blue', 'green', 'violet', 'amber', 'rose', 'teal', 'lemon'];

export const isMain = (b: DocBranch): boolean => b.name.trim().toLowerCase() === 'main';
/** a thread nobody in the diagram has to start: Main, the Swing EDT and pool threads */
export const startsItself = (b: DocBranch): boolean => isMain(b) || b.kind === 'edt' || b.kind === 'pool';

export interface TreeIndex {
  objects: Map<string, DocObject>;
  branches: Map<string, DocBranch>;
  calls: Map<string, TreeCall>;
  /** the calls of each branch, in order */
  callsOf: Map<string, TreeCall[]>;
  /** the start line that starts each branch (the first, when there are more) */
  startOf: Map<string, TreeLine>;
  /** the branch each branch was started from */
  parent: Map<string, string>;
  /** the frame each object's frame is drawn in (by where the object is born) */
  frameParent: Map<string, string | null>;
  /** objects that have a frame: they own at least one branch */
  framed: Set<string>;
}

export function indexTree(t: DocTree): TreeIndex {
  const objects = new Map(t.objects.map(o => [o.id, o]));
  const branches = new Map(t.branches.map(b => [b.id, b]));
  const calls = new Map(t.calls.map(c => [c.id, c]));
  const callsOf = new Map<string, TreeCall[]>(t.branches.map(b => [b.id, []]));
  for (const c of t.calls) callsOf.get(c.branchId)?.push(c);
  const startOf = new Map<string, TreeLine>(), parent = new Map<string, string>();
  for (const l of t.lines) {
    if (l.type !== 'start' || startOf.has(l.to) || !branches.has(l.to)) continue;
    const src = calls.get(l.from);
    if (!src || src.branchId === l.to) continue;
    startOf.set(l.to, l); parent.set(l.to, src.branchId);
  }
  // a start that would make a loop (a branch started from its own descendant) is not part of the tree
  for (const id of [...parent.keys()]) {
    const seen = new Set<string>([id]);
    for (let p = parent.get(id); p; p = parent.get(p)) { if (seen.has(p)) { parent.delete(id); startOf.delete(id); break; } seen.add(p); }
  }
  const framed = new Set(t.branches.map(b => b.objectId).filter((x): x is string => !!x && objects.has(x)));
  const frameParent = new Map<string, string | null>();
  for (const id of framed) {
    const born = calls.get(objects.get(id)!.bornAt || '');
    let owner = born ? branches.get(born.branchId)?.objectId || null : null;
    if (owner && !framed.has(owner)) owner = null;
    frameParent.set(id, owner === id ? null : owner);
  }
  // frames that would contain each other are put at the top
  for (const id of framed) {
    const seen = new Set<string>([id]);
    for (let p = frameParent.get(id); p; p = frameParent.get(p) ?? null) { if (seen.has(p)) { frameParent.set(id, null); break; } seen.add(p); }
  }
  return { objects, branches, calls, callsOf, startOf, parent, frameParent, framed };
}

/** the branches in start-tree order: a parent first, then its children in the order they were started */
export function startTreeOrder(t: DocTree, ix: TreeIndex = indexTree(t)): string[] {
  const pos = new Map(t.branches.map((b, i) => [b.id, i]));
  const kids = new Map<string, string[]>();
  for (const [c, p] of ix.parent) { if (!kids.has(p)) kids.set(p, []); kids.get(p)!.push(c); }
  const callPos = new Map<string, number>();
  for (const list of ix.callsOf.values()) list.forEach((c, i) => callPos.set(c.id, i));
  const startAt = (b: string) => callPos.get(ix.startOf.get(b)!.from) ?? 0;
  for (const list of kids.values()) list.sort((a, b) => startAt(a) - startAt(b) || pos.get(a)! - pos.get(b)!);
  const roots = t.branches.filter(b => !ix.parent.has(b.id)).sort((a, b) => Number(isMain(b)) - Number(isMain(a)) || pos.get(a.id)! - pos.get(b.id)!);
  const out: string[] = [];
  const walk = (id: string) => { out.push(id); for (const k of kids.get(id) || []) walk(k); };
  for (const r of roots) walk(r.id);
  return out;
}

/** the frames an object's frame sits in, outermost first */
export function frameChain(ix: TreeIndex, objectId: string | null | undefined): string[] {
  const out: string[] = [];
  for (let o = objectId && ix.framed.has(objectId) ? objectId : null; o; o = ix.frameParent.get(o) ?? null) out.unshift(o);
  return out;
}

/**
 * The lane order: start-tree order, then regrouped so that a frame's lanes form one block
 * (frames nest, never cross). Each block keeps the place of its earliest lane.
 */
export function laneOrder(t: DocTree, ix: TreeIndex = indexTree(t)): string[] {
  const dfs = startTreeOrder(t, ix);
  const rank = new Map(dfs.map((b, i) => [b, i]));
  type Item = { kind: 'branch'; id: string; rank: number } | { kind: 'frame'; id: string; rank: number; items: Item[] };
  const frames = new Map<string, Item & { kind: 'frame' }>();
  const frameItem = (id: string) => { let f = frames.get(id); if (!f) { f = { kind: 'frame', id, rank: Infinity, items: [] }; frames.set(id, f); } return f; };
  const top: Item[] = [];
  for (const id of ix.framed) {
    const p = ix.frameParent.get(id);
    (p ? frameItem(p).items : top).push(frameItem(id));
  }
  for (const b of dfs) {
    const o = ix.branches.get(b)!.objectId;
    const item: Item = { kind: 'branch', id: b, rank: rank.get(b)! };
    (o && ix.framed.has(o) ? frameItem(o).items : top).push(item);
  }
  const settle = (items: Item[]): number => {
    let m = Infinity;
    for (const it of items) { if (it.kind === 'frame') it.rank = settle(it.items); m = Math.min(m, it.rank); }
    items.sort((a, b) => a.rank - b.rank);
    return m;
  };
  settle(top);
  const out: string[] = [];
  const flat = (items: Item[]) => { for (const it of items) it.kind === 'branch' ? out.push(it.id) : flat(it.items); };
  flat(top);
  return out;
}

/** is branch `b` inside object `o`'s frame (directly, or in a frame nested in it)? */
export function insideFrame(ix: TreeIndex, branchId: string, objectId: string): boolean {
  return frameChain(ix, ix.branches.get(branchId)?.objectId).includes(objectId);
}

export interface CallFlags { shared: boolean; foreign: boolean }

/**
 * foreign: the call's object has a frame, and the call runs on a branch outside it.
 * shared: the object's calls run on two or more branches, and either the object has no frame
 * or the same method also runs on another branch.
 */
export function callFlags(t: DocTree, ix: TreeIndex = indexTree(t)): Map<string, CallFlags> {
  const byObj = new Map<string, TreeCall[]>();
  for (const c of t.calls) { if (!byObj.has(c.objectId)) byObj.set(c.objectId, []); byObj.get(c.objectId)!.push(c); }
  const out = new Map<string, CallFlags>();
  for (const c of t.calls) {
    const mine = byObj.get(c.objectId)!;
    const many = new Set(mine.map(x => x.branchId)).size > 1;
    const framed = ix.framed.has(c.objectId);
    const sameMethodElsewhere = mine.some(x => x.branchId !== c.branchId && methodKey(x.method) === methodKey(c.method));
    out.set(c.id, { foreign: framed && !insideFrame(ix, c.branchId, c.objectId), shared: many && (!framed || sameMethodElsewhere) });
  }
  return out;
}

const methodKey = (m: string): string => (/([A-Za-z_$][\w$]*)\s*\(/.exec(m)?.[1] ?? m.trim());
const shortMethod = (m: string): string => /([A-Za-z_$][\w$]*)\s*\(/.exec(m)?.[1] ?? m.trim();

/** "ClientHandler · Béla", or the class alone */
export const objectLabel = (o: Pick<DocObject, 'cls' | 'name'>): string => (o.name.trim() ? `${o.cls} · ${o.name.trim()}` : o.cls);
/** the frame header: "ClientHandler · Béla – 1 per client" */
export const frameTitle = (o: DocObject): string => objectLabel(o) + (o.count?.trim() ? ' – ' + o.count.trim() : '');
/** a branch's name, with its object's instance name when it has one: "Reader · Anna" */
export function branchLabel(ix: TreeIndex, b: DocBranch): string {
  const o = b.objectId ? ix.objects.get(b.objectId) : null;
  return o?.name.trim() ? `${b.name || 'thread'} · ${o.name.trim()}` : b.name || 'thread';
}

/** each object's colour: its own, gray for helpers, else the next palette colour */
export function objectColors(t: DocTree): Map<string, GroupColor> {
  const out = new Map<string, GroupColor>();
  let i = 0;
  for (const o of t.objects) out.set(o.id, o.color || (o.helper ? 'gray' : OBJECT_PALETTE[i++ % OBJECT_PALETTE.length]));
  return out;
}

export interface Warning { id: string; text: string; /** what to select: a call, branch, object or line id */ target: string }

export function treeWarnings(t: DocTree, ix: TreeIndex = indexTree(t), flags = callFlags(t, ix)): Warning[] {
  const out: Warning[] = [];
  const label = (b: DocBranch) => branchLabel(ix, b);
  for (const c of t.calls) {
    const f = flags.get(c.id)!;
    if ((f.shared || f.foreign) && !(c.guard || []).some(g => g.trim())) {
      const o = ix.objects.get(c.objectId);
      out.push({ id: 'guard-' + c.id, target: c.id,
        text: `${c.method || 'This call'} on ${o ? objectLabel(o) : 'its object'} is ${f.foreign ? 'called from a foreign thread' : 'shared'}. How is it protected?` });
    }
  }
  const starts = new Map<string, number>();
  for (const l of t.lines) if (l.type === 'start') starts.set(l.to, (starts.get(l.to) || 0) + 1);
  for (const b of t.branches) {
    if (!b.end || (b.end === 'end' && !b.reason?.trim())) out.push({ id: 'end-' + b.id, target: b.id, text: `Who stops this thread? ${label(b)} has no end${b.end ? ' reason' : ''}.` });
    if (!ix.startOf.has(b.id) && !startsItself(b)) out.push({ id: 'start-' + b.id, target: b.id, text: `Who starts ${label(b)}? Draw a start line to it.` });
    if ((starts.get(b.id) || 0) > 1) out.push({ id: 'twice-' + b.id, target: b.id, text: `${label(b)} is started more than once. One branch is one thread.` });
  }
  for (const l of t.lines) {
    const src = ix.calls.get(l.from);
    if (l.type === 'stop') {
      const b = ix.branches.get(l.to);
      if (b && b.end !== 'end') out.push({ id: 'stop-' + l.id, target: l.id, text: `A stop line runs to ${label(b)}, which has no end bar. Give it an end.` });
    }
    if (l.type === 'start') {
      const b = ix.branches.get(l.to);
      if (b && (src?.branchId === b.id || ix.startOf.get(b.id) !== l)) out.push({ id: 'begin-' + l.id, target: l.id, text: `A start line does not run to the start of a new branch (${label(b)}).` });
    }
    if (l.type === 'handoff' && src && ix.calls.get(l.to)?.branchId === src.branchId) out.push({ id: 'same-' + l.id, target: l.id, text: 'A hand-off stays on its own branch. It should go to another thread.' });
  }
  for (const id of ix.framed) {
    const o = ix.objects.get(id)!;
    for (const b of t.branches) {
      if (b.objectId === id && b.end === 'exit') out.push({ id: 'outlive-' + b.id, target: b.id, text: `${label(b)} runs until app exit, but it is inside ${objectLabel(o)}, which ends. Does it outlive its object?` });
    }
  }
  return out;
}

/** the inspector's object summary */
export function objectSummary(t: DocTree, objectId: string, ix: TreeIndex = indexTree(t), flags = callFlags(t, ix)): string[] {
  const o = ix.objects.get(objectId);
  if (!o) return [];
  const born = ix.calls.get(o.bornAt || '');
  const bornB = born ? ix.branches.get(born.branchId) : null;
  const inside = t.branches.filter(b => b.objectId === objectId).map(b => b.name || 'thread');
  const foreign = t.calls.filter(c => c.objectId === objectId && flags.get(c.id)?.foreign)
    .map(c => `${branchLabel(ix, ix.branches.get(c.branchId)!)} (${shortMethod(c.method)})`);
  const guards = [...new Set(t.calls.filter(c => c.objectId === objectId).flatMap(c => c.guard || []).map(g => g.trim()).filter(Boolean))];
  const uniq = (xs: string[]) => [...new Set(xs)];
  return [
    `Born on: ${born && bornB ? `${branchLabel(ix, bornB)} (${shortMethod(born.method)})` : 'not shown'}.`,
    ...(inside.length ? [`Threads inside: ${uniq(inside).join(', ')}.`] : []),
    ...(foreign.length ? [`Foreign callers: ${uniq(foreign).join(', ')}.`] : []),
    ...(guards.length ? [`Protected by: ${guards.join(', ')}.`] : []),
  ];
}

/** "Show lifetime": where an object is born and where it ends */
export function lifetimeText(t: DocTree, objectId: string, ix: TreeIndex = indexTree(t)): string {
  const o = ix.objects.get(objectId);
  if (!o) return '';
  const born = ix.calls.get(o.bornAt || '');
  const from = born ? `Born in ${shortMethod(born.method)} on ${branchLabel(ix, ix.branches.get(born.branchId)!)}` : 'Born before the diagram starts';
  const own = t.branches.filter(b => b.objectId === objectId);
  if (!own.length) {
    const lastUse = [...t.calls].reverse().find(c => c.objectId === objectId);
    return `${from}. Lives until app exit${lastUse ? `; last used in ${shortMethod(lastUse.method)}` : ''}.`;
  }
  if (own.some(b => b.end === 'exit')) return `${from}. Lives until app exit.`;
  const reasons = [...new Set(own.map(b => b.reason?.trim()).filter(Boolean))];
  return `${from}. Ends when its threads end${reasons.length ? ': ' + reasons.join('; ') : ''}.`;
}
