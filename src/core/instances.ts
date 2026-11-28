import type { Doc, REdge, RNode } from './doc';
import { computeGeom } from './geometry';
import { INSTANCES } from '../model/types';

/* ------------------------------------------------------------------------------------------------
   Instance view of a thread diagram. A lane whose thread exists several times ("1 per client",
   a pool) is shown as two example instances, A and B, side by side; its steps, and shared objects
   that each of its threads owns (each writer's queue), are copied for both. Arrows of the type view
   are repeated per instance; arrows drawn here join instances ("reader A queues into writer B's
   queue") and are stored with the diagram as instance arrows ("<id>~A").
   ------------------------------------------------------------------------------------------------ */

const GAP = 30;
export const instId = (id: string, i: string): string => `${id}~${i}`;
export const baseId = (id: string): string => id.split('~')[0];
const isMulti = (n: RNode | undefined): boolean => !!n && (n.kind === 'lane' || n.kind === 'tgroup') && !!n.multi && n.multi !== 'app';

/** builds the instance view of a diagram (a new Doc; the original is not changed) */
export function expandInstances(doc: Doc): Doc {
  const d: Doc = JSON.parse(JSON.stringify(doc));
  const geom = computeGeom(d);   // also works out which group and lane everything sits in
  const geo = (n: RNode) => geom.get(n.id)!;
  // the parts shown twice: thread groups that exist several times (with everything in them),
  // and lanes outside any group that exist several times (with their steps and own objects)
  const units = d.nodes.filter(n => (n.kind === 'tgroup' && isMulti(n)) || (n.kind === 'lane' && !n.tgroup && isMulti(n))).sort((a, b) => a.x - b.x);
  const unitIds = new Set(units.map(u => u.id));
  const unitOf = (n: RNode): string | null => {
    if (unitIds.has(n.id)) return n.id;
    if (n.tgroup && unitIds.has(n.tgroup)) return n.tgroup;
    if (n.kind === 'step' && n.lane && unitIds.has(n.lane)) return n.lane;
    return null;
  };
  // make room: every unit gets a B copy right next to it, and everything to its right moves over
  const width = (u: RNode) => geo(u).w + GAP, start = new Map<string, number>();
  let acc = 0;
  for (const u of units) { start.set(u.id, acc); acc += width(u); }
  const shiftAt = (x: number) => { let s = 0; for (const u of units) if (x >= u.x + geo(u).w) s = Math.max(s, start.get(u.id)! + width(u)); return s; };
  const lanes = d.nodes.filter(n => n.kind === 'lane');

  const out: RNode[] = [], copies = new Map<string, string[]>();
  for (const n of d.nodes) {
    const u = unitOf(n);
    // a shared object a lane owns (each thread has its own copy): A and B stacked in the shared zone
    if (n.kind === 'shared' && !u && n.owner && unitIds.has(n.owner)) {
      const h = geo(n).h;
      INSTANCES.forEach((i, k) => out.push({ ...n, id: instId(n.id, i), inst: i, base: n.id, owner: instId(n.owner!, i), x: n.x + shiftAt(n.x), y: n.y + k * (h + 24) }));
      copies.set(n.id, INSTANCES.map(i => instId(n.id, i)));
    } else if (u) {
      const unit = d.nodes.find(x => x.id === u)!, dx0 = start.get(u) || 0;
      INSTANCES.forEach((i, k) => {
        const c: RNode = { ...n, id: instId(n.id, i), inst: i, base: n.id, x: n.x + dx0 + k * width(unit) };
        if (n.tgroup && unitIds.has(n.tgroup)) c.tgroup = instId(n.tgroup, i);
        if (n.kind === 'step' && n.lane && unitOf(lanes.find(l => l.id === n.lane) || n) === u) c.lane = instId(n.lane, i);
        // a lane on its own that is shown twice is told apart by its name; in a group, the group's header names the instance
        if (n.kind === 'lane' && n.id === u) c.name = `${n.name || 'thread'} ${i}`;
        out.push(c);
      });
      copies.set(n.id, INSTANCES.map(i => instId(n.id, i)));
    } else out.push({ ...n, x: n.x + (n.kind === 'lane' || n.kind === 'tgroup' ? (start.has(n.id) ? start.get(n.id)! : shiftAt(n.x)) : shiftAt(n.x)) });
  }
  d.nodes = out;
  for (const g of d.groups) g.x += shiftAt(g.x);

  // type-view arrows, repeated: between two copied ends instance by instance (A→A, B→B), otherwise fanned out
  const edges: REdge[] = [];
  const ends = (id: string) => copies.get(id) || [id];
  for (const e of doc.edges) {
    if (e.instance) { edges.push({ ...e }); continue; }
    const a = ends(e.from), b = ends(e.to);
    if (a.length === 1 && b.length === 1) { edges.push({ ...e, derived: true }); continue; }
    const pairs: [string, string][] = a.length > 1 && b.length > 1 ? a.map((x, k) => [x, b[k]]) : a.flatMap(x => b.map(y => [x, y] as [string, string]));
    pairs.forEach(([f, t], k) => edges.push({ ...e, id: `${e.id}~${k}`, from: f, to: t, derived: true, fromAnchor: null, toAnchor: null }));
  }
  d.edges = edges;
  return d;
}

/** the arrows drawn in instance view: every arrow there that is not a copy of a type-view arrow */
export const instanceEdges = (view: Doc): REdge[] => view.edges.filter(e => !e.derived).map(e => ({ ...e, instance: true }));

/** writes the arrows drawn in instance view back into the type-view diagram */
export function mergeInstances(typeDoc: Doc, view: Doc): void {
  typeDoc.edges = [...typeDoc.edges.filter(e => !e.instance), ...instanceEdges(view)];
}
