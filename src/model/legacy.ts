import type { Doc, REdge, RNode } from '../core/doc';
import type { GroupColor } from './types';

/* ------------------------------------------------------------------------------------------------
   Diagrams from the single-file version: its JSON exports ({ app: 'tervrajz' | 'blueprint-uml',
   version: 1, nodes, edges, groups, ... }) and its browser storage, kept under 'tervrajz.v1.*'
   (claude.ai page) or 'blueprint-uml.v1.*' (standalone index.html).
   ------------------------------------------------------------------------------------------------ */

const COLORS = new Set<GroupColor>(['blue', 'green', 'amber', 'violet', 'gray', 'lemon', 'rose', 'teal']);
const KINDS = new Set(['class', 'interface', 'abstract', 'enum', 'record', 'note']);
const TYPES = new Set(['inherit', 'realize', 'assoc', 'directed', 'aggr', 'comp', 'dep', 'note']);
export const LEGACY_PREFIXES = ['tervrajz.v1.', 'blueprint-uml.v1.'];

export const looksLikeLegacyDiagram = (o: any): boolean =>
  !!o && typeof o === 'object' && Array.isArray(o.nodes) && Array.isArray(o.edges) && !o.format;

/** An old exported or stored diagram → the editor's working shape (which is the old shape, cleaned). */
export function legacyDocFromJson(o: any, fallbackName = 'Imported diagram'): Doc {
  const nodes: RNode[] = (o.nodes as any[]).filter(n => n && typeof n.id === 'string' && KINDS.has(n.kind)).map(n => {
    const r: RNode = { id: n.id, kind: n.kind, x: Number(n.x) || 0, y: Number(n.y) || 0 };
    if (n.kind === 'note') {
      r.text = String(n.text ?? '');
      if (n.w != null) r.w = Number(n.w);
      if (n.h != null) r.h = Number(n.h);
      if (n.align) r.align = n.align;
    } else {
      r.name = String(n.name ?? '');
      r.attrs = Array.isArray(n.attrs) ? n.attrs.map(String) : [];
      r.methods = Array.isArray(n.methods) ? n.methods.map(String) : [];
    }
    return r;
  });
  const ids = new Set(nodes.map(n => n.id));
  const groups = (Array.isArray(o.groups) ? o.groups : []).filter((g: any) => g && typeof g.id === 'string').map((g: any) => ({
    id: g.id, label: String(g.label ?? ''), color: (COLORS.has(g.color) ? g.color : 'blue') as GroupColor,
    x: Number(g.x) || 0, y: Number(g.y) || 0, w: Number(g.w) || 120, h: Number(g.h) || 70,
  }));
  const groupIds = new Set(groups.map((g: any) => g.id));
  const kindOf = new Map(nodes.map(n => [n.id, n.kind]));
  const edges: REdge[] = (o.edges as any[]).filter(e => e && typeof e.id === 'string' && TYPES.has(e.type)).flatMap(e => {
    const okEnd = (id: string) => ids.has(id) || groupIds.has(id);
    if (!okEnd(e.from) || !okEnd(e.to)) return [];
    // anything attached to a note is a note link (older diagrams sometimes used another type); a group end is only valid for note links
    const noteish = kindOf.get(e.from) === 'note' || kindOf.get(e.to) === 'note';
    if (!noteish && (groupIds.has(e.from) || groupIds.has(e.to))) return [];
    const r: REdge = {
      id: e.id, type: noteish ? 'note' : e.type === 'note' ? 'assoc' : e.type, from: e.from, to: e.to,
      label: String(e.label ?? ''), fromMult: String(e.fromMult ?? ''), toMult: String(e.toMult ?? ''),
    };
    if (e.fromAnchor?.side) r.fromAnchor = { side: e.fromAnchor.side, t: Number(e.fromAnchor.t) };
    if (e.toAnchor?.side) r.toAnchor = { side: e.toAnchor.side, t: Number(e.toAnchor.t) };
    return [r];
  });
  const doc: Doc = {
    id: typeof o.id === 'string' ? o.id : 'legacy',
    name: String(o.name || fallbackName), nodes, edges, groups,
    routing: o.routing === 'straight' ? 'straight' : 'ortho', hideGroups: !!o.hideGroups,
    view: o.view && Number.isFinite(o.view.k) ? { x: Number(o.view.x), y: Number(o.view.y), k: Number(o.view.k) } : null,
    updated: Number(o.updated) || Date.now(),
  };
  return doc;
}

export interface LegacyStored { prefix: string; id: string; name: string; updated: number; doc: Doc }

/** Finds diagrams the old single-file version left in this browser's localStorage (both key prefixes). */
export function scanLegacyStorage(store: Pick<Storage, 'getItem'>): LegacyStored[] {
  const found = new Map<string, LegacyStored>();
  for (const prefix of LEGACY_PREFIXES) {
    let index: any[] = [];
    try { index = JSON.parse(store.getItem(prefix + 'index') || '[]'); } catch { index = []; }
    if (!Array.isArray(index)) continue;
    for (const row of index) {
      if (!row || typeof row.id !== 'string') continue;
      let raw: any = null;
      try { raw = JSON.parse(store.getItem(prefix + 'doc.' + row.id) || 'null'); } catch { raw = null; }
      if (!looksLikeLegacyDiagram(raw)) continue;
      if (raw.sample && raw.nodes.length) continue;   // the untouched built-in example is not the user's work
      const doc = legacyDocFromJson(raw, row.name || 'Imported diagram');
      const item = { prefix, id: row.id, name: doc.name, updated: Number(raw.updated || row.updated) || 0, doc };
      const prev = found.get(row.id);
      if (!prev || prev.updated < item.updated) found.set(row.id, item);
    }
  }
  return [...found.values()].sort((a, b) => b.updated - a.updated);
}
