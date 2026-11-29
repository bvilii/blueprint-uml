import { collectGarbage, blankDiagram } from './convert';
import { uid } from './ids';
import type { Diagram, DiagramType, Folder, Project } from './types';

/* ------------------------------------------------------------------------------------------------
   Folders and diagrams inside one project: the operations behind the sidebar. Pure functions on
   the persisted model, so they are easy to test. Projects never share anything with each other.
   ------------------------------------------------------------------------------------------------ */

/** The diagram types that can be created. */
export const CREATABLE_TYPES: DiagramType[] = ['class', 'architecture', 'threads', 'sequence', 'state'];
export const TYPE_INFO: Record<DiagramType, { label: string; hint: string }> = {
  class: { label: 'Class diagram', hint: 'Classes, interfaces, enums, records and how they relate' },
  architecture: { label: 'Architecture diagram', hint: 'Components, containers, databases and machines' },
  threads: { label: 'Thread diagram', hint: 'Which threads run which classes, and the hand-offs' },
  sequence: { label: 'Sequence diagram', hint: 'Messages between participants over time' },
  state: { label: 'State diagram', hint: 'Lifecycle states and transitions' },
};

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });

/** what sits directly in a folder (null = the project's top level), sorted by name */
export function childrenOf(p: Project, folderId: string | null): { folders: Folder[]; diagrams: Diagram[] } {
  return {
    folders: p.folders.filter(f => f.parentId === folderId).sort(byName),
    diagrams: p.diagrams.filter(d => d.folderId === folderId).sort(byName),
  };
}

/** the folders from the top level down to this one */
export function folderPath(p: Project, folderId: string | null): Folder[] {
  const out: Folder[] = [], seen = new Set<string>();
  let f = p.folders.find(x => x.id === folderId);
  while (f && !seen.has(f.id)) { seen.add(f.id); out.unshift(f); f = p.folders.find(x => x.id === f!.parentId); }
  return out;
}

/** this folder and every folder inside it, at any depth */
export function folderAndDescendants(p: Project, folderId: string): Set<string> {
  const out = new Set([folderId]);
  for (let grew = true; grew;) {
    grew = false;
    for (const f of p.folders) if (f.parentId && out.has(f.parentId) && !out.has(f.id)) { out.add(f.id); grew = true; }
  }
  return out;
}

export function countInside(p: Project, folderId: string): { folders: number; diagrams: number } {
  const all = folderAndDescendants(p, folderId);
  return { folders: all.size - 1, diagrams: p.diagrams.filter(d => d.folderId && all.has(d.folderId)).length };
}

const touch = (p: Project) => { p.updated = Date.now(); };

export function createFolder(p: Project, name: string, parentId: string | null): Folder {
  const f: Folder = { id: uid(), name: name.trim() || 'New folder', parentId: parentId && p.folders.some(x => x.id === parentId) ? parentId : null };
  p.folders.push(f); touch(p);
  return f;
}

export function renameFolder(p: Project, id: string, name: string): void {
  const f = p.folders.find(x => x.id === id);
  if (f) { f.name = name.trim() || 'Untitled folder'; touch(p); }
}

export function renameDiagram(p: Project, id: string, name: string): void {
  const d = p.diagrams.find(x => x.id === id);
  if (d) { d.name = name.trim() || 'Untitled diagram'; delete d.sample; d.updated = Date.now(); touch(p); }
}

/** a folder cannot move into itself or into a folder inside it */
export const canMoveFolder = (p: Project, id: string, parentId: string | null): boolean =>
  !!p.folders.find(x => x.id === id) && (parentId === null || (p.folders.some(x => x.id === parentId) && !folderAndDescendants(p, id).has(parentId)));

export function moveFolder(p: Project, id: string, parentId: string | null): boolean {
  if (!canMoveFolder(p, id, parentId)) return false;
  const f = p.folders.find(x => x.id === id)!;
  if (f.parentId === parentId) return false;
  f.parentId = parentId; touch(p);
  return true;
}

export function moveDiagram(p: Project, id: string, folderId: string | null): boolean {
  const d = p.diagrams.find(x => x.id === id);
  if (!d || (folderId !== null && !p.folders.some(x => x.id === folderId)) || d.folderId === folderId) return false;
  d.folderId = folderId; touch(p);
  return true;
}

export function newDiagram(p: Project, type: DiagramType, folderId: string | null, name = 'Untitled diagram'): Diagram {
  const d = blankDiagram(uid(), name);
  d.type = type;
  d.folderId = folderId && p.folders.some(x => x.id === folderId) ? folderId : null;
  p.diagrams.push(d); touch(p);
  return d;
}

/** a copy of a diagram, with its own copies of the classes and relationships it shows */
export function duplicateDiagram(p: Project, id: string, folderId?: string | null, name?: string): Diagram | null {
  const src = p.diagrams.find(x => x.id === id);
  if (!src) return null;
  const copy: Diagram = JSON.parse(JSON.stringify(src));
  copy.id = uid();
  copy.name = name ?? src.name + ' (copy)';
  copy.folderId = folderId === undefined ? src.folderId : folderId;
  copy.updated = Date.now();
  delete copy.sample;
  // the copy shows the same elements and relations: one class is one element on every diagram
  p.diagrams.push(copy); touch(p);
  return copy;
}

/** a copy of a folder with everything inside it, next to the original */
export function duplicateFolder(p: Project, id: string): Folder | null {
  const src = p.folders.find(x => x.id === id);
  if (!src) return null;
  const copyInto = (f: Folder, parentId: string | null, name: string): Folder => {
    const nf: Folder = { id: uid(), name, parentId };
    p.folders.push(nf);
    // read the children before adding copies, so the copies are not copied again
    const { folders, diagrams } = childrenOf(p, f.id);
    for (const d of diagrams) duplicateDiagram(p, d.id, nf.id, d.name);
    for (const sub of folders) copyInto(sub, nf.id, sub.name);
    return nf;
  };
  const out = copyInto(src, src.parentId, src.name + ' (copy)');
  touch(p);
  return out;
}

export function deleteDiagram(p: Project, id: string): boolean {
  const gone = p.diagrams.filter(d => d.id === id);
  if (!gone.length) return false;
  p.diagrams = p.diagrams.filter(d => d.id !== id);
  dropShownOnlyBy(p, gone); collectGarbage(p); touch(p);
  return true;
}

/** a deleted diagram takes the elements along that only it showed (removing one box keeps its element) */
function dropShownOnlyBy(p: Project, gone: Diagram[]): void {
  const shownBy = (ds: Diagram[]) => new Set(ds.flatMap(d => [...d.nodes.map(n => n.elementId), ...d.participants.filter(x => x.kind === 'element').map(x => x.ref!)]));
  const was = shownBy(gone), still = shownBy(p.diagrams);
  const drop = new Set([...was].filter(id => !still.has(id)));
  if (!drop.size) return;
  p.elements = p.elements.filter(e => !drop.has(e.id));
  p.relations = p.relations.filter(r => !drop.has(r.from) && !drop.has(r.to));
}

/** deletes a folder with every folder and diagram inside it */
export function deleteFolder(p: Project, id: string): boolean {
  if (!p.folders.some(f => f.id === id)) return false;
  const all = folderAndDescendants(p, id);
  p.folders = p.folders.filter(f => !all.has(f.id));
  const gone = p.diagrams.filter(d => d.folderId && all.has(d.folderId));
  p.diagrams = p.diagrams.filter(d => !gone.includes(d));
  dropShownOnlyBy(p, gone); collectGarbage(p); touch(p);
  return true;
}

/** a diagram's type can change while it holds nothing that belongs to its type (notes and groups fit every type) */
export const canChangeType = (d: Diagram): boolean =>
  !d.nodes.length && !d.edges.length && !d.tree?.branches.length && !d.tree?.objects.length && !d.messages.length && !d.frames.length;

export function setDiagramType(p: Project, id: string, type: DiagramType): boolean {
  const d = p.diagrams.find(x => x.id === id);
  if (!d || d.type === type || !canChangeType(d)) return false;
  d.type = type; d.updated = Date.now(); touch(p);
  return true;
}

/** a whole project copied under a new id (projects never share elements, so the rest can stay) */
export function duplicateProject(p: Project): Project {
  const copy: Project = JSON.parse(JSON.stringify(p));
  copy.id = uid();
  copy.name = p.name + ' (copy)';
  copy.created = copy.updated = Date.now();
  for (const d of copy.diagrams) delete d.sample;
  return copy;
}

/** the light outline the sidebar shows for projects that are not open */
export interface Outline { folders: Folder[]; diagrams: { id: string; name: string; type: DiagramType; folderId: string | null }[] }
export const outlineOf = (p: Project): Outline => ({
  folders: p.folders.map(f => ({ ...f })),
  diagrams: p.diagrams.map(d => ({ id: d.id, name: d.name, type: d.type, folderId: d.folderId })),
});
