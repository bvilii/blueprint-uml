import type { Doc } from './doc';
import type { Scenario, ScenarioStep } from '../model/types';

/* ------------------------------------------------------------------------------------------------
   Scenarios: a named walk through a diagram, one step at a time. A step points at one arrow, box or
   thread tree item (its ref) and says in a sentence what happens there. The player dims everything else.
   ------------------------------------------------------------------------------------------------ */

/** is there something in the diagram this ref points at? */
export function refExists(doc: Doc, ref: string): boolean {
  return doc.nodes.some(n => n.id === ref) || doc.edges.some(e => e.id === ref) || (doc.groups || []).some(g => g.id === ref)
    || treeIds(doc).has(ref);
}
/** thread trees: the ids a step can point at (calls, lines, branches, objects) */
function treeIds(doc: Doc): Set<string> {
  const t = doc.tree;
  return new Set(t ? [...t.calls, ...t.lines, ...t.branches, ...t.objects].map(x => x.id) : []);
}

/** what the player shows for a step: the step's own item ringed, and what it connects at full strength */
export function stepFocus(doc: Doc, ref: string): { focus: Set<string>; hl: Set<string> } {
  const focus = new Set<string>([ref]), hl = new Set<string>([ref]);
  const addNode = (id: string) => { focus.add(id); };
  const t = doc.tree;
  if (t) {
    // a call shows its branch and its object's frame; a line shows both ends
    const addCall = (id: string) => {
      const c = t.calls.find(x => x.id === id); if (!c) return;
      focus.add(c.id); focus.add(c.branchId); focus.add(c.objectId);
      const b = t.branches.find(x => x.id === c.branchId);
      if (b?.objectId) focus.add(b.objectId);
    };
    const line = t.lines.find(x => x.id === ref);
    if (line) { addCall(line.from); addCall(line.to); focus.add(line.to); return { focus, hl }; }
    if (t.calls.some(x => x.id === ref)) { addCall(ref); return { focus, hl }; }
    const b = t.branches.find(x => x.id === ref);
    if (b) { for (const c of t.calls) if (c.branchId === b.id) addCall(c.id); return { focus, hl }; }
    if (t.objects.some(x => x.id === ref)) { for (const c of t.calls) if (c.objectId === ref) addCall(c.id); return { focus, hl }; }
  }
  const e = doc.edges.find(x => x.id === ref);
  if (e) { addNode(e.from); addNode(e.to); return { focus, hl }; }
  if (doc.nodes.some(n => n.id === ref)) addNode(ref);
  return { focus, hl };
}

/** the steps of a scenario that still point at something (removed items are skipped, not shown broken) */
export const liveSteps = (doc: Doc, sc: Scenario): ScenarioStep[] => sc.steps.filter(s => refExists(doc, s.ref));
