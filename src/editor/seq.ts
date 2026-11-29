import type { Doc } from '../core/doc';
import { seqLayout } from '../core/render';
import { SEQ, rowIndexAt } from '../core/sequence';
import { esc } from '../core/vocab';
import { uid } from '../model/ids';
import type { FrameKind, SeqMsgType, SeqRow } from '../model/types';
import { beginEdit, changed, hooks, pushUndo, render, toWorld, touchEdit } from './canvas';
import { ICON_CLOSE } from './inspector';
import { $, S, doc, refs, toast } from './state';

/* ------------------------------------------------------------------------------------------------
   Editing sequence diagrams. Drag from one lifeline to another to add a message where you let go
   (to the same lifeline: a message to itself); drag a message up or down to move it; drag a
   participant's header sideways to reorder. Frames wrap the selected messages.
   ------------------------------------------------------------------------------------------------ */

type Part = NonNullable<Doc['seq']>['participants'][number];
const seq = (): NonNullable<Doc['seq']> => (doc().seq ||= { participants: [], rows: [] });
const rows = () => seq().rows, parts = () => seq().participants;
const MSG_OF: Record<string, SeqMsgType> = { msgSync: 'sync', msgAsync: 'async', msgReturn: 'return' };
const isSeq = () => doc().type === 'sequence';

function select(ids: string[], add = false): void {
  if (!add) S.seqSel = new Set();
  ids.forEach(id => (add && S.seqSel.has(id) ? S.seqSel.delete(id) : S.seqSel.add(id)));
  render(); hooks.buildInspector();
}
const after = (): number => {
  // new rows go after the last selected row, else at the end
  const ix = rows().map((r, i) => (S.seqSel.has(r.id) ? i : -1)).filter(i => i >= 0);
  return ix.length ? Math.max(...ix) + 1 : rows().length;
};

export function addParticipant(): void {
  pushUndo();
  const p: Part = { id: uid(), kind: 'external', ref: null, name: 'Participant', sub: 'external' };
  parts().push(p);
  changed(); select([p.id]); focusFirst();
}
export function addNote(): void {
  if (!parts().length) { toast('Add a participant first'); return; }
  pushUndo();
  const sel = parts().find(p => S.seqSel.has(p.id)) || parts()[0];
  const r: SeqRow = { id: uid(), kind: 'note', over: [sel.id], text: 'Note' };
  rows().splice(after(), 0, r);
  changed(); select([r.id]); focusFirst();
}
/** wraps the selected rows in a frame (or adds an empty one at the end) */
export function addFrame(frame: FrameKind): void {
  pushUndo();
  const ix = rows().map((r, i) => (S.seqSel.has(r.id) && (r.kind === 'msg' || r.kind === 'note') ? i : -1)).filter(i => i >= 0);
  const begin: SeqRow = { id: uid(), kind: 'begin', frame, guard: frame === 'loop' ? 'while connected' : 'condition' }, end: SeqRow = { id: uid(), kind: 'end' };
  if (ix.length) { rows().splice(Math.max(...ix) + 1, 0, end); rows().splice(Math.min(...ix), 0, begin); }
  else rows().push(begin, end);
  changed(); select([begin.id]); focusFirst();
}
/** removes the selection; a frame goes without what is inside it */
export function deleteSeq(): void {
  if (!S.seqSel.size) return;
  pushUndo();
  const s = seq(), gone = new Set(S.seqSel);
  s.participants = s.participants.filter(p => !gone.has(p.id));
  const alive = new Set(s.participants.map(p => p.id));
  // a frame's begin takes its else markers and its end with it
  const drop = new Set<string>();
  let depth = 0, removing: number[] = [];
  s.rows.forEach(r => {
    if (r.kind === 'begin') { depth++; if (gone.has(r.id)) { drop.add(r.id); removing.push(depth); } }
    else if (r.kind === 'else') { if (gone.has(r.id) || removing.includes(depth)) drop.add(r.id); }
    else if (r.kind === 'end') { if (removing.includes(depth)) { drop.add(r.id); removing = removing.filter(d => d !== depth); } depth--; }
    else if (gone.has(r.id)) drop.add(r.id);
  });
  s.rows = s.rows.filter(r => !drop.has(r.id)).flatMap((r): SeqRow[] => {
    if (r.kind === 'msg') return alive.has(r.from) && alive.has(r.to) ? [r] : [];
    if (r.kind === 'note') { const over = r.over.filter(o => alive.has(o)); return over.length ? [{ ...r, over }] : []; }
    return [r];
  });
  S.seqSel.clear(); changed(); hooks.buildInspector();
}

/* ---------- mouse ---------- */
let drag: any = null;
const at = (ev: PointerEvent) => (ev.target as Element).closest<HTMLElement>('[data-sp],[data-sl],[data-sm],[data-sn],[data-sf],[data-se]');
function lifelineAt(x: number, y: number): string | null {
  const el = document.elementFromPoint(x, y);
  return el?.closest<HTMLElement>('[data-sl]')?.dataset.sl || el?.closest<HTMLElement>('[data-sp]')?.dataset.sp || null;
}

export function initSeq(): void {
  const svg = refs.svg;
  // runs before the canvas's own handler, which would pan or start a selection box
  svg.addEventListener('pointerdown', ev => {
    if (!isSeq() || ev.button !== 0) return;
    const lk = (ev.target as Element).closest<HTMLElement>('[data-link]');
    if (lk) {
      ev.stopImmediatePropagation(); ev.preventDefault();
      const pid = lk.closest<HTMLElement>('[data-sp]')?.dataset.sp, part = parts().find(x => x.id === pid);
      hooks.openLink(lk.dataset.link!, part?.kind === 'element' ? part.ref || undefined : undefined); return;
    }
    const t = at(ev);
    if (!t) { if (S.seqSel.size) { S.seqSel.clear(); render(); hooks.buildInspector(); } return; }
    ev.stopImmediatePropagation(); ev.preventDefault();
    svg.setPointerCapture?.(ev.pointerId);
    const p = toWorld(ev.clientX, ev.clientY), add = ev.shiftKey || ev.ctrlKey || ev.metaKey;
    if (t.dataset.sl) { drag = { type: 'msg', from: t.dataset.sl, start: p, moved: 0 }; return; }
    const id = t.dataset.sp || t.dataset.sm || t.dataset.sn || t.dataset.sf || t.dataset.se!;
    if (!(S.seqSel.has(id) && !add)) select([id], add);
    drag = t.dataset.sp ? { type: 'col', id, start: p, moved: 0 } : (t.dataset.sm || t.dataset.sn) ? { type: 'row', id, start: p, moved: 0 } : null;
  }, true);
  svg.addEventListener('pointermove', ev => {
    if (!drag || !isSeq()) return;
    const p = toWorld(ev.clientX, ev.clientY);
    drag.moved = Math.max(drag.moved, Math.hypot(p[0] - drag.start[0], p[1] - drag.start[1]));
    if (drag.type === 'msg') {
      const c = seqLayout()?.cols.find(x => x.id === drag.from); if (!c) return;
      refs.overlay.innerHTML = `<path class="tmp-link" d="M${c.x},${drag.start[1]} L${p[0]},${p[1]}"/>`;
    }
  });
  const end = (ev: PointerEvent) => {
    if (!drag || !isSeq()) { drag = null; return; }
    const d = drag; drag = null; refs.overlay.innerHTML = '';
    const p = toWorld(ev.clientX, ev.clientY), L = seqLayout();
    if (!L) return;
    if (d.type === 'msg') {
      const to = lifelineAt(ev.clientX, ev.clientY);
      if (!to || (to === d.from && d.moved < 20)) return;
      pushUndo();
      const r: SeqRow = { id: uid(), kind: 'msg', type: MSG_OF[S.edgeMode] || 'sync', from: d.from, to, label: '' };
      rows().splice(rowIndexAt(L, rows(), Math.min(d.start[1], p[1]) + (to === d.from ? 0 : Math.abs(p[1] - d.start[1]) / 2)), 0, r);
      changed(); select([r.id]); focusFirst();
    } else if (d.type === 'row' && d.moved > 8) {
      const from = rows().findIndex(r => r.id === d.id); if (from < 0) return;
      let to = rowIndexAt(L, rows(), p[1]);
      if (to === from || to === from + 1) return;
      pushUndo();
      const [r] = rows().splice(from, 1); if (to > from) to--;
      rows().splice(to, 0, r); changed();
    } else if (d.type === 'col' && d.moved > 8) {
      const from = parts().findIndex(x => x.id === d.id);
      let to = L.cols.filter(c => c.x < p[0]).length;
      if (from < 0 || to === from || to === from + 1) return;
      pushUndo();
      const [x] = parts().splice(from, 1); if (to > from) to--;
      parts().splice(to, 0, x); changed();
    }
  };
  svg.addEventListener('pointerup', end, true);
  svg.addEventListener('pointercancel', () => { drag = null; refs.overlay.innerHTML = ''; }, true);
  hooks.seqInspector = seqInspector;
}

/* ---------- inspector ---------- */
/** a participant can open another diagram (e.g. its class diagram) */
function linkField(cur: string | null): string {
  const ds = (hooks.project()?.diagrams || []).filter(d => d.id !== doc().id);
  return `<div class="fld"><span>Details diagram<em>zoom into it from here</em></span><div class="linkrow"><select class="in" id="iLink"><option value="">none</option>${ds.map(d => `<option value="${esc(d.id)}"${d.id === cur ? ' selected' : ''}>${esc(d.name)}</option>`).join('')}</select>${cur ? '<button class="btn ghost" id="iLinkGo">Open ↗</button>' : ''}</div></div>`;
}
function bindLink(set: (v: string | null) => void): void {
  const sel = $<HTMLSelectElement>('#iLink'); if (!sel) return;
  sel.onchange = () => { pushUndo(); set(sel.value || null); changed(); seqInspector(); };
  const go = $('#iLinkGo'); if (go) go.onclick = () => hooks.openLink(sel.value);
}
const insp = () => refs.insp;
function focusFirst(): void { setTimeout(() => insp().querySelector<HTMLInputElement | HTMLTextAreaElement>('input.in, textarea')?.focus(), 0); }
function bind(sel: string, apply: (v: string) => void): void {
  const el = $<HTMLInputElement>(sel); if (!el) return;
  el.addEventListener('focus', beginEdit);
  el.addEventListener('input', () => { touchEdit(); apply(el.value); render(); hooks.scheduleSave(); });
}
const partOptions = (cur: string | null) => parts().map(p => `<option value="${esc(p.id)}"${p.id === cur ? ' selected' : ''}>${esc(p.name || 'participant')}</option>`).join('');
const seg = (id: string, items: [string, string][], cur: string, cols = items.length) =>
  `<div class="seg" id="${id}" style="grid-template-columns:repeat(${cols},1fr)">${items.map(([v, l]) => `<button data-v="${v}" class="${v === cur ? 'on' : ''}">${l}</button>`).join('')}</div>`;
const frameOf = (rowIx: number): SeqRow | null => {
  let depth = 0;
  for (let i = rowIx - 1; i >= 0; i--) { const r = rows()[i]; if (r.kind === 'end') depth++; else if (r.kind === 'begin') { if (!depth) return r; depth--; } }
  return null;
};

export function seqInspector(): void {
  const el = insp(), ids = [...S.seqSel];
  if (!ids.length) { el.hidden = true; el.innerHTML = ''; return; }
  el.hidden = false;
  const head = (chip: string) => `<div class="ih"><span class="chip" style="--c:var(--ink)">${chip}</span><h3></h3><button class="btn ib" id="iClose" aria-label="Close">${ICON_CLOSE}</button></div>`;
  const del = '<div class="row"><button class="btn ghost danger" id="sDel">Delete</button></div>';
  const done = () => { $('#iClose').onclick = () => { S.seqSel.clear(); render(); seqInspector(); }; $('#sDel') && ($('#sDel').onclick = deleteSeq); };
  if (ids.length > 1) {
    el.innerHTML = `${head(ids.length + ' selected')}<div class="fld"><span>Wrap in a frame</span>${seg('sWrap', [['alt', 'alt'], ['loop', 'loop'], ['opt', 'opt']], '')}</div>${del}`;
    $('#sWrap').onclick = ev => { const b = (ev.target as Element).closest<HTMLElement>('[data-v]'); if (b) addFrame(b.dataset.v as FrameKind); };
    done(); return;
  }
  const id = ids[0], p = parts().find(x => x.id === id) as Part | undefined, ix = rows().findIndex(r => r.id === id), r = rows()[ix];
  if (p) {
    const threads = hooks.threads(), names = [...new Set(hooks.allElements().map(e => e.name))].sort();
    el.innerHTML = `${head('participant')}
      <div class="fld"><span>Is a</span>${seg('sKind', [['element', 'Class / component'], ['thread', 'Thread'], ['external', 'Other']], p.kind)}</div>
      ${p.kind === 'element' ? `<label class="fld"><span>Element<em>pick one, or type a new name</em></span><input class="in" id="sName" list="sEls" spellcheck="false" value="${esc(p.name)}"></label><datalist id="sEls">${names.map(n => `<option value="${esc(n)}">`).join('')}</datalist>` : ''}
      ${p.kind === 'thread' ? `<label class="fld"><span>Thread</span><select class="in" id="sThread"><option value="">pick a thread type…</option>${threads.map(t => `<option value="${esc(t.id)}"${t.id === p.ref ? ' selected' : ''}>${esc(t.name || 'thread')}</option>`).join('')}</select></label>${threads.length ? '' : '<p class="muted" style="margin:0;font-size:12.5px">Thread types come from the lanes of thread diagrams in this project.</p>'}` : ''}
      ${p.kind === 'external' ? `<label class="fld"><span>Name</span><input class="in" id="sName" spellcheck="false" value="${esc(p.name)}"></label>` : ''}
      ${linkField(p.linkTo || null)}
      <div class="row"><button class="btn ghost" id="sLeft">← Move left</button><button class="btn ghost" id="sRight">Move right →</button></div>${del}`;
    $('#sKind').onclick = ev => {
      const b = (ev.target as Element).closest<HTMLElement>('[data-v]'); if (!b || b.dataset.v === p.kind) return;
      pushUndo(); p.kind = b.dataset.v as Part['kind']; p.ref = null; p.color = null; p.sub = p.kind === 'external' ? 'external' : p.kind; changed(); seqInspector();
    };
    if (p.kind === 'external') bind('#sName', v => { p.name = v; });
    if (p.kind === 'element') {
      const inp = $<HTMLInputElement>('#sName');
      bind('#sName', v => { p.name = v; });
      // an existing element is linked (renames elsewhere show here); a new name makes a new class
      inp.addEventListener('change', () => {
        const v = inp.value.trim(), hit = hooks.allElements().find(e => e.name === v);
        p.ref = hit ? hit.id : uid(); p.name = hit ? hit.name : v; p.sub = hit ? hit.kind : 'class'; changed();
      });
    }
    if (p.kind === 'thread') $<HTMLSelectElement>('#sThread').onchange = ev => {
      const t = threads.find(x => x.id === (ev.target as HTMLSelectElement).value);
      pushUndo(); p.ref = t?.id || null; p.name = t?.name || ''; p.color = (t?.color as Part['color']) || null; p.sub = t ? 'thread' : 'thread'; changed(); seqInspector();
    };
    bindLink(v => { p.linkTo = v; });
    const move = (d: number) => { const i = parts().indexOf(p), j = i + d; if (j < 0 || j >= parts().length) return; pushUndo(); [parts()[i], parts()[j]] = [parts()[j], parts()[i]]; changed(); };
    $('#sLeft').onclick = () => move(-1); $('#sRight').onclick = () => move(1);
  } else if (r?.kind === 'msg') {
    const inAlt = frameOf(ix)?.kind === 'begin' && (frameOf(ix) as any).frame === 'alt';
    el.innerHTML = `${head('message')}
      <label class="fld"><span>Label</span><input class="in" id="sLabel" spellcheck="false" placeholder="disconnect(), IOException…" value="${esc(r.label)}"></label>
      ${seg('sType', [['sync', 'Call'], ['async', 'Async'], ['return', 'Return']], r.type)}
      <div class="two"><label class="fld"><span>From</span><select class="in" id="sFrom">${partOptions(r.from)}</select></label><label class="fld"><span>To</span><select class="in" id="sTo">${partOptions(r.to)}</select></label></div>
      <div class="row"><button class="btn ghost" id="sUp">↑ Up</button><button class="btn ghost" id="sDown">↓ Down</button></div>
      <div class="fld"><span>Wrap in a frame</span>${seg('sWrap', [['alt', 'alt'], ['loop', 'loop'], ['opt', 'opt']], '')}</div>
      ${inAlt ? '<div class="row"><button class="btn ghost" id="sElse">Start an else branch here</button></div>' : ''}${del}`;
    bind('#sLabel', v => { r.label = v; });
    $('#sType').onclick = ev => { const b = (ev.target as Element).closest<HTMLElement>('[data-v]'); if (!b || b.dataset.v === r.type) return; pushUndo(); r.type = b.dataset.v as SeqMsgType; changed(); seqInspector(); };
    $<HTMLSelectElement>('#sFrom').onchange = ev => { pushUndo(); r.from = (ev.target as HTMLSelectElement).value; changed(); };
    $<HTMLSelectElement>('#sTo').onchange = ev => { pushUndo(); r.to = (ev.target as HTMLSelectElement).value; changed(); };
    const move = (d: number) => { const i = rows().indexOf(r), j = i + d; if (j < 0 || j >= rows().length) return; pushUndo(); [rows()[i], rows()[j]] = [rows()[j], rows()[i]]; changed(); };
    $('#sUp').onclick = () => move(-1); $('#sDown').onclick = () => move(1);
    $('#sWrap').onclick = ev => { const b = (ev.target as Element).closest<HTMLElement>('[data-v]'); if (b) addFrame(b.dataset.v as FrameKind); };
    const el2 = $('#sElse'); if (el2) el2.onclick = () => { pushUndo(); const e: SeqRow = { id: uid(), kind: 'else', guard: 'otherwise' }; rows().splice(rows().indexOf(r), 0, e); changed(); select([e.id]); focusFirst(); };
  } else if (r?.kind === 'note') {
    el.innerHTML = `${head('note')}
      <label class="fld"><span>Text</span><textarea class="ta" id="sText" style="font-family:var(--f-ui)">${esc(r.text)}</textarea></label>
      <div class="two"><label class="fld"><span>Over</span><select class="in" id="sO1">${partOptions(r.over[0] || null)}</select></label><label class="fld"><span>to</span><select class="in" id="sO2"><option value="">—</option>${partOptions(r.over[1] || null)}</select></label></div>${del}`;
    bind('#sText', v => { r.text = v; });
    const over = () => { pushUndo(); r.over = [$<HTMLSelectElement>('#sO1').value, $<HTMLSelectElement>('#sO2').value].filter(Boolean); changed(); };
    $<HTMLSelectElement>('#sO1').onchange = over; $<HTMLSelectElement>('#sO2').onchange = over;
  } else if (r?.kind === 'begin') {
    el.innerHTML = `${head('frame')}${seg('sFrame', [['alt', 'alt: either / or'], ['loop', 'loop'], ['opt', 'opt: maybe']], r.frame)}
      <label class="fld"><span>Condition</span><input class="in" id="sGuard" spellcheck="false" value="${esc(r.guard)}"></label>
      ${r.frame === 'alt' ? '<div class="row"><button class="btn ghost" id="sAddElse">Add an else branch</button></div>' : ''}
      <div class="row"><button class="btn ghost danger" id="sDel">Remove the frame (keep what is inside)</button></div>`;
    bind('#sGuard', v => { r.guard = v; });
    $('#sFrame').onclick = ev => { const b = (ev.target as Element).closest<HTMLElement>('[data-v]'); if (!b) return; pushUndo(); r.frame = b.dataset.v as FrameKind; changed(); seqInspector(); };
    const ae = $('#sAddElse'); if (ae) ae.onclick = () => {
      // before this frame's own end
      let depth = 0, at2 = rows().length;
      for (let i = ix + 1; i < rows().length; i++) { const x = rows()[i]; if (x.kind === 'begin') depth++; else if (x.kind === 'end') { if (!depth) { at2 = i; break; } depth--; } }
      pushUndo(); const e: SeqRow = { id: uid(), kind: 'else', guard: 'otherwise' }; rows().splice(at2, 0, e); changed(); select([e.id]); focusFirst();
    };
  } else if (r?.kind === 'else') {
    el.innerHTML = `${head('else')}<label class="fld"><span>Condition</span><input class="in" id="sGuard" spellcheck="false" value="${esc(r.guard)}"></label>${del}`;
    bind('#sGuard', v => { r.guard = v; });
  } else { el.hidden = true; return; }
  done();
}

/** keeps the empty-canvas hint and the frame buttons in step with the sequence */
export const seqTop = (): number => SEQ.headH;
