import type { Doc } from './doc';
import type { Scenario, ScenarioStep } from '../model/types';
import { uid } from '../model/ids';
import { laneOfNode } from './threadView';

/* ------------------------------------------------------------------------------------------------
   Scenarios: a named walk through a diagram, one step at a time. A step points at one arrow, box or
   sequence row (its ref) and says in a sentence what happens there. The player dims everything else.
   ------------------------------------------------------------------------------------------------ */

/** is there something in the diagram this ref points at? */
export function refExists(doc: Doc, ref: string): boolean {
  return doc.nodes.some(n => n.id === ref) || doc.edges.some(e => e.id === ref) || (doc.groups || []).some(g => g.id === ref)
    || !!doc.seq?.rows.some(r => r.id === ref) || !!doc.seq?.participants.some(p => p.id === ref);
}

/** what the player shows for a step: the step's own item ringed, and what it connects at full strength */
export function stepFocus(doc: Doc, ref: string): { focus: Set<string>; hl: Set<string> } {
  const focus = new Set<string>([ref]), hl = new Set<string>([ref]);
  const addNode = (id: string) => {
    focus.add(id);
    const n = doc.nodes.find(x => x.id === id);
    if (n?.tgroup) focus.add(n.tgroup);
    const l = laneOfNode(doc, id);
    if (l) { focus.add(l.id); if (l.tgroup) focus.add(l.tgroup); }
  };
  const e = doc.edges.find(x => x.id === ref);
  if (e) { addNode(e.from); addNode(e.to); return { focus, hl }; }
  if (doc.nodes.some(n => n.id === ref)) { addNode(ref); return { focus, hl }; }
  const row = doc.seq?.rows.find(r => r.id === ref);
  if (row?.kind === 'msg') { focus.add(row.from); focus.add(row.to); }
  else if (row?.kind === 'note') row.over.forEach(p => focus.add(p));
  return { focus, hl };
}

/** a scenario that walks a sequence diagram's messages from top to bottom */
export function scenarioFromSequence(doc: Doc, name = 'Main flow'): Scenario {
  const parts = new Map((doc.seq?.participants || []).map(p => [p.id, p.name || 'participant']));
  const steps: ScenarioStep[] = [];
  for (const r of doc.seq?.rows || []) {
    if (r.kind !== 'msg') continue;
    const what = r.label || (r.type === 'return' ? 'returns' : 'a message');
    steps.push({ ref: r.id, text: r.type === 'return' ? `${parts.get(r.from)} answers ${parts.get(r.to)}: ${what}` : `${parts.get(r.from)} → ${parts.get(r.to)}: ${what}` });
  }
  return { id: uid(), name, steps };
}

/** the steps of a scenario that still point at something (removed items are skipped, not shown broken) */
export const liveSteps = (doc: Doc, sc: Scenario): ScenarioStep[] => sc.steps.filter(s => refExists(doc, s.ref));
