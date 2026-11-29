import { isArchKind } from '../model/types';
import { computeGeom, contents, LANE_MIN_W, NOTE_MIN_W } from '../core/geometry';
import { clipRect, perimeterAnchor, sidePoint, type Pt } from '../core/routing';
import { KINDS, clamp } from '../core/vocab';
import {
  addEdge, addGroup, addNode, applyView, changed, copySel, deleteSelection, duplicate, fitView, hooks, paste,
  pushUndo, redo, render, snap, toWorld, toggleFold, undo, zoomAt, zoomCenter,
} from './canvas';
import { $, S, doc, refs, nodeById, edgeById, groupById, clearSel, toast } from './state';
import type { RNode } from '../core/doc';
import { unitOrder } from '../core/threadView';

/* Mouse, touch and keyboard on the canvas, ported from the single-file version. */

export const ui = {
  closeMenus: (): boolean => false,
  closeImport: (): void => {},
  importOpen: (): boolean => false,
  toggleZen: (): void => {},
  saveToFile: (): void => {},
};

const pointers = new Map<number, Pt>();
let drag: any = null, spaceDown = false, pinch: { d: number; c: Pt } | null = null;
const buildInspector = (f?: boolean) => hooks.buildInspector(f);
const persistViewSoon = () => hooks.persistView();

export function initPointer(): void {
  const { svg, overlay, world } = refs;

  svg.addEventListener('pointerdown', ev => {
    ui.closeMenus();
    const ae = document.activeElement as HTMLElement | null;
    if (ae && ae !== document.body && !refs.insp.contains(ae)) ae.blur?.();
    pointers.set(ev.pointerId, [ev.clientX, ev.clientY]);
    svg.setPointerCapture?.(ev.pointerId);
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), c: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] };
      drag = null; overlay.innerHTML = ''; return;
    }
    const t = ev.target as Element, p = toWorld(ev.clientX, ev.clientY);
    // a link badge opens the diagram the box points to
    const lk = t.closest<HTMLElement>('[data-link]');
    if (lk && ev.button === 0) { const nid = lk.closest<HTMLElement>('[data-node]')?.dataset.node; hooks.openLink(lk.dataset.link!, nid ? nodeById(nid)?.elementId : undefined); ev.preventDefault(); return; }
    // the go-to pill of a box that is on other diagrams or has related elements
    const gt = t.closest<HTMLElement>('[data-goto]');
    if (gt && ev.button === 0) { const nid = gt.closest<HTMLElement>('[data-node]')?.dataset.node; if (nid) { const r = gt.getBoundingClientRect(); hooks.gotoMenu(nid, { x: r.left, y: r.bottom + 6 }); } ev.preventDefault(); ev.stopPropagation(); pointers.delete(ev.pointerId); return; }
    // the fold button of a thread group: collapse it into one box, or open it again
    const fold = t.closest<HTMLElement>('[data-tgfold]');
    if (fold && ev.button === 0 && !S.inst) { toggleFold(fold.dataset.tgfold!); ev.preventDefault(); return; }
    const port = t.closest<HTMLElement>('[data-port]'), nodeEl = t.closest<HTMLElement>('[data-node]'), edgeEl = t.closest<HTMLElement>('[data-edge]'), eh = t.closest<HTMLElement>('[data-ehandle]');
    const rh = t.closest<HTMLElement>('[data-rhandle]'), gh = t.closest<HTMLElement>('[data-ghandle]'), grEl = t.closest<HTMLElement>('[data-group]');
    if (gh && ev.button === 0 && !spaceDown && !S.inst) {
      const gp = groupById(gh.dataset.ghandle!);
      if (gp) { drag = { type: 'gresize', id: gp.id, corner: gh.dataset.corner || 'se', start: p, x0: gp.x, y0: gp.y, w0: gp.w, h0: gp.h, moved: false, snap: snap() }; ev.preventDefault(); return; }
    }
    if (rh && ev.button === 0 && !spaceDown && !S.inst) {
      const n = nodeById(rh.dataset.rhandle!), g = S.geom.get(rh.dataset.rhandle!);
      if (n && g) { drag = { type: 'resize', id: n.id, start: p, w0: g.w, h0: g.h, hManual: n.h ?? null, moved: false, snap: snap() }; ev.preventDefault(); return; }
    }
    if (eh && ev.button === 0 && !spaceDown) {
      drag = { type: 'anchor', edge: eh.dataset.edge, which: eh.dataset.ehandle, moved: false, snap: snap() };
      ev.preventDefault(); return;
    }
    if (ev.button === 1 || ev.button === 2 || spaceDown) { drag = { type: 'pan', sx: ev.clientX, sy: ev.clientY, vx: S.view.x, vy: S.view.y }; svg.classList.add('panning'); ev.preventDefault(); return; }
    if (port) {
      const id = port.dataset.port!, g = S.geom.get(id)!;
      drag = { type: 'link', from: id, start: [g.x + g.w / 2, g.y + g.h / 2], cur: p, moved: 0, sx: ev.clientX, sy: ev.clientY };
      svg.classList.add('linking'); ev.preventDefault(); return;
    }
    if (nodeEl) {
      const id = nodeEl.dataset.node!;
      if (ev.shiftKey || ev.ctrlKey || ev.metaKey) { S.selN.has(id) ? S.selN.delete(id) : S.selN.add(id); }
      else if (!S.selN.has(id)) { S.selN = new Set([id]); S.selE.clear(); S.selG.clear(); }
      const orig = new Map<string, Pt>(); S.selN.forEach(i => { const n = nodeById(i); if (n) orig.set(i, [n.x, n.y]); });
      // a lane carries the steps and notes inside it; a thread group carries its lanes and everything in them
      S.selN.forEach(i => {
        const l = nodeById(i), lg = l?.kind === 'lane' || l?.kind === 'tgroup' ? S.geom.get(i) : null;
        if (!lg) return;
        doc().nodes.forEach(o => {
          if (o.kind !== 'step' && o.kind !== 'note' && o.kind !== 'shared' && !(l!.kind === 'tgroup' && o.kind === 'lane')) return;
          const g = S.geom.get(o.id); if (!g) return;
          const cx = g.x + g.w / 2, cy = g.y + g.h / 2;
          if (cx > lg.x && cx < lg.x + lg.w && cy > lg.y && cy < lg.y + lg.h) orig.set(o.id, [o.x, o.y]);
        });
      });
      // instance view shows example copies: they cannot be moved (switch to the type view for that)
      drag = S.inst ? null : { type: 'move', start: p, orig, moved: false, snap: snap(), order: doc().type === 'threads' ? unitOrder(doc(), S.geom) : null };
      render(); buildInspector(); return;
    }
    if (edgeEl) {
      const id = edgeEl.dataset.edge!;
      const e0 = edgeById(id);
      if (!(ev.shiftKey || ev.ctrlKey || ev.metaKey) && S.selE.size === 1 && S.selE.has(id) && !S.selN.size && e0 && e0.from !== e0.to) {
        drag = { type: 'edgeShift', edge: id, start: p, moved: false, snap: snap() };
        ev.preventDefault(); return;
      }
      if (ev.shiftKey || ev.ctrlKey || ev.metaKey) { S.selE.has(id) ? S.selE.delete(id) : S.selE.add(id); }
      else { S.selE = new Set([id]); S.selN.clear(); S.selG.clear(); }
      render(); buildInspector(); return;
    }
    // tab or border: the group moves with everything inside it; empty inside: only the frame moves (Shift there still box-selects)
    const inside = !!t.closest('.gr-in');
    // inside a group that is not selected acts like the background: dragging pans the canvas, a plain click selects the group
    if (grEl && inside && ev.button === 0 && !spaceDown && !(ev.shiftKey || ev.ctrlKey || ev.metaKey) && !S.selG.has(grEl.dataset.group!)) {
      const had = S.selN.size || S.selE.size || S.selG.size;
      clearSel();
      if (had) { render(); buildInspector(); }
      drag = { type: 'pan', sx: ev.clientX, sy: ev.clientY, vx: S.view.x, vy: S.view.y, clickGroup: grEl.dataset.group };
      svg.classList.add('panning');
      return;
    }
    if (grEl && ev.button === 0 && !spaceDown && !S.inst && !(inside && (ev.shiftKey || ev.ctrlKey || ev.metaKey))) {
      const id = grEl.dataset.group!;
      if (ev.shiftKey || ev.ctrlKey || ev.metaKey) { S.selG.has(id) ? S.selG.delete(id) : S.selG.add(id); }
      else if (!S.selG.has(id)) { S.selG = new Set([id]); S.selN.clear(); S.selE.clear(); }
      // moving a group carries whatever sits inside it, including smaller groups
      const origG = new Map<string, Pt>(), origN = new Map<string, Pt>();
      S.selG.forEach(gid => {
        const gp = groupById(gid); if (!gp) return;
        origG.set(gid, [gp.x, gp.y]);
        if (inside) return;
        const c = contents(doc(), S.geom, gp);
        c.groups.forEach(o => origG.set(o.id, [o.x, o.y]));
        c.nodes.forEach(n => origN.set(n.id, [n.x, n.y]));
      });
      drag = { type: 'gmove', id, start: p, origG, origN, moved: false, snap: snap() };
      ev.preventDefault(); render(); buildInspector(); return;
    }
    const additive = ev.shiftKey || ev.ctrlKey || ev.metaKey;
    if (!additive) {
      const had = S.selN.size || S.selE.size || S.selG.size;
      clearSel();
      if (had) { render(); buildInspector(); }
    }
    if (!additive) {
      drag = { type: 'pan', sx: ev.clientX, sy: ev.clientY, vx: S.view.x, vy: S.view.y };
      svg.classList.add('panning');
      return;
    }
    // Shift + drag starts a fresh box selection; Ctrl/Cmd + drag adds the box to what is already selected
    const keep = ev.ctrlKey || ev.metaKey;
    if (!keep && (S.selN.size || S.selE.size || S.selG.size)) { clearSel(); render(); buildInspector(); }
    drag = { type: 'marquee', start: p, cur: p, baseN: keep ? new Set(S.selN) : new Set() };
  });

  // hovering a shared object shows its folded access arrows
  svg.addEventListener('pointerover', ev => {
    const id = (ev.target as Element).closest<HTMLElement>('[data-node]')?.dataset.node || null;
    const n = id ? nodeById(id) : null, want = n?.kind === 'shared' && n.collapsed ? n.id : null;
    if (want !== S.hover) { S.hover = want; render(); }
  });
  svg.addEventListener('pointermove', ev => {
    if (!pointers.has(ev.pointerId)) return;
    pointers.set(ev.pointerId, [ev.clientX, ev.clientY]);
    if (pinch && pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      const d = Math.hypot(a[0] - b[0], a[1] - b[1]), c: Pt = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      S.view.x += c[0] - pinch.c[0]; S.view.y += c[1] - pinch.c[1];
      zoomAt(c[0], c[1], d / pinch.d);
      pinch = { d, c }; return;
    }
    if (!drag) return;
    if (drag.type === 'pan') { S.view.x = drag.vx + ev.clientX - drag.sx; S.view.y = drag.vy + ev.clientY - drag.sy; applyView(); return; }
    edgeScroll.cx = ev.clientX; edgeScroll.cy = ev.clientY; edgeScroll.alt = ev.altKey;
    dragTo(ev.clientX, ev.clientY, ev.altKey);
    if (!edgeScroll.raf) edgeScroll.raf = requestAnimationFrame(edgeTick);
  });

  function endPointer(ev: PointerEvent): void {
    pointers.delete(ev.pointerId);
    if (pinch) { if (pointers.size < 2) pinch = null; return; }
    if (!drag) return;
    const d = drag; drag = null;
    svg.classList.remove('panning', 'linking');
    overlay.innerHTML = '';
    if (d.type === 'pan') persistViewSoon();
    if (d.type === 'pan' && d.clickGroup && Math.hypot(ev.clientX - d.sx, ev.clientY - d.sy) < 4 && groupById(d.clickGroup)) {
      S.selG = new Set([d.clickGroup]); render(); buildInspector();
    }
    if (d.type === 'move' && d.moved) {
      // lanes put in another order by hand: from now on the start tree no longer reorders them
      const dd = doc();
      if (d.order && dd.laneOrder !== 'manual' && unitOrder(dd, computeGeom(dd)) !== d.order) {
        dd.laneOrder = 'manual';
        toast('Lane order is now yours. "Order lanes by start tree" puts it back.');
      }
      changed();
    }
    if (d.type === 'marquee') buildInspector();
    if (['anchor', 'edgeShift', 'resize', 'gmove', 'gresize'].includes(d.type) && d.moved) { changed(); buildInspector(); }
    if (d.type === 'link') {
      world.querySelectorAll('.nd.hot, .grp.hot').forEach(el => el.classList.remove('hot'));
      const lt = linkTarget(ev.clientX, ev.clientY, d.from), tgt = lt?.id || null;
      if (tgt && (tgt !== d.from || d.moved > 40)) {
        pushUndo();
        const e = addEdge(d.from, tgt, lt!.group ? 'note' : undefined);
        if (e) { S.selE = new Set([e.id]); S.selN.clear(); S.selG.clear(); changed(); buildInspector(); } else S.undo.pop();
      } else if (!tgt && d.moved > 40 && newBoxKind(d.from)) {
        // dropped on empty canvas: a new box of the same family, already connected
        const before = snap();
        const n = addNode(newBoxKind(d.from)!, d.cur);
        if (!n) return;
        S.undo.pop(); pushUndo(before);
        const e = addEdge(d.from, n.id);
        S.selN = new Set([n.id]); S.selE.clear(); S.selG.clear();
        if (e) changed();
        buildInspector(true);
      }
    }
  }
  svg.addEventListener('pointerup', endPointer);
  svg.addEventListener('pointercancel', endPointer);

  svg.addEventListener('dblclick', ev => {
    const t = ev.target as Element;
    const grEl = t.closest<HTMLElement>('[data-group]');
    if (grEl && !t.closest('[data-ghandle]')) { S.selG = new Set([grEl.dataset.group!]); S.selN.clear(); S.selE.clear(); render(); buildInspector(true); return; }
    const eh = t.closest<HTMLElement>('[data-ehandle]');
    if (eh) {
      const e = edgeById(eh.dataset.edge!), key = eh.dataset.ehandle === 'from' ? 'fromAnchor' : 'toAnchor';
      if (e?.[key]) { pushUndo(); delete e[key]; changed(); buildInspector(); }
      return;
    }
    const nodeEl = t.closest<HTMLElement>('[data-node]');
    if (nodeEl) { S.selN = new Set([nodeEl.dataset.node!]); S.selE.clear(); S.selG.clear(); render(); buildInspector(true); return; }
    if (t.closest('[data-edge]')) { setTimeout(() => ($('#iLabel') as HTMLInputElement | null)?.focus(), 0); return; }
    // empty canvas: deliberately nothing, so quick clicks never create stray classes
  });
  svg.addEventListener('wheel', ev => {
    ev.preventDefault();
    const dy = ev.deltaMode === 1 ? ev.deltaY * 33 : ev.deltaY;
    zoomAt(ev.clientX, ev.clientY, Math.exp(-dy * (ev.ctrlKey ? 0.01 : 0.0015)));
  }, { passive: false });
  svg.addEventListener('contextmenu', ev => {
    ev.preventDefault();
    const nodeEl = (ev.target as Element).closest<HTMLElement>('[data-node]'), n = nodeEl ? nodeById(nodeEl.dataset.node!) : null;
    if (!n || S.inst || !(isArchKind(n.kind) || ['class', 'interface', 'abstract', 'enum', 'record'].includes(n.kind))) return;
    if (!S.selN.has(n.id) || S.selN.size !== 1) { S.selN = new Set([n.id]); S.selE.clear(); S.selG.clear(); render(); buildInspector(); }
    hooks.boxMenu(n.id, { x: ev.clientX, y: ev.clientY });
  });

  initKeyboard();
  initPalette();
}

/* dragging near the canvas edge slowly scrolls the view: short delay, gentle ramp, quadratic falloff */
const edgeScroll = { raf: 0, cx: 0, cy: 0, alt: false, since: 0 };
function edgeTick(t: number): void {
  edgeScroll.raf = 0;
  if (!drag || drag.type === 'pan') { edgeScroll.since = 0; return; }
  const active = ['move', 'anchor', 'edgeShift', 'resize', 'gmove', 'gresize'].includes(drag.type) ? drag.moved : drag.type === 'link' ? drag.moved > 6 : drag.cur !== drag.start;
  const r = refs.svg.getBoundingClientRect(), Z = 56, MAX = 4;
  const f = (d: number) => d < Z ? Math.pow(1 - Math.max(d, 0) / Z, 2) : 0;
  const { cx, cy } = edgeScroll;
  const vx = f(cx - r.left) - f(r.right - cx), vy = f(cy - r.top) - f(r.bottom - cy);
  if (active && (vx || vy)) {
    if (!edgeScroll.since) edgeScroll.since = t;
    const ramp = clamp((t - edgeScroll.since - 250) / 700, 0, 1);
    if (ramp > 0) {
      S.view.x += vx * MAX * ramp; S.view.y += vy * MAX * ramp;
      applyView(); dragTo(cx, cy, edgeScroll.alt);
    }
  } else edgeScroll.since = 0;
  edgeScroll.raf = requestAnimationFrame(edgeTick);
}

function dragTo(clientX: number, clientY: number, alt: boolean): void {
  const p = toWorld(clientX, clientY), { world, overlay } = refs;
  if (drag.type === 'move') {
    const dx = p[0] - drag.start[0], dy = p[1] - drag.start[1];
    if (!drag.moved && Math.hypot(dx, dy) * S.view.k < 3) return;
    if (!drag.moved) { pushUndo(drag.snap); drag.moved = true; }
    const free = alt;
    drag.orig.forEach(([ox, oy]: Pt, id: string) => {
      const n = nodeById(id); if (!n) return;
      n.x = free ? ox + dx : Math.round((ox + dx) / 10) * 10;
      n.y = free ? oy + dy : Math.round((oy + dy) / 10) * 10;
    });
    render();
  } else if (drag.type === 'link') {
    drag.cur = p; drag.moved = Math.hypot(clientX - drag.sx, clientY - drag.sy);
    const lt = linkTarget(clientX, clientY, drag.from), tgt = lt?.id || null;
    world.querySelectorAll('.nd.hot, .grp.hot').forEach(el => el.classList.remove('hot'));
    let end: Pt = p;
    if (tgt && tgt !== drag.from) {
      world.querySelector(lt!.group ? `[data-group="${tgt}"]` : `[data-node="${tgt}"]`)?.classList.add('hot');
      end = clipRect(S.geom.get(tgt)!, drag.start[0], drag.start[1]);
    }
    const s = clipRect(S.geom.get(drag.from)!, end[0], end[1]);
    overlay.innerHTML = `<path class="tmp-link" d="M${s[0]},${s[1]} L${end[0]},${end[1]}"/>`;
  } else if (drag.type === 'anchor') {
    const e = edgeById(drag.edge); if (!e) return;
    const g = S.geom.get(drag.which === 'from' ? e.from : e.to); if (!g) return;
    if (!drag.moved) {
      pushUndo(drag.snap); drag.moved = true;
      // pin the other end where it is now, so only the grabbed end moves
      const other = drag.which === 'from' ? 'toAnchor' : 'fromAnchor', raw = S.edgeRaw.get(e.id);
      if (!e[other] && raw) e[other] = perimeterAnchor(S.geom.get(drag.which === 'from' ? e.to : e.from)!, drag.which === 'from' ? raw[raw.length - 1] : raw[0], true);
    }
    const oa = drag.which === 'from' ? e.toAnchor : e.fromAnchor, og = S.geom.get(drag.which === 'from' ? e.to : e.from);
    const alignTo = oa && og && !alt ? sidePoint(og, oa.side, oa.t) : null;
    e[drag.which === 'from' ? 'fromAnchor' : 'toAnchor'] = alt ? perimeterAnchor(g, p, true) : perimeterAnchor(g, p, false, alignTo);
    render();
  } else if (drag.type === 'gmove') {
    const dx = p[0] - drag.start[0], dy = p[1] - drag.start[1];
    if (!drag.moved) { if (Math.hypot(dx, dy) * S.view.k < 3) return; pushUndo(drag.snap); drag.moved = true; }
    const [gx0, gy0] = drag.origG.get(drag.id) || [0, 0];
    const ddx = (alt ? gx0 + dx : Math.round((gx0 + dx) / 10) * 10) - gx0, ddy = (alt ? gy0 + dy : Math.round((gy0 + dy) / 10) * 10) - gy0;
    drag.origG.forEach(([x, y]: Pt, id: string) => { const g = groupById(id); if (g) { g.x = x + ddx; g.y = y + ddy; } });
    drag.origN.forEach(([x, y]: Pt, id: string) => { const n = nodeById(id); if (n) { n.x = x + ddx; n.y = y + ddy; } });
    render();
  } else if (drag.type === 'gresize') {
    const gp = groupById(drag.id); if (!gp) return;
    const dx = p[0] - drag.start[0], dy = p[1] - drag.start[1];
    if (!drag.moved) { if (Math.hypot(dx, dy) * S.view.k < 2) return; pushUndo(drag.snap); drag.moved = true; }
    const r = (v: number) => alt ? Math.round(v) : Math.round(v / 10) * 10;
    const c = drag.corner as string, MINW = 120, MINH = 70;
    let x1 = drag.x0, y1 = drag.y0, x2 = drag.x0 + drag.w0, y2 = drag.y0 + drag.h0;
    if (c.includes('w')) x1 = Math.min(r(drag.x0 + dx), x2 - MINW); else x2 = Math.max(r(x2 + dx), x1 + MINW);
    if (c.includes('n')) y1 = Math.min(r(drag.y0 + dy), y2 - MINH); else y2 = Math.max(r(y2 + dy), y1 + MINH);
    Object.assign(gp, { x: x1, y: y1, w: x2 - x1, h: y2 - y1 });
    render();
  } else if (drag.type === 'resize') {
    const n = nodeById(drag.id); if (!n) return;
    const dx = p[0] - drag.start[0], dy = p[1] - drag.start[1];
    if (!drag.moved) { if (Math.hypot(dx, dy) * S.view.k < 2) return; pushUndo(drag.snap); drag.moved = true; }
    const r = (v: number) => alt ? Math.round(v) : Math.round(v / 10) * 10;
    if (n.kind === 'lane' || n.kind === 'tgroup') {
      // a lane keeps room for its header and at least one step
      const head = S.geom.get(n.id)?.lane?.headH || S.geom.get(n.id)?.tg?.headH || 60;
      n.w = Math.max(LANE_MIN_W, r(drag.w0 + dx)); n.h = Math.max(head + 60, r(drag.h0 + dy));
      render(); return;
    }
    n.w = Math.max(NOTE_MIN_W, r(drag.w0 + dx));
    // a mostly sideways drag keeps whatever height the user set before, so the text can reflow freely
    if (Math.abs(dy) * S.view.k < 6) { if (drag.hManual == null) delete n.h; else n.h = drag.hManual; }
    else n.h = Math.max(40, r(drag.h0 + dy));
    render();
  } else if (drag.type === 'edgeShift') {
    const e = edgeById(drag.edge); if (!e) return;
    const A = S.geom.get(e.from), B = S.geom.get(e.to); if (!A || !B) return;
    const dx = p[0] - drag.start[0], dy = p[1] - drag.start[1];
    if (!drag.moved) {
      if (Math.hypot(dx, dy) * S.view.k < 3) return;
      pushUndo(drag.snap); drag.moved = true;
      const raw = S.edgeRaw.get(e.id); if (!raw) return;
      if (!e.fromAnchor) e.fromAnchor = perimeterAnchor(A, raw[0], true);
      if (!e.toAnchor) e.toAnchor = perimeterAnchor(B, raw[raw.length - 1], true);
      drag.a0 = { ...e.fromAnchor }; drag.b0 = { ...e.toAnchor };
    }
    // both ends slide along their sides by the same amount; the source end lands on the 10px grid (Alt: free)
    const hz = (side: string) => side === 'top' || side === 'bottom';
    const slide = (g: { w: number; h: number }, a0: any, d: number) => ({ side: a0.side, t: clamp(a0.t + d / (hz(a0.side) ? g.w : g.h), 0.06, 0.94) });
    const ha = hz(drag.a0.side), hb = hz(drag.b0.side);
    let da = ha ? dx : dy;
    if (!alt) { const w0 = ha ? A.x + A.w * drag.a0.t : A.y + A.h * drag.a0.t; da = Math.round((w0 + da) / 10) * 10 - w0; }
    e.fromAnchor = slide(A, drag.a0, da);
    e.toAnchor = slide(B, drag.b0, ha === hb ? da : (hb ? dx : dy));
    render();
  } else if (drag.type === 'marquee') {
    drag.cur = p;
    const x = Math.min(drag.start[0], p[0]), y = Math.min(drag.start[1], p[1]), w = Math.abs(p[0] - drag.start[0]), h = Math.abs(p[1] - drag.start[1]);
    overlay.innerHTML = `<rect class="marquee" x="${x}" y="${y}" width="${w}" height="${h}" stroke-width="${1 / S.view.k}"/>`;
    S.selN = new Set(drag.baseN);
    doc().nodes.forEach(n => { const g = S.geom.get(n.id)!; if (g.x < x + w && g.x + g.w > x && g.y < y + h && g.y + g.h > y) S.selN.add(n.id); });
    render();
  }
}

/** the box a port drag into empty space creates: a class in class diagrams, the same kind in architecture */
function newBoxKind(from: string): RNode['kind'] | null {
  const t = doc().type || 'class', src = nodeById(from);
  if (t === 'class') return 'class';
  if (t === 'architecture') return src && isArchKind(src.kind) ? src.kind : 'component';
  return null;
}

function linkTarget(cx: number, cy: number, from: string): { id: string; group?: boolean } | null {
  const el = document.elementFromPoint(cx, cy);
  const nid = el?.closest<HTMLElement>('[data-node]')?.dataset.node || el?.closest<HTMLElement>('[data-lanebody]')?.dataset.lanebody;
  if (nid) return { id: nid };
  const gid = el?.closest<HTMLElement>('[data-group]')?.dataset.group;
  if (gid && nodeById(from)?.kind === 'note') return { id: gid, group: true };
  return null;
}

/* ---------- keyboard ---------- */
const typing = () => { const a = document.activeElement as HTMLElement | null; return !!a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.isContentEditable); };
function initKeyboard(): void {
  window.addEventListener('keydown', ev => {
    const mod = ev.ctrlKey || ev.metaKey;
    if (ev.key === 'Escape') {
      if (ui.importOpen()) { ui.closeImport(); return; }
      if (ui.closeMenus()) return;
      if (typing()) {
        // in the inspector, Escape closes it (and clears the selection); elsewhere it only leaves the field
        const inInsp = refs.insp.contains(document.activeElement);
        (document.activeElement as HTMLElement).blur();
        if (!inInsp) return;
      }
      if (S.seqSel.size) { S.seqSel.clear(); render(); buildInspector(); return; }
      if (document.body.classList.contains('zen') && !S.selN.size && !S.selE.size) { ui.toggleZen(); return; }
      clearSel(); render(); buildInspector(); return;
    }
    // Ctrl+S saves the project to its file even while typing
    if (mod && ev.key.toLowerCase() === 's') { ev.preventDefault(); ui.saveToFile(); return; }
    if (typing()) return;
    // the sidebar, menus and dialogs have their own keys; canvas shortcuts apply only outside them
    if ((ev.target as Element)?.closest?.('#side, .menu, .modal')) return;
    if (mod && ev.key.toLowerCase() === 'z') { ev.preventDefault(); ev.shiftKey ? redo() : undo(); return; }
    if (mod && ev.key.toLowerCase() === 'y') { ev.preventDefault(); redo(); return; }
    if (mod && ev.key.toLowerCase() === 'a') { ev.preventDefault(); S.selN = new Set(doc().nodes.map(n => n.id)); S.selE.clear(); S.selG.clear(); render(); buildInspector(); return; }
    if (mod && ev.key.toLowerCase() === 'c') { if (copySel()) toast('Copied'); return; }
    if (mod && ev.key.toLowerCase() === 'x') { if (copySel()) deleteSelection(); return; }
    if (mod && ev.key.toLowerCase() === 'v') { paste(); return; }
    if (mod && ev.key.toLowerCase() === 'd') { ev.preventDefault(); duplicate(); return; }
    if (ev.key === 'Delete' || ev.key === 'Backspace') { ev.preventDefault(); deleteSelection(); return; }
    if (ev.key === ' ' && !spaceDown) { spaceDown = true; refs.svg.classList.add('space'); ev.preventDefault(); return; }
    if (!mod && (ev.key === 'f' || ev.key === 'F')) { fitView(); return; }
    if (!mod && (ev.key === '+' || ev.key === '=')) { zoomCenter(1.2); return; }
    if (!mod && ev.key === '-') { zoomCenter(1 / 1.2); return; }
    const arrows: Record<string, Pt> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    if (arrows[ev.key] && S.selN.size && !ev.altKey) {
      ev.preventDefault();
      const s = ev.shiftKey ? 50 : 10, [dx, dy] = arrows[ev.key];
      pushUndo();
      S.selN.forEach(id => { const n = nodeById(id)!; n.x += dx * s; n.y += dy * s; });
      changed();
    }
  });
  window.addEventListener('keyup', ev => { if (ev.key === ' ') { spaceDown = false; refs.svg.classList.remove('space'); } });
}

/* toolbar buttons can also be dragged onto the canvas: the new element is created where it is dropped.
   A plain click still places it in the middle of the view. */
let palette: any = null, paletteQuietUntil = 0;
const overCanvas = (x: number, y: number) => { const el = document.elementFromPoint(x, y); return !!el && refs.svg.contains(el); };
function endPalette(ev: PointerEvent, cancel: boolean): void {
  const pl = palette; palette = null;
  if (!pl?.active) return;
  pl.ghost.remove(); document.body.classList.remove('pal-dragging');
  paletteQuietUntil = performance.now() + 400;   // the button's own click, if it fires, must not add a second element
  if (cancel || !overCanvas(ev.clientX, ev.clientY)) return;
  const p = toWorld(ev.clientX, ev.clientY);
  if (pl.kind === 'group') addGroup(p); else addNode(pl.kind, p);
}
function initPalette(): void {
  document.querySelectorAll<HTMLElement>('[data-add], #groupBtn').forEach(b => b.addEventListener('pointerdown', ev => {
    if (ev.button !== 0) return;
    paletteQuietUntil = 0;   // a fresh press is a fresh click
    palette = { btn: b, kind: b.dataset.add || 'group', sx: ev.clientX, sy: ev.clientY, id: ev.pointerId, active: false, ghost: null };
  }));
  window.addEventListener('pointermove', ev => {
    if (!palette || ev.pointerId !== palette.id) return;
    const dx = ev.clientX - palette.sx, dy = ev.clientY - palette.sy;
    if (!palette.active) {
      if (Math.hypot(dx, dy) < 6) return;
      if (ev.pointerType === 'touch' && Math.abs(dy) < Math.abs(dx)) { palette = null; return; }  // sideways swipe scrolls the toolbar
      palette.active = true; ui.closeMenus();
      const g = document.createElement('div');
      g.className = 'pal-ghost';
      g.innerHTML = palette.btn.innerHTML;
      g.querySelectorAll('svg:not(.eicon)').forEach(x => x.remove());
      if (!g.textContent!.trim()) g.append(palette.kind === 'group' ? 'Group' : KINDS[palette.kind as RNode['kind']].label);
      document.body.appendChild(g); palette.ghost = g;
      document.body.classList.add('pal-dragging');
    }
    palette.ghost.style.transform = `translate(${ev.clientX}px, ${ev.clientY}px)`;
    palette.ghost.classList.toggle('off', !overCanvas(ev.clientX, ev.clientY));
  });
  window.addEventListener('pointerup', ev => { if (palette && ev.pointerId === palette.id) endPalette(ev, false); });
  window.addEventListener('pointercancel', ev => { if (palette && ev.pointerId === palette.id) endPalette(ev, true); });
  $('#groupBtn').onclick = () => { if (performance.now() > paletteQuietUntil) addGroup(); };
  document.querySelectorAll<HTMLElement>('[data-add]').forEach(b => b.addEventListener('click', () => { if (performance.now() > paletteQuietUntil) addNode(b.dataset.add as RNode['kind']); }));
}

