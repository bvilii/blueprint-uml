import type { Doc } from '../core/doc';
import { groupedNodes, parseLine, type Geom } from '../core/geometry';
import type { RNode } from '../core/doc';
import { KINDS, baseName } from '../core/vocab';

/* Mermaid and PlantUML text for a class diagram, ported unchanged. */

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
