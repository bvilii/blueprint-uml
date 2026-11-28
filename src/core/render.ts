import type { Doc, REdge, RGroup, RNode } from './doc';
import { CP, DB_RY, GTAB, LH, PX, VIS_CLASS, visibleGroups, type Geom, type MemberLine } from './geometry';
import { ARCH_KINDS, isArchKind } from '../model/types';
import { F_GLABEL, F_NOTE, tw } from './measure';
import { computeEnds, edgePoints, MARK_LEN, unit, type EndRec, type Pt } from './routing';
import { ARCH, ETYPES, GCOLORS, esc, safeColor } from './vocab';

/** numbers going into attributes: a real number, printed exactly as before */
const nm = (v: unknown): number => { const n = Number(v); return Number.isFinite(n) ? n : 0; };

/* ------------------------------------------------------------------------------------------------
   SVG markup for a diagram, ported unchanged so the new app draws exactly what the old one drew.
   The same function draws the interactive canvas (handles, ports, hit areas) and exports.
   ------------------------------------------------------------------------------------------------ */

const groupCss = GCOLORS.map(c => `.ng-${c} .nt-box{stroke:var(--gt-${c});stroke-width:1.6}.ng-${c} .nt-fold{fill:var(--gt-${c});opacity:.45}.eg-${c} .ed-line{stroke:var(--gt-${c})}`).join('\n');
const archCss = ARCH_KINDS.map(k => `.k-${k} .ak-shape{fill:var(--${ARCH[k].fill});stroke:var(--${ARCH[k].color})}.k-${k} .ak-k{fill:var(--${ARCH[k].color})}`).join('\n');
const groupFrameCss = GCOLORS.map(c => `.gc-${c} .gr-box,.gc-${c} .gr-tab{fill:var(--gb-${c});stroke:var(--gs-${c})}.gc-${c} .gr-label{fill:var(--gt-${c})}`).join('\n');

/** styles of everything drawn on the canvas; exports embed them with the theme colours filled in */
export const SVG_CSS = `
.nd-box{fill:var(--node);stroke:var(--node-stroke);stroke-width:1}
.k-class .nd-head{fill:var(--kb-class)}.k-abstract .nd-head{fill:var(--kb-abstract)}.k-interface .nd-head{fill:var(--kb-interface)}.k-enum .nd-head{fill:var(--kb-enum)}.k-record .nd-head{fill:var(--kb-record)}
.k-class .nd-stereo{fill:var(--k-class)}.k-abstract .nd-stereo{fill:var(--k-abstract)}.k-interface .nd-stereo{fill:var(--k-interface)}.k-enum .nd-stereo{fill:var(--k-enum)}.k-record .nd-stereo{fill:var(--k-record)}
.nd-div{stroke:var(--node-stroke);stroke-width:1}
.nd-stereo{font:400 11px var(--f-ui)}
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
.ak-desc{font:400 12.5px var(--f-ui);fill:var(--ink);fill-opacity:.82}
.ed-line{fill:none;stroke:var(--edge);stroke-width:1.4;stroke-linejoin:round}
.dash{stroke-dasharray:6 4}
.ed-hollow{fill:var(--node);stroke:var(--edge);stroke-width:1.4;stroke-linejoin:round}
.ed-solid{fill:var(--edge);stroke:var(--edge);stroke-width:1.4;stroke-linejoin:round}
.ed-open{fill:none;stroke:var(--edge);stroke-width:1.4;stroke-linecap:round;stroke-linejoin:round}
.ed-label{font:500 12px var(--f-ui);fill:var(--ink);paint-order:stroke;stroke:var(--bg);stroke-width:4px;stroke-linejoin:round}
.ed-mult{font:400 11.5px var(--f-mono);fill:var(--muted);paint-order:stroke;stroke:var(--bg);stroke-width:4px;stroke-linejoin:round}
`;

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
}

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
  let s = `<g class="nd k-${esc(n.kind)}${ngc ? ' ng-' + ngc : ''}${sel ? ' sel' : ''}" data-node="${esc(n.id)}" transform="translate(${nm(n.x)},${nm(n.y)})">`, grip = '';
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
    s += memRows(g.attrs!, hh);
    s += memRows(g.methods!, hh + g.aH!);
  }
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
  } else {
    s += `<rect class="ak-shape" width="${w}" height="${h}" rx="${kind === 'container' ? 3 : 8}"/>`;
    // the UML component symbol in the corner
    if (kind === 'component') s += `<g class="ak-glyph" transform="translate(${w - 25},9)"><rect x="4" width="14" height="11" rx="1.5"/><rect x="1" y="2" width="6" height="2.6" rx=".6"/><rect x="1" y="6.4" width="6" height="2.6" rx=".6"/></g>`;
  }
  const [k, ...rest] = a.kindLine.split(' · ');
  s += `<text class="nd-name" x="${cx}" y="${a.nameY}" text-anchor="middle">${esc(n.name || ' ')}</text>`;
  s += `<text class="ak-kind" x="${cx}" y="${a.kindY}" text-anchor="middle"><tspan class="ak-k">${esc(k)}</tspan>${rest.length ? esc(' · ' + rest.join(' · ')) : ''}</text>`;
  a.desc.forEach((l, i) => { s += `<text class="ak-desc" x="${cx}" y="${a.descY + i * 17}" text-anchor="middle">${esc(l.text)}</text>`; });
  return s;
}
function markerShape(kind: string, P: Pt, u: Pt): string {
  const n: Pt = [-u[1], u[0]], at = (d: number, s: number): Pt => [P[0] - u[0] * d + n[0] * s, P[1] - u[1] * d + n[1] * s];
  const pts = (a: Pt[]) => a.map(p => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' ');
  if (kind === 'tri') return `<polygon class="ed-hollow" points="${pts([P, at(13, 7.5), at(13, -7.5)])}"/>`;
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
  const raw = edgePoints(ctx.doc, ctx.geom, ctx.ends!, e); if (!raw) return '';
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
  let s = `<g class="ed${egc ? ' eg-' + egc : ''}${sel ? ' sel' : ''}" data-edge="${esc(e.id)}">`;
  if (ctx.interactive) s += `<path class="ed-hit" d="${d}"/>`;
  s += `<path class="ed-line${T.dash ? ' dash' : ''}" d="${d}"/>`;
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
  if (e.label) {
    const m = midOf(raw);
    const horiz = Math.abs(m.u[0]) > Math.abs(m.u[1]);
    const x = m.p[0] + (horiz ? 0 : 8), y = m.p[1] + (horiz ? -7 : 4);
    s += `<text class="ed-label" x="${x.toFixed(1)}" y="${y.toFixed(1)}" text-anchor="${horiz ? 'middle' : 'start'}">${esc(e.label)}</text>`;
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

export function renderWorld(ctx: RenderCtx): string {
  const { doc } = ctx;
  ctx.ends = computeEnds(doc, ctx.geom);
  ctx.edgeRaw?.clear();
  let s = '';
  // larger frames first: a group that sits inside another is always smaller, so it is drawn (and clicked) on top, at any depth
  for (const gp of [...visibleGroups(doc)].sort((a, b) => b.w * b.h - a.w * a.h)) s += renderGroup(ctx, gp);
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
