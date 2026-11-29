import type { Doc, REdge, RGroup, RNode } from './doc';
import { CP, DB_RY, GTAB, LH, PX, VIS_CLASS, contentBox, sharedZone, visibleGroups, type Geom, type MemberLine } from './geometry';
import { SEQ, layoutSeq, type SeqLayout } from './sequence';
import { ARCH_KINDS, isArchKind } from '../model/types';
import { F_BADGE, F_GLABEL, F_NOTE, tw } from './measure';
import { routeThreads, type Route } from './threadRoute';
import { computeEnds, edgePoints, MARK_LEN, unit, type EndRec, type Pt } from './routing';
import { ARCH, ETYPES, GCOLORS, arrowText, esc, safeColor } from './vocab';
import { ELEMENT_ICONS } from './elementIcons';
import { spawnText } from './threadView';
import { barEdgeIds, threadBars, type ThreadBars } from './forkBars';
import { BADGE_HELP_TEXT, EDGE_HELP, laneHelp } from './help';
import { TREE_CSS, renderTree, treeLegend } from './renderTree';
import { FOLD_CALL, layoutTree, type TreeGeom } from './threadTreeLayout';
import type { DocTree } from './doc';

/** numbers going into attributes: a real number, printed exactly as before */
const nm = (v: unknown): number => { const n = Number(v); return Number.isFinite(n) ? n : 0; };

/* ------------------------------------------------------------------------------------------------
   SVG markup for a diagram, ported unchanged so the new app draws exactly what the old one drew.
   The same function draws the interactive canvas (handles, ports, hit areas) and exports.
   ------------------------------------------------------------------------------------------------ */

const groupCss = GCOLORS.map(c => `.ng-${c} .nt-box{stroke:var(--gt-${c});stroke-width:1.6}.ng-${c} .nt-fold{fill:var(--gt-${c});opacity:.45}.eg-${c} .ed-line{stroke:var(--gt-${c})}`).join('\n');
const archCss = ARCH_KINDS.map(k => `.k-${k} .ak-shape{fill:var(--${ARCH[k].fill});stroke:var(--${ARCH[k].color})}.k-${k} .ak-k{fill:var(--${ARCH[k].color})}`).join('\n');
const laneCss = GCOLORS.map(c => `.lc-${c} .ln-body{fill:var(--gb-${c});stroke:var(--gs-${c})}.lc-${c} .ln-head{stroke:var(--gs-${c})}.lc-${c} .ln-stripe,.lc-${c} .st-bar{fill:var(--gt-${c})}.lc-${c} .ln-card{fill:var(--gb-${c});stroke:var(--gs-${c})}.tg-${c}{fill:var(--gt-${c})}`).join('\n');
const groupFrameCss = GCOLORS.map(c => `.gc-${c} .gr-box,.gc-${c} .gr-tab{fill:var(--gb-${c});stroke:var(--gs-${c})}.gc-${c} .gr-label{fill:var(--gt-${c})}`).join('\n');

/** styles of everything drawn on the canvas; exports embed them with the theme colours filled in */
export const SVG_CSS = `
.nd-box{fill:var(--node);stroke:var(--node-stroke);stroke-width:1}
.k-class .nd-head{fill:var(--kb-class)}.k-abstract .nd-head{fill:var(--kb-abstract)}.k-interface .nd-head{fill:var(--kb-interface)}.k-enum .nd-head{fill:var(--kb-enum)}.k-record .nd-head{fill:var(--kb-record)}
.k-class .nd-stereo{fill:var(--k-class)}.k-abstract .nd-stereo{fill:var(--k-abstract)}.k-interface .nd-stereo{fill:var(--k-interface)}.k-enum .nd-stereo{fill:var(--k-enum)}.k-record .nd-stereo{fill:var(--k-record)}
.nd-div{stroke:var(--node-stroke);stroke-width:1}
.nd-stereo{font:400 11px var(--f-ui)}
.nd-pkg{font:400 11px var(--f-ui);fill:var(--muted)}
.nd-name{font:600 14px var(--f-ui);fill:var(--ink)}
.it{font-style:italic}
.nd-mem{font:400 12.5px var(--f-mono);fill:var(--ink)}
.ul{text-decoration:underline}
.vis{font-weight:500}
.v-p{fill:var(--v-pub)}.v-m{fill:var(--v-priv)}.v-h{fill:var(--v-prot)}.v-t{fill:var(--v-pkg)}
.nt-box{fill:var(--note);stroke:var(--note-stroke);stroke-width:1}
.nt-fold{fill:var(--note-stroke);opacity:.55}
${groupCss}
.nt-text{font:400 13px var(--f-ui);fill:var(--note-ink)}
.gr-box,.gr-tab{stroke-width:1.2}
.gr-label{font:600 12px var(--f-ui)}
${groupFrameCss}
.ak-shape{stroke-width:1.4}
${archCss}
.ak-face{fill:var(--k-abstract);fill-opacity:.22;stroke:var(--k-abstract);stroke-width:1.4;stroke-linejoin:round}
.ak-glyph{fill:var(--node);stroke:var(--k-class);stroke-width:1.1}
.ak-kind{font:400 11px var(--f-mono);fill:var(--muted)}
.ak-icon path,.ak-icon rect,.ak-icon circle{stroke:currentColor}
${ARCH_KINDS.map(k => `.k-${k} .ak-icon{color:var(--${ARCH[k].color})}`).join('')}
.ak-desc{font:400 12.5px var(--f-ui);fill:var(--ink);fill-opacity:.82}
${laneCss}
.ln-body{stroke-width:1.2;fill-opacity:.55}
.tg-body{fill:none;stroke:var(--muted);stroke-width:1.4;stroke-dasharray:8 5}
.tg-head{fill:var(--panel-2);stroke:var(--muted);stroke-width:1.2}
.tg-name{font:600 13.5px var(--f-ui);fill:var(--ink)}
.ln-head{fill:var(--node);stroke-width:1.2}
.ln-card{stroke-width:1.2}
.ln-name{font:600 14px var(--f-ui);fill:var(--ink)}
.ln-info{font:400 11px var(--f-mono);fill:var(--muted)}
.ln-life{font:400 11.5px var(--f-ui);fill:var(--muted)}
.st-box{fill:var(--node);stroke:var(--node-stroke);stroke-width:1}
.st-cls{font:400 11px var(--f-mono);fill:var(--muted)}
.st-m{font:600 12.5px var(--f-mono);fill:var(--ink)}
.sh-box{fill:var(--node);stroke:var(--ink);stroke-width:1.4}
.sh-name{font:600 13px var(--f-ui);fill:var(--ink)}
.sh-mem{font:400 11px var(--f-mono);fill:var(--muted)}
.sh-owner{font:500 10.5px var(--f-ui);fill:var(--muted)}
.sh-used{font:500 10.5px var(--f-ui);fill:var(--accent)}
.bd{font:500 10.5px var(--f-ui)}
.bd-safe .bd-chip{fill:var(--kb-interface);stroke:var(--k-interface)}.bd-safe .bd{fill:var(--k-interface)}
.bd-confined .bd-chip{fill:var(--gb-gray);stroke:var(--gs-gray)}.bd-confined .bd{fill:var(--gt-gray)}
.bd-none .bd-chip{fill:none;stroke:var(--node-stroke);stroke-dasharray:3 2}.bd-none .bd{fill:var(--muted)}
.bd-warn .bd-chip{fill:var(--gb-rose);stroke:var(--danger)}.bd-warn .bd{fill:var(--danger)}.bd-warn .bd-icon{fill:var(--danger)}
.bd-chip{stroke-width:1}
.sz-box{fill:none;stroke:var(--muted);stroke-width:1.2;stroke-dasharray:5 4;stroke-opacity:.7}
.sz-label{font:600 11px var(--f-ui);fill:var(--muted);letter-spacing:.06em}
.ed-icon circle{fill:var(--bg);stroke:var(--edge);stroke-width:1.2}
.ed-icon path{fill:none;stroke:var(--edge);stroke-width:1.3;stroke-linecap:round;stroke-linejoin:round}
.ed-icon path.f{fill:var(--edge);stroke:none}
.ed.acc .ed-line,.ed.acc .ed-open{stroke:var(--muted);stroke-width:1.2}
.ed.inst .ed-line,.ed.inst .ed-open,.ed.inst .ed-icon circle,.ed.inst .ed-icon path{stroke:var(--accent)}
.ed.inst .ed-solid,.ed.inst .ed-icon path.f{fill:var(--accent);stroke:var(--accent)}
.ed.derived{opacity:.55}
.sq-head{fill:var(--node);stroke:var(--node-stroke);stroke-width:1.2}
.sq-ext .sq-head{fill:var(--gb-gray);stroke:var(--gs-gray)}
.sq-life{stroke:var(--node-stroke);stroke-width:1.2;stroke-dasharray:5 4}
.sq-act{fill:var(--node);stroke:var(--node-stroke);stroke-width:1.1}
.sq-name{font:600 14px var(--f-ui);fill:var(--ink)}
.sq-sub{font:400 11px var(--f-mono);fill:var(--muted)}
.sq-frame{fill:none;stroke:var(--muted);stroke-width:1.2}
.sq-tab{fill:var(--panel-2);stroke:var(--muted);stroke-width:1.2}
.sq-fk{font:600 11.5px var(--f-mono);fill:var(--ink)}
.sq-guard{font:500 12px var(--f-ui);fill:var(--muted);paint-order:stroke;stroke:var(--bg);stroke-width:4px;stroke-linejoin:round}
.sq-else{stroke:var(--muted);stroke-width:1.1;stroke-dasharray:6 4}
.sq-hit{fill:none;stroke:transparent;stroke-width:14;cursor:pointer}
.sq-lhit{fill:transparent;cursor:crosshair}
.sq .sel .sq-head,.sq .sel .nt-box{stroke:var(--accent);stroke-width:2}
.sq .sel .ed-line,.sq .sel .sq-frame{stroke:var(--accent)}
.sq .sel .ed-solid{fill:var(--accent);stroke:var(--accent)}
.sq .sel .ed-open{stroke:var(--accent)}
.nd-link{cursor:pointer}.nd-link circle{fill:var(--accent);stroke:var(--panel);stroke-width:2}.nd-link path{fill:none;stroke:var(--accent-ink);stroke-width:1.8;stroke-linecap:round}
.nd-link:hover circle{filter:brightness(1.1)}
.nd-goto{cursor:pointer}.nd-goto rect{fill:var(--panel);stroke:var(--line);stroke-width:1}.nd-goto text{font:500 10.5px var(--f-ui);fill:var(--muted)}.nd-goto path{fill:none;stroke:var(--muted);stroke-width:1.4;stroke-linecap:round;stroke-linejoin:round}
.nd-goto:hover rect,.sel .nd-goto rect{stroke:var(--accent)}.nd-goto:hover text,.sel .nd-goto text{fill:var(--ink)}
.nd-shared rect{fill:none;stroke:var(--muted);stroke-width:1.1;opacity:.75}
.nd-dup path{fill:var(--warn,#d98b00);stroke:none}.nd-dup text{font:700 8px var(--f-ui);fill:#fff}
.st-shape{fill:var(--kb-record);stroke:var(--k-record);stroke-width:1.4}
.st-name{font:600 13.5px var(--f-ui);fill:var(--ink)}
.st-dot{fill:var(--ink)}
.st-ring{fill:none;stroke:var(--ink);stroke-width:1.6}
.ed-line{fill:none;stroke:var(--edge);stroke-width:1.4;stroke-linejoin:round}
.dash{stroke-dasharray:6 4}
.ed-hollow{fill:var(--node);stroke:var(--edge);stroke-width:1.4;stroke-linejoin:round}
.ed-solid{fill:var(--edge);stroke:var(--edge);stroke-width:1.4;stroke-linejoin:round}
.ed-open{fill:none;stroke:var(--edge);stroke-width:1.4;stroke-linecap:round;stroke-linejoin:round}
.ed-label{font:500 12px var(--f-ui);fill:var(--ink);paint-order:stroke;stroke:var(--bg);stroke-width:4px;stroke-linejoin:round}
.ed-mult{font:400 11.5px var(--f-mono);fill:var(--muted);paint-order:stroke;stroke:var(--bg);stroke-width:4px;stroke-linejoin:round}
.dim{opacity:.16}
.tbar .tb-bar{stroke:var(--ink);stroke-width:5;stroke-linecap:round}.tbar .tb-drop{stroke:var(--ink);stroke-width:1.6;fill:none}.tbar .tb-hit{stroke:transparent;stroke-width:14;fill:none}
.tbar.end-bar .tb-bar{stroke:var(--muted);stroke-width:4}.tbar.join-bar .tb-bar{stroke-dasharray:none}.tbar.join-bar .tb-drop{stroke-dasharray:5 3}
.tbar .tb-label{font:600 12px var(--f-ui);fill:var(--ink);paint-order:stroke;stroke:var(--bg);stroke-width:4px;stroke-linejoin:round}.tbar.end-bar .tb-label{font-weight:500;fill:var(--muted);font-size:11.5px}
.tbar.sel .tb-bar,.tbar.sel .tb-drop,.tbar.hl .tb-bar{stroke:var(--accent)}
.hl-ring{fill:none;stroke:var(--accent);stroke-width:3;stroke-opacity:.85}
.ed.hl .ed-line,.ed.hl .ed-open,.ed.hl .ed-hollow{stroke:var(--accent);stroke-width:2.6}.ed.hl .ed-solid{fill:var(--accent);stroke:var(--accent)}
.sq .hl .sq-head,.sq .hl .nt-box{stroke:var(--accent);stroke-width:2.6}.sq .hl .ed-line{stroke:var(--accent);stroke-width:2.6}.sq .hl .ed-solid{fill:var(--accent);stroke:var(--accent)}.sq .hl .ed-open{stroke:var(--accent)}
.sh-pill rect{fill:var(--accent)}.sh-pill text{font:600 11px var(--f-ui);fill:var(--accent-ink)}
.tg-sum{font:400 12px var(--f-ui);fill:var(--muted)}
.tg-fold{cursor:pointer}.tg-fold rect{fill:var(--node);stroke:var(--muted);stroke-width:1.1}.tg-fold path{fill:none;stroke:var(--ink);stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round}.tg-fold:hover rect{stroke:var(--accent)}
${TREE_CSS}`;

/* ---------- thread trees (format 11) ---------- */
let lastTree: { key: string; geom: TreeGeom } | null = null;
/** the laid-out thread tree, kept while the tree does not change */
export function treeGeom(t: DocTree): TreeGeom {
  const key = JSON.stringify(t);
  if (lastTree?.key !== key) lastTree = { key, geom: layoutTree(t) };
  return lastTree.geom;
}

export interface RenderCtx {
  doc: Doc;
  geom: Map<string, Geom>;
  interactive: boolean;
  selN?: Set<string>;
  selE?: Set<string>;
  selG?: Set<string>;
  /** current zoom, for constant-size handles */
  k?: number;
  /** filled with each edge's raw end-to-end points (interactive only) */
  edgeRaw?: Map<string, Pt[]>;
  ends?: Map<string, EndRec>;
  /** thread diagrams: shared objects whose folded access arrows are shown (hovered or selected) */
  peek?: Set<string>;
  /** thread diagrams: routes around the boxes, with label places (filled by renderWorld) */
  routes?: Map<string, Route>;
  /** sequence diagrams: the selected participants and rows */
  selSeq?: Set<string>;
  /** focus or scenario playback: only these ids are drawn at full strength, the rest is dimmed */
  focus?: Set<string> | null;
  /** scenario playback: the item of the current step, ringed */
  hl?: Set<string> | null;
  /** linking: per box, where else its element is ("2 diagrams · 6 related"), whether it is shared, and whether another element has its name */
  links?: Map<string, BoxLinks>;
  /** exports: a key to the notation under the picture (thread trees) */
  legend?: boolean;
}
export interface BoxLinks { text: string; shared: boolean; dup: boolean }
/** " dim" when focus is on and this id is not part of it, " hl" when it is the highlighted item */
const fx = (ctx: RenderCtx, id: string): string => (ctx.focus && !ctx.focus.has(id) ? ' dim' : '') + (ctx.hl?.has(id) ? ' hl' : '');
/** the text an arrow shows: protocol and port for architecture, how a thread starts for spawns, else its label */
export const edgeText = (e: REdge): string => (e.protocol || e.port ? arrowText(e) : spawnText(e));
/** linking marks on a box: ⧉ when the element is on more than one diagram, a warning when another element has its name, and the go-to pill */
function boxLinkMarks(lk: BoxLinks, w: number, interactive: boolean, startHere: boolean): string {
  let s = '';
  if (lk.shared) s += `<g class="nd-shared" transform="translate(7,7)"><title>Shared: changes show on every diagram it is on</title><rect x="0" y="2.5" width="7" height="7" rx="1.4"/><rect x="2.5" y="0" width="7" height="7" rx="1.4"/></g>`;
  if (lk.dup && interactive) s += `<g class="nd-dup" transform="translate(${lk.shared ? 22 : 8},6)"><title>Another element has this name: select the box to merge them</title><path d="M5.5,0.5 L11,10.5 H0 Z"/><text x="5.5" y="9.2" text-anchor="middle">!</text></g>`;
  if (lk.text && interactive) {
    const pw = Math.ceil(tw(lk.text, F_BADGE) + 26);
    s += `<g class="nd-goto" data-goto="1" transform="translate(${w - pw},${startHere ? -50 : -24})"><title>Go to: other diagrams and related elements</title><rect width="${pw}" height="19" rx="9.5"/>`
      + `<path d="M8,9.5 h7 M12,6.5 l3,3 -3,3"/><text x="20" y="13.3">${esc(lk.text)}</text></g>`;
  }
  return s;
}
const START_PILL = (w: number) => `<g class="sh-pill" transform="translate(${w / 2 - 38},-26)"><title>Start reading here</title><rect width="76" height="19" rx="9.5"/><text x="38" y="13.3" text-anchor="middle">Start here</text></g>`;

function memRows(list: MemberLine[], y0: number): string {
  let s = '';
  list.forEach((l, i) => {
    const y = y0 + CP + i * LH + 13.5;
    const cls = 'nd-mem' + (l.st ? ' ul' : '') + (l.ab ? ' it' : '');
    if (l.vis) s += `<text class="nd-mem vis ${VIS_CLASS[l.vis]}" x="${PX}" y="${y}">${esc(l.vis)}</text>`;
    s += `<text class="${cls}" x="${PX + (l.vis ? 16 : 0)}" y="${y}">${esc(l.text)}</text>`;
  });
  return s;
}

/** a note linked to a (visible) group, and its link line, take on the group's colour, so group notes read apart from class notes */
function groupColorOf(doc: Doc, id: string): string | null {
  const gp = visibleGroups(doc).find(g => g.id === id);
  return gp ? safeColor(gp.color) : null;
}
function noteGroupColor(doc: Doc, noteId: string): string | null {
  for (const e of doc.edges) {
    if (e.type !== 'note' || (e.from !== noteId && e.to !== noteId)) continue;
    const c = groupColorOf(doc, e.from === noteId ? e.to : e.from);
    if (c) return c;
  }
  return null;
}

function renderNode(ctx: RenderCtx, n: RNode, g: Geom): string {
  const sel = ctx.interactive && !!ctx.selN?.has(n.id);
  const ngc = n.kind === 'note' ? noteGroupColor(ctx.doc, n.id) : null;
  const lc = n.kind === 'lane' || n.kind === 'tgroup' ? safeColor(n.color) : n.kind === 'step' ? laneColor(ctx.doc, n) : null;
  let s = `<g class="nd k-${esc(n.kind)}${ngc ? ' ng-' + ngc : ''}${lc ? ' lc-' + lc : ''}${sel ? ' sel' : ''}${fx(ctx, n.id)}" data-node="${esc(n.id)}" transform="translate(${nm(n.x)},${nm(n.y)})">`, grip = '';
  if (n.kind === 'note') {
    const f = 12;
    s += `<path class="nt-box" d="M0,0 H${g.w - f} L${g.w},${f} V${g.h} H0 Z"/><path class="nt-fold" d="M${g.w - f},0 V${f} H${g.w} Z"/>`;
    const al = n.align || 'left', inner = g.w - 30;
    g.lines!.forEach((l, i) => {
      const y = 23 + i * 18;
      if (al === 'center') s += `<text class="nt-text" x="${(g.w - 2) / 2}" y="${y}" text-anchor="middle">${esc(l.text)}</text>`;
      else if (al === 'right') s += `<text class="nt-text" x="${g.w - 16}" y="${y}" text-anchor="end">${esc(l.text)}</text>`;
      else if (al === 'justify' && !l.last && l.text.includes(' ')) {
        const words = l.text.split(' '), widths = words.map(w => tw(w, F_NOTE));
        const gap = (inner - widths.reduce((a, b) => a + b, 0)) / (words.length - 1);
        let x = 14;
        s += `<text class="nt-text" y="${y}">` + words.map((w, k) => { const t = `<tspan x="${x.toFixed(1)}">${esc(w)}</tspan>`; x += widths[k] + gap; return t; }).join('') + '</text>';
      } else s += `<text class="nt-text" x="14" y="${y}">${esc(l.text)}</text>`;
    });
    if (sel && ctx.selN!.size === 1) grip = `<g class="rhandle" data-rhandle="${esc(n.id)}"><rect x="${g.w - 14}" y="${g.h - 14}" width="18" height="18" fill="transparent"/><path d="M${g.w - 9},${g.h + 1} L${g.w + 1},${g.h - 9} M${g.w - 4},${g.h + 1} L${g.w + 1},${g.h - 4}"/></g>`;
  } else if (n.kind === 'state') {
    s += `<rect class="st-shape" width="${g.w}" height="${g.h}" rx="16"/><text class="st-name" x="${g.w / 2}" y="${g.h / 2 + 5}" text-anchor="middle">${esc(n.name || 'State')}</text>`;
  } else if (n.kind === 'initial') {
    s += `<circle class="st-dot" cx="${g.w / 2}" cy="${g.h / 2}" r="${g.w / 2}"/>`;
  } else if (n.kind === 'final') {
    s += `<circle class="st-ring" cx="${g.w / 2}" cy="${g.h / 2}" r="${g.w / 2 - 1}"/><circle class="st-dot" cx="${g.w / 2}" cy="${g.h / 2}" r="${g.w / 2 - 6}"/>`;
  } else if (n.kind === 'tgroup' && g.tg) {
    // several at once: a stack of cards behind the group's header
    if (n.multi && n.multi !== 'app' && !n.inst) s += `<rect class="ln-card" x="8" y="8" width="${g.w}" height="${g.tg.headH}" rx="8"/><rect class="ln-card" x="4" y="4" width="${g.w}" height="${g.tg.headH}" rx="8"/>`;
    s += `<rect class="tg-head" width="${g.w}" height="${g.tg.headH}" rx="8"/><text class="tg-name" x="14" y="25">${esc(g.tg.info)}</text>`;
    // folded: one box with what it holds; a button to fold or unfold it
    if (n.collapsed && g.tg.summary) s += `<text class="tg-sum" x="14" y="${g.tg.headH - 16}">${esc(g.tg.summary)}</text>`;
    if (ctx.interactive && !n.inst) s += `<g class="tg-fold" data-tgfold="${esc(n.id)}" transform="translate(${g.w - 30},9)"><title>${n.collapsed ? 'Expand the group' : 'Collapse into one box'}</title><rect width="22" height="22" rx="5"/><path d="${n.collapsed ? 'M6,9 L11,14 L16,9' : 'M6,13 L11,8 L16,13'}"/></g>`;
    if (sel && ctx.selN!.size === 1) grip = `<g class="rhandle" data-rhandle="${esc(n.id)}"><rect x="${g.w - 14}" y="${g.h - 14}" width="18" height="18" fill="transparent"/><path d="M${g.w - 9},${g.h + 1} L${g.w + 1},${g.h - 9} M${g.w - 4},${g.h + 1} L${g.w + 1},${g.h - 4}"/></g>`;
  } else if (n.kind === 'lane' && g.lane) {
    s += laneHead(n, g);
    if (sel && ctx.selN!.size === 1) grip = `<g class="rhandle" data-rhandle="${esc(n.id)}"><rect x="${g.w - 14}" y="${g.h - 14}" width="18" height="18" fill="transparent"/><path d="M${g.w - 9},${g.h + 1} L${g.w + 1},${g.h - 9} M${g.w - 4},${g.h + 1} L${g.w + 1},${g.h - 4}"/></g>`;
  } else if (n.kind === 'step' && g.step) {
    s += `<rect class="st-box" width="${g.w}" height="${g.h}" rx="6"/><rect class="st-bar" width="4" height="${g.h}" rx="2"/>`;
    if (g.step.method) s += `<text class="st-cls" x="14" y="18">${esc(g.step.cls)}</text><text class="st-m" x="14" y="36">${esc(g.step.method)}</text>`;
    else s += `<text class="st-m" x="14" y="21">${esc(g.step.cls)}</text>`;
    // reached through a callback: the callback icon in the corner
    if (n.via) s += `<g class="ed-icon st-icon" transform="translate(${g.w - 14},14)"><circle r="8"/><path d="${ETYPES.callback.icon}"/></g>`;
  } else if (n.kind === 'shared' && g.shared) {
    s += sharedBox(ctx, n, g);
  } else if (isArchKind(n.kind) && g.arch) {
    s += archShape(n, g);
  } else {
    const r = 6, w = g.w, hh = g.headH!;
    s += `<rect class="nd-box" width="${w}" height="${g.h}" rx="${r}"/>`;
    s += `<path class="nd-head" d="M0.5,${hh} V${r} A${r - .5},${r - .5} 0 0 1 ${r},0.5 H${w - r} A${r - .5},${r - .5} 0 0 1 ${w - .5},${r} V${hh} Z"/>`;
    s += `<line class="nd-div" x1="0" y1="${hh}" x2="${w}" y2="${hh}"/>`;
    if (g.aH) s += `<line class="nd-div" x1="0" y1="${hh + g.aH}" x2="${w}" y2="${hh + g.aH}"/>`;
    let y = 12;
    if (g.stereo) { s += `<text class="nd-stereo" x="${w / 2}" y="${y + 10}" text-anchor="middle">«${esc(g.stereo)}»</text>`; y += 15; }
    s += `<text class="nd-name${n.kind === 'abstract' ? ' it' : ''}" x="${w / 2}" y="${y + 14}" text-anchor="middle">${esc(n.name || ' ')}</text>`;
    if (n.package) s += `<text class="nd-pkg" x="${w / 2}" y="${y + 29}" text-anchor="middle">${esc('in ' + n.package)}</text>`;
    // thread tags: the threads this class has steps in, as small dots in their colours
    (n.tags || []).forEach((t, i) => { s += `<circle class="tg-${safeColor(t.color)}" cx="${w - 11 - i * 12}" cy="11" r="4.5"><title>${esc('Runs on: ' + t.name)}</title></circle>`; });
    s += memRows(g.attrs!, hh);
    s += memRows(g.methods!, hh + g.aH!);
  }
  // Phase 5: a box that opens another diagram carries a small link badge on its corner
  if (ctx.interactive && n.linkTo) s += `<g class="nd-link" data-link="${esc(n.linkTo)}" transform="translate(${g.w - 2},${g.h - 2})"><title>Open its details diagram</title><circle r="9"/><path d="M-3.2,1.6 l-1,1 a2.2,2.2 0 0 1 -3.1,-3.1 l2,-2 a2.2,2.2 0 0 1 3.1,0 M3.2,-1.6 l1,-1 a2.2,2.2 0 0 1 3.1,3.1 l-2,2 a2.2,2.2 0 0 1 -3.1,0 M-2,2 L2,-2" transform="scale(.82)"/></g>`;
  if (ctx.hl?.has(n.id)) s += `<rect class="hl-ring" x="-6" y="-6" width="${g.w + 12}" height="${g.h + 12}" rx="10"/>`;
  if (ctx.doc.startHere === n.id) s += START_PILL(g.w);
  const lk = ctx.links?.get(n.id);
  if (lk) s += boxLinkMarks(lk, g.w, ctx.interactive, ctx.doc.startHere === n.id);
  if (ctx.interactive) {
    s += `<rect class="ring" x="-4" y="-4" width="${g.w + 8}" height="${g.h + 8}" rx="9"/>`;
    [[g.w / 2, 0], [g.w, g.h / 2], [g.w / 2, g.h], [0, g.h / 2]].forEach(([px, py]) => {
      s += `<circle class="port" data-port="${esc(n.id)}" cx="${px}" cy="${py}" r="5"/>`;
    });
  }
  return s + grip + '</g>';
}

/** the six architecture shapes, each with one meaning (see vocab ARCH and the legend) */
function archShape(n: RNode, g: Geom): string {
  const kind = n.kind, a = g.arch!, w = g.w, h = g.h, d = a.depth, cx = (w - d) / 2;
  let s = '';
  if (kind === 'database') {
    const ry = DB_RY;
    s += `<path class="ak-shape" d="M0,${ry} V${h - ry} A${w / 2},${ry} 0 0 0 ${w},${h - ry} V${ry} A${w / 2},${ry} 0 0 0 0,${ry} Z"/>`;
    s += `<ellipse class="ak-shape" cx="${w / 2}" cy="${ry}" rx="${w / 2}" ry="${ry}"/>`;
  } else if (kind === 'person') {
    s += `<rect class="ak-shape" y="20" width="${w}" height="${h - 20}" rx="16"/><circle class="ak-shape" cx="${w / 2}" cy="12" r="11"/>`;
  } else if (kind === 'machine') {
    s += `<path class="ak-face" d="M0,${d} L${d},0 H${w} L${w - d},${d} Z"/><path class="ak-face" d="M${w - d},${d} L${w},0 V${h - d} L${w - d},${h} Z"/>`;
    s += `<rect class="ak-shape" y="${d}" width="${w - d}" height="${h - d}" rx="2"/>`;
  } else if (kind === 'system') {
    // a whole system: a box with a second outline inside
    s += `<rect class="ak-shape" width="${w}" height="${h}" rx="10"/><rect class="ak-shape" x="4" y="4" width="${w - 8}" height="${h - 8}" rx="7" style="fill:none"/>`;
  } else if (kind === 'queue') {
    // a queue: a pipe lying on its side
    const r = Math.min(14, h / 4);
    s += `<path class="ak-shape" d="M${r},0 H${w - r} A${r},${h / 2} 0 0 1 ${w - r},${h} H${r} A${r},${h / 2} 0 0 1 ${r},0 Z"/><path class="ak-shape" d="M${w - r},0 A${r},${h / 2} 0 0 0 ${w - r},${h}" style="fill:none"/>`;
  } else {
    s += `<rect class="ak-shape" width="${w}" height="${h}" rx="${kind === 'container' ? 3 : 8}"/>`;
    // the UML component symbol in the corner
    if (kind === 'component') s += `<g class="ak-glyph" transform="translate(${w - 25},9)"><rect x="4" width="14" height="11" rx="1.5"/><rect x="1" y="2" width="6" height="2.6" rx=".6"/><rect x="1" y="6.4" width="6" height="2.6" rx=".6"/></g>`;
  }
  // the element's own icon, top left, in its kind's colour
  if (n.icon && Object.hasOwn(ELEMENT_ICONS, n.icon)) s += `<g class="ak-icon" transform="translate(${kind === 'queue' ? 18 : 10},${kind === 'person' ? 26 : kind === 'database' ? 22 : kind === 'machine' ? 14 : 9})"><svg width="16" height="16" viewBox="0 0 16 16" overflow="visible">${ELEMENT_ICONS[n.icon].body}</svg></g>`;
  const [k, ...rest] = a.kindLine.split(' · ');
  s += `<text class="nd-name" x="${cx}" y="${a.nameY}" text-anchor="middle">${esc(n.name || ' ')}</text>`;
  s += `<text class="ak-kind" x="${cx}" y="${a.kindY}" text-anchor="middle"><tspan class="ak-k">${esc(k)}</tspan>${rest.length ? esc(' · ' + rest.join(' · ')) : ''}</text>`;
  a.desc.forEach((l, i) => { s += `<text class="ak-desc" x="${cx}" y="${a.descY + i * 17}" text-anchor="middle">${esc(l.text)}</text>`; });
  return s;
}
/* ---------- thread diagrams ---------- */
function laneColor(doc: Doc, n: RNode): string | null {
  const l = n.lane ? doc.nodes.find(x => x.id === n.lane) : null;
  return l ? safeColor(l.color) : null;
}
function laneHead(n: RNode, g: Geom): string {
  const L = g.lane!, w = g.w, hh = L.headH;
  let s = '';
  // several threads of this type at once: a stack of cards behind the header
  if (n.multi && n.multi !== 'app' && !n.tgroup) s += `<rect class="ln-card" x="8" y="8" width="${w}" height="${hh}" rx="6"/><rect class="ln-card" x="4" y="4" width="${w}" height="${hh}" rx="6"/>`;
  s += `<rect class="ln-head" width="${w}" height="${hh}" rx="6"/><rect class="ln-stripe" width="${w}" height="5" rx="2.5"/>`;
  s += `<text class="ln-name" x="14" y="27">${esc(n.name || 'Thread')}</text>`;
  s += `<text class="ln-info" x="14" y="44" data-help="${esc(laneHelp(n.tkind, n.multi, !!n.tgroup))}">${esc(L.info)}</text>`;
  L.life.forEach((l, i) => { s += `<text class="ln-life" x="14" y="${62 + i * 15}">${esc(l.text)}</text>`; });
  return s;
}
const lanePart = (ctx: RenderCtx, n: RNode): string => {
  const g = ctx.geom.get(n.id)!;
  return `<g class="lane lc-${safeColor(n.color)}${fx(ctx, n.id)}" data-lanebody="${esc(n.id)}" transform="translate(${nm(n.x)},${nm(n.y)})"><rect class="ln-body" width="${g.w}" height="${g.h}" rx="6"/></g>`;
};

export const BADGE_TEXT: Record<string, string> = { immutable: 'immutable', volatile: 'volatile', concurrent: 'concurrent collection', locked: 'synchronized / locked', confined: 'confined' };

/** how many threads use a shared object: one per lane, and a "per X" or pool lane counts as several (unless each has its own copy) */
export function sharedUse(doc: Doc, id: string): { threads: number; lanes: string[] } {
  const me = doc.nodes.find(n => n.id === id), lanes = new Map<string, RNode>();
  for (const e of doc.edges) {
    if (e.type === 'note' || (e.from !== id && e.to !== id)) continue;
    const other = doc.nodes.find(n => n.id === (e.from === id ? e.to : e.from));
    const lane = other?.kind === 'lane' ? other : other?.kind === 'step' && other.lane ? doc.nodes.find(n => n.id === other.lane) : undefined;
    if (lane) lanes.set(lane.id, lane);
  }
  let threads = lanes.size;
  for (const l of lanes.values()) {
    // how many threads this lane stands for: its group's multiplicity if it has one, else its own
    const grp = l.tgroup ? doc.nodes.find(n => n.id === l.tgroup) : null, multi = grp ? grp.multi : l.multi;
    const sameInstance = (grp && me?.tgroup === grp.id) || me?.owner === l.id;   // the object belongs to this very instance
    if (multi && multi !== 'app' && !l.inst && !grp?.inst && !sameInstance) threads++;
  }
  return { threads, lanes: [...lanes.values()].map(l => l.name || 'thread') };
}
export function sharedStatus(doc: Doc, n: RNode): { cls: string; text: string; tip: string } {
  const use = sharedUse(doc, n.id), many = use.threads >= 2;
  const who = use.lanes.length ? ' (' + use.lanes.join(', ') + ')' : '';
  if (many && !n.badge) return { cls: 'bd-warn', text: 'no thread-safety', tip: `Several threads use this${who}, but it has no thread-safety badge.` };
  if (many && n.badge === 'confined') return { cls: 'bd-warn', text: 'confined, but shared', tip: `Marked confined, but several threads use it${who}.` };
  if (!n.badge) return { cls: 'bd-none', text: 'no badge', tip: 'One thread uses this so far.' };
  return { cls: n.badge === 'confined' ? 'bd-confined' : 'bd-safe', text: BADGE_TEXT[n.badge], tip: 'Thread-safety: ' + BADGE_TEXT[n.badge] };
}
function sharedBox(ctx: RenderCtx, n: RNode, g: Geom): string {
  const S2 = g.shared!, w = g.w, h = g.h, st = sharedStatus(ctx.doc, n);
  let s = `<rect class="sh-box" width="${w}" height="${h}" rx="10"/>`;
  let y = 21;
  s += `<text class="sh-name" x="${w / 2}" y="${y}" text-anchor="middle">${esc(S2.name)}</text>`;
  if (S2.member) { y += 16; s += `<text class="sh-mem" x="${w / 2}" y="${y}" text-anchor="middle">${esc(S2.member)}</text>`; }
  if (S2.owner) { y += 15; s += `<text class="sh-owner" x="${w / 2}" y="${y}" text-anchor="middle">${esc(S2.owner)}</text>`; }
  if (S2.usedBy.length) { y += 4; S2.usedBy.forEach(l => { y += 14; s += `<text class="sh-used" x="${w / 2}" y="${y}" text-anchor="middle">${esc(l.text)}</text>`; }); }
  const warn = st.cls === 'bd-warn', cw = Math.ceil(tw(st.text, F_BADGE)) + (warn ? 30 : 16), cx = (w - cw) / 2, cy = h - 25;
  s += `<g class="${st.cls}" data-help="${esc(st.tip + (n.badge ? '. ' + BADGE_HELP_TEXT[n.badge] : ''))}"><rect class="bd-chip" x="${cx}" y="${cy}" width="${cw}" height="17" rx="8.5"/>`;
  if (warn) s += `<path class="bd-icon" d="M${cx + 13},${cy + 3.5} L${cx + 18},${cy + 13} H${cx + 8} Z M${cx + 12.4},${cy + 7} V${cy + 10} H${cx + 13.6} V${cy + 7} Z" fill-rule="evenodd"/>`;
  s += `<text class="bd" x="${cx + (warn ? 22 : 8)}" y="${cy + 12.3}">${esc(st.text)}</text></g>`;
  return s;
}

function markerShape(kind: string, P: Pt, u: Pt): string {
  const n: Pt = [-u[1], u[0]], at = (d: number, s: number): Pt => [P[0] - u[0] * d + n[0] * s, P[1] - u[1] * d + n[1] * s];
  const pts = (a: Pt[]) => a.map(p => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' ');
  if (kind === 'tri') return `<polygon class="ed-hollow" points="${pts([P, at(13, 7.5), at(13, -7.5)])}"/>`;
  if (kind === 'dot') return `<circle class="ed-hollow" cx="${(P[0] - u[0] * 4).toFixed(1)}" cy="${(P[1] - u[1] * 4).toFixed(1)}" r="4"/>`;
  if (kind === 'triF') return `<polygon class="ed-solid" points="${pts([P, at(13, 6.5), at(13, -6.5)])}"/>`;
  if (kind === 'arrow') return `<polyline class="ed-open" points="${pts([at(11, 6), P, at(11, -6)])}"/>`;
  if (kind === 'diamond' || kind === 'diamondF')
    return `<polygon class="${kind === 'diamond' ? 'ed-hollow' : 'ed-solid'}" points="${pts([P, at(9, 5.5), at(18, 0), at(9, -5.5)])}"/>`;
  return '';
}
function roundedPath(pts: Pt[], r = 8): string {
  let d = `M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i], a = pts[i - 1], b = pts[i + 1];
    const l1 = Math.hypot(p[0] - a[0], p[1] - a[1]), l2 = Math.hypot(b[0] - p[0], b[1] - p[1]);
    const rr = Math.min(r, l1 / 2, l2 / 2);
    const u1 = unit(a, p), u2 = unit(p, b);
    d += ` L${(p[0] - u1[0] * rr).toFixed(1)},${(p[1] - u1[1] * rr).toFixed(1)} Q${p[0].toFixed(1)},${p[1].toFixed(1)} ${(p[0] + u2[0] * rr).toFixed(1)},${(p[1] + u2[1] * rr).toFixed(1)}`;
  }
  const L = pts[pts.length - 1];
  return d + ` L${L[0].toFixed(1)},${L[1].toFixed(1)}`;
}
function midOf(pts: Pt[]): { p: Pt; u: Pt } {
  let total = 0; const seg: number[] = [];
  for (let i = 1; i < pts.length; i++) { const l = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); seg.push(l); total += l; }
  let t = total / 2;
  for (let i = 0; i < seg.length; i++) {
    if (t <= seg[i] || i === seg.length - 1) {
      const f = seg[i] ? t / seg[i] : 0, a = pts[i], b = pts[i + 1];
      return { p: [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f], u: unit(a, b) };
    }
    t -= seg[i];
  }
  return { p: pts[0], u: [1, 0] };
}

function renderEdge(ctx: RenderCtx, e: REdge): string {
  const R = ctx.routes?.get(e.id);
  if (ctx.routes && !R) return '';   // a folded access arrow, or one whose ends are not shown
  const raw = R ? R.pts : edgePoints(ctx.doc, ctx.geom, ctx.ends!, e); if (!raw) return '';
  if (ctx.interactive) ctx.edgeRaw?.set(e.id, raw);
  const T = ETYPES[e.type] || ETYPES.assoc;
  const pts = raw.map(p => p.slice() as Pt);
  const n = pts.length;
  const uEnd = unit(pts[n - 2], pts[n - 1]), uStart = unit(pts[1], pts[0]);
  const P1 = raw[n - 1], P0 = raw[0];
  if (T.end) { const L = MARK_LEN[T.end]; pts[n - 1] = [P1[0] - uEnd[0] * L, P1[1] - uEnd[1] * L]; }
  if (T.start) { const L = MARK_LEN[T.start]; pts[0] = [P0[0] - uStart[0] * L, P0[1] - uStart[1] * L]; }
  const d = roundedPath(pts);
  const sel = ctx.interactive && !!ctx.selE?.has(e.id);
  const egc = e.type === 'note' ? (groupColorOf(ctx.doc, e.to) || groupColorOf(ctx.doc, e.from)) : null;
  const extra = (T.access ? ' acc' : '') + (e.instance ? ' inst' : '') + (e.derived ? ' derived' : '');
  const help = EDGE_HELP[e.type] && ctx.interactive ? ` data-help="${esc(EDGE_HELP[e.type])}"` : '';
  let s = `<g class="ed${egc ? ' eg-' + egc : ''}${extra}${sel ? ' sel' : ''}${fx(ctx, e.id)}" data-edge="${esc(e.id)}"${help}>`;
  if (ctx.interactive) s += `<path class="ed-hit" d="${d}"/>`;
  s += T.pattern ? `<path class="ed-line" stroke-dasharray="${T.pattern}" d="${d}"/>` : `<path class="ed-line${T.dash ? ' dash' : ''}" d="${d}"/>`;
  if (T.end) s += markerShape(T.end, P1, uEnd);
  if (T.start) s += markerShape(T.start, P0, uStart);
  const multAt = (P: Pt, u: Pt, txt: string) => {
    const nrm: Pt = [-u[1], u[0]];
    const side = Math.abs(u[0]) > Math.abs(u[1]) ? (nrm[1] < 0 ? 1 : -1) : (nrm[0] > 0 ? 1 : -1);
    const x = P[0] - u[0] * 22 + nrm[0] * 11 * side, y = P[1] - u[1] * 22 + nrm[1] * 11 * side;
    return `<text class="ed-mult" x="${x.toFixed(1)}" y="${(y + 4).toFixed(1)}" text-anchor="middle">${esc(txt)}</text>`;
  };
  if (e.fromMult) s += multAt(P0, uStart, e.fromMult);
  if (e.toMult) s += multAt(P1, uEnd, e.toMult);
  // hand-offs carry their icon in the middle of the line
  if (R) {
    // thread diagrams: the router already found a free place for the icon and the label
    if (R.icon && T.icon) s += `<g class="ed-icon" transform="translate(${R.icon[0].toFixed(1)},${R.icon[1].toFixed(1)})"><circle r="8.5"/><path${e.type === 'signal' ? ' class="f"' : ''} d="${T.icon}"/></g>`;
    const rt = edgeText(e);
    if (rt && R.label) s += `<text class="ed-label" x="${R.label.x.toFixed(1)}" y="${R.label.y.toFixed(1)}" text-anchor="${R.label.anchor}">${esc(rt)}</text>`;
    return s + '</g>';
  }
  const mid = T.icon ? midOf(raw) : null;
  if (mid && T.icon) s += `<g class="ed-icon" transform="translate(${mid.p[0].toFixed(1)},${mid.p[1].toFixed(1)})"><circle r="8.5"/><path${e.type === 'signal' ? ' class="f"' : ''} d="${T.icon}"/></g>`;
  const text = edgeText(e);
  if (text) {
    const m = mid || midOf(raw);
    const horiz = Math.abs(m.u[0]) > Math.abs(m.u[1]);
    const x = m.p[0] + (horiz ? 0 : 8 + (mid ? 6 : 0)), y = m.p[1] + (horiz ? -7 - (mid ? 6 : 0) : 4);
    s += `<text class="ed-label" x="${x.toFixed(1)}" y="${y.toFixed(1)}" text-anchor="${horiz ? 'middle' : 'start'}">${esc(text)}</text>`;
  }
  return s + '</g>';
}

/* groups: tinted frames with a name tab, drawn behind everything. A class belongs to a group simply by sitting inside it. */
function renderGroup(ctx: RenderCtx, gp: RGroup): string {
  const sel = ctx.interactive && !!ctx.selG?.has(gp.id);
  const lw = Math.ceil(tw(gp.label || ' ', F_GLABEL)) + 22;
  const gw = nm(gp.w), gh = nm(gp.h);
  let s = `<g class="grp gc-${safeColor(gp.color)}${sel ? ' sel' : ''}" data-group="${esc(gp.id)}" transform="translate(${nm(gp.x)},${nm(gp.y)})">`;
  s += `<rect class="gr-box" width="${gw}" height="${gh}" rx="4" pointer-events="none"/>`;
  s += `<path class="gr-tab" d="M0,0 V-${GTAB - 4} Q0,-${GTAB} 4,-${GTAB} H${lw - 4} Q${lw},-${GTAB} ${lw},-${GTAB - 4} V0 Z"/>`;
  s += `<text class="gr-label" x="11" y="-7"${ctx.interactive ? ' pointer-events="none"' : ''}>${esc(gp.label || '')}</text>`;
  if (ctx.interactive) {
    s += `<rect class="gr-in" width="${gw}" height="${gh}" rx="4"/>`;
    s += `<rect class="gr-hit" width="${gw}" height="${gh}" rx="4"/>`;
    s += `<rect class="gr-ring" x="-4" y="-${GTAB + 4}" width="${gw + 8}" height="${gh + GTAB + 8}" rx="7" pointer-events="none"/>`;
    // a square grip on each corner; the opposite corner stays put while dragging
    if (sel && ctx.selG!.size === 1) ([['nw', 0, 0], ['ne', gw, 0], ['sw', 0, gh], ['se', gw, gh]] as const).forEach(([c, cx, cy]) => {
      s += `<g class="ghandle gh-${c}" data-ghandle="${esc(gp.id)}" data-corner="${c}"><rect x="${cx - 9}" y="${cy - 9}" width="18" height="18" fill="transparent"/><rect class="gh-dot" x="${cx - 4.5}" y="${cy - 4.5}" width="9" height="9" rx="2"/></g>`;
    });
  }
  return s + '</g>';
}

/* ---------- sequence diagrams ---------- */
let lastSeq: SeqLayout | null = null;
/** the layout last drawn (the sequence editor uses it to turn a mouse position into a row) */
export const seqLayout = (): SeqLayout | null => lastSeq;

function renderSequence(ctx: RenderCtx): string {
  const L = layoutSeq(ctx.doc), sel = ctx.selSeq || new Set<string>(), rows = ctx.doc.seq?.rows || [];
  lastSeq = L;
  const cls = (id: string) => (ctx.interactive && sel.has(id) ? ' sel' : '') + fx(ctx, id);
  let s = '<g class="sq">';
  // frames behind everything: a box, a tab with the kind, the guard, dashed lines between alternatives
  for (const f of L.frames) {
    s += `<g class="sq-f${cls(f.id)}" data-sf="${esc(f.id)}"><rect class="sq-frame" x="${f.x1}" y="${f.y1}" width="${f.x2 - f.x1}" height="${f.y2 - f.y1}" rx="3"/>`;
    s += '</g>';
    for (const e of f.elses) s += `<g class="sq-e${cls(e.id)}" data-se="${esc(e.id)}"><line class="sq-else" x1="${f.x1}" y1="${e.y}" x2="${f.x2}" y2="${e.y}"/><line class="sq-hit" x1="${f.x1}" y1="${e.y}" x2="${f.x2}" y2="${e.y}"/></g>`;
  }
  // frame tabs and conditions go on top of lifelines and bars (drawn after them, below)
  let frameText = '';
  for (const f of L.frames) {
    const tw0 = f.frame.length * 8 + 18;
    frameText += `<g class="sq-f${cls(f.id)}" data-sf="${esc(f.id)}"><path class="sq-tab" d="M${f.x1},${f.y1} h${tw0} v12 l-7,8 H${f.x1} Z"/><text class="sq-fk" x="${f.x1 + 7}" y="${f.y1 + 14}">${f.frame}</text>`;
    if (f.guard) frameText += `<text class="sq-guard" x="${f.x1 + tw0 + 8}" y="${f.y1 + 15}">[${esc(f.guard)}]</text>`;
    frameText += '</g>';
    for (const e of f.elses) if (e.guard) frameText += `<g class="sq-e${cls(e.id)}" data-se="${esc(e.id)}"><text class="sq-guard" x="${f.x1 + 8}" y="${e.y + 16}">[${esc(e.guard)}]</text></g>`;
  }
  // lifelines (wide invisible strips to start a message from), headers, activation bars
  for (const c of L.cols) {
    const lc = c.color ? ` lc-${safeColor(c.color)}` : '';
    s += `<line class="sq-life${fx(ctx, c.id).replace(' hl', '')}" x1="${c.x}" y1="${SEQ.headH}" x2="${c.x}" y2="${L.height}"/>`;
    if (ctx.interactive) s += `<rect class="sq-lhit" data-sl="${esc(c.id)}" x="${c.x - 12}" y="${SEQ.headH}" width="24" height="${L.height - SEQ.headH}"/>`;
    s += `<g class="sq-p${c.kind === 'external' ? ' sq-ext' : ''}${lc}${cls(c.id)}" data-sp="${esc(c.id)}" transform="translate(${c.x - c.w / 2},0)">`;
    s += c.color ? `<rect class="ln-head sq-head" width="${c.w}" height="${SEQ.headH}" rx="6"/><rect class="ln-stripe" width="${c.w}" height="5" rx="2.5"/>` : `<rect class="sq-head" width="${c.w}" height="${SEQ.headH}" rx="6"/>`;
    s += `<text class="sq-name" x="${c.w / 2}" y="24" text-anchor="middle">${esc(c.name || ' ')}</text><text class="sq-sub" x="${c.w / 2}" y="41" text-anchor="middle">${esc(c.sub)}</text>`;
    if (ctx.doc.startHere === c.id) s += START_PILL(c.w);
    const lk = ctx.doc.seq?.participants.find(x => x.id === c.id)?.linkTo;
    if (ctx.interactive && lk) s += `<g class="nd-link" data-link="${esc(lk)}" transform="translate(${c.w - 2},${SEQ.headH - 2})"><title>Open its details diagram</title><circle r="9"/><path d="M-3.2,1.6 l-1,1 a2.2,2.2 0 0 1 -3.1,-3.1 l2,-2 a2.2,2.2 0 0 1 3.1,0 M3.2,-1.6 l1,-1 a2.2,2.2 0 0 1 3.1,3.1 l-2,2 a2.2,2.2 0 0 1 -3.1,0 M-2,2 L2,-2" transform="scale(.82)"/></g>`;
    s += '</g>';
  }
  for (const a of L.acts) {
    const col = L.cols.find(c => c.id === a.pid), lc = col?.color ? ` lc-${safeColor(col.color)}` : '';
    s += `<g class="sq-a${lc}${ctx.focus && !ctx.focus.has(a.pid) ? ' dim' : ''}"><rect class="sq-act${col?.color ? ' ln-body' : ''}" x="${a.x - SEQ.act / 2 + a.depth * 5}" y="${a.y1}" width="${SEQ.act}" height="${Math.max(6, a.y2 - a.y1)}" style="fill-opacity:1"/></g>`;
  }
  s += frameText;
  // messages and notes
  for (const b of L.rows) {
    const r = rows.find(x => x.id === b.id);
    if (!r) continue;
    if (r.kind === 'msg') {
      const dash = r.type === 'return' ? ' dash' : '', mk = r.type === 'sync' ? 'triF' : 'arrow';
      let d: string, P: Pt, u: Pt, lx: number, ly: number, anchor = 'middle';
      if (b.self) {
        const x = b.x1!, y = b.ly!;
        d = `M${x},${y} H${x + 40} V${y + 22} H${x + 6}`; P = [x + 1, y + 22]; u = [-1, 0]; lx = x + 48; ly = y + 4; anchor = 'start';
      } else {
        const L2 = MARK_LEN[mk] || 0, dir = Math.sign(b.x2! - b.x1!);
        d = `M${b.x1},${b.ly} H${b.x2! - dir * L2}`; P = [b.x2!, b.ly!]; u = [dir, 0]; lx = (b.x1! + b.x2!) / 2; ly = b.ly! - 7;
      }
      s += `<g class="sq-m${cls(r.id)}" data-sm="${esc(r.id)}"><path class="sq-hit" d="${d}"/><path class="ed-line${dash}" d="${d}"/>${markerShape(mk, P, u)}`;
      if (r.label) s += `<text class="ed-label" x="${lx}" y="${ly}" text-anchor="${anchor}">${esc(r.label)}</text>`;
      s += '</g>';
    } else if (r.kind === 'note') {
      s += `<g class="sq-n${cls(r.id)}" data-sn="${esc(r.id)}" transform="translate(${b.nx},${b.y})"><path class="nt-box" d="M0,0 H${b.nw! - 10} L${b.nw},10 V${b.h} H0 Z"/>`;
      b.lines!.forEach((l, i) => { s += `<text class="nt-text" x="12" y="${20 + i * 18}">${esc(l.text)}</text>`; });
      s += '</g>';
    }
  }
  return s + '</g>';
}

/** the area a diagram covers (sequence diagrams are laid out, not placed) */
export function diagramBox(doc: Doc, geom: Map<string, Geom>, legend = false): { x1: number; y1: number; x2: number; y2: number } | null {
  if (legend && doc.type === 'threads' && doc.tree) { const g = treeGeom(doc.tree); return { x1: 0, y1: 0, x2: g.width, y2: g.height + treeLegend(g).h }; }
  if (doc.type === 'threads' && doc.tree) {
    const g = treeGeom(doc.tree);
    return g.boxes.length || g.lanes.length ? { x1: 0, y1: 0, x2: g.width, y2: g.height } : null;
  }
  if (doc.type === 'sequence') {
    const L = layoutSeq(doc);
    return L.cols.length ? { x1: -10, y1: -10, x2: L.width + 10, y2: L.height } : null;
  }
  return contentBox(doc, geom);
}

export function renderWorld(ctx: RenderCtx): string {
  const { doc } = ctx;
  if (doc.type === 'sequence') { ctx.ends = new Map(); ctx.edgeRaw?.clear(); return renderSequence(ctx); }
  if (doc.type === 'threads' && doc.tree) {
    ctx.ends = new Map(); ctx.edgeRaw?.clear();
    // a folded frame's box shows its object's selection
    const sel = new Set([...(ctx.selSeq || [])].flatMap(id => [id, FOLD_CALL + id]));
    return renderTree(treeGeom(doc.tree), { interactive: ctx.interactive, sel, dim: ctx.focus, legend: ctx.legend });
  }
  ctx.ends = computeEnds(doc, ctx.geom);
  ctx.edgeRaw?.clear();
  let s = '';
  // larger frames first: a group that sits inside another is always smaller, so it is drawn (and clicked) on top, at any depth
  // thread diagrams: group frames, lane bodies and the shared zone lie behind everything
  for (const n of doc.nodes) if (n.kind === 'tgroup') {
    const g = ctx.geom.get(n.id)!;
    s += `<g class="tgrp lc-${safeColor(n.color)}${fx(ctx, n.id)}" data-tgbody="${esc(n.id)}" transform="translate(${nm(n.x)},${nm(n.y)})"><rect class="tg-body" width="${g.w}" height="${g.h}" rx="10"/></g>`;
  }
  for (const n of doc.nodes) if (n.kind === 'lane') s += lanePart(ctx, n);
  const zone = sharedZone(doc, ctx.geom);
  if (zone) s += `<g class="szone${ctx.focus ? ' dim' : ''}" pointer-events="none"><rect class="sz-box" x="${zone.x1}" y="${zone.y1}" width="${zone.x2 - zone.x1}" height="${zone.y2 - zone.y1}" rx="12"/><text class="sz-label" x="${zone.x1 + 14}" y="${zone.y1 + 20}">SHARED OBJECTS</text></g>`;
  for (const gp of [...visibleGroups(doc)].sort((a, b) => b.w * b.h - a.w * a.h)) s += renderGroup(ctx, gp).replace('<g class="grp ', `<g class="grp${ctx.focus && !ctx.focus.has(gp.id) ? ' dim' : ''} `);
  if (doc.type === 'threads' || doc.type === 'state' || doc.type === 'architecture') {
    // folded access arrows stay hidden unless their shared object is hovered or selected (or the arrow itself is selected)
    const folded = (id: string) => { const n = doc.nodes.find(x => x.id === id); return n?.kind === 'shared' && !!n.collapsed && !ctx.peek?.has(id); };
    const shown = doc.edges.filter(e => !(ETYPES[e.type]?.access && (folded(e.from) || folded(e.to)) && !ctx.selE?.has(e.id)));
    const bars = doc.type === 'threads' ? threadBars(doc, ctx.geom) : null, asBar = bars ? barEdgeIds(bars) : new Set<string>();
    ctx.routes = routeThreads(doc, ctx.geom, shown.filter(e => !asBar.has(e.id)));
    if (bars) s += renderBars(ctx, bars);
  }
  for (const e of doc.edges) s += renderEdge(ctx, e);
  for (const n of doc.nodes) s += renderNode(ctx, n, ctx.geom.get(n.id)!);
  if (ctx.interactive && ctx.selE?.size === 1 && !ctx.selN?.size) {
    const id = [...ctx.selE][0], e = doc.edges.find(x => x.id === id), raw = e && ctx.edgeRaw?.get(e.id);
    if (e && raw && e.from !== e.to) {
      const h = (P: Pt, which: string, locked: boolean) => `<circle class="ehandle${locked ? ' locked' : ''}" data-ehandle="${which}" data-edge="${esc(e.id)}" cx="${P[0].toFixed(1)}" cy="${P[1].toFixed(1)}" r="${6 / Math.max(ctx.k ?? 1, 0.6)}"/>`;
      s += h(raw[0], 'from', !!e.fromAnchor) + h(raw[raw.length - 1], 'to', !!e.toAnchor);
    }
  }
  return s;
}

/** fork, end and join bars: thread diagrams read top to bottom, starting threads hang from a bar */
function renderBars(ctx: RenderCtx, b: ThreadBars): string {
  const n1 = (v: number) => v.toFixed(1);
  const st = (edges: string[], anchor: string) => (edges.some(id => ctx.selE?.has(id)) ? ' sel' : '') + (ctx.hl?.has(edges[0]) ? ' hl' : '') + (ctx.focus && !ctx.focus.has(anchor) ? ' dim' : '');
  let s = '<g class="tbars">';
  for (const e of b.ends) {
    s += `<g class="tbar end-bar${ctx.focus && !ctx.focus.has(e.lane) ? ' dim' : ''}" data-endbar="${esc(e.lane)}" pointer-events="none"><line class="tb-bar" x1="${n1(e.x1)}" y1="${n1(e.y)}" x2="${n1(e.x2)}" y2="${n1(e.y)}"/>`;
    if (e.label) s += `<text class="tb-label" x="${n1((e.x1 + e.x2) / 2)}" y="${n1(e.y + 17)}" text-anchor="middle">${esc(e.label)}</text>`;
    s += '</g>';
  }
  for (const f of b.forks) {
    const d = `M${n1(f.x1)},${n1(f.y)} H${n1(f.x2)}`, drops = f.drops.map(p => `M${n1(p.x)},${n1(f.y)} V${n1(p.y2)}`).join(' ');
    s += `<g class="tbar fork-bar${st(f.edges, f.from)}" data-edge="${esc(f.edges[0])}" data-fork="${esc(f.from)}"><path class="tb-hit" d="${d} ${drops}"/><path class="tb-drop" d="${drops}"/><path class="tb-bar" d="${d}"/>`;
    if (f.label) s += `<text class="tb-label" x="${n1(f.x2 - 4)}" y="${n1(f.y - 8)}" text-anchor="end">${esc(f.label)}</text>`;
    s += '</g>';
  }
  for (const j of b.joins) {
    const d = `M${n1(j.x1)},${n1(j.y)} H${n1(j.x2)}`, rises = j.rises.map(r => `M${n1(r.x)},${n1(r.y1)} V${n1(j.y)}`).join(' ');
    s += `<g class="tbar join-bar${st(j.edges, j.step)}" data-edge="${esc(j.edges[0])}" data-join="${esc(j.step)}"><path class="tb-hit" d="${d} ${rises}"/><path class="tb-drop" d="${rises}"/><path class="tb-bar" d="${d}"/>`;
    s += `<text class="tb-label" x="${n1(j.x2 - 4)}" y="${n1(j.y + 18)}" text-anchor="end">${esc(j.label)}</text></g>`;
  }
  return s + '</g>';
}
