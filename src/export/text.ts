import type { Doc } from '../core/doc';
import { contents, groupedNodes, laneInfo, parseLine, visibleGroups, type Geom } from '../core/geometry';
import { sharedStatus } from '../core/render';
import type { RNode } from '../core/doc';
import { ARCH, KINDS, arrowText, baseName } from '../core/vocab';
export { arrowText };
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

/** the diagram's "What this shows" line as a comment on top of the exported text (Mermaid %%, PlantUML ') */
export function withSummary(doc: Doc, code: string, lang: 'mermaid' | 'plantuml'): string {
  const sum = (doc.summary || '').replace(/\s+/g, ' ').trim();
  if (!sum) return code;
  if (lang === 'mermaid') return `%% What this shows: ${sum}\n${code}`;
  const nl = code.indexOf('\n');
  return nl < 0 ? `${code}\n' What this shows: ${sum}` : `${code.slice(0, nl)}\n' What this shows: ${sum}${code.slice(nl)}`;
}

/** what the Mermaid / PlantUML text leaves out of this diagram (the .blueprint.json file keeps all of it) */
export function notExported(doc: Doc): string[] {
  const out: string[] = [];
  if (doc.scenarios?.length) out.push('scenarios');
  if (doc.type === 'threads' && doc.edges.some(e => e.type === 'spawn')) out.push('the start tree');
  if (doc.nodes.some(n => n.kind === 'tgroup' && n.collapsed)) out.push('folded groups (exported unfolded)');
  if (doc.startHere) out.push('the Start here marker');
  return out;
}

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
  system: ['[', ']'], queue: ['[/', '/]'],
};
/** the light theme's colours for each kind */
const FLOW_STYLE: Record<ArchKind, string> = {
  component: 'fill:#EDF1FC,stroke:#2F55D4', container: 'fill:#E1F2F4,stroke:#0A7584', database: 'fill:#E4F3EB,stroke:#12805A',
  external: 'fill:#EEF0F3,stroke:#4C5566', person: 'fill:#F1E9FA,stroke:#7C44BD', machine: 'fill:#FAF1E1,stroke:#9C620A',
  system: 'fill:#E9EEFC,stroke:#2F55D4,stroke-width:2px', queue: 'fill:#FCEBEE,stroke:#B4304A',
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
    const arrow = e.type === 'async' ? '-.->' : '-->', text = arrowText(e);
    L.push(`  ${a} ${arrow}${text ? `|"${mq(text)}"|` : ''} ${b}`);
  }
  for (const k of ARCH_KINDS) {
    const of = boxes.filter(n => n.kind === k).map(n => ids[n.id]);
    if (!of.length) continue;
    L.push(`  classDef ${k} ${FLOW_STYLE[k]},color:#171E2C`);
    L.push(`  class ${of.join(',')} ${k}`);
  }
  return L.join('\n');
}

/* ---------- thread diagrams: a Mermaid flowchart, one subgraph per lane and one for shared objects ---------- */

const LANE_STYLE: Record<string, string> = {
  blue: 'fill:#E9EEFC,stroke:#A5B6EC', green: 'fill:#E6F3EC,stroke:#9ACDB4', amber: 'fill:#FAF1E0,stroke:#DDBE85', violet: 'fill:#F1EAFA,stroke:#C5ABE6',
  gray: 'fill:#EEF0F3,stroke:#BCC3CE', lemon: 'fill:#FBF7D2,stroke:#D9CA4E', rose: 'fill:#FCEBEE,stroke:#E6A4B0', teal: 'fill:#E0F2F8,stroke:#7FC2D9',
};
/** the Mermaid arrow for each thread arrow: [arrow, word shown before the label, reversed (points from the object to the thread)] */
const THREAD_ARROW: Record<string, [string, string, boolean]> = {
  spawn: ['-->', 'spawn', false], queue: ['==>', 'queue', false], invokeLater: ['-.->', 'invokeLater', false], signal: ['-.->', 'signal', false],
  sharedVar: ['-.->', 'volatile', false], wait: ['-->', 'wait', false], callback: ['-->', 'callback', false],
  reads: ['-.->', 'reads', true], writes: ['-.->', 'writes', false], readwrite: ['<-.->', 'reads / writes', false],
};

/** a step's box text; a step run through a callback says so, as on the canvas */
const stepText = (s: RNode): string => mq((s.name || 'Class') + (s.member ? '.' + s.member : '') + (s.via === 'callback' ? ' · via callback' : ''));

export function toMermaidThreads(doc: Doc, geom: Map<string, Geom>): string {
  const L = ['flowchart LR'], ids: Record<string, string> = {};
  const lanes = doc.nodes.filter(n => n.kind === 'lane').sort((a, b) => a.x - b.x);
  lanes.forEach((l, i) => { ids[l.id] = 'L' + (i + 1); });
  doc.nodes.filter(n => n.kind === 'step').forEach((n, i) => { ids[n.id] = 'S' + (i + 1); });
  const shared = doc.nodes.filter(n => n.kind === 'shared');
  shared.forEach((n, i) => { ids[n.id] = 'O' + (i + 1); });
  const warn: string[] = [];
  const object = (o: RNode, ind: string) => {
    const st = sharedStatus(doc, o), g = geom.get(o.id)?.shared;
    const parts = [mq(o.name || 'Object')];
    if (o.member) parts.push(mq(o.member));
    if (g?.owner) parts.push(mq(g.owner));
    parts.push(mq(st.cls === 'bd-warn' ? '⚠ ' + st.text : '[' + st.text + ']'));
    L.push(`${ind}${ids[o.id]}(["${parts.join('<br/>')}"])`);
    if (st.cls === 'bd-warn') warn.push(ids[o.id]);
  };
  const lane = (l: RNode, ind: string) => {
    // a lane in a group does not repeat the group's multiplicity
    L.push(`${ind}subgraph ${ids[l.id]}["${mq(l.name || 'thread')}<br/>${mq(geom.get(l.id)?.lane?.info || laneInfo(l))}"]`);
    L.push(`${ind}  direction TB`);
    const steps = doc.nodes.filter(n => n.kind === 'step' && n.lane === l.id).sort((a, b) => a.y - b.y);
    for (const s of steps) L.push(`${ind}  ${ids[s.id]}["${stepText(s)}"]`);
    L.push(`${ind}end`);
    L.push(`${ind}style ${ids[l.id]} ${LANE_STYLE[l.color || 'blue'] || LANE_STYLE.blue}`);
  };
  // thread groups: a subgraph holding their lanes and their own objects
  doc.nodes.filter(n => n.kind === 'tgroup').sort((a, b) => a.x - b.x).forEach((t, i) => {
    ids[t.id] = 'G' + (i + 1);
    L.push(`  subgraph ${ids[t.id]}["${mq(geom.get(t.id)?.tg?.info || t.name || 'group')}"]`);
    for (const l of lanes.filter(x => x.tgroup === t.id)) lane(l, '    ');
    for (const o of shared.filter(x => x.tgroup === t.id)) object(o, '    ');
    L.push('  end');
  });
  for (const l of lanes.filter(x => !x.tgroup)) lane(l, '  ');
  // steps outside every lane still appear
  for (const s of doc.nodes.filter(n => n.kind === 'step' && !n.lane)) L.push(`  ${ids[s.id]}["${stepText(s)}"]`);
  const global = shared.filter(o => !o.tgroup);
  if (global.length) {
    L.push('  subgraph SHARED["Shared objects"]');
    for (const o of global) object(o, '    ');
    L.push('  end');
  }
  for (const e of doc.edges) {
    const a = ids[e.from], b = ids[e.to], m = THREAD_ARROW[e.type];
    if (!a || !b || !m) continue;
    const text = m[1] + (e.label ? ': ' + e.label : '');
    const [x, y] = m[2] ? [b, a] : [a, b];
    L.push(`  ${x} ${m[0]}|"${mq(text)}"| ${y}`);
  }
  if (warn.length) { L.push('  classDef warn stroke:#C2371F,stroke-width:2px,color:#171E2C'); L.push(`  class ${warn.join(',')} warn`); }
  return L.join('\n');
}

/* ---------- sequence diagrams: Mermaid sequenceDiagram ---------- */

/** text after a colon in Mermaid: semicolons and # would end or escape it, line breaks become <br/> */
const ms = (s: string): string => s.replace(/#/g, '#35;').replace(/;/g, '#59;').replace(/\r?\n/g, '<br/>');

export function toMermaidSequence(doc: Doc): string {
  const parts = doc.seq?.participants || [], rows = doc.seq?.rows || [];
  const L = ['sequenceDiagram'], ids = new Map(parts.map((p, i) => [p.id, 'P' + (i + 1)]));
  for (const p of parts) L.push(`  participant ${ids.get(p.id)} as ${ms(p.name || 'participant')}`);
  // activations, as Mermaid writes them: + on the call that opens one, - on the return that closes it
  const open = new Map<string, number>();
  let ind = '  ';
  for (const r of rows) {
    if (r.kind === 'msg') {
      const a = ids.get(r.from), b = ids.get(r.to); if (!a || !b) continue;
      const arrow = r.type === 'sync' ? '->>' : r.type === 'async' ? '-)' : '-->>';
      let mark = '';
      if (r.type === 'sync' && r.from !== r.to) { mark = '+'; open.set(r.to, (open.get(r.to) || 0) + 1); }
      else if (r.type === 'return' && (open.get(r.from) || 0) > 0) { mark = '-'; open.set(r.from, open.get(r.from)! - 1); }
      L.push(`${ind}${a}${arrow}${mark}${b}: ${ms(r.label || ' ')}`);
    } else if (r.kind === 'note') {
      const over = r.over.map(o => ids.get(o)).filter(Boolean);
      if (over.length) L.push(`${ind}Note over ${over.join(',')}: ${ms(r.text || ' ')}`);
    } else if (r.kind === 'begin') { L.push(`${ind}${r.frame} ${ms(r.guard)}`); ind += '  '; }
    else if (r.kind === 'else') L.push(`${ind.slice(2)}else ${ms(r.guard)}`);
    else { ind = ind.slice(2) || '  '; L.push(`${ind}end`); }
  }
  // Mermaid refuses a diagram that leaves an activation open: close what is left
  for (const [p, n] of open) for (let i = 0; i < n; i++) L.push(`  deactivate ${ids.get(p)}`);
  return L.join('\n');
}

/* ---------- state diagrams: Mermaid stateDiagram-v2 ---------- */

export function toMermaidState(doc: Doc): string {
  const L = ['stateDiagram-v2'], ids = new Map<string, string>(), used = new Set<string>();
  doc.nodes.forEach((n, i) => {
    if (n.kind === 'initial' || n.kind === 'final') { ids.set(n.id, '[*]'); return; }
    if (n.kind !== 'state') return;
    let b = (n.name || '').replace(/\W+/g, '_').replace(/^_+|_+$/g, '') || 'S' + (i + 1);
    if (/^\d/.test(b) || RESERVED.test(b)) b = 's_' + b;
    let k = b, j = 2; while (used.has(k)) k = b + '_' + j++;
    used.add(k); ids.set(n.id, k);
    if (k !== n.name) L.push(`  state "${(n.name || k).replace(/"/g, "'")}" as ${k}`);
  });
  for (const e of doc.edges) {
    const a = ids.get(e.from), b = ids.get(e.to);
    if (!a || !b || e.type !== 'transition') continue;
    L.push(`  ${a} --> ${b}${e.label ? ': ' + ms(e.label) : ''}`);
  }
  return L.join('\n');
}
