import { beforeAll, describe, expect, it } from 'vitest';
import { blankProject, fromDoc, toDoc } from '../../src/model/convert';
import { legacyDocFromJson, scanLegacyStorage } from '../../src/model/legacy';
import { parseOpenedFile, serializeProject } from '../../src/model/migrate';
import { FIXTURES, readFixture, useFakeMeasure } from './helpers';

beforeAll(useFakeMeasure);

describe.each(FIXTURES)('your exported diagram %s', name => {
  const raw = JSON.parse(readFixture(name));

  it('is recognised as an old diagram', () => {
    const opened = parseOpenedFile(readFixture(name), name);
    expect(opened.kind).toBe('legacy');
  });

  it('keeps every node, line, group, note size and locked arrow end', () => {
    const doc = legacyDocFromJson(raw, name);
    expect(doc.name).toBe(raw.name);
    expect(doc.nodes).toHaveLength(raw.nodes.length);
    expect(doc.edges).toHaveLength(raw.edges.length);
    expect(doc.groups).toEqual(raw.groups);
    for (const n of raw.nodes) {
      const m = doc.nodes.find(x => x.id === n.id)!;
      expect(m).toMatchObject({ kind: n.kind, x: n.x, y: n.y });
      if (n.kind === 'note') expect(m).toMatchObject({ text: n.text, ...(n.w != null ? { w: n.w } : {}), ...(n.h != null ? { h: n.h } : {}) });
      else expect(m).toMatchObject({ name: n.name, attrs: n.attrs, methods: n.methods });
    }
    for (const e of raw.edges) {
      const m = doc.edges.find(x => x.id === e.id)!;
      expect(m).toMatchObject({ type: e.type, from: e.from, to: e.to, label: e.label || '' });
      expect(m.fromAnchor ?? null).toEqual(e.fromAnchor ?? null);
      expect(m.toAnchor ?? null).toEqual(e.toAnchor ?? null);
    }
  });

  it('survives the trip into a project file and back without any change', () => {
    const doc = legacyDocFromJson(raw, name);
    const p = blankProject('Imported');
    fromDoc(p, doc);
    const reopened = parseOpenedFile(serializeProject(p));
    if (reopened.kind !== 'project') throw new Error('expected a project');
    const back = toDoc(reopened.project, reopened.project.diagrams[0]);
    expect(back.nodes).toEqual(doc.nodes);
    expect(back.edges).toEqual(doc.edges);
    expect(back.groups).toEqual(doc.groups);
    expect(back.routing).toBe(doc.routing);
    expect(back.hideGroups).toBe(doc.hideGroups);
    // each class became one element of the project model
    expect(reopened.project.elements).toHaveLength(raw.nodes.filter((n: any) => n.kind !== 'note').length);
  });
});

describe('old browser storage', () => {
  const store = (entries: Record<string, unknown>) => ({ getItem: (k: string) => (k in entries ? JSON.stringify(entries[k]) : null) });

  it('finds diagrams under both old key prefixes, newest copy wins, the untouched example is skipped', () => {
    const client = JSON.parse(readFixture('Client.json')), server = JSON.parse(readFixture('server.json'));
    const found = scanLegacyStorage(store({
      'tervrajz.v1.index': [{ id: 'a' }, { id: 'ex' }],
      'tervrajz.v1.doc.a': { ...client, updated: 100 },
      'tervrajz.v1.doc.ex': { ...server, sample: true },
      'blueprint-uml.v1.index': [{ id: 'a' }, { id: 'b' }],
      'blueprint-uml.v1.doc.a': { ...client, name: 'Client (newer)', updated: 200 },
      'blueprint-uml.v1.doc.b': { ...server, updated: 50 },
    }));
    expect(found.map(f => [f.prefix, f.id, f.name])).toEqual([
      ['blueprint-uml.v1.', 'a', 'Client (newer)'],
      ['blueprint-uml.v1.', 'b', 'server'],
    ]);
  });

  it('ignores broken entries', () => {
    expect(scanLegacyStorage({ getItem: k => (k === 'tervrajz.v1.index' ? '[{"id":"x"}]' : k === 'tervrajz.v1.doc.x' ? '{broken' : null) })).toEqual([]);
  });
});

describe('note links in older diagrams', () => {
  it('turns any line touching a note into a note link, and drops other lines to groups', () => {
    const doc = legacyDocFromJson({
      nodes: [{ id: 'a', kind: 'class', name: 'A', x: 0, y: 0 }, { id: 'n', kind: 'note', text: 'x', x: 0, y: 0 }],
      edges: [{ id: 'e1', type: 'comp', from: 'n', to: 'a' }, { id: 'e2', type: 'assoc', from: 'a', to: 'g' }],
      groups: [{ id: 'g', label: 'G', color: 'nope', x: 0, y: 0, w: 100, h: 100 }],
    });
    expect(doc.edges).toEqual([expect.objectContaining({ id: 'e1', type: 'note' })]);
    expect(doc.groups[0].color).toBe('blue');
    const p = blankProject('x'); fromDoc(p, doc);
    expect(toDoc(p, p.diagrams[0]).edges.map(e => e.type)).toEqual(['note']);
  });
});
