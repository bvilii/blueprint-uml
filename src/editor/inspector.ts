import type { REdge, RGroup, RNode } from '../core/doc';
import { F_MEM, tw } from '../core/measure';
import { ALIGN_ICONS, ARCH, EDGE_TYPES_FOR, ETYPES, GCOLORS, KINDS, clamp, esc, safeColor } from '../core/vocab';
import { ARCH_KINDS, isArchKind } from '../model/types';
import { BADGE_TEXT, sharedStatus } from '../core/render';
import { elementUsage } from '../model/usage';
import { familyOf } from '../model/merge';
import { uid } from '../model/ids';
import { ARCH_ICONS, ELEMENT_ICONS } from './icons';
import { normalizeLine } from '../java/parser';
import { prefs } from '../store/kv';
import { beginEdit, changed, deleteSelection, duplicate, fitGroup, hooks, pushUndo, render, toggleFold, touchEdit } from './canvas';
import { SPAWN_HOWS } from '../model/types';
import { SPAWN_LABEL, poolLaneFor, laneOfNode } from '../core/threadView';
import { $, S, doc, refs, nodeById, groupById, clearSel, toast } from './state';
import type { EdgeType } from '../core/doc';

/* The floating inspector card, ported unchanged from the single-file version. */

export const ICON_CLOSE = '<svg viewBox="0 0 16 16"><path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>';

export function edgeIcon(type: EdgeType): string {
  const T = ETYPES[type], W = 34, y = 6;
  let s = `<svg class="eicon" viewBox="0 0 ${W} 12">`;
  const x1 = T.start === 'arrow' ? 1 : T.start ? 12 : 1, x2 = T.end === 'tri' || T.end === 'triF' ? W - 9 : W - 1;
  const dash = T.pattern ? `stroke-dasharray="${T.pattern.split(' ').map(v => +v * 0.45).join(' ')}"` : T.dash ? 'stroke-dasharray="3 2.5"' : '';
  s += `<line x1="${x1}" y1="${y}" x2="${x2}" y2="${y}" stroke="currentColor" stroke-width="1.3" ${dash}${T.access ? ' opacity=".7"' : ''}/>`;
  if (T.end === 'triF') s += `<polygon points="${W - 1},${y} ${W - 9},${y - 4} ${W - 9},${y + 4}" fill="currentColor" stroke="currentColor" stroke-width="1.1" stroke-linejoin="round"/>`;
  if (T.start === 'arrow') s += `<polyline points="8,${y - 4} 1,${y} 8,${y + 4}" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/>`;
  if (T.icon) s += `<g transform="translate(15,6) scale(.62)"><circle r="8.5" fill="var(--panel)" stroke="currentColor" stroke-width="1.6"/><path d="${T.icon}" fill="${type === 'signal' ? 'currentColor' : 'none'}" stroke="${type === 'signal' ? 'none' : 'currentColor'}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></g>`;
  if (T.end === 'tri') s += `<polygon points="${W - 1},${y} ${W - 9},${y - 4.5} ${W - 9},${y + 4.5}" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/>`;
  if (T.end === 'arrow') s += `<polyline points="${W - 8},${y - 4} ${W - 1},${y} ${W - 8},${y + 4}" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/>`;
  if (T.start === 'dot') s += `<circle cx="5" cy="${y}" r="3.4" fill="var(--panel)" stroke="currentColor" stroke-width="1.3"/>`;
  else if (T.start && T.start !== 'arrow') s += `<polygon points="1,${y} 6.5,${y - 3.8} 12,${y} 6.5,${y + 3.8}" fill="${T.start === 'diamondF' ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/>`;
  return s + '</svg>';
}

const insp = () => refs.insp;
function autoGrow(ta: HTMLTextAreaElement): void { if (ta.id === 'iAttrs' || ta.id === 'iMeth') fitInspWidth(); ta.style.height = 'auto'; ta.style.height = (ta.scrollHeight + 2 + (ta.scrollWidth > ta.clientWidth ? 12 : 0)) + 'px'; }
function bindText(el: HTMLInputElement | HTMLTextAreaElement, apply: (v: string) => void, onCommit?: (el: HTMLTextAreaElement) => void): void {
  el.addEventListener('focus', beginEdit);
  el.addEventListener('input', () => { touchEdit(); apply(el.value); if (el.tagName === 'TEXTAREA') autoGrow(el as HTMLTextAreaElement); doc().updated = Date.now(); render(); hooks.scheduleSave(); });
  el.addEventListener('change', () => { onCommit?.(el as HTMLTextAreaElement); });
}

export function buildInspector(focusName?: boolean): void {
  if (doc().type === 'sequence') { hooks.seqInspector(); return; }
  if (doc().type === 'threads') { hooks.treeInspector(); return; }
  const el = insp();
  const nodes = [...S.selN].map(nodeById).filter((x): x is RNode => !!x), edges = [...S.selE].map(id => doc().edges.find(e => e.id === id)).filter((x): x is REdge => !!x), groups = [...S.selG].map(groupById).filter((x): x is RGroup => !!x);
  if (!nodes.length && !edges.length && !groups.length) { el.hidden = true; el.innerHTML = ''; return; }
  el.hidden = false; el.style.width = ''; placeInsp();
  if (nodes.length === 1 && !edges.length && !groups.length) { nodeInspector(nodes[0], focusName); modelSection(nodes[0]); if (!S.inst) startHereField(nodes[0].id); return; }
  if (groups.length === 1 && !nodes.length && !edges.length) return groupInspector(groups[0], focusName);
  if (edges.length === 1 && !nodes.length && !groups.length) return edgeInspector(edges[0]);
  el.innerHTML = `<div class="ih"><h3>${nodes.length ? nodes.length + (nodes.length === 1 ? ' item' : ' items') : ''}${nodes.length && edges.length ? ', ' : ''}${edges.length ? edges.length + (edges.length === 1 ? ' relationship' : ' relationships') : ''}${groups.length ? ((nodes.length || edges.length) ? ', ' : '') + groups.length + (groups.length === 1 ? ' group' : ' groups') : ''}</h3><button class="btn ib" id="iClose" aria-label="Close">${ICON_CLOSE}</button></div>
    <div class="row"><button class="btn ghost danger" id="mDel">Delete</button></div>`;
  $('#iClose').onclick = () => { clearSel(); render(); buildInspector(); };
  $('#mDel').onclick = deleteSelection;
}

function groupInspector(gp: RGroup, focusName?: boolean): void {
  const cur = safeColor(gp.color);
  insp().innerHTML = `<div class="ih"><span class="chip" style="--c:var(--gt-${cur})">group</span><h3></h3><button class="btn ib" id="iClose" aria-label="Close">${ICON_CLOSE}</button></div>
    <label class="fld"><span>Name</span><input class="in" id="iGName" spellcheck="false" value="${esc(gp.label || '')}"></label>
    <div class="fld"><span>Color</span><div class="swatches" id="iGColor">${GCOLORS.map(c => `<button class="sw${c === cur ? ' on' : ''}" data-c="${c}" style="--sw:var(--gs-${c});--swb:var(--gb-${c})" title="${c[0].toUpperCase() + c.slice(1)}" aria-label="${c}"></button>`).join('')}</div></div>
    <div class="row"><button class="btn ghost" id="iGFit">Fit to contents</button><button class="btn ghost danger" id="iDel">Delete group</button></div>`;
  const nm = $<HTMLInputElement>('#iGName');
  bindText(nm, v => { gp.label = v; });
  $('#iGColor').onclick = ev => {
    const b = (ev.target as Element).closest<HTMLElement>('[data-c]'); if (!b || b.dataset.c === cur) return;
    pushUndo(); gp.color = safeColor(b.dataset.c); changed(); buildInspector();
  };
  $('#iGFit').onclick = () => { if (!fitGroup(gp)) toast('The group is empty'); };
  $('#iClose').onclick = () => { S.selG.clear(); render(); buildInspector(); };
  $('#iDel').onclick = deleteSelection;
  if (focusName) setTimeout(() => { nm.focus(); nm.select(); }, 0);
}

function nodeInspector(n: RNode, focusName?: boolean): void {
  const kc = `var(--k-${n.kind})`;
  if (S.inst) {
    // instance view shows example copies; their content is edited in the type view
    insp().innerHTML = `<div class="ih"><span class="chip" style="--c:var(--accent)">${n.inst ? 'instance ' + n.inst : 'instance view'}</span><h3></h3><button class="btn ib" id="iClose" aria-label="Close">${ICON_CLOSE}</button></div>
      <p class="muted" style="margin:0;font-size:13px;line-height:1.5"></p>`;
    (insp().querySelector('p') as HTMLElement).textContent = `${n.name || 'This'} is shown as an example instance. Switch back to the type view to change it; arrows you draw here between instances are kept.`;
    $('#iClose').onclick = () => { S.selN.clear(); render(); buildInspector(); };
    return;
  }
  if (n.kind === 'lane' || n.kind === 'step' || n.kind === 'shared' || n.kind === 'tgroup') { threadInspector(n, focusName); return; }
  if (n.kind === 'state' || n.kind === 'initial' || n.kind === 'final') {
    insp().innerHTML = `<div class="ih"><span class="chip" style="--c:var(--k-record)">${n.kind === 'state' ? 'state' : n.kind === 'initial' ? 'start' : 'end'}</span><h3></h3><button class="btn ib" id="iClose" aria-label="Close">${ICON_CLOSE}</button></div>
      ${n.kind === 'state' ? `<label class="fld"><span>Name</span><input class="in" id="iName" spellcheck="false" value="${esc(n.name || '')}"></label>` : ''}
      <div class="row"><button class="btn ghost" id="iDup">Duplicate</button><button class="btn ghost danger" id="iDel">Delete</button></div>`;
    const nm = $<HTMLInputElement>('#iName'); if (nm) { bindText(nm, v => { n.name = v; }); if (focusName) setTimeout(() => { nm.focus(); nm.select(); }, 0); }
    $('#iClose').onclick = () => { S.selN.clear(); render(); buildInspector(); };
    $('#iDel').onclick = deleteSelection; $('#iDup').onclick = duplicate;
    return;
  }
  if (isArchKind(n.kind)) {
    const k = n.kind;
    insp().innerHTML = `<div class="ih"><span class="chip" style="--c:var(--${ARCH[k].color})">${KINDS[k].label.toLowerCase()}</span><h3></h3>${MORE_BTN}<button class="btn ib" id="iClose" aria-label="Close">${ICON_CLOSE}</button></div>
      <label class="fld"><span>Name</span><input class="in" id="iName" spellcheck="false" value="${esc(n.name || '')}"></label>
      <div class="seg seg-arch" id="iKind">${ARCH_KINDS.map(a => `<button data-k="${a}" class="${a === k ? 'on' : ''}" style="--c:var(--${ARCH[a].color})" title="${KINDS[a].label}: ${esc(ARCH[a].meaning)}">${ARCH_ICONS[a]}<span>${({ external: 'External', container: 'Container', database: 'Database', machine: 'Node', system: 'System', queue: 'Queue' } as Record<string, string>)[a] || KINDS[a].label}</span></button>`).join('')}</div>
      <label class="fld"><span>Technology</span><input class="in" id="iTech" spellcheck="false" placeholder="reverse proxy · nginx, MySQL 8, DNS · DuckDNS…" value="${esc(n.tech || '')}"></label>
      <div class="fld"><span>Icon</span><div class="icons" id="iIcon"><button data-i="" class="${n.icon ? '' : 'on'}" title="No icon">none</button>${(Object.keys(ELEMENT_ICONS) as (keyof typeof ELEMENT_ICONS)[]).map(i => `<button data-i="${i}" class="${n.icon === i ? 'on' : ''}" title="${ELEMENT_ICONS[i].label}" aria-label="${ELEMENT_ICONS[i].label}"><svg viewBox="0 0 16 16" width="16" height="16">${ELEMENT_ICONS[i].body}</svg></button>`).join('')}</div></div>
      <label class="fld"><span>Description</span><textarea class="ta" id="iDesc" style="font-family:var(--f-ui);white-space:pre-wrap" placeholder="What it does, in a sentence or two">${esc(n.description || '')}</textarea></label>
      <div class="row"><button class="btn ghost" id="iDup">Duplicate</button><button class="btn ghost danger" id="iDel">Delete</button></div>`;
    const nm = $<HTMLInputElement>('#iName');
    bindText(nm, v => { n.name = v; }); watchName(nm, n);
    bindText($<HTMLInputElement>('#iTech'), v => { n.tech = v; });
    $('#iIcon').onclick = ev => {
      const b = (ev.target as Element).closest<HTMLElement>('[data-i]'); if (!b || (b.dataset.i || null) === (n.icon || null)) return;
      pushUndo(); n.icon = (b.dataset.i || null) as RNode['icon']; if (!n.icon) delete n.icon; changed(); buildInspector();
    };
    const ta = $<HTMLTextAreaElement>('#iDesc'); bindText(ta, v => { n.description = v; }); autoGrow(ta);
    $('#iKind').onclick = ev => {
      const b = (ev.target as Element).closest<HTMLElement>('[data-k]'); if (!b || b.dataset.k === n.kind) return;
      pushUndo(); n.kind = b.dataset.k as RNode['kind']; changed(); buildInspector();
    };
    if (focusName) setTimeout(() => { nm.focus(); nm.select(); }, 0);
  } else if (n.kind === 'note') {
    insp().innerHTML = `<div class="ih"><span class="chip" style="--c:var(--note-ink)">note</span><h3></h3><button class="btn ib" id="iClose" aria-label="Close">${ICON_CLOSE}</button></div>
      <label class="fld"><span>Text</span><textarea class="ta" id="iText" style="font-family:var(--f-ui);white-space:pre-wrap">${esc(n.text || '')}</textarea></label>
      <div class="fld"><span>Alignment</span><div class="seg" id="iAlign" style="grid-template-columns:repeat(4,1fr)">${(['left', 'center', 'right', 'justify'] as const).map(a => `<button data-al="${a}" class="${(n.align || 'left') === a ? 'on' : ''}" title="${a[0].toUpperCase() + a.slice(1)}" aria-label="${a}"><svg viewBox="0 0 16 16" style="width:16px;height:16px;vertical-align:middle"><path d="${ALIGN_ICONS[a]}" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg></button>`).join('')}</div></div>
      ${n.w || n.h ? '<div class="row"><button class="btn ghost" id="iAuto">Auto size</button></div>' : ''}
      <div class="row"><button class="btn ghost" id="iDup">Duplicate</button><button class="btn ghost danger" id="iDel">Delete</button></div>`;
    const ta = $<HTMLTextAreaElement>('#iText'); bindText(ta, v => { n.text = v; }); autoGrow(ta);
    $('#iAlign').onclick = ev => {
      const b = (ev.target as Element).closest<HTMLElement>('[data-al]'); if (!b || b.dataset.al === (n.align || 'left')) return;
      pushUndo(); n.align = b.dataset.al as RNode['align']; changed(); buildInspector();
    };
    const auto = $('#iAuto'); if (auto) auto.onclick = () => { pushUndo(); delete n.w; delete n.h; changed(); buildInspector(); };
    if (focusName) setTimeout(() => { ta.focus(); ta.select(); }, 0);
  } else {
    const isEnum = n.kind === 'enum';
    insp().innerHTML = `<div class="ih"><span class="chip" style="--c:${kc}">${KINDS[n.kind].label.toLowerCase()}</span><h3></h3>${MORE_BTN}<button class="btn ib" id="iClose" aria-label="Close">${ICON_CLOSE}</button></div>
      <label class="fld"><span>Name</span><input class="in" id="iName" spellcheck="false" value="${esc(n.name || '')}"></label>
      <div class="seg" id="iKind">${(['class', 'interface', 'abstract', 'enum', 'record'] as const).map(k => `<button data-k="${k}" class="${k === n.kind ? 'on' : ''}" style="--c:var(--k-${k})">${KINDS[k].label}</button>`).join('')}</div>
      <label class="fld"><span>${isEnum ? 'Constants' : 'Fields'}<em>${(n.attrs || []).filter(Boolean).length || ''}</em></span><textarea class="ta" id="iAttrs" spellcheck="false" placeholder="${isEnum ? 'ACTIVE&#10;CLOSED' : '- name: String&#10;- items: List&lt;Item&gt;'}">${esc((n.attrs || []).join('\n'))}</textarea></label>
      <label class="fld"><span>Methods<em>${(n.methods || []).filter(Boolean).length || ''}</em></span><textarea class="ta" id="iMeth" spellcheck="false" placeholder="+ total(): BigDecimal&#10;static + of(id: long): Order">${esc((n.methods || []).join('\n'))}</textarea></label>
      <div class="row"><button class="btn ghost" id="iDup">Duplicate</button><button class="btn ghost danger" id="iDel">Delete</button></div>`;
    const nm = $<HTMLInputElement>('#iName');
    bindText(nm, v => { n.name = v; }); watchName(nm, n);
    const at = $<HTMLTextAreaElement>('#iAttrs'), me = $<HTMLTextAreaElement>('#iMeth');
    const normalizeTa = (ta: HTMLTextAreaElement, key: 'attrs' | 'methods') => {
      const out = ta.value.split('\n').flatMap(l => normalizeLine(l, n));
      if (out.join('\n') !== ta.value) { ta.value = out.join('\n'); n[key] = out; render(); hooks.scheduleSave(); }
    };
    bindText(at, v => { n.attrs = v.split('\n'); }, ta => normalizeTa(ta, 'attrs'));
    bindText(me, v => { n.methods = v.split('\n'); }, ta => normalizeTa(ta, 'methods'));
    autoGrow(at); autoGrow(me);
    $('#iKind').onclick = ev => {
      const b = (ev.target as Element).closest<HTMLElement>('[data-k]'); if (!b || b.dataset.k === n.kind) return;
      pushUndo(); n.kind = b.dataset.k as RNode['kind']; changed(); buildInspector();
    };
    if (focusName) setTimeout(() => { nm.focus(); nm.select(); }, 0);
  }
  $('#iClose').onclick = () => { S.selN.clear(); render(); buildInspector(); };
  $('#iDel').onclick = deleteSelection;
  $('#iDup').onclick = duplicate;
  const more = document.getElementById('iMore'); if (more) more.onclick = () => hooks.boxMenu(n.id, more);
}
const MORE_BTN = '<button class="btn ib" id="iMore" title="More: show in another diagram, go to, remove…" aria-label="More actions"><svg viewBox="0 0 16 16"><circle cx="3.5" cy="8" r="1.3" fill="currentColor"/><circle cx="8" cy="8" r="1.3" fill="currentColor"/><circle cx="12.5" cy="8" r="1.3" fill="currentColor"/></svg></button>';
/** a committed new name that another element already has asks whether this box shows that one */
function watchName(el: HTMLInputElement, n: RNode): void {
  let before = n.name || '';
  el.addEventListener('focus', () => { before = n.name || ''; });
  el.addEventListener('change', () => { const b = before; before = n.name || ''; hooks.nameCommitted(n.id, b); });
}

/* ---------- callbacks ---------- */
/** "this::disconnect" from a ClientHandler step → ClientHandler.disconnect() */
export function calledMethod(e: REdge, from: RNode | undefined): { cls: string; method: string; elementId?: string } | null {
  const m = /(\w+)\s*::\s*(\w+)/.exec(e.label || '');
  if (!m) return null;
  const self = m[1] === 'this' || m[1] === from?.name;
  return { cls: self ? from?.name || m[1] : m[1], method: m[2] + '()', elementId: self ? from?.elementId : undefined };
}
/** a callback drawn to a lane (or to one of its steps): offer to put the called method in that lane as a step */
function callbackOffer(e: REdge): void {
  const from = nodeById(e.from), to = nodeById(e.to);
  const lane = to?.kind === 'lane' ? to : to?.kind === 'step' && !to.via && to.lane ? nodeById(to.lane) : null;
  const call = calledMethod(e, from);
  if (!lane || !call || doc().nodes.some(n => n.kind === 'step' && n.lane === lane.id && n.via && n.name === call.cls && n.member === call.method)) return;
  const box = document.createElement('div');
  box.className = 'offer';
  box.innerHTML = `<p></p><div class="row"><button class="btn primary" id="iCbAdd">Add step</button><button class="btn ghost" id="iCbNo">Not now</button></div>`;
  box.querySelector('p')!.textContent = `Add ${call.cls}.${call.method} as a step in ${lane.name || 'this lane'}? It runs there, on that lane's thread.`;
  insp().insertBefore(box, insp().querySelector(':scope > .row:last-of-type'));
  $('#iCbNo').onclick = () => box.remove();
  $('#iCbAdd').onclick = () => {
    pushUndo();
    const lg = S.geom.get(lane.id)!, inLane = doc().nodes.filter(n => n.kind === 'step' && n.lane === lane.id).map(n => S.geom.get(n.id)!).filter(Boolean);
    const y = Math.max(lg.y + lg.lane!.headH + 20, ...inLane.map(g => g.y + g.h + 24));
    const step: RNode = { id: uid(), kind: 'step', name: call.cls, member: call.method, via: 'callback', x: lg.x + 20, y: Math.round(y / 10) * 10, lane: lane.id, ...(call.elementId ? { elementId: call.elementId } : {}) };
    if (step.y + 60 > lg.y + lg.h) lane.h = (lane.h || lg.h) + 80;   // room for it
    doc().nodes.push(step);
    e.to = step.id; delete e.toAnchor;   // the callback now ends where it is called
    changed(); buildInspector();
  };
}

/* ---------- Phase 5: one model, many views ---------- */
/** where a change to this element shows, a name another element has too, and the diagram this box zooms into */
function modelSection(n: RNode): void {
  const p = hooks.project(), el = insp(); if (!p || S.inst) return;
  const usage = n.elementId ? elementUsage(p, n.elementId).filter(u => u.diagramId !== doc().id) : [];
  const isBox = ['class', 'interface', 'abstract', 'enum', 'record'].includes(n.kind) || isArchKind(n.kind);
  // a class box details into a diagram that does not show it already (that one is reached with "Go to")
  const showing = new Set(n.elementId && isBox ? elementUsage(p, n.elementId).map(u => u.diagramId) : []);
  const ds = p.diagrams.filter(d => d.id !== doc().id && (!showing.has(d.id) || d.id === n.linkTo));
  const box = document.createElement('div');
  box.className = 'model';
  // boxes that show a project element (a new one gets its element when the diagram is saved)
  const isElement = !!n.elementId || ['class', 'interface', 'abstract', 'enum', 'record', 'step', 'shared'].includes(n.kind) || isArchKind(n.kind);
  const e = n.elementId ? p.elements.find(x => x.id === n.elementId) : undefined;
  const dups = e && e.name.trim() ? p.elements.filter(x => x.id !== e.id && x.name.trim() === e.name.trim() && familyOf(x.kind) === familyOf(e.kind) && (x.package || '') === (e.package || '')) : [];
  box.innerHTML = `${dups.length ? `<div class="offer" id="iDupName"><p></p><div class="row"><button class="btn primary" id="iMerge">Merge…</button></div></div>` : ''}
    ${isElement ? `<div class="fld"><span>Changes show on${usage.length ? ' <b class="shared-mark" title="Shared: one element on several diagrams">⧉</b>' : ''}</span><div class="usage" id="iUsage"><em class="muted">this diagram</em>${usage.map(u => `<button class="chipbtn" data-d="${esc(u.diagramId)}">${esc(u.name)}</button>`).join('')}</div></div>` : ''}
    <div class="fld"><span>Details diagram<em>zoom into it from this box</em></span><div class="linkrow"><select class="in" id="iLink"><option value="">none</option>${ds.map(d => `<option value="${esc(d.id)}"${d.id === n.linkTo ? ' selected' : ''}>${esc(d.name)}</option>`).join('')}</select>${n.linkTo ? '<button class="btn ghost" id="iLinkGo">Open ↗</button>' : ''}</div></div>`;
  if (dups.length) box.querySelector('#iDupName p')!.textContent = `Another element is also named ${e!.name}. A change here does not show on it.`;
  const actions = el.querySelector(':scope > .row:last-of-type');
  if (actions) el.insertBefore(box, actions); else el.append(box);
  box.querySelectorAll<HTMLElement>('[data-d]').forEach(b => { b.onclick = () => hooks.openLink(b.dataset.d!, n.elementId); });
  const mg = document.getElementById('iMerge'); if (mg) mg.onclick = () => hooks.mergeDuplicate(n.id);
  const sel = $<HTMLSelectElement>('#iLink');
  sel.onchange = () => { pushUndo(); n.linkTo = sel.value || null; if (!n.linkTo) delete n.linkTo; changed(); buildInspector(); };
  const go = $('#iLinkGo'); if (go) go.onclick = () => hooks.openLink(n.linkTo!, n.elementId);
}

/* ---------- thread diagrams ---------- */
const TKIND_LABEL: Record<string, string> = { platform: 'Platform', virtual: 'Virtual', edt: 'Swing EDT', pool: 'Pool' };
const MULTI_LABEL: Record<string, string> = { app: '1 per app', per: '1 per …', pool: 'Pool of …' };
const BADGE_HELP: Record<string, string> = {
  immutable: 'never changes after it is built', volatile: 'a volatile field: writes are seen by other threads',
  concurrent: 'a concurrent collection or queue (ConcurrentHashMap, BlockingQueue…)', locked: 'guarded by synchronized or a lock',
  confined: 'only one thread ever uses it',
};
/** the methods of a step's class in the project model, as "name()" choices */
function methodsOf(n: RNode): string[] {
  const e = hooks.project()?.elements.find(x => x.id === n.elementId) || hooks.project()?.elements.find(x => x.name === n.name);
  return [...new Set((e?.methods || []).map(l => { const m = /([A-Za-z_$][\w$]*)\s*\(/.exec(l); return m ? m[1] + '()' : null; }).filter((x): x is string => !!x))];
}
/** a text field that picks one of the project's classes, or names a new one */
function classField(n: RNode): string {
  const names = [...new Set(hooks.elements().map(e => e.name).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  return `<label class="fld"><span>Class<em>pick one, or type a new name</em></span><input class="in" id="iCls" list="clsList" spellcheck="false" value="${esc(n.name || '')}"></label>
    <datalist id="clsList">${names.map(x => `<option value="${esc(x)}">`).join('')}</datalist>`;
}
function bindClass(n: RNode): void {
  const el = $<HTMLInputElement>('#iCls');
  bindText(el, v => { n.name = v; });
  // on commit: an existing class is linked (so renaming it anywhere updates it here); a new name makes a new class
  el.addEventListener('change', () => {
    const v = el.value.trim(), hit = hooks.elements().find(x => x.name === v);
    if (hit) { n.elementId = hit.id; n.name = hit.name; }
    else if (v) { n.elementId = uid(); n.name = v; }
    changed();
  });
}
function threadInspector(n: RNode, focusName?: boolean): void {
  const close = `<button class="btn ib" id="iClose" aria-label="Close">${ICON_CLOSE}</button>`;
  const actions = `<div class="row"><button class="btn ghost" id="iDup">Duplicate</button><button class="btn ghost danger" id="iDel">Delete</button></div>`;
  if (n.kind === 'tgroup') {
    const ins = n.instances || ['A', 'B'];
    insp().innerHTML = `<div class="ih"><span class="chip" style="--c:var(--muted)">thread group</span><h3></h3>${close}</div>
      <label class="fld"><span>Name</span><input class="in" id="iName" spellcheck="false" placeholder="client connection" value="${esc(n.name || '')}"></label>
      <div class="fld"><span>How many</span><div class="seg" id="iMulti" style="grid-template-columns:repeat(3,1fr)">${(['app', 'per', 'pool'] as const).map(k => `<button data-v="${k}" class="${(n.multi || 'per') === k ? 'on' : ''}">${MULTI_LABEL[k]}</button>`).join('')}</div></div>
      ${n.multi === 'per' || n.multi === 'pool' ? `<label class="fld"><span>${n.multi === 'per' ? '1 per what' : 'Pool size'}</span><input class="in" id="iOf" spellcheck="false" placeholder="client, connection…" value="${esc(n.of || '')}"></label>` : ''}
      <div class="two"><label class="fld"><span>Instance names</span><input class="in" id="iIns1" spellcheck="false" placeholder="A" value="${esc(ins[0])}"></label><label class="fld"><span>&nbsp;</span><input class="in" id="iIns2" spellcheck="false" placeholder="B" value="${esc(ins[1])}"></label></div>
      <p class="muted" style="margin:0;font-size:12.5px">Lanes and shared objects inside the group belong to one instance of it. Instance view shows two, named here.</p>
      <label class="chk"><input type="checkbox" id="iFold"${n.collapsed ? ' checked' : ''}>Collapse into one box<small>the arrows to its lanes attach to the box</small></label>
      ${actions}`;
    $<HTMLInputElement>('#iFold').onchange = () => toggleFold(n.id);
    const nm = $<HTMLInputElement>('#iName'); bindText(nm, v => { n.name = v; });
    const of = $<HTMLInputElement>('#iOf'); if (of) bindText(of, v => { n.of = v; });
    bindText($<HTMLInputElement>('#iIns1'), v => { n.instances = [v || 'A', n.instances?.[1] || 'B']; });
    bindText($<HTMLInputElement>('#iIns2'), v => { n.instances = [n.instances?.[0] || 'A', v || 'B']; });
    $('#iMulti').onclick = ev => { const b = (ev.target as Element).closest<HTMLElement>('[data-v]'); if (!b || b.dataset.v === n.multi) return; pushUndo(); n.multi = b.dataset.v as RNode['multi']; changed(); buildInspector(); };
    if (focusName) setTimeout(() => { nm.focus(); nm.select(); }, 0);
  } else if (n.kind === 'lane') {
    const cur = safeColor(n.color), grp = n.tgroup ? nodeById(n.tgroup) : null;
    insp().innerHTML = `<div class="ih"><span class="chip" style="--c:var(--gt-${cur})">thread</span><h3></h3>${close}</div>
      <label class="fld"><span>Name</span><input class="in" id="iName" spellcheck="false" value="${esc(n.name || '')}"></label>
      <div class="fld"><span>Kind</span><div class="seg" id="iTKind" style="grid-template-columns:repeat(4,1fr)">${(['platform', 'virtual', 'edt', 'pool'] as const).map(k => `<button data-v="${k}" class="${(n.tkind || 'platform') === k ? 'on' : ''}">${TKIND_LABEL[k]}</button>`).join('')}</div></div>
      ${grp ? `<p class="muted" id="iInGroup" style="margin:0;font-size:12.5px"></p>` : `<div class="fld"><span>How many</span><div class="seg" id="iMulti" style="grid-template-columns:repeat(3,1fr)">${(['app', 'per', 'pool'] as const).map(k => `<button data-v="${k}" class="${(n.multi || 'app') === k ? 'on' : ''}">${MULTI_LABEL[k]}</button>`).join('')}</div></div>`}
      ${!grp && (n.multi === 'per' || n.multi === 'pool') ? `<label class="fld"><span>${n.multi === 'per' ? '1 per what' : 'Pool size'}</span><input class="in" id="iOf" spellcheck="false" placeholder="${n.multi === 'per' ? 'client, connection, request…' : '8, N, cores…'}" value="${esc(n.of || '')}"></label>` : ''}
      <div class="fld"><span>Color</span><div class="swatches" id="iTColor">${GCOLORS.map(c => `<button class="sw${c === cur ? ' on' : ''}" data-c="${c}" style="--sw:var(--gs-${c});--swb:var(--gb-${c})" title="${c[0].toUpperCase() + c.slice(1)}" aria-label="${c}"></button>`).join('')}</div></div>
      <label class="fld"><span>Started by</span><input class="in" id="iStart" spellcheck="false" placeholder="main(), accept loop, executor.submit…" value="${esc(n.startedBy || '')}"></label>
      <label class="fld"><span>Ends when</span><input class="in" id="iEnd" spellcheck="false" placeholder="the socket closes, on shutdown…" value="${esc(n.endsWhen || '')}"></label>
      ${actions}`;
    const nm = $<HTMLInputElement>('#iName');
    bindText(nm, v => { n.name = v; });
    bindText($<HTMLInputElement>('#iStart'), v => { n.startedBy = v; });
    bindText($<HTMLInputElement>('#iEnd'), v => { n.endsWhen = v; });
    const of = $<HTMLInputElement>('#iOf'); if (of) bindText(of, v => { n.of = v; });
    const seg = (sel: string, key: 'tkind' | 'multi') => { $(sel).onclick = ev => {
      const b = (ev.target as Element).closest<HTMLElement>('[data-v]'); if (!b || b.dataset.v === n[key]) return;
      pushUndo(); (n as any)[key] = b.dataset.v; changed(); buildInspector();
    }; };
    seg('#iTKind', 'tkind'); if (!grp) seg('#iMulti', 'multi');
    if (grp) $('#iInGroup').textContent = `One in each ${grp.name || 'group'} (${grp.multi === 'per' ? '1 per ' + (grp.of || 'X') : grp.multi === 'pool' ? 'pool of ' + (grp.of || 'N') : '1 per app'}): the group sets how many.`;
    $('#iTColor').onclick = ev => {
      const b = (ev.target as Element).closest<HTMLElement>('[data-c]'); if (!b || b.dataset.c === cur) return;
      pushUndo(); n.color = safeColor(b.dataset.c); changed(); buildInspector();
    };
    if (focusName) setTimeout(() => { nm.focus(); nm.select(); }, 0);
  } else if (n.kind === 'step') {
    const lane = n.lane ? nodeById(n.lane) : null;
    insp().innerHTML = `<div class="ih"><span class="chip" style="--c:var(--ink)">step</span><h3></h3>${close}</div>
      ${classField(n)}
      <label class="fld"><span>Method<em>from the class, or type one</em></span><input class="in" id="iMember" list="methList" spellcheck="false" placeholder="run(), handleMessage()…" value="${esc(n.member || '')}"></label>
      <datalist id="methList">${methodsOf(n).map(m => `<option value="${esc(m)}">`).join('')}</datalist>
      <p class="muted" id="iWhere" style="margin:0;font-size:12.5px"></p>
      ${actions}`;
    $('#iWhere').textContent = lane ? `Runs on: ${lane.name || 'thread'}` : 'Drag it into a lane to say which thread runs it.';
    bindClass(n);
    bindText($<HTMLInputElement>('#iMember'), v => { n.member = v; });
    if (focusName) setTimeout(() => { const c = $<HTMLInputElement>('#iCls'); c.focus(); c.select(); }, 0);
  } else {
    const st = sharedStatus(doc(), n), lanes = doc().nodes.filter(x => x.kind === 'lane');
    insp().innerHTML = `<div class="ih"><span class="chip" style="--c:var(--ink)">shared object</span><h3></h3>${close}</div>
      ${classField(n)}
      <label class="fld"><span>Field or instance</span><input class="in" id="iMember" spellcheck="false" placeholder="messageQueue : BlockingQueue" value="${esc(n.member || '')}"></label>
      <div class="fld"><span>Thread-safety</span><div class="elist" id="iBadge">${(['', 'immutable', 'volatile', 'concurrent', 'locked', 'confined'] as const).map(b => `<button class="eopt${(n.badge || '') === b ? ' on' : ''}" data-b="${b}">${b ? BADGE_TEXT[b] : 'none yet'}<small>${b ? esc(BADGE_HELP[b]) : ''}</small></button>`).join('')}</div></div>
      <label class="fld"><span>Each thread has its own copy</span><select class="in" id="iOwner"><option value="">no, one shared object</option>${lanes.map(l => `<option value="${esc(l.id)}"${n.owner === l.id ? ' selected' : ''}>yes, one per ${esc(l.name || 'thread')}</option>`).join('')}</select></label>
      <label class="fld" style="flex-direction:row;align-items:center;gap:8px;cursor:pointer"><input type="checkbox" id="iFold"${n.collapsed ? ' checked' : ''} style="accent-color:var(--accent);width:15px;height:15px"><span style="text-transform:none;letter-spacing:0;font-size:13px;color:var(--ink)">Fold access arrows into a “used by” list</span></label>
      <p class="muted" id="iStatus" style="margin:0;font-size:12.5px"></p>
      ${actions}`;
    $('#iStatus').textContent = st.tip;
    if (st.cls === 'bd-warn') $('#iStatus').style.color = 'var(--danger)';
    bindClass(n);
    bindText($<HTMLInputElement>('#iMember'), v => { n.member = v; });
    $('#iBadge').onclick = ev => {
      const b = (ev.target as Element).closest<HTMLElement>('[data-b]'); if (!b || b.dataset.b === (n.badge || '')) return;
      pushUndo(); n.badge = (b.dataset.b || null) as RNode['badge']; changed(); buildInspector();
    };
    $<HTMLInputElement>('#iFold').onchange = ev => { pushUndo(); n.collapsed = (ev.target as HTMLInputElement).checked || undefined; if (!n.collapsed) delete n.collapsed; changed(); buildInspector(); };
    $<HTMLSelectElement>('#iOwner').onchange = ev => { pushUndo(); n.owner = (ev.target as HTMLSelectElement).value || null; changed(); buildInspector(); };
    if (focusName) setTimeout(() => { const c = $<HTMLInputElement>('#iCls'); c.focus(); c.select(); }, 0);
  }
  $('#iClose').onclick = () => { S.selN.clear(); render(); buildInspector(); };
  $('#iDel').onclick = deleteSelection;
  $('#iDup').onclick = duplicate;
}

function edgeInspector(e: REdge): void {
  const a = nodeById(e.from) || groupById(e.from), b = nodeById(e.to) || groupById(e.to);
  const nm = (n: any) => esc(n?.kind === 'note' ? 'note' : (n?.name || n?.label || '?'));
  if (e.type === 'note') {
    insp().innerHTML = `<div class="ih"><span class="chip" style="--c:var(--note-ink)">note link</span><h3></h3><button class="btn ib" id="iClose" aria-label="Close">${ICON_CLOSE}</button></div>
      <div class="ends"><b>${nm(a)}</b><span class="muted">┄</span><b>${nm(b)}</b></div>
      <div class="row"><button class="btn ghost danger" id="iDel">Delete</button></div>`;
    $('#iClose').onclick = () => { S.selE.clear(); S.selG.clear(); render(); buildInspector(); };
    $('#iDel').onclick = deleteSelection;
    return;
  }
  const threads = doc().type === 'threads' || doc().type === 'state', arch = doc().type === 'architecture' || threads, types = EDGE_TYPES_FOR[doc().type || 'class'];
  if (e.derived) {
    insp().innerHTML = `<div class="ih"><span class="chip" style="--c:var(--edge)">${esc(ETYPES[e.type].label.toLowerCase())}</span><h3></h3><button class="btn ib" id="iClose" aria-label="Close">${ICON_CLOSE}</button></div>
      <p class="muted" style="margin:0;font-size:13px;line-height:1.5">This arrow comes from the type view and is repeated for each example instance. Edit it there.</p>`;
    $('#iClose').onclick = () => { S.selE.clear(); render(); buildInspector(); };
    return;
  }
  insp().innerHTML = `<div class="ih"><span class="chip" style="--c:var(--edge)">${doc().type === 'state' ? 'transition' : threads ? (ETYPES[e.type].access ? 'access' : 'hand-off') + (e.instance ? ' · instances' : '') : arch ? 'arrow' : 'relationship'}</span><h3></h3><button class="btn ib" id="iClose" aria-label="Close">${ICON_CLOSE}</button></div>
    <div class="ends"><b>${nm(a)}</b><span class="muted">→</span><b>${nm(b)}</b><button class="btn ib" id="iRev" title="Reverse direction" aria-label="Reverse direction"><svg viewBox="0 0 16 16"><path d="M3 5.5h9.5L10 3M13 10.5H3.5L6 13" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg></button></div>
    <div class="elist" id="iType">${(types.length ? types : (Object.keys(ETYPES) as EdgeType[]).filter(k => k !== 'note')).map(k => `<button class="eopt${k === e.type ? ' on' : ''}" data-t="${k}">${edgeIcon(k)}${ETYPES[k].label}<small>${esc(ETYPES[k].hint)}</small></button>`).join('')}</div>
    <label class="fld"><span>Label</span><input class="in" id="iLabel" spellcheck="false" placeholder="${doc().type === 'state' ? 'login ok, logout…' : threads ? 'put(message), interrupt()…' : arch ? 'HTTPS, JDBC, publishes…' : ''}" value="${esc(e.label || '')}"></label>
    ${e.type === 'spawn' ? `<div class="two"><label class="fld"><span>How it starts</span><select class="in" id="iHow"><option value="">not said</option>${SPAWN_HOWS.map(h => `<option value="${h}"${e.how === h ? ' selected' : ''}>${esc(SPAWN_LABEL[h])}</option>`).join('')}${e.how && !(SPAWN_HOWS as readonly string[]).includes(e.how) ? `<option value="${esc(e.how)}" selected>${esc(e.how)}</option>` : ''}</select></label><label class="fld"${e.how === 'submit' || e.how === 'execute' ? '' : ' hidden'}><span>Executor</span><input class="in" id="iExec" spellcheck="false" placeholder="clientPool" value="${esc(e.executor || '')}"></label></div>` : ''}
    ${doc().type === 'architecture' ? `<div class="two"><label class="fld"><span>Protocol</span><input class="in" id="iProto" spellcheck="false" placeholder="TLS 1.3, HTTPS, JDBC…" value="${esc(e.protocol || '')}"></label><label class="fld"><span>Port</span><input class="in" id="iPort" spellcheck="false" placeholder="TCP 9099" value="${esc(e.port || '')}"></label></div>` : ''}
    <div class="two"${arch ? ' hidden' : ''}><label class="fld"><span>Source end</span><input class="in" id="iFM" list="multList" spellcheck="false" placeholder="1" value="${esc(e.fromMult || '')}"></label>
    <label class="fld"><span>Target end</span><input class="in" id="iTM" list="multList" spellcheck="false" placeholder="0..*" value="${esc(e.toMult || '')}"></label></div>
    <datalist id="multList"><option value="1"><option value="0..1"><option value="*"><option value="1..*"><option value="0..*"></datalist>
    <div class="row"><button class="btn ghost danger" id="iDel">Delete</button></div>`;
  $('#iClose').onclick = () => { S.selE.clear(); S.selG.clear(); render(); buildInspector(); };
  $('#iDel').onclick = deleteSelection;
  $('#iRev').onclick = () => {
    pushUndo(); [e.from, e.to] = [e.to, e.from]; [e.fromMult, e.toMult] = [e.toMult, e.fromMult]; [e.fromAnchor, e.toAnchor] = [e.toAnchor, e.fromAnchor];
    if (!e.fromAnchor) delete e.fromAnchor; if (!e.toAnchor) delete e.toAnchor; changed(); buildInspector();
  };
  $('#iType').onclick = ev => {
    const t = (ev.target as Element).closest<HTMLElement>('[data-t]'); if (!t || t.dataset.t === e.type) return;
    pushUndo(); e.type = t.dataset.t as EdgeType; S.edgeMode = e.type as typeof S.edgeMode; hooks.updateEdgeBtn(); changed(); buildInspector();
  };
  // a callback's label names the method ("this::disconnect"): once it is in, the offer to add the step can appear
  bindText($<HTMLInputElement>('#iLabel'), v => { e.label = v; }, () => { if (e.type === 'callback') buildInspector(); });
  if (e.type === 'callback' && !e.derived) callbackOffer(e);
  if (e.type === 'spawn') spawnFields(e);
  const pr = $<HTMLInputElement>('#iProto'), po = $<HTMLInputElement>('#iPort');
  if (pr) bindText(pr, v => { e.protocol = v; if (!v) delete e.protocol; });
  if (po) bindText(po, v => { e.port = v; if (!v) delete e.port; });
  bindText($<HTMLInputElement>('#iFM'), v => { e.fromMult = v; });
  bindText($<HTMLInputElement>('#iTM'), v => { e.toMult = v; });
}

/* the inspector card can be dragged by any non-control area; its position is remembered */
let inspPos: { x?: number; y?: number } | null = null;
const phone = () => matchMedia('(max-width:640px)').matches;
function placeInsp(): void {
  const el = insp();
  if (phone()) { Object.assign(el.style, { left: '', top: '', right: '', width: '', maxHeight: '' }); return; }
  if (!inspPos || inspPos.x == null) { Object.assign(el.style, { left: '', top: '', right: '', maxHeight: '' }); return; }
  // keep the whole card on screen: it moves up instead of shrinking at the bottom edge
  const sr = refs.stage.getBoundingClientRect(), w = el.offsetWidth || 304, h = el.offsetHeight || 0;
  const x = clamp(inspPos.x, 8, Math.max(8, sr.width - w - 8)), y = clamp(inspPos.y!, 12, Math.max(12, sr.height - h - 12));
  Object.assign(el.style, { left: x + 'px', top: y + 'px', right: 'auto', maxHeight: '' });
}
/* the card widens on its own when a member line would not fit, and narrows back */
function fitInspWidth(): void {
  const el = insp();
  if (phone()) { el.style.width = ''; return; }
  const lines = ['#iAttrs', '#iMeth'].flatMap(sel => (($(sel) as HTMLTextAreaElement | null)?.value || '').split('\n'));
  const need = Math.ceil(Math.max(0, ...lines.map(l => tw(l, F_MEM))) + 28 + 22);
  const max = Math.min(600, refs.stage.clientWidth - 24);
  el.style.width = clamp(need, 304, Math.max(304, max)) + 'px';
}

export function initInspector(): void {
  try { inspPos = JSON.parse(prefs.get('insp') || 'null'); } catch { inspPos = null; }
  const el = insp();
  el.addEventListener('pointerdown', ev => {
    if (phone() || ev.button !== 0 || (ev.target as Element).closest('input,textarea,button,select,a')) return;
    const r = el.getBoundingClientRect();
    ev.preventDefault();
    const sr = refs.stage.getBoundingClientRect(), ox = ev.clientX - r.left, oy = ev.clientY - r.top;
    el.classList.add('dragging'); el.setPointerCapture?.(ev.pointerId);
    const move = (e: PointerEvent) => { inspPos = { ...inspPos, x: e.clientX - sr.left - ox, y: e.clientY - sr.top - oy }; placeInsp(); };
    const up = () => {
      el.classList.remove('dragging');
      el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up);
      const rr = el.getBoundingClientRect(); inspPos = { ...inspPos, x: rr.left - sr.left, y: rr.top - sr.top };
      prefs.set('insp', JSON.stringify(inspPos));
    };
    el.addEventListener('pointermove', move); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
  });
  new ResizeObserver(() => {
    if (el.hidden || phone()) return;
    if (inspPos?.x != null && !el.classList.contains('dragging')) placeInsp();
  }).observe(el);
  window.addEventListener('resize', () => { if (!el.hidden) placeInsp(); });
}

/* ---------- spawn arrows: how the thread is started, and on which executor ---------- */
function spawnFields(e: REdge): void {
  const how = $<HTMLSelectElement>('#iHow'), ex = $<HTMLInputElement>('#iExec');
  how.onchange = () => { pushUndo(); if (how.value) e.how = how.value; else { delete e.how; delete e.executor; } changed(); buildInspector(); };
  bindText(ex, v => { e.executor = v; if (!v) delete e.executor; }, () => retargetToPool(e));
}
/** an executor that names a pool lane of this diagram: the task runs there, so the arrow goes into that lane */
export function retargetToPool(e: REdge): boolean {
  const pool = poolLaneFor(doc(), e.executor || '');
  if (!pool || laneOfNode(doc(), e.to)?.id === pool.id || e.from === pool.id) return false;
  pushUndo();
  e.to = pool.id; delete e.toAnchor;
  changed(); buildInspector();
  toast(`The arrow now goes into the ${pool.name || 'pool'} lane: its tasks run there`);
  return true;
}

/* ---------- where a reader should start ---------- */
export function startHereField(id: string): void {
  const rows = insp().querySelectorAll('.row'), last = rows[rows.length - 1];
  const lab = document.createElement('label');
  lab.className = 'chk'; lab.title = 'Marks this box with a "Start here" pill, so a reader knows where to begin';
  lab.innerHTML = `<input type="checkbox" id="iStartHere"${doc().startHere === id ? ' checked' : ''}>Start here<small>where a reader should begin</small>`;
  if (last) last.before(lab); else insp().append(lab);
  (lab.firstChild as HTMLInputElement).onchange = ev => {
    pushUndo();
    if ((ev.target as HTMLInputElement).checked) doc().startHere = id; else delete doc().startHere;
    changed();
  };
}
