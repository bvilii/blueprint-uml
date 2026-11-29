import type { Doc, RNode, REdge } from '../core/doc';
import { uid } from './ids';
import { ARCH_KINDS, CLASS_KINDS, THREAD_LINKS, isArchKind, type ThreadLinkType, type ThreadType, type Diagram, type DiagramType, type Element, type ElementKind, type Project, type Relation, type RelationType } from './types';

/* Converting between the persisted project model and the editor's working diagram (Doc). */

const ELEMENT_KINDS = new Set<string>([...CLASS_KINDS, ...ARCH_KINDS]);

/** Project + diagram → the editor's working shape. */
export function toDoc(project: Project, diagram: Diagram): Doc {
  const el = new Map(project.elements.map(e => [e.id, e]));
  const rel = new Map(project.relations.map(r => [r.id, r]));
  const nodeOfElement = new Map(diagram.nodes.filter(n => !n.role).map(n => [n.elementId, n.id]));
  const placed: [number, RNode][] = [];
  const threads = new Map(project.threads.map(t => [t.id, t]));
  // thread groups, then lanes, come first, so they lie behind everything else
  diagram.tgroups.forEach((t, i) => placed.push([(t.z ?? i) - 2e6, {
    id: t.id, kind: 'tgroup', name: t.name, multi: t.multiplicity, of: t.of, color: t.color, instances: [...t.instances] as [string, string], x: t.x, y: t.y, w: t.w, h: t.h,
    ...(t.linkTo ? { linkTo: t.linkTo } : {}), ...(t.collapsed ? { collapsed: true } : {}),
  }]));
  diagram.lanes.forEach((l, i) => {
    const t = threads.get(l.threadId);
    if (!t) return;
    placed.push([(l.z ?? i) - 1e6, {
      id: l.id, kind: 'lane', threadId: t.id, name: t.name, tkind: t.kind, multi: t.multiplicity, of: t.of, color: t.color,
      startedBy: t.startedBy, endsWhen: t.endsWhen, x: l.x, y: l.y, w: l.w, h: l.h, ...(l.linkTo ? { linkTo: l.linkTo } : {}),
    }]);
  });
  const tags = diagram.type === 'class' ? threadTags(project) : null;
  diagram.states.forEach((st, i) => placed.push([st.z ?? i, { id: st.id, kind: st.kind, name: st.name, x: st.x, y: st.y, ...(st.linkTo ? { linkTo: st.linkTo } : {}) }]));
  for (const n of diagram.nodes) {
    const e = el.get(n.elementId);
    if (!e) continue;
    if (n.role) {
      const r: RNode = { id: n.id, kind: n.role, elementId: e.id, name: e.name, member: n.member || '', x: n.x, y: n.y };
      if (n.linkTo) r.linkTo = n.linkTo;
      if (n.role === 'step') { r.lane = n.laneId ?? null; if (n.via) r.via = n.via; } else { r.badge = n.badge ?? null; r.owner = n.owner ?? null; if (n.collapsed) r.collapsed = true; }
      placed.push([n.z ?? placed.length, r]);
      continue;
    }
    const rn: RNode = isArchKind(e.kind)
      ? { id: n.id, kind: e.kind, name: e.name, tech: e.tech || '', description: e.description || '', ...(e.icon ? { icon: e.icon } : {}), ...(e.package ? { package: e.package } : {}), x: n.x, y: n.y }
      : { id: n.id, kind: e.kind, name: e.name, attrs: [...e.attrs], methods: [...e.methods], ...(e.package ? { package: e.package } : {}), x: n.x, y: n.y };
    rn.elementId = e.id;   // the element is shared: other diagrams may show it too
    if (n.linkTo) rn.linkTo = n.linkTo;
    const tg = tags?.get(e.id);
    if (tg?.length) rn.tags = tg.map(t => ({ name: t.name, color: t.color }));
    placed.push([n.z ?? placed.length, rn]);
  }
  for (const t of diagram.notes) {
    const note: RNode = { id: t.id, kind: 'note', text: t.text, x: t.x, y: t.y };
    if (t.linkTo) note.linkTo = t.linkTo;
    if (t.w != null) note.w = t.w;
    if (t.h != null) note.h = t.h;
    if (t.align) note.align = t.align;
    placed.push([t.z ?? placed.length, note]);
  }
  const nodes = byZ(placed);
  const drawn: [number, REdge][] = [];
  for (const d of diagram.edges) {
    const r = rel.get(d.relationId);
    const from = r && nodeOfElement.get(r.from), to = r && nodeOfElement.get(r.to);
    if (!r || !from || !to) continue;
    const e: REdge = { id: d.id, type: r.type, from, to, label: r.label, fromMult: r.fromMult, toMult: r.toMult, relationId: r.id };
    if (r.protocol) e.protocol = r.protocol;
    if (r.port) e.port = r.port;
    if (d.fromAnchor) e.fromAnchor = { ...d.fromAnchor };
    if (d.toAnchor) e.toAnchor = { ...d.toAnchor };
    drawn.push([d.z ?? drawn.length, e]);
  }
  for (const l of diagram.noteLinks) {
    const e: REdge = { id: l.id, type: 'note', from: l.from, to: l.to, label: '', fromMult: '', toMult: '' };
    if (l.fromAnchor) e.fromAnchor = { ...l.fromAnchor };
    if (l.toAnchor) e.toAnchor = { ...l.toAnchor };
    drawn.push([l.z ?? drawn.length, e]);
  }
  for (const l of diagram.links) {
    const e: REdge = { id: l.id, type: l.type, from: l.from, to: l.to, label: l.label, fromMult: '', toMult: '' };
    if (l.instance) e.instance = true;
    if (l.how) e.how = l.how;
    if (l.executor) e.executor = l.executor;
    if (l.fromAnchor) e.fromAnchor = { ...l.fromAnchor };
    if (l.toAnchor) e.toAnchor = { ...l.toAnchor };
    drawn.push([l.z ?? drawn.length, e]);
  }
  const edges = byZ(drawn);
  const doc: Doc = {
    id: diagram.id, name: diagram.name, nodes, edges,
    groups: diagram.groups.map(g => ({ ...g })),
    routing: diagram.settings.routing, hideGroups: !diagram.settings.showGroups,
    view: diagram.view ? { ...diagram.view } : null, updated: diagram.updated, type: diagram.type,
  };
  if (diagram.sample) doc.sample = true;
  if (diagram.summary) doc.summary = diagram.summary;
  if (diagram.startHere) doc.startHere = diagram.startHere;
  if (diagram.scenarios?.length) doc.scenarios = JSON.parse(JSON.stringify(diagram.scenarios));
  if (diagram.laneOrder) doc.laneOrder = diagram.laneOrder;
  if (diagram.tree || diagram.type === 'threads') {
    // objects show their class's current name, branches their thread type's: renames elsewhere show here
    const t = diagram.tree || { objects: [], branches: [], calls: [], lines: [] };
    doc.tree = {
      objects: t.objects.map(o => ({ ...o, cls: el.get(o.elementId)?.name ?? '' })),
      branches: t.branches.map(b => { const th = threads.get(b.threadId); return { ...b, name: th?.name ?? '', kind: th?.kind ?? 'platform', color: th?.color ?? 'gray' }; }),
      calls: t.calls.map(c => ({ ...c, ...(c.guard ? { guard: [...c.guard] } : {}) })),
      lines: t.lines.map(l => ({ ...l })),
      ...(t.check?.length ? { check: [...t.check] } : {}),
    };
  }
  if (diagram.type === 'sequence' || diagram.participants.length || diagram.messages.length) {
    // participants show their element's or thread's current name, so renames elsewhere show here
    const KIND_WORD: Record<string, string> = { platform: 'platform thread', virtual: 'virtual thread', edt: 'Swing EDT', pool: 'thread pool' };
    doc.seq = {
      participants: diagram.participants.map(p => {
        if (p.kind === 'element') { const e = el.get(p.ref || ''); return { ...p, name: e?.name ?? p.name, sub: e ? e.kind : 'class', color: null }; }
        if (p.kind === 'thread') { const t = threads.get(p.ref || ''); return { ...p, name: t?.name ?? p.name, sub: t ? KIND_WORD[t.kind] : 'thread', color: t?.color ?? null }; }
        return { ...p, sub: 'external', color: null };
      }),
      rows: JSON.parse(JSON.stringify(diagram.messages)),
    };
  }
  return doc;
}

/**
 * Writes the editor's working diagram back into the project: updates the diagram record and the
 * elements and relations it shows, and drops elements and relations no diagram uses any more.
 */
export function fromDoc(project: Project, doc: Doc): void {
  const old = project.diagrams.find(d => d.id === doc.id);
  const oldNodes = new Map((old?.nodes || []).map(n => [n.id, n]));
  const oldEdges = new Map((old?.edges || []).map(e => [e.id, e]));
  const elements = new Map(project.elements.map(e => [e.id, e]));
  const relations = new Map(project.relations.map(r => [r.id, r]));

  const diagram: Diagram = old ? { ...old } : blankDiagram(doc.id, doc.name);
  diagram.name = doc.name;
  diagram.updated = doc.updated || Date.now();
  diagram.view = doc.view ? { ...doc.view } : null;
  diagram.settings = { routing: doc.routing === 'straight' ? 'straight' : 'ortho', showGroups: !doc.hideGroups };
  diagram.groups = (doc.groups || []).map(g => ({ ...g }));
  if (doc.sample) diagram.sample = true; else delete diagram.sample;
  if (doc.summary?.trim()) diagram.summary = doc.summary.trim(); else delete diagram.summary;
  if (doc.startHere) diagram.startHere = doc.startHere; else delete diagram.startHere;
  if (doc.scenarios?.length) diagram.scenarios = JSON.parse(JSON.stringify(doc.scenarios)); else delete diagram.scenarios;
  if (doc.laneOrder === 'manual') diagram.laneOrder = 'manual'; else delete diagram.laneOrder;

  diagram.nodes = []; diagram.notes = []; diagram.edges = []; diagram.noteLinks = []; diagram.lanes = []; diagram.links = []; diagram.states = []; diagram.tgroups = [];
  const elementOfNode = new Map<string, string>();
  const threads = new Map(project.threads.map(t => [t.id, t]));
  doc.nodes.forEach((n, z) => {
    if (n.kind === 'tgroup') {
      diagram.tgroups.push({ id: n.id, name: n.name || '', multiplicity: n.multi || 'per', of: n.of || '', color: n.color || 'gray',
        instances: [n.instances?.[0] || 'A', n.instances?.[1] || 'B'], x: n.x, y: n.y, w: n.w || 600, h: n.h || 600, z, ...(n.linkTo ? { linkTo: n.linkTo } : {}), ...(n.collapsed ? { collapsed: true } : {}) });
      return;
    }
    if (n.kind === 'state' || n.kind === 'initial' || n.kind === 'final') {
      diagram.states.push({ id: n.id, kind: n.kind, name: n.name || '', x: n.x, y: n.y, z, ...(n.linkTo ? { linkTo: n.linkTo } : {}) });
      return;
    }
    if (n.kind === 'lane') {
      // the thread type is stored once per project; every lane showing it shares its name, kind and colour
      const id = n.threadId || uid();
      n.threadId = id;
      threads.set(id, {
        id, name: n.name || '', kind: n.tkind || 'platform', multiplicity: n.multi || 'app', of: n.of || '', color: n.color || 'blue',
        startedBy: n.startedBy || '', endsWhen: n.endsWhen || '',
      });
      diagram.lanes.push({ id: n.id, threadId: id, x: n.x, y: n.y, w: n.w || 240, h: n.h || 480, z, ...(n.linkTo ? { linkTo: n.linkTo } : {}) });
      return;
    }
    if (n.kind === 'step' || n.kind === 'shared') {
      // steps and shared objects point at project elements: a class they share with class diagrams
      let e = n.elementId ? elements.get(n.elementId) : undefined;
      if (!e) { e = { id: n.elementId || uid(), kind: 'class', name: n.name || '', attrs: [], methods: [] }; elements.set(e.id, e); n.elementId = e.id; }
      e.name = n.name || e.name;
      const dn: Diagram['nodes'][number] = { id: n.id, elementId: e.id, x: n.x, y: n.y, z, role: n.kind, member: n.member || '' };
      if (n.linkTo) dn.linkTo = n.linkTo;
      if (n.kind === 'step') { dn.laneId = n.lane ?? null; if (n.via) dn.via = n.via; } else { dn.badge = n.badge ?? null; dn.owner = n.owner ?? null; if (n.collapsed) dn.collapsed = true; }
      diagram.nodes.push(dn);
      return;
    }
    if (n.kind === 'note') {
      const t: Diagram['notes'][number] = { id: n.id, text: n.text || '', x: n.x, y: n.y, z };
      if (n.w != null) t.w = n.w;
      if (n.h != null) t.h = n.h;
      if (n.align && n.align !== 'left') t.align = n.align;
      if (n.linkTo) t.linkTo = n.linkTo;
      diagram.notes.push(t);
      return;
    }
    // the box keeps the element it shows; one that is new gets an element of its own
    const elementId = (n.elementId && elements.has(n.elementId) ? n.elementId : oldNodes.get(n.id)?.elementId) || n.elementId || uid();
    n.elementId = elementId;
    const e: Element = elements.get(elementId) || { id: elementId, kind: 'class', name: '', attrs: [], methods: [] };
    e.kind = (ELEMENT_KINDS.has(n.kind) ? n.kind : 'class') as ElementKind;
    e.name = n.name || '';
    if (n.package?.trim()) e.package = n.package.trim(); else delete e.package;
    if (isArchKind(e.kind)) {
      e.attrs = []; e.methods = [];
      e.tech = n.tech || ''; e.description = n.description || '';
      if (n.icon) e.icon = n.icon; else delete e.icon;
    } else {
      e.attrs = [...(n.attrs || [])];
      renamedMethods(project, e.id, e.methods, n.methods || []);
      e.methods = [...(n.methods || [])];
      delete e.tech; delete e.description; delete e.icon;
    }
    elements.set(elementId, e);
    elementOfNode.set(n.id, elementId);
    const dn: Diagram['nodes'][number] = { id: n.id, elementId, x: n.x, y: n.y, z };
    if (n.linkTo) dn.linkTo = n.linkTo;
    diagram.nodes.push(dn);
  });
  doc.edges.forEach((e, z) => {
    if ((THREAD_LINKS as string[]).includes(e.type)) {
      if (e.derived) return;
      const l: Diagram['links'][number] = { id: e.id, type: e.type as ThreadLinkType, from: e.from, to: e.to, label: e.label || '', z };
      if (e.instance) l.instance = true;
      if (e.type === 'spawn' && e.how) { l.how = e.how; if (e.executor && (e.how === 'submit' || e.how === 'execute')) l.executor = e.executor; }
      if (e.fromAnchor) l.fromAnchor = { ...e.fromAnchor };
      if (e.toAnchor) l.toAnchor = { ...e.toAnchor };
      diagram.links.push(l);
      return;
    }
    if (e.type === 'note') {
      const l: Diagram['noteLinks'][number] = { id: e.id, from: e.from, to: e.to, z };
      if (e.fromAnchor) l.fromAnchor = { ...e.fromAnchor };
      if (e.toAnchor) l.toAnchor = { ...e.toAnchor };
      diagram.noteLinks.push(l);
      return;
    }
    const from = elementOfNode.get(e.from), to = elementOfNode.get(e.to);
    if (!from || !to) return;
    // an arrow keeps its relation; a new arrow between two elements that already have this relation shows that one
    const same = [...relations.values()].find(r => r.from === from && r.to === to && r.type === e.type && !diagram.edges.some(x => x.relationId === r.id));
    const relationId = (e.relationId && relations.has(e.relationId) ? e.relationId : oldEdges.get(e.id)?.relationId) || same?.id || e.relationId || uid();
    e.relationId = relationId;
    const r: Relation = relations.get(relationId) || { id: relationId, type: 'assoc', from, to, label: '', fromMult: '', toMult: '' };
    Object.assign(r, { type: e.type as RelationType, from, to, label: e.label || '', fromMult: e.fromMult || '', toMult: e.toMult || '' });
    if (e.protocol) r.protocol = e.protocol; else delete r.protocol;
    if (e.port) r.port = e.port; else delete r.port;
    relations.set(relationId, r);
    const de: Diagram['edges'][number] = { id: e.id, relationId, z };
    if (e.fromAnchor) de.fromAnchor = { ...e.fromAnchor };
    if (e.toAnchor) de.toAnchor = { ...e.toAnchor };
    diagram.edges.push(de);
  });

  // an arrow removed while both of its boxes stay here (and no other diagram draws it) removes the relation;
  // an arrow that went away with one of its boxes keeps it, so the relation comes back with the box
  const drawn = new Set(diagram.edges.map(e => e.relationId));
  const here = new Set(elementOfNode.values());
  for (const e of oldEdges.values()) {
    const r = relations.get(e.relationId);
    if (!r || drawn.has(r.id) || !here.has(r.from) || !here.has(r.to)) continue;
    if (project.diagrams.some(d => d.id !== doc.id && d.edges.some(x => x.relationId === r.id))) continue;
    relations.delete(r.id);
  }

  const i = project.diagrams.findIndex(d => d.id === doc.id);
  if (i >= 0) project.diagrams[i] = diagram; else project.diagrams.push(diagram);
  project.elements = [...elements.values()];
  if (doc.seq) {
    // a participant points at an element (made here if it is new) or a thread type; otherwise it is just a name
    diagram.participants = doc.seq.participants.map(p => {
      if (p.kind === 'element') {
        let e = p.ref ? elements.get(p.ref) : undefined;
        if (!e) { e = { id: p.ref || uid(), kind: 'class', name: p.name || 'Participant', attrs: [], methods: [] }; elements.set(e.id, e); }
        return { id: p.id, kind: 'element' as const, ref: e.id, name: '' };
      }
      if (p.kind === 'thread' && p.ref && threads.has(p.ref)) return { id: p.id, kind: 'thread' as const, ref: p.ref, name: '' };
      return { id: p.id, kind: 'external' as const, ref: null, name: p.name || 'Participant' };
    });
    diagram.messages = JSON.parse(JSON.stringify(doc.seq.rows));
  }
  if (doc.tree) {
    // an object points at a class (made here if it is new); a branch at a thread type, stored once per project
    const t = doc.tree;
    for (const o of t.objects) {
      const name = o.cls.trim() || 'NewClass';
      let e = elements.get(o.elementId);
      if (!e) {
        // a new object: the class of that name if there is one, else a new class
        e = [...elements.values()].find(x => !isArchKind(x.kind) && x.name === name);
        if (!e) { e = { id: o.elementId || uid(), kind: 'class', name, attrs: [], methods: [] }; elements.set(e.id, e); }
        o.elementId = e.id;
      } else if (e.name !== name) e.name = name;
    }
    for (const b of t.branches) {
      if (!threads.has(b.threadId)) b.threadId = [...threads.values()].find(x => x.name === b.name)?.id || b.threadId || uid();
      const th = threads.get(b.threadId);
      threads.set(b.threadId, { id: b.threadId, name: b.name, kind: b.kind, multiplicity: th?.multiplicity ?? 'app', of: th?.of ?? '', color: b.color, startedBy: th?.startedBy ?? '', endsWhen: th?.endsWhen ?? '' });
    }
    const strip = <T extends object>(x: T, keys: string[]): T => { const o: any = { ...x }; for (const k of keys) delete o[k]; return o; };
    diagram.tree = {
      objects: t.objects.map(o => strip(o, ['cls'])),
      branches: t.branches.map(b => strip(b, ['name', 'kind', 'color'])),
      calls: t.calls.map(c => ({ ...c, ...(c.guard ? { guard: [...c.guard] } : {}) })),
      lines: t.lines.map(l => ({ ...l })),
      ...(t.check?.length ? { check: [...t.check] } : {}),
    };
    project.elements = [...elements.values()];
  } else delete diagram.tree;
  project.relations = [...relations.values()];
  project.threads = [...threads.values()];
  collectGarbage(project);
  project.updated = Date.now();
}

const byZ = <T>(list: [number, T][]): T[] => list.map((p, i) => [p[0], i, p[1]] as const).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map(p => p[2]);

/** The names new boxes get: an element with one of these, nothing in it and no relation is just a blank box. */
export const DEFAULT_NAMES = new Set(['NewClass', 'NewInterface', 'AbstractClass', 'NewEnum', 'NewRecord', 'Component', 'Service', 'Database', 'External system',
  'User', 'Server', 'My system', 'Queue', 'MyClass', 'SharedObject', 'Participant', 'Container', 'Person', 'System', 'Node', 'Machine']);
const baseName = (name: string) => name.trim().replace(/\s*\d+$/, '');
export const isDefaultName = (name: string): boolean => !name.trim() || DEFAULT_NAMES.has(baseName(name));

/** Elements that are placed on a diagram (as a box or a sequence participant). */
export function placedElements(project: Project): Set<string> {
  return new Set([...project.diagrams.flatMap(d => d.nodes.map(n => n.elementId)), ...project.diagrams.flatMap(d => d.participants.filter(p => p.kind === 'element').map(p => p.ref!)),
    ...project.diagrams.flatMap(d => (d.tree?.objects || []).map(o => o.elementId))]);
}

/**
 * An element stays in the project when no diagram shows it any more (it is listed under "Existing…"),
 * except a blank one (a default name, no members, no relations). Relations stay while both ends exist.
 */
export function collectGarbage(project: Project): void {
  const usedEl = placedElements(project);
  const inRelation = new Set(project.relations.flatMap(r => [r.from, r.to]));
  const blank = (e: Element) => isDefaultName(e.name) && !e.attrs.length && !e.methods.length && !e.tech && !e.description && !e.package && !inRelation.has(e.id);
  project.elements = project.elements.filter(e => usedEl.has(e.id) || !blank(e));
  const kept = new Set(project.elements.map(e => e.id));
  project.relations = project.relations.filter(r => kept.has(r.from) && kept.has(r.to));
  const usedThreads = new Set([...project.diagrams.flatMap(d => d.lanes.map(l => l.threadId)), ...project.diagrams.flatMap(d => d.participants.filter(p => p.kind === 'thread').map(p => p.ref!)),
    ...project.diagrams.flatMap(d => (d.tree?.branches || []).map(b => b.threadId))]);
  project.threads = project.threads.filter(t => usedThreads.has(t.id));
}

/** the name of a method line ("+ static disconnect(): void" → "disconnect") */
export const methodName = (line: string): string | null => /([A-Za-z_$][\w$]*)\s*\(/.exec(line)?.[1] ?? null;

/**
 * A method renamed in a class diagram (same position in the list, a different name): the steps of
 * thread diagrams that run it follow the new name.
 */
function renamedMethods(project: Project, elementId: string, before: string[], after: string[]): void {
  if (before.length !== after.length) return;
  const old = before.map(methodName), now = after.map(methodName);
  for (let i = 0; i < old.length; i++) {
    const a = old[i], b = now[i];
    if (!a || !b || a === b || old.filter(x => x === a).length > 1 || old.includes(b)) continue;
    for (const d of project.diagrams) for (const n of d.nodes) {
      if (n.elementId === elementId && n.role === 'step' && methodName(n.member || '') === a) n.member = (n.member || '').replace(new RegExp(`\\b${a}\\b`), b);
    }
    for (const d of project.diagrams) {
      const objs = new Set((d.tree?.objects || []).filter(o => o.elementId === elementId).map(o => o.id));
      for (const c of d.tree?.calls || []) if (objs.has(c.objectId) && methodName(c.method) === a) c.method = c.method.replace(new RegExp(`\\b${a}\\b`), b);
    }
  }
}

/** for each element, the thread types it has steps in (on any thread diagram of the project) */
export function threadTags(project: Project): Map<string, ThreadType[]> {
  const out = new Map<string, ThreadType[]>(), threads = new Map(project.threads.map(t => [t.id, t]));
  for (const d of project.diagrams) {
    const laneThread = new Map(d.lanes.map(l => [l.id, l.threadId]));
    for (const n of d.nodes) {
      const t = n.role === 'step' && n.laneId ? threads.get(laneThread.get(n.laneId) || '') : undefined;
      if (!t) continue;
      const list = out.get(n.elementId) || [];
      if (!list.includes(t)) list.push(t);
      out.set(n.elementId, list);
    }
    // thread diagrams: a class runs on the branches its objects have calls on
    const tr = d.tree; if (!tr) continue;
    const objEl = new Map(tr.objects.map(o => [o.id, o.elementId])), brThread = new Map(tr.branches.map(b => [b.id, b.threadId]));
    for (const c of tr.calls) {
      const eid = objEl.get(c.objectId), t = threads.get(brThread.get(c.branchId) || '');
      if (!eid || !t) continue;
      const list = out.get(eid) || [];
      if (!list.includes(t)) list.push(t);
      out.set(eid, list);
    }
  }
  return out;
}

export function blankDiagram(id: string, name: string): Diagram {
  return {
    id, name, type: 'class', folderId: null, updated: Date.now(), view: null,
    settings: { routing: 'ortho', showGroups: true },
    nodes: [], notes: [], edges: [], noteLinks: [], groups: [], lanes: [], tgroups: [], links: [], participants: [], messages: [], states: [], frames: [],
  };
}

export function blankProject(name: string): Project {
  const now = Date.now();
  return { id: uid(), name, created: now, updated: now, folders: [], elements: [], relations: [], threads: [], diagrams: [] };
}

/** Adds a working diagram to a project as a brand-new diagram with its own new element and relation ids. */
export function addDocAsNewDiagram(project: Project, doc: Doc, at: { folderId?: string | null; type?: DiagramType } = {}): string {
  const copy: Doc = JSON.parse(JSON.stringify(doc));
  copy.id = uid();
  fromDoc(project, copy);
  const d = project.diagrams.find(x => x.id === copy.id)!;
  d.type = at.type || doc.type || 'class';
  d.folderId = at.folderId && project.folders.some(f => f.id === at.folderId) ? at.folderId : null;
  return copy.id;
}
