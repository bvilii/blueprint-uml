import { describe, expect, it } from 'vitest';
import type { Doc } from '../../src/core/doc';
import { liveSteps, refExists, stepFocus } from '../../src/core/scenario';
import { toDoc } from '../../src/model/convert';
import { parseOpenedFile, serializeProject } from '../../src/model/migrate';
import type { Project } from '../../src/model/types';
import { useFakeMeasure } from './helpers';
import { threadExamplesProject, threadTreeDocs } from './threadExamples';

/* Help for a first-time reader: scenarios, summaries, Start here. */

useFakeMeasure();
const reopen = (p: Project) => { const o = parseOpenedFile(serializeProject(p)); if (o.kind !== 'project') throw new Error(); return o.project; };
/** the server tree, with its scenario that walks a message from Anna to Béla */
const server = (): Doc => threadTreeDocs()[0];

describe('scenarios', () => {
  it('a call shows its thread and its object\'s frame; a line keeps both ends', () => {
    const d = server();
    const c = stepFocus(d, 'c-send');
    expect([...c.hl]).toEqual(['c-send']);
    for (const id of ['c-send', 'b-ra', 'o-bela', 'o-anna']) expect(c.focus.has(id)).toBe(true);
    const l = stepFocus(d, 'l-q');
    for (const id of ['c-send', 'c-take', 'b-wb', 'b-ra']) expect(l.focus.has(id)).toBe(true);
  });
  it('steps whose item was removed are skipped, not shown broken', () => {
    const d = server();
    d.tree!.lines = d.tree!.lines.filter(l => l.id !== 'l-q');
    expect(refExists(d, 'l-q')).toBe(false);
    expect(liveSteps(d, d.scenarios![0]).map(s => s.ref)).toEqual(['c-arl', 'c-send', 'c-take']);
  });
  it('scenarios, summaries and Start here survive saving and opening', () => {
    const p = threadExamplesProject();
    const q = reopen(p);
    const d = toDoc(q, q.diagrams.find(x => x.id === 'chat-threads')!);
    expect(d.summary).toBe(server().summary);
    expect(JSON.parse(serializeProject(p)).schemaVersion).toBe(11);
  });
});

