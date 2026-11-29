import { beforeAll, describe, expect, it } from 'vitest';
import type { Doc } from '../../src/core/doc';
import { addDocAsNewDiagram, blankProject, fromDoc, toDoc } from '../../src/model/convert';
import { FileFormatError, MIGRATIONS, parseOpenedFile, readProjectFile, serializeProject } from '../../src/model/migrate';
import { SCHEMA_VERSION } from '../../src/model/types';
import { useFakeMeasure, withoutModelIds } from './helpers';

beforeAll(useFakeMeasure);

const sampleDoc = (): Doc => ({
  id: 'd1', name: 'Server', routing: 'ortho', hideGroups: false, view: { x: 10, y: 20, k: 0.8 }, updated: 1,
  nodes: [
    { id: 'n1', kind: 'class', name: 'ServerConnection', attrs: ['- port: int'], methods: ['+ open()'], x: 0, y: 0 },
    { id: 't1', kind: 'note', text: 'Runs on its own thread', x: 300, y: 0, w: 180, align: 'justify' },
    { id: 'n2', kind: 'interface', name: 'MessageHandler', attrs: [], methods: ['+ handle(m: Message)'], x: 0, y: 200 },
  ],
  edges: [
    { id: 'e1', type: 'dep', from: 'n1', to: 'n2', label: '«create»', fromMult: '', toMult: '*', fromAnchor: { side: 'bottom', t: 0.3 } },
    { id: 'l1', type: 'note', from: 't1', to: 'g1', label: '', fromMult: '', toMult: '' },
  ],
  groups: [{ id: 'g1', label: 'Main thread', color: 'green', x: -40, y: -40, w: 400, h: 400 }],
});

describe('project model', () => {
  it('stores a diagram as elements, relations and views, and reads it back unchanged', () => {
    const p = blankProject('Yapper');
    fromDoc(p, sampleDoc());
    expect(p.elements.map(e => e.name)).toEqual(['ServerConnection', 'MessageHandler']);
    expect(p.relations).toHaveLength(1);
    expect(p.relations[0]).toMatchObject({ type: 'dep', label: '«create»', toMult: '*' });
    const d = p.diagrams[0];
    expect(d.notes).toHaveLength(1);
    expect(d.noteLinks).toEqual([{ id: 'l1', from: 't1', to: 'g1', z: 1 }]);
    expect(withoutModelIds(toDoc(p, d))).toEqual({ ...sampleDoc(), updated: d.updated, type: 'class' });
  });

  it('keeps drawing order across notes and nodes', () => {
    const p = blankProject('x');
    fromDoc(p, sampleDoc());
    expect(toDoc(p, p.diagrams[0]).nodes.map(n => n.id)).toEqual(['n1', 't1', 'n2']);
  });

  it('removing a box keeps its class in the project; a blank one goes', () => {
    const p = blankProject('x'), doc = sampleDoc();
    fromDoc(p, doc);
    const names = p.elements.map(e => e.name);
    doc.nodes = doc.nodes.filter(n => n.id !== 'n2');
    doc.edges = doc.edges.filter(e => e.to !== 'n2');
    fromDoc(p, doc);
    expect(p.elements.map(e => e.name)).toEqual(names);   // still there for "Existing…" and other diagrams
    doc.nodes.push({ id: 'blank', kind: 'class', name: '', attrs: [], methods: [], x: 0, y: 300 });
    fromDoc(p, doc);
    doc.nodes = doc.nodes.filter(n => n.id !== 'blank');
    fromDoc(p, doc);
    expect(p.elements.map(e => e.name)).toEqual(names);
  });

  it('a copied diagram gets its own elements, so editing one does not change the other', () => {
    const p = blankProject('x');
    fromDoc(p, sampleDoc());
    const copyId = addDocAsNewDiagram(p, sampleDoc());
    expect(p.diagrams).toHaveLength(2);
    expect(p.elements).toHaveLength(4);
    const copy = toDoc(p, p.diagrams.find(d => d.id === copyId)!);
    copy.nodes[0].name = 'Renamed';
    fromDoc(p, copy);
    expect(toDoc(p, p.diagrams[0]).nodes[0].name).toBe('ServerConnection');
  });
});

describe('project files', () => {
  it('round-trips through .blueprint.json with exactly one project', () => {
    const p = blankProject('Yapper');
    fromDoc(p, sampleDoc());
    const text = serializeProject(p);
    const raw = JSON.parse(text);
    // a class-only project is written as format 1, so older copies of the app still open it
    expect(raw).toMatchObject({ format: 'blueprint-project', schemaVersion: 1 });
    expect(raw.project.id).toBe(p.id);
    const opened = parseOpenedFile(text, 'yapper.blueprint.json');
    expect(opened.kind).toBe('project');
    if (opened.kind === 'project') expect(opened.project).toEqual(p);
  });

  it('refuses files from a newer version instead of half-reading them', () => {
    const raw = { format: 'blueprint-project', schemaVersion: SCHEMA_VERSION + 1, project: blankProject('x') };
    expect(() => readProjectFile(raw)).toThrow(FileFormatError);
    expect(() => readProjectFile(raw)).toThrow(/newer version/);
  });

  it('rejects files without a valid schema version, and non-JSON', () => {
    expect(() => readProjectFile({ format: 'blueprint-project', project: blankProject('x') })).toThrow(FileFormatError);
    expect(() => parseOpenedFile('not json')).toThrow(/not valid JSON/);
    expect(() => parseOpenedFile('{"hello":1}')).toThrow(/not a Blueprint/);
  });

  it('runs migration steps in order for older files', () => {
    // simulate the future format 3: a version 1 file goes through the 1→2 and 2→3 steps, in that order
    const raw = { format: 'blueprint-project', schemaVersion: 1, project: { ...blankProject('Old'), name: 'v1' } };
    const keep = { ...MIGRATIONS };
    MIGRATIONS[1] = f => ({ ...f, project: { ...f.project, name: f.project.name + '>v2' } });
    MIGRATIONS[2] = f => ({ ...f, project: { ...f.project, name: f.project.name + '>v3' } });
    try {
      expect(readProjectFile(raw, 3).name).toBe('v1>v2>v3');
      delete MIGRATIONS[2];
      expect(() => readProjectFile(raw, 3)).toThrow(/No migration from format 2/);
    } finally { for (const k of Object.keys(MIGRATIONS)) delete MIGRATIONS[+k]; Object.assign(MIGRATIONS, keep); }
  });

  it('fills in missing parts of a hand-edited file', () => {
    const p = readProjectFile({ format: 'blueprint-project', schemaVersion: 1, project: { id: 'p1', diagrams: [{ id: 'd1' }] } });
    expect(p.name).toBe('Untitled project');
    expect(p.diagrams[0]).toMatchObject({ name: 'Untitled diagram', type: 'class', nodes: [], settings: { routing: 'ortho', showGroups: true } });
  });
});
