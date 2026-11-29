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
import { BADGE_HELP_TEXT, EDGE_HELP } from '../core/help';
import { esc } from '../core/vocab';
import { $, S, refs } from './state';

/* ------------------------------------------------------------------------------------------------
   Every diagram type has a legend: each shape, colour and line style has one meaning, listed here.
   The tools in the top bar follow the open diagram's type too.
   ------------------------------------------------------------------------------------------------ */

/** what the shapes of each later type will be, until their phase arrives */
/** diagram types still to come, and what they will hold (every type is available now) */
const COMING: Partial<Record<DiagramType, string>> = {};

let current: DiagramType = 'class';

/* By default the legend lists only what the open diagram uses; "Show all" lists every shape and line. */
const showAll = () => prefs.get('legendAll') === '1';
/** what the open diagram uses: node kinds, line types, badges and a few features (k:, e:, b:, f:) */
export function usedKeys(): Set<string> {
  const u = new Set<string>(), d = S.doc;
  if (!d) return u;
  for (const n of d.nodes) {
    u.add('k:' + n.kind);
    if (n.badge) u.add('b:' + n.badge);
    if (n.tags?.length) u.add('f:tags');
    if (n.kind === 'lane' && (n.multi === 'per' || n.multi === 'pool' || n.tkind === 'pool')) u.add('f:stacked');
    if (n.icon) u.add('i:' + n.icon);
    if (n.kind === 'shared' && !n.badge) u.add('b:none');
  }
  for (const e of d.edges) u.add('e:' + e.type);
  if (u.has('e:spawn')) u.add('f:fork');
  if (u.has('e:wait')) u.add('f:join');
  if (u.has('k:lane')) u.add('f:end');
  if ((d.groups || []).length) u.add('k:group');
  if (d.seq?.participants.length) u.add('k:participant');
  for (const r of d.seq?.rows || []) {
    if (r.kind === 'msg') { u.add('e:' + (r.type === 'sync' ? 'msgSync' : r.type === 'async' ? 'msgAsync' : 'msgReturn')); if (r.type === 'sync') u.add('f:activation'); }
    else if (r.kind === 'begin') u.add('f:' + r.frame);
    else if (r.kind === 'note') u.add('k:note');
  }
  if (refs.world?.querySelector('.bd-warn')) u.add('b:warn');
  return u;
}
let U: Set<string> | null = null;   // null: show everything
const has = (key: string) => !U || U.has(key);
/** an item, left out when the diagram does not use it */
const it = (key: string, html: string) => (has(key) ? html : '');
/** a heading with its items, left out when none of them is shown */
const sec = (title: string, items: string[]) => { const body = items.join(''); return body.trim() ? `<h3>${title}</h3>${body}` : ''; };
const help = (h?: string) => (h ? ` data-help="${esc(h)}"` : '');

const kindItem = (label: string, dot: string, hint = '', key = '') => it(key, `<div class="li"><i class="${dot}"></i>${label}${hint ? `<small>${hint}</small>` : ''}</div>`);
const lineItem = (t: EdgeType, hint = ETYPES[t].hint) => it('e:' + t, `<div class="li"${help(EDGE_HELP[t])}>${edgeIcon(t)}${ETYPES[t].label}${hint ? `<small>${hint}</small>` : ''}</div>`);
const COMMON = () => `${kindItem('Note', 'kdot note', '', 'k:note')}${kindItem('Group', 'kdot grp', 'a boundary', 'k:group')}`;

function legendHtml(type: DiagramType): string {
  const title = `<div class="lt">${TYPE_INFO[type].label}</div>`;
  if (type === 'class') {
    return `${title}${sec('Boxes', [
      kindItem('Class', 'kdot" style="--c:var(--k-class)', '', 'k:class'),
      kindItem('Interface', 'kdot" style="--c:var(--k-interface)', '', 'k:interface'),
      kindItem('Abstract class', 'kdot" style="--c:var(--k-abstract)', '', 'k:abstract'),
      kindItem('Enum', 'kdot" style="--c:var(--k-enum)', '', 'k:enum'),
      kindItem('Record', 'kdot" style="--c:var(--k-record)', '', 'k:record'),
      COMMON()])}
      ${sec('Lines', [...(['inherit', 'realize', 'assoc', 'directed', 'aggr', 'comp', 'dep'] as EdgeType[]).map(t => lineItem(t)), lineItem('note', 'to a note'),
        S.doc?.nodes.some(n => n.tags?.length) ? `<div class="li"><span style="display:inline-flex;gap:3px;margin:0 9px"><i class="lg-dot" style="background:var(--gt-blue)"></i><i class="lg-dot" style="background:var(--gt-green)"></i></span>Thread tags<small>runs on</small></div>` : ''])}
      <h3>Members</h3>
      <div class="li vis"><span class="vi"><b style="color:var(--v-pub)">+</b>public</span><span class="vi"><b style="color:var(--v-priv)">-</b>private</span><span class="vi"><b style="color:var(--v-prot)">#</b>protected</span><span class="vi"><b style="color:var(--v-pkg)">~</b>package</span></div>`;
  }
  if (type === 'sequence') {
    return `${title}${sec('Participants', [
      it('k:participant', `<div class="li arch"><span class="aic tic">${THREAD_ICONS.participant}</span><span>Participant<span class="meaning">a class or component, a thread (in its lane colour), or anything outside; time runs down its dashed lifeline</span></span></div>`),
      it('f:activation', `<div class="li arch"><span class="aic tic"><svg viewBox="0 0 16 16"><rect x="6" y="1.5" width="4" height="13" rx="1" fill="none" stroke="currentColor" stroke-width="1.3"/></svg></span><span>Activation bar<span class="meaning">busy: from a call until its return</span></span></div>`)])}
      ${sec('Messages', [lineItem('msgSync'), lineItem('msgAsync'), lineItem('msgReturn')])}
      ${sec('Frames', [
      it('f:alt', '<div class="li"><span class="lg-fk">alt</span>one of several branches, split by dashed lines</div>'),
      it('f:loop', '<div class="li"><span class="lg-fk">loop</span>repeats while the condition holds</div>'),
      it('f:opt', '<div class="li"><span class="lg-fk">opt</span>happens only if the condition holds</div>'),
      kindItem('Note', 'kdot note', '', 'k:note')])}
      <p>Drag from one lifeline to another to send a message; drag a message up or down to move it; select messages and pick a frame to wrap them.</p>`;
  }
  if (type === 'state') {
    return `${title}${sec('States', [
      it('k:state', `<div class="li arch"><span class="aic tic">${THREAD_ICONS.state}</span><span>State<span class="meaning">a stage in the lifecycle</span></span></div>`),
      it('k:initial', `<div class="li arch"><span class="aic tic">${THREAD_ICONS.initial}</span><span>Start<span class="meaning">where the lifecycle begins</span></span></div>`),
      it('k:final', `<div class="li arch"><span class="aic tic">${THREAD_ICONS.final}</span><span>End<span class="meaning">where it is over</span></span></div>`),
      kindItem('Note', 'kdot note', '', 'k:note')])}
      ${sec('Lines', [lineItem('transition'), lineItem('note', 'to a note')])}`;
  }
  if (type === 'threads') {
    const chip = (key: string, cls: string, text: string, tip: string) => it('b:' + key, `<div class="li arch"${help(BADGE_HELP_TEXT[key])}><span class="lg-chip ${cls}">${text}</span><span class="meaning" style="margin-top:2px">${tip}</span></div>`);
    return `${title}${sec('Lanes', [
      it('k:lane', `<div class="li arch"><span class="aic tic">${THREAD_ICONS.lane}</span><span>Lane<span class="meaning">a thread type: name, kind · how many, and what starts and ends it</span></span></div>`),
      it('k:tgroup', `<div class="li arch"><span class="aic tic">${THREAD_ICONS.tgroup}</span><span>Thread group<span class="meaning">lanes and objects that come together, e.g. one client connection; the group says how many. ▾ folds it into one box</span></span></div>`),
      it('f:stacked', `<div class="li arch"><span class="aic tic">${THREAD_ICONS.inst}</span><span>Stacked header<span class="meaning">several run at once: 1 per client, a pool</span></span></div>`),
      it('k:step', `<div class="li arch"><span class="aic tic">${THREAD_ICONS.step}</span><span>Step<span class="meaning">code that runs on that thread: class and method</span></span></div>`)])}
      ${sec('Shared objects', [
      it('k:shared', `<div class="li arch"><span class="aic tic">${THREAD_ICONS.shared}</span><span>Shared object<span class="meaning">an object several threads use, in the shared zone</span></span></div>`),
      chip('immutable', 'safe', 'immutable', 'never changes'), chip('volatile', 'safe', 'volatile', 'writes are seen by other threads'),
      chip('concurrent', 'safe', 'concurrent collection', 'ConcurrentHashMap, BlockingQueue…'), chip('locked', 'safe', 'synchronized / locked', 'guarded by a lock'),
      chip('confined', 'confined', 'confined', 'only one thread uses it'), chip('warn', 'warn', '⚠ no thread-safety', 'several threads, no badge')])}
      ${sec('Starting and ending', [
      it('f:fork', '<div class="li arch"><svg class="lg-bar" viewBox="0 0 40 16" width="40" height="16"><path d="M4,5 H36" stroke="currentColor" stroke-width="5" stroke-linecap="round"/><path d="M14,5 V15 M30,5 V15" stroke="currentColor" stroke-width="1.6"/></svg><span>Fork bar<span class="meaning">fork bar: these threads start here</span></span></div>'),
      it('f:end', '<div class="li arch"><svg class="lg-bar" viewBox="0 0 40 16" width="40" height="16"><path d="M20,0 V8" stroke="currentColor" stroke-width="1.6"/><path d="M8,9 H32" stroke="currentColor" stroke-width="4" stroke-linecap="round" opacity=".6"/></svg><span>End bar<span class="meaning">end bar: the thread ends here</span></span></div>'),
      it('f:join', '<div class="li arch"><svg class="lg-bar" viewBox="0 0 40 16" width="40" height="16"><path d="M14,0 V11 M30,0 V11" stroke="currentColor" stroke-width="1.6" stroke-dasharray="3 2"/><path d="M4,11 H36" stroke="currentColor" stroke-width="5" stroke-linecap="round"/></svg><span>Join bar<span class="meaning">join bar: waits here until they end</span></span></div>')])}
      ${sec('Hand-offs', [...(['queue', 'invokeLater', 'signal', 'sharedVar', 'wait', 'callback'] as EdgeType[]).map(t => lineItem(t)),
        has('e:callback') ? '<p style="margin-top:4px">Callback: the code runs on the thread that calls it, not on the thread of the object it belongs to. Its step shows “via callback” in the lane that calls it.</p>' : ''])}
      ${sec('Access', [lineItem('reads'), lineItem('writes'), lineItem('readwrite')])}
      <p>Objects inside a group belong to one instance of it; the shared zone holds the rest. Instances shows each “1 per X” group or lane twice, with the names you give it. Arrows drawn there (in blue) join single instances and are kept with the diagram.</p>`;
  }
  if (type === 'architecture') {
    const icons = Object.entries(ELEMENT_ICONS).filter(([k]) => has('i:' + k));
    return `${title}${sec('Boxes', [
      ...ARCH_KINDS.map(k => it('k:' + k, `<div class="li arch"><span class="aic aic-${k}">${ARCH_ICONS[k]}</span><span>${KINDS[k].label}<span class="meaning">${ARCH[k].meaning}</span></span></div>`)),
      it('k:group', '<div class="li arch"><i class="kdot grp"></i><span>Boundary<span class="meaning">a zone things run in: a VM, a Docker network, a cloud account</span></span></div>'),
      it('k:note', '<div class="li arch"><i class="kdot note"></i><span>Note<span class="meaning">a comment</span></span></div>')])}
      ${icons.length ? `<h3>Icons</h3><div class="li vis lg-icons">${icons.map(([, i]) => `<span class="vi"><svg viewBox="0 0 16 16" width="15" height="15">${i.body}</svg>${i.label}</span>`).join('')}</div>` : ''}
      ${sec('Lines', [lineItem('flow'), lineItem('async'), lineItem('note', 'to a note')])}
      <p>Each box shows its name, then its kind and technology (“reverse proxy · nginx”), then an optional description. Arrows say what flows, with protocol and port: “connects (TLS 1.3 · TCP 9099)”.</p>`;
  }
  return `${title}${sec('Boxes', [COMMON()])}${sec('Lines', [lineItem('note', 'to a note')])}
    <p>Coming in a later version: ${COMING[type] || ''}.</p>`;
}

let shownKey = '';
export function renderLegend(): void {
  const all = showAll();
  U = all ? null : usedKeys();
  shownKey = current + '|' + (U ? [...U].sort().join(',') : '*');
  let body = legendHtml(current);
  const empty = !all && !/<h3>/.test(body);
  if (empty) body += '<p>Nothing on this diagram yet. Show all lists every shape and line.</p>';
  $('#legend').innerHTML = body + `<label class="chk lg-all"><input type="checkbox" id="legendAll"${all ? ' checked' : ''}>Show all, not only what this diagram uses</label>`;
  U = null;
}
/** after each redraw: the legend follows what the diagram uses */
export function refreshLegend(): void {
  if ($('#legend').hidden) return;
  const key = current + '|' + (showAll() ? '*' : [...usedKeys()].sort().join(','));
  if (key !== shownKey) renderLegend();
}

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
  $('#layoutBtn').title = type === 'threads' ? 'Tidy up: undo the boxes you moved by hand' : 'Auto layout: arrange the boxes';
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
  $('#legend').addEventListener('change', ev => { if ((ev.target as HTMLElement).id === 'legendAll') { prefs.set('legendAll', (ev.target as HTMLInputElement).checked ? '1' : '0'); renderLegend(); } });
}
