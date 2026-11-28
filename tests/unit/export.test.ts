import { beforeAll, describe, expect, it } from 'vitest';
import { computeGeom } from '../../src/core/geometry';
import { computeEnds, edgePoints } from '../../src/core/routing';
import { renderWorld } from '../../src/core/render';
import { toMermaid, toPlantUml } from '../../src/export/text';
import { legacyDocFromJson } from '../../src/model/legacy';
import { readFixture, useFakeMeasure } from './helpers';

beforeAll(useFakeMeasure);

describe('text exports of your server diagram', () => {
  const doc = legacyDocFromJson(JSON.parse(readFixture('server.json')));

  it('Mermaid: a class diagram with namespaces for groups and every relationship', () => {
    const m = toMermaid(doc, computeGeom(doc));
    expect(m.startsWith('classDiagram')).toBe(true);
    expect(m).toMatch(/namespace \w+ \{/);
    const lines = m.split('\n').filter(l => /(-->|\.\.>|<\|--|<\|\.\.|\*--|o--|--)\s/.test(l));
    expect(lines.length).toBe(doc.edges.filter(e => e.type !== 'note').length);
  });

  it('PlantUML: packages for groups, notes and links to them', () => {
    const p = toPlantUml(doc, computeGeom(doc));
    expect(p.startsWith('@startuml')).toBe(true);
    expect(p.trim().endsWith('@enduml')).toBe(true);
    expect(p).toMatch(/package "[^"]+" as G1 \{/);
    expect((p.match(/^note as N\d+/gm) || []).length).toBe(doc.nodes.filter(n => n.kind === 'note').length);
  });
});

describe('drawing your client diagram', () => {
  const doc = legacyDocFromJson(JSON.parse(readFixture('Client.json')));

  it('routes every line, and locked ends stay on the side they were locked to', () => {
    const geom = computeGeom(doc), ends = computeEnds(doc, geom);
    for (const e of doc.edges) {
      const pts = edgePoints(doc, geom, ends, e);
      expect(pts, e.id).not.toBeNull();
      if (!e.fromAnchor) continue;
      const g = geom.get(e.from)!, [x, y] = pts![0];
      const onSide = { top: Math.abs(y - g.y), bottom: Math.abs(y - g.y - g.h), left: Math.abs(x - g.x), right: Math.abs(x - g.x - g.w) }[e.fromAnchor.side];
      expect(onSide).toBeLessThan(0.01);
    }
  });

  it('draws every node, line and group exactly once', () => {
    const svg = renderWorld({ doc, geom: computeGeom(doc), interactive: false });
    expect(svg.match(/data-node="/g)).toHaveLength(doc.nodes.length);
    expect(svg.match(/data-edge="/g)).toHaveLength(doc.edges.length);
    expect(svg.match(/data-group="/g)).toHaveLength(doc.groups.length);
  });
});
