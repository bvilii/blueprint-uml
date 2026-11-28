import type { EdgeType } from '../core/doc';
import { ARCH, EDGE_TYPES_FOR, ETYPES, KINDS } from '../core/vocab';
import { ARCH_KINDS, type ArchKind } from '../model/types';
import { ARCH_ICONS, THREAD_ICONS } from './icons';
import { hooks } from './canvas';
import { TYPE_INFO } from '../model/tree';
import type { DiagramType } from '../model/types';
import { prefs } from '../store/kv';
import { edgeIcon } from './inspector';
import { $, S } from './state';

/* ------------------------------------------------------------------------------------------------
   Every diagram type has a legend: each shape, colour and line style has one meaning, listed here.
   The tools in the top bar follow the open diagram's type too.
   ------------------------------------------------------------------------------------------------ */

/** what the shapes of each later type will be, until their phase arrives */
const COMING: Partial<Record<DiagramType, string>> = {
  threads: 'Thread lanes, the classes that run in them and the hand-offs between them',
  sequence: 'Participants with lifelines, messages, activations and alt / loop / opt frames',
  state: 'States and the transitions between them',
};

let current: DiagramType = 'class';

const kindItem = (label: string, dot: string, hint = '') => `<div class="li"><i class="${dot}"></i>${label}${hint ? `<small>${hint}</small>` : ''}</div>`;
const lineItem = (t: EdgeType, hint = ETYPES[t].hint) => `<div class="li">${edgeIcon(t)}${ETYPES[t].label}${hint ? `<small>${hint}</small>` : ''}</div>`;
const COMMON = `${kindItem('Note', 'kdot note')}${kindItem('Group', 'kdot grp', 'a boundary')}`;

function legendHtml(type: DiagramType): string {
  const title = `<div class="lt">${TYPE_INFO[type].label}</div>`;
  if (type === 'class') {
    return `${title}<h3>Boxes</h3>
      ${kindItem('Class', 'kdot" style="--c:var(--k-class)')}
      ${kindItem('Interface', 'kdot" style="--c:var(--k-interface)')}
      ${kindItem('Abstract class', 'kdot" style="--c:var(--k-abstract)')}
      ${kindItem('Enum', 'kdot" style="--c:var(--k-enum)')}
      ${kindItem('Record', 'kdot" style="--c:var(--k-record)')}
      ${COMMON}
      <h3>Lines</h3>
      ${(['inherit', 'realize', 'assoc', 'directed', 'aggr', 'comp', 'dep'] as EdgeType[]).map(t => lineItem(t)).join('')}
      ${lineItem('note', 'to a note')}
      ${S.doc?.nodes.some(n => n.tags?.length) ? `<div class="li"><span style="display:inline-flex;gap:3px;margin:0 9px"><i class="lg-dot" style="background:var(--gt-blue)"></i><i class="lg-dot" style="background:var(--gt-green)"></i></span>Thread tags<small>runs on</small></div>` : ''}
      <h3>Members</h3>
      <div class="li vis"><span class="vi"><b style="color:var(--v-pub)">+</b>public</span><span class="vi"><b style="color:var(--v-priv)">-</b>private</span><span class="vi"><b style="color:var(--v-prot)">#</b>protected</span><span class="vi"><b style="color:var(--v-pkg)">~</b>package</span></div>`;
  }
  if (type === 'threads') {
    const chip = (cls: string, text: string, tip: string) => `<div class="li arch"><span class="lg-chip ${cls}">${text}</span><span class="meaning" style="margin-top:2px">${tip}</span></div>`;
    return `${title}<h3>Lanes</h3>
      <div class="li arch"><span class="aic tic">${THREAD_ICONS.lane}</span><span>Lane<span class="meaning">a thread type: name, kind · how many, and what starts and ends it</span></span></div>
      <div class="li arch"><span class="aic tic">${THREAD_ICONS.inst}</span><span>Stacked header<span class="meaning">several run at once: 1 per client, a pool</span></span></div>
      <div class="li arch"><span class="aic tic">${THREAD_ICONS.step}</span><span>Step<span class="meaning">code that runs on that thread: class and method</span></span></div>
      <h3>Shared objects</h3>
      <div class="li arch"><span class="aic tic">${THREAD_ICONS.shared}</span><span>Shared object<span class="meaning">an object several threads use, in the shared zone</span></span></div>
      ${chip('safe', 'immutable', 'never changes')}${chip('safe', 'volatile', 'writes are seen by other threads')}
      ${chip('safe', 'concurrent collection', 'ConcurrentHashMap, BlockingQueue…')}${chip('safe', 'synchronized / locked', 'guarded by a lock')}
      ${chip('confined', 'confined', 'only one thread uses it')}${chip('warn', '⚠ no thread-safety', 'several threads, no badge')}
      <h3>Hand-offs</h3>
      ${(['spawn', 'queue', 'invokeLater', 'signal', 'sharedVar', 'wait'] as EdgeType[]).map(t => lineItem(t)).join('')}
      <h3>Access</h3>
      ${lineItem('reads')}${lineItem('writes')}${lineItem('readwrite')}
      <p>Instances shows each “1 per X” lane as two example threads, A and B. Arrows drawn there (in blue) join single instances and are kept with the diagram.</p>`;
  }
  if (type === 'architecture') {
    return `${title}<h3>Boxes</h3>
      ${ARCH_KINDS.map(k => `<div class="li arch"><span class="aic aic-${k}">${ARCH_ICONS[k]}</span><span>${KINDS[k].label}<span class="meaning">${ARCH[k].meaning}</span></span></div>`).join('')}
      <div class="li arch"><i class="kdot grp"></i><span>Group<span class="meaning">a boundary: a VM, a network, a cluster</span></span></div>
      <div class="li arch"><i class="kdot note"></i><span>Note<span class="meaning">a comment</span></span></div>
      <h3>Lines</h3>
      ${lineItem('flow')}${lineItem('async')}${lineItem('note', 'to a note')}
      <p>Each box shows its name, then its kind and technology, then an optional description. Arrow labels say what flows (HTTPS, JDBC, events…).</p>`;
  }
  return `${title}<h3>Boxes</h3>${COMMON}<h3>Lines</h3>${lineItem('note', 'to a note')}
    <p>Coming in a later version: ${COMING[type] || ''}.</p>`;
}

export function renderLegend(): void { $('#legend').innerHTML = legendHtml(current); }

export function setLegend(on: boolean): void {
  $('#legend').hidden = !on;
  $('#legendBtn').classList.toggle('on', on);
  $('#legendBtn').setAttribute('aria-expanded', String(on));
  prefs.set('legend', on ? '1' : '0');
  if (on) renderLegend();
}

/** adapts the tools, the empty canvas and the legend to the open diagram's type */
export function applyType(type: DiagramType): void {
  current = type;
  document.body.dataset.dtype = type;
  // new lines use the last line type chosen for this kind of diagram
  const lines = EDGE_TYPES_FOR[type];
  if (lines.length && !lines.includes(S.edgeMode)) {
    const saved = prefs.get(type === 'architecture' ? 'edgeArch' : type === 'threads' ? 'edgeThreads' : 'edge') as typeof S.edgeMode | null;
    S.edgeMode = saved && lines.includes(saved) ? saved : lines[type === 'class' ? 3 : 0];
    hooks.updateEdgeBtn();
  }
  const p = $('#emptyTypeText');
  p.replaceChildren();
  if (COMING[type]) {
    const b = document.createElement('b'); b.textContent = TYPE_INFO[type].label;
    p.append(b, `Its own shapes arrive in a later version: ${(COMING[type] || '').toLowerCase()}. Notes and groups already work.`);
  }
  if (!$('#legend').hidden) renderLegend();
}

export function initLegend(): void {
  document.querySelectorAll<HTMLElement>('[data-aic]').forEach(el => { el.innerHTML = ARCH_ICONS[el.dataset.aic as ArchKind] || ''; });
  document.querySelectorAll<HTMLElement>('[data-tic]').forEach(el => { el.innerHTML = THREAD_ICONS[el.dataset.tic as keyof typeof THREAD_ICONS] || ''; });
  setLegend(prefs.get('legend') === '1');
  $('#legendBtn').onclick = () => setLegend($('#legend').hidden);
}
