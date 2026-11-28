/* ------------------------------------------------------------------------------------------------
   Persisted data model (what goes into browser storage and into .blueprint.json files).

   A project defines its elements and relations ONCE; diagrams only hold views of them
   (positions, sizes, line routing). In Phase 0 every node still has its own element, which is
   exactly how the editor behaves today; "one model, many views" (Phase 5) needs no migration.
   ------------------------------------------------------------------------------------------------ */

export type ClassKind = 'class' | 'interface' | 'abstract' | 'enum' | 'record';
/** Phase 2: the boxes of architecture diagrams. */
export type ArchKind = 'component' | 'container' | 'database' | 'external' | 'person' | 'machine';
/** Element kinds; the thread and state kinds arrive in later phases. */
export type ElementKind = ClassKind | ArchKind;
export type ClassRelationType = 'inherit' | 'realize' | 'assoc' | 'directed' | 'aggr' | 'comp' | 'dep';
/** Phase 2: architecture arrows: solid (calls, connects) and dashed (asynchronous: events, queues). */
export type ArchRelationType = 'flow' | 'async';
export type RelationType = ClassRelationType | ArchRelationType;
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
  /** Phase 3: thread lanes this class runs in. */
  threadIds?: string[];
}

export interface Relation {
  id: string;
  type: RelationType;
  from: string;   // element id
  to: string;     // element id
  label: string;
  fromMult: string;
  toMult: string;
}

export interface Folder { id: string; name: string; parentId: string | null }

/** A placed element on a diagram. */
/** z: drawing order on the diagram (nodes and notes share one order, as do edges and note links). */
export interface DiagramNode { id: string; elementId: string; x: number; y: number; z?: number; linkTo?: string | null }
/** Notes belong to one diagram only. */
export interface DiagramNote { id: string; text: string; x: number; y: number; z?: number; w?: number; h?: number; align?: Align }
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
  /** Reserved for Phases 3–4 (thread lanes, sequence messages, alt/loop/opt frames). */
  lanes: unknown[];
  messages: unknown[];
  frames: unknown[];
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
  /** Reserved for Phase 3 thread definitions. */
  threads: unknown[];
  diagrams: Diagram[];
}

export const FILE_FORMAT = 'blueprint-project';
/** 2: architecture elements (component, container, …) and arrows (flow, async). */
export const SCHEMA_VERSION = 2;

export const CLASS_KINDS: ClassKind[] = ['class', 'interface', 'abstract', 'enum', 'record'];
export const ARCH_KINDS: ArchKind[] = ['component', 'container', 'database', 'external', 'person', 'machine'];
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
