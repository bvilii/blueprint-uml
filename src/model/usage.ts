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
