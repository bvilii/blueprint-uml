import { beforeAll, describe, expect, it } from 'vitest';
import type { Doc, REdge, RNode } from '../../src/core/doc';
import { computeGeom } from '../../src/core/geometry';
import { FORK_GAP, barCrossings, barEdgeIds, layoutThreads, threadBars } from '../../src/core/forkBars';
import { blankProject, fromDoc, toDoc } from '../../src/model/convert';
import { readProjectFile, serializeProject } from '../../src/model/migrate';
import { chatServerDoc, twelveLanesDoc } from './threadExamples';
import { useFakeMeasure } from './helpers';

/* Thread diagrams read top to bottom: fork bars start threads, end bars end them, join bars wait for them. */

beforeAll(useFakeMeasure);

const lane = (id: string, x: number, extra: Partial<RNode> = {}): RNode =>
  ({ id, kind: 'lane', threadId: 't-' + id, name: id, tkind: 'virtual', multi: 'app', of: '', color: 'blue', startedBy: '', endsWhen: id + ' is done', x, y: 0, w: 260, h: 420, ...extra });
const step = (id: string, x: number, y: number): RNode => ({ id, kind: 'step', elementId: 'e-' + id, name: 'C', member: id + '()', x, y });
const link = (id: string, type: REdge['type'], from: string, to: string, extra: Partial<REdge> = {}): REdge => ({ id, type, from, to, label: '', fromMult: '', toMult: '', ...extra });
const threads = (nodes: RNode[], edges: REdge[]): Doc => ({ id: 'd', name: 'd', type: 'threads', routing: 'ortho', view: null, updated: 1, nodes, edges, groups: [] } as unknown as Doc);
const laid = (d: Doc) => { computeGeom(d); layoutThreads(d); const g = computeGeom(d); return { g, bars: threadBars(d, g) }; };
const top = (d: Doc, id: string) => d.nodes.find(n => n.id === id)!.y;

describe('fork bars', () => {
  it('the chat server: the accept loop starts the per-client group with one bar, "for each client"', () => {
    const d = chatServerDoc(), { g, bars } = laid(d);
    const accept = bars.forks.find(f => f.from === 's-accept')!;
    expect(accept.edges.sort()).toEqual(['h2', 'h3']);
    expect(accept.drops.map(p => p.target)).toEqual(['conn']);
    expect(accept.label).toContain('for each client');
    expect(bars.forks).toHaveLength(2);   // main starts the accept loop, the accept loop starts the group
    expect(barCrossings(d, g, bars)).toEqual([]);
    // the communication arrows stay arrows
    for (const id of ['h4', 'h5', 'h6']) expect(barEdgeIds(bars).has(id)).toBe(false);
  });

  it('lanes begin just below the step that starts them; lanes nothing starts begin at the top', () => {
    const d = chatServerDoc(), { g, bars } = laid(d);
    for (const f of bars.forks) for (const p of f.drops) {
      expect(top(d, p.target)).toBe(Math.round(f.y + FORK_GAP));
      expect(f.y).toBeGreaterThan(g.get(f.from)!.y);
    }
    expect(top(d, 'main')).toBe(60);
    // the steps moved with their lanes: still inside them
    for (const s of d.nodes.filter(n => n.kind === 'step')) {
      const l = g.get(s.lane!)!, b = g.get(s.id)!;
      expect(b.y).toBeGreaterThan(l.y);
      expect(b.y + b.h).toBeLessThan(l.y + l.h);
    }
  });

  it('a step that starts 5 threads is one readable bar, even when a lane was in the way', () => {
    const kids = ['a', 'b', 'c', 'd', 'e'];
    const d = threads([
      lane('main', 0, { tkind: 'platform' }), step('go', 20, 200), step('later', 20, 300),
      lane('other', 300),                                     // started later, sits between main and the five
      ...kids.map((k, i) => lane(k, 600 + i * 290)), step('o', 320, 120),
    ], [...kids.map(k => link('s-' + k, 'spawn', 'go', k, { how: 'thread' })), link('s-o', 'spawn', 'later', 'other', { how: 'virtual' })]);
    const { g, bars } = laid(d);
    const go = bars.forks.find(f => f.from === 'go')!;
    expect(go.label).toBe('new Thread · ×5');
    expect(go.drops).toHaveLength(5);
    const xs = go.drops.map(p => p.x).sort((a, b) => a - b);
    for (let i = 1; i < xs.length; i++) expect(xs[i] - xs[i - 1]).toBeGreaterThanOrEqual(100);   // drops far apart
    expect(barCrossings(d, g, bars)).toEqual([]);
    for (const k of kids) expect(top(d, k)).toBe(Math.round(go.y + FORK_GAP));
    // the lane started later sits nearest its parent, so the earlier bar passes above it
    expect(d.nodes.find(n => n.id === 'other')!.x).toBeLessThan(Math.min(...kids.map(k => d.nodes.find(n => n.id === k)!.x)));
  });

  it('twelve lanes in three groups: no bar crosses a lane', () => {
    const d = twelveLanesDoc(), g = computeGeom(d), bars = threadBars(d, g);
    expect(bars.forks.length).toBeGreaterThanOrEqual(9);
    expect(barCrossings(d, g, bars)).toEqual([]);
  });

  it('end bars carry the "ends when" text; a parent waiting on its children gets a join bar', () => {
    const d = threads([lane('main', 0, { h: 900 }), step('fork', 20, 150), step('join', 20, 760), lane('w1', 300, { y: 200 }), lane('w2', 600, { y: 200 })],
      [link('f1', 'spawn', 'fork', 'w1'), link('f2', 'spawn', 'fork', 'w2'), link('j1', 'wait', 'join', 'w1', { label: 'join()' }), link('j2', 'wait', 'join', 'w2', { label: 'join()' })]);
    const { bars } = laid(d);
    expect(bars.ends.find(e => e.lane === 'w1')!.label).toBe('w1 is done');
    expect(bars.joins).toHaveLength(1);
    expect(bars.joins[0]).toMatchObject({ step: 'join', label: 'join()' });
    expect(bars.joins[0].rises).toHaveLength(2);
    expect(barEdgeIds(bars)).toEqual(new Set(['f1', 'f2', 'j1', 'j2']));
  });
});

describe('older projects', () => {
  it('spawn arrows open as fork bars: the links are kept, the lanes move below their bars', () => {
    const d = threads([lane('main', 0, { y: 60 }), step('s', 20, 300), lane('child', 300, { y: 60 }), step('c', 320, 170)], [link('sp', 'spawn', 's', 'child', { how: 'submit', executor: 'pool' })]);
    const p = blankProject('old');
    computeGeom(d); fromDoc(p, d); p.diagrams[0].type = 'threads';
    const raw = JSON.parse(serializeProject(p)); raw.schemaVersion = 9;
    const q = readProjectFile(raw), o = toDoc(q, q.diagrams[0]);
    expect(o.edges).toEqual([expect.objectContaining({ id: 'sp', type: 'spawn', from: 's', to: 'child', how: 'submit' })]);
    const { bars } = laid(o);
    expect(bars.forks).toEqual([expect.objectContaining({ from: 's', edges: ['sp'], label: 'pool.submit()' })]);
    expect(top(o, 'child')).toBeGreaterThan(300);
    expect(o.nodes.find(n => n.id === 'c')!.y - top(o, 'child')).toBe(110);   // its step moved with it
    expect(o.edges).toHaveLength(1);
  });
});
