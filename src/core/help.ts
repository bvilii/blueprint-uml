import type { EdgeType } from './doc';

/* ------------------------------------------------------------------------------------------------
   Plain-language help: one sentence for each arrow type.
   Shown when the mouse rests on them (on the canvas, in the legend and in the inspector).
   ------------------------------------------------------------------------------------------------ */

export const EDGE_HELP: Partial<Record<EdgeType, string>> = {
  transition: 'Transition: what makes it move from one state to the next.',
  inherit: 'Inheritance: the class extends the other one and gets everything it has.',
  realize: 'Realization: the class implements the interface, so it has all its methods.',
  assoc: 'Association: the two classes know each other.',
  directed: 'Directed association: this class holds a reference to the other one.',
  aggr: 'Aggregation: this class has the other one, but the other can live without it.',
  comp: 'Composition: this class owns the other one; it does not live on without it.',
  dep: 'Dependency: this class uses the other one, for example as a parameter.',
  flow: 'Arrow: one box calls or connects to the other and waits for it.',
  async: 'Dashed arrow: one box sends events or messages and does not wait.',
  msgSync: 'Call: the sender waits for the answer.',
  msgAsync: 'Async message: the sender goes on without waiting.',
  msgReturn: 'Return: the answer to an earlier call.',
};
