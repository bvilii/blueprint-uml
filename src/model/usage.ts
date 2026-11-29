import type { DiagramType, Element, Project, Relation } from './types';
import { ARCH_KINDS, CLASS_KINDS } from './types';

/* ------------------------------------------------------------------------------------------------
   Phase 5: one model, many views. An element is defined once per project; these helpers answer
   where it appears and what can be placed where.
   ------------------------------------------------------------------------------------------------ */

export interface Usage { diagramId: string; name: string; type: DiagramType }

/** every diagram that shows an element: as a box, a step, a shared object or a participant */
export function elementUsage(p: Project, elementId: string): Usage[] {
  return p.diagrams
    .filter(d => d.nodes.some(n => n.elementId === elementId) || d.participants.some(x => x.kind === 'element' && x.ref === elementId))
    .map(d => ({ diagramId: d.id, name: d.name, type: d.type }));
}

/** the elements a diagram of this type can show (classes on class diagrams, architecture boxes on architecture diagrams) */
export function placeable(p: Project, type: DiagramType): Element[] {
  const kinds: string[] = type === 'class' ? CLASS_KINDS : type === 'architecture' ? ARCH_KINDS : [];
  return p.elements.filter(e => kinds.includes(e.kind)).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
}

/** the relations between an element and the elements already on a diagram */
export const relationsWith = (p: Project, elementId: string, here: Set<string>): Relation[] =>
  p.relations.filter(r => (r.from === elementId && here.has(r.to)) || (r.to === elementId && here.has(r.from)) || (r.from === elementId && r.to === elementId));

/* ---------- going to the other places of an element ---------- */

/** the diagrams (other than `hereId`) that show an element as a box of its own (class and architecture diagrams) */
export function alsoOn(p: Project, elementId: string, hereId: string | null): Usage[] {
  return p.diagrams
    .filter(d => d.id !== hereId && d.nodes.some(n => !n.role && n.elementId === elementId))
    .map(d => ({ diagramId: d.id, name: d.name, type: d.type }));
}

/** one place to go from the go-to menu: a related element, or a box (a step, a participant) on a given diagram */
export interface RelatedItem { elementId: string; name: string; diagramId?: string; nodeId?: string; detail?: string }
export interface RelatedGroup { key: string; label: string; items: RelatedItem[] }

const USES = new Set(['assoc', 'directed', 'aggr', 'comp', 'dep', 'flow', 'async']);

/**
 * What an element is connected to, grouped the way a reader asks: who implements it and what it
 * implements, what it extends and who extends it, what it uses and who uses it, and (for classes
 * in thread and sequence diagrams) the steps that run it, the shared objects it is and the
 * sequence participants that show it. Empty groups are left out; every item counts once.
 */
export function relatedGroups(p: Project, elementId: string): RelatedGroup[] {
  const el = new Map(p.elements.map(e => [e.id, e]));
  const groups: RelatedGroup[] = [];
  const add = (key: string, label: string, items: RelatedItem[]) => { if (items.length) groups.push({ key, label, items }); };
  const other = (rels: Relation[], end: 'from' | 'to'): RelatedItem[] => {
    const seen = new Set<string>();
    return rels.map(r => el.get(r[end])).filter((e): e is Element => !!e && e.id !== elementId && !seen.has(e.id) && !!seen.add(e.id))
      .map(e => ({ elementId: e.id, name: e.name || '(unnamed)' }))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
  };
  const out = p.relations.filter(r => r.from === elementId), inc = p.relations.filter(r => r.to === elementId);
  add('implementedBy', 'Implemented by', other(inc.filter(r => r.type === 'realize'), 'from'));
  add('implements', 'Implements', other(out.filter(r => r.type === 'realize'), 'to'));
  add('extends', 'Extends', other(out.filter(r => r.type === 'inherit'), 'to'));
  add('extendedBy', 'Extended by', other(inc.filter(r => r.type === 'inherit'), 'from'));
  add('uses', 'Uses', other(out.filter(r => USES.has(r.type)), 'to'));
  add('usedBy', 'Used by', other(inc.filter(r => USES.has(r.type)), 'from'));
  const name = el.get(elementId)?.name || '';
  const steps: RelatedItem[] = [], shared: RelatedItem[] = [], parts: RelatedItem[] = [];
  for (const d of p.diagrams) {
    const lanes = new Map(d.lanes.map(l => [l.id, p.threads.find(t => t.id === l.threadId)?.name || 'lane']));
    for (const n of d.nodes) {
      if (n.elementId !== elementId || !n.role) continue;
      const item = { elementId, name: n.member ? `${name}.${n.member}` : name, diagramId: d.id, nodeId: n.id };
      if (n.role === 'step') steps.push({ ...item, detail: `${n.laneId ? lanes.get(n.laneId) || 'lane' : 'no lane'} · ${d.name}` });
      else shared.push({ ...item, detail: d.name });
    }
    for (const x of d.participants) if (x.kind === 'element' && x.ref === elementId) parts.push({ elementId, name, diagramId: d.id, nodeId: x.id, detail: d.name });
  }
  add('steps', 'Steps that run it', steps);
  add('shared', 'Shared object', shared);
  add('participants', 'Sequence participant', parts);
  return groups;
}

/** "2 diagrams · 6 related": the same count in the badge and in the menu */
export function linkCounts(p: Project, elementId: string, hereId: string | null): { diagrams: number; related: number; text: string } {
  const diagrams = alsoOn(p, elementId, hereId).length;
  const related = relatedGroups(p, elementId).reduce((s, g) => s + g.items.length, 0);
  const parts = [diagrams ? `${diagrams} diagram${diagrams === 1 ? '' : 's'}` : '', related ? `${related} related` : ''].filter(Boolean);
  return { diagrams, related, text: parts.join(' · ') };
}

/** whether the go-to list has a place off this diagram (another diagram, or a related element that is not here) */
export function leadsElsewhere(p: Project, elementId: string, hereId: string | null): boolean {
  if (alsoOn(p, elementId, hereId).length) return true;
  const here = new Set(p.diagrams.find(d => d.id === hereId)?.nodes.filter(n => !n.role).map(n => n.elementId) || []);
  return relatedGroups(p, elementId).some(g => g.items.some(it => (it.diagramId ? it.diagramId !== hereId : !here.has(it.elementId))));
}

/** the boxes and other parts of other diagrams that zoom into this one ("Details of: …") */
export function detailsOf(p: Project, diagramId: string): { diagramId: string; diagramName: string; name: string; elementId?: string; partId: string }[] {
  const out: { diagramId: string; diagramName: string; name: string; elementId?: string; partId: string }[] = [];
  const el = new Map(p.elements.map(e => [e.id, e]));
  for (const d of p.diagrams) {
    if (d.id === diagramId) continue;
    const at = (partId: string, name: string, elementId?: string) => out.push({ diagramId: d.id, diagramName: d.name, name: name || 'a box', partId, ...(elementId ? { elementId } : {}) });
    for (const n of d.nodes) if (n.linkTo === diagramId) at(n.id, (el.get(n.elementId)?.name || '') + (n.member ? '.' + n.member : ''), n.elementId);
    for (const n of d.notes) if (n.linkTo === diagramId) at(n.id, (n.text || '').split('\n')[0].slice(0, 40) || 'a note');
    for (const l of d.lanes) if (l.linkTo === diagramId) at(l.id, p.threads.find(t => t.id === l.threadId)?.name || 'a lane');
    for (const s of d.states) if (s.linkTo === diagramId) at(s.id, s.name || 'a state');
    for (const t of d.tgroups) if (t.linkTo === diagramId) at(t.id, t.name || 'a thread group');
    for (const x of d.participants) if (x.linkTo === diagramId) at(x.id, x.kind === 'element' ? el.get(x.ref!)?.name || '' : x.kind === 'thread' ? p.threads.find(t => t.id === x.ref)?.name || '' : x.name, x.kind === 'element' ? x.ref! : undefined);
  }
  return out;
}
