import type { Doc, RNode, RGroup } from './doc';
import { ARCH, KINDS } from './vocab';
import { F_ADESC, F_AKIND, F_BADGE, F_LIFE, F_MEM, F_NAME, F_NAME_I, F_NOTE, F_SNAME, F_STEPM, F_STEREO, tw } from './measure';
import { isArchKind, type ArchKind } from '../model/types';

/* Sizes of boxes, member lines and notes. Ported unchanged from the single-file version. */

export interface MemberLine { vis: string; text: string; st: boolean; ab: boolean }
export interface NoteLine { text: string; last: boolean }
export interface Geom {
  x: number; y: number; w: number; h: number;
  headH?: number; aH?: number; mH?: number; attrs?: MemberLine[]; methods?: MemberLine[]; stereo?: string;
  textH?: number; lines?: NoteLine[];
  group?: boolean;
  /** architecture boxes: the text lines and where they sit */
  arch?: { kindLine: string; desc: NoteLine[]; nameY: number; kindY: number; descY: number; depth: number };
  /** lanes: the header (name, kind and multiplicity, lifecycle) */
  lane?: { headH: number; info: string; life: NoteLine[] };
  /** steps and shared objects: their text lines */
  step?: { cls: string; method: string };
  shared?: { name: string; member: string; owner: string; usedBy: NoteLine[] };
  /** thread groups: the header line */
  tg?: { headH: number; info: string; summary?: string };
}

export const LANE_MIN_W = 160;
const KIND_WORD: Record<string, string> = { platform: 'platform', virtual: 'virtual', edt: 'Swing EDT', pool: 'pool' };
/** "1 per app", "1 per client", "pool of 8" */
export const multiplicityText = (n: Pick<RNode, 'multi' | 'of'>): string =>
  n.multi === 'per' ? `1 per ${(n.of || '').trim() || 'X'}` : n.multi === 'pool' ? `pool of ${(n.of || '').trim() || 'N'}` : '1 per app';
export const laneInfo = (n: RNode): string => `${KIND_WORD[n.tkind || 'platform']} · ${multiplicityText(n)}`;
export const lifeText = (n: RNode): string => [n.startedBy?.trim() && 'starts: ' + n.startedBy.trim(), n.endsWhen?.trim() && 'ends: ' + n.endsWhen.trim()].filter(Boolean).join('\n');

function laneGeom(n: RNode): Geom {
  const w = Math.max(LANE_MIN_W, n.w || 240);
  const life = lifeText(n) ? wrapText(lifeText(n), w - 28, F_LIFE) : [];
  const headH = 52 + (life.length ? 6 + life.length * 15 : 0);
  return { x: n.x, y: n.y, w, h: Math.max(headH + 60, n.h || 480), lane: { headH, info: laneInfo(n), life } };
}
function stepGeom(n: RNode): Geom {
  const cls = (n.name || 'Class') + (n.via ? ' · via callback' : ''), method = (n.member || '').trim();
  const w = Math.ceil(Math.max(140, tw(cls, F_AKIND) + (n.via ? 54 : 30), tw(method, F_STEPM) + 30) / 10) * 10;
  return { x: n.x, y: n.y, w, h: method ? 46 : 32, step: { cls, method } };
}
function sharedGeom(n: RNode, owner: string, used: string): Geom {
  const name = n.name || 'Object', member = (n.member || '').trim();
  const w = Math.ceil(Math.max(170, tw(name, F_SNAME) + 34, tw(member, F_AKIND) + 34, tw(owner, F_BADGE) + 34) / 10) * 10;
  const usedBy = used ? wrapText(used, w - 24, F_BADGE) : [];
  const h = 26 + (member ? 16 : 0) + (owner ? 15 : 0) + usedBy.length * 14 + (usedBy.length ? 4 : 0) + 30;
  return { x: n.x, y: n.y, w, h, shared: { name, member, owner, usedBy } };
}

/** "used by: client reader (R/W), client writer (R)": the lanes behind a shared object's access arrows */
export function usedByText(doc: Doc, n: RNode): string {
  const by = new Map<string, Set<string>>();
  for (const e of doc.edges) {
    const how = e.type === 'reads' ? ['R'] : e.type === 'writes' ? ['W'] : e.type === 'readwrite' ? ['R', 'W'] : null;
    if (!how || (e.from !== n.id && e.to !== n.id)) continue;
    const other = doc.nodes.find(x => x.id === (e.from === n.id ? e.to : e.from));
    const lane = other?.kind === 'lane' ? other : other?.kind === 'step' && other.lane ? doc.nodes.find(x => x.id === other.lane) : other;
    const name = lane?.name || 'thread';
    if (!by.has(name)) by.set(name, new Set());
    how.forEach(h => by.get(name)!.add(h));
  }
  if (!by.size) return '';
  return 'used by: ' + [...by].map(([k, v]) => `${k} (${['R', 'W'].filter(x => v.has(x)).join('/')})`).join(', ');
}

export function parseLine(raw: string): MemberLine {
  let s = raw.trim(), st = false, ab = false, vis = '', m: RegExpMatchArray | null;
  const mods = () => {
    for (;;) {
      if ((m = s.match(/^(static|\{static\})\s+/))) { st = true; s = s.slice(m[0].length); continue; }
      if ((m = s.match(/^(abstract|\{abstract\})\s+/))) { ab = true; s = s.slice(m[0].length); continue; }
      break;
    }
  };
  mods();
  if (/^[+\-#~]/.test(s)) { vis = s[0]; s = s.slice(1).trim(); mods(); }
  return { vis, text: s, st, ab };
}
export const VIS_CLASS: Record<string, string> = { '+': 'v-p', '-': 'v-m', '#': 'v-h', '~': 'v-t' };

export const PX = 12, LH = 19, CP = 7;
export const NOTE_MIN_W = 100;
/** height of a group's name tab above its frame */
export const GTAB = 22;

/** room above the text for each shape's top: the database lid, the person's head, the machine's top face */
const ARCH_TOP: Partial<Record<ArchKind, number>> = { database: 20, person: 32, machine: 18 };
export const MACHINE_DEPTH = 8, DB_RY = 9;

/** an architecture box: name, then "kind · technology", then the description wrapped to the box */
function archGeom(n: RNode & { kind: ArchKind }): Geom {
  const depth = n.kind === 'machine' ? MACHINE_DEPTH : 0;
  const tech = (n.tech || '').trim(), text = (n.description || '').trim();
  const kindLine = ARCH[n.kind].short + (tech ? ' · ' + tech : '') + (n.package ? ' · in ' + n.package : '');
  const need = Math.max(170, tw(n.name || ' ', F_NAME) + (n.icon ? 80 : 40), tw(kindLine, F_AKIND) + 40, text ? 220 : 0);
  const w = Math.ceil((need + depth) / 10) * 10;
  const desc = text ? wrapText(text, w - depth - 28, F_ADESC) : [];
  const nameY = (ARCH_TOP[n.kind] ?? 14) + 14, kindY = nameY + 17, descY = kindY + 22;
  let h = kindY + 14 + (desc.length ? 8 + desc.length * 17 : 0) + (n.kind === 'database' ? DB_RY : 0);
  h = Math.max(h, 64);
  return { x: n.x, y: n.y, w, h: Math.ceil(h / 2) * 2, arch: { kindLine, desc, nameY, kindY, descY, depth } };
}

export const TG_HEAD = 40;
/** the header of a thread group: its name and how many, or the instance's name in instance view */
export const tgroupInfo = (n: RNode): string => (n.inst ? `${n.name || 'group'} · ${n.instances?.[n.inst === 'A' ? 0 : 1] || n.inst}` : `${n.name || 'group'} · ${multiplicityText(n)}`);

export function nodeGeom(n: RNode, doc?: Doc): Geom {
  if (n.kind === 'tgroup') return { x: n.x, y: n.y, w: Math.max(200, n.w || 600), h: Math.max(TG_HEAD + 80, n.h || 600), tg: { headH: TG_HEAD, info: tgroupInfo(n) } };
  if (n.kind === 'state') return { x: n.x, y: n.y, w: Math.ceil(Math.max(120, tw(n.name || 'State', F_SNAME) + 44) / 10) * 10, h: 46 };
  if (n.kind === 'initial') return { x: n.x, y: n.y, w: 22, h: 22 };
  if (n.kind === 'final') return { x: n.x, y: n.y, w: 28, h: 28 };
  if (n.kind === 'lane') return laneGeom(n);
  if (n.kind === 'step') return stepGeom(n);
  if (n.kind === 'shared') {
    const lane = n.owner ? doc?.nodes.find(x => x.id === n.owner || x.base === n.owner && x.inst === n.inst) : null;
    return sharedGeom(n, lane ? (n.inst ? `of ${lane.name || 'thread'}` : `one per ${lane.name || 'thread'}`) : '', n.collapsed && doc ? usedByText(doc, n) : '');
  }
  if (isArchKind(n.kind)) return archGeom(n as RNode & { kind: ArchKind });
  if (n.kind === 'note') {
    // a note keeps the width the user gave it (n.w) and wraps its text to fit; without one it grows to its longest line
    const raw = (n.text || '').split('\n');
    const w = n.w ? Math.max(NOTE_MIN_W, n.w) : Math.ceil(Math.max(150, ...raw.map(l => tw(l, F_NOTE) + 30)) / 10) * 10;
    const lines = wrapText(n.text || '', w - 30, F_NOTE);
    const textH = Math.max(50, 20 + lines.length * 18);
    return { x: n.x, y: n.y, w, h: Math.max(textH, n.h || 0), textH, lines };
  }
  const stereo = KINDS[n.kind]?.stereo || '';
  const pkg = n.package ? 'in ' + n.package : '';
  const headH = 12 + (stereo ? 15 : 0) + 18 + (pkg ? 14 : 0) + 9;
  const attrs = (n.attrs || []).filter(l => l.trim()).map(parseLine);
  const methods = (n.methods || []).filter(l => l.trim()).map(parseLine);
  const showAttrs = !(n.kind === 'interface' && !attrs.length);
  const aH = attrs.length ? attrs.length * LH + CP * 2 : (showAttrs ? 10 : 0);
  const mH = methods.length ? methods.length * LH + CP * 2 : 10;
  const memW = (l: MemberLine) => (l.vis ? 16 : 0) + tw(l.text, F_MEM);
  const nameW = tw(n.name || ' ', n.kind === 'abstract' ? F_NAME_I : F_NAME);
  const stereoW = stereo ? tw('«' + stereo + '»', F_STEREO) : 0;
  const maxW = Math.max(nameW, stereoW, pkg ? tw(pkg, F_STEREO) : 0, ...attrs.map(memW), ...methods.map(memW));
  const w = Math.ceil(Math.max(150, maxW + PX * 2 + 4) / 10) * 10;
  return { x: n.x, y: n.y, w, h: headH + aH + mH, headH, aH, mH, attrs, methods, stereo };
}

/** greedy word wrap; hard line breaks start new paragraphs, over-long words are split */
export function wrapText(text: string, maxW: number, font: string): NoteLine[] {
  const out: NoteLine[] = [];
  for (const para of text.split('\n')) {
    const words = para.split(/ +/).filter(Boolean);
    if (!words.length) { out.push({ text: '', last: true }); continue; }
    let line = '';
    for (let word of words) {
      const test = line ? line + ' ' + word : word;
      if (tw(test, font) <= maxW) { line = test; continue; }
      if (line) out.push({ text: line, last: false });
      while (tw(word, font) > maxW && word.length > 1) {
        let k = word.length - 1;
        while (k > 1 && tw(word.slice(0, k), font) > maxW) k--;
        out.push({ text: word.slice(0, k), last: false });
        word = word.slice(k);
      }
      line = word;
    }
    out.push({ text: line, last: true });
  }
  return out;
}

export const visibleGroups = (doc: Doc): RGroup[] => (doc.hideGroups ? [] : doc.groups || []);

export function computeGeom(doc: Doc): Map<string, Geom> {
  const geom = new Map<string, Geom>(doc.nodes.map(n => [n.id, nodeGeom(n, doc)]));
  assignLanes(doc, geom);
  // a note can be linked to a group frame; hidden groups drop out, and so do their note links
  visibleGroups(doc).forEach(gp => geom.set(gp.id, { x: gp.x, y: gp.y, w: gp.w, h: gp.h, group: true }));
  return geom;
}

/** a step belongs to the lane its centre sits in (the frontmost one, if lanes overlap); lanes, steps, shared objects and notes to the thread group they sit in */
export function assignLanes(doc: Doc, geom: Map<string, Geom>): void {
  const groups = doc.nodes.filter(n => n.kind === 'tgroup');
  for (const n of doc.nodes) {
    if (n.kind === 'tgroup' || !['lane', 'step', 'shared', 'note'].includes(n.kind)) continue;
    const g = geom.get(n.id)!, cx = g.x + g.w / 2, cy = g.y + g.h / 2;
    let found: string | null = null, area = Infinity;
    for (const t of groups) { const tg = geom.get(t.id)!; if (cx > tg.x && cx < tg.x + tg.w && cy > tg.y && cy < tg.y + tg.h && tg.w * tg.h < area) { found = t.id; area = tg.w * tg.h; } }
    if (found) n.tgroup = found; else delete n.tgroup;
    // a lane in a group does not repeat the group's multiplicity
    if (n.kind === 'lane' && found && g.lane) g.lane.info = KIND_WORD[n.tkind || 'platform'];
  }
  const lanes = doc.nodes.filter(n => n.kind === 'lane');
  if (!lanes.length && !doc.nodes.some(n => n.kind === 'step')) return;
  for (const n of doc.nodes) {
    if (n.kind !== 'step') continue;
    const g = geom.get(n.id)!, cx = g.x + g.w / 2, cy = g.y + g.h / 2;
    let found: string | null = null;
    for (const l of lanes) { const lg = geom.get(l.id)!; if (cx > lg.x && cx < lg.x + lg.w && cy > lg.y + lg.lane!.headH && cy < lg.y + lg.h) found = l.id; }
    n.lane = found;
  }
}
/** the area the shared objects sit in (drawn as a dashed frame behind them) */
export function sharedZone(doc: Doc, geom: Map<string, Geom>): Box | null {
  // objects inside a thread group belong to one instance of it: only the others are in the shared zone
  const shared = doc.nodes.filter(n => n.kind === 'shared' && !n.tgroup);
  const b = bbox(shared, geom);
  return b ? { x1: b.x1 - 22, y1: b.y1 - 40, x2: b.x2 + 22, y2: b.y2 + 22 } : null;
}

export interface Box { x1: number; y1: number; x2: number; y2: number }

export function bbox(nodes: RNode[], geom: Map<string, Geom>): Box | null {
  if (!nodes.length) return null;
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  nodes.forEach(n => { const g = geom.get(n.id) || nodeGeom(n); x1 = Math.min(x1, g.x); y1 = Math.min(y1, g.y); x2 = Math.max(x2, g.x + g.w); y2 = Math.max(y2, g.y + g.h); });
  return { x1, y1, x2, y2 };
}

export function contentBox(doc: Doc, geom: Map<string, Geom>): Box | null {
  const b = bbox(doc.nodes, geom), gs = visibleGroups(doc);
  if (!gs.length) return b;
  const r = b ? { ...b } : { x1: Infinity, y1: Infinity, x2: -Infinity, y2: -Infinity };
  gs.forEach(g => { r.x1 = Math.min(r.x1, g.x); r.y1 = Math.min(r.y1, g.y - GTAB); r.x2 = Math.max(r.x2, g.x + g.w); r.y2 = Math.max(r.y2, g.y + g.h); });
  return r;
}

/** which nodes and groups sit inside a group: nodes by their centre, groups entirely */
export function contents(doc: Doc, geom: Map<string, Geom>, gp: RGroup): { nodes: RNode[]; groups: RGroup[] } {
  const nodes = doc.nodes.filter(n => { const g = geom.get(n.id) || nodeGeom(n), cx = g.x + g.w / 2, cy = g.y + g.h / 2; return cx > gp.x && cx < gp.x + gp.w && cy > gp.y && cy < gp.y + gp.h; });
  const groups = (doc.groups || []).filter(o => o !== gp && o.w * o.h < gp.w * gp.h && o.x >= gp.x && o.y >= gp.y && o.x + o.w <= gp.x + gp.w && o.y + o.h <= gp.y + gp.h);
  return { nodes, groups };
}

/** class nodes per visible group (smallest group that holds them); notes stay outside */
export function groupedNodes(doc: Doc, geom: Map<string, Geom>): { groups: { gp: RGroup; nodes: RNode[] }[]; free: RNode[] } {
  const gs = visibleGroups(doc), owner = new Map<string, RGroup>();
  doc.nodes.forEach(n => {
    if (n.kind === 'note') return;
    let best: RGroup | null = null;
    gs.forEach(gp => { if (contents(doc, geom, gp).nodes.includes(n) && (!best || gp.w * gp.h < best.w * best.h)) best = gp; });
    if (best) owner.set(n.id, best);
  });
  return { groups: gs.map(gp => ({ gp, nodes: doc.nodes.filter(n => owner.get(n.id) === gp) })).filter(x => x.nodes.length), free: doc.nodes.filter(n => !owner.has(n.id)) };
}
