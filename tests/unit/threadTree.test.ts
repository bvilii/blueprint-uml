import { beforeAll, describe, expect, it } from 'vitest';
import type { DocTree } from '../../src/core/doc';
import { chatClientTree, chatServerTree } from '../../src/core/threadSamples';
import { checkTreeGeom } from '../../src/core/threadTreeCheck';
import { callFlags, indexTree, laneOrder, startTreeOrder } from '../../src/core/threadTreeInfo';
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

  const moved = (t: DocTree, id: string, dx: number): DocTree => ({ ...t, calls: t.calls.map(c => (c.id === id ? { ...c, dx } : c)) });
  const xs = (t: DocTree) => new Map(layoutTree(t).boxes.map(b => [b.id, b.x]));

  it('a box dragged left stops at the box before it', () => {
    const g = layoutTree(moved(chatServerTree(), 'c-rl', -150));
    const run = g.boxes.find(b => b.id === 'c-run')!, rl = g.boxes.find(b => b.id === 'c-rl')!;
    expect(rl.x).toBeGreaterThanOrEqual(run.x + run.w);
    expect(rl.x).toBe(rl.minX);
    expect(checkTreeGeom(g).map(i => i.text)).toEqual([]);
  });

  it('the checker sees two boxes on top of each other', () => {
    const g = layoutTree(chatServerTree());
    const [a, b] = g.boxes.filter(x => x.branchId === 'b-main');
    b.x = a.x; b.y = a.y;
    expect(checkTreeGeom(g).some(i => i.kind === 'box-box')).toBe(true);
  });

  it('moving a call on a side branch leaves the branches above it in place', () => {
    const before = xs(chatServerTree());
    const after = xs(moved(chatServerTree(), 'c-take', 150));
    for (const id of ['c-start', 'c-acc', 'c-run', 'c-rl', 'c-rdisc', 'c-arl']) expect(after.get(id), id).toBe(before.get(id));
    expect(after.get('c-take')!).toBeGreaterThan(before.get('c-take')!);
    const after2 = xs(moved(chatServerTree(), 'c-rl', 150));
    for (const id of ['c-start', 'c-acc', 'c-run', 'c-arl']) expect(after2.get(id), id).toBe(before.get(id));
    expect(after2.get('c-rdisc')!).toBeGreaterThan(before.get('c-rdisc')!);
  });

  for (const [name, mk] of [['server', chatServerTree], ['client', chatClientTree]] as const) {
    it(`the ${name} sample stays clean with any one call moved right`, () => {
      for (const c of mk().calls) expect(checkTreeGeom(layoutTree(moved(mk(), c.id, 150))).map(i => i.text), c.id).toEqual([]);
    });
  }
});
