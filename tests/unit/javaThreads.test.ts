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

  it('finds the stops: cancel(true) on the writer\'s handle, and asks about the socket', () => {
    expect(h.stops).toEqual([{ at: { cls: 'ClientConnection', method: 'close' }, how: 'cancel(true)', lane: lane('SocketWriter thread').id }]);
    expect(h.toCheck.join('\n')).toMatch(/socket\.close\(\) in ClientConnection\.close\(\): a thread blocked on this Socket/);
  });

  it('the draft is a thread tree with start lines from the method that starts them', () => {
    const counts = Object.fromEntries(hintCounts(h).map(c => [c.label, c.count]));
    const d = threadDraftDoc(h, 'Server threads (draft)', () => undefined), t = d.tree!;
    expect(d.type).toBe('threads');
    expect(d.nodes).toEqual([]);
    const cls = (id: string) => t.objects.find(o => o.id === id)!.cls;
    const call = (id: string) => { const c = t.calls.find(x => x.id === id)!; return `${cls(c.objectId)}.${c.method} on ${t.branches.find(b => b.id === c.branchId)!.name}`; };
    const branch = (id: string) => t.branches.find(b => b.id === id)!.name;
    expect(t.branches.map(b => b.name)).toEqual(['Main', 'SocketWriter thread', 'Accept loop', 'Client reader']);
    expect(t.lines.filter(l => l.type === 'start').map(l => [call(l.from), branch(l.to), l.how])).toEqual([
      ['ClientConnection.startWriter() on Client reader', 'SocketWriter thread', 'executor.submit'],
      ['ServerController.startServer() on Main', 'Accept loop', 'new Thread'],
      ['ServerController.acceptClientLoop() on Accept loop', 'Client reader', 'Thread.ofVirtual()'],
    ]);
    expect(t.lines.filter(l => l.type === 'handoff').map(l => [call(l.from), call(l.to)])).toEqual([['SocketWriter.send() on Client reader', 'SocketWriter.run() on SocketWriter thread']]);
    expect(t.lines.filter(l => l.type === 'handoff')).toHaveLength(counts['queue hand-off']);
    expect(t.lines.filter(l => l.type === 'stop').map(l => [call(l.from), branch(l.to), l.how])).toEqual([['ClientHandler.disconnect() on Client reader', 'SocketWriter thread', 'cancel(true)']]);
    expect(t.calls.filter(c => c.via === 'callback').map(c => call(c.id))).toEqual(['ClientHandler.disconnect() on SocketWriter thread']);
    // the per-connection threads run inside ClientHandler's frame, born in the accept loop
    const frame = t.objects.find(o => o.cls === 'ClientHandler')!;
    expect(frame.count).toBe('1 per connection');
    expect(call(frame.bornAt!)).toBe('ServerController.acceptClientLoop() on Accept loop');
    expect(t.branches.filter(b => b.objectId === frame.id).map(b => b.name)).toEqual(['SocketWriter thread', 'Client reader']);
    expect(t.calls.find(c => cls(c.objectId) === 'SocketWriter')!.guard).toEqual(['BlockingQueue']);
    expect(t.check!.join('\n')).toMatch(/socket\.close\(\)/);
    expect(t.check!.join('\n')).toMatch(/the stop line starts at disconnect\(\)/);
  });
});

describe('thread hints from the Swing client', () => {
  const h = analyzeThreads(sources('client'));
  it('finds the EDT through invokeLater, and the hand-offs to it', () => {
    expect(h.lanes.map(l => [l.name, l.kind])).toEqual([['main', 'platform'], ['SocketReader thread', 'virtual'], ['Swing EDT', 'edt']]);
    expect(h.links.filter(l => l.type === 'invokeLater').map(l => [h.lanes.find(x => x.id === l.from.lane)!.name, l.to.method])).toEqual([['main', 'show'], ['SocketReader thread', 'onMessage']]);
    expect(h.shared).toEqual([{ cls: 'ChatScreen', field: '', type: 'synchronized', badge: 'locked', inGroup: false }]);
    const t = threadDraftDoc(h, 'Client threads (draft)', () => undefined).tree!;
    expect(t.lines.map(l => [l.type, l.how])).toEqual([['start', 'Thread.startVirtualThread'], ['handoff', 'invokeLater'], ['handoff', 'invokeLater']]);
    expect(t.calls.filter(c => c.guard?.includes('synchronized')).map(c => c.method)).toEqual(['show()', 'onMessage()']);
  });
  it('invents no lanes where there are no thread starts', () => {
    expect(analyzeThreads(['public class Plain { void a() { b(); } void b() {} }']).lanes).toEqual([]);
  });
});
