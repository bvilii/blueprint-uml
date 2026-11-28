import type { Doc, REdge, RNode } from '../core/doc';
import { uid } from '../model/ids';
import type { GroupColor } from '../model/types';
import type { ThreadHints } from './threads';

/* ------------------------------------------------------------------------------------------------
   Turns thread hints into a draft thread diagram: one lane per thread found (with the evidence as
   "started by"), their steps, the shared objects (inside the group when each instance has its own),
   every hand-off the summary reports, and a "To check" note with everything that is uncertain.
   ------------------------------------------------------------------------------------------------ */

const W = 300, GAP = 30, TOP = 60, LANE_H = 440;
const COLORS: GroupColor[] = ['gray', 'blue', 'green', 'violet', 'amber', 'teal', 'rose', 'lemon'];

export function threadDraftDoc(h: ThreadHints, name: string, elementOf: (cls: string) => string | undefined): Doc {
  const nodes: RNode[] = [], edges: REdge[] = [];
  const laneId = new Map<string, string>(), stepId = new Map<string, string>();
  const inGroup = new Set(h.group?.lanes || []);
  // lanes left to right: those outside the group first, then the group's
  const order = [...h.lanes.filter(l => !inGroup.has(l.id)), ...h.lanes.filter(l => inGroup.has(l.id))];
  const groupAt = order.findIndex(l => inGroup.has(l.id));
  let x = 0;
  const stepAt = (lane: string, cls: string, method: string, via?: 'callback'): string => {
    const key = `${lane}|${cls}.${method}|${via || ''}`;
    const have = stepId.get(key); if (have) return have;
    const l = nodes.find(n => n.id === laneId.get(lane))!, count = nodes.filter(n => n.kind === 'step' && n.lane === l.id).length;
    const s: RNode = { id: uid(), kind: 'step', name: cls, member: method + '()', x: l.x + 20, y: l.y + 150 + count * 80, lane: l.id, ...(via ? { via } : {}) };
    const el = elementOf(cls); if (el) s.elementId = el;
    nodes.push(s); stepId.set(key, s.id);
    return s.id;
  };
  order.forEach((l, i) => {
    if (i === groupAt && groupAt > 0) x += 20;   // room for the group's frame
    const alone = l.per && !h.group;
    const n: RNode = {
      id: uid(), kind: 'lane', threadId: uid(), name: l.name, tkind: l.kind, multi: alone ? 'per' : 'app', of: alone ? 'connection' : '',
      color: COLORS[i % COLORS.length], startedBy: l.evidence, endsWhen: '', x, y: TOP, w: W, h: LANE_H,
    };
    nodes.push(n); laneId.set(l.id, n.id);
    if (l.step) stepAt(l.id, l.step.cls, l.step.method);
    x += W + GAP;
  });
  for (const s of h.steps) if (laneId.has(s.lane)) stepAt(s.lane, s.cls, s.method, s.via);

  // the group's frame around its lanes, with room below them for the objects each instance has
  const groupShared = h.group ? h.shared.filter(s => s.inGroup) : [];
  const groupLanes = order.filter(l => inGroup.has(l.id)).map(l => nodes.find(n => n.id === laneId.get(l.id))!);
  if (h.group && groupLanes.length) {
    const gx = Math.min(...groupLanes.map(n => n.x)) - 20, gw = Math.max(...groupLanes.map(n => n.x + (n.w || W))) + 20 - gx;
    nodes.unshift({ id: uid(), kind: 'tgroup', name: h.group.name, multi: 'per', of: h.group.of, color: 'gray', instances: ['A', 'B'], x: gx, y: 0, w: gw, h: TOP + LANE_H + 40 + Math.ceil(groupShared.length / 2) * 120 });
  }
  const sharedId = new Map<string, string>();
  const shared = (s: ThreadHints['shared'][number], px: number, py: number) => {
    const n: RNode = { id: uid(), kind: 'shared', name: s.cls, member: s.field ? `${s.field} : ${s.type}` : 'synchronized', badge: s.badge, owner: null, x: px, y: py };
    const el = elementOf(s.cls); if (el) n.elementId = el;
    nodes.push(n); sharedId.set(`${s.cls}.${s.field}`, n.id);
  };
  groupShared.forEach((s, i) => shared(s, (groupLanes[0]?.x ?? 0) + 10 + (i % 2) * (W + GAP), TOP + LANE_H + 40 + Math.floor(i / 2) * 120));
  h.shared.filter(s => !(s.inGroup && h.group)).forEach((s, i) => shared(s, x + 80, TOP + 40 + i * 120));

  // every hand-off the summary counts
  for (const k of h.links) {
    const from = laneId.has(k.from.lane) ? stepAt(k.from.lane, k.from.cls, k.from.method) : null;
    let to: string | undefined;
    if (k.to.shared) to = sharedId.get(k.to.shared);
    else if (k.to.lane && laneId.has(k.to.lane)) to = k.to.cls && k.to.method ? stepAt(k.to.lane, k.to.cls, k.to.method, k.type === 'callback' ? 'callback' : undefined) : laneId.get(k.to.lane);
    if (!from || !to) continue;
    const e: REdge = { id: uid(), type: k.type, from, to, label: k.label, fromMult: '', toMult: '' };
    // how the target thread is started goes onto its spawn arrow
    const target = k.type === 'spawn' && k.to.lane ? h.lanes.find(l => l.id === k.to.lane) : undefined;
    if (target?.how) { e.how = target.how as REdge['how']; if (target.executor) e.executor = target.executor; }
    edges.push(e);
  }
  // what is uncertain, below everything
  const bottom = Math.max(0, ...nodes.map(n => n.y + (n.h || 120)));
  if (h.toCheck.length) nodes.push({ id: uid(), kind: 'note', text: 'To check (draft from Java import):\n' + h.toCheck.map(t => '• ' + t).join('\n'), w: 560, x: 0, y: bottom + 50 });
  return { id: uid(), name, type: 'threads', routing: 'ortho', view: null, updated: Date.now(), nodes, edges, groups: [] };
}
