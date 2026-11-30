import { uid } from './ids';
import type { Diagram, Element, Project, Relation } from './types';

/*
 * Links. Every box (and every thread object) has an element of its own, unless the user linked it
 * to another one with the Link button: linked boxes show one element, so a change shows on all of
 * them. A class box linked to a thread object shares its name only, as a thread diagram shows nothing
 * else of a class.
 */

/** the element ids a diagram shows: its boxes and its thread objects */
const elementsOn = (d: Diagram): string[] => [...(d.nodes || []).map(n => n.elementId), ...(d.tree?.objects || []).map(o => o.elementId)];

/** other diagrams that show this element (the places a box of `diagramId` is linked with) */
export function linkedPlaces(p: Project, elementId: string, diagramId: string): Diagram[] {
  return p.diagrams.filter(d => d.id !== diagramId && elementsOn(d).includes(elementId));
}

/** an element is shown on more than one diagram: a link the user made (format 14) */
export const hasLinks = (p: Project): boolean => {
  const seen = new Map<string, string>();
  for (const d of p.diagrams) for (const id of new Set(elementsOn(d))) { const o = seen.get(id); if (o && o !== d.id) return true; seen.set(id, d.id); }
  return false;
};

/**
 * Format 14: every diagram gets elements of its own. An element shown on several diagrams stays with
 * the first one; every other diagram gets a copy, and the relations it draws follow the copies.
 * Works on the raw parsed project (a migration step), so it checks every array it reads.
 */
export function splitShared(p: any): void {
  const arr = (x: unknown): any[] => (Array.isArray(x) ? x : []);
  const elements: Element[] = arr(p?.elements), relations: Relation[] = arr(p?.relations);
  const byId = new Map(elements.map(e => [e.id, e])), relById = new Map(relations.map(r => [r.id, r]));
  const owner = new Map<string, string>();        // element id → the diagram that keeps it
  const relOwner = new Map<string, string>();     // relation id → the diagram that keeps it
  for (const d of arr(p?.diagrams)) {
    if (!d) continue;
    const map = new Map<string, string>();
    const ids = [...arr(d.nodes).map((n: any) => n?.elementId), ...arr(d.tree?.objects).map((o: any) => o?.elementId)].filter((x): x is string => typeof x === 'string');
    for (const id of new Set(ids)) {
      const e = byId.get(id);
      if (!e) continue;
      if (!owner.has(id)) { owner.set(id, d.id); continue; }
      const copy: Element = { ...structuredClone(e), id: uid() };
      elements.push(copy); map.set(id, copy.id);
    }
    const re = (id: string) => map.get(id) || id;
    for (const n of arr(d.nodes)) if (n?.elementId) n.elementId = re(n.elementId);
    for (const o of arr(d.tree?.objects)) if (o?.elementId) o.elementId = re(o.elementId);
    const made = new Map<string, string>();
    for (const x of arr(d.edges)) {
      const r = x && relById.get(x.relationId);
      if (!r) continue;
      const from = re(r.from), to = re(r.to);
      if (from === r.from && to === r.to && (!relOwner.has(r.id) || relOwner.get(r.id) === d.id)) { relOwner.set(r.id, d.id); continue; }
      let id = made.get(r.id);
      if (!id) { const c: Relation = { ...structuredClone(r), id: uid(), from, to }; relations.push(c); relById.set(c.id, c); made.set(r.id, c.id); id = c.id; }
      x.relationId = id;
    }
  }
  if (p) { p.elements = elements; p.relations = relations; }
}

/** what a link keeps when the two disagree: this box's content, or the picked one's */
export type LinkKeep = 'this' | 'that';

/**
 * Links element `fromId` (shown by one box on `diagramId` only) with `toId`: the box then shows
 * `toId`, its relations follow, and `fromId` goes. `keep` says whose content stays; `nameOnly`
 * (a thread object that no class diagram shows) takes this box's members and kind in any case.
 */
export function linkElements(p: Project, diagramId: string, fromId: string, toId: string, keep: LinkKeep, nameOnly: boolean): void {
  const a = p.elements.find(e => e.id === fromId), b = p.elements.find(e => e.id === toId);
  if (!a || !b || a === b) return;
  if (nameOnly) { const name = keep === 'this' ? a.name : b.name; Object.assign(b, structuredClone({ ...a, id: b.id, name })); }
  else if (keep === 'this') Object.assign(b, structuredClone({ ...a, id: b.id }));
  // a relation between the two goes; the rest of fromId's follow toId
  const between = (r: Relation) => (r.from === fromId && r.to === toId) || (r.from === toId && r.to === fromId);
  const gone = new Set(p.relations.filter(between).map(r => r.id));
  p.relations = p.relations.filter(r => !gone.has(r.id));
  for (const r of p.relations) { if (r.from === fromId) r.from = toId; if (r.to === fromId) r.to = toId; }
  // a relation that became the same as another one is made one (on every diagram that draws it)
  const seen = new Map<string, string>(), same = new Map<string, string>();
  p.relations = p.relations.filter(r => {
    const k = r.type + '|' + r.from + '|' + r.to, first = seen.get(k);
    if (first) { same.set(r.id, first); return false; }
    seen.set(k, r.id); return true;
  });
  for (const dd of p.diagrams) {
    const drawn = new Set<string>();
    dd.edges = dd.edges.filter(x => { if (gone.has(x.relationId)) return false; x.relationId = same.get(x.relationId) || x.relationId; if (drawn.has(x.relationId)) return false; drawn.add(x.relationId); return true; });
  }
  const d = p.diagrams.find(x => x.id === diagramId);
  for (const n of d?.nodes || []) if (n.elementId === fromId) n.elementId = toId;
  for (const o of d?.tree?.objects || []) if (o.elementId === fromId) o.elementId = toId;
  p.elements = p.elements.filter(e => e !== a);
  p.updated = Date.now();
}

/**
 * Unlinks one box: it gets an element of its own (a copy), and the relations it draws on its
 * diagram follow the copy (a relation no other diagram draws is moved, any other one is copied).
 */
export function unlinkNode(p: Project, diagramId: string, nodeId: string): void {
  const d = p.diagrams.find(x => x.id === diagramId), n = d?.nodes.find(x => x.id === nodeId);
  const e = n && p.elements.find(x => x.id === n.elementId);
  if (!d || !n || !e) return;
  const copy: Element = { ...structuredClone(e), id: uid() };
  p.elements.push(copy);
  n.elementId = copy.id;
  for (const x of d.edges) {
    const r = p.relations.find(y => y.id === x.relationId);
    if (!r || (r.from !== e.id && r.to !== e.id)) continue;
    const end = (id: string) => (id === e.id ? copy.id : id);
    if (p.diagrams.some(o => o.id !== d.id && o.edges.some(y => y.relationId === r.id))) {
      const c: Relation = { ...structuredClone(r), id: uid(), from: end(r.from), to: end(r.to) };
      p.relations.push(c); x.relationId = c.id;
    } else { r.from = end(r.from); r.to = end(r.to); }
  }
  p.updated = Date.now();
}
