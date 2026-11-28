import { describe, expect, it } from 'vitest';
import type { Doc, RNode } from '../../src/core/doc';
import { computeGeom } from '../../src/core/geometry';
import { liveSteps, refExists, scenarioFromSequence, stepFocus } from '../../src/core/scenario';
import { collapsedView, focusSet, groupSummary, howText, orderLanes, poolLaneFor, spawnText, startTree, treeOrder } from '../../src/core/threadView';
import { notExported, withSummary } from '../../src/export/text';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { toDoc } from '../../src/model/convert';
import { parseOpenedFile, readProjectFile, serializeProject } from '../../src/model/migrate';
import type { Project } from '../../src/model/types';
import { analyzeThreads } from '../../src/java/threads';
import { threadDraftDoc } from '../../src/java/threadDraft';
import { useFakeMeasure } from './helpers';
import { chatServerDoc, disconnectDoc, threadExamplesProject, twelveLanesDoc, twelveLanesProject } from './threadExamples';

/* Help for a first-time reader: the start tree, lane order, focus, folded groups, scenarios, summaries. */

useFakeMeasure();
const reopen = (p: Project) => { const o = parseOpenedFile(serializeProject(p)); if (o.kind !== 'project') throw new Error(); return o.project; };
/** the server example with its steps placed in their lanes and groups */
const server = (): Doc => { const d = chatServerDoc(); computeGeom(d); return d; };
const lanesLeftToRight = (d: Doc) => d.nodes.filter(n => n.kind === 'lane').sort((a, b) => a.x - b.x).map(n => n.id);

describe('start tree', () => {
  it('follows the spawn arrows, one level per start, with how each thread starts', () => {
    const t = startTree(server());
    expect(t.map(n => n.lane.id)).toEqual(['main']);
    const flat: [string, number, string][] = [];
    const walk = (n: (typeof t)[number], d: number) => { flat.push([n.lane.id, d, n.how]); n.children.forEach(c => walk(c, d + 1)); };
    t.forEach(n => walk(n, 0));
    expect(flat).toEqual([
      ['main', 0, ''], ['accept', 1, 'new Thread · new Thread'], ['reader', 2, 'per connection · startVirtualThread()'], ['writer', 3, 'starts its writer · startVirtualThread()'],
    ]);
    expect(t[0].unknown).toBe(false);
  });
  it('a lane nothing starts and that says nothing is marked unknown; a spawn loop still has a root', () => {
    const d = server();
    d.nodes.push({ id: 'stray', kind: 'lane', name: 'stray', tkind: 'platform', x: 5000, y: 60, w: 300, h: 400 } as RNode);
    d.edges.push({ id: 'loop', type: 'spawn', from: 'writer', to: 'main', label: '', fromMult: '', toMult: '' });
    const t = startTree(d);
    expect(t.find(n => n.lane.id === 'stray')!.unknown).toBe(true);
    expect(treeOrder(d).sort()).toEqual(['accept', 'main', 'reader', 'stray', 'writer']);
  });
});

describe('how a thread starts', () => {
  it('says it in Java words, with the executor', () => {
    expect(howText({ how: 'thread' })).toBe('new Thread');
    expect(howText({ how: 'virtual' })).toBe('Thread.ofVirtual()');
    expect(howText({ how: 'submit', executor: 'clientPool' })).toBe('clientPool.submit()');
    expect(howText({ how: 'execute' })).toBe('executor.execute()');
    expect(howText({ how: 'my own factory' })).toBe('my own factory');
    expect(spawnText({ id: 'x', type: 'spawn', from: 'a', to: 'b', label: '', fromMult: '', toMult: '', how: 'thread' })).toBe('new Thread');
  });
  it('finds the pool lane an executor names', () => {
    const d = chatServerDoc();
    d.nodes.push({ id: 'pool', kind: 'lane', name: 'client pool', tkind: 'pool', x: 4000, y: 60, w: 300, h: 400 } as RNode);
    expect(poolLaneFor(d, 'clientPool')?.id).toBe('pool');
    expect(poolLaneFor(d, 'client_pool')?.id).toBe('pool');
    expect(poolLaneFor(d, 'other')).toBeNull();
  });
  it('the Java import puts how each thread starts onto its spawn arrow', () => {
    const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'java', 'server');
    const h = analyzeThreads(readdirSync(dir).filter(f => f.endsWith('.java')).map(f => readFileSync(join(dir, f), 'utf8')));
    const d = threadDraftDoc(h, 'draft', () => undefined);
    const spawns = d.edges.filter(e => e.type === 'spawn');
    expect(spawns.length).toBeGreaterThan(0);
    expect(spawns.every(e => !!e.how)).toBe(true);
  });
});

describe('lane order', () => {
  it('puts a scrambled diagram back in start-tree order, the group moving as one', () => {
    const d = chatServerDoc(); const g = computeGeom(d);
    // main to the far right
    const main = d.nodes.filter(n => n.id === 'main' || (n.kind === 'step' && n.lane === 'main'));
    main.forEach(n => { n.x += 3000; });
    expect(lanesLeftToRight(d)[3]).toBe('main');
    expect(orderLanes(d, g)).toBe(true);
    expect(lanesLeftToRight(d)).toEqual(['main', 'accept', 'reader', 'writer']);
    // steps moved with their lane
    expect(d.nodes.find(n => n.id === 's-main')!.x).toBeLessThan(d.nodes.find(n => n.id === 'accept')!.x);
    expect(orderLanes(d, g)).toBe(false);
  });
  it('twelve lanes in three groups: each group stays together and in order', () => {
    const d = twelveLanesDoc(); const g = computeGeom(d);
    // main to the far right; siblings keep their left-to-right order, so the services stay as they are
    d.nodes.filter(n => n.id === 'main' || n.id.startsWith('s-main-')).forEach(n => { n.x += 6000; });
    expect(lanesLeftToRight(d)).not.toEqual(treeOrder(d));
    orderLanes(d, g);
    expect(lanesLeftToRight(d)).toEqual(treeOrder(d));
    for (const gr of d.nodes.filter(n => n.kind === 'tgroup')) {
      const inside = d.nodes.filter(n => n.kind === 'lane' && n.tgroup === gr.id);
      expect(inside.every(l => l.x >= gr.x && l.x + 300 <= gr.x + gr.w!)).toBe(true);
    }
  });
});

describe('focus and folded groups', () => {
  it('focus keeps the lane, its steps, what they touch, and the other ends', () => {
    const f = focusSet(server(), 'writer');
    for (const id of ['writer', 's-write', 's-wdisc', 'a3', 'o-queue', 'conn', 'h3', 's-run', 'reader']) expect(f.has(id)).toBe(true);
    expect(f.has('main')).toBe(false);
    expect(f.has('o-registry')).toBe(false);
  });
  it('a folded group is one box, and arrows into it end at the box', () => {
    const d = chatServerDoc(); const g = computeGeom(d);
    d.nodes.find(n => n.id === 'conn')!.collapsed = true;
    expect(groupSummary(d, d.nodes.find(n => n.id === 'conn')!)).toBe('2 lanes · 5 steps · 2 objects');
    const v = collapsedView(d, g);
    expect(v.doc.nodes.some(n => n.id === 'reader')).toBe(false);
    expect(v.doc.edges.find(e => e.id === 'h2')!.to).toBe('conn');
    expect(v.doc.edges.some(e => e.from === 'conn' && e.to === 'conn')).toBe(false);
    expect(d.nodes.some(n => n.id === 'reader')).toBe(true);   // the stored diagram is unchanged
  });
});

describe('scenarios', () => {
  it('a step rings its item and keeps both ends of an arrow', () => {
    const d = server();
    const s = stepFocus(d, 'a2');
    expect([...s.hl]).toEqual(['a2']);
    for (const id of ['s-handle', 'reader', 'o-queue', 'conn']) expect(s.focus.has(id)).toBe(true);
  });
  it('steps whose item was removed are skipped, not shown broken', () => {
    const d = chatServerDoc();
    d.edges = d.edges.filter(e => e.id !== 'a1');
    expect(refExists(d, 'a1')).toBe(false);
    expect(liveSteps(d, d.scenarios![0]).map(s => s.ref)).not.toContain('a1');
  });
  it('a sequence diagram gives one step per message, in order', () => {
    const d = disconnectDoc();
    const sc = scenarioFromSequence(d);
    const msgs = d.seq!.rows.filter(r => r.kind === 'msg');
    expect(sc.steps.map(s => s.ref)).toEqual(msgs.map(r => r.id));
    expect(sc.steps[0].text).toMatch(/→|answers/);
  });
  it('scenarios, summaries and Start here survive saving and opening', () => {
    const p = threadExamplesProject(), q = reopen(p);
    const d = toDoc(q, q.diagrams.find(x => x.id === 'chat-threads')!);
    expect(d.summary).toBe(chatServerDoc().summary);
    expect(d.startHere).toBe('s-main');
    expect(d.scenarios!.map(s => [s.id, s.steps.length])).toEqual([['sc-send', 7], ['sc-disc', 5]]);
    expect(d.edges.find(e => e.id === 'h2')!.how).toBe('startVirtual');
    expect(JSON.parse(serializeProject(p)).schemaVersion).toBe(9);
  });
});

describe('export', () => {
  it('puts "What this shows" on top as a comment', () => {
    const d = chatServerDoc();
    expect(withSummary(d, 'flowchart LR\n  a', 'mermaid').split('\n')[0]).toBe('%% What this shows: ' + d.summary);
    const pu = withSummary(d, '@startuml\nclass A\n@enduml', 'plantuml').split('\n');
    expect(pu[0]).toBe('@startuml');
    expect(pu[1]).toBe("' What this shows: " + d.summary);
    expect(withSummary({ ...d, summary: '' }, 'x', 'mermaid')).toBe('x');
  });
  it('says what the text leaves out', () => {
    const d = chatServerDoc();
    d.nodes.find(n => n.id === 'conn')!.collapsed = true;
    expect(notExported(d)).toEqual(['scenarios', 'the start tree', 'folded groups (exported unfolded)', 'the Start here marker']);
    expect(notExported({ ...d, scenarios: [], startHere: undefined, type: 'class', edges: [], nodes: [] })).toEqual([]);
  });
});

describe('the twelve-lane fixture', () => {
  const FIXTURE = join(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'threads', 'twelve-lanes.blueprint.json');
  it('is in start-tree order and up to date in tests/fixtures', () => {
    const d = twelveLanesDoc(); computeGeom(d);
    expect(lanesLeftToRight(d)).toEqual(treeOrder(d));
    expect(d.nodes.filter(n => n.kind === 'lane')).toHaveLength(13);
    const text = serializeProject(twelveLanesProject()).replace(/"savedAt": "[^"]+"/, '"savedAt": "2026-01-01T00:00:00.000Z"');
    if (process.env.WRITE_FIXTURES) { mkdirSync(dirname(FIXTURE), { recursive: true }); writeFileSync(FIXTURE, text); }
    expect(readProjectFile(JSON.parse(readFileSync(FIXTURE, 'utf8')))).toEqual(readProjectFile(JSON.parse(text)));
  });
});
