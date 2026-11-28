import type { Doc, RNode } from '../core/doc';
import { orderLanes, startTree, type StartNode } from '../core/threadView';
import { liveSteps, scenarioFromSequence } from '../core/scenario';
import { computeGeom } from '../core/geometry';
import { esc, ETYPES } from '../core/vocab';
import { TYPE_INFO } from '../model/tree';
import type { Project, Scenario } from '../model/types';
import { uid } from '../model/ids';
import { prefs } from '../store/kv';
import { applyView, beginEdit, centerOn, changed, hooks, pushUndo, render, touchEdit } from './canvas';
import { closeMenus, showMenu } from './menus';
import { ICON_CLOSE } from './inspector';
import { $, S, doc, refs, nodeById, toast } from './state';

/* ------------------------------------------------------------------------------------------------
   Help for a reader who opens a diagram for the first time:
   - the "What this shows" line at the top of every diagram;
   - the start tree of a thread diagram (who starts whom), a panel on the canvas;
   - scenarios: a named walk through the diagram, played one step at a time;
   - the project overview: every diagram with its summary and how they link;
   - one tooltip for everything that carries data-help.
   ------------------------------------------------------------------------------------------------ */

export const guideHooks = {
  project: (): Project | null => null,
  openDiagram: (_id: string): void => {},
};

/* ---------- summary line ---------- */
function syncSummary(): void {
  const inp = $<HTMLInputElement>('#sumInput');
  if (document.activeElement !== inp) inp.value = doc().summary || '';
}

/* ---------- start tree ---------- */
let treeHtml = '';
function treeItem(n: StartNode, depth: number): string {
  const l = n.lane, hidden = l.tgroup && nodeById(l.tgroup)?.collapsed;
  return `<li><button class="st-node${S.selN.has(l.id) ? ' on' : ''}" data-lane="${esc(l.id)}" style="--d:${depth}" title="Show this lane">
      <i class="st-dot" style="--c:var(--gt-${esc(l.color || 'blue')})"></i><span class="st-name">${esc(l.name || 'Thread')}</span><span class="st-info">${esc(n.info)}</span>${hidden ? '<span class="st-info">· in a folded group</span>' : ''}
    </button>${n.how ? `<div class="st-how" style="--d:${depth}">started by ${esc(n.how)}</div>` : ''}${n.unknown ? `<div class="st-how st-q" style="--d:${depth}" data-help="Nothing in this diagram starts this thread. Draw a spawn arrow to it, or fill in &quot;Started by&quot; in its inspector.">who starts this?</div>` : ''}
    ${n.children.length ? `<ul>${n.children.map(c => treeItem(c, depth + 1)).join('')}</ul>` : ''}</li>`;
}
function syncTree(): void {
  const el = $('#startTree'), d = doc();
  const roots = d.type === 'threads' && !S.inst ? startTree(d) : [];
  if (!roots.length) { if (!el.hidden) { el.hidden = true; treeHtml = ''; } return; }
  const open = prefs.get('stree') !== '0';
  const html = `<div class="st-head"><button class="st-fold" id="stFold" aria-expanded="${open}" title="${open ? 'Fold the start tree' : 'Show the start tree'}"><svg viewBox="0 0 16 16"><path d="${open ? 'M4 6l4 4 4-4' : 'M6 4l4 4-4 4'}" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>Who starts whom</button></div>
    ${open ? `<ul class="st-tree">${roots.map(r => treeItem(r, 0)).join('')}</ul>
    <button class="btn ghost st-order" id="stOrder" title="Parent on the left, the threads it starts right after it"${d.laneOrder === 'manual' ? '' : ' hidden'}>Order lanes by start tree</button>` : ''}`;
  el.hidden = false;
  if (html !== treeHtml) { treeHtml = html; el.innerHTML = html; }
}
function initTree(): void {
  const el = $('#startTree');
  el.addEventListener('click', ev => {
    const t = ev.target as Element;
    if (t.closest('#stFold')) { prefs.set('stree', prefs.get('stree') === '0' ? '1' : '0'); syncTree(); return; }
    if (t.closest('#stOrder')) { orderByTree(); return; }
    const b = t.closest<HTMLElement>('[data-lane]');
    if (!b) return;
    const l = nodeById(b.dataset.lane!);
    if (!l) return;
    // a lane in a folded group: show the group instead
    const id = l.tgroup && nodeById(l.tgroup)?.collapsed ? l.tgroup : l.id;
    S.selN = new Set([id]); S.selE.clear(); S.selG.clear();
    centerOn(id); render(); hooks.buildInspector();
  });
}
export function orderByTree(): void {
  const d = doc();
  pushUndo();
  const moved = orderLanes(d, computeGeom(d));
  delete d.laneOrder;
  changed();
  toast(moved ? 'Lanes ordered by the start tree' : 'The lanes already follow the start tree');
}

/* ---------- scenarios ---------- */
const scenarios = (): Scenario[] => doc().scenarios || [];
/** what a step points at, in words */
export function refLabel(d: Doc, ref: string): string {
  const name = (n?: RNode) => n ? (n.name || (n.text || '').split('\n')[0] || n.kind) : '?';
  const e = d.edges.find(x => x.id === ref);
  if (e) return `${name(d.nodes.find(n => n.id === e.from))} → ${name(d.nodes.find(n => n.id === e.to))} (${ETYPES[e.type]?.label.toLowerCase() || 'arrow'})`;
  const n = d.nodes.find(x => x.id === ref);
  if (n) return name(n);
  const p = d.seq?.participants.find(x => x.id === ref);
  if (p) return p.name || 'participant';
  const r = d.seq?.rows.find(x => x.id === ref);
  if (r?.kind === 'msg') { const pn = (id: string) => d.seq!.participants.find(x => x.id === id)?.name || '?'; return `${pn(r.from)} → ${pn(r.to)}: ${r.label || 'message'}`; }
  if (r?.kind === 'note') return 'note: ' + r.text.split('\n')[0];
  return 'removed from the diagram';
}
/** the one selected item a new step can point at */
function selectedRef(): string | null {
  if (doc().type === 'sequence') return S.seqSel.size === 1 ? [...S.seqSel][0] : null;
  if (S.selE.size === 1 && !S.selN.size) return [...S.selE][0];
  if (S.selN.size === 1 && !S.selE.size) return [...S.selN][0];
  return null;
}

function scenarioMenu(anchor: HTMLElement): void {
  const list = scenarios(), seq = doc().type === 'sequence';
  showMenu(anchor, `<div class="mh">Scenarios</div>
    ${list.length ? list.map(s => `<div class="sc-mi"><button class="mi" data-a="play:${esc(s.id)}"><svg viewBox="0 0 16 16"><path d="M5 3.5v9l7-4.5z" fill="currentColor"/></svg><span class="nm">${esc(s.name || 'Scenario')}</span><small>${s.steps.length} steps</small></button><button class="btn ib" data-a="edit:${esc(s.id)}" title="Edit this scenario" aria-label="Edit ${esc(s.name)}"><svg viewBox="0 0 16 16"><path d="M10.5 2.5l3 3-8 8H2.5v-3z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg></button></div>`).join('')
      : '<p class="mnote">A scenario walks a reader through the diagram one step at a time: one arrow or box per step, with a sentence about what happens.</p>'}
    <div class="msep"></div>
    <button class="mi" data-a="new"><svg viewBox="0 0 16 16"><path d="M8 3v10M3 8h10" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>New scenario</button>
    ${seq ? '<button class="mi" data-a="fromseq"><svg viewBox="0 0 16 16"><path d="M3 4h10M3 8h10M3 12h6" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>New from the messages<small>top to bottom</small></button>' : ''}`, a => {
    closeMenus();
    const [k, id] = a.split(':');
    if (k === 'play') play(id);
    else if (k === 'edit') openEditor(id);
    else if (k === 'new' || k === 'fromseq') {
      pushUndo();
      const d = doc();
      const sc: Scenario = k === 'fromseq' ? scenarioFromSequence(d, 'Main flow') : { id: uid(), name: 'New scenario', steps: [] };
      const ref = selectedRef();
      if (k === 'new' && ref) sc.steps.push({ ref, text: '' });
      d.scenarios = [...(d.scenarios || []), sc];
      changed();
      openEditor(sc.id);
    }
  }, true);
}

/* the player: Back / Next, the arrow keys, Escape */
export function play(id: string, step = 0): void {
  const sc = scenarios().find(s => s.id === id);
  if (!sc) return;
  const live = liveSteps(doc(), sc);
  if (!live.length) { toast('This scenario has no steps yet'); openEditor(id); return; }
  closeEditor();
  S.play = { id, step: Math.max(0, Math.min(step, sc.steps.length - 1)) };
  skipDead(1);
  render(); syncPlayer(true);
}
export function stopPlay(): void { if (!S.play) return; S.play = null; render(); syncPlayer(); }
/** steps that point at something removed are passed over */
function skipDead(dir: 1 | -1): void {
  const sc = scenarios().find(s => s.id === S.play?.id);
  if (!sc || !S.play) return;
  const live = new Set(liveSteps(doc(), sc));
  let i = S.play.step;
  while (i >= 0 && i < sc.steps.length && !live.has(sc.steps[i])) i += dir;
  if (i < 0 || i >= sc.steps.length) { i = S.play.step; while (i >= 0 && i < sc.steps.length && !live.has(sc.steps[i])) i -= dir; }
  S.play.step = Math.max(0, Math.min(i, sc.steps.length - 1));
}
export function stepBy(dir: 1 | -1): void {
  const sc = scenarios().find(s => s.id === S.play?.id);
  if (!sc || !S.play) return;
  const before = S.play.step;
  S.play.step = Math.max(0, Math.min(S.play.step + dir, sc.steps.length - 1));
  skipDead(dir);
  if (S.play.step === before) return;
  render(); syncPlayer(true);
}
let panNext = false;
function syncPlayer(pan = false): void {
  const el = $('#player');
  const sc = scenarios().find(s => s.id === S.play?.id);
  if (!sc || !S.play) { el.hidden = true; if (S.play) S.play = null; return; }
  const live = liveSteps(doc(), sc), st = sc.steps[S.play.step], n = live.indexOf(st);
  el.hidden = false;
  el.innerHTML = `<div class="pl-top"><span class="pl-name">${esc(sc.name || 'Scenario')}</span><span class="pl-count">Step ${n + 1} of ${live.length}</span><button class="btn ib" id="plClose" title="Close (Esc)" aria-label="Close the scenario">${ICON_CLOSE}</button></div>
    <p class="pl-text">${esc(st.text || refLabel(doc(), st.ref))}</p>
    <div class="pl-nav"><button class="btn" id="plBack"${n <= 0 ? ' disabled' : ''}>← Back</button><button class="btn primary" id="plNext"${n >= live.length - 1 ? ' disabled' : ''}>Next →</button></div>`;
  if (pan) panNext = true;
}
/** after the redraw: brings the current step into view if it is off screen */
function panToStep(): void {
  if (!panNext || !S.play) return;
  panNext = false;
  const st = scenarios().find(s => s.id === S.play!.id)?.steps[S.play.step];
  if (!st) return;
  const sel = ['data-edge', 'data-node', 'data-sm', 'data-sn', 'data-sp', 'data-tgbody'].map(a => `[${a}="${CSS.escape(st.ref)}"]`).join(',');
  const el = refs.world.querySelector(sel) || refs.world.querySelector('.hl');
  if (!el) return;
  const r = el.getBoundingClientRect(), s = refs.svg.getBoundingClientRect();
  const pad = 80, bottom = s.bottom - 150;   // the player covers the bottom of the stage
  if (r.left >= s.left + pad && r.right <= s.right - pad && r.top >= s.top + pad && r.bottom <= bottom) return;
  S.view.x += (s.left + s.width / 2) - (r.left + r.width / 2);
  S.view.y += (s.top + (bottom - s.top) / 2) - (r.top + r.height / 2);
  applyView(); hooks.persistView();
}

/* the scenario editor: a card on the right, like the inspector */
let editing: string | null = null;
function closeEditor(): void { editing = null; $('#scenEd').hidden = true; }
export function openEditor(id: string): void {
  const sc = scenarios().find(s => s.id === id);
  if (!sc) { closeEditor(); return; }
  stopPlay();
  editing = id;
  const el = $('#scenEd'), d = doc(), ref = selectedRef();
  el.hidden = false;
  el.innerHTML = `<div class="ih"><span class="chip" style="--c:var(--accent)">scenario</span><h3></h3><button class="btn ib" id="seClose" aria-label="Close">${ICON_CLOSE}</button></div>
    <label class="fld"><span>Name</span><input class="in" id="seName" spellcheck="false" placeholder="Alice sends a message to Bob" value="${esc(sc.name)}"></label>
    <ol class="se-steps">${sc.steps.map((s, i) => `<li data-i="${i}"><div class="se-ref${d && liveSteps(d, { ...sc, steps: [s] }).length ? '' : ' gone'}">${esc(refLabel(d, s.ref))}</div>
      <textarea class="in se-text" rows="2" spellcheck="true" placeholder="What happens here, in one sentence">${esc(s.text)}</textarea>
      <div class="se-act"><button class="btn ib" data-m="up" title="Move up" aria-label="Move up"${i ? '' : ' disabled'}>↑</button><button class="btn ib" data-m="down" title="Move down" aria-label="Move down"${i < sc.steps.length - 1 ? '' : ' disabled'}>↓</button><button class="btn ib" data-m="del" title="Remove this step" aria-label="Remove this step">✕</button></div></li>`).join('')}</ol>
    <button class="btn ghost" id="seAdd"${ref ? '' : ' disabled'} title="${ref ? 'Adds the selected item as the next step' : 'Select an arrow, a box or a message on the canvas first'}">+ Add the selected ${ref ? esc(refLabel(d, ref)) : 'item'}</button>
    <div class="row"><button class="btn primary" id="sePlay"${sc.steps.length ? '' : ' disabled'}>Play</button><button class="btn ghost danger" id="seDel">Delete scenario</button></div>`;
  const nm = $<HTMLInputElement>('#seName');
  nm.addEventListener('focus', beginEdit);
  nm.addEventListener('input', () => { touchEdit(); sc.name = nm.value; changed(); });
  el.querySelectorAll<HTMLTextAreaElement>('.se-text').forEach(ta => {
    const i = +ta.closest<HTMLElement>('li')!.dataset.i!;
    ta.addEventListener('focus', beginEdit);
    ta.addEventListener('input', () => { touchEdit(); sc.steps[i].text = ta.value; changed(); });
  });
  el.querySelector('.se-steps')!.addEventListener('click', ev => {
    const b = (ev.target as Element).closest<HTMLElement>('[data-m]');
    if (!b) return;
    const i = +b.closest<HTMLElement>('li')!.dataset.i!, m = b.dataset.m;
    pushUndo();
    if (m === 'del') sc.steps.splice(i, 1);
    else { const j = m === 'up' ? i - 1 : i + 1; [sc.steps[i], sc.steps[j]] = [sc.steps[j], sc.steps[i]]; }
    changed(); openEditor(id);
  });
  $('#seAdd').onclick = () => { const r = selectedRef(); if (!r) return; pushUndo(); sc.steps.push({ ref: r, text: '' }); changed(); openEditor(id); (el.querySelector('li:last-child textarea') as HTMLTextAreaElement | null)?.focus(); };
  $('#sePlay').onclick = () => play(id);
  $('#seDel').onclick = () => { pushUndo(); d.scenarios = scenarios().filter(s => s.id !== id); if (!d.scenarios.length) delete d.scenarios; changed(); closeEditor(); toast('Scenario deleted (Ctrl+Z brings it back)'); };
  $('#seClose').onclick = closeEditor;
}
/** the "Add the selected …" button follows the selection */
function syncEditor(): void {
  if (!editing) return;
  if (!scenarios().some(s => s.id === editing)) { closeEditor(); return; }
  const b = document.getElementById('seAdd') as HTMLButtonElement | null, ref = selectedRef();
  if (!b) return;
  const want = `+ Add the selected ${ref ? refLabel(doc(), ref) : 'item'}`;
  if (b.textContent !== want) { b.textContent = want; b.disabled = !ref; }
}

/* ---------- project overview ---------- */
/** the diagrams each diagram links to (any box, note or participant with a link) */
export function diagramLinks(p: Project, open?: Doc | null): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  const walk = (o: unknown, acc: Set<string>) => {
    if (Array.isArray(o)) { o.forEach(x => walk(x, acc)); return; }
    if (!o || typeof o !== 'object') return;
    for (const [k, v] of Object.entries(o)) { if (k === 'linkTo' && typeof v === 'string' && v) acc.add(v); else if (typeof v === 'object') walk(v, acc); }
  };
  for (const d of p.diagrams) {
    const acc = new Set<string>();
    if (open && open.id === d.id) { walk(open.nodes, acc); walk(open.seq, acc); }
    else walk(d, acc);
    acc.delete(d.id);
    out.set(d.id, new Set([...acc].filter(id => p.diagrams.some(x => x.id === id))));
  }
  return out;
}
export function showOverview(): void {
  const p = guideHooks.project();
  if (!p) return;
  const links = diagramLinks(p, S.doc), name = (id: string) => p.diagrams.find(d => d.id === id)?.name || 'diagram';
  const from = (id: string) => [...links].filter(([, to]) => to.has(id)).map(([f]) => f);
  const sum = (id: string) => (S.doc?.id === id ? S.doc.summary : p.diagrams.find(d => d.id === id)?.summary) || '';
  const chips = (ids: string[], word: string) => ids.length ? `<div class="ov-chips"><span class="ov-w">${word}</span>${ids.map(i => `<button class="ov-chip" data-open="${esc(i)}">${esc(name(i))}</button>`).join('')}</div>` : '';
  const el = $('#overview');
  el.innerHTML = `<div class="ov-sheet" role="dialog" aria-labelledby="ovTitle">
    <header><h2 id="ovTitle">${esc(p.name || 'Project')}</h2><span class="muted">${p.diagrams.length} diagrams</span><button class="btn ib" id="ovClose" aria-label="Close">${ICON_CLOSE}</button></header>
    <div class="ov-grid">${[...p.diagrams].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })).map(d => `<div class="ov-card${d.id === S.doc?.id ? ' cur' : ''}">
      <button class="ov-main" data-open="${esc(d.id)}"><span class="ov-type">${esc(TYPE_INFO[d.type].label)}</span><b>${esc(d.name || 'Untitled')}</b>
      <span class="ov-sum${sum(d.id) ? '' : ' none'}">${esc(sum(d.id) || 'No "What this shows" line yet')}</span></button>
      ${chips([...(links.get(d.id) || [])], 'Opens')}${chips(from(d.id), 'Opened from')}</div>`).join('')}</div>
    <label class="ov-auto"><input type="checkbox" id="ovAuto"${prefs.get('overview') === '0' ? '' : ' checked'}>Show this when a project with several diagrams opens</label></div>`;
  el.hidden = false;
  ($('#ovClose') as HTMLButtonElement).focus();
}
export const hideOverview = (): void => { $('#overview').hidden = true; };
function initOverview(): void {
  const el = $('#overview');
  el.addEventListener('click', ev => {
    const t = ev.target as Element;
    const o = t.closest<HTMLElement>('[data-open]');
    if (o) { hideOverview(); guideHooks.openDiagram(o.dataset.open!); return; }
    if (t.closest('#ovClose') || t === el) hideOverview();
  });
  el.addEventListener('change', ev => { const t = ev.target as HTMLInputElement; if (t.id === 'ovAuto') prefs.set('overview', t.checked ? '1' : '0'); });
}
/** a project with 2 or more diagrams opens on its overview (once per project per visit) */
const shownFor = new Set<string>();
export function projectOpened(): void {
  const p = guideHooks.project();
  if (!p || shownFor.has(p.id)) return;
  shownFor.add(p.id);
  if (p.diagrams.length >= 2 && prefs.get('overview') !== '0') showOverview();
}

/* ---------- tooltips ---------- */
let tipTimer = 0, tipFor: Element | null = null;
function initTips(): void {
  const tip = $('#tip');
  const hide = () => { clearTimeout(tipTimer); tipFor = null; tip.hidden = true; };
  document.addEventListener('pointerover', ev => {
    const t = (ev.target as Element).closest?.('[data-help]');
    if (t === tipFor) return;
    hide();
    if (!t || ev.pointerType === 'touch') return;
    tipFor = t;
    const x = ev.clientX, y = ev.clientY;
    tipTimer = window.setTimeout(() => {
      tip.textContent = t.getAttribute('data-help');
      tip.hidden = false;
      const w = tip.offsetWidth, h = tip.offsetHeight;
      tip.style.left = Math.max(8, Math.min(x + 12, innerWidth - w - 8)) + 'px';
      tip.style.top = (y + 18 + h > innerHeight - 8 ? y - h - 12 : y + 18) + 'px';
    }, 450);
  });
  document.addEventListener('pointerdown', hide, true);
  document.addEventListener('wheel', hide, { passive: true, capture: true });
  document.addEventListener('keydown', hide, true);
}

/* ---------- wiring ---------- */
export function afterRender(): void {
  if (!S.doc) return;
  syncSummary(); syncTree(); syncEditor();
  if (S.play) { if (!scenarios().some(s => s.id === S.play!.id)) stopPlay(); else { syncPlayer(); panToStep(); } }
  else if (!$('#player').hidden) syncPlayer();
}
export function initGuide(): void {
  const inp = $<HTMLInputElement>('#sumInput');
  inp.addEventListener('focus', beginEdit);
  inp.addEventListener('input', () => { touchEdit(); const v = inp.value.replace(/\s+/g, ' '); if (v.trim()) doc().summary = v; else delete doc().summary; changed(); });
  inp.addEventListener('keydown', ev => { if (ev.key === 'Enter' || ev.key === 'Escape') { ev.preventDefault(); inp.blur(); } });
  initTree();
  initOverview();
  initTips();
  $('#scenBtn').onclick = ev => scenarioMenu(ev.currentTarget as HTMLElement);
  $('#ovwBtn').onclick = () => ($('#overview').hidden ? showOverview() : hideOverview());
  $('#player').addEventListener('click', ev => {
    const t = ev.target as Element;
    if (t.closest('#plClose')) stopPlay(); else if (t.closest('#plBack')) stepBy(-1); else if (t.closest('#plNext')) stepBy(1);
  });
  // while the player is open, the arrow keys step and Escape closes it (before the canvas sees them)
  window.addEventListener('keydown', ev => {
    if (!$('#overview').hidden && ev.key === 'Escape') { ev.preventDefault(); ev.stopImmediatePropagation(); hideOverview(); return; }
    if (!S.play || ev.altKey || ev.ctrlKey || ev.metaKey) return;
    const ae = document.activeElement as HTMLElement | null;
    if (ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA' || ae.tagName === 'SELECT' || ae.isContentEditable)) return;
    const dir = ev.key === 'ArrowRight' || ev.key === 'ArrowDown' || ev.key === 'PageDown' ? 1 : ev.key === 'ArrowLeft' || ev.key === 'ArrowUp' || ev.key === 'PageUp' ? -1 : 0;
    if (dir) { ev.preventDefault(); ev.stopImmediatePropagation(); stepBy(dir); }
    else if (ev.key === 'Escape') { ev.preventDefault(); ev.stopImmediatePropagation(); stopPlay(); }
  }, true);
}
