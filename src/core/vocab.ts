import type { EdgeType, NodeKind } from './doc';
import type { ArchKind, DiagramType, GroupColor } from '../model/types';

/* The visual vocabulary: every kind of box and line, and what it is called. */

export const KINDS: Record<NodeKind, { label: string; stereo?: string }> = {
  class: { label: 'Class', stereo: '' },
  interface: { label: 'Interface', stereo: 'interface' },
  abstract: { label: 'Abstract', stereo: 'abstract' },
  enum: { label: 'Enum', stereo: 'enumeration' },
  record: { label: 'Record', stereo: 'record' },
  note: { label: 'Note' },
  component: { label: 'Component' },
  container: { label: 'Container / service' },
  database: { label: 'Database / storage' },
  external: { label: 'External system' },
  person: { label: 'Person' },
  machine: { label: 'Network node' },
  system: { label: 'Software system' },
  queue: { label: 'Queue / broker' },
  lane: { label: 'Lane' },
  step: { label: 'Step' },
  shared: { label: 'Shared object' },
  tgroup: { label: 'Thread group' },
  state: { label: 'State' },
  initial: { label: 'Start' },
  final: { label: 'End' },
};

/**
 * Architecture boxes: what each one means (shown in the legend and on hover), and its colour.
 * The colours reuse the theme's kind colours, so they work in light and dark and in exports.
 */
export const ARCH: Record<ArchKind, { meaning: string; color: string; fill: string; short: string }> = {
  component: { meaning: 'a part of your software: a module, service or library', color: 'k-class', fill: 'kb-class', short: 'component' },
  container: { meaning: 'something that runs on its own: an app, a Docker container, a process', color: 'k-record', fill: 'kb-record', short: 'container' },
  database: { meaning: 'stored data: a database, a schema, a file store', color: 'k-interface', fill: 'kb-interface', short: 'database' },
  external: { meaning: 'a system you do not build or run yourself', color: 'gt-gray', fill: 'gb-gray', short: 'external' },
  person: { meaning: 'a user or role that uses the system', color: 'k-enum', fill: 'kb-enum', short: 'person' },
  machine: { meaning: 'a node on the network: a server, a VM, a router, a firewall, a device', color: 'k-abstract', fill: 'kb-abstract', short: 'node' },
  system: { meaning: 'a whole system of yours, seen from outside (zoomed out)', color: 'gt-blue', fill: 'gb-blue', short: 'system' },
  queue: { meaning: 'messages waiting to be handled: a queue, a broker, a topic', color: 'gt-rose', fill: 'gb-rose', short: 'queue' },
};

export type Marker = 'tri' | 'triF' | 'arrow' | 'diamond' | 'diamondF' | 'dot';
export interface LineStyle {
  label: string; hint: string; dash: boolean; end?: Marker; start?: Marker;
  /** thread arrows: their own dash pattern, an icon in the middle (path in a 12×12 box around 0,0), access arrows are lighter */
  pattern?: string; icon?: string; access?: boolean;
}
export const ETYPES: Record<EdgeType, LineStyle> = {
  inherit: { label: 'Inheritance', hint: 'extends', dash: false, end: 'tri' },
  realize: { label: 'Realization', hint: 'implements', dash: true, end: 'tri' },
  assoc: { label: 'Association', hint: '', dash: false },
  directed: { label: 'Directed association', hint: '→', dash: false, end: 'arrow' },
  aggr: { label: 'Aggregation', hint: 'has-a', dash: false, start: 'diamond' },
  comp: { label: 'Composition', hint: 'owns', dash: false, start: 'diamondF' },
  dep: { label: 'Dependency', hint: 'uses', dash: true, end: 'arrow' },
  note: { label: 'Note link', hint: '', dash: true },
  flow: { label: 'Arrow', hint: 'calls, connects', dash: false, end: 'arrow' },
  async: { label: 'Dashed arrow', hint: 'async, events', dash: true, end: 'arrow' },
  // thread diagrams: hand-offs, each with its own pattern and icon
  spawn: { label: 'Spawn', hint: 'start / submit', dash: false, end: 'arrow', icon: 'M-3.5,0H3.5M0,-3.5V3.5' },
  queue: { label: 'Queue', hint: 'put / take', dash: false, end: 'triF', icon: 'M-4,-3H4M-4,0H4M-4,3H4' },
  invokeLater: { label: 'invokeLater', hint: 'to the Swing EDT', dash: true, end: 'arrow', pattern: '9 3 2 3', icon: 'M0,-4A4,4 0 1 1 -4,0M0,-1.8V0L1.6,1.2' },
  signal: { label: 'Signal', hint: 'interrupt, close', dash: true, end: 'arrow', pattern: '2 3', icon: 'M1,-4.5L-2.5,0.5H1L-1,4.5L2.5,-0.5H-1Z' },
  sharedVar: { label: 'Shared variable', hint: 'volatile', dash: true, end: 'arrow', pattern: '12 4', icon: 'M-3.5,-3.5L0,3.5L3.5,-3.5' },
  wait: { label: 'Wait', hint: 'join, Future.get', dash: true, end: 'arrow', pattern: '5 4', icon: 'M-3,-4H3L-3,4H3Z' },
  // a Runnable / Consumer / method reference handed to another lane, which calls it on its own thread
  callback: { label: 'Callback', hint: 'this::method, Runnable', dash: false, start: 'dot', end: 'arrow', icon: 'M-1.5,3.2A3.6,3.6 0 1 0 -3.4,-1.2M-3.4,-1.2L-4.6,-4.2M-3.4,-1.2L-0.4,-1.6' },
  // thread diagrams: a lane using a shared object; the arrowhead points the way the data goes
  reads: { label: 'Reads', hint: 'object → thread', dash: false, start: 'arrow', access: true },
  writes: { label: 'Writes', hint: 'thread → object', dash: false, end: 'arrow', access: true },
  readwrite: { label: 'Reads and writes', hint: 'both ways', dash: false, start: 'arrow', end: 'arrow', access: true },
  // state diagrams
  transition: { label: 'Transition', hint: 'event / condition', dash: false, end: 'triF' },
  // sequence diagrams (drawn by the sequence view; listed for the line-type menu)
  msgSync: { label: 'Call', hint: 'waits for the answer', dash: false, end: 'triF' },
  msgAsync: { label: 'Async message', hint: 'does not wait', dash: false, end: 'arrow' },
  msgReturn: { label: 'Return', hint: 'the answer', dash: true, end: 'arrow' },
};

/** the line types each diagram type offers (note links are made by connecting a note) */
export const EDGE_TYPES_FOR: Record<DiagramType, Exclude<EdgeType, 'note'>[]> = {
  class: ['inherit', 'realize', 'assoc', 'directed', 'aggr', 'comp', 'dep'],
  architecture: ['flow', 'async'],
  threads: ['spawn', 'queue', 'invokeLater', 'signal', 'sharedVar', 'wait', 'callback', 'reads', 'writes', 'readwrite'],
  sequence: ['msgSync', 'msgAsync', 'msgReturn'], state: ['transition'],
};
/** the boxes each diagram type offers (notes fit every type) */
export const NODE_KINDS_FOR: Record<DiagramType, NodeKind[]> = {
  class: ['class', 'interface', 'abstract', 'enum', 'record', 'note'],
  architecture: ['component', 'container', 'database', 'external', 'person', 'machine', 'system', 'queue', 'note'],
  threads: ['tgroup', 'lane', 'step', 'shared', 'note'], sequence: ['note'], state: ['state', 'initial', 'final', 'note'],
};

export const GCOLORS: GroupColor[] = ['blue', 'green', 'amber', 'violet', 'gray', 'lemon', 'rose', 'teal'];
export const safeColor = (c: string | undefined): GroupColor => (GCOLORS.includes(c as GroupColor) ? (c as GroupColor) : 'blue');

export const ALIGN_ICONS = {
  left: 'M2 3.5h12M2 6.5h8M2 9.5h12M2 12.5h8',
  center: 'M2 3.5h12M4 6.5h8M2 9.5h12M4 12.5h8',
  right: 'M2 3.5h12M6 6.5h8M2 9.5h12M6 12.5h8',
  justify: 'M2 3.5h12M2 6.5h12M2 9.5h12M2 12.5h12',
};

/** an architecture arrow's text: its label, then protocol and port ("connects (TLS 1.3 · TCP 9099)") */
export const arrowText = (e: { label?: string; protocol?: string; port?: string }): string => {
  const tech = [e.protocol, e.port].map(x => (x || '').trim()).filter(Boolean).join(' · ');
  const label = (e.label || '').trim();
  return label && tech ? `${label} (${tech})` : label || tech;
};

export const esc = (s: unknown): string => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] as string));
export const clamp = (v: number, a: number, b: number): number => Math.max(a, Math.min(b, v));
export const avg = (a: number[]): number => a.reduce((s, v) => s + v, 0) / a.length;
export const baseName = (n: { name?: string }): string => (n.name || '').replace(/<.*$/s, '').trim();
