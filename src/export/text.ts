import type { Doc } from '../core/doc';
import { contents, groupedNodes, parseLine, visibleGroups, type Geom } from '../core/geometry';
import type { DocTree, RNode } from '../core/doc';
import { ARCH, KINDS, arrowText, baseName } from '../core/vocab';
export { arrowText };
import { ARCH_KINDS, isArchKind, type ArchKind } from '../model/types';

/* Mermaid and PlantUML text: class diagrams (ported unchanged), architecture flowcharts and thread trees. */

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
  const t = doc.type === 'threads' ? doc.tree : undefined;
  if (t?.calls.length) out.push('the time order across threads (each thread keeps its own order)');
  if (t?.objects.some(o => o.collapsed)) out.push('folded frames (exported unfolded)');
  if (t?.objects.some(o => o.bornAt)) out.push('where each object is born');
  if (t?.calls.some(c => c.dx || c.dy)) out.push('boxes moved by hand');
  if (t?.check?.length) out.push('the To check list');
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

/* ---------- thread diagrams: a flowchart, one box per thread inside its object's frame ---------- */

const LANE_STYLE: Record<string, string> = {
  blue: 'fill:#E9EEFC,stroke:#A5B6EC', green: 'fill:#E6F3EC,stroke:#9ACDB4', amber: 'fill:#FAF1E0,stroke:#DDBE85', violet: 'fill:#F1EAFA,stroke:#C5ABE6',
  gray: 'fill:#EEF0F3,stroke:#BCC3CE', lemon: 'fill:#FBF7D2,stroke:#D9CA4E', rose: 'fill:#FCEBEE,stroke:#E6A4B0', teal: 'fill:#E0F2F8,stroke:#7FC2D9',
};
const KIND_WORD: Record<string, string> = { platform: 'platform', virtual: 'virtual', edt: 'Swing EDT', pool: 'pool' };
const LINE_WORD: Record<string, string> = { start: 'start', handoff: 'hand-off', stop: 'stop' };

/** the texts and ids both exporters share: frames, threads with their calls in order, and the lines */
function treeText(t: DocTree) {
  const ids = new Map<string, string>();
  t.objects.forEach((o, i) => ids.set(o.id, 'F' + (i + 1)));
  t.branches.forEach((b, i) => ids.set(b.id, 'T' + (i + 1)));
  t.calls.forEach((c, i) => ids.set(c.id, 'C' + (i + 1)));
  const obj = new Map(t.objects.map(o => [o.id, o]));
  const objName = (id: string) => { const o = obj.get(id); return o ? o.cls + (o.name ? ' · ' + o.name : '') : '?'; };
  const frame = (o: DocTree['objects'][number]) => objName(o.id) + (o.count ? ` (${o.count})` : '');
  const branch = (b: DocTree['branches'][number]) => `${b.name || 'thread'} · ${KIND_WORD[b.kind] || b.kind}`
    + (b.end === 'exit' ? ' · runs until exit' : b.end === 'end' ? ' · ends' + (b.reason?.trim() ? ': ' + b.reason.trim() : '') : '');
  const call = (c: DocTree['calls'][number]) => [objName(c.objectId), c.method || '?', c.via === 'callback' ? 'via callback' : '', c.guard?.length ? '[' + c.guard.join(', ') + ']' : ''].filter(Boolean);
  const line = (l: DocTree['lines'][number]) => LINE_WORD[l.type] + (l.how?.trim() ? ': ' + l.how.trim() : '');
  const callsOf = (bId: string) => t.calls.filter(c => c.branchId === bId);
  return { ids, frame, branch, call, line, callsOf };
}

export function toMermaidTree(doc: Doc): string {
  const t = doc.tree, L = ['flowchart LR'];
  if (!t) return L.join('\n');
  const X = treeText(t), id = (k: string) => X.ids.get(k) || 'X';
  const thread = (b: DocTree['branches'][number], ind: string) => {
    L.push(`${ind}subgraph ${id(b.id)}["${mq(X.branch(b))}"]`);
    L.push(`${ind}  direction LR`);
    const cs = X.callsOf(b.id);
    for (const c of cs) L.push(`${ind}  ${id(c.id)}["${X.call(c).map(mq).join('<br/>')}"]`);
    // keep the calls of one thread in their order, without drawing a line
    for (let i = 1; i < cs.length; i++) L.push(`${ind}  ${id(cs[i - 1].id)} ~~~ ${id(cs[i].id)}`);
    L.push(`${ind}end`);
    L.push(`${ind}style ${id(b.id)} ${LANE_STYLE[b.color] || LANE_STYLE.blue}`);
  };
  for (const o of t.objects) {
    const inside = t.branches.filter(b => b.objectId === o.id);
    if (!inside.length) continue;
    L.push(`  subgraph ${id(o.id)}["${mq(X.frame(o))}"]`);
    for (const b of inside) thread(b, '    ');
    L.push('  end');
  }
  for (const b of t.branches.filter(x => !x.objectId || !t.objects.some(o => o.id === x.objectId))) thread(b, '  ');
  const arrow: Record<string, string> = { start: '==>', handoff: '-.->', stop: '--x' };
  for (const l of t.lines) {
    const a = X.ids.get(l.from), b = X.ids.get(l.to);
    if (a && b) L.push(`  ${a} ${arrow[l.type]}|"${mq(X.line(l))}"| ${b}`);
  }
  return L.join('\n');
}

export function toPlantUmlTree(doc: Doc): string {
  const t = doc.tree, L = ['@startuml', 'left to right direction'];
  if (!t) { L.push('@enduml'); return L.join('\n'); }
  const X = treeText(t), id = (k: string) => X.ids.get(k) || 'X', q = (s: string) => s.replace(/"/g, "'").replace(/\r?\n/g, ' ');
  const thread = (b: DocTree['branches'][number], ind: string) => {
    L.push(`${ind}rectangle "${q(X.branch(b))}" as ${id(b.id)} {`);
    const cs = X.callsOf(b.id);
    for (const c of cs) L.push(`${ind}  rectangle "${X.call(c).map(q).join('\\n')}" as ${id(c.id)}`);
    for (let i = 1; i < cs.length; i++) L.push(`${ind}  ${id(cs[i - 1].id)} -[hidden]-> ${id(cs[i].id)}`);
    L.push(`${ind}}`);
  };
  for (const o of t.objects) {
    const inside = t.branches.filter(b => b.objectId === o.id);
    if (!inside.length) continue;
    L.push(`rectangle "${q(X.frame(o))}" as ${id(o.id)} {`);
    for (const b of inside) thread(b, '  ');
    L.push('}');
  }
  for (const b of t.branches.filter(x => !x.objectId || !t.objects.some(o => o.id === x.objectId))) thread(b, '');
  const arrow: Record<string, string> = { start: '==>', handoff: '..>', stop: '-[#C2371F]->' };
  for (const l of t.lines) {
    const a = X.ids.get(l.from), b = X.ids.get(l.to);
    if (a && b) L.push(`${a} ${arrow[l.type]} ${b} : ${q(X.line(l))}`);
  }
  L.push('@enduml');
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
