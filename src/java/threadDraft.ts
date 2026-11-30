import type { DocBranch, DocObject, DocTree, Doc } from '../core/doc';
import { uid } from '../model/ids';
import { freeStarter } from '../core/threadTreeInfo';
import type { GroupColor, TreeCall } from '../model/types';
import type { HintShared, ThreadHints } from './threads';

/* ------------------------------------------------------------------------------------------------
   Turns thread hints into a draft thread tree:
   - a branch per thread found, its first call the code it runs;
   - the start line leaves the call that holds the start (submit, execute, start…);
   - queue hand-offs go from the put to the take, invokeLater from its caller to the EDT;
   - a callback is a call marked "via callback" on the thread that runs it;
   - cancel(true), interrupt() and close() become stop lines when the thread they stop is clear;
   - threads started once per connection run inside their object's lifetime frame;
   - protections come from volatile fields, java.util.concurrent types and synchronized code.
   Whatever is uncertain is kept in the tree's "To check" list.
   ------------------------------------------------------------------------------------------------ */

const COLORS: GroupColor[] = ['blue', 'green', 'violet', 'amber', 'teal', 'rose', 'lemon', 'gray'];
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** a shared field as a protection chip */
function protection(s: HintShared): string {
  if (s.badge === 'volatile') return 'volatile';
  if (s.badge === 'locked') return 'synchronized';
  if (/BlockingQueue|TransferQueue|SynchronousQueue|DelayQueue/.test(s.type)) return 'BlockingQueue';
  if (/^Concurrent(Hash)?Map$/.test(s.type)) return 'ConcurrentHashMap';
  return s.type;
}

export function threadDraftTree(h: ThreadHints, elementOf: (cls: string) => string | undefined): DocTree {
  const t: DocTree = { objects: [], branches: [], calls: [], lines: [], check: [...h.toCheck] };
  const objectOf = new Map<string, DocObject>(), branchOf = new Map<string, DocBranch>();
  const object = (cls: string): DocObject => {
    let o = objectOf.get(cls);
    if (!o) { o = { id: uid(), elementId: elementOf(cls) || uid(), cls, name: '', color: null, bornAt: null }; objectOf.set(cls, o); t.objects.push(o); }
    return o;
  };
  /** the call of `cls.method()` on a lane's branch, added at the end of the branch the first time */
  const call = (lane: string, cls: string, method: string, via?: 'callback'): TreeCall | null => {
    const b = branchOf.get(lane); if (!b) return null;
    const o = object(cls), m = method + '()';
    const have = t.calls.find(c => c.branchId === b.id && c.objectId === o.id && c.method === m && (c.via || '') === (via || ''));
    if (have) return have;
    const c: TreeCall = { id: uid(), branchId: b.id, objectId: o.id, method: m, ...(via ? { via } : {}) };
    t.calls.push(c);
    return c;
  };
  const split = (key: string) => { const i = key.lastIndexOf('.'); return { cls: key.slice(0, i), method: key.slice(i + 1) }; };

  h.lanes.forEach((l, i) => {
    const b: DocBranch = { id: uid(), threadId: '', name: cap(l.name), kind: l.kind, color: COLORS[i % COLORS.length], objectId: null, end: null };
    t.branches.push(b); branchOf.set(l.id, b);
    if (l.step) call(l.id, l.step.cls, l.step.method);
  });
  // the start lines leave the method that holds the start
  for (const k of h.links.filter(x => x.type === 'spawn')) {
    const l = h.lanes.find(x => x.id === k.to.lane), b = l && branchOf.get(l.id); if (!l || !b) continue;
    const at = split(l.startedIn);
    const first = call(k.from.lane, at.cls, at.method); if (!first) continue;
    const from = freeStarter(t, first.id, uid)!;   // one box starts one thread
    t.lines.push({ id: uid(), type: 'start', from: from.id, to: b.id, how: l.how === 'submit' || l.how === 'execute' ? `${l.executor || 'executor'}.${l.how}` : l.evidence.replace(/ in .*$/, '') });
  }
  for (const s of h.steps) call(s.lane, s.cls, s.method, s.via);
  // hand-offs: a queue goes from the put to the take; invokeLater from its caller to the EDT
  for (const k of h.links.filter(x => x.type === 'queue')) {
    const from = k.at && call(k.from.lane, k.at.cls, k.at.method); if (!from) continue;
    for (const r of h.links.filter(x => x.type === 'reads' && x.to.shared === k.to.shared)) {
      const to = r.at && call(r.from.lane, r.at.cls, r.at.method);
      if (to && to.branchId !== from.branchId) t.lines.push({ id: uid(), type: 'handoff', from: from.id, to: to.id, how: `queue ${k.label.replace('(…)', '')} / ${r.label.replace('()', '')}` });
    }
  }
  for (const k of h.links.filter(x => x.type === 'invokeLater')) {
    const from = k.at && call(k.from.lane, k.at.cls, k.at.method);
    const to = k.to.cls && k.to.method ? call(k.to.lane!, k.to.cls, k.to.method) : null;
    if (from && to) t.lines.push({ id: uid(), type: 'handoff', from: from.id, to: to.id, how: 'invokeLater' });
  }
  // stops: from the call that reaches the stop (on another thread) to the thread it stops
  for (const s of h.stops) {
    const target = branchOf.get(s.lane); if (!target) continue;
    const key = `${s.at.cls}.${s.at.method}`;
    const on = t.calls.filter(c => c.branchId !== target.id && (`${t.objects.find(o => o.id === c.objectId)!.cls}.${c.method.replace('()', '')}` === key));
    // not a call of its own yet: the stop runs inside a call on another thread (e.g. disconnect → close)
    const via = on[0] || h.steps.filter(x => x.lane !== s.lane).map(x => call(x.lane, x.cls, x.method)).find(Boolean) || null;
    if (!via) { t.check!.push(`${key}() stops ${target.name} with ${s.how}; draw the stop line from the call that does it.`); continue; }
    t.lines.push({ id: uid(), type: 'stop', from: via.id, to: target.id, how: s.how });
    if (!target.end) target.end = 'end';
    if (!on.length) t.check!.push(`${target.name} is stopped with ${s.how} in ${key}(); the stop line starts at ${via.method}, which reaches it. Check that this is the right call.`);
  }
  // threads started once per connection run inside the object the first of them runs on
  if (h.group) {
    const lanes = h.lanes.filter(l => h.group!.lanes.includes(l.id));
    const root = lanes.find(l => !h.links.some(k => k.type === 'spawn' && k.to.lane === l.id && lanes.some(x => x.id === k.from.lane))) || lanes[0];
    if (root?.step) {
      const o = object(root.step.cls);
      o.count = `1 per ${h.group.of}`;
      for (const l of lanes) branchOf.get(l.id)!.objectId = o.id;
      // born where its thread is started, when "new" is right there
      const spawn = h.links.find(k => k.type === 'spawn' && k.to.lane === root.id);
      const at = split(root.startedIn);
      const born = spawn && t.calls.find(c => c.branchId === branchOf.get(spawn.from.lane)?.id && t.objects.find(x => x.id === c.objectId)?.cls === at.cls && c.method === at.method + '()');
      if (born) o.bornAt = born.id;
    }
  }
  // protections: every call on an object whose class has volatile, concurrent or synchronized state
  for (const s of h.shared) {
    const o = objectOf.get(s.cls); if (!o) continue;
    const g = protection(s);
    for (const c of t.calls) if (c.objectId === o.id && !(c.guard || []).includes(g)) c.guard = [...(c.guard || []), g];
  }
  if (h.shared.length) t.check!.push('Protections come from each class\'s fields (volatile, java.util.concurrent, synchronized). Check that they cover the calls they are on.');
  // a thread nobody starts in the code, other than main and the EDT
  for (const l of h.lanes) if (l.startedIn && !h.links.some(k => k.type === 'spawn' && k.to.lane === l.id)) t.check!.push(`${cap(l.name)}: started in ${l.startedIn}(), but which thread runs that is not clear. Draw its start line.`);
  return t;
}

export function threadDraftDoc(h: ThreadHints, name: string, elementOf: (cls: string) => string | undefined): Doc {
  return { id: uid(), name, type: 'threads', routing: 'ortho', view: null, updated: Date.now(), nodes: [], edges: [], groups: [], tree: threadDraftTree(h, elementOf) };
}
