/* ------------------------------------------------------------------------------------------------
   SVG for a thread tree (format 11), from the geometry threadTreeLayout.ts gives.
   The canvas and the exports draw the same markup; the canvas adds hit areas and selection.
   ------------------------------------------------------------------------------------------------ */
import { F_BADGE, F_LIFE, tw } from './measure';
import type { Pt } from './routing';
import type { TreeGeom, TPath } from './threadTreeLayout';
import { GCOLORS, esc, safeColor } from './vocab';

const n1 = (v: number) => (Math.round(v * 10) / 10).toString();

const colorCss = GCOLORS.map(c =>
  `.tc-${c} .tt-box{stroke:var(--gt-${c})}.tc-${c} .tt-band{fill:var(--gt-${c})}.tc-${c} .tt-frame{fill:var(--gb-${c});stroke:var(--gt-${c})}` +
  `.tc-${c} .tt-close{stroke:var(--gt-${c})}.tc-${c} .tt-ftitle{fill:var(--gt-${c})}.tc-${c} .tt-mark{stroke:var(--gt-${c})}.tc-${c} .tt-dot{fill:var(--gt-${c})}` +
  `.tl-${c} .tt-branch,.tl-${c} .tt-start{stroke:var(--gt-${c})}.tl-${c} .tt-exit{stroke:var(--gt-${c})}`).join('\n');

export const TREE_CSS = `
.tt-branch{fill:none;stroke-width:2.4;stroke-linecap:round}
.tt-tail{stroke-dasharray:4 4}
.tt-start{fill:none;stroke-width:2.2;stroke-linecap:round}
.tt-exit{fill:none;stroke-width:2.2;stroke-linecap:round;stroke-linejoin:round}
.tt-halo{fill:none;stroke:var(--bg);stroke-width:7;stroke-linejoin:round}
.tt-handoff{fill:none;stroke:var(--gt-teal);stroke-width:1.6;stroke-dasharray:6 4;stroke-linejoin:round}
.tt-handoff-h{fill:none;stroke:var(--gt-teal);stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round}
.tt-stop{fill:none;stroke:var(--danger);stroke-width:1.6;stroke-dasharray:6 4;stroke-linejoin:round}
.tt-stop-h{fill:none;stroke:var(--danger);stroke-width:1.8;stroke-linecap:round}
.tt-mark{fill:none;stroke-width:1.4;stroke-dasharray:1.5 3.5;stroke-linecap:round}
.tt-frame{fill-opacity:.35;stroke-width:1.3;stroke-dasharray:7 4}
.tt-fmove{cursor:move}.tt-fborder{fill:none;stroke:transparent;stroke-width:10;pointer-events:stroke;cursor:move}
.tt-close{stroke-width:5;stroke-linecap:round}
.tt-end{stroke:var(--ink);stroke-width:5;stroke-linecap:round}
.tt-box{fill:var(--node);stroke-width:1.3}
.tt-box.foreign{stroke-width:2.8}
.tt-m{font:600 12.5px var(--f-mono);fill:var(--ink)}
.tt-o{font:400 11px var(--f-ui);fill:var(--muted)}
.tt-chip rect{stroke-width:1}
.tt-chip text{font:500 10.5px var(--f-ui)}
.tt-chip.foreign rect{fill:var(--gb-rose);stroke:var(--gt-rose)}.tt-chip.foreign text{fill:var(--gt-rose)}
.tt-chip.callback rect{fill:var(--gb-gray);stroke:var(--gs-gray)}.tt-chip.callback text{fill:var(--gt-gray)}
.tt-chip.warn rect{stroke:var(--danger);stroke-dasharray:3 2}
.tt-lane{font:600 13px var(--f-ui);fill:var(--ink)}
.tt-kind{font:500 10.5px var(--f-ui);fill:var(--muted)}
.tt-kindbg{fill:var(--panel-2);stroke:var(--line);stroke-width:1}
.tt-how{font:400 11px var(--f-mono);fill:var(--muted)}
.tt-reason,.tt-exitlabel{font:400 11.5px var(--f-ui);fill:var(--muted)}
.tt-ftitle{font:600 12px var(--f-ui)}
.tt-hit{fill:none;stroke:transparent;stroke-width:12;cursor:pointer}
.tt-lhit{fill:none;stroke:transparent;stroke-width:16;cursor:pointer}
.tt-port{fill:var(--node);stroke:var(--accent);stroke-width:1.5;opacity:0;cursor:crosshair;transition:opacity .12s}
.tt-endh{fill:var(--node);stroke:var(--accent);stroke-width:1.6;cursor:move}
.tt-boxg:hover .tt-port,.tt-boxg.sel .tt-port,.tt-linking .tt-port{opacity:1}
.tt-linking .tt-boxg.tt-over .tt-box,.tt-linking .tt-ln.tt-over .tt-branch{stroke:var(--accent);stroke-width:2.6}
.tt .sel .tt-box,.tt .sel.tt-boxg .tt-box{stroke:var(--accent);stroke-width:2.6}
.tt .sel .tt-handoff,.tt .sel .tt-stop,.tt .sel .tt-start,.tt .sel .tt-branch,.tt .sel .tt-handoff-h,.tt .sel .tt-stop-h{stroke:var(--accent)}
.tt .sel .tt-frame{stroke:var(--accent);stroke-width:2}
.tt-legend rect.tt-lg{fill:var(--panel);stroke:var(--line);stroke-width:1}
.tt-legend text{font:400 11.5px var(--f-ui);fill:var(--ink)}
${colorCss}
`;

export interface TreeRenderOpts { interactive: boolean; sel?: Set<string>; dim?: Set<string> | null; legend?: boolean; startHere?: string | null }

/** the pill above the box a reader should look at first */
export const START_PILL = (w: number): string => `<g class="sh-pill" transform="translate(${w / 2 - 38},-26)"><title>Start reading here</title><rect width="76" height="19" rx="9.5"/><text x="38" y="13.3" text-anchor="middle">Start here</text></g>`;

/** a polyline with rounded corners */
function rounded(pts: Pt[], r = 6): string {
  let d = `M${n1(pts[0][0])},${n1(pts[0][1])}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const a = pts[i - 1], p = pts[i], b = pts[i + 1];
    const l1 = Math.hypot(p[0] - a[0], p[1] - a[1]), l2 = Math.hypot(b[0] - p[0], b[1] - p[1]);
    const rr = Math.min(r, l1 / 2, l2 / 2);
    if (!l1 || !l2) continue;
    const u1 = [(p[0] - a[0]) / l1, (p[1] - a[1]) / l1], u2 = [(b[0] - p[0]) / l2, (b[1] - p[1]) / l2];
    d += ` L${n1(p[0] - u1[0] * rr)},${n1(p[1] - u1[1] * rr)} Q${n1(p[0])},${n1(p[1])} ${n1(p[0] + u2[0] * rr)},${n1(p[1] + u2[1] * rr)}`;
  }
  const L = pts[pts.length - 1];
  return d + ` L${n1(L[0])},${n1(L[1])}`;
}
/** an open arrow head at P, pointing from `from` (default: from the left) */
const arrowHead = (P: Pt, cls: string, from: Pt = [P[0] - 1, P[1]]) => {
  const l = Math.hypot(P[0] - from[0], P[1] - from[1]) || 1, ux = (P[0] - from[0]) / l, uy = (P[1] - from[1]) / l;
  const bx = P[0] - 9 * ux, by = P[1] - 9 * uy;
  return `<polyline class="${cls}" points="${n1(bx - 5 * uy)},${n1(by + 5 * ux)} ${n1(P[0])},${n1(P[1])} ${n1(bx + 5 * uy)},${n1(by - 5 * ux)}"/>`;
};

export function renderTree(g: TreeGeom, o: TreeRenderOpts): string {
  const sel = o.sel || new Set<string>();
  const st = (id: string) => (sel.has(id) ? ' sel' : '') + (o.dim && !o.dim.has(id) ? ' dim' : '');
  const laneColor = new Map(g.lanes.map(l => [l.branchId, l.color]));
  let s = '<g class="tt">';
  // frames, outermost first
  for (const f of g.frames) {
    s += `<g class="tt-fr tc-${safeColor(f.color)}${st(f.objectId)}" data-tframe="${esc(f.objectId)}"><rect class="tt-frame" x="${n1(f.x)}" y="${n1(f.y)}" width="${n1(f.w)}" height="${n1(f.h)}" rx="10"/>`;
    if (o.interactive) s += `<rect class="tt-hit${f.free ? ' tt-fmove' : ''}" x="${n1(f.x)}" y="${n1(f.y)}" width="${n1(f.w)}" height="24" style="stroke-width:0;fill:transparent"/>`;
    // a free frame: grabbed by its header or border, sized by its corners
    if (o.interactive && f.free) {
      s += `<rect class="tt-fborder" x="${n1(f.x)}" y="${n1(f.y)}" width="${n1(f.w)}" height="${n1(f.h)}" rx="10"/>`;
      if (sel.has(f.objectId)) ([['nw', f.x, f.y], ['ne', f.x + f.w, f.y], ['sw', f.x, f.y + f.h], ['se', f.x + f.w, f.y + f.h]] as const).forEach(([c, cx, cy]) => {
        s += `<g class="ghandle gh-${c}" data-tfgrip="${esc(f.objectId)}" data-corner="${c}"><rect x="${n1(cx - 9)}" y="${n1(cy - 9)}" width="18" height="18" fill="transparent"/><rect class="gh-dot" x="${n1(cx - 4.5)}" y="${n1(cy - 4.5)}" width="9" height="9" rx="2"/></g>`;
      });
    }
    s += '</g>';
  }
  // branch lines and their ends
  for (const l of g.lanes) {
    const c = safeColor(l.color);
    s += `<g class="tt-ln tl-${c}${st(l.branchId)}" data-tbranch="${esc(l.branchId)}">`;
    if (o.interactive) s += `<line class="tt-lhit" x1="${n1(l.x1)}" y1="${n1(l.y)}" x2="${n1(l.x2)}" y2="${n1(l.y)}"/>`;
    if (l.end === 'open') {
      const solid = l.x2 - 24;
      s += `<line class="tt-branch" x1="${n1(l.x1)}" y1="${n1(l.y)}" x2="${n1(solid)}" y2="${n1(l.y)}"/><line class="tt-branch tt-tail" x1="${n1(solid)}" y1="${n1(l.y)}" x2="${n1(l.x2)}" y2="${n1(l.y)}"/>`;
    } else s += `<line class="tt-branch" x1="${n1(l.x1)}" y1="${n1(l.y)}" x2="${n1(l.x2)}" y2="${n1(l.y)}"/>`;
    if (l.end === 'exit') s += `<polyline class="tt-exit" points="${n1(l.x2 - 7)},${n1(l.y - 6)} ${n1(l.x2 + 1)},${n1(l.y)} ${n1(l.x2 - 7)},${n1(l.y + 6)}"/>`;
    s += '</g>';
  }
  for (const b of g.bars) {
    if (b.color) s += `<g class="tc-${safeColor(b.color)}"><line class="tt-close" x1="${n1(b.x)}" y1="${n1(b.y1)}" x2="${n1(b.x)}" y2="${n1(b.y2)}"/></g>`;
    else s += `<line class="tt-end" x1="${n1(b.x)}" y1="${n1(b.y1)}" x2="${n1(b.x)}" y2="${n1(b.y2)}"/>`;
  }
  // start arcs (under the boxes they leave), birth marks
  const pathG = (p: TPath, inner: string) => `<g class="tt-p${st(p.id)}" data-tline="${esc(p.id)}">${o.interactive ? `<path class="tt-hit" d="${p.d}"/>` : ''}${inner}</g>`;
  for (const p of g.paths) {
    if (p.type === 'start') s += `<g class="tl-${safeColor(laneColor.get(p.to) || 'gray')}">${pathG(p, `<path class="tt-start" d="${p.d}"/>`)}</g>`;
    if (p.type === 'mark') {
      const f = g.frames.find(x => 'mark:' + x.objectId === p.id);
      s += `<g class="tc-${safeColor(f?.color || 'gray')}" data-tframe="${esc(p.to)}"><path class="tt-mark" d="${p.d}"/><circle class="tt-dot" cx="${n1(p.pts[0][0])}" cy="${n1(p.pts[0][1])}" r="3.5"/></g>`;
    }
  }
  // boxes
  for (const b of g.boxes) {
    s += `<g class="tt-boxg tc-${safeColor(b.color)}${st(b.id)}" data-tcall="${esc(b.id)}" transform="translate(${n1(b.x)},${n1(b.y)})">`;
    s += `<rect class="tt-box${b.foreign ? ' foreign' : ''}" width="${n1(b.w)}" height="${b.h}" rx="6"/><rect class="tt-band" x="0.6" y="5" width="3.4" height="${b.h - 10}" rx="1.7"/>`;
    s += `<text class="tt-m" x="10" y="17">${esc(b.method)}</text><text class="tt-o" x="10" y="32">${esc(b.obj)}</text>`;
    for (const ch of b.chips) {
      s += `<g class="tt-chip ${ch.cls}"><rect x="${n1(ch.x - b.x)}" y="5" width="${ch.w}" height="15" rx="7.5"/><text x="${n1(ch.x - b.x + 5)}" y="16">${esc(ch.text)}</text></g>`;
    }
    if (o.startHere && o.startHere === b.id) s += START_PILL(b.w);
    if (o.interactive) {
      s += `<circle class="tt-port" data-tport="${esc(b.id)}" cx="${n1(b.w)}" cy="${n1(b.h / 2)}" r="5"><title>Drag up or down to start a thread, onto a box on another thread to hand work over, or onto a thread line to stop it</title></circle>`;
    }
    s += '</g>';
  }
  // a selected start line: its end on the box can slide along the box's bottom (or top); the other end is the thread's start
  if (o.interactive) for (const p of g.paths) if (p.type === 'start' && sel.has(p.id))
    s += `<circle class="tt-endh" data-tend="${esc(p.id)}:from" cx="${n1(p.pts[0][0])}" cy="${n1(p.pts[0][1])}" r="5"><title>Drag along the box to move where the thread starts from</title></circle>`;
  // hand-off and stop lines on top, each on a halo so it bridges what it crosses
  for (const p of g.paths) {
    if (p.type !== 'handoff' && p.type !== 'stop') continue;
    const d = rounded(p.pts), last = p.pts[p.pts.length - 1], first = p.pts[0];
    const head = p.type === 'handoff' ? arrowHead(last, 'tt-handoff-h', p.pts[p.pts.length - 2]) : `<line class="tt-stop-h" x1="${n1(last[0] - 6)}" y1="${n1(last[1] - 6)}" x2="${n1(last[0] + 2)}" y2="${n1(last[1] + 2)}"/><line class="tt-stop-h" x1="${n1(last[0] - 6)}" y1="${n1(last[1] + 2)}" x2="${n1(last[0] + 2)}" y2="${n1(last[1] - 6)}"/>`;
    // the selected line's ends: drag one to the side of its box where it should go
    const ends = o.interactive && sel.has(p.id)
      ? `<circle class="tt-endh" data-tend="${esc(p.id)}:from" cx="${n1(first[0])}" cy="${n1(first[1])}" r="5"><title>Drag to the side of the box it leaves from</title></circle>`
        + (p.type === 'handoff' ? `<circle class="tt-endh" data-tend="${esc(p.id)}:to" cx="${n1(last[0])}" cy="${n1(last[1])}" r="5"><title>Drag to the side of the box it goes into</title></circle>` : '')
      : '';
    // the halo stops short of both ends, so it does not cut the outline of the boxes
    const trim = (a: [number, number], b: [number, number], by: number): [number, number] => {
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]), k = len > by * 2 ? by / len : 0;
      return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
    };
    const hp = p.pts.slice() as [number, number][];
    if (hp.length > 1) { hp[0] = trim(hp[0], hp[1], 8); hp[hp.length - 1] = trim(hp[hp.length - 1], hp[hp.length - 2], 8); }
    s += pathG(p, `<path class="tt-halo" d="${rounded(hp)}"/><path class="tt-${p.type}" d="${d}"/>${head}${ends}`);
  }
  // labels
  for (const t of g.texts) {
    const base = n1(t.y + t.h - 3);
    if (t.cls === 'tt-kind') { if (t.text) s += `<g data-tbranch="${esc(t.owner.slice(5))}"><rect class="tt-kindbg" x="${n1(t.x)}" y="${n1(t.y)}" width="${t.w}" height="${t.h}" rx="7"/><text class="tt-kind" x="${n1(t.x + 5)}" y="${n1(t.y + t.h - 3.5)}">${esc(t.text)}</text></g>`; continue; }
    if (t.cls === 'tt-ftitle') {
      const f = g.frames.find(x => 'frame:' + x.objectId === t.owner);
      s += `<g class="tc-${safeColor(f?.color || 'gray')}" data-tframe="${esc(t.owner.slice(6))}"><text class="tt-ftitle" x="${n1(t.x)}" y="${base}">${esc(t.text)}</text></g>`;
      continue;
    }
    const cls = t.cls === 'tt-exit' ? 'tt-exitlabel' : t.cls;
    const data = t.cls === 'tt-lane' ? ` data-tbranch="${esc(t.owner.slice(5))}"` : '';
    s += `<text class="${cls}"${data} x="${n1(t.x)}" y="${base}">${esc(t.text)}</text>`;
  }
  if (o.legend) s += treeLegend(g).svg;
  return s + '</g>';
}

/** a key to the notation, under the picture (exports) */
export function treeLegend(g: TreeGeom): { svg: string; h: number } {
  const items: [string, string][] = [
    ['start', 'starts a thread'], ['handoff', 'hands work over'], ['stop', 'stops a thread'],
    ['end', 'thread ends'], ['exit', 'runs until app exit'], ['frame', 'object lifetime'], ['foreign', 'called from a foreign thread'],
  ];
  const y0 = g.height, x0 = 24, rowH = 22;
  let x = x0 + 12, y = y0 + 14, s = '';
  for (const [k, text] of items) {
    const w = 34 + Math.ceil(tw(text, F_LIFE)) + 22;
    if (x + w > Math.max(g.width - 24, 520)) { x = x0 + 12; y += rowH; }
    const cy = y + 7;
    if (k === 'start') s += `<path class="tt-start" style="stroke:var(--ink)" d="M${x},${cy - 7} C${x},${cy + 1} ${x + 4},${cy + 4} ${x + 14},${cy + 4} H${x + 26}"/>`;
    if (k === 'handoff') s += `<line class="tt-handoff" x1="${x}" y1="${cy}" x2="${x + 26}" y2="${cy}"/>${arrowHead([x + 27, cy], 'tt-handoff-h')}`;
    if (k === 'stop') s += `<line class="tt-stop" x1="${x}" y1="${cy}" x2="${x + 24}" y2="${cy}"/><line class="tt-end" x1="${x + 28}" y1="${cy - 7}" x2="${x + 28}" y2="${cy + 7}"/>`;
    if (k === 'end') s += `<line class="tt-branch" style="stroke:var(--ink)" x1="${x}" y1="${cy}" x2="${x + 24}" y2="${cy}"/><line class="tt-end" x1="${x + 26}" y1="${cy - 7}" x2="${x + 26}" y2="${cy + 7}"/>`;
    if (k === 'exit') s += `<line class="tt-branch" style="stroke:var(--ink)" x1="${x}" y1="${cy}" x2="${x + 26}" y2="${cy}"/><polyline class="tt-exit" style="stroke:var(--ink)" points="${x + 19},${cy - 6} ${x + 27},${cy} ${x + 19},${cy + 6}"/>`;
    if (k === 'frame') s += `<g class="tc-blue"><rect class="tt-frame" x="${x}" y="${cy - 8}" width="28" height="16" rx="5"/></g>`;
    if (k === 'foreign') {
      const label = 'foreign', cw = Math.ceil(tw(label, F_BADGE)) + 10;
      s += `<g class="tt-chip ${k}"><rect x="${x}" y="${cy - 7.5}" width="${cw}" height="15" rx="7.5"/><text x="${x + 5}" y="${cy + 3.5}">${label}</text></g>`;
      x += cw - 28;
    }
    s += `<text x="${x + 36}" y="${cy + 4}">${esc(text)}</text>`;
    x += w;
  }
  const h = y + rowH + 8 - y0;
  return { svg: `<g class="tt-legend"><rect class="tt-lg" x="${x0}" y="${y0}" width="${Math.max(g.width - 48, 496)}" height="${h - 8}" rx="8"/>${s}</g>`, h };
}
