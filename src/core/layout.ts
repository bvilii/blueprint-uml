import type { Doc, REdge, RGroup, RNode } from './doc';
import { computeGeom, contents, nodeGeom } from './geometry';
import { avg } from './vocab';

/* Automatic layout, ported unchanged: inheritance in layers, other relations pull boxes close. */

export function autoLayout(ns: RNode[], es: REdge[]): void {
  if (!ns.length) return;
  const ids = new Set(ns.map(n => n.id)), G = new Map(ns.map(n => [n.id, nodeGeom(n)]));
  const E = es.filter(e => ids.has(e.from) && ids.has(e.to) && e.from !== e.to);
  const up = new Map<string, string[]>(ns.map(n => [n.id, []])), weakIn = new Map<string, string[]>(ns.map(n => [n.id, []])), strong = new Set<string>();
  for (const e of E) {
    if (e.type === 'inherit' || e.type === 'realize') { up.get(e.from)!.push(e.to); strong.add(e.from); strong.add(e.to); }
    else weakIn.get(e.to)!.push(e.from);
  }
  const layer = new Map<string, number>(), vis = new Set<string>();
  const L = (id: string): number => {
    if (layer.has(id)) return layer.get(id)!;
    if (vis.has(id)) return 0; vis.add(id);
    let v = 0; for (const p of up.get(id)!) v = Math.max(v, L(p) + 1);
    vis.delete(id); layer.set(id, v); return v;
  };
  ns.forEach(n => L(n.id));
  const wl = new Map<string, number>(), wv = new Set<string>();
  const W = (id: string): number => {
    if (strong.has(id)) return layer.get(id)!;
    if (wl.has(id)) return wl.get(id)!;
    wv.add(id); let v = 0;
    for (const u of weakIn.get(id)!) if (!wv.has(u)) v = Math.max(v, W(u) + 1);
    wv.delete(id); wl.set(id, v); return v;
  };
  ns.forEach(n => { if (!strong.has(n.id)) layer.set(n.id, W(n.id)); });
  const used = [...new Set(layer.values())].sort((a, b) => a - b);
  const layers = used.map(l => ns.filter(n => layer.get(n.id) === l).map(n => n.id));
  const nbr = new Map<string, string[]>(ns.map(n => [n.id, []]));
  E.forEach(e => { nbr.get(e.from)!.push(e.to); nbr.get(e.to)!.push(e.from); });
  const li = new Map<string, number>(), pos = new Map<string, number>();
  layers.forEach((r, i) => r.forEach((id, j) => { li.set(id, i); pos.set(id, j); }));
  for (let it = 0; it < 8; it++) {
    const down = it % 2 === 0, order = layers.map((_, i) => down ? i : layers.length - 1 - i);
    for (const l of order) {
      const ref = down ? l - 1 : l + 1; if (ref < 0 || ref >= layers.length) continue;
      const bc = new Map(layers[l].map(id => { const nb = nbr.get(id)!.filter(x => li.get(x) === ref); return [id, nb.length ? avg(nb.map(x => pos.get(x)!)) : pos.get(id)!] as const; }));
      layers[l].sort((a, b) => bc.get(a)! - bc.get(b)!); layers[l].forEach((id, j) => pos.set(id, j));
    }
  }
  const MAXW = 1800, GX = 56, GY = 84, rows: string[][] = [];
  for (const r of layers) {
    let cur: string[] = [], w = 0;
    for (const id of r) { const gw = G.get(id)!.w; if (cur.length && w + gw > MAXW) { rows.push(cur); cur = []; w = 0; } cur.push(id); w += gw + GX; }
    if (cur.length) rows.push(cur);
  }
  const rowOf = new Map<string, number>(); rows.forEach((r, i) => r.forEach(id => rowOf.set(id, i)));
  const X = new Map<string, number>();
  const place = (row: string[], desired: Map<string, number>) => {
    let right = -Infinity;
    row.forEach(id => {
      const g = G.get(id)!; let x = desired.has(id) ? desired.get(id)! - g.w / 2 : (right === -Infinity ? 0 : right + GX);
      if (right !== -Infinity) x = Math.max(x, right + GX);
      X.set(id, x); right = x + g.w;
    });
    const diffs = row.filter(id => desired.has(id)).map(id => desired.get(id)! - (X.get(id)! + G.get(id)!.w / 2));
    if (diffs.length) { const sh = avg(diffs); row.forEach(id => X.set(id, X.get(id)! + sh)); }
  };
  const center = (id: string) => X.get(id)! + G.get(id)!.w / 2;
  const pass = (rowIdx: number, dirAbove: boolean) => {
    const row = rows[rowIdx], desired = new Map<string, number>();
    row.forEach(id => {
      const nb = nbr.get(id)!.filter(x => dirAbove ? rowOf.get(x)! < rowIdx : rowOf.get(x)! > rowIdx).filter(x => X.has(x));
      if (nb.length) desired.set(id, avg(nb.map(center)));
      else if (X.has(id)) desired.set(id, center(id));
    });
    place(row, desired);
  };
  rows.forEach((_, i) => pass(i, true));
  for (let i = rows.length - 2; i >= 0; i--) pass(i, false);
  for (let i = 1; i < rows.length; i++) pass(i, true);
  let y = 0;
  rows.forEach(r => {
    const h = Math.max(...r.map(id => G.get(id)!.h));
    r.forEach(id => { const n = ns.find(q => q.id === id)!; n.x = Math.round(X.get(id)! / 10) * 10; n.y = y; });
    y += h + GY;
  });
  const minX = Math.min(...ns.map(n => n.x)), minY = Math.min(...ns.map(n => n.y));
  ns.forEach(n => { n.x = n.x - minX + 40; n.y = n.y - minY + 40; });
}

/* each group is laid out on its own, then the groups (and the ungrouped rest) are placed side by side, wrapping into rows */
export function layoutClusters(clusters: { group: RGroup | null; nodes: RNode[] }[], edges: REdge[]): void {
  const PAD = 30, TABSPACE = 30, GAP = 80, MAXW = 2400;
  let x = 40, y = 40, rowH = 0;
  for (const c of clusters) {
    if (!c.nodes.length) continue;
    autoLayout(c.nodes, edges);
    const gs = c.nodes.map(n => nodeGeom(n));
    const b = { x1: Math.min(...gs.map(g => g.x)), y1: Math.min(...gs.map(g => g.y)), x2: Math.max(...gs.map(g => g.x + g.w)), y2: Math.max(...gs.map(g => g.y + g.h)) };
    const pad = c.group ? PAD : 0, top = c.group ? TABSPACE : 0;
    const w = Math.ceil((b.x2 - b.x1 + pad * 2) / 10) * 10, h = Math.ceil((b.y2 - b.y1 + pad * 2) / 10) * 10 + top;
    if (x > 40 && x + w > MAXW) { x = 40; y += rowH + GAP; rowH = 0; }
    const ox = x + pad - b.x1, oy = y + top + pad - b.y1;
    c.nodes.forEach(n => { n.x += ox; n.y += oy; });
    if (c.group) Object.assign(c.group, { x, y: y + top, w, h: h - top });
    x += w + GAP; rowH = Math.max(rowH, h);
  }
}

/** lays out the whole diagram, keeping every class inside the smallest group it sits in */
export function layoutAll(doc: Doc): void {
  const geom = computeGeom(doc);
  if (!(doc.groups || []).length) { autoLayout(doc.nodes, doc.edges); return; }
  const owner = new Map<string, RGroup | null>();
  doc.nodes.forEach(n => {
    let best: RGroup | null = null;
    (doc.groups || []).forEach(gp => { if (contents(doc, geom, gp).nodes.includes(n) && (!best || gp.w * gp.h < best.w * best.h)) best = gp; });
    owner.set(n.id, best);
  });
  const clusters: { group: RGroup | null; nodes: RNode[] }[] = (doc.groups || []).map(gp => ({ group: gp, nodes: doc.nodes.filter(n => owner.get(n.id) === gp) }));
  clusters.push({ group: null, nodes: doc.nodes.filter(n => !owner.get(n.id)) });
  layoutClusters(clusters, doc.edges);
}
