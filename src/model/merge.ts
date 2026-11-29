import { isDefaultName, methodName } from './convert';
import { isArchKind, type Element, type ElementKind, type Project } from './types';

/*
 * One class = one element. Two elements are "the same" when they are of the same family (a class kind
 * or an architecture kind), sit in the same package (or none) and have the same name. Blueprint never
 * makes a second one silently, and a project that has some anyway can merge them.
 */

export type Family = 'class' | 'arch';
export const familyOf = (kind: ElementKind | string): Family => (isArchKind(kind) ? 'arch' : 'class');
export const nameKey = (e: { kind: ElementKind | string; name: string; package?: string | null }): string =>
  familyOf(e.kind) + '|' + (e.package || '').trim() + '|' + e.name.trim();

/** an element of the same family, package and name as `e` (but another id), if there is one */
export function sameNamed(p: Project, e: { id?: string; kind: ElementKind | string; name: string; package?: string | null }): Element | undefined {
  if (!e.name.trim()) return undefined;
  const k = nameKey(e);
  return p.elements.find(x => x.id !== e.id && nameKey(x) === k);
}

/** groups of two or more elements that share a family, package and name (blank names are not counted) */
export function findDuplicates(p: Project): Element[][] {
  const by = new Map<string, Element[]>();
  for (const e of p.elements) {
    if (!e.name.trim()) continue;
    const k = nameKey(e);
    by.set(k, [...(by.get(k) || []), e]);
  }
  return [...by.values()].filter(g => g.length > 1);
}

/** a name no element of this family and package uses yet: the name itself, or the name with 2, 3, … */
export function uniqueName(p: Project, base: string, kind: ElementKind | string, pkg?: string | null, taken: string[] = []): string {
  const used = new Set([...p.elements.filter(e => familyOf(e.kind) === familyOf(kind) && (e.package || '') === (pkg || '')).map(e => e.name.trim()), ...taken]);
  const stem = base.trim().replace(/\d+$/, '') || base.trim();
  if (!used.has(base.trim())) return base.trim();
  for (let i = 2; ; i++) if (!used.has(stem + i)) return stem + i;
}
/** names given to new boxes are numbered, so two new boxes are never the same element by accident */
export const freshDefaultName = (p: Project, base: string, kind: ElementKind | string, taken: string[] = []): string =>
  (isDefaultName(base) ? uniqueName(p, base, kind, null, taken) : base);

/* ---------- merging ---------- */

/** something the two elements disagree on: the user picks one side ('a' = the one that is kept) */
export interface MergeConflict { key: string; label: string; a: string; b: string }
export type MergeChoices = Record<string, 'a' | 'b'>;

const attrName = (line: string): string | null => /^[\s+\-#~]*(?:static\s+|final\s+)*([A-Za-z_$][\w$]*)/.exec(line.split(':')[0])?.[1] ?? null;
const memberName = (line: string, method: boolean) => (method ? methodName(line) : attrName(line));

export function mergeConflicts(p: Project, keepId: string, dropId: string): MergeConflict[] {
  const a = p.elements.find(e => e.id === keepId), b = p.elements.find(e => e.id === dropId);
  if (!a || !b) return [];
  const out: MergeConflict[] = [];
  if (a.kind !== b.kind) out.push({ key: 'kind', label: 'Kind', a: a.kind, b: b.kind });
  if (a.tech && b.tech && a.tech !== b.tech) out.push({ key: 'tech', label: 'Technology', a: a.tech, b: b.tech });
  if (a.description && b.description && a.description !== b.description) out.push({ key: 'description', label: 'Description', a: a.description, b: b.description });
  for (const method of [false, true]) {
    const la = method ? a.methods : a.attrs, lb = method ? b.methods : b.attrs;
    for (const line of lb) {
      if (la.includes(line)) continue;
      const nm = memberName(line, method);
      if (!nm || lb.filter(x => memberName(x, method) === nm).length > 1) continue;
      const other = la.filter(x => memberName(x, method) === nm);
      if (other.length === 1) out.push({ key: (method ? 'm:' : 'a:') + nm, label: (method ? 'Method ' : 'Field ') + nm, a: other[0], b: line });
    }
  }
  return out;
}

/**
 * Merges element `dropId` into `keepId`: members are combined (a conflict takes the chosen side),
 * every box, participant and relation of the dropped element now shows the kept one, relations that
 * became the same are made one, and a diagram that showed both keeps one box (the kept element's).
 */
export function mergeElements(p: Project, keepId: string, dropId: string, choices: MergeChoices = {}): void {
  const a = p.elements.find(e => e.id === keepId), b = p.elements.find(e => e.id === dropId);
  if (!a || !b || a === b) return;
  const pick = (key: string) => choices[key] === 'b';
  if (a.kind !== b.kind && pick('kind')) a.kind = b.kind;
  if (b.tech && (!a.tech || pick('tech'))) a.tech = b.tech;
  if (b.description && (!a.description || pick('description'))) a.description = b.description;
  if (b.icon && !a.icon) a.icon = b.icon;
  if (b.package && !a.package) a.package = b.package;
  for (const method of [false, true]) {
    const la = [...(method ? a.methods : a.attrs)], lb = method ? b.methods : b.attrs;
    for (const line of lb) {
      if (la.includes(line)) continue;
      const nm = memberName(line, method);
      const other = nm && lb.filter(x => memberName(x, method) === nm).length === 1 ? la.filter(x => memberName(x, method) === nm) : [];
      if (other.length === 1) { if (pick((method ? 'm:' : 'a:') + nm)) la[la.indexOf(other[0])] = line; }
      else la.push(line);
    }
    if (method) a.methods = la; else a.attrs = la;
  }
  if (isArchKind(a.kind)) { a.attrs = []; a.methods = []; }
  if (b.threadIds?.length) a.threadIds = [...new Set([...(a.threadIds || []), ...b.threadIds])];

  // relations: the dropped element's ends move over; one between the two goes, duplicates become one
  const relMap = new Map<string, string>();
  for (const r of p.relations) { if (r.from === dropId) r.from = keepId; if (r.to === dropId) r.to = keepId; }
  const seen = new Map<string, string>();
  p.relations = p.relations.filter(r => {
    if (r.from === keepId && r.to === keepId) { relMap.set(r.id, ''); return false; }
    const k = r.type + '|' + r.from + '|' + r.to;
    const first = seen.get(k);
    if (first) { relMap.set(r.id, first); return false; }
    seen.set(k, r.id); return true;
  });
  p.elements = p.elements.filter(e => e !== b);

  for (const d of p.diagrams) {
    const nodeMap = new Map<string, string>();
    const keptBox = d.nodes.find(n => !n.role && n.elementId === keepId);
    for (const n of d.nodes) {
      if (n.elementId !== dropId) continue;
      if (!n.role && keptBox) { nodeMap.set(n.id, keptBox.id); if (!keptBox.linkTo && n.linkTo) keptBox.linkTo = n.linkTo; }
      n.elementId = keepId;
    }
    d.nodes = d.nodes.filter(n => !nodeMap.has(n.id));
    const re = (id: string) => nodeMap.get(id) || id;
    for (const x of [...d.noteLinks, ...d.links]) { x.from = re(x.from); x.to = re(x.to); }
    d.noteLinks = d.noteLinks.filter(x => x.from !== x.to);
    if (d.startHere) d.startHere = re(d.startHere);
    for (const s of d.scenarios || []) for (const st of s.steps) st.ref = re(st.ref);
    for (const pt of d.participants) if (pt.kind === 'element' && pt.ref === dropId) pt.ref = keepId;
    const drawn = new Set<string>();
    d.edges = d.edges.filter(e => {
      const id = relMap.has(e.relationId) ? relMap.get(e.relationId)! : e.relationId;
      if (!id || drawn.has(id)) return false;
      e.relationId = id; drawn.add(id); return true;
    });
  }
  p.updated = Date.now();
}

/** how many diagrams show an element (as a box or a participant) */
export const diagramsShowing = (p: Project, elementId: string): string[] =>
  p.diagrams.filter(d => d.nodes.some(n => n.elementId === elementId) || d.participants.some(x => x.kind === 'element' && x.ref === elementId)).map(d => d.id);
