import type { DocBranch, DocObject, DocTree } from '../core/doc';
import { treeGeom } from '../core/render';
import { checkTreeGeom } from '../core/threadTreeCheck';
import { branchLabel, indexTree, lifetimeText, objectColors, objectLabel, objectSummary, treeWarnings, callFlags } from '../core/threadTreeInfo';
import { FOLD_CALL } from '../core/threadTreeLayout';
import { GCOLORS, esc, safeColor } from '../core/vocab';
import { uid } from '../model/ids';
import { PROTECTIONS, type GroupColor, type ThreadKind, type TreeCall, type TreeLine, type TreeLineType } from '../model/types';
import { applyView, beginEdit, changed, hooks, pushUndo, render, renderNow, toWorld, touchEdit } from './canvas';
import { ICON_CLOSE, startHereField } from './inspector';
import { showMenu } from './menus';
import { $, S, doc, refs, toast } from './state';

/* ------------------------------------------------------------------------------------------------
   Editing thread trees (format 11). Click a box, a branch, a frame or a line to select it and edit
   it in the inspector. Drag a box to move it by hand ("Tidy up" puts it back). A box's menu (right
   click, or the inspector) starts a thread there, hands work over or stops a thread: the next click
   picks the target. With nothing selected the inspector shows the "To check" list.
   ------------------------------------------------------------------------------------------------ */

const isTree = () => doc().type === 'threads' && !!doc().tree;
const tree = (): DocTree => (doc().tree ||= { objects: [], branches: [], calls: [], lines: [] });
const sel = () => S.seqSel;
const KINDS: [ThreadKind, string][] = [['platform', 'Platform'], ['virtual', 'Virtual'], ['edt', 'EDT'], ['pool', 'Pool']];
const LINE_NAME: Record<TreeLineType, string> = { start: 'start', handoff: 'hand-off', stop: 'stop' };

function select(ids: string[]): void {
  S.seqSel = new Set(ids);
  render(); hooks.buildInspector();
}
/** pans so that a new box is not hidden under the inspector or off the screen */
function reveal(id: string): void {
  renderNow();
  const el = refs.world.querySelector(`[data-tcall="${CSS.escape(id)}"],[data-tbranch="${CSS.escape(id)}"] text`);
  if (!el) return;
  const r = refs.svg.getBoundingClientRect(), b = el.getBoundingClientRect(), pad = 40;
  const right = r.right - (!refs.insp.hidden && r.width > 640 ? 340 : 0);
  let dx = 0, dy = 0;
  if (b.right > right - pad) dx = right - pad - b.right; if (b.left + dx < r.left + pad) dx = r.left + pad - b.left;
  if (b.bottom > r.bottom - pad) dy = r.bottom - pad - b.bottom; if (b.top + dy < r.top + pad) dy = r.top + pad - b.top;
  if (dx || dy) { S.view.x += dx; S.view.y += dy; applyView(); hooks.persistView(); }
}
/** a folded frame's box stands for its object */
const idOf = (callId: string) => (callId.startsWith(FOLD_CALL) ? callId.slice(FOLD_CALL.length) : callId);

/* ---------- adding ---------- */
function nextName(base: string, taken: string[]): string {
  if (!taken.includes(base)) return base;
  for (let i = 2; ; i++) if (!taken.includes(base + ' ' + i)) return base + ' ' + i;
}
function newObject(): DocObject {
  const t = tree(), taken = t.objects.map(o => o.cls);
  const o: DocObject = { id: uid(), elementId: uid(), cls: nextName('NewClass', taken).replace(' ', ''), name: '', color: null, bornAt: null };
  t.objects.push(o);
  return o;
}
/** a new thread: started from the selected box when there is one */
export function addBranch(from?: string): void {
  const t = tree();
  pushUndo();
  const src = t.calls.find(c => c.id === (from ?? [...sel()].find(id => t.calls.some(c => c.id === id))));
  const objectId = src?.objectId || t.objects[0]?.id || newObject().id;
  const b: DocBranch = { id: uid(), threadId: '', name: nextName(t.branches.length ? 'Thread' : 'Main', t.branches.map(x => x.name)), kind: 'platform', color: GCOLORS[t.branches.length % GCOLORS.length] as GroupColor, objectId: null, end: null, reason: '' };
  t.branches.push(b);
  t.calls.push({ id: uid(), branchId: b.id, objectId, method: src ? 'run()' : 'main()' });
  if (src) t.lines.push({ id: uid(), type: 'start', from: src.id, to: b.id, how: 'start()' });
  changed(); select([b.id]); reveal(t.calls[t.calls.length - 1].id);
  focusFirst();
}
/** a new object, with a first call on the selected branch (or on a new branch) */
export function addObject(): void {
  const t = tree();
  pushUndo();
  const o = newObject();
  const at = [...sel()].map(id => t.calls.find(c => c.id === id)?.branchId || (t.branches.some(b => b.id === id) ? id : null)).find(Boolean);
  if (at) {
    const c: TreeCall = { id: uid(), branchId: at, objectId: o.id, method: 'call()' };
    insertAfter(c, [...sel()].find(id => t.calls.some(x => x.id === id)) || null);
  }
  changed(); select([o.id]); focusFirst();
}
/** puts a call on its branch, after `after` (or at the end of the branch) */
function insertAfter(c: TreeCall, after: string | null): void {
  const calls = tree().calls;
  let ix = after ? calls.findIndex(x => x.id === after) : -1;
  if (ix < 0) { const same = calls.map((x, i) => (x.branchId === c.branchId ? i : -1)).filter(i => i >= 0); ix = same.length ? same[same.length - 1] : calls.length - 1; }
  calls.splice(ix + 1, 0, c);
}
function addCallAfter(callId: string): void {
  const src = tree().calls.find(c => c.id === callId); if (!src) return;
  pushUndo();
  const c: TreeCall = { id: uid(), branchId: src.branchId, objectId: src.objectId, method: 'call()' };
  insertAfter(c, src.id);
  changed(); select([c.id]); reveal(c.id); focusFirst();
}
function addCallOn(branchId: string): void {
  const t = tree(), last = [...t.calls].reverse().find(c => c.branchId === branchId);
  pushUndo();
  const c: TreeCall = { id: uid(), branchId, objectId: last?.objectId || t.objects[0]?.id || newObject().id, method: 'call()' };
  insertAfter(c, last?.id || null);
  changed(); select([c.id]); reveal(c.id); focusFirst();
}

/* ---------- deleting ---------- */
export function deleteTree(): void {
  if (!sel().size) return;
  pushUndo();
  const t = tree(), gone = new Set(sel());
  for (const o of t.objects) if (gone.has(o.id)) for (const c of t.calls) if (c.objectId === o.id) gone.add(c.id);
  for (const b of t.branches) if (gone.has(b.id)) for (const c of t.calls) if (c.branchId === b.id) gone.add(c.id);
  t.objects = t.objects.filter(o => !gone.has(o.id));
  t.branches = t.branches.filter(b => !gone.has(b.id));
  for (const b of t.branches) if (b.objectId && gone.has(b.objectId)) b.objectId = null;
  t.calls = t.calls.filter(c => !gone.has(c.id));
  for (const o of t.objects) if (o.bornAt && gone.has(o.bornAt)) o.bornAt = null;
  t.lines = t.lines.filter(l => !gone.has(l.id) && !gone.has(l.from) && !gone.has(l.to));
  // a branch with no calls left goes too
  const used = new Set(t.calls.map(c => c.branchId));
  const empty = new Set(t.branches.filter(b => !used.has(b.id)).map(b => b.id));
  t.branches = t.branches.filter(b => !empty.has(b.id));
  t.lines = t.lines.filter(l => !empty.has(l.to));
  sel().clear(); changed(); hooks.buildInspector();
}

/* ---------- picking a target for a new line ---------- */
let pick: { type: TreeLineType; from: string } | null = null;
function startPick(type: TreeLineType, from: string): void {
  if (type === 'start') { addBranch(from); return; }
  pick = { type, from };
  document.body.classList.add('picking');
  toast(type === 'handoff' ? 'Click the box that takes the work over (Esc to cancel)' : 'Click the thread to stop (Esc to cancel)');
}
function endPick(): void { pick = null; document.body.classList.remove('picking'); }
function finishPick(target: { call?: string; branch?: string }): void {
  const p = pick!; endPick();
  const t = tree(), src = t.calls.find(c => c.id === p.from); if (!src) return;
  const branch = target.branch || t.calls.find(c => c.id === target.call)?.branchId;
  if (p.type === 'handoff') {
    if (!target.call || target.call.startsWith(FOLD_CALL)) { toast('Click a box to hand the work to'); return; }
    if (branch === src.branchId) { toast('A hand-off goes to another thread'); return; }
  } else if (!branch || branch === src.branchId || branch.includes(':')) { toast('Click another thread to stop'); return; }
  pushUndo();
  const l: TreeLine = { id: uid(), type: p.type, from: src.id, to: p.type === 'handoff' ? target.call! : branch!, how: p.type === 'handoff' ? 'queue' : 'cancel(true)' };
  t.lines.push(l);
  // a stopped thread ends
  if (p.type === 'stop') { const b = t.branches.find(x => x.id === branch); if (b && b.end !== 'end') b.end = 'end'; }
  changed(); select([l.id]); focusFirst();
}

/* ---------- mouse ---------- */
let drag: { id: string; start: [number, number]; dx0: number; dy0: number; moved: boolean } | null = null;
const hit = (ev: Event) => (ev.target as Element).closest<HTMLElement>('[data-tcall],[data-tline],[data-tbranch],[data-tframe]');

function boxMenu(callId: string, at: { x: number; y: number }): void {
  const fold = callId.startsWith(FOLD_CALL);
  const c = tree().calls.find(x => x.id === callId);
  const items = fold
    ? `<button class="mi" data-a="unfold">Unfold the frame</button><button class="mi" data-a="life">Show lifetime</button>`
    : `<button class="mi" data-a="start">Start a thread here…</button><button class="mi" data-a="handoff">Hand work over…</button><button class="mi" data-a="stop">Stop a thread…</button>
       <button class="mi" data-a="after">Add a call after this</button><button class="mi" data-a="life">Show lifetime</button><button class="mi danger" data-a="del">Delete</button>`;
  showMenu(at, items, a => {
    document.querySelector('.menu')?.remove();
    if (a === 'unfold' || a === 'life') { const id = fold ? idOf(callId) : c!.objectId; if (a === 'unfold') setFold(id, false); else showLifetime(id); return; }
    if (a === 'start' || a === 'handoff' || a === 'stop') startPick(a, callId);
    else if (a === 'after') addCallAfter(callId);
    else if (a === 'del') { S.seqSel = new Set([callId]); deleteTree(); }
  });
}
function setFold(objectId: string, on: boolean): void {
  const o = tree().objects.find(x => x.id === objectId); if (!o) return;
  pushUndo(); o.collapsed = on || undefined; if (!on) delete o.collapsed; changed(); select([objectId]);
}
let lifeOf: string | null = null;
function showLifetime(objectId: string): void { lifeOf = objectId; select([objectId]); }

export function initThreadEdit(): void {
  const svg = refs.svg;
  svg.addEventListener('pointerdown', ev => {
    if (!isTree() || ev.button !== 0) return;
    const el = hit(ev);
    if (pick) {
      ev.stopImmediatePropagation(); ev.preventDefault();
      if (!el) { endPick(); toast('Cancelled'); return; }
      finishPick({ call: el.dataset.tcall, branch: el.dataset.tbranch });
      return;
    }
    if (!el) { if (sel().size) { sel().clear(); render(); hooks.buildInspector(); } return; }
    ev.stopImmediatePropagation(); ev.preventDefault();
    const id = el.dataset.tcall ? idOf(el.dataset.tcall) : el.dataset.tline || el.dataset.tbranch || el.dataset.tframe!;
    if (!(sel().size === 1 && sel().has(id))) { lifeOf = null; select([id]); }
    const c = el.dataset.tcall && tree().calls.find(x => x.id === el.dataset.tcall);
    if (c) { svg.setPointerCapture?.(ev.pointerId); drag = { id: c.id, start: toWorld(ev.clientX, ev.clientY), dx0: c.dx || 0, dy0: c.dy || 0, moved: false }; }
  }, true);
  svg.addEventListener('pointermove', ev => {
    if (!drag || !isTree()) return;
    const p = toWorld(ev.clientX, ev.clientY), dx = p[0] - drag.start[0], dy = p[1] - drag.start[1];
    if (!drag.moved && Math.hypot(dx, dy) < 4) return;
    const c = tree().calls.find(x => x.id === drag!.id); if (!c) { drag = null; return; }
    if (!drag.moved) { pushUndo(); drag.moved = true; }
    c.dx = Math.round(drag.dx0 + dx) || undefined; c.dy = Math.round(drag.dy0 + dy) || undefined;
    if (!c.dx) delete c.dx; if (!c.dy) delete c.dy;
    render();
  });
  const end = () => { if (drag?.moved) { changed(); hooks.buildInspector(); } drag = null; };
  svg.addEventListener('pointerup', end, true);
  svg.addEventListener('pointercancel', () => { drag = null; }, true);
  svg.addEventListener('contextmenu', ev => {
    if (!isTree()) return;
    const el = (ev.target as Element).closest<HTMLElement>('[data-tcall]'); if (!el) return;
    ev.preventDefault(); ev.stopImmediatePropagation();
    select([idOf(el.dataset.tcall!)]);
    boxMenu(el.dataset.tcall!, { x: ev.clientX, y: ev.clientY });
  }, true);
  document.addEventListener('keydown', ev => { if (pick && ev.key === 'Escape') { endPick(); toast('Cancelled'); } }, true);
  hooks.treeInspector = treeInspector;
}

/* ---------- inspector ---------- */
const insp = () => refs.insp;
function focusFirst(): void { setTimeout(() => insp().querySelector<HTMLInputElement>('input.in')?.focus(), 0); }
function bind(sel2: string, apply: (v: string) => void): void {
  const el = $<HTMLInputElement>(sel2); if (!el) return;
  el.addEventListener('focus', beginEdit);
  el.addEventListener('input', () => { touchEdit(); apply(el.value); doc().updated = Date.now(); render(); hooks.scheduleSave(); });
}
const seg = (id: string, items: [string, string][], cur: string) =>
  `<div class="seg" id="${id}" style="grid-template-columns:repeat(${items.length},1fr)">${items.map(([v, l]) => `<button data-v="${v}" class="${v === cur ? 'on' : ''}">${l}</button>`).join('')}</div>`;
const onSeg = (id: string, f: (v: string) => void) => { const el = $(id); if (el) el.onclick = ev => { const b = (ev.target as Element).closest<HTMLElement>('[data-v]'); if (b) f(b.dataset.v!); }; };
const swatches = (id: string, cur: string | null, auto: boolean) =>
  `<div class="swatches" id="${id}">${auto ? `<button class="sw${cur ? '' : ' on'}" data-c="" title="Automatic" aria-label="automatic" style="--sw:var(--panel-2);--swb:var(--line)"></button>` : ''}${GCOLORS.map(c => `<button class="sw${c === cur ? ' on' : ''}" data-c="${c}" style="--sw:var(--gs-${c});--swb:var(--gb-${c})" title="${c[0].toUpperCase() + c.slice(1)}" aria-label="${c}"></button>`).join('')}</div>`;
const onSwatch = (id: string, f: (c: string) => void) => { const el = $(id); if (el) el.onclick = ev => { const b = (ev.target as Element).closest<HTMLElement>('[data-c]'); if (b) f(b.dataset.c!); }; };
const check = (id: string, on: boolean, text: string, small = '') => `<label class="chk"><input type="checkbox" id="${id}"${on ? ' checked' : ''}>${text}${small ? `<small>${small}</small>` : ''}</label>`;
const edit = (f: () => void, rebuild = true) => { pushUndo(); f(); changed(); if (rebuild) treeInspector(); };

function callLabel(t: DocTree, id: string): string {
  const ix = indexTree(t), c = ix.calls.get(id); if (!c) return '?';
  const b = ix.branches.get(c.branchId);
  return `${c.method || '?'} · ${b ? branchLabel(ix, b) : '?'}`;
}
const callOptions = (t: DocTree, cur: string | null | undefined, none?: string) =>
  (none ? `<option value="">${none}</option>` : '') + t.calls.map(c => `<option value="${esc(c.id)}"${c.id === cur ? ' selected' : ''}>${esc(callLabel(t, c.id))}</option>`).join('');
const objectOptions = (t: DocTree, cur: string | null | undefined, none?: string) =>
  (none ? `<option value="">${none}</option>` : '') + t.objects.map(o => `<option value="${esc(o.id)}"${o.id === cur ? ' selected' : ''}>${esc(objectLabel(o) || 'object')}</option>`).join('');
const branchOptions = (t: DocTree, cur: string | null | undefined) => {
  const ix = indexTree(t);
  return t.branches.map(b => `<option value="${esc(b.id)}"${b.id === cur ? ' selected' : ''}>${esc(branchLabel(ix, b))}</option>`).join('');
};

/** "To check": the warnings, then what the drawing checker finds (after a box was moved by hand) */
export function toCheck(t: DocTree): { text: string; target: string }[] {
  const out = treeWarnings(t).map(w => ({ text: w.text, target: w.target }));
  const seen = new Set<string>();
  for (const i of checkTreeGeom(treeGeom(t))) {
    if (seen.has(i.text)) continue;
    seen.add(i.text);
    out.push({ text: i.text + ' Move it, or use Tidy up.', target: idOf(i.ids.find(x => t.calls.some(c => c.id === x)) || i.ids[0] || '') });
  }
  return out;
}

/** notes kept from a Java import: they stay until dismissed */
function importNotes(): string {
  const notes = tree().check || [];
  if (!notes.length) return '';
  return `<p class="muted">From the Java import:</p><ul class="tocheck notes">${notes.map((n, i) => `<li><span>${esc(n)}</span><button class="lnk dis" data-n="${i}" title="Dismiss">Done</button></li>`).join('')}</ul>`;
}

export function treeInspector(): void {
  const el = insp(), t = tree(), ids = [...sel()];
  const head = (chip: string, color = 'var(--ink)') => `<div class="ih"><span class="chip" style="--c:${color}">${chip}</span><h3></h3><button class="btn ib" id="iClose" aria-label="Close">${ICON_CLOSE}</button></div>`;
  const del = '<div class="row"><button class="btn ghost danger" id="tDel">Delete</button></div>';
  const done = () => { $('#iClose').onclick = () => { sel().clear(); lifeOf = null; render(); treeInspector(); }; const d = $('#tDel'); if (d) d.onclick = deleteTree; };
  if (!ids.length) {
    const list = toCheck(t);
    if (!list.length && !t.check?.length) { el.hidden = true; el.innerHTML = ''; return; }
    el.hidden = false;
    el.innerHTML = `${head('To check')}${list.length ? `<ul class="tocheck">${list.map((w, i) => `<li><button class="lnk" data-i="${i}">${esc(w.text)}</button></li>`).join('')}</ul>` : ''}${importNotes()}`;
    el.querySelectorAll<HTMLElement>('[data-i]').forEach(b => (b.onclick = () => { const w = list[Number(b.dataset.i)]; if (w.target) select([w.target]); }));
    el.querySelectorAll<HTMLElement>('[data-n]').forEach(b => (b.onclick = () => {
      pushUndo();
      t.check!.splice(Number(b.dataset.n), 1);
      if (!t.check!.length) delete t.check;
      changed(); treeInspector();
    }));
    $('#iClose').onclick = () => { el.hidden = true; };
    return;
  }
  el.hidden = false;
  const id = ids[0], ix = indexTree(t);
  const c = ix.calls.get(id), b = ix.branches.get(id), o = ix.objects.get(id), l = t.lines.find(x => x.id === id);
  const warn = treeWarnings(t, ix).filter(w => w.target === id);
  const warnHtml = warn.length ? `<ul class="tocheck">${warn.map(w => `<li>${esc(w.text)}</li>`).join('')}</ul>` : '';
  const colors = objectColors(t);
  if (c) {
    const f = callFlags(t, ix).get(c.id)!, guard = c.guard || [];
    const custom = guard.filter(g => !(PROTECTIONS as readonly string[]).includes(g)).join(', ');
    el.innerHTML = `${head('call', `var(--gt-${safeColor(colors.get(c.objectId) || 'gray')})`)}
      <label class="fld"><span>Method</span><input class="in" id="tMethod" spellcheck="false" placeholder="readLoop()" value="${esc(c.method)}"></label>
      <label class="fld"><span>On object</span><select class="in" id="tObj">${objectOptions(t, c.objectId)}<option value="+">New object…</option></select></label>
      ${check('tVia', c.via === 'callback', 'Runs here via callback', 'another object handed it over')}
      ${f.shared || f.foreign || guard.length ? `<div class="fld"><span>Protected by<em>${f.foreign ? 'called from a foreign thread' : f.shared ? 'shared by threads' : ''}</em></span><div class="chips" id="tGuard">${PROTECTIONS.map(p => `<button class="btn ghost sm${guard.includes(p) ? ' on' : ''}" data-g="${p}">${p}</button>`).join('')}</div>
        <input class="in" id="tGuardText" spellcheck="false" placeholder="or in your words" value="${esc(custom)}"></div>` : ''}
      ${warnHtml}
      <div class="row"><button class="btn ghost" id="tStart">Start a thread here…</button><button class="btn ghost" id="tHand">Hand work over…</button></div>
      <div class="row"><button class="btn ghost" id="tStop">Stop a thread…</button><button class="btn ghost" id="tAfter">Add a call after</button></div>
      <div class="row"><button class="btn ghost" id="tEarlier">← Earlier</button><button class="btn ghost" id="tLater">Later →</button><button class="btn ghost" id="tLife">Show lifetime</button></div>${del}`;
    bind('#tMethod', v => { c.method = v; });
    $<HTMLSelectElement>('#tObj').onchange = ev => {
      const v = (ev.target as HTMLSelectElement).value;
      if (v !== '+') { edit(() => { c.objectId = v; }); return; }
      // a new object: name it next
      pushUndo(); const n = newObject(); c.objectId = n.id; changed(); select([n.id]); focusFirst();
    };
    $<HTMLInputElement>('#tVia').onchange = ev => edit(() => { if ((ev.target as HTMLInputElement).checked) c.via = 'callback'; else delete c.via; });
    onSegButtons('#tGuard', g => edit(() => { const has = (c.guard || []).includes(g); c.guard = has ? c.guard!.filter(x => x !== g) : [...(c.guard || []), g]; }));
    const gt = $<HTMLInputElement>('#tGuardText');
    if (gt) { gt.addEventListener('focus', beginEdit); gt.addEventListener('input', () => { touchEdit(); const fixed = (c.guard || []).filter(g => (PROTECTIONS as readonly string[]).includes(g)); const own = gt.value.split(',').map(s => s.trim()).filter(Boolean); c.guard = [...fixed, ...own]; render(); hooks.scheduleSave(); }); gt.addEventListener('change', () => changed()); }
    $('#tStart').onclick = () => startPick('start', c.id);
    $('#tHand').onclick = () => startPick('handoff', c.id);
    $('#tStop').onclick = () => startPick('stop', c.id);
    $('#tAfter').onclick = () => addCallAfter(c.id);
    $('#tLife').onclick = () => showLifetime(c.objectId);
    const move = (d: number) => {
      const same = t.calls.filter(x => x.branchId === c.branchId), i = same.indexOf(c), j = i + d;
      if (j < 0 || j >= same.length) return;
      edit(() => { const a = t.calls.indexOf(c), z = t.calls.indexOf(same[j]); [t.calls[a], t.calls[z]] = [t.calls[z], t.calls[a]]; });
    };
    $('#tEarlier').onclick = () => move(-1); $('#tLater').onclick = () => move(1);
    startHereField(c.id);
  } else if (b) {
    const start = ix.startOf.get(b.id);
    el.innerHTML = `${head('thread', `var(--gt-${safeColor(b.color)})`)}
      <label class="fld"><span>Name</span><input class="in" id="tName" spellcheck="false" placeholder="Reader" value="${esc(b.name)}"></label>
      <div class="fld"><span>Kind</span>${seg('tKind', KINDS, b.kind)}</div>
      ${start ? `<label class="fld"><span>Started by<em>${esc(callLabel(t, start.from))}</em></span><input class="in" id="tHow" spellcheck="false" placeholder="execute, submit, new Thread" value="${esc(start.how || '')}"></label>` : ''}
      <label class="fld"><span>Runs inside<em>the object's lifetime frame</em></span><select class="in" id="tIn">${objectOptions(t, b.objectId, 'no frame')}</select></label>
      <div class="fld"><span>How it ends</span>${seg('tEnd', [['end', 'It ends'], ['exit', 'Until app exit'], ['', 'Not said']], b.end || '')}</div>
      ${b.end === 'end' ? `<label class="fld"><span>Why it ends</span><input class="in" id="tReason" spellcheck="false" placeholder="readLine() = null / IOException" value="${esc(b.reason || '')}"></label>` : ''}
      <div class="fld"><span>Color</span>${swatches('tColor', b.color, false)}</div>
      ${warnHtml}
      <div class="row"><button class="btn ghost" id="tAdd">Add a call</button></div>${del}`;
    // branches of one thread type share its name, kind and colour
    const same = () => t.branches.filter(x => x === b || (!!b.threadId && x.threadId === b.threadId));
    bind('#tName', v => { for (const x of same()) x.name = v; });
    if (start) bind('#tHow', v => { start.how = v; });
    if (b.end === 'end') bind('#tReason', v => { b.reason = v; });
    onSeg('#tKind', v => edit(() => { for (const x of same()) x.kind = v as ThreadKind; }));
    onSeg('#tEnd', v => edit(() => { b.end = (v || null) as DocBranch['end']; }));
    onSwatch('#tColor', v => edit(() => { for (const x of same()) x.color = v as GroupColor; }));
    $<HTMLSelectElement>('#tIn').onchange = ev => edit(() => { b.objectId = (ev.target as HTMLSelectElement).value || null; });
    $('#tAdd').onclick = () => addCallOn(b.id);
  } else if (o) {
    const framed = ix.framed.has(o.id);
    const life = lifetimeText(t, o.id, ix);
    el.innerHTML = `${head('object', `var(--gt-${safeColor(colors.get(o.id) || 'gray')})`)}
      <label class="fld"><span>Class</span><input class="in" id="tCls" spellcheck="false" list="tEls" value="${esc(o.cls)}"></label><datalist id="tEls">${[...new Set(hooks.elements().map(e => e.name))].sort().map(n => `<option value="${esc(n)}">`).join('')}</datalist>
      <div class="two"><label class="fld"><span>Instance<em>optional</em></span><input class="in" id="tInst" spellcheck="false" placeholder="Béla" value="${esc(o.name)}"></label>
      <label class="fld"><span>How many<em>optional</em></span><input class="in" id="tCount" spellcheck="false" placeholder="1 per client" value="${esc(o.count || '')}"></label></div>
      <label class="fld"><span>Born in<em>where "new" runs</em></span><select class="in" id="tBorn">${callOptions(t, o.bornAt, 'not shown')}</select></label>
      <div class="fld"><span>Color</span>${swatches('tColor', o.color || null, true)}</div>
      ${check('tHelper', !!o.helper, 'Helper object', 'drawn gray')}
      ${framed ? check('tFold', !!o.collapsed, 'Fold the frame into one box', 'lines from outside go to the box') : ''}
      <div class="fld"><span>Summary</span><p class="tsum" id="tSum">${objectSummary(t, o.id, ix).map(esc).join('<br>')}</p></div>
      <div class="fld${lifeOf === o.id ? ' hl' : ''}" id="tLifeF"><span>Lifetime</span><p class="tsum">${esc(life)}</p></div>
      ${warnHtml}${del}`;
    const cls = $<HTMLInputElement>('#tCls');
    bind('#tCls', v => { o.cls = v; });
    cls.addEventListener('change', () => { const hit2 = hooks.elements().find(e => e.name === cls.value.trim()); if (hit2) { o.elementId = hit2.id; o.cls = hit2.name; changed(); } });
    bind('#tInst', v => { o.name = v; });
    bind('#tCount', v => { o.count = v; });
    $<HTMLSelectElement>('#tBorn').onchange = ev => edit(() => { o.bornAt = (ev.target as HTMLSelectElement).value || null; });
    onSwatch('#tColor', v => edit(() => { o.color = (v || null) as GroupColor | null; }));
    $<HTMLInputElement>('#tHelper').onchange = ev => edit(() => { if ((ev.target as HTMLInputElement).checked) o.helper = true; else delete o.helper; });
    const fold = $<HTMLInputElement>('#tFold'); if (fold) fold.onchange = () => setFold(o.id, fold.checked);
    if (lifeOf === o.id) setTimeout(() => $('#tLifeF')?.scrollIntoView({ block: 'nearest' }), 0);
  } else if (l) {
    el.innerHTML = `${head(LINE_NAME[l.type] + ' line', l.type === 'stop' ? 'var(--danger, #c0392b)' : 'var(--ink)')}
      <label class="fld"><span>How<em>${l.type === 'start' ? 'execute, submit, new Thread' : l.type === 'handoff' ? 'queue, invokeLater, signal' : 'cancel(true), interrupt(), close()'}</em></span><input class="in" id="tHow" spellcheck="false" value="${esc(l.how || '')}"></label>
      <label class="fld"><span>From</span><select class="in" id="tFrom">${callOptions(t, l.from)}</select></label>
      <label class="fld"><span>To</span><select class="in" id="tTo">${l.type === 'handoff' ? callOptions(t, l.to) : branchOptions(t, l.to)}</select></label>
      ${warnHtml}${del}`;
    bind('#tHow', v => { l.how = v; });
    $<HTMLSelectElement>('#tFrom').onchange = ev => edit(() => { l.from = (ev.target as HTMLSelectElement).value; });
    $<HTMLSelectElement>('#tTo').onchange = ev => edit(() => { l.to = (ev.target as HTMLSelectElement).value; });
  } else { sel().clear(); treeInspector(); return; }
  done();
}
function onSegButtons(id: string, f: (g: string) => void): void {
  const el = $(id); if (el) el.onclick = ev => { const b = (ev.target as Element).closest<HTMLElement>('[data-g]'); if (b) f(b.dataset.g!); };
}
