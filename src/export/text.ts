import type { Doc } from '../core/doc';
import { contents, groupedNodes, parseLine, visibleGroups, type Geom } from '../core/geometry';
import type { RNode } from '../core/doc';
import { ARCH, KINDS, baseName } from '../core/vocab';
import { ARCH_KINDS, isArchKind, type ArchKind } from '../model/types';

/* Mermaid and PlantUML text: class diagrams (ported unchanged) and architecture flowcharts. */

function textIds(doc: Doc): Record<string, string> {
  const used = new Set<string>(), ids: Record<string, string> = {};
  doc.nodes.forEach((n, i) => {
    const b = n.kind === 'note' ? 'N' + (i + 1) : (baseName(n).replace(/\W/g, '_') || 'C' + (i + 1));
    let k = b, j = 2;
    while (used.has(k)) k = b + '_' + j++;
    used.add(k); ids[n.id] = k;
  });
  return ids;
}
const nodeIn = (doc: Doc, id: string) => doc.nodes.find(n => n.id === id);

export function toMermaid(doc: Doc, geom: Map<string, Geom>): string {
  const ids = textIds(doc), L = ['classDiagram'], tl = (s: string) => s.replace(/</g, '~').replace(/>/g, '~');
  const mem = (raw: string) => { const p = parseLine(raw); return '    ' + (p.vis || '') + tl(p.text) + (p.st ? '$' : '') + (p.ab ? '*' : ''); };
  const G = groupedNodes(doc, geom), usedNs = new Set<string>();
  const emitNode = (n: RNode) => {
    if (n.kind === 'note') {
      const link = doc.edges.find(e => e.type === 'note' && (e.from === n.id || e.to === n.id));
      const other = link && nodeIn(doc, link.from === n.id ? link.to : link.from);
      L.push(`  note ${other && other.kind !== 'note' ? 'for ' + ids[other.id] + ' ' : ''}"${(n.text || '').replace(/"/g, "'").replace(/\n/g, '\\n')}"`); return;
    }
    const gen = ((n.name || '').match(/<(.*)>/) || [])[1];
    L.push(`  class ${ids[n.id]}${gen ? '~' + tl(gen) + '~' : ''} {`);
    const st = KINDS[n.kind].stereo; if (st) L.push(`    <<${st}>>`);
    (n.attrs || []).filter(l => l.trim()).forEach(l => L.push(mem(l)));
    (n.methods || []).filter(l => l.trim()).forEach(l => L.push(mem(l)));
    L.push('  }');
  };
  const emit = (n: RNode, ind: string) => {
    const L0 = L.length;
    emitNode(n);
    for (let i = L0; i < L.length; i++) L[i] = ind + L[i];
  };
  G.groups.forEach(({ gp, nodes }) => {
    const ns = (gp.label || 'Group').replace(/\W+/g, '_').replace(/^_+|_+$/g, '') || 'Group';
    let k = ns, j = 2;
    while (usedNs.has(k)) k = ns + '_' + j++;
    usedNs.add(k);
    L.push(`  namespace ${k} {`);
    nodes.forEach(n => emit(n, '  '));
    L.push('  }');
  });
  G.free.forEach(n => emit(n, ''));
  const ar: Record<string, string> = { inherit: '<|--', realize: '<|..', assoc: '--', directed: '-->', aggr: 'o--', comp: '*--', dep: '..>' };
  doc.edges.forEach(e => {
    let a = ids[e.from], b = ids[e.to], am = e.fromMult, bm = e.toMult;
    if (!a || !b || nodeIn(doc, e.from)?.kind === 'note' || nodeIn(doc, e.to)?.kind === 'note') return;
    if (e.type === 'inherit' || e.type === 'realize') { [a, b] = [b, a]; [am, bm] = [bm, am]; }
    L.push(`  ${a}${am ? ` "${am}"` : ''} ${ar[e.type]}${bm ? ` "${bm}"` : ''} ${b}${e.label ? ' : ' + e.label : ''}`);
  });
  return L.join('\n');
}

export function toPlantUml(doc: Doc, geom: Map<string, Geom>): string {
  const ids = textIds(doc), L = ['@startuml'];
  const kw: Record<string, string> = { class: 'class', abstract: 'abstract class', interface: 'interface', enum: 'enum', record: 'class' };
  const mem = (raw: string) => { const p = parseLine(raw); return '  ' + (p.st ? '{static} ' : '') + (p.ab ? '{abstract} ' : '') + (p.vis || '') + p.text; };
  const emitNode = (n: RNode) => {
    if (n.kind === 'note') { L.push(`note as ${ids[n.id]}\n  ${(n.text || '').split('\n').join('\n  ')}\nend note`); return; }
    const head = baseName(n) === n.name ? ids[n.id] : `"${n.name}" as ${ids[n.id]}`;
    L.push(`${kw[n.kind]} ${head}${n.kind === 'record' ? ' <<record>>' : ''} {`);
    (n.attrs || []).filter(l => l.trim()).forEach(l => L.push(mem(l)));
    (n.methods || []).filter(l => l.trim()).forEach(l => L.push(mem(l)));
    L.push('}');
  };
  const G = groupedNodes(doc, geom);
  G.groups.forEach(({ gp, nodes }, gi) => {
    ids[gp.id] = 'G' + (gi + 1);
    L.push(`package "${(gp.label || 'Group').replace(/"/g, "'")}" as ${ids[gp.id]} {`);
    const L0 = L.length;
    nodes.forEach(emitNode);
    for (let i = L0; i < L.length; i++) L[i] = '  ' + L[i].replace(/\n/g, '\n  ');
    L.push('}');
  });
  G.free.forEach(emitNode);
  const ar: Record<string, string> = { inherit: '--|>', realize: '..|>', assoc: '--', directed: '-->', aggr: 'o--', comp: '*--', dep: '..>' };
  doc.edges.forEach(e => {
    const a = ids[e.from], b = ids[e.to]; if (!a || !b) return;
    const isNote = nodeIn(doc, e.from)?.kind === 'note' || nodeIn(doc, e.to)?.kind === 'note';
    L.push(`${a}${e.fromMult ? ` "${e.fromMult}"` : ''} ${isNote ? '..' : ar[e.type]}${e.toMult ? ` "${e.toMult}"` : ''} ${b}${e.label ? ' : ' + e.label : ''}`);
  });
  L.push('@enduml');
  return L.join('\n');
}

/* ---------- architecture diagrams: a Mermaid flowchart ---------- */

/** each architecture kind has its own Mermaid shape, so the exported chart keeps the meanings */
const FLOW_SHAPE: Record<ArchKind, [string, string]> = {
  component: ['[', ']'], container: ['(', ')'], database: ['[(', ')]'],
  external: ['[[', ']]'], person: ['([', '])'], machine: ['{{', '}}'],
};
/** the light theme's colours for each kind */
const FLOW_STYLE: Record<ArchKind, string> = {
  component: 'fill:#EDF1FC,stroke:#2F55D4', container: 'fill:#E1F2F4,stroke:#0A7584', database: 'fill:#E4F3EB,stroke:#12805A',
  external: 'fill:#EEF0F3,stroke:#4C5566', person: 'fill:#F1E9FA,stroke:#7C44BD', machine: 'fill:#FAF1E1,stroke:#9C620A',
};
const RESERVED = /^(end|graph|subgraph|flowchart|class|classdef|style|linkstyle|click|direction|default)$/i;

/** text inside a quoted Mermaid label: quotes and angle brackets become entities, lines become <br/> */
const mq = (s: string): string => s.replace(/#/g, '#35;').replace(/"/g, '#quot;').replace(/</g, '#lt;').replace(/>/g, '#gt;').replace(/\r?\n/g, '<br/>');

export function toMermaidFlow(doc: Doc, geom: Map<string, Geom>): string {
  const boxes = doc.nodes.filter(n => isArchKind(n.kind));
  const ids: Record<string, string> = {}, used = new Set<string>();
  boxes.forEach((n, i) => {
    let b = (n.name || '').replace(/\W+/g, '_').replace(/^_+|_+$/g, '') || 'N' + (i + 1);
    if (RESERVED.test(b) || /^\d/.test(b)) b = 'n_' + b;
    let k = b, j = 2;
    while (used.has(k.toLowerCase())) k = b + '_' + j++;
    used.add(k.toLowerCase()); ids[n.id] = k;
  });
  const L = ['flowchart LR'];
  const node = (n: RNode, ind: string) => {
    const k = n.kind as ArchKind, [o, c] = FLOW_SHAPE[k];
    const parts = [mq(n.name || ' '), mq('[' + ARCH[k].short + ((n.tech || '').trim() ? ': ' + (n.tech || '').trim() : '') + ']')];
    if ((n.description || '').trim()) parts.push(mq((n.description || '').trim()));
    L.push(`${ind}${ids[n.id]}${o}"${parts.join('<br/>')}"${c}`);
  };
  // groups become subgraphs, nested the way the frames are nested on the canvas
  const G = groupedNodes(doc, geom), gs = visibleGroups(doc);
  const parentOf = new Map<string, string | null>();
  for (const gp of gs) {
    const outer = gs.filter(o => o !== gp && contents(doc, geom, o).groups.includes(gp)).sort((a, b) => a.w * a.h - b.w * b.h)[0];
    parentOf.set(gp.id, outer?.id ?? null);
  }
  const nodesOf = new Map(G.groups.map(x => [x.gp.id, x.nodes.filter(n => isArchKind(n.kind))]));
  const gid = new Map(gs.map((g, i) => [g.id, 'G' + (i + 1)]));
  const holdsBoxes = (id: string): boolean => (nodesOf.get(id)?.length || 0) > 0 || gs.some(g => parentOf.get(g.id) === id && holdsBoxes(g.id));
  const emitGroup = (id: string, ind: string) => {
    const gp = gs.find(g => g.id === id)!;
    L.push(`${ind}subgraph ${gid.get(id)}["${mq(gp.label || 'Group')}"]`);
    for (const n of nodesOf.get(id) || []) node(n, ind + '  ');
    for (const g of gs) if (parentOf.get(g.id) === id && holdsBoxes(g.id)) emitGroup(g.id, ind + '  ');
    L.push(`${ind}end`);
  };
  for (const g of gs) if (parentOf.get(g.id) === null && holdsBoxes(g.id)) emitGroup(g.id, '  ');
  for (const n of G.free) if (isArchKind(n.kind)) node(n, '  ');
  for (const e of doc.edges) {
    const a = ids[e.from], b = ids[e.to];
    if (!a || !b) continue;
    const arrow = e.type === 'async' ? '-.->' : '-->';
    L.push(`  ${a} ${arrow}${e.label ? `|"${mq(e.label)}"|` : ''} ${b}`);
  }
  for (const k of ARCH_KINDS) {
    const of = boxes.filter(n => n.kind === k).map(n => ids[n.id]);
    if (!of.length) continue;
    L.push(`  classDef ${k} ${FLOW_STYLE[k]},color:#171E2C`);
    L.push(`  class ${of.join(',')} ${k}`);
  }
  return L.join('\n');
}
