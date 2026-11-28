import { blankDiagram } from './convert';
import { sanitizeProject } from './sanitize';
import { legacyDocFromJson, looksLikeLegacyDiagram } from './legacy';
import type { Doc } from '../core/doc';
import { FILE_FORMAT, SCHEMA_VERSION, type Diagram, type Project, type ProjectFile } from './types';

export const APP_VERSION = '0.1.0';

export class FileFormatError extends Error {}

/**
 * Migration steps: MIGRATIONS[n] turns a file of schema version n into version n + 1.
 * Each step gets the raw parsed JSON and returns it upgraded; they run in order on open.
 * (Version 1 is the first version, so there is nothing to migrate yet.)
 */
export const MIGRATIONS: Record<number, (file: any) => any> = {};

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

export function toProjectFile(project: Project): ProjectFile {
  return { format: FILE_FORMAT, schemaVersion: SCHEMA_VERSION, savedAt: new Date().toISOString(), app: APP_VERSION, project };
}

export const serializeProject = (project: Project): string => JSON.stringify(toProjectFile(project), null, 2);
