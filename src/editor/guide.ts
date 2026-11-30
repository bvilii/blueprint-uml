import type { Doc, RNode } from '../core/doc';
import { liveSteps } from '../core/scenario';
import { esc, ETYPES } from '../core/vocab';
import type { Scenario } from '../model/types';
import { uid } from '../model/ids';
import { applyView, beginEdit, changed, hooks, pushUndo, render, touchEdit } from './canvas';
import { closeMenus, showMenu } from './menus';
import { ICON_CLOSE } from './inspector';
import { $, S, doc, refs, toast } from './state';

/* ------------------------------------------------------------------------------------------------
   Help for a reader who opens a diagram for the first time:
   - the "What this shows" line at the top of every diagram;
   - scenarios: a named walk through the diagram, played one step at a time;
   - one tooltip for everything that carries data-help.
   ------------------------------------------------------------------------------------------------ */

/* ---------- summary line ---------- */
function syncSummary(): void {
  const inp = $<HTMLInputElement>('#sumInput');
  if (document.activeElement !== inp) inp.value = doc().summary || '';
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
  const t = d.tree;
  if (t) {
    const branch = (id: string) => t.branches.find(x => x.id === id)?.name || 'thread';
    const call = (id: string) => { const c = t.calls.find(x => x.id === id); return c ? `${c.method} (${branch(c.branchId)})` : '?'; };
    if (t.calls.some(x => x.id === ref)) return call(ref);
    const l = t.lines.find(x => x.id === ref);
    if (l) return `${call(l.from)} → ${l.type === 'handoff' ? call(l.to) : branch(l.to)} (${l.type === 'handoff' ? 'hand-off' : l.type})`;
    const b = t.branches.find(x => x.id === ref);
    if (b) return b.name || 'thread';
    const o = t.objects.find(x => x.id === ref);
    if (o) return o.name ? `${o.cls} · ${o.name}` : o.cls;
  }
  return 'removed from the diagram';
}
/** the one selected item a new step can point at */
function selectedRef(): string | null {
  if (doc().tree) return S.seqSel.size === 1 ? [...S.seqSel][0] : null;
  if (S.selE.size === 1 && !S.selN.size) return [...S.selE][0];
  if (S.selN.size === 1 && !S.selE.size) return [...S.selN][0];
  return null;
}

function scenarioMenu(anchor: HTMLElement): void {
  const list = scenarios();
  showMenu(anchor, `<div class="mh">Scenarios</div>
    ${list.length ? list.map(s => `<div class="sc-mi"><button class="mi" data-a="play:${esc(s.id)}"><svg viewBox="0 0 16 16"><path d="M5 3.5v9l7-4.5z" fill="currentColor"/></svg><span class="nm">${esc(s.name || 'Scenario')}</span><small>${s.steps.length} steps</small></button><button class="btn ib" data-a="edit:${esc(s.id)}" title="Edit this scenario" aria-label="Edit ${esc(s.name)}"><svg viewBox="0 0 16 16"><path d="M10.5 2.5l3 3-8 8H2.5v-3z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg></button></div>`).join('')
      : '<p class="mnote">A scenario walks a reader through the diagram one step at a time: one arrow or box per step, with a sentence about what happens.</p>'}
    <div class="msep"></div>
    <button class="mi" data-a="new"><svg viewBox="0 0 16 16"><path d="M8 3v10M3 8h10" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>New scenario</button>`, a => {
    closeMenus();
    const [k, id] = a.split(':');
    if (k === 'play') play(id);
    else if (k === 'edit') openEditor(id);
    else if (k === 'new') {
      pushUndo();
      const d = doc();
      const sc: Scenario = { id: uid(), name: 'New scenario', steps: [] };
      const ref = selectedRef();
      if (ref) sc.steps.push({ ref, text: '' });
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
  const sel = ['data-edge', 'data-node', 'data-sm', 'data-sn', 'data-sp', 'data-tcall', 'data-tline', 'data-tbranch', 'data-tframe'].map(a => `[${a}="${CSS.escape(st.ref)}"]`).join(',');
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
  syncSummary(); syncEditor();
  if (S.play) { if (!scenarios().some(s => s.id === S.play!.id)) stopPlay(); else { syncPlayer(); panToStep(); } }
  else if (!$('#player').hidden) syncPlayer();
}
export function initGuide(): void {
  const inp = $<HTMLInputElement>('#sumInput');
  inp.addEventListener('focus', beginEdit);
  inp.addEventListener('input', () => { touchEdit(); const v = inp.value.replace(/\s+/g, ' '); if (v.trim()) doc().summary = v; else delete doc().summary; changed(); });
  inp.addEventListener('keydown', ev => { if (ev.key === 'Enter' || ev.key === 'Escape') { ev.preventDefault(); inp.blur(); } });
  initTips();
  $('#scenBtn').onclick = ev => scenarioMenu(ev.currentTarget as HTMLElement);
  $('#player').addEventListener('click', ev => {
    const t = ev.target as Element;
    if (t.closest('#plClose')) stopPlay(); else if (t.closest('#plBack')) stepBy(-1); else if (t.closest('#plNext')) stepBy(1);
  });
  // while the player is open, the arrow keys step and Escape closes it (before the canvas sees them)
  window.addEventListener('keydown', ev => {
    if (!S.play || ev.altKey || ev.ctrlKey || ev.metaKey) return;
    const ae = document.activeElement as HTMLElement | null;
    if (ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA' || ae.tagName === 'SELECT' || ae.isContentEditable)) return;
    const dir = ev.key === 'ArrowRight' || ev.key === 'ArrowDown' || ev.key === 'PageDown' ? 1 : ev.key === 'ArrowLeft' || ev.key === 'ArrowUp' || ev.key === 'PageUp' ? -1 : 0;
    if (dir) { ev.preventDefault(); ev.stopImmediatePropagation(); stepBy(dir); }
    else if (ev.key === 'Escape') { ev.preventDefault(); ev.stopImmediatePropagation(); stopPlay(); }
  }, true);
}
