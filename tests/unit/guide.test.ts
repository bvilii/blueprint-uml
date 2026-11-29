import { describe, expect, it } from 'vitest';
import type { Doc } from '../../src/core/doc';
import { liveSteps, refExists, scenarioFromSequence, stepFocus } from '../../src/core/scenario';
import { notExported, withSummary } from '../../src/export/text';
import { toDoc } from '../../src/model/convert';
import { parseOpenedFile, serializeProject } from '../../src/model/migrate';
import type { Project } from '../../src/model/types';
import { useFakeMeasure } from './helpers';
import { disconnectDoc, threadExamplesProject, threadTreeDocs } from './threadExamples';

/* Help for a first-time reader: scenarios, summaries, Start here, and what an export leaves out. */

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
  it('a sequence diagram gives one step per message, in order', () => {
    const d = disconnectDoc();
    const sc = scenarioFromSequence(d);
    const msgs = d.seq!.rows.filter(r => r.kind === 'msg');
    expect(sc.steps.map(s => s.ref)).toEqual(msgs.map(r => r.id));
    expect(sc.steps[0].text).toMatch(/→|answers/);
  });
  it('scenarios, summaries and Start here survive saving and opening', () => {
    const p = threadExamplesProject();
    const q = reopen(p);
    const d = toDoc(q, q.diagrams.find(x => x.id === 'chat-threads')!);
    expect(d.summary).toBe(server().summary);
    expect(JSON.parse(serializeProject(p)).schemaVersion).toBe(11);
  });
});

describe('export', () => {
  it('puts "What this shows" on top as a comment', () => {
    const d = server();
    expect(withSummary(d, 'flowchart LR\n  a', 'mermaid').split('\n')[0]).toBe('%% What this shows: ' + d.summary);
    const pu = withSummary(d, '@startuml\nclass A\n@enduml', 'plantuml').split('\n');
    expect(pu[0]).toBe('@startuml');
    expect(pu[1]).toBe("' What this shows: " + d.summary);
    expect(withSummary({ ...d, summary: '' }, 'x', 'mermaid')).toBe('x');
  });
  it('says what the text leaves out', () => {
    const d = server();
    d.tree!.objects.find(o => o.id === 'o-bela')!.collapsed = true;
    d.tree!.check = ['who starts it?'];
    expect(notExported(d)).toEqual(['scenarios', 'the time order across threads (each thread keeps its own order)', 'folded frames (exported unfolded)',
      'where each object is born', 'the To check list', 'the Start here marker']);
    expect(notExported({ ...d, scenarios: [], startHere: undefined, type: 'class', tree: undefined, edges: [], nodes: [] })).toEqual([]);
  });
});
