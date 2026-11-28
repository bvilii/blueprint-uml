import type { EdgeType } from './doc';

/* ------------------------------------------------------------------------------------------------
   Plain-language help: one sentence for each hand-off type, thread-safety badge and lane kind.
   Shown when the mouse rests on them (on the canvas, in the legend and in the inspector).
   ------------------------------------------------------------------------------------------------ */

export const EDGE_HELP: Partial<Record<EdgeType, string>> = {
  spawn: 'Spawn: this code starts a new thread, which then runs on its own.',
  queue: 'Queue: one thread puts work into a queue, another takes it out and handles it later.',
  invokeLater: 'invokeLater: asks the Swing event thread to run this code soon; the caller does not wait.',
  signal: 'Signal: one thread tells another to stop or wake up, for example interrupt() or closing a socket.',
  sharedVar: 'Shared variable: one thread writes a value another thread reads; it must be volatile or guarded.',
  wait: 'Wait: this thread stops until the other one has finished (join, Future.get).',
  callback: 'Callback: the code runs on the thread that calls it, not on the thread of the object it belongs to.',
  reads: 'Reads: this thread reads the shared object; the arrow shows the data coming out of it.',
  writes: 'Writes: this thread changes the shared object.',
  readwrite: 'Reads and writes: this thread both reads and changes the shared object.',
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

export const BADGE_HELP_TEXT: Record<string, string> = {
  immutable: 'Immutable: it never changes after it is built, so any thread can read it safely.',
  volatile: 'Volatile: every thread sees the latest value written; fine for a flag, not for check-then-act.',
  concurrent: 'Concurrent collection: made for many threads at once, like ConcurrentHashMap or BlockingQueue.',
  locked: 'Synchronized / locked: only one thread at a time may use it.',
  confined: 'Confined: only one thread ever uses it, so it needs no locking.',
  none: 'No badge yet: say how it is kept safe once a second thread uses it.',
  warn: 'No thread-safety: several threads use this, but nothing says how it is kept safe.',
};

export const KIND_HELP: Record<string, string> = {
  platform: 'platform: a normal operating-system thread; each one is costly, so keep their number small.',
  virtual: 'virtual: a cheap thread managed by Java; you can have thousands.',
  edt: 'Swing EDT: the one thread that draws the window and handles clicks; keep its work short.',
  pool: 'pool: a fixed set of threads that take turns running the tasks handed to them.',
};
export const COUNT_HELP: Record<string, string> = {
  app: '1 per app: there is exactly one of these while the program runs.',
  per: '1 per …: one of these for each client, connection or request.',
  pool: 'pool of N: N threads share the work.',
};

/** a lane's header line ("virtual · 1 per client"), explained */
export const laneHelp = (kind?: string, multi?: string, inGroup?: boolean): string =>
  [KIND_HELP[kind || 'platform'], inGroup ? 'How many: set by its thread group.' : COUNT_HELP[multi || 'app']].filter(Boolean).join(' ');
