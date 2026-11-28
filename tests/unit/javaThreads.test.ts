import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { analyzeThreads, hintCounts } from '../../src/java/threads';
import { threadDraftDoc } from '../../src/java/threadDraft';
import { readFixture, useFakeMeasure } from './helpers';

useFakeMeasure();
const dir = (d: string) => join(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'java', d);
const sources = (d: string) => readdirSync(dir(d)).filter(f => f.endsWith('.java')).map(f => readFileSync(join(dir(d), f), 'utf8'));

describe('thread hints from the chat server', () => {
  const h = analyzeThreads(sources('server'));
  const lane = (name: string) => h.lanes.find(l => l.name === name)!;

  it('finds one lane per thread start, with its evidence, and nothing more', () => {
    expect(h.lanes.map(l => [l.name, l.kind, l.per])).toEqual([
      ['main', 'platform', false], ['SocketWriter thread', 'virtual', true], ['accept loop', 'platform', false], ['client reader', 'virtual', true],
    ]);
    expect(lane('accept loop').evidence).toBe('new Thread in ServerController.startServer()');
    expect(lane('client reader').evidence).toBe('Thread.ofVirtual() in ServerController.acceptClientLoop()');
    expect(lane('SocketWriter thread').evidence).toBe('executor.submit() in ClientConnection.startWriter()');
    expect(lane('client reader').step).toEqual({ cls: 'ClientHandler', method: 'run' });
  });

  it('finds who starts whom, the queue, the callback and the shared objects', () => {
    const links = h.links.map(l => [l.type, h.lanes.find(x => x.id === l.from.lane)!.name, l.to.shared || h.lanes.find(x => x.id === l.to.lane)!.name, l.label]);
    expect(links).toEqual(expect.arrayContaining([
      ['spawn', 'main', 'accept loop', 'start'], ['spawn', 'accept loop', 'client reader', 'per connection'], ['spawn', 'client reader', 'SocketWriter thread', 'start'],
      ['queue', 'client reader', 'SocketWriter.messageQueue', 'offer(…)'], ['reads', 'SocketWriter thread', 'SocketWriter.messageQueue', 'take()'],
      ['callback', 'client reader', 'SocketWriter thread', 'this::disconnect'],
    ]));
    // disconnect() runs in the writer (through the callback) and in the reader (its finally block)
    expect(h.steps).toEqual(expect.arrayContaining([{ lane: lane('SocketWriter thread').id, cls: 'ClientHandler', method: 'disconnect', via: 'callback' }, { lane: lane('client reader').id, cls: 'ClientHandler', method: 'disconnect' }]));
    expect(h.shared.map(s => [`${s.cls}.${s.field}`, s.badge, s.inGroup])).toEqual([
      ['ClientHandler.closed', 'concurrent', true], ['ClientHandler.user', 'volatile', true], ['ClientRegistry.clients', 'concurrent', false],
      ['ServerController.running', 'volatile', false], ['SocketWriter.messageQueue', 'concurrent', true],
    ]);
  });

  it('groups the per-connection threads, and puts what is uncertain in "to check"', () => {
    expect(h.group).toEqual({ name: 'connection', of: 'connection', lanes: [lane('SocketWriter thread').id, lane('client reader').id] });
    expect(h.toCheck.join('\n')).toMatch(/executor comes from outside; assumed to be ServerController\.writers/);
    expect(h.toCheck.join('\n')).toMatch(/Grouped .* as "1 per connection"/);
  });

  it('every class it names is one of your real server classes', () => {
    const real = new Set(JSON.parse(readFixture('server.json')).nodes.map((n: { name?: string }) => n.name).filter(Boolean));
    const named = new Set([...h.lanes.flatMap(l => l.step ? [l.step.cls] : []), ...h.steps.map(s => s.cls), ...h.shared.map(s => s.cls)]);
    expect([...named].filter(c => c !== 'Main' && c !== 'ClientConnection' && !real.has(c))).toEqual([]);
  });

  it('the draft diagram draws everything the summary counts', () => {
    const counts = Object.fromEntries(hintCounts(h).map(c => [c.label, c.count]));
    const d = threadDraftDoc(h, 'Server threads (draft)', () => undefined);
    expect(d.nodes.filter(n => n.kind === 'lane')).toHaveLength(4);
    expect(d.nodes.filter(n => n.kind === 'tgroup').map(n => n.name)).toEqual(['connection']);
    expect(d.edges.filter(e => e.type === 'queue')).toHaveLength(counts['queue hand-off']);
    expect(d.edges.filter(e => e.type === 'callback')).toHaveLength(counts.callback);
    expect(d.nodes.filter(n => n.kind === 'shared')).toHaveLength(5);
    expect(d.nodes.filter(n => n.kind === 'step' && n.via === 'callback').map(n => n.name + '.' + n.member)).toEqual(['ClientHandler.disconnect()']);
    expect(d.nodes.find(n => n.kind === 'note')!.text).toMatch(/^To check/);
  });
});

describe('thread hints from the Swing client', () => {
  const h = analyzeThreads(sources('client'));
  it('finds the EDT through invokeLater, and the hand-offs to it', () => {
    expect(h.lanes.map(l => [l.name, l.kind])).toEqual([['main', 'platform'], ['SocketReader thread', 'virtual'], ['Swing EDT', 'edt']]);
    expect(h.links.filter(l => l.type === 'invokeLater').map(l => [h.lanes.find(x => x.id === l.from.lane)!.name, l.to.method])).toEqual([['main', 'show'], ['SocketReader thread', 'onMessage']]);
    expect(h.shared).toEqual([{ cls: 'ChatScreen', field: '', type: 'synchronized', badge: 'locked', inGroup: false }]);
  });
  it('invents no lanes where there are no thread starts', () => {
    expect(analyzeThreads(['public class Plain { void a() { b(); } void b() {} }']).lanes).toEqual([]);
  });
});
