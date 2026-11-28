import type { EdgeType } from '../core/doc';
import { ETYPES } from '../core/vocab';
import { TYPE_INFO } from '../model/tree';
import type { DiagramType } from '../model/types';
import { prefs } from '../store/kv';
import { edgeIcon } from './inspector';
import { $ } from './state';

/* ------------------------------------------------------------------------------------------------
   Every diagram type has a legend: each shape, colour and line style has one meaning, listed here.
   The tools in the top bar follow the open diagram's type too.
   ------------------------------------------------------------------------------------------------ */

/** what the shapes of each later type will be, until their phase arrives */
const COMING: Partial<Record<DiagramType, string>> = {
  architecture: 'Components, containers, databases, external systems and machines',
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
      <h3>Members</h3>
      <div class="li vis"><span class="vi"><b style="color:var(--v-pub)">+</b>public</span><span class="vi"><b style="color:var(--v-priv)">-</b>private</span><span class="vi"><b style="color:var(--v-prot)">#</b>protected</span><span class="vi"><b style="color:var(--v-pkg)">~</b>package</span></div>`;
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
  const p = $('#emptyTypeText');
  p.replaceChildren();
  if (type !== 'class') {
    const b = document.createElement('b'); b.textContent = TYPE_INFO[type].label;
    p.append(b, `Its own shapes arrive in a later version: ${(COMING[type] || '').toLowerCase()}. Notes and groups already work.`);
  }
  if (!$('#legend').hidden) renderLegend();
}

export function initLegend(): void {
  setLegend(prefs.get('legend') === '1');
  $('#legendBtn').onclick = () => setLegend($('#legend').hidden);
}
