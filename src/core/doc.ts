import type { Scenario, SeqParticipant, SeqRow, TreeBranch, TreeCall, TreeLine, TreeObject } from '../model/types';
import type { ArchIcon } from '../model/types';
import type { Align, Anchor, DiagramGroup, DiagramType, ElementKind, GroupColor, RelationType, Routing, ThreadKind, View } from '../model/types';

/* ------------------------------------------------------------------------------------------------
   The editor's working shape of ONE open diagram. It is the same shape the single-file version
   kept in memory and exported as JSON, so the ported canvas code stays close to the original.
   model/convert.ts turns it into the persisted project model and back.
   ------------------------------------------------------------------------------------------------ */

/** thread diagrams keep their tree in Doc.tree, not in nodes */
export type NodeKind = ElementKind | 'note' | 'state' | 'initial' | 'final';
/** sequence messages are drawn by the sequence view; these names exist for the line-type menu */
export type SeqLineType = 'msgSync' | 'msgAsync' | 'msgReturn';
export type EdgeType = RelationType | 'note' | 'transition' | SeqLineType;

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
  /** the project element a box shows */
  elementId?: string;
  /** class diagrams: the threads this class runs in (worked out from thread diagrams; not stored) */
  tags?: { name: string; color: GroupColor }[];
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
}

/** a tree object with its class's current name */
export type DocObject = TreeObject & { cls: string };
/** a branch with its thread type's current name, kind and colour */
export type DocBranch = TreeBranch & { name: string; kind: ThreadKind; color: GroupColor };
export interface DocTree { objects: DocObject[]; branches: DocBranch[]; calls: TreeCall[]; lines: TreeLine[]; check?: string[] }

export const isNoteEdgeIn = (doc: Doc, e: REdge): boolean =>
  doc.nodes.find(n => n.id === e.from)?.kind === 'note' || doc.nodes.find(n => n.id === e.to)?.kind === 'note';
