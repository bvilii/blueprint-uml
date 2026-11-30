import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { fromDoc, toDoc } from '../../src/model/convert';
import { parseOpenedFile, readProjectFile, serializeProject } from '../../src/model/migrate';
import type { Project } from '../../src/model/types';
import { useFakeMeasure } from './helpers';
import { threadExamplesProject } from './threadExamples';

/* The chat app example project. */

useFakeMeasure();
const FIXTURE = join(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'threads', 'chat-app.blueprint.json');
const reopen = (p: Project) => { const o = parseOpenedFile(serializeProject(p)); if (o.kind !== 'project') throw new Error(); return o.project; };

describe('the chat app example', () => {
  const p = threadExamplesProject();

  it('stores each thread type and class once, and opens to the same trees', () => {
    expect(p.threads.map(t => t.name).sort()).toEqual(['EDT', 'Main', 'Reader', 'Writer']);
    const q = reopen(p);
    for (const id of ['chat-threads', 'client-threads']) {
      expect(toDoc(q, q.diagrams.find(x => x.id === id)!)).toEqual(toDoc(p, p.diagrams.find(x => x.id === id)!));
    }
  });

  it('renaming a class shows in the tree, and the class diagram gets thread tags', () => {
    const q = reopen(p);
    q.elements.find(e => e.id === 'e-ClientHandler')!.name = 'ConnectionHandler';
    const d = toDoc(q, q.diagrams.find(x => x.id === 'chat-threads')!);
    expect(d.tree!.objects.filter(o => o.cls === 'ConnectionHandler').map(o => o.name)).toEqual(['Béla', 'Anna']);
    const k = toDoc(q, q.diagrams.find(x => x.id === 'classes')!);
    expect(k.nodes[0].tags!.map(t => t.name).sort()).toEqual(['Reader', 'Writer']);
  });

  it('both Reader branches are one thread type; renaming it shows on both', () => {
    const q = reopen(p);
    const d = toDoc(q, q.diagrams.find(x => x.id === 'chat-threads')!);
    const [rb, ra] = ['b-rb', 'b-ra'].map(id => d.tree!.branches.find(b => b.id === id)!);
    expect(rb.threadId).toBe(ra.threadId);
    q.threads.find(x => x.id === rb.threadId)!.name = 'Client reader';
    const again = toDoc(q, q.diagrams.find(x => x.id === 'chat-threads')!);
    expect(again.tree!.branches.filter(b => b.name === 'Client reader').map(b => b.id)).toEqual(['b-rb', 'b-ra']);
    fromDoc(q, again);
    expect(q.threads.filter(x => x.name === 'Client reader')).toHaveLength(1);
  });

  it('the example file in tests/fixtures is up to date', () => {
    const text = serializeProject(p).replace(/"savedAt": "[^"]+"/, '"savedAt": "2026-01-01T00:00:00.000Z"');
    if (process.env.WRITE_FIXTURES) { mkdirSync(dirname(FIXTURE), { recursive: true }); writeFileSync(FIXTURE, text); }
    const saved = JSON.parse(readFileSync(FIXTURE, 'utf8'));
    expect(readProjectFile(saved)).toEqual(readProjectFile(JSON.parse(text)));
  });
});

