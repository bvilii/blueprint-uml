import { blankDiagram } from './convert';
import { sanitizeProject } from './sanitize';
import { legacyDocFromJson, looksLikeLegacyDiagram } from './legacy';
import type { Doc } from '../core/doc';
import { ARCH_RELATIONS, FILE_FORMAT, SCHEMA_VERSION, isArchKind, type Diagram, type Project, type ProjectFile } from './types';

export const APP_VERSION = '0.3.0';

export class FileFormatError extends Error {}
export const OLD_THREADS = 'This file uses the old thread diagram format, which is no longer supported.';

/**
 * Migration steps: MIGRATIONS[n] turns a file of schema version n into version n + 1.
 * Each step gets the raw parsed JSON and returns it upgraded; they run in order on open.
 * (Version 1 is the first version, so there is nothing to migrate yet.)
 */
export const MIGRATIONS: Record<number, (file: any) => any> = {
  // 10 → 11 replaces thread diagrams with the branching tree; a file with an old thread diagram is not read
  10: file => {
    const old = (file.project?.diagrams || []).some((d: any) => d && (d.type === 'threads' && ((d.lanes || []).length || (d.tgroups || []).length || (d.nodes || []).length)
      || (d.lanes || []).length || (d.tgroups || []).length || (d.nodes || []).some((n: any) => n && n.role)));
    if (old) throw new FileFormatError(OLD_THREADS);
    return file;
  },
  // 1 → 2 adds architecture elements and arrows; nothing in a version 1 file changes
  1: file => file,
  // 2 → 3 adds thread types, lanes and thread arrows; diagrams get an empty list of arrows
  // 8 → 9 adds spawn details, collapsed groups, summaries, "start here", scenarios and lane order; nothing in a version 8 file changes
  8: file => file,
  // 9 → 10 keeps elements no diagram shows, and adds element packages; nothing in a version 9 file changes
  9: file => file,
  // 7 → 8 adds callback hand-offs; nothing in a version 7 file changes
  7: file => file,
  // 6 → 7 adds links on more kinds of box; nothing in a version 6 file changes
  6: file => file,
  // 5 → 6 adds architecture kinds, icons and protocol / port; nothing in a version 5 file changes
  5: file => file,
  // 4 → 5 adds thread groups; existing diagrams simply have none
  4: file => ({ ...file, project: { ...file.project, diagrams: (file.project?.diagrams || []).map((d: any) => ({ ...d, tgroups: Array.isArray(d.tgroups) ? d.tgroups : [] })) } }),
  // 3 → 4 adds sequence and state diagrams
  3: file => ({ ...file, project: { ...file.project, diagrams: (file.project?.diagrams || []).map((d: any) => ({ ...d, participants: d.participants || [], messages: Array.isArray(d.messages) ? d.messages : [], states: d.states || [] })) } }),
  2: file => ({ ...file, project: { ...file.project, diagrams: (file.project?.diagrams || []).map((d: any) => ({ ...d, lanes: Array.isArray(d.lanes) ? d.lanes : [], links: Array.isArray(d.links) ? d.links : [] })) } }),
};

export type Opened = { kind: 'project'; project: Project } | { kind: 'legacy'; doc: Doc };

/** Reads a .blueprint.json project file, or a diagram exported by the old single-file version. */
export function parseOpenedFile(text: string, fileName = 'diagram'): Opened {
  let data: any;
  try { data = JSON.parse(text); } catch { throw new FileFormatError('This file is not valid JSON.'); }
  if (data && data.format === FILE_FORMAT) return { kind: 'project', project: readProjectFile(data) };
  if (looksLikeLegacyDiagram(data)) return { kind: 'legacy', doc: legacyDocFromJson(data, fileName.replace(/(\.blueprint)?\.json$/i, '')) };
  throw new FileFormatError('This is not a Blueprint project or diagram file.');
}

/** `target` is the current format; tests pass a higher one to exercise migration steps. */
export function readProjectFile(data: any, target = SCHEMA_VERSION): Project {
  let v = Number(data.schemaVersion);
  if (!Number.isInteger(v) || v < 1) throw new FileFormatError('The file has no valid schema version.');
  if (v > target) throw new FileFormatError(`This file was made by a newer version of Blueprint UML (format ${v}). Open it with the latest blueprint.html.`);
  while (v < target) {
    const step = MIGRATIONS[v];
    if (!step) throw new FileFormatError(`No migration from format ${v}.`);
    data = step(data); v++;
    data.schemaVersion = v;
  }
  return normalizeProject(data.project);
}

/** Fills in anything missing, so a hand-edited or partial file still opens. */
export function normalizeProject(p: any): Project {
  if (!p || typeof p !== 'object' || typeof p.id !== 'string') throw new FileFormatError('The file has no project in it.');
  const arr = (x: unknown) => (Array.isArray(x) ? x : []);
  const project: Project = {
    id: p.id, name: typeof p.name === 'string' && p.name ? p.name : 'Untitled project',
    created: Number(p.created) || Date.now(), updated: Number(p.updated) || Date.now(),
    folders: arr(p.folders), elements: arr(p.elements), relations: arr(p.relations), threads: arr(p.threads),
    diagrams: arr(p.diagrams).map((d: any): Diagram => {
      const base = blankDiagram(String(d.id), String(d.name || 'Untitled diagram'));
      return {
        ...base, ...d,
        settings: { routing: d.settings?.routing === 'straight' ? 'straight' : 'ortho', showGroups: d.settings?.showGroups !== false },
        nodes: arr(d.nodes), notes: arr(d.notes), edges: arr(d.edges), noteLinks: arr(d.noteLinks), groups: arr(d.groups),
        lanes: arr(d.lanes), messages: arr(d.messages), frames: arr(d.frames),
      };
    }),
  };
  project.elements.forEach(e => { e.attrs = arr(e.attrs); e.methods = arr(e.methods); });
  return sanitizeProject(project);
}

/**
 * Files are written in the oldest format that can hold them, so older copies of blueprint.html can
 * still open projects that use nothing new, and refuse (with a clear message) the ones that do.
 */
export function neededSchemaVersion(p: Project): number {
  const arch = p.elements.some(e => isArchKind(e.kind)) || p.relations.some(r => (ARCH_RELATIONS as string[]).includes(r.type));
  const threads = p.threads.length > 0 || p.diagrams.some(d => d.lanes.length || d.links.length || d.nodes.some(n => n.role));
  const seq = p.diagrams.some(d => d.participants.length || d.messages.length || d.states.length);
  const arch6 = p.elements.some(e => e.kind === 'system' || e.kind === 'queue' || e.icon) || p.relations.some(r => r.protocol || r.port);
  const links7 = p.diagrams.some(d => [...d.notes, ...d.lanes, ...d.states, ...d.tgroups, ...d.participants].some((x: { linkTo?: string | null }) => x.linkTo));
  const cb8 = p.diagrams.some(d => d.links.some(l => l.type === 'callback') || d.nodes.some(n => n.via));
  const v9 = p.diagrams.some(d => d.summary || d.startHere || d.scenarios?.length || d.laneOrder || d.tgroups.some(t => t.collapsed) || d.links.some(l => l.how || l.executor));
  const placed = new Set([...p.diagrams.flatMap(d => d.nodes.map(n => n.elementId)), ...p.diagrams.flatMap(d => d.participants.filter(x => x.kind === 'element').map(x => x.ref))]);
  const v10 = p.elements.some(e => e.package || !placed.has(e.id)) || p.relations.some(r => !p.diagrams.some(d => d.edges.some(e => e.relationId === r.id)));
  if (p.diagrams.some(d => d.tree && (d.tree.branches.length || d.tree.objects.length))) return 11;
  return v10 ? 10 : v9 ? 9 : cb8 ? 8 : links7 ? 7 : arch6 ? 6 : p.diagrams.some(d => d.tgroups.length) ? 5 : seq ? 4 : threads ? 3 : arch ? 2 : 1;
}

export function toProjectFile(project: Project): ProjectFile {
  return { format: FILE_FORMAT, schemaVersion: neededSchemaVersion(project), savedAt: new Date().toISOString(), app: APP_VERSION, project };
}

export const serializeProject = (project: Project): string => JSON.stringify(toProjectFile(project), null, 2);
