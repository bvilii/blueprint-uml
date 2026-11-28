import { beforeAll, describe, expect, it } from 'vitest';
import { computeGeom } from '../../src/core/geometry';
import { renderWorld } from '../../src/core/render';
import { layoutSeq } from '../../src/core/sequence';
import { toMermaidSequence, toMermaidState } from '../../src/export/text';
import { toDoc } from '../../src/model/convert';
import { parseOpenedFile, serializeProject } from '../../src/model/migrate';
import { useFakeMeasure } from './helpers';
import { connectionStateDoc, disconnectDoc, threadExamplesProject } from './threadExamples';

useFakeMeasure();
beforeAll(useFakeMeasure);

describe('sequence diagrams', () => {
  const p = threadExamplesProject();

  it('are stored as participants and rows (format 4), and participants follow renames of their element or thread', () => {
    const raw = JSON.parse(serializeProject(p));
    expect(raw.schemaVersion).toBe(6);   // the example project also has a thread group and an architecture diagram with icons
    const o = parseOpenedFile(JSON.stringify(raw)); if (o.kind !== 'project') throw new Error();
    const q = o.project, d = q.diagrams.find(x => x.id === 'disconnect')!;
    expect(d.participants.map(x => x.kind)).toEqual(['thread', 'thread', 'element', 'element', 'external']);
    expect(d.messages.filter(r => r.kind === 'msg')).toHaveLength(20);
    q.elements.find(e => e.id === 'e-ClientHandler')!.name = 'ConnectionHandler';
    q.threads.find(t => t.id === 't-reader')!.name = 'socket reader';
    const doc = toDoc(q, d);
    expect(doc.seq!.participants.map(x => x.name)).toEqual(['socket reader', 'client writer', 'ConnectionHandler', 'ClientRegistry', 'the socket']);
    expect(doc.seq!.participants[0]).toMatchObject({ color: 'green', sub: 'virtual thread' });
  });

  it('lay out activations per branch, frames around what they hold, and draw it all', () => {
    const doc = disconnectDoc(), L = layoutSeq(doc);
    expect(L.cols.map(c => c.name)).toEqual(['client reader', 'client writer', 'ClientHandler', 'ClientRegistry', 'the socket']);
    expect(L.frames.map(f => f.frame).sort()).toEqual(['alt', 'opt', 'opt']);
    const alt = L.frames.find(f => f.frame === 'alt')!;
    expect(alt.elses).toHaveLength(1);
    for (const f of L.frames.filter(x => x.frame === 'opt')) { expect(f.y1).toBeGreaterThan(alt.y1); expect(f.y2).toBeLessThan(alt.y2); expect(f.x1).toBeGreaterThanOrEqual(alt.x1); }
    // ClientHandler is busy three times: once per disconnect() call (and briefly for each compareAndSet)
    const handler = L.acts.filter(a => a.pid === 'p-handler' && a.y2 - a.y1 > 20);
    expect(handler).toHaveLength(3);
    // no activation runs across the else line
    const elseY = alt.elses[0].y;
    for (const a of L.acts) expect(a.y1 < elseY && a.y2 > elseY + 1).toBe(false);
    const svg = renderWorld({ doc, geom: computeGeom(doc), interactive: false });
    expect(svg).toContain('>alt<');
    expect(svg).toContain('[the writer gets an IOException]');
    expect((svg.match(/class="sq-act/g) || []).length).toBe(L.acts.length);
    expect(svg).toContain('lc-green');
  });

  it('export as a Mermaid sequenceDiagram', () => {
    const m = toMermaidSequence(disconnectDoc());
    const lines = m.split('\n');
    expect(lines[0]).toBe('sequenceDiagram');
    expect(m).toContain('participant P1 as client reader');
    expect(m).toContain('participant P5 as the socket');
    expect(m).toContain('alt the reader gets null or an IOException');
    expect(m).toContain('else the writer gets an IOException');
    expect(m).toContain('P1->>+P3: finally → disconnect()');
    expect(m).toContain('P3-->>-P1:  ');
    expect(m).toContain('P5-)P1: readLine() → null / IOException');
    expect(m).toContain('P3->>P3: closed.compareAndSet(false, true) → false');
    expect(m).toContain('Note over P3: compareAndSet fails');
    expect(lines.filter(l => /^\s*(alt|opt|loop)\b/.test(l)).length).toBe(lines.filter(l => /^\s*end$/.test(l)).length);
  });
});

describe('state diagrams', () => {
  it('export as a Mermaid stateDiagram-v2', () => {
    const m = toMermaidState(connectionStateDoc());
    expect(m.split('\n')).toEqual([
      'stateDiagram-v2',
      '  [*] --> Connected: accepted',
      '  Connected --> Authenticated: login ok',
      '  Authenticated --> Connected: logout',
      '  Connected --> Disconnected: disconnect()',
      '  Authenticated --> Disconnected: disconnect()',
      '  Disconnected --> [*]',
    ]);
  });

  it('keep states and transitions through a project file', () => {
    const p = threadExamplesProject();
    const o = parseOpenedFile(serializeProject(p)); if (o.kind !== 'project') throw new Error();
    const d = o.project.diagrams.find(x => x.id === 'lifecycle')!;
    expect(d.states.map(s => s.name)).toEqual(['', 'Connected', 'Authenticated', 'Disconnected', '']);
    expect(d.links.map(l => l.type)).toEqual(Array(6).fill('transition'));
    const doc = toDoc(o.project, d);
    const svg = renderWorld({ doc, geom: computeGeom(doc), interactive: false });
    expect(svg).toContain('class="st-shape"');
    expect(svg).toContain('>login ok<');
  });
});
