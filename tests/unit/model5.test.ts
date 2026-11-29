import { describe, expect, it } from 'vitest';
import { fromDoc, toDoc } from '../../src/model/convert';
import { parseOpenedFile, readProjectFile, serializeProject } from '../../src/model/migrate';
import { elementUsage, placeable, relationsWith } from '../../src/model/usage';
import type { Project } from '../../src/model/types';
import { useFakeMeasure } from './helpers';
import { threadExamplesProject } from './threadExamples';

useFakeMeasure();

const reopen = (p: Project) => { const o = parseOpenedFile(serializeProject(p)); if (o.kind !== 'project') throw new Error(); return o.project; };
const docOf = (p: Project, id: string) => toDoc(p, p.diagrams.find(d => d.id === id)!);

describe('one model, many views', () => {
  it('an element on two diagrams is one element: renaming or editing it in one view shows in the other', () => {
    const p = reopen(threadExamplesProject());
    const m = docOf(p, 'messages'), cm = m.nodes.find(n => n.name === 'ClientMessage')!;
    cm.name = 'Message'; cm.methods = ['+ sender(): String'];
    fromDoc(p, m);
    const k = docOf(p, 'classes').nodes.find(n => n.elementId === 'e-ClientMessage')!;
    expect(k).toMatchObject({ name: 'Message', methods: ['+ sender(): String'] });
    expect(p.elements.filter(e => e.name === 'Message')).toHaveLength(1);
  });

  it('lists every diagram an element appears on: boxes, thread tree objects and participants', () => {
    const p = threadExamplesProject();
    expect(elementUsage(p, 'e-ClientMessage').map(u => u.name).sort()).toEqual(['Messages', 'Server classes']);
    expect(elementUsage(p, 'e-ClientHandler').map(u => u.name).sort()).toEqual(['Client disconnect', 'Server classes', 'Server threads']);
  });

  it('placing an element brings its relations to what is already on the diagram', () => {
    const p = threadExamplesProject();
    expect(relationsWith(p, 'e-LoginRequest', new Set(['e-ClientMessage'])).map(r => r.type)).toEqual(['realize']);
    expect(relationsWith(p, 'e-LoginRequest', new Set(['e-ClientHandler']))).toEqual([]);
    expect(placeable(p, 'class').map(e => e.name)).toContain('SendChat');
    expect(placeable(p, 'architecture').map(e => e.name)).toContain('MySQL');
    expect(placeable(p, 'class').map(e => e.name)).not.toContain('MySQL');
  });

  it('an arrow drawn again between the same two elements shows the relation they already have', () => {
    const p = threadExamplesProject();
    const before = p.relations.length;
    fromDoc(p, { id: 'again', name: 'Again', type: 'class', routing: 'ortho', groups: [],
      nodes: [{ id: 'a', kind: 'record', name: 'SendChat', attrs: [], methods: [], x: 0, y: 200, elementId: 'e-SendChat' },
        { id: 'b', kind: 'interface', name: 'ClientMessage', attrs: [], methods: [], x: 0, y: 0, elementId: 'e-ClientMessage' }],
      edges: [{ id: 'x', type: 'realize', from: 'a', to: 'b', label: '', fromMult: '', toMult: '' }] });
    expect(p.relations.length).toBe(before);
    expect(p.diagrams.find(d => d.id === 'again')!.edges[0].relationId).toBe('r-sealed-1');
  });
});

describe('links between diagrams', () => {
  it('are kept in files; a link to a diagram that is not in the file is dropped', () => {
    const p = threadExamplesProject();
    const k = p.diagrams.find(d => d.id === 'classes')!;
    expect(k.nodes.find(n => n.elementId === 'e-ClientMessage')!.linkTo).toBe('messages');
    // notes, lanes, states, groups and participants can link too (format 7)
    p.diagrams.find(d => d.id === 'lifecycle')!.states[1].linkTo = 'disconnect';
    p.diagrams.find(d => d.id === 'disconnect')!.participants[2].linkTo = 'classes';
    const raw = JSON.parse(serializeProject(p));
    expect(raw.schemaVersion).toBe(11);
    raw.project.diagrams.find((d: any) => d.id === 'lifecycle').states[2].linkTo = 'no-such-diagram';
    const q = readProjectFile(raw);
    expect(q.diagrams.find(d => d.id === 'lifecycle')!.states[1].linkTo).toBe('disconnect');
    expect(q.diagrams.find(d => d.id === 'disconnect')!.participants[2].linkTo).toBe('classes');
    expect(q.diagrams.find(d => d.id === 'lifecycle')!.states[2].linkTo).toBeUndefined();
    expect(toDoc(q, q.diagrams.find(d => d.id === 'classes')!).nodes.find(n => n.elementId === 'e-ClientMessage')!.linkTo).toBe('messages');
  });
});

describe('calls and the class model', () => {
  it('a method renamed in a class diagram renames the calls that run it', () => {
    const p = threadExamplesProject();
    const k = docOf(p, 'classes'), ch = k.nodes.find(n => n.name === 'ClientHandler')!;
    ch.methods = ['+ handle()'];   // was "+ run()"
    fromDoc(p, k);
    const t = p.diagrams.find(d => d.id === 'chat-threads')!.tree!;
    expect(t.calls.find(c => c.id === 'c-run')!.method).toBe('handle()');
    expect(t.calls.find(c => c.id === 'c-rdisc')!.method).toBe('disconnect()');   // other methods are left alone
  });
});
