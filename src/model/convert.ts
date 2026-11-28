import type { Doc, RNode, REdge } from '../core/doc';
import { uid } from './ids';
import { ARCH_KINDS, CLASS_KINDS, isArchKind, type Diagram, type DiagramType, type Element, type ElementKind, type Project, type Relation, type RelationType } from './types';

/* Converting between the persisted project model and the editor's working diagram (Doc). */

const ELEMENT_KINDS = new Set<string>([...CLASS_KINDS, ...ARCH_KINDS]);

/** Project + diagram → the editor's working shape. */
export function toDoc(project: Project, diagram: Diagram): Doc {
  const el = new Map(project.elements.map(e => [e.id, e]));
  const rel = new Map(project.relations.map(r => [r.id, r]));
  const nodeOfElement = new Map(diagram.nodes.map(n => [n.elementId, n.id]));
  const placed: [number, RNode][] = [];
  for (const n of diagram.nodes) {
    const e = el.get(n.elementId);
    if (!e) continue;
    const rn: RNode = isArchKind(e.kind)
      ? { id: n.id, kind: e.kind, name: e.name, tech: e.tech || '', description: e.description || '', x: n.x, y: n.y }
      : { id: n.id, kind: e.kind, name: e.name, attrs: [...e.attrs], methods: [...e.methods], x: n.x, y: n.y };
    placed.push([n.z ?? placed.length, rn]);
  }
  for (const t of diagram.notes) {
    const note: RNode = { id: t.id, kind: 'note', text: t.text, x: t.x, y: t.y };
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
    const e: REdge = { id: d.id, type: r.type, from, to, label: r.label, fromMult: r.fromMult, toMult: r.toMult };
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
  const edges = byZ(drawn);
  const doc: Doc = {
    id: diagram.id, name: diagram.name, nodes, edges,
    groups: diagram.groups.map(g => ({ ...g })),
    routing: diagram.settings.routing, hideGroups: !diagram.settings.showGroups,
    view: diagram.view ? { ...diagram.view } : null, updated: diagram.updated, type: diagram.type,
  };
  if (diagram.sample) doc.sample = true;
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

  diagram.nodes = []; diagram.notes = []; diagram.edges = []; diagram.noteLinks = [];
  const elementOfNode = new Map<string, string>();
  doc.nodes.forEach((n, z) => {
    if (n.kind === 'note') {
      const t: Diagram['notes'][number] = { id: n.id, text: n.text || '', x: n.x, y: n.y, z };
      if (n.w != null) t.w = n.w;
      if (n.h != null) t.h = n.h;
      if (n.align && n.align !== 'left') t.align = n.align;
      diagram.notes.push(t);
      return;
    }
    const elementId = oldNodes.get(n.id)?.elementId || uid();
    const e: Element = elements.get(elementId) || { id: elementId, kind: 'class', name: '', attrs: [], methods: [] };
    e.kind = (ELEMENT_KINDS.has(n.kind) ? n.kind : 'class') as ElementKind;
    e.name = n.name || '';
    if (isArchKind(e.kind)) {
      e.attrs = []; e.methods = [];
      e.tech = n.tech || ''; e.description = n.description || '';
    } else {
      e.attrs = [...(n.attrs || [])];
      e.methods = [...(n.methods || [])];
      delete e.tech; delete e.description;
    }
    elements.set(elementId, e);
    elementOfNode.set(n.id, elementId);
    const dn: Diagram['nodes'][number] = { id: n.id, elementId, x: n.x, y: n.y, z };
    const prev = oldNodes.get(n.id);
    if (prev?.linkTo) dn.linkTo = prev.linkTo;
    diagram.nodes.push(dn);
  });
  doc.edges.forEach((e, z) => {
    if (e.type === 'note') {
      const l: Diagram['noteLinks'][number] = { id: e.id, from: e.from, to: e.to, z };
      if (e.fromAnchor) l.fromAnchor = { ...e.fromAnchor };
      if (e.toAnchor) l.toAnchor = { ...e.toAnchor };
      diagram.noteLinks.push(l);
      return;
    }
    const from = elementOfNode.get(e.from), to = elementOfNode.get(e.to);
    if (!from || !to) return;
    const relationId = oldEdges.get(e.id)?.relationId || uid();
    const r: Relation = relations.get(relationId) || { id: relationId, type: 'assoc', from, to, label: '', fromMult: '', toMult: '' };
    Object.assign(r, { type: e.type as RelationType, from, to, label: e.label || '', fromMult: e.fromMult || '', toMult: e.toMult || '' });
    relations.set(relationId, r);
    const de: Diagram['edges'][number] = { id: e.id, relationId, z };
    if (e.fromAnchor) de.fromAnchor = { ...e.fromAnchor };
    if (e.toAnchor) de.toAnchor = { ...e.toAnchor };
    diagram.edges.push(de);
  });

  const i = project.diagrams.findIndex(d => d.id === doc.id);
  if (i >= 0) project.diagrams[i] = diagram; else project.diagrams.push(diagram);
  project.elements = [...elements.values()];
  project.relations = [...relations.values()];
  collectGarbage(project);
  project.updated = Date.now();
}

const byZ = <T>(list: [number, T][]): T[] => list.map((p, i) => [p[0], i, p[1]] as const).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map(p => p[2]);

/** Elements and relations that no diagram shows any more are removed (Phase 0 has no shared model browser yet). */
export function collectGarbage(project: Project): void {
  const usedEl = new Set(project.diagrams.flatMap(d => d.nodes.map(n => n.elementId)));
  const usedRel = new Set(project.diagrams.flatMap(d => d.edges.map(e => e.relationId)));
  project.elements = project.elements.filter(e => usedEl.has(e.id));
  project.relations = project.relations.filter(r => usedRel.has(r.id) && usedEl.has(r.from) && usedEl.has(r.to));
}

export function blankDiagram(id: string, name: string): Diagram {
  return {
    id, name, type: 'class', folderId: null, updated: Date.now(), view: null,
    settings: { routing: 'ortho', showGroups: true },
    nodes: [], notes: [], edges: [], noteLinks: [], groups: [], lanes: [], messages: [], frames: [],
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
