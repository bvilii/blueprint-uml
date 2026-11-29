import type { Scenario, SeqParticipant, SeqRow, TreeBranch, TreeCall, TreeLine, TreeObject } from '../model/types';
import type { ArchIcon } from '../model/types';
import type { Align, Anchor, Badge, DiagramGroup, DiagramType, ElementKind, GroupColor, Multiplicity, RelationType, Routing, ThreadKind, ThreadLinkType, View } from '../model/types';

/* ------------------------------------------------------------------------------------------------
   The editor's working shape of ONE open diagram. It is the same shape the single-file version
   kept in memory and exported as JSON, so the ported canvas code stays close to the original.
   model/convert.ts turns it into the persisted project model and back.
   ------------------------------------------------------------------------------------------------ */

/** lane, step and shared are the parts of thread diagrams (Phase 3) */
export type NodeKind = ElementKind | 'note' | 'lane' | 'step' | 'shared' | 'state' | 'initial' | 'final' | 'tgroup';
/** sequence messages are drawn by the sequence view; these names exist for the line-type menu */
export type SeqLineType = 'msgSync' | 'msgAsync' | 'msgReturn';
export type EdgeType = RelationType | 'note' | ThreadLinkType | SeqLineType;

export interface RNode {
  id: string;
  kind: NodeKind;
  x: number;
  y: number;
  name?: string;
  attrs?: string[];
  methods?: string[];
  /** architecture boxes: technology label (e.g. "Java 21", "PostgreSQL 16") and an optional description */
  tech?: string;
  description?: string;
  icon?: ArchIcon | null;
  /** lanes: the thread type they show (its fields are edited here and stored once per project) */
  threadId?: string;
  tkind?: ThreadKind;
  multi?: Multiplicity;
  of?: string;
  color?: GroupColor;
  startedBy?: string;
  endsWhen?: string;
  /** steps and shared objects: the project element they belong to, and the method / field */
  elementId?: string;
  member?: string;
  /** steps: the lane they sit in (kept up to date while drawing) */
  lane?: string | null;
  /** steps: reached through a callback handed over by another lane */
  via?: 'callback' | null;
  /** shared objects: thread-safety, and the lane each of whose instances has its own copy */
  badge?: Badge | null;
  owner?: string | null;
  /** shared objects: access arrows folded into a "used by" list (shown on hover or selection); thread groups: drawn as one box */
  collapsed?: boolean;
  /** thread groups: the names of the two example instances (instance view) */
  instances?: [string, string];
  /** lanes, steps, shared objects and notes: the thread group they sit in (kept up to date while drawing) */
  tgroup?: string | null;
  /** class diagrams: the threads this class runs in (worked out from thread diagrams; not stored) */
  tags?: { name: string; color: GroupColor }[];
  /** instance view only: which example instance this copy is, and the id it is a copy of */
  inst?: 'A' | 'B';
  base?: string;
  /** format 10: the element's package, which tells it apart from another of the same name */
  package?: string;
  /** Phase 5: a diagram this box opens (click its link badge) */
  linkTo?: string | null;
  /** notes only */
  text?: string;
  w?: number;
  h?: number;
  align?: Align;
}

export interface REdge {
  id: string;
  type: EdgeType;
  from: string;
  to: string;
  label?: string;
  fromMult?: string;
  toMult?: string;
  /** class and architecture arrows: the project relation this arrow shows (shared by every diagram that shows it) */
  relationId?: string;
  /** architecture arrows: protocol and port */
  protocol?: string;
  port?: string;
  fromAnchor?: Anchor | null;
  toAnchor?: Anchor | null;
  /** thread diagrams: an arrow between example instances (drawn in instance view) */
  instance?: boolean;
  /** instance view only: a copy of a type-view arrow, not stored */
  derived?: boolean;
  /** spawn arrows: how the thread is started (see SPAWN_HOWS, or free text) and which executor */
  how?: string;
  executor?: string;
  /** a collapsed group's view only: how many arrows this one stands for (not stored) */
  count?: number;
}

export type RGroup = DiagramGroup;

export interface Doc {
  id: string;
  name: string;
  nodes: RNode[];
  edges: REdge[];
  groups: RGroup[];
  routing: Routing;
  /** the diagram's type (kept on the diagram record; here so the editor can adapt its tools) */
  type?: DiagramType;
  hideGroups?: boolean;
  /** sequence diagrams: participants (with their names and colours resolved) and rows */
  seq?: { participants: (SeqParticipant & { color?: GroupColor | null; sub?: string })[]; rows: SeqRow[] };
  view?: View | null;
  sample?: boolean;
  updated?: number;
  /** what this diagram shows, in one sentence */
  summary?: string;
  /** the box or participant to look at first */
  startHere?: string | null;
  scenarios?: Scenario[];
  /** thread diagrams (format 11): the tree, with class and thread names resolved */
  tree?: DocTree;
  /** thread diagrams: the lanes keep the user's order */
  laneOrder?: 'manual';
}

/** a tree object with its class's current name */
export type DocObject = TreeObject & { cls: string };
/** a branch with its thread type's current name, kind and colour */
export type DocBranch = TreeBranch & { name: string; kind: ThreadKind; color: GroupColor };
export interface DocTree { objects: DocObject[]; branches: DocBranch[]; calls: TreeCall[]; lines: TreeLine[]; check?: string[] }

export const isNoteEdgeIn = (doc: Doc, e: REdge): boolean =>
  doc.nodes.find(n => n.id === e.from)?.kind === 'note' || doc.nodes.find(n => n.id === e.to)?.kind === 'note';
