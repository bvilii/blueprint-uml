import { beforeAll, describe, expect, it } from 'vitest';
import { blankProject, fromDoc, toDoc } from '../../src/model/convert';
import { legacyDocFromJson } from '../../src/model/legacy';
import { parseOpenedFile, serializeProject } from '../../src/model/migrate';
import {
  canChangeType, canMoveFolder, childrenOf, countInside, createFolder, deleteDiagram, deleteFolder, duplicateDiagram,
  duplicateFolder, duplicateProject, folderPath, moveDiagram, moveFolder, newDiagram, outlineOf, renameDiagram, renameFolder, setDiagramType,
} from '../../src/model/tree';
import type { Project } from '../../src/model/types';
import { readFixture, useFakeMeasure, withoutModelIds } from './helpers';

beforeAll(useFakeMeasure);

/** a project with the server fixture as one diagram, plus folders: Backend / Services, and Docs */
function sampleProject(): { p: Project; server: string; backend: string; services: string; docs: string } {
  const p = blankProject('Yapper');
  const doc = legacyDocFromJson(JSON.parse(readFixture('server.json')));
  fromDoc(p, doc);
  const backend = createFolder(p, 'Backend', null).id;
  const services = createFolder(p, 'Services', backend).id;
  const docs = createFolder(p, 'Docs', null).id;
  moveDiagram(p, doc.id, services);
  return { p, server: doc.id, backend, services, docs };
}
const reopen = (p: Project) => { const o = parseOpenedFile(serializeProject(p)); if (o.kind !== 'project') throw new Error(); return o.project; };

describe('folders', () => {
  it('nest, list sorted by name, and show their path', () => {
    const { p, backend, services } = sampleProject();
    createFolder(p, 'api', null); createFolder(p, 'Zeta', null);
    expect(childrenOf(p, null).folders.map(f => f.name)).toEqual(['api', 'Backend', 'Docs', 'Zeta']);
    expect(childrenOf(p, backend).folders.map(f => f.name)).toEqual(['Services']);
    expect(childrenOf(p, services).diagrams.map(d => d.name)).toEqual(['server']);
    expect(folderPath(p, services).map(f => f.name)).toEqual(['Backend', 'Services']);
    expect(countInside(p, backend)).toEqual({ folders: 1, diagrams: 1 });
  });

  it('cannot move into themselves or into a folder inside them', () => {
    const { p, backend, services, docs } = sampleProject();
    expect(canMoveFolder(p, backend, backend)).toBe(false);
    expect(canMoveFolder(p, backend, services)).toBe(false);
    expect(moveFolder(p, backend, services)).toBe(false);
    expect(moveFolder(p, services, docs)).toBe(true);
    expect(folderPath(p, services).map(f => f.name)).toEqual(['Docs', 'Services']);
    expect(moveFolder(p, services, null)).toBe(true);
    expect(childrenOf(p, null).folders.map(f => f.name)).toEqual(['Backend', 'Docs', 'Services']);
  });

  it('rename, with an empty name falling back to a default', () => {
    const { p, docs, server } = sampleProject();
    renameFolder(p, docs, '  Notes  ');
    renameDiagram(p, server, '');
    expect(p.folders.find(f => f.id === docs)!.name).toBe('Notes');
    expect(p.diagrams[0].name).toBe('Untitled diagram');
  });

  it('delete with everything inside, and unused classes go with them', () => {
    const { p, backend } = sampleProject();
    newDiagram(p, 'architecture', null, 'Deployment');
    expect(p.elements.length).toBe(18);   // 23 boxes, 5 of them notes
    expect(deleteFolder(p, backend)).toBe(true);
    expect(p.folders.map(f => f.name)).toEqual(['Docs']);
    expect(p.diagrams.map(d => d.name)).toEqual(['Deployment']);
    expect(p.elements).toHaveLength(0);
    expect(p.relations).toHaveLength(0);
  });

  it('duplicate with their subfolders and diagrams, which show the same classes', () => {
    const { p, backend } = sampleProject();
    const copy = duplicateFolder(p, backend)!;
    expect(copy.name).toBe('Backend (copy)');
    expect(childrenOf(p, copy.id).folders.map(f => f.name)).toEqual(['Services']);
    const copiedServices = childrenOf(p, copy.id).folders[0].id;
    const copiedDiagram = childrenOf(p, copiedServices).diagrams[0];
    expect(copiedDiagram.name).toBe('server');
    expect(p.diagrams).toHaveLength(2);
    expect(p.elements).toHaveLength(18);   // one class is one element, on both diagrams
    const original = p.diagrams.find(d => d.id !== copiedDiagram.id)!;
    expect(copiedDiagram.nodes.map(n => n.elementId)).toEqual(original.nodes.map(n => n.elementId));
  });
});

describe('diagrams', () => {
  it('duplicate looks exactly like the original, and shows the same classes', () => {
    const { p, server } = sampleProject();
    const copy = duplicateDiagram(p, server)!;
    expect(copy.name).toBe('server (copy)');
    expect(copy.folderId).toBe(p.diagrams[0].folderId);
    const a = toDoc(p, p.diagrams.find(d => d.id === server)!), b = toDoc(p, copy);
    const strip = (d: ReturnType<typeof toDoc>) => ({ ...withoutModelIds(d), id: '', name: '', updated: 0 });
    expect(strip(b)).toEqual(strip(a));
    expect(p.elements).toHaveLength(18);
    b.nodes[0].name = 'Renamed';
    fromDoc(p, b);
    expect(toDoc(p, p.diagrams.find(d => d.id === server)!).nodes[0].name).toBe('Renamed');
  });

  it('move between folders and the top level', () => {
    const { p, server, docs } = sampleProject();
    expect(moveDiagram(p, server, docs)).toBe(true);
    expect(childrenOf(p, docs).diagrams).toHaveLength(1);
    expect(moveDiagram(p, server, 'nope')).toBe(false);
    expect(moveDiagram(p, server, null)).toBe(true);
    expect(childrenOf(p, null).diagrams.map(d => d.name)).toEqual(['server']);
  });

  it('have a type, which can change only while nothing type-specific is on them', () => {
    const { p, server } = sampleProject();
    const d = newDiagram(p, 'sequence', null, 'Login');
    expect(d.type).toBe('sequence');
    expect(canChangeType(d)).toBe(true);
    expect(setDiagramType(p, d.id, 'threads')).toBe(true);
    expect(d.type).toBe('threads');
    expect(setDiagramType(p, server, 'architecture')).toBe(false);   // it is full of classes
    d.notes.push({ id: 'n1', text: 'notes fit every type', x: 0, y: 0 });
    expect(setDiagramType(p, d.id, 'class')).toBe(true);
  });

  it('delete removes the classes only it showed', () => {
    const { p, server } = sampleProject();
    const copy = duplicateDiagram(p, server)!;
    deleteDiagram(p, server);
    expect(p.diagrams.map(d => d.id)).toEqual([copy.id]);
    expect(p.elements).toHaveLength(18);   // the copy still shows them
    deleteDiagram(p, copy.id);
    expect(p.elements).toHaveLength(0);
    expect(p.relations).toHaveLength(0);
  });
});

describe('projects', () => {
  it('folders, types and places survive saving to a file and opening it again', () => {
    const { p, services } = sampleProject();
    newDiagram(p, 'architecture', services, 'Deployment');
    const q = reopen(p);
    expect(outlineOf(q)).toEqual(outlineOf(p));
  });

  it('duplicate as a separate project', () => {
    const { p } = sampleProject();
    const q = duplicateProject(p);
    expect(q.id).not.toBe(p.id);
    expect(q.name).toBe('Yapper (copy)');
    expect(outlineOf(q)).toEqual(outlineOf(p));
    q.folders[0].name = 'changed';
    expect(p.folders[0].name).toBe('Backend');
  });

  it('a file whose folders contain each other still opens, with the loop cut', () => {
    const { p, backend, services } = sampleProject();
    p.folders.find(f => f.id === backend)!.parentId = services;   // Backend in Services in Backend
    const q = reopen(p);
    expect(q.folders.filter(f => f.parentId === null).length).toBeGreaterThanOrEqual(2);
    for (const f of q.folders) expect(folderPath(q, f.id).length).toBeLessThanOrEqual(q.folders.length);
    expect(q.diagrams[0].folderId).not.toBeNull();
  });
});
