import type { Doc, EdgeType } from '../core/doc';
import type { Geom } from '../core/geometry';
import type { EndRec, Pt } from '../core/routing';

/* The editor's shared state and DOM references. One diagram is open at a time. */

export const $ = <T extends Element = HTMLElement>(s: string, r: ParentNode = document): T => r.querySelector(s) as T;

export const S = {
  doc: null as Doc | null,
  selN: new Set<string>(),
  selE: new Set<string>(),
  selG: new Set<string>(),
  undo: [] as string[],
  redo: [] as string[],
  edgeMode: 'directed' as Exclude<EdgeType, 'note'>,
  clip: null as string | null,
  pasteN: 0,
  geom: new Map<string, Geom>(),
  ends: new Map<string, EndRec>(),
  edgeRaw: new Map<string, Pt[]>(),
  view: { x: 0, y: 0, k: 1 },
  /** thread diagrams: instance view is on (the open doc is then a derived copy, see instances.ts) */
  inst: false,
  /** thread diagrams: the shared object under the mouse (its folded access arrows are shown) */
  hover: null as string | null,
  /** sequence diagrams: selected participants and rows */
  seqSel: new Set<string>(),
  /** the scenario player: which scenario and which step (null when it is closed) */
  play: null as { id: string; step: number } | null,
  /** thread diagrams: selecting one lane dims what it does not touch */
  focusOn: true,
  /** the start tree as last seen, to notice when a spawn arrow changes it (null: not seen yet) */
  treeKey: null as string | null,
};

/** the open diagram (always set once the app has started) */
export const doc = (): Doc => S.doc!;

export const refs = {} as {
  svg: SVGSVGElement; world: SVGGElement; overlay: SVGGElement; stage: HTMLElement; insp: HTMLElement;
};
export function initRefs(): void {
  refs.svg = $('#svg'); refs.world = $('#world'); refs.overlay = $('#overlay'); refs.stage = $('#stage'); refs.insp = $('#insp');
}

export const clearSel = (): void => { S.selN.clear(); S.selE.clear(); S.selG.clear(); };
export const nodeById = (id: string) => doc().nodes.find(n => n.id === id);
export const edgeById = (id: string) => doc().edges.find(e => e.id === id);
export const groupById = (id: string) => (doc().groups || []).find(g => g.id === id);

let toastTimer = 0;
export function toast(msg: string): void {
  let t = $('.toast');
  if (!t) { t = document.createElement('div'); t.className = 'toast'; t.setAttribute('role', 'status'); document.body.appendChild(t); }
  t.textContent = msg; t.hidden = false; clearTimeout(toastTimer); toastTimer = window.setTimeout(() => { t.hidden = true; }, 2200);
}
