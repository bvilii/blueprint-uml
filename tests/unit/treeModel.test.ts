import { describe, expect, it } from 'vitest';
import type { Doc, DocTree } from '../../src/core/doc';
import { blankProject, fromDoc, toDoc } from '../../src/model/convert';
import { OLD_THREADS, parseOpenedFile, readProjectFile, serializeProject } from '../../src/model/migrate';
import { SCHEMA_VERSION } from '../../src/model/types';

const tree = (): DocTree => ({
  objects: [
    { id: 'o-main', elementId: '', cls: 'Main', name: '' },
    { id: 'o-h', elementId: '', cls: 'ClientHandler', name: 'Béla', count: '1 per client', color: 'blue', bornAt: 'c-acc' },
  ],
  branches: [
    { id: 'b-main', threadId: '', name: 'Main', kind: 'platform', color: 'gray', end: 'exit' },
    { id: 'b-r', threadId: '', name: 'Reader', kind: 'virtual', color: 'green', objectId: 'o-h', end: 'end', reason: 'client left' },
  ],
  calls: [
    { id: 'c-main', branchId: 'b-main', objectId: 'o-main', method: 'main()' },
    { id: 'c-acc', branchId: 'b-main', objectId: 'o-main', method: 'acceptLoop()' },
    { id: 'c-run', branchId: 'b-r', objectId: 'o-h', method: 'run()', guard: ['BlockingQueue'] },
  ],
  lines: [{ id: 'l1', type: 'start', from: 'c-acc', to: 'b-r', how: 'execute' }],
});

const doc = (): Doc => ({ id: 'd1', name: 'Threads', type: 'threads', routing: 'ortho', nodes: [], edges: [], groups: [], tree: tree() });

function project() {
  const p = blankProject('t');
  p.diagrams.push({ ...(JSON.parse(JSON.stringify({ id: 'd1', name: 'Threads', type: 'threads', folderId: null, updated: 1, view: null,
    settings: { routing: 'ortho', showGroups: true }, nodes: [], notes: [], edges: [], noteLinks: [], groups: [], lanes: [], tgroups: [], links: [],
    participants: [], messages: [], states: [], frames: [] }))) });
  fromDoc(p, doc());
  return p;
}

describe('thread tree (format 11)', () => {
  it('goes to the project and back: classes and threads become elements and thread types', () => {
    const p = project();
    expect(p.elements.map(e => e.name).sort()).toEqual(['ClientHandler', 'Main']);
    expect(p.threads.map(t => t.name).sort()).toEqual(['Main', 'Reader']);
    const d = toDoc(p, p.diagrams[0]);
    expect(d.tree!.objects.map(o => o.cls)).toEqual(['Main', 'ClientHandler']);
    expect(d.tree!.branches.map(b => [b.name, b.kind, b.end])).toEqual([['Main', 'platform', 'exit'], ['Reader', 'virtual', 'end']]);
    expect(d.tree!.calls[2].guard).toEqual(['BlockingQueue']);
    expect(d.tree!.lines).toHaveLength(1);
  });

  it('survives saving and opening a file, with the new schema version', () => {
    const text = serializeProject(project());
    expect(JSON.parse(text).schemaVersion).toBe(SCHEMA_VERSION);
    const o = parseOpenedFile(text);
    if (o.kind !== 'project') throw new Error('not a project');
    const t = o.project.diagrams[0].tree!;
    expect(t.objects.find(x => x.id === 'o-h')!.bornAt).toBe('c-acc');
    expect(t.branches.find(b => b.id === 'b-r')!.reason).toBe('client left');
  });

  it('drops what points nowhere when a file is opened', () => {
    const raw = JSON.parse(serializeProject(project()));
    const t = raw.project.diagrams[0].tree;
    t.calls.push({ id: 'c-x', branchId: 'nope', objectId: 'o-h', method: 'x()' });
    t.lines.push({ id: 'l2', type: 'handoff', from: 'c-run', to: 'b-r' });   // a hand-off must end at a call
    t.lines.push({ id: 'l3', type: 'start', from: 'c-gone', to: 'b-r' });
    t.lines.push({ id: 'l4', type: 'weird', from: 'c-run', to: 'b-r' });
    t.objects[1].name = '<img src=x onerror=alert(1)>'.repeat(50);
    const q = readProjectFile(raw);
    const qt = q.diagrams[0].tree!;
    expect(qt.calls.map(c => c.id)).toEqual(['c-main', 'c-acc', 'c-run']);
    expect(qt.lines.map(l => l.id)).toEqual(['l1']);
    expect(qt.objects[1].name.length).toBeLessThanOrEqual(200);
  });

  it('an old thread diagram gives a short error, not a crash', () => {
    const raw = JSON.parse(serializeProject(project()));
    raw.schemaVersion = 10;
    delete raw.project.diagrams[0].tree;
    raw.project.diagrams[0].lanes = [{ id: 'l', threadId: 't', x: 0, y: 0, w: 100, h: 100 }];
    expect(() => readProjectFile(raw)).toThrow(OLD_THREADS);
  });
});
