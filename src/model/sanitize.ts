import { uid } from './ids';
import { ARCH_ICON_NAMES, FRAME_KINDS, SEQ_MSG_TYPES, BADGES, MULTIPLICITIES, THREAD_KINDS, THREAD_LINKS, TREE_LINES, type Anchor, type Project, type ThreadTree, type TreeCall } from './types';

/* ------------------------------------------------------------------------------------------------
   Files come from other people. Before anything is drawn, every value is checked: ids may only use
   letters, digits, "_" and "-" (anything else gets a fresh id, and every reference follows it),
   kinds and types must be known values, numbers must be real numbers, text must be text.
   The renderer escapes everything as well; this is the first of the two layers.
   ------------------------------------------------------------------------------------------------ */

export const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const CLASS_KINDS = ['class', 'interface', 'abstract', 'enum', 'record'];
const ELEMENT_KINDS = [...CLASS_KINDS, 'component', 'container', 'database', 'external', 'person', 'machine', 'system', 'queue'];
const NODE_KINDS = [...CLASS_KINDS, 'note'];
const RELATION_TYPES = ['inherit', 'realize', 'assoc', 'directed', 'aggr', 'comp', 'dep', 'flow', 'async'];
const EDGE_TYPES = [...RELATION_TYPES, 'note'];
const SIDES = ['top', 'bottom', 'left', 'right'];
const ALIGNS = ['left', 'center', 'right', 'justify'];
const COLORS = ['blue', 'green', 'amber', 'violet', 'gray', 'lemon', 'rose', 'teal'];
const DIAGRAM_TYPES = ['class', 'architecture', 'threads', 'sequence', 'state'];

export const num = (v: unknown, dflt = 0): number => { const n = typeof v === 'number' ? v : Number(v); return Number.isFinite(n) ? n : dflt; };
export const str = (v: unknown, dflt = ''): string => (typeof v === 'string' ? v : v == null ? dflt : String(v));
export const oneOf = <T extends string>(v: unknown, allowed: readonly string[], dflt: T): T => (allowed.includes(v as string) ? (v as T) : dflt);
export const strList = (v: unknown): string[] => (Array.isArray(v) ? v.map(x => str(x)) : []);

/** Maps unsafe or repeated ids to fresh ones; the same original id always maps to the same new id. */
export class IdMap {
  private map = new Map<string, string>();
  private used = new Set<string>();
  /** a fresh id for a definition (repeats of the same id get their own fresh id) */
  define(raw: unknown): string {
    const s = str(raw);
    const id = SAFE_ID.test(s) && !this.used.has(s) ? s : uid();
    this.used.add(id);
    if (!this.map.has(s)) this.map.set(s, id);
    return id;
  }
  /** the id a reference points to now, or null if it points at nothing that was defined */
  ref(raw: unknown): string | null { return this.map.get(str(raw)) ?? null; }
}

export function anchor(a: any): Anchor | null {
  if (!a || typeof a !== 'object' || !SIDES.includes(a.side)) return null;
  return { side: a.side, t: Math.min(1, Math.max(0, num(a.t, 0.5))) };
}
export const safeKind = (k: unknown) => oneOf(k, NODE_KINDS, 'class');
export const safeClassKind = (k: unknown) => oneOf(k, CLASS_KINDS, 'class');
export const safeElementKind = (k: unknown) => oneOf(k, ELEMENT_KINDS, 'class');
export const safeEdgeType = (t: unknown) => oneOf(t, EDGE_TYPES, 'assoc');
export const safeRelationType = (t: unknown) => oneOf(t, RELATION_TYPES, 'assoc');
export const safeAlign = (a: unknown) => oneOf(a, ALIGNS, 'left');
export const safeGroupColor = (c: unknown) => oneOf(c, COLORS, 'blue');

/** Cleans a project read from a file. References to things that do not exist are dropped. */
export function sanitizeProject(p: Project): Project {
  const els = new IdMap(), rels = new IdMap(), folders = new IdMap(), thr = new IdMap();
  const project: Project = {
    id: SAFE_ID.test(str(p.id)) ? str(p.id) : uid(),
    name: str(p.name, 'Untitled project') || 'Untitled project',
    created: num(p.created, Date.now()), updated: num(p.updated, Date.now()),
    folders: [], elements: [], relations: [], threads: [], diagrams: [],
  };
  for (const t of (Array.isArray(p.threads) ? p.threads : []) as any[]) {
    if (!t || typeof t !== 'object') continue;
    project.threads.push({
      id: thr.define(t.id), name: str(t.name), kind: oneOf(t.kind, THREAD_KINDS, 'platform'), multiplicity: oneOf(t.multiplicity, MULTIPLICITIES, 'app'),
      of: str(t.of), color: safeGroupColor(t.color), startedBy: str(t.startedBy), endsWhen: str(t.endsWhen),
    });
  }
  for (const f of (Array.isArray(p.folders) ? p.folders : []) as any[]) if (f && typeof f === 'object') project.folders.push({ id: folders.define(f.id), name: str(f.name), parentId: null, _p: f.parentId } as any);
  for (const f of project.folders as any[]) { f.parentId = f._p == null ? null : folders.ref(f._p); delete f._p; }
  // a folder inside itself (directly or through others) would never end: such loops are cut at the top level
  for (const f of project.folders) {
    const seen = new Set<string>([f.id]);
    for (let up = project.folders.find(x => x.id === f.parentId); up; up = project.folders.find(x => x.id === up!.parentId)) {
      if (up.id === f.id) { f.parentId = null; break; }   // f is part of a loop: cut it here
      if (seen.has(up.id)) break;                          // a loop above f, cut when its own turn comes
      seen.add(up.id);
    }
  }
  for (const e of p.elements as any[]) {
    if (!e || typeof e !== 'object') continue;
    project.elements.push({
      id: els.define(e.id), kind: safeElementKind(e.kind), name: str(e.name), attrs: strList(e.attrs), methods: strList(e.methods),
      ...(e.tech != null ? { tech: str(e.tech) } : {}), ...(e.icon != null ? { icon: (ARCH_ICON_NAMES as string[]).includes(e.icon) ? e.icon : null } : {}), ...(e.description != null ? { description: str(e.description) } : {}),
      ...(Array.isArray(e.threadIds) ? { threadIds: strList(e.threadIds) } : {}),
      ...(e.package != null && str(e.package).trim() ? { package: str(e.package).trim().slice(0, 200) } : {}),
    });
  }
  for (const r of p.relations as any[]) {
    if (!r || typeof r !== 'object') continue;
    const from = els.ref(r.from), to = els.ref(r.to);
    if (!from || !to) continue;
    project.relations.push({ id: rels.define(r.id), type: safeRelationType(r.type), from, to, label: str(r.label), fromMult: str(r.fromMult), toMult: str(r.toMult),
      ...(r.protocol ? { protocol: str(r.protocol) } : {}), ...(r.port ? { port: str(r.port) } : {}) });
  }
  const diagIds = new IdMap();
  for (const d of p.diagrams as any[]) {
    if (!d || typeof d !== 'object') continue;
    const ids = new IdMap();   // lanes, nodes, notes and groups share one id space per diagram
    const lanes = (Array.isArray(d.lanes) ? d.lanes : []).filter((l: any) => l && typeof l === 'object' && thr.ref(l.threadId)).map((l: any) => ({
      id: ids.define(l.id), threadId: thr.ref(l.threadId)!, x: num(l.x), y: num(l.y), w: Math.max(120, num(l.w, 240)), h: Math.max(120, num(l.h, 480)), ...(l.z != null ? { z: num(l.z) } : {}), ...(l.linkTo != null ? { linkTo: str(l.linkTo) } : {}),
    }));
    const tgroups = (Array.isArray(d.tgroups) ? d.tgroups : []).filter((t: any) => t && typeof t === 'object').map((t: any) => ({
      id: ids.define(t.id), name: str(t.name), multiplicity: oneOf(t.multiplicity, MULTIPLICITIES, 'per'), of: str(t.of), color: safeGroupColor(t.color),
      instances: [str(Array.isArray(t.instances) ? t.instances[0] : '') || 'A', str(Array.isArray(t.instances) ? t.instances[1] : '') || 'B'] as [string, string],
      x: num(t.x), y: num(t.y), w: Math.max(160, num(t.w, 600)), h: Math.max(120, num(t.h, 600)), ...(t.z != null ? { z: num(t.z) } : {}), ...(t.linkTo != null ? { linkTo: str(t.linkTo) } : {}),
      ...(t.collapsed === true ? { collapsed: true } : {}),
    }));
    const nodes = (d.nodes as any[]).filter(n => n && typeof n === 'object' && els.ref(n.elementId)).map(n => ({
      id: ids.define(n.id), elementId: els.ref(n.elementId)!, x: num(n.x), y: num(n.y), ...(n.z != null ? { z: num(n.z) } : {}), ...(n.linkTo != null ? { linkTo: str(n.linkTo) } : {}),
      ...(n.role === 'step' || n.role === 'shared' ? {
        role: n.role, member: str(n.member),
        ...(n.laneId != null ? { laneId: ids.ref(n.laneId) } : {}),
        ...(n.badge != null ? { badge: (BADGES as string[]).includes(n.badge) ? n.badge : null } : {}),
        ...(n.owner != null ? { owner: ids.ref(n.owner) } : {}),
        ...(n.collapsed === true ? { collapsed: true } : {}),
        ...(n.via === 'callback' ? { via: 'callback' as const } : {}),
      } : {}),
    }));
    const notes = (d.notes as any[]).filter(t => t && typeof t === 'object').map(t => ({
      id: ids.define(t.id), text: str(t.text), x: num(t.x), y: num(t.y), ...(t.z != null ? { z: num(t.z) } : {}),
      ...(t.w != null ? { w: num(t.w, 180) } : {}), ...(t.h != null ? { h: num(t.h) } : {}), ...(t.align ? { align: safeAlign(t.align) } : {}), ...(t.linkTo != null ? { linkTo: str(t.linkTo) } : {}),
    }));
    const groups = (d.groups as any[]).filter(g => g && typeof g === 'object').map(g => ({
      id: ids.define(g.id), label: str(g.label), color: safeGroupColor(g.color), x: num(g.x), y: num(g.y), w: Math.max(1, num(g.w, 120)), h: Math.max(1, num(g.h, 70)),
    }));
    const edgeIds = new IdMap();
    const edges = (d.edges as any[]).filter(e => e && typeof e === 'object' && rels.ref(e.relationId)).map(e => {
      const out: any = { id: edgeIds.define(e.id), relationId: rels.ref(e.relationId)! };
      if (e.z != null) out.z = num(e.z);
      const fa = anchor(e.fromAnchor), ta = anchor(e.toAnchor);
      if (fa) out.fromAnchor = fa; if (ta) out.toAnchor = ta;
      return out;
    });
    const noteLinks = (d.noteLinks as any[]).filter(l => l && typeof l === 'object' && ids.ref(l.from) && ids.ref(l.to)).map(l => {
      const out: any = { id: edgeIds.define(l.id), from: ids.ref(l.from)!, to: ids.ref(l.to)! };
      if (l.z != null) out.z = num(l.z);
      const fa = anchor(l.fromAnchor), ta = anchor(l.toAnchor);
      if (fa) out.fromAnchor = fa; if (ta) out.toAnchor = ta;
      return out;
    });
    const states = (Array.isArray(d.states) ? d.states : []).filter((x: any) => x && typeof x === 'object').map((x: any) => ({
      id: ids.define(x.id), kind: oneOf(x.kind, ['state', 'initial', 'final'], 'state'), name: str(x.name), x: num(x.x), y: num(x.y), ...(x.z != null ? { z: num(x.z) } : {}), ...(x.linkTo != null ? { linkTo: str(x.linkTo) } : {}),
    }));
    // thread arrows: both ends must exist; an instance arrow's end is "<id>~A" or "<id>~B"
    const end = (raw: unknown, inst: boolean): string | null => {
      const m = /^(.*)~([AB])$/.exec(str(raw));
      if (m && inst) { const base = ids.ref(m[1]); return base ? base + '~' + m[2] : null; }
      return ids.ref(raw);
    };
    const links = (Array.isArray(d.links) ? d.links : []).filter((l: any) => l && typeof l === 'object' && (THREAD_LINKS as string[]).includes(l.type)).flatMap((l: any) => {
      const inst = l.instance === true, from = end(l.from, inst), to = end(l.to, inst);
      if (!from || !to) return [];
      const out: any = { id: edgeIds.define(l.id), type: l.type, from, to, label: str(l.label) };
      if (inst) out.instance = true;
      if (l.type === 'spawn' && l.how != null && str(l.how).trim()) out.how = str(l.how).trim().slice(0, 200);
      if (out.how && l.executor != null && str(l.executor).trim()) out.executor = str(l.executor).trim().slice(0, 120);
      if (l.z != null) out.z = num(l.z);
      const fa = anchor(l.fromAnchor), ta = anchor(l.toAnchor);
      if (fa) out.fromAnchor = fa; if (ta) out.toAnchor = ta;
      return [out];
    });
    // sequence diagrams: participants, then rows that point at them
    const pids = new IdMap();
    const participants = (Array.isArray(d.participants) ? d.participants : []).filter((x: any) => x && typeof x === 'object').map((x: any) => {
      const kind = oneOf<'element' | 'thread' | 'external'>(x.kind, ['element', 'thread', 'external'], 'external');
      const ref = kind === 'element' ? els.ref(x.ref) : kind === 'thread' ? thr.ref(x.ref) : null;
      return { id: pids.define(x.id), kind: ref || kind === 'external' ? kind : 'external', ref, name: str(x.name), ...(x.linkTo != null ? { linkTo: str(x.linkTo) } : {}) };
    });
    const rowIds = new IdMap();
    const messages = (Array.isArray(d.messages) ? d.messages : []).filter((r: any) => r && typeof r === 'object').flatMap((r: any) => {
      const id = rowIds.define(r.id);
      if (r.kind === 'msg') { const from = pids.ref(r.from), to = pids.ref(r.to); return from && to ? [{ id, kind: 'msg', type: oneOf(r.type, SEQ_MSG_TYPES, 'sync'), from, to, label: str(r.label) }] : []; }
      if (r.kind === 'note') { const over = strList(r.over).map(o => pids.ref(o)).filter((o): o is string => !!o).slice(0, 2); return over.length ? [{ id, kind: 'note', over, text: str(r.text) }] : []; }
      if (r.kind === 'begin') return [{ id, kind: 'begin', frame: oneOf(r.frame, FRAME_KINDS, 'alt'), guard: str(r.guard) }];
      if (r.kind === 'else') return [{ id, kind: 'else', guard: str(r.guard) }];
      if (r.kind === 'end') return [{ id, kind: 'end' }];
      return [];
    });
    const tree = sanitizeTree(d.tree, ids, els, thr);
    const v = d.view;
    // scenarios point at boxes, arrows, participants or rows of this diagram (their ids may have been renewed above)
    const anyRef = (r: unknown): string | null => ids.ref(r) || edgeIds.ref(r) || pids.ref(r) || rowIds.ref(r);
    const scenarios = (Array.isArray(d.scenarios) ? d.scenarios : []).filter((s: any) => s && typeof s === 'object').slice(0, 200).map((s: any) => ({
      id: SAFE_ID.test(str(s.id)) ? str(s.id) : uid(), name: str(s.name).slice(0, 200) || 'Scenario',
      steps: (Array.isArray(s.steps) ? s.steps : []).filter((x: any) => x && typeof x === 'object').slice(0, 500).flatMap((x: any) => {
        const ref = anyRef(x.ref); return ref ? [{ ref, text: str(x.text).slice(0, 1000) }] : [];
      }),
    }));
    const startHere = d.startHere != null ? ids.ref(d.startHere) || pids.ref(d.startHere) : null;
    project.diagrams.push({
      id: diagIds.define(d.id), name: str(d.name, 'Untitled diagram') || 'Untitled diagram', type: oneOf(d.type, DIAGRAM_TYPES, 'class'),
      folderId: d.folderId == null ? null : folders.ref(d.folderId), updated: num(d.updated, Date.now()),
      view: v && typeof v === 'object' && Number.isFinite(Number(v.k)) && Number(v.k) > 0 ? { x: num(v.x), y: num(v.y), k: num(v.k, 1) } : null,
      settings: { routing: d.settings?.routing === 'straight' ? 'straight' : 'ortho', showGroups: d.settings?.showGroups !== false },
      nodes, notes, edges, noteLinks, groups, lanes, tgroups, links, participants, states,
      messages,
      frames: Array.isArray(d.frames) ? d.frames : [],
      ...(d.sample ? { sample: true } : {}),
      ...(d.summary != null && str(d.summary).trim() ? { summary: str(d.summary).trim().slice(0, 500) } : {}),
      ...(startHere ? { startHere } : {}),
      ...(scenarios.length ? { scenarios } : {}),
      ...(d.laneOrder === 'manual' ? { laneOrder: 'manual' as const } : {}),
      ...(tree ? { tree } : {}),
    });
  }
  // links to other diagrams: only to diagrams of this project (their ids may have been renewed above)
  for (const d of project.diagrams) {
    for (const x of [...d.nodes, ...d.notes, ...d.lanes, ...d.states, ...d.tgroups, ...d.participants] as { linkTo?: string | null }[]) {
      if (x.linkTo == null) continue;
      const to = diagIds.ref(x.linkTo);
      if (to) x.linkTo = to; else delete x.linkTo;
    }
  }
  return project;
}

const short = (v: unknown, max: number) => str(v).slice(0, max);
/**
 * A thread tree (format 11). Objects need a class, branches a thread type, calls a branch and an
 * object; a line needs both its ends: a start or stop ends at a branch, a hand-off at a call.
 */
function sanitizeTree(raw: any, ids: IdMap, els: IdMap, thr: IdMap): ThreadTree | null {
  if (!raw || typeof raw !== 'object') return null;
  const list = (x: unknown): any[] => (Array.isArray(x) ? x : []).filter(v => v && typeof v === 'object').slice(0, 5000);
  // every id first, so a reference to something further down still resolves
  const rawObjects = list(raw.objects).filter(o => els.ref(o.elementId)), rawBranches = list(raw.branches).filter(b => thr.ref(b.threadId));
  const oid = rawObjects.map(o => ids.define(o.id)), bid = rawBranches.map(b => ids.define(b.id));
  const rawCalls = list(raw.calls), cid = rawCalls.map(c => ids.define(c.id));
  const objects = rawObjects.map((o, i) => ({
    id: oid[i], elementId: els.ref(o.elementId)!, name: short(o.name, 200),
    ...(o.count != null && str(o.count).trim() ? { count: short(o.count, 120) } : {}),
    ...(o.color != null && o.color !== '' ? { color: safeGroupColor(o.color) } : {}),
    ...(o.helper === true ? { helper: true } : {}),
    ...(o.collapsed === true ? { collapsed: true } : {}),
    _born: o.bornAt,
  }));
  const objIds = new Set(objects.map(o => o.id));
  const branches = rawBranches.map((b, i) => {
    const obj = b.objectId != null ? ids.ref(b.objectId) : null;
    return {
      id: bid[i], threadId: thr.ref(b.threadId)!, ...(obj && objIds.has(obj) ? { objectId: obj } : {}),
      end: b.end === 'end' || b.end === 'exit' ? b.end : null, ...(b.reason != null && str(b.reason).trim() ? { reason: short(b.reason, 300) } : {}),
    } as ThreadTree['branches'][number];
  });
  const brIds = new Set(branches.map(b => b.id));
  const calls: TreeCall[] = [];
  rawCalls.forEach((c, i) => {
    const br = ids.ref(c.branchId), obj = ids.ref(c.objectId);
    if (!br || !obj || !brIds.has(br) || !objIds.has(obj)) return;
    const guard = strList(c.guard).map(g => g.trim().slice(0, 120)).filter(Boolean).slice(0, 20);
    const dx = num(c.dx), dy = num(c.dy);
    calls.push({
      id: cid[i], branchId: br, objectId: obj, method: short(c.method, 300),
      ...(c.via === 'callback' ? { via: 'callback' as const } : {}), ...(guard.length ? { guard } : {}),
      ...(dx ? { dx: Math.max(-1e5, Math.min(1e5, dx)) } : {}), ...(dy ? { dy: Math.max(-1e5, Math.min(1e5, dy)) } : {}),
    });
  });
  const callIds = new Set(calls.map(c => c.id));
  const lineIds = new IdMap();
  const lines = list(raw.lines).filter(l => (TREE_LINES as string[]).includes(l.type)).flatMap(l => {
    const from = ids.ref(l.from), to = ids.ref(l.to);
    if (!from || !to || !callIds.has(from) || !(l.type === 'handoff' ? callIds.has(to) : brIds.has(to))) return [];
    return [{ id: lineIds.define(l.id), type: l.type, from, to, ...(l.how != null && str(l.how).trim() ? { how: short(l.how, 200).trim() } : {}) }];
  });
  const check = strList(raw.check).map(c => c.trim().slice(0, 500)).filter(Boolean).slice(0, 100);
  return {
    objects: objects.map(({ _born, ...o }) => { const b = _born != null ? ids.ref(_born) : null; return b && callIds.has(b) ? { ...o, bornAt: b } : o; }),
    branches, calls, lines,
    ...(check.length ? { check } : {}),
  };
}
