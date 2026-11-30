/* ------------------------------------------------------------------------------------------------
   Persisted data model (what goes into browser storage and into .blueprint.json files).

   A project defines its elements and relations ONCE; diagrams only hold views of them
   (positions, sizes, line routing). In Phase 0 every node still has its own element, which is
   exactly how the editor behaves today; "one model, many views" (Phase 5) needs no migration.
   ------------------------------------------------------------------------------------------------ */

export type ClassKind = 'class' | 'interface' | 'abstract' | 'enum' | 'record';
/** Phase 2: the boxes of architecture diagrams. */
export type ArchKind = 'component' | 'container' | 'database' | 'external' | 'person' | 'machine' | 'system' | 'queue';
/** small built-in icons an architecture element can show (inline SVG, no network) */
export type ArchIcon = 'proxy' | 'balancer' | 'firewall' | 'dns' | 'cdn' | 'cache' | 'cloud' | 'server' | 'phone' | 'browser';
export const ARCH_ICON_NAMES: ArchIcon[] = ['proxy', 'balancer', 'firewall', 'dns', 'cdn', 'cache', 'cloud', 'server', 'phone', 'browser'];
/** Element kinds; the thread and state kinds arrive in later phases. */
export type ElementKind = ClassKind | ArchKind;
export type ClassRelationType = 'inherit' | 'realize' | 'assoc' | 'directed' | 'aggr' | 'comp' | 'dep';
/** Phase 2: architecture arrows: solid (calls, connects) and dashed (asynchronous: events, queues). */
export type ArchRelationType = 'flow' | 'async';
export type RelationType = ClassRelationType | ArchRelationType;

/* ---------- thread diagrams ---------- */
/** what runs the code: a platform thread, a virtual thread, the Swing event thread, a thread pool */
export type ThreadKind = 'platform' | 'virtual' | 'edt' | 'pool';
export const THREAD_KINDS: ThreadKind[] = ['platform', 'virtual', 'edt', 'pool'];
/** A thread type, defined once per project: the branches of thread diagrams point at it. */
export interface ThreadType { id: string; name: string; kind: ThreadKind; color: GroupColor }
/* ---------- format 11: thread diagrams as a branching tree ---------- */
/**
 * Time runs left to right. Each thread is a branch (a lane); each call is a box on it, in order.
 * An object (an instance of a class) has a colour, and the threads it starts run inside its
 * lifetime frame. Three kinds of line join the branches: start, hand-off and stop.
 */
/** a ready-made way to keep a shared or foreign call thread-safe; anything else is free text */
export const PROTECTIONS = ['BlockingQueue', 'AtomicBoolean', 'ConcurrentHashMap', 'synchronized', 'volatile', 'immutable', 'confined'] as const;
export interface TreeObject {
  id: string;
  /** the class (a project element) this is an instance of */
  elementId: string;
  /** the instance's name ("Béla"), or empty for the one instance there is */
  name: string;
  /** how many there are, e.g. "1 per client" */
  count?: string;
  /** null: a colour from the fixed palette, by order */
  color?: GroupColor | null;
  /** a helper object: drawn gray */
  helper?: boolean;
  /** the call that creates it ("new"); its frame starts there */
  bornAt?: string | null;
  /** the frame is drawn as one box */
  collapsed?: boolean;
  /** a free frame (format 15): a rectangle the user places and sizes, behind the threads; no thread
      has to run in it. Without it the frame is laid out around the threads that run in the object. */
  box?: { x: number; y: number; w: number; h: number };
}
export interface TreeBranch {
  id: string;
  /** the thread type (stored once per project) */
  threadId: string;
  /** the object whose lifetime frame it runs in */
  objectId?: string | null;
  /** 'end': it ends (with a reason), 'exit': it runs until the app exits, null: not said yet */
  end: 'end' | 'exit' | null;
  reason?: string;
  /** format 12: 'above' puts the thread (and what it starts) over the thread that starts it; below when missing */
  side?: 'above';
}
export interface TreeCall {
  id: string;
  branchId: string;
  objectId: string;
  /** "readLoop()", "take() + write" */
  method: string;
  /** runs here through a callback another object handed over */
  via?: 'callback' | null;
  /** how a shared or foreign call is kept thread-safe (PROTECTIONS or free text) */
  guard?: string[];
  /** moved by hand from where the layout puts it ("Tidy up" clears it) */
  dx?: number; dy?: number;
}
export type TreeLineType = 'start' | 'handoff' | 'stop';
export const TREE_LINES: TreeLineType[] = ['start', 'handoff', 'stop'];
/**
 * start: from a call to the start of a branch ("execute", "submit", "new Thread");
 * handoff: from a call into a call on another branch ("queue", "invokeLater", "signal");
 * stop: from a call to the end of a branch ("cancel(true)", "interrupt()", "close()").
 */
/** fromSide: a hand-off or stop leaves the right side of its box (default: top or bottom, by direction).
    toSide: a hand-off comes into the top or bottom of its target (default: the left side).
    fromAt / toAt: where along that side, 0..1 (default: chosen by the layout). Format 12.
    A start line's fromAt (format 13): where along the bottom (or top) of its box it leaves; default: the middle. */
export interface TreeLine { id: string; type: TreeLineType; from: string; to: string; how?: string;
  fromSide?: 'right'; toSide?: 'top' | 'bottom'; fromAt?: number; toAt?: number }
/** check: points still to check, in words (from Java import); the user ticks them off */
export interface ThreadTree { objects: TreeObject[]; branches: TreeBranch[]; calls: TreeCall[]; lines: TreeLine[]; check?: string[] }

export type DiagramType = 'class' | 'architecture' | 'threads';
export type GroupColor = 'blue' | 'green' | 'amber' | 'violet' | 'gray' | 'lemon' | 'rose' | 'teal';
export type Side = 'top' | 'bottom' | 'left' | 'right';
export type Align = 'left' | 'center' | 'right' | 'justify';
export type Routing = 'ortho' | 'straight';

/** Where an arrow end sits on a box: a side and a fraction along it. null = automatic. */
export interface Anchor { side: Side; t: number }
export interface View { x: number; y: number; k: number }

export interface Element {
  id: string;
  kind: ElementKind;
  name: string;
  attrs: string[];
  methods: string[];
  /** Phase 2: technology label (e.g. "Java 21", "PostgreSQL"). */
  tech?: string | null;
  description?: string | null;
  /** architecture elements: an optional built-in icon */
  icon?: ArchIcon | null;
}

export interface Relation {
  id: string;
  type: RelationType;
  from: string;   // element id
  to: string;     // element id
  label: string;
  fromMult: string;
  toMult: string;
  /** architecture arrows: protocol and port, e.g. "TLS 1.3" and "TCP 9099" */
  protocol?: string;
  port?: string;
}

export interface Folder { id: string; name: string; parentId: string | null }

/** A placed element on a diagram. */
/** z: drawing order on the diagram (nodes and notes share one order, as do edges and note links). */
export interface DiagramNode {
  id: string; elementId: string; x: number; y: number; z?: number; linkTo?: string | null;
}
/**
 * Format 9: a scenario walks through a diagram one step at a time. Each step points at something
 * already drawn (a box, an arrow, a thread call or line) and says in plain words what happens.
 */
export interface ScenarioStep { ref: string; text: string }
export interface Scenario { id: string; name: string; steps: ScenarioStep[] }
/** Notes belong to one diagram only. */
export interface DiagramNote { id: string; text: string; x: number; y: number; z?: number; w?: number; h?: number; align?: Align; linkTo?: string | null }
/** A drawn relation: the relation itself lives in the project, the edge only stores routing. */
export interface DiagramEdge { id: string; relationId: string; z?: number; fromAnchor?: Anchor | null; toAnchor?: Anchor | null }
/** Dashed note link from a note to a node, a group or another note. */
export interface DiagramNoteLink { id: string; from: string; to: string; z?: number; fromAnchor?: Anchor | null; toAnchor?: Anchor | null }
export interface DiagramGroup { id: string; label: string; color: GroupColor; x: number; y: number; w: number; h: number }

export interface Diagram {
  id: string;
  name: string;
  type: DiagramType;
  folderId: string | null;
  updated: number;
  view: View | null;
  settings: { routing: Routing; showGroups: boolean };
  nodes: DiagramNode[];
  notes: DiagramNote[];
  edges: DiagramEdge[];
  noteLinks: DiagramNoteLink[];
  groups: DiagramGroup[];
  /** format 11, thread diagrams: branches, calls, objects and the lines between them */
  tree?: ThreadTree;
  /** format 9: one sentence at the top: what this diagram shows */
  summary?: string;
  /** format 9: the box (or call) a first-time reader should look at first */
  startHere?: string | null;
  /** format 9: walk-throughs, played one step at a time */
  scenarios?: Scenario[];
  /** true while it is the untouched example diagram. */
  sample?: boolean;
}

export interface Project {
  id: string;
  name: string;
  created: number;
  updated: number;
  folders: Folder[];
  elements: Element[];
  relations: Relation[];
  /** thread types, shown as branches on thread diagrams */
  threads: ThreadType[];
  diagrams: Diagram[];
}

export const FILE_FORMAT = 'blueprint-project';
/** 2: architecture elements (component, container, …) and arrows (flow, async).
 *  3: thread types, lanes, steps, shared objects and thread arrows.
 *  4: sequence diagrams (participants, messages, frames) and state diagrams.
 *  5: thread groups.
 *  6: architecture: software system and queue kinds, element icons, protocol and port on arrows.
 *  7: links from notes, lanes, states, thread groups and participants to other diagrams.
 *  8: callback hand-offs and steps reached through a callback.
 *  9: how a spawn starts its thread, collapsed thread groups, a diagram's "what this shows" line,
 *     its "start here" box, scenarios, and a manual lane order.
 * 10: elements that no diagram shows (kept in the project, listed under "Existing…"), and element packages
 *     (packages were removed in 14).
 * 11: thread diagrams as a branching tree (objects, branches, calls, start / hand-off / stop lines,
 *     and a "To check" list); thread types keep only a name, a kind and a colour.
 *     Thread diagrams of older files are not read: such a file gives an error.
 *     Sequence and state diagrams were removed later: they are left out when a file is read.
 * 12: a thread above the thread that starts it; where hand-off and stop lines meet their boxes.
 * 13: where a start line leaves its box.
 * 14: every box and thread object has an element of its own unless the user linked it (Link button);
 *     element packages are gone. Older files are split: a diagram that shared an element gets a copy.
 * 15: a thread object can be a free frame (`box`), placed and sized by hand. */
export const SCHEMA_VERSION = 15;

export const CLASS_KINDS: ClassKind[] = ['class', 'interface', 'abstract', 'enum', 'record'];
export const ARCH_KINDS: ArchKind[] = ['person', 'system', 'external', 'container', 'component', 'database', 'queue', 'machine'];
export const ARCH_RELATIONS: ArchRelationType[] = ['flow', 'async'];
export const isArchKind = (k: string): k is ArchKind => (ARCH_KINDS as string[]).includes(k);

/** One .blueprint.json file always holds exactly one project. */
export interface ProjectFile {
  format: typeof FILE_FORMAT;
  schemaVersion: number;
  savedAt: string;
  app: string;
  project: Project;
}
