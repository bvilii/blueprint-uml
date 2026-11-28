import type { Align, Anchor, DiagramGroup, DiagramType, ElementKind, RelationType, Routing, View } from '../model/types';

/* ------------------------------------------------------------------------------------------------
   The editor's working shape of ONE open diagram. It is the same shape the single-file version
   kept in memory and exported as JSON, so the ported canvas code stays close to the original.
   model/convert.ts turns it into the persisted project model and back.
   ------------------------------------------------------------------------------------------------ */

export type NodeKind = ElementKind | 'note';
export type EdgeType = RelationType | 'note';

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
  view?: View | null;
  sample?: boolean;
  updated?: number;
}

export const isNoteEdgeIn = (doc: Doc, e: REdge): boolean =>
  doc.nodes.find(n => n.id === e.from)?.kind === 'note' || doc.nodes.find(n => n.id === e.to)?.kind === 'note';
