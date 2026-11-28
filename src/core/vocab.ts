import type { EdgeType, NodeKind } from './doc';
import type { GroupColor } from '../model/types';

/* The visual vocabulary: every kind of box and line, and what it is called. */

export const KINDS: Record<NodeKind, { label: string; stereo?: string }> = {
  class: { label: 'Class', stereo: '' },
  interface: { label: 'Interface', stereo: 'interface' },
  abstract: { label: 'Abstract', stereo: 'abstract' },
  enum: { label: 'Enum', stereo: 'enumeration' },
  record: { label: 'Record', stereo: 'record' },
  note: { label: 'Note' },
};

export type Marker = 'tri' | 'arrow' | 'diamond' | 'diamondF';
export const ETYPES: Record<EdgeType, { label: string; hint: string; dash: boolean; end?: Marker; start?: Marker }> = {
  inherit: { label: 'Inheritance', hint: 'extends', dash: false, end: 'tri' },
  realize: { label: 'Realization', hint: 'implements', dash: true, end: 'tri' },
  assoc: { label: 'Association', hint: '', dash: false },
  directed: { label: 'Directed association', hint: '→', dash: false, end: 'arrow' },
  aggr: { label: 'Aggregation', hint: 'has-a', dash: false, start: 'diamond' },
  comp: { label: 'Composition', hint: 'owns', dash: false, start: 'diamondF' },
  dep: { label: 'Dependency', hint: 'uses', dash: true, end: 'arrow' },
  note: { label: 'Note link', hint: '', dash: true },
};

export const GCOLORS: GroupColor[] = ['blue', 'green', 'amber', 'violet', 'gray', 'lemon', 'rose', 'teal'];
export const safeColor = (c: string | undefined): GroupColor => (GCOLORS.includes(c as GroupColor) ? (c as GroupColor) : 'blue');

export const ALIGN_ICONS = {
  left: 'M2 3.5h12M2 6.5h8M2 9.5h12M2 12.5h8',
  center: 'M2 3.5h12M4 6.5h8M2 9.5h12M4 12.5h8',
  right: 'M2 3.5h12M6 6.5h8M2 9.5h12M6 12.5h8',
  justify: 'M2 3.5h12M2 6.5h12M2 9.5h12M2 12.5h12',
};

export const esc = (s: unknown): string => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] as string));
export const clamp = (v: number, a: number, b: number): number => Math.max(a, Math.min(b, v));
export const avg = (a: number[]): number => a.reduce((s, v) => s + v, 0) / a.length;
export const baseName = (n: { name?: string }): string => (n.name || '').replace(/<.*$/s, '').trim();
