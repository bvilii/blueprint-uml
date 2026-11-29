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

/* ---------- Phase 3: thread diagrams ---------- */
/** what runs the code: a platform thread, a virtual thread, the Swing event thread, a thread pool */
export type ThreadKind = 'platform' | 'virtual' | 'edt' | 'pool';
/** how many there are: one per app, one per something (client, connection…), or a pool of N */
export type Multiplicity = 'app' | 'per' | 'pool';
/** A thread type, defined once per project and shown as a lane on thread diagrams. */
export interface ThreadType {
  id: string; name: string; kind: ThreadKind; multiplicity: Multiplicity;
  /** "client" for 1 per client, "8" or "N" for a pool */
  of: string;
  color: GroupColor;
  /** lifecycle: what starts it, and when it ends */
  startedBy: string; endsWhen: string;
}
/** how a shared object is kept thread-safe */
export type Badge = 'immutable' | 'volatile' | 'concurrent' | 'locked' | 'confined';
/** hand-offs between threads */
export type HandoffType = 'spawn' | 'queue' | 'invokeLater' | 'signal' | 'sharedVar' | 'wait' | 'callback';
/** a thread reading or writing a shared object */
export type AccessType = 'reads' | 'writes' | 'readwrite';
export type ThreadLinkType = HandoffType | AccessType | 'transition';
export const THREAD_KINDS: ThreadKind[] = ['platform', 'virtual', 'edt', 'pool'];
export const MULTIPLICITIES: Multiplicity[] = ['app', 'per', 'pool'];
export const BADGES: Badge[] = ['immutable', 'volatile', 'concurrent', 'locked', 'confined'];
export const HANDOFFS: HandoffType[] = ['spawn', 'queue', 'invokeLater', 'signal', 'sharedVar', 'wait', 'callback'];
export const ACCESSES: AccessType[] = ['reads', 'writes', 'readwrite'];
export const THREAD_LINKS: ThreadLinkType[] = [...HANDOFFS, ...ACCESSES, 'transition'];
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
export interface TreeLine { id: string; type: TreeLineType; from: string; to: string; how?: string }
/** check: points still to check, in words (from Java import); the user ticks them off */
export interface ThreadTree { objects: TreeObject[]; branches: TreeBranch[]; calls: TreeCall[]; lines: TreeLine[]; check?: string[] }

/* ---------- Phase 4: sequence and state diagrams ---------- */
/** a participant is a project element (a class, a component…), a thread type, or an outside party with just a name */
export type ParticipantKind = 'element' | 'thread' | 'external';
export interface SeqParticipant { id: string; kind: ParticipantKind; ref: string | null; name: string; linkTo?: string | null }
export type SeqMsgType = 'sync' | 'async' | 'return';
export type FrameKind = 'alt' | 'loop' | 'opt';
/** the rows of a sequence diagram, top to bottom; frames are begin / else / end markers between them */
export type SeqRow =
  | { id: string; kind: 'msg'; type: SeqMsgType; from: string; to: string; label: string }
  | { id: string; kind: 'note'; over: string[]; text: string }
  | { id: string; kind: 'begin'; frame: FrameKind; guard: string }
  | { id: string; kind: 'else'; guard: string }
  | { id: string; kind: 'end' };
export const SEQ_MSG_TYPES: SeqMsgType[] = ['sync', 'async', 'return'];
export const FRAME_KINDS: FrameKind[] = ['alt', 'loop', 'opt'];
/** a state of a lifecycle, or its start / end point */
export interface DiagramState { id: string; kind: 'state' | 'initial' | 'final'; name: string; x: number; y: number; z?: number; linkTo?: string | null }

/** the two example instances a "1 per X" or pool lane shows in instance view */
export const INSTANCES = ['A', 'B'] as const;
export type DiagramType = 'class' | 'architecture' | 'threads' | 'sequence' | 'state';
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
  /** Phase 3: thread lanes this class runs in. */
  threadIds?: string[];
  /** format 10: a package (or namespace) that tells two elements of the same name apart */
  package?: string;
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
  /** thread diagrams: a step (code that runs in a lane) or a shared object */
  role?: 'step' | 'shared';
  /** the method of a step ("run()") or the field / instance of a shared object ("messageQueue") */
  member?: string;
  /** a step's lane */
  laneId?: string | null;
  /** a step reached through a callback another lane handed over (it runs on this lane's thread) */
  via?: 'callback' | null;
  /** a shared object's thread-safety */
  badge?: Badge | null;
  /** a shared object that each instance of this lane has its own copy of (e.g. each writer's queue) */
  owner?: string | null;
  /** a shared object whose access arrows are folded into a "used by" list */
  collapsed?: boolean;
}
/**
 * Phase 3.1: a thread group on a thread diagram, e.g. "client connection · 1 per client" holding the
 * reader and writer lanes. What sits inside it (lanes, steps, shared objects) belongs to one instance
 * of the group; the group's multiplicity replaces the lanes' own. `instances` names the two examples
 * shown in instance view (stored arrows keep using ~A / ~B).
 */
export interface DiagramThreadGroup {
  id: string; name: string; multiplicity: Multiplicity; of: string; color: GroupColor;
  instances: [string, string]; x: number; y: number; w: number; h: number; z?: number; linkTo?: string | null;
  /** format 9: drawn as one box; arrows to what is inside attach to it */
  collapsed?: boolean;
}
/** A lane: one thread type placed on a thread diagram. */
export interface DiagramLane { id: string; threadId: string; x: number; y: number; w: number; h: number; z?: number; linkTo?: string | null }
/** A hand-off or an access arrow on a thread diagram. Instance arrows join example instances ("id~A"). */
export interface DiagramLink {
  id: string; type: ThreadLinkType; from: string; to: string; label: string; z?: number;
  instance?: boolean; fromAnchor?: Anchor | null; toAnchor?: Anchor | null;
  /** format 9, spawn arrows: how the thread is started (a SPAWN_HOWS key or free text), and which executor */
  how?: string; executor?: string;
}
/** how a spawn arrow starts its thread; anything else is free text */
export const SPAWN_HOWS = ['thread', 'virtual', 'startVirtual', 'submit', 'execute'] as const;
export type SpawnHow = (typeof SPAWN_HOWS)[number];
/**
 * Format 9: a scenario walks through a diagram one step at a time. Each step points at something
 * already drawn (a box, an arrow, a sequence message or participant) and says in plain words what happens.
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
  /** Phase 3: thread lanes and the arrows between lanes, steps and shared objects. */
  lanes: DiagramLane[];
  /** Phase 3.1: thread groups (lanes and objects belong to the group they sit in) */
  tgroups: DiagramThreadGroup[];
  links: DiagramLink[];
  /** Phase 4: sequence diagrams (participants and rows) and state diagrams (states; transitions are links) */
  participants: SeqParticipant[];
  messages: SeqRow[];
  states: DiagramState[];
  /** reserved */
  frames: unknown[];
  /** format 11, thread diagrams: branches, calls, objects and the lines between them */
  tree?: ThreadTree;
  /** format 9: one sentence at the top: what this diagram shows */
  summary?: string;
  /** format 9: the box (or participant) a first-time reader should look at first */
  startHere?: string | null;
  /** format 9: walk-throughs, played one step at a time */
  scenarios?: Scenario[];
  /** format 9, thread diagrams: lanes stay in the order the user dragged them to, instead of following who starts whom */
  laneOrder?: 'manual';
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
  /** Phase 3: thread types, shown as lanes on thread diagrams. */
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
 * 10: elements that no diagram shows (kept in the project, listed under "Existing…"), and element packages.
 * 11: thread diagrams as a branching tree (objects, branches, calls, start / hand-off / stop lines).
 *     Thread diagrams of older files are not read: such a file gives an error. */
export const SCHEMA_VERSION = 11;

export const CLASS_KINDS: ClassKind[] = ['class', 'interface', 'abstract', 'enum', 'record'];
export const ARCH_KINDS: ArchKind[] = ['person', 'system', 'external', 'container', 'component', 'database', 'queue', 'machine'];
export const CLASS_RELATIONS: ClassRelationType[] = ['inherit', 'realize', 'assoc', 'directed', 'aggr', 'comp', 'dep'];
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
