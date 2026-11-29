import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Doc } from '../../src/core/doc';
import { computeGeom } from '../../src/core/geometry';
import { expandInstances, mergeInstances } from '../../src/core/instances';
import { renderWorld, sharedStatus } from '../../src/core/render';
import { toMermaidThreads } from '../../src/export/text';
import { fromDoc, toDoc } from '../../src/model/convert';
import { parseOpenedFile, readProjectFile, serializeProject } from '../../src/model/migrate';
import type { Project } from '../../src/model/types';
import { useFakeMeasure } from './helpers';
import { chatServerDoc, threadExamplesProject } from './threadExamples';

useFakeMeasure();
beforeAll(useFakeMeasure);

const FIXTURE = join(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'threads', 'chat-app.blueprint.json');
const reopen = (p: Project) => { const o = parseOpenedFile(serializeProject(p)); if (o.kind !== 'project') throw new Error(); return o.project; };
const docOf = (p: Project, id: string): Doc => { const d = toDoc(p, p.diagrams.find(x => x.id === id)!); computeGeom(d); return d; };
const node = (d: Doc, id: string) => d.nodes.find(n => n.id === id)!;

describe('thread diagram model', () => {
  const p = threadExamplesProject();

  it('stores thread types once per project and lanes, steps, shared objects and arrows per diagram (format 3)', () => {
    expect(p.threads.map(t => t.name).sort()).toEqual(['Swing EDT', 'accept loop', 'client reader', 'client writer', 'main', 'main', 'reader', 'writer']);
    const raw = JSON.parse(serializeProject(p));
    expect(raw.schemaVersion).toBe(9);   // the example project also holds scenarios (format 9)
    const q = reopen(p);
    const d = q.diagrams.find(x => x.id === 'chat-threads')!;
    expect(d.lanes).toHaveLength(4);
    expect(d.nodes.filter(n => n.role === 'step')).toHaveLength(8);   // disconnect() in the reader and, via the callback, in the writer
    expect(d.nodes.find(n => n.id === 'o-queue')).toMatchObject({ role: 'shared', badge: 'concurrent', member: 'messageQueue : BlockingQueue' });
    expect(d.nodes.find(n => n.id === 's-run')).toMatchObject({ role: 'step', laneId: 'reader', member: 'run()' });
    expect(d.links.find(l => l.id === 'i1')).toMatchObject({ instance: true, from: 's-handle~A', to: 'o-queue~B', type: 'queue' });
    expect(toDoc(q, d)).toEqual(toDoc(p, p.diagrams.find(x => x.id === 'chat-threads')!));
  });

  it('steps and shared objects use the project classes: renaming a class shows everywhere, and class diagrams get thread tags', () => {
    const q = reopen(p);
    q.elements.find(e => e.id === 'e-ClientHandler')!.name = 'ConnectionHandler';
    const d = docOf(q, 'chat-threads');
    expect(node(d, 's-run').name).toBe('ConnectionHandler');
    expect(node(d, 'o-user').name).toBe('ConnectionHandler');
    const k = toDoc(q, q.diagrams.find(x => x.id === 'classes')!);
    // ClientHandler runs in the reader, and (through the disconnect callback) in the writer
    expect(k.nodes[0].tags).toEqual([{ name: 'client reader', color: 'green' }, { name: 'client writer', color: 'violet' }]);
  });

  it('a lane drawn in two places is the same thread type', () => {
    const q = reopen(p);
    const d = docOf(q, 'chat-threads');
    node(d, 'reader').name = 'connection reader';
    d.nodes.push({ ...node(d, 'reader'), id: 'reader2', x: 2000 });
    fromDoc(q, d);
    expect(q.threads.filter(t => t.name === 'connection reader')).toHaveLength(1);
    expect(q.diagrams.find(x => x.id === 'chat-threads')!.lanes.filter(l => l.threadId === 't-reader')).toHaveLength(2);
  });

  it('the example file in tests/fixtures is up to date', () => {
    const text = serializeProject(p).replace(/"savedAt": "[^"]+"/, '"savedAt": "2026-01-01T00:00:00.000Z"');
    if (process.env.WRITE_FIXTURES) { mkdirSync(dirname(FIXTURE), { recursive: true }); writeFileSync(FIXTURE, text); }
    const saved = JSON.parse(readFileSync(FIXTURE, 'utf8'));
    expect(readProjectFile(saved)).toEqual(readProjectFile(JSON.parse(text)));
  });
});

describe('thread-safety', () => {
  const d = () => { const x = chatServerDoc(); computeGeom(x); return x; };

  it('a badge shows; an object several threads use without one gets a warning', () => {
    const x = d();
    expect(sharedStatus(x, node(x, 'o-registry'))).toMatchObject({ cls: 'bd-safe', text: 'concurrent collection' });
    node(x, 'o-registry').badge = null;
    // one lane, but "1 per client": that is many threads
    expect(sharedStatus(x, node(x, 'o-registry'))).toMatchObject({ cls: 'bd-warn', text: 'no thread-safety' });
    // the queue is used by the reader and the writer of the same connection: two threads, so not confined
    node(x, 'o-queue').badge = 'confined';
    expect(sharedStatus(x, node(x, 'o-queue')).cls).toBe('bd-warn');
    // ClientHandler.user belongs to one connection and only its reader uses it: confined is right
    node(x, 'o-user').badge = 'confined';
    expect(sharedStatus(x, node(x, 'o-user')).cls).toBe('bd-confined');
  });

  it('an object only one thread uses needs no badge', () => {
    const x = d();
    x.nodes.push({ id: 'o-solo', kind: 'shared', name: 'Config', member: '', badge: null, owner: null, x: 1300, y: 600 });
    x.edges.push({ id: 'solo', type: 'reads', from: 's-main', to: 'o-solo', label: '' });
    expect(sharedStatus(x, node(x, 'o-solo'))).toMatchObject({ cls: 'bd-none' });
  });
});

describe('instance view', () => {
  const view = () => { const x = chatServerDoc(); computeGeom(x); const v = expandInstances(x); computeGeom(v); return { x, v }; };

  it('shows each "1 per client" lane twice, with its steps and owned objects, and leaves single lanes alone', () => {
    const { v } = view();
    const lanes = v.nodes.filter(n => n.kind === 'lane').sort((a, b) => a.x - b.x).map(n => n.name);
    expect(lanes).toEqual(['main', 'accept loop', 'client reader', 'client writer', 'client reader', 'client writer']);
    // the whole group is shown twice, named by its instance names
    expect(v.nodes.filter(n => n.kind === 'tgroup').map(n => computeGeom(v).get(n.id)!.tg!.info)).toEqual(['client connection · Alice', 'client connection · Bob']);
    expect(v.nodes.filter(n => n.base === 's-handle').map(n => [n.id, n.lane])).toEqual([['s-handle~A', 'reader~A'], ['s-handle~B', 'reader~B']]);
    expect(v.nodes.filter(n => n.base === 'o-queue').map(n => n.tgroup)).toEqual(['conn~A', 'conn~B']);
    expect(v.nodes.filter(n => n.base === 'o-user')).toHaveLength(2);
    expect(v.nodes.filter(n => n.base === 'o-registry')).toHaveLength(0);   // shared across connections: shown once
    expect(v.nodes.find(n => n.id === 'o-registry')).toBeTruthy();
    // lanes do not overlap
    const boxes = v.nodes.filter(n => n.kind === 'lane').map(n => [n.x, n.x + (n.w || 0)]).sort((a, b) => a[0] - b[0]);
    for (let i = 1; i < boxes.length; i++) expect(boxes[i][0]).toBeGreaterThanOrEqual(boxes[i - 1][1]);
  });

  it('repeats type-view arrows per instance and keeps the instance arrows', () => {
    const { v } = view();
    const copies = (id: string) => v.edges.filter(e => e.id.startsWith(id + '~')).map(e => `${e.from}>${e.to}`);
    expect(copies('h3')).toEqual(['s-accept>writer~A', 's-accept>writer~B']);          // each reader starts its own writer
    expect(copies('h2')).toEqual(['s-accept>reader~A', 's-accept>reader~B']);        // the accept loop starts every reader
    expect(v.edges.find(e => e.id === 'i1')).toMatchObject({ from: 's-handle~A', to: 'o-queue~B', instance: true });
    expect(v.edges.filter(e => !e.derived).map(e => e.id)).toEqual(['i1']);
    // the shared queue of writer B: written by reader A (instance arrow) and by readers (type view), read by writer B
    expect(sharedStatus(v, v.nodes.find(n => n.id === 'o-queue~B')!).cls).toBe('bd-safe');
  });

  it('arrows drawn in instance view go back into the diagram; repeated ones do not', () => {
    const { x, v } = view();
    v.edges.push({ id: 'new', type: 'signal', from: 's-handle~B', to: 's-write~A', label: 'kick A' });
    mergeInstances(x, v);
    expect(x.edges.filter(e => e.instance).map(e => e.id)).toEqual(['i1', 'new']);
    expect(x.edges.some(e => e.id.includes('~'))).toBe(false);
    expect(x.edges.find(e => e.id === 'new')).toMatchObject({ instance: true, from: 's-handle~B' });
  });
});

describe('drawing and export', () => {
  it('draws stacked headers for "per X" lanes, steps with their lane colour, badges and hand-off styles', () => {
    const x = chatServerDoc(), geom = computeGeom(x);
    node(x, 'o-registry').badge = null;   // every connection's reader uses it
    const svg = renderWorld({ doc: x, geom, interactive: false });
    expect((svg.match(/class="ln-card"/g) || []).length).toBe(2);                       // the per-client group's header; its lanes do not repeat it
    expect(svg).toContain('>client connection · 1 per client<');
    expect(svg).toContain('class="nd k-step lc-green"');
    expect(svg).toContain('>concurrent collection<');
    expect(svg).toContain('>no thread-safety<');
    expect(svg).toContain('stroke-dasharray="2 3"');                                     // signal
    expect(svg).toContain('class="ed-icon"');
    expect(svg).toContain('SHARED OBJECTS');
    expect(svg).toContain('>virtual<');   // a lane in the group shows its kind, not the group's multiplicity
  });

  it('exports a Mermaid flowchart: a subgraph per lane, one for shared objects, a style per arrow', () => {
    const x = chatServerDoc(), geom = computeGeom(x);
    const m = toMermaidThreads(x, geom);
    expect(m.startsWith('flowchart LR')).toBe(true);
    expect(m).toContain('subgraph G1["client connection · 1 per client"]');
    expect(m).toContain('    subgraph L3["client reader<br/>virtual"]');
    expect(m).toContain('subgraph SHARED["Shared objects"]');
    expect(m).toContain('S4["ClientHandler.run()"]');
    expect(m).toContain('    O1(["SocketWriter<br/>messageQueue : BlockingQueue<br/>[concurrent collection]"])');
    expect(m).toContain('S5 ==>|"queue: put(message)"| O1');
    expect(m).toContain('O1 -.->|"reads: take()"| S6');                                   // reads point from the object to the thread
    expect(m).toContain('S5 <-.->|"reads / writes: register, look up"| O3');
    expect(m).toContain('S1 -->|"spawn: new Thread"| L2'.replace('S1', 'S2'));
    expect(m).toContain('style L3 fill:#E6F3EC,stroke:#9ACDB4');
    // the callback: the reader hands this::disconnect to the writer, where disconnect() then runs
    expect(m).toMatch(/S\d+ -->\|"callback: this::disconnect"\| S\d+/);
    expect(m).toContain('ClientHandler.disconnect() · via callback"]');
    expect(m).not.toContain('~');
  });
});

describe('files from before thread groups', () => {
  it('a format 4 file without groups opens, and its lanes keep their own multiplicity', () => {
    const raw = JSON.parse(serializeProject(threadExamplesProject()));
    raw.schemaVersion = 4;
    for (const d of raw.project.diagrams) delete d.tgroups;
    const q = readProjectFile(raw);
    expect(q.diagrams.every(d => Array.isArray(d.tgroups) && d.tgroups.length === 0)).toBe(true);
    const client = toDoc(q, q.diagrams.find(d => d.id === 'client-threads')!), g = computeGeom(client);
    expect(g.get('creader')!.lane!.info).toBe('virtual · 1 per app');
  });
});

describe('files from elsewhere', () => {
  it('keep valid instance ends, drop broken ones, and clean thread types', () => {
    const raw = JSON.parse(serializeProject(threadExamplesProject()));
    const d = raw.project.diagrams.find((x: any) => x.id === 'chat-threads');
    d.links.push({ id: 'bad1', type: 'queue', from: 's-handle~C', to: 'o-queue~B', label: '', instance: true });
    d.links.push({ id: 'bad2', type: 'teleport', from: 's-handle', to: 'o-queue', label: '' });
    raw.project.threads[0].kind = '<script>';
    raw.project.threads[0].color = 'url(javascript:alert(1))';
    const q = readProjectFile(raw);
    const links = q.diagrams.find(x => x.id === 'chat-threads')!.links.map(l => l.id);
    expect(links).toContain('i1');
    expect(links).not.toContain('bad1');
    expect(links).not.toContain('bad2');
    expect(q.threads[0]).toMatchObject({ kind: 'platform', color: 'blue' });
  });
});
