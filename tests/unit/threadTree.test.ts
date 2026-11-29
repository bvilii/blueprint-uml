import { beforeAll, describe, expect, it } from 'vitest';
import type { DocTree } from '../../src/core/doc';
import { chatClientTree, chatServerTree } from '../../src/core/threadSamples';
import { checkTreeGeom } from '../../src/core/threadTreeCheck';
import { callFlags, indexTree, laneOrder, startTreeOrder, treeWarnings } from '../../src/core/threadTreeInfo';
import { layoutTree, solveColumns } from '../../src/core/threadTreeLayout';
import { useFakeMeasure } from './helpers';

beforeAll(useFakeMeasure);

const cols = (t: DocTree) => { const ix = indexTree(t); return solveColumns(t, ix, laneOrder(t, ix)); };

describe('thread tree: order', () => {
  it('lanes follow the start tree, Main first', () => {
    expect(startTreeOrder(chatServerTree())).toEqual(['b-main', 'b-rb', 'b-wb', 'b-ra']);
    expect(laneOrder(chatServerTree())).toEqual(['b-main', 'b-rb', 'b-wb', 'b-ra']);
    expect(laneOrder(chatClientTree())[0]).toBe('b-main');
  });

  it('a frame\'s lanes are one block, even when the start tree mixes them', () => {
    const t = chatServerTree();
    // Anna's reader started between Béla's two threads
    t.lines = t.lines.map(l => (l.id === 'l-wb' ? { ...l, from: 'c-acc' } : l));
    t.lines.unshift(t.lines.splice(t.lines.findIndex(l => l.id === 'l-ra'), 1)[0]);
    const order = laneOrder(t);
    expect(Math.abs(order.indexOf('b-rb') - order.indexOf('b-wb'))).toBe(1);
  });

  it('columns are the same every time and keep the order rules', () => {
    const t = chatServerTree();
    const a = cols(t), b = cols(chatServerTree());
    expect([...a.call]).toEqual([...b.call]);
    const c = a.call;
    expect(c.get('c-acc')! > c.get('c-start')!).toBe(true);
    expect(c.get('c-run')! > c.get('c-acc')!).toBe(true);    // the first call comes after the start
    expect(c.get('c-take')! > c.get('c-send')!).toBe(true);   // a hand-off goes forward
    expect(c.get('c-take')! > c.get('c-run')!).toBe(true);
  });

  it('the close bar comes after the latest event inside the frame', () => {
    const t = chatServerTree(), a = cols(t);
    const inner = t.calls.filter(x => ['b-rb', 'b-wb'].includes(x.branchId)).map(x => a.call.get(x.id)!);
    expect(a.close.get('o-bela')!).toBeGreaterThan(Math.max(...inner));
    expect(a.close.get('o-bela')!).toBeGreaterThan(a.call.get('c-rdisc')!);   // after the stop's source too
    expect(a.exit).toBeGreaterThan(Math.max(...a.close.values()));
  });
});

describe('thread tree: shared and foreign', () => {
  it('finds them in the samples', () => {
    const s = callFlags(chatServerTree());
    expect(s.get('c-rdisc')!.shared).toBe(true);
    expect(s.get('c-wdisc')!.shared).toBe(true);
    expect(s.get('c-send')!.foreign).toBe(true);
    expect(s.get('c-run')!).toEqual({ shared: false, foreign: false });
    const c = callFlags(chatClientTree());
    expect(c.get('c-recv')!.shared).toBe(true);
    expect(c.get('c-send')!.shared).toBe(true);
    expect(c.get('c-show')!.shared).toBe(false);
  });
});

describe('thread tree: warnings', () => {
  it('the samples have none', () => {
    expect(treeWarnings(chatServerTree())).toEqual([]);
    expect(treeWarnings(chatClientTree())).toEqual([]);
  });

  it('each problem gives its warning', () => {
    const t = chatServerTree();
    t.calls = t.calls.map(c => (c.id === 'c-send' ? { ...c, guard: [] } : c));
    t.branches = t.branches.map(b => (b.id === 'b-ra' ? { ...b, reason: '' } : b.id === 'b-wb' ? { ...b, end: null } : b));
    t.branches.push({ id: 'b-x', threadId: '', name: 'Timer', kind: 'platform', color: 'gray', end: 'exit' });
    t.calls.push({ id: 'c-x', branchId: 'b-x', objectId: 'o-sc', method: 'tick()' });
    t.lines.push({ id: 'l-same', type: 'handoff', from: 'c-start', to: 'c-acc', how: '' });
    t.lines.push({ id: 'l-twice', type: 'start', from: 'c-start', to: 'b-rb', how: '' });
    const ids = treeWarnings(t).map(w => w.id.replace(/-.*/, ''));
    for (const k of ['guard', 'end', 'start', 'stop', 'same', 'twice', 'begin']) expect(ids).toContain(k);
    const o = chatServerTree();
    o.branches = o.branches.map(b => (b.id === 'b-wb' ? { ...b, end: 'exit' as const } : b));
    expect(treeWarnings(o).map(w => w.id)).toContain('outlive-b-wb');
  });
});

describe('thread tree: layout', () => {
  for (const [name, mk] of [['server', chatServerTree], ['client', chatClientTree]] as const) {
    it(`the ${name} sample has no geometric issue`, () => {
      expect(checkTreeGeom(layoutTree(mk())).map(i => i.text)).toEqual([]);
    });
  }

  it('frames do not cross and hold their lanes', () => {
    const g = layoutTree(chatServerTree());
    const [a, b] = g.frames;
    expect(a.y + a.h <= b.y || b.y + b.h <= a.y).toBe(true);
    for (const f of g.frames) for (const l of g.lanes.filter(x => f.lanes.includes(x.branchId))) {
      expect(l.top).toBeGreaterThan(f.y);
      expect(l.bottom).toBeLessThan(f.y + f.h);
    }
  });

  it('one branch per lane, in lane order from top', () => {
    const g = layoutTree(chatServerTree());
    const ys = g.lanes.map(l => l.y);
    expect([...ys].sort((p, q) => p - q)).toEqual(ys);
    expect(new Set(ys).size).toBe(ys.length);
  });

  it('the checker sees an overlap after a drag', () => {
    const t = chatServerTree();
    t.calls = t.calls.map(c => (c.id === 'c-rl' ? { ...c, dx: -150 } : c));
    expect(checkTreeGeom(layoutTree(t)).some(i => i.kind === 'box-box')).toBe(true);
  });
});
