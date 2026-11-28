import type { EdgeType } from '../core/doc';
import { ARCH, EDGE_TYPES_FOR, ETYPES, KINDS } from '../core/vocab';
import { ARCH_KINDS, type ArchKind } from '../model/types';
import { ARCH_ICONS, ELEMENT_ICONS, THREAD_ICONS } from './icons';
import { edgePref } from './menus';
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
/** diagram types still to come, and what they will hold (every type is available now) */
const COMING: Partial<Record<DiagramType, string>> = {};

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
  if (type === 'sequence') {
    return `${title}<h3>Participants</h3>
      <div class="li arch"><span class="aic tic">${THREAD_ICONS.participant}</span><span>Participant<span class="meaning">a class or component, a thread (in its lane colour), or anything outside; time runs down its dashed lifeline</span></span></div>
      <div class="li arch"><span class="aic tic"><svg viewBox="0 0 16 16"><rect x="6" y="1.5" width="4" height="13" rx="1" fill="none" stroke="currentColor" stroke-width="1.3"/></svg></span><span>Activation bar<span class="meaning">busy: from a call until its return</span></span></div>
      <h3>Messages</h3>${lineItem('msgSync')}${lineItem('msgAsync')}${lineItem('msgReturn')}
      <h3>Frames</h3>
      <div class="li"><span class="lg-fk">alt</span>one of several branches, split by dashed lines</div>
      <div class="li"><span class="lg-fk">loop</span>repeats while the condition holds</div>
      <div class="li"><span class="lg-fk">opt</span>happens only if the condition holds</div>
      ${kindItem('Note', 'kdot note')}
      <p>Drag from one lifeline to another to send a message; drag a message up or down to move it; select messages and pick a frame to wrap them.</p>`;
  }
  if (type === 'state') {
    return `${title}<h3>States</h3>
      <div class="li arch"><span class="aic tic">${THREAD_ICONS.state}</span><span>State<span class="meaning">a stage in the lifecycle</span></span></div>
      <div class="li arch"><span class="aic tic">${THREAD_ICONS.initial}</span><span>Start<span class="meaning">where the lifecycle begins</span></span></div>
      <div class="li arch"><span class="aic tic">${THREAD_ICONS.final}</span><span>End<span class="meaning">where it is over</span></span></div>
      <h3>Lines</h3>${lineItem('transition')}${lineItem('note', 'to a note')}`;
  }
  if (type === 'threads') {
    const chip = (cls: string, text: string, tip: string) => `<div class="li arch"><span class="lg-chip ${cls}">${text}</span><span class="meaning" style="margin-top:2px">${tip}</span></div>`;
    return `${title}<h3>Lanes</h3>
      <div class="li arch"><span class="aic tic">${THREAD_ICONS.lane}</span><span>Lane<span class="meaning">a thread type: name, kind · how many, and what starts and ends it</span></span></div>
      <div class="li arch"><span class="aic tic">${THREAD_ICONS.tgroup}</span><span>Thread group<span class="meaning">lanes and objects that come together, e.g. one client connection; the group says how many</span></span></div>
      <div class="li arch"><span class="aic tic">${THREAD_ICONS.inst}</span><span>Stacked header<span class="meaning">several run at once: 1 per client, a pool</span></span></div>
      <div class="li arch"><span class="aic tic">${THREAD_ICONS.step}</span><span>Step<span class="meaning">code that runs on that thread: class and method</span></span></div>
      <h3>Shared objects</h3>
      <div class="li arch"><span class="aic tic">${THREAD_ICONS.shared}</span><span>Shared object<span class="meaning">an object several threads use, in the shared zone</span></span></div>
      ${chip('safe', 'immutable', 'never changes')}${chip('safe', 'volatile', 'writes are seen by other threads')}
      ${chip('safe', 'concurrent collection', 'ConcurrentHashMap, BlockingQueue…')}${chip('safe', 'synchronized / locked', 'guarded by a lock')}
      ${chip('confined', 'confined', 'only one thread uses it')}${chip('warn', '⚠ no thread-safety', 'several threads, no badge')}
      <h3>Hand-offs</h3>
      ${(['spawn', 'queue', 'invokeLater', 'signal', 'sharedVar', 'wait', 'callback'] as EdgeType[]).map(t => lineItem(t)).join('')}
      <p style="margin-top:4px">Callback: the code runs on the thread that calls it, not on the thread of the object it belongs to. Its step shows “via callback” in the lane that calls it.</p>
      <h3>Access</h3>
      ${lineItem('reads')}${lineItem('writes')}${lineItem('readwrite')}
      <p>Objects inside a group belong to one instance of it; the shared zone holds the rest. Instances shows each “1 per X” group or lane twice, with the names you give it. Arrows drawn there (in blue) join single instances and are kept with the diagram.</p>`;
  }
  if (type === 'architecture') {
    return `${title}<h3>Boxes</h3>
      ${ARCH_KINDS.map(k => `<div class="li arch"><span class="aic aic-${k}">${ARCH_ICONS[k]}</span><span>${KINDS[k].label}<span class="meaning">${ARCH[k].meaning}</span></span></div>`).join('')}
      <div class="li arch"><i class="kdot grp"></i><span>Boundary<span class="meaning">a zone things run in: a VM, a Docker network, a cloud account</span></span></div>
      <h3>Icons</h3><div class="li vis lg-icons">${Object.values(ELEMENT_ICONS).map(i => `<span class="vi"><svg viewBox="0 0 16 16" width="15" height="15">${i.body}</svg>${i.label}</span>`).join('')}</div>
      <div class="li arch"><i class="kdot note"></i><span>Note<span class="meaning">a comment</span></span></div>
      <h3>Lines</h3>
      ${lineItem('flow')}${lineItem('async')}${lineItem('note', 'to a note')}
      <p>Each box shows its name, then its kind and technology (“reverse proxy · nginx”), then an optional description. Arrows say what flows, with protocol and port: “connects (TLS 1.3 · TCP 9099)”.</p>`;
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
  // in architecture diagrams a group is a boundary (a VM, a network, a zone)
  const gl = document.querySelector('#groupBtn .lbl'); if (gl) gl.textContent = type === 'architecture' ? 'Boundary' : 'Group';
  $('#groupBtn').title = type === 'architecture' ? 'New boundary (wraps the selected boxes): a VM, a network, a zone' : 'New group (wraps the selected classes)';
  // new lines use the last line type chosen for this kind of diagram
  const lines = EDGE_TYPES_FOR[type];
  if (lines.length && !lines.includes(S.edgeMode)) {
    const saved = prefs.get(edgePref(type)) as typeof S.edgeMode | null;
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
