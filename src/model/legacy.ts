import type { Doc, REdge, RNode } from '../core/doc';
import type { GroupColor } from './types';
import { IdMap, SAFE_ID, anchor, num, safeAlign, str, strList } from './sanitize';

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
  // ids from a file are checked: anything that is not a plain id gets a fresh one, and references follow it
  const idmap = new IdMap();
  // an unknown kind keeps the box (as a plain class, or a note if it only has text) instead of losing it
  const kindOf_ = (n: any): RNode['kind'] => KINDS.has(n.kind) ? n.kind : (n.name == null && typeof n.text === 'string' ? 'note' : 'class');
  const nodes: RNode[] = (Array.isArray(o.nodes) ? o.nodes : []).filter((n: any) => n && typeof n === 'object').map((n: any) => {
    const kind = kindOf_(n);
    const r: RNode = { id: idmap.define(n.id), kind, x: num(n.x), y: num(n.y) };
    if (kind === 'note') {
      r.text = str(n.text);
      if (n.w != null) r.w = num(n.w, 180);
      if (n.h != null) r.h = num(n.h);
      if (n.align) r.align = safeAlign(n.align);
    } else {
      r.name = str(n.name);
      r.attrs = strList(n.attrs);
      r.methods = strList(n.methods);
    }
    return r;
  });
  const ids = new Set(nodes.map(n => n.id));
  const groups = (Array.isArray(o.groups) ? o.groups : []).filter((g: any) => g && typeof g === 'object').map((g: any) => ({
    id: idmap.define(g.id), label: str(g.label), color: (COLORS.has(g.color) ? g.color : 'blue') as GroupColor,
    x: num(g.x), y: num(g.y), w: Math.max(1, num(g.w, 120)), h: Math.max(1, num(g.h, 70)),
  }));
  const groupIds = new Set(groups.map((g: any) => g.id));
  const edgeIds = new IdMap();
  const kindOf = new Map(nodes.map(n => [n.id, n.kind]));
  const edges: REdge[] = (Array.isArray(o.edges) ? o.edges : []).filter((e: any) => e && typeof e === 'object').map((e: any) => TYPES.has(e.type) ? e : { ...e, type: 'assoc' }).flatMap((e: any) => {
    const from = idmap.ref(e.from), to = idmap.ref(e.to);
    const okEnd = (id: string | null): id is string => !!id && (ids.has(id) || groupIds.has(id));
    if (!okEnd(from) || !okEnd(to)) return [];
    // anything attached to a note is a note link (older diagrams sometimes used another type); a group end is only valid for note links
    const noteish = kindOf.get(from) === 'note' || kindOf.get(to) === 'note';
    if (!noteish && (groupIds.has(from) || groupIds.has(to))) return [];
    const r: REdge = {
      id: edgeIds.define(e.id), type: noteish ? 'note' : e.type === 'note' ? 'assoc' : e.type, from, to,
      label: str(e.label), fromMult: str(e.fromMult), toMult: str(e.toMult),
    };
    const fa = anchor(e.fromAnchor), ta = anchor(e.toAnchor);
    if (fa) r.fromAnchor = fa;
    if (ta) r.toAnchor = ta;
    return [r];
  });
  const doc: Doc = {
    id: typeof o.id === 'string' && SAFE_ID.test(o.id) ? o.id : 'legacy',
    name: str(o.name) || fallbackName, nodes, edges, groups,
    routing: o.routing === 'straight' ? 'straight' : 'ortho', hideGroups: !!o.hideGroups,
    view: o.view && Number(o.view.k) > 0 && Number.isFinite(Number(o.view.k)) ? { x: num(o.view.x), y: num(o.view.y), k: num(o.view.k, 1) } : null,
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
