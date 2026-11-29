import { beforeAll, describe, expect, it } from 'vitest';
import type { Doc, RNode as DocNode } from '../../src/core/doc';
import { blankProject, fromDoc, toDoc } from '../../src/model/convert';
import { findDuplicates, freshDefaultName, mergeConflicts, mergeElements, nameKey, sameNamed, uniqueName } from '../../src/model/merge';
import { neededSchemaVersion, readProjectFile, serializeProject } from '../../src/model/migrate';
import type { Project } from '../../src/model/types';
import { alsoOn, detailsOf, linkCounts, relatedGroups } from '../../src/model/usage';
import { useFakeMeasure } from './helpers';

beforeAll(useFakeMeasure);

const box = (id: string, name: string, extra: Partial<DocNode> = {}): DocNode =>
  ({ id, kind: 'class', name, attrs: [], methods: [], x: 0, y: 0, ...extra } as DocNode);
const doc = (id: string, nodes: DocNode[], edges: Doc['edges'] = []): Doc =>
  ({ id, name: id, type: 'class', routing: 'ortho', nodes, edges, groups: [] } as unknown as Doc);
const el = (p: Project, name: string) => p.elements.filter(e => e.name === name);

/** two diagrams that each made their own LoginRequest, the way old files can have them */
function twoLoginRequests(): Project {
  const p = blankProject('x');
  fromDoc(p, doc('a', [box('a1', 'LoginRequest', { attrs: ['- username: String', '- password: String'] }), box('a2', 'SendChat')],
    [{ id: 'ae', type: 'dep', from: 'a2', to: 'a1', label: '', fromMult: '', toMult: '' }]));
  fromDoc(p, doc('b', [box('b1', 'LoginRequest', { attrs: ['- username: String', '- password: char[]'], methods: ['+ validate()'] }), box('b2', 'Logout')],
    [{ id: 'be', type: 'dep', from: 'b2', to: 'b1', label: '', fromMult: '', toMult: '' }]));
  return p;
}

describe('one class is one element', () => {
  it('names are keyed by family, package and name', () => {
    expect(nameKey({ kind: 'class', name: ' LoginRequest ' })).toBe(nameKey({ kind: 'interface', name: 'LoginRequest' }));
    expect(nameKey({ kind: 'class', name: 'LoginRequest' })).not.toBe(nameKey({ kind: 'class', name: 'LoginRequest', package: 'proto' }));
    expect(nameKey({ kind: 'class', name: 'Server' })).not.toBe(nameKey({ kind: 'container', name: 'Server' }));
  });

  it('a second element of the same name is found, and duplicates are listed', () => {
    const p = twoLoginRequests();
    const [a, b] = el(p, 'LoginRequest');
    expect(sameNamed(p, a)?.id).toBe(b.id);
    expect(findDuplicates(p).map(g => g.map(e => e.name))).toEqual([['LoginRequest', 'LoginRequest']]);
  });

  it('new boxes get numbered default names, real names are left alone', () => {
    const p = blankProject('x');
    fromDoc(p, doc('a', [box('n', 'NewClass'), box('n2', 'NewClass2')]));
    expect(freshDefaultName(p, 'NewClass', 'class')).toBe('NewClass3');
    expect(freshDefaultName(p, 'RegisterRequest', 'class')).toBe('RegisterRequest');
    expect(uniqueName(p, 'NewClass', 'class', 'proto')).toBe('NewClass');
  });

  it('merge combines members, asks only about real conflicts, and keeps relations and boxes', () => {
    const p = twoLoginRequests();
    const [a, b] = el(p, 'LoginRequest');
    expect(mergeConflicts(p, a.id, b.id).map(c => c.label)).toEqual(['Field password']);
    mergeElements(p, a.id, b.id, { 'a:password': 'b' });
    expect(el(p, 'LoginRequest')).toHaveLength(1);
    expect(el(p, 'LoginRequest')[0].attrs).toEqual(['- username: String', '- password: char[]']);
    expect(el(p, 'LoginRequest')[0].methods).toEqual(['+ validate()']);
    expect(p.relations).toHaveLength(2);
    expect(p.relations.every(r => r.to === a.id)).toBe(true);
    for (const id of ['a', 'b']) {
      const d = toDoc(p, p.diagrams.find(x => x.id === id)!);
      expect(d.nodes.find(n => n.name === 'LoginRequest')!.elementId).toBe(a.id);
      expect(d.edges).toHaveLength(1);
    }
    expect(p.diagrams.find(x => x.id === 'b')!.nodes.find(n => n.id === 'b1')).toMatchObject({ x: 0, y: 0 });
  });

  it('a diagram that showed both keeps one box, and relations that became the same are one', () => {
    const p = blankProject('x');
    fromDoc(p, doc('a', [box('a1', 'Logout'), box('a2', 'Logout'), box('s', 'SendChat')], [
      { id: 'e1', type: 'dep', from: 's', to: 'a1', label: '', fromMult: '', toMult: '' },
      { id: 'e2', type: 'dep', from: 's', to: 'a2', label: '', fromMult: '', toMult: '' },
    ]));
    const [x, y] = el(p, 'Logout');
    mergeElements(p, x.id, y.id);
    const d = p.diagrams[0];
    expect(d.nodes.filter(n => n.elementId === x.id)).toHaveLength(1);
    expect(p.relations).toHaveLength(1);
    expect(d.edges).toHaveLength(1);
  });
});

describe('keeping elements and files', () => {
  it('an element on no diagram stays, and the file says format 10 so older versions do not drop it', () => {
    const p = blankProject('x');
    const d = doc('a', [box('a1', 'CreateRoomRequest'), box('a2', 'LoginRequest')]);
    fromDoc(p, d);
    d.nodes = d.nodes.filter(n => n.id !== 'a2');
    fromDoc(p, d);
    expect(p.elements.map(e => e.name)).toEqual(['CreateRoomRequest', 'LoginRequest']);
    expect(neededSchemaVersion(p)).toBe(10);
    const q = readProjectFile(JSON.parse(serializeProject(p)));
    expect(q.elements.map(e => e.name)).toEqual(['CreateRoomRequest', 'LoginRequest']);
  });

  it('an old file with duplicates and links opens with nothing lost', () => {
    const p = twoLoginRequests();
    p.diagrams[0].nodes[0].linkTo = 'b';
    const raw = JSON.parse(serializeProject(p));
    raw.schemaVersion = 9;
    const q = readProjectFile(raw);
    expect(el(q, 'LoginRequest')).toHaveLength(2);
    expect(q.diagrams[0].nodes[0].linkTo).toBe('b');   // kept, even though "b" shows its own LoginRequest
    expect(findDuplicates(q)).toHaveLength(1);
  });
});

describe('going to related elements', () => {
  /** Shape with five implementers, each on a diagram of its own */
  function shapes(): Project {
    const p = blankProject('x');
    const impl = ['Circle', 'Square', 'Triangle', 'Hexagon', 'Ellipse'];
    fromDoc(p, doc('shapes', [box('s', 'Shape', { kind: 'interface' }), ...impl.map((n, i) => box('i' + i, n))],
      impl.map((_, i) => ({ id: 'r' + i, type: 'realize', from: 'i' + i, to: 's', label: '', fromMult: '', toMult: '' }))));
    const shape = el(p, 'Shape')[0];
    impl.forEach((n, i) => fromDoc(p, doc('d-' + n, [box('x' + i, n, { elementId: el(p, n)[0].id })])));
    fromDoc(p, doc('other', [box('o', 'Shape', { kind: 'interface', elementId: shape.id })]));
    return p;
  }

  it('an interface lists all five implementers, and each one is on its own diagram', () => {
    const p = shapes();
    const shape = el(p, 'Shape')[0];
    const g = relatedGroups(p, shape.id);
    expect(g.map(x => x.label)).toEqual(['Implemented by']);
    expect(g[0].items.map(i => i.name)).toEqual(['Circle', 'Ellipse', 'Hexagon', 'Square', 'Triangle']);
    expect(alsoOn(p, el(p, 'Square')[0].id, 'shapes').map(u => u.diagramId)).toEqual(['d-Square']);
    expect(relatedGroups(p, el(p, 'Circle')[0].id)[0]).toMatchObject({ label: 'Implements', items: [{ name: 'Shape' }] });
    expect(linkCounts(p, shape.id, 'shapes').text).toBe('1 diagram · 5 related');
    expect(linkCounts(p, el(p, 'Circle')[0].id, 'shapes').text).toBe('1 diagram · 1 related');
  });

  it('details links work both ways', () => {
    const p = blankProject('x');
    fromDoc(p, { id: 'deploy', name: 'Deployment', type: 'architecture', routing: 'ortho', groups: [], edges: [],
      nodes: [{ id: 'srv', kind: 'container', name: 'yapper-server', attrs: [], methods: [], x: 0, y: 0, linkTo: 'inside' }] } as unknown as Doc);
    fromDoc(p, doc('inside', [box('c', 'ClientHandler')]));
    expect(toDoc(p, p.diagrams[0]).nodes[0].linkTo).toBe('inside');
    expect(detailsOf(p, 'inside')).toEqual([{ diagramId: 'deploy', diagramName: 'Deployment', name: 'yapper-server', partId: 'srv', elementId: el(p, 'yapper-server')[0].id }]);
    expect(detailsOf(p, 'deploy')).toEqual([]);
  });
});
