import type { Doc, REdge, RNode } from './doc';
import { nodeGeom } from './geometry';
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
const isMulti = (n: RNode | undefined): boolean => !!n && n.kind === 'lane' && !!n.multi && n.multi !== 'app';

/** builds the instance view of a diagram (a new Doc; the original is not changed) */
export function expandInstances(doc: Doc): Doc {
  const d: Doc = JSON.parse(JSON.stringify(doc));
  const geo = (n: RNode) => nodeGeom(n, d);
  const lanes = d.nodes.filter(n => n.kind === 'lane').sort((a, b) => a.x - b.x);
  const multi = new Set(lanes.filter(isMulti).map(l => l.id));
  // which lane each node belongs to (steps by their lane; owned shared objects by their owner)
  const laneOf = (n: RNode): string | null => (n.kind === 'step' ? n.lane ?? null : n.kind === 'shared' ? n.owner ?? null : n.kind === 'lane' ? n.id : null);

  // make room: every multi lane gets a B copy right next to it, and everything to its right moves over
  const shift = new Map<string, number>();
  let acc = 0;
  for (const l of lanes) {
    shift.set(l.id, acc);
    if (multi.has(l.id)) acc += geo(l).w + GAP;
  }
  const laneRight = (l: RNode) => l.x + geo(l).w;
  const shiftAt = (x: number) => { let s = 0; for (const l of lanes) if (multi.has(l.id) && x >= laneRight(l)) s = Math.max(s, (shift.get(l.id) || 0) + geo(l).w + GAP); return s; };

  const out: RNode[] = [], copies = new Map<string, string[]>();
  for (const n of d.nodes) {
    const ln = laneOf(n);
    const owned = ln && multi.has(ln) && n.kind !== 'shared' ? ln : null;
    if (n.kind === 'shared' && ln && multi.has(ln)) {
      // each thread has its own copy: A and B stacked
      const h = geo(n).h;
      INSTANCES.forEach((i, k) => out.push({ ...n, id: instId(n.id, i), inst: i, base: n.id, owner: instId(ln, i), x: n.x + shiftAt(n.x), y: n.y + k * (h + 24) }));
      copies.set(n.id, INSTANCES.map(i => instId(n.id, i)));
    } else if (owned) {
      const l = d.nodes.find(x => x.id === owned)!, dx0 = shift.get(owned) || 0, w = geo(l).w + GAP;
      INSTANCES.forEach((i, k) => out.push({
        ...n, id: instId(n.id, i), inst: i, base: n.id, x: n.x + dx0 + k * w,
        ...(n.kind === 'lane' ? { name: `${n.name || 'thread'} ${i}` } : { lane: instId(owned, i) }),
      }));
      copies.set(n.id, INSTANCES.map(i => instId(n.id, i)));
    } else {
      const s = n.kind === 'lane' ? shift.get(n.id) || 0 : shiftAt(n.x);
      out.push({ ...n, x: n.x + s });
    }
  }
  d.nodes = out;
  for (const g of d.groups) g.x += shiftAt(g.x);

  // type-view arrows, repeated: between two multi ends instance by instance (A→A, B→B), otherwise fanned out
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
