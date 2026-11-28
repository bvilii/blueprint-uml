import { deflateRawSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { computeGeom } from '../../src/core/geometry';
import { renderWorld } from '../../src/core/render';
import type { Doc } from '../../src/core/doc';
import { toDoc } from '../../src/model/convert';
import { toMermaidFlow } from '../../src/export/text';
import { parseOpenedFile } from '../../src/model/migrate';
import { SAFE_ID } from '../../src/model/sanitize';
import { ZipLimitError, unzipJava, type ZipLimits } from '../../src/java/zip';
import { useFakeMeasure } from './helpers';

beforeAll(useFakeMeasure);

const evil = (name: string) => readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'malicious', name), 'utf8');

/** the markup may hold no element or attribute that can run code; the payload text itself must survive, escaped */
function expectInert(svg: string): void {
  expect(svg).not.toMatch(/<\s*(script|img|iframe|object|embed|foreignObject|svg|a)\b/i);
  expect(svg).not.toMatch(/<[^>]*\son[a-z]+\s*=/i);
  expect(svg).not.toMatch(/javascript:/i);
  expect(svg).toContain('&lt;script&gt;');
}

function expectSafeDoc(d: Doc): void {
  const ids = [d.id, ...d.nodes.map(n => n.id), ...d.edges.flatMap(e => [e.id, e.from, e.to]), ...d.groups.map(g => g.id)];
  for (const id of ids) expect(id).toMatch(SAFE_ID);
  for (const n of d.nodes) {
    expect(['class', 'interface', 'abstract', 'enum', 'record', 'note', 'component', 'container', 'database', 'external', 'person', 'machine']).toContain(n.kind);
    expect(Number.isFinite(n.x) && Number.isFinite(n.y)).toBe(true);
    if (n.w != null) expect(Number.isFinite(n.w)).toBe(true);
    if (n.align != null) expect(['left', 'center', 'right', 'justify']).toContain(n.align);
  }
  for (const e of d.edges) {
    expect(['inherit', 'realize', 'assoc', 'directed', 'aggr', 'comp', 'dep', 'note', 'flow', 'async']).toContain(e.type);
    for (const a of [e.fromAnchor, e.toAnchor]) if (a) { expect(['top', 'bottom', 'left', 'right']).toContain(a.side); expect(Number.isFinite(a.t)).toBe(true); }
  }
  for (const g of d.groups) expect(['blue', 'green', 'amber', 'violet', 'gray', 'lemon', 'rose', 'teal']).toContain(g.color);
}

const renderAll = (d: Doc) => renderWorld({
  doc: d, geom: computeGeom(d), interactive: true, k: 1,
  selN: new Set(d.nodes.map(n => n.id)), selE: new Set(d.edges.map(e => e.id)), selG: new Set(d.groups.map(g => g.id)),
});

describe('a malicious old diagram (HTML and script in every field)', () => {
  const opened = parseOpenedFile(evil('diagram.json'), 'diagram.json');
  const d = opened.kind === 'legacy' ? opened.doc : null!;

  it('opens, keeps every box, line and group, and keeps the text as text', () => {
    expect(opened.kind).toBe('legacy');
    expect(d.nodes).toHaveLength(3);
    expect(d.edges).toHaveLength(3);
    expect(d.groups).toHaveLength(1);
    expect(d.nodes[0].name).toContain('<script>');
    expect(d.nodes[1].kind).toBe('class');   // an unknown kind keeps the box
  });
  it('gets clean ids, kinds, colours and numbers', () => expectSafeDoc(d));
  it('renders to inert markup, on screen and in the SVG export', () => {
    expectInert(renderAll(d));
    expectInert(renderWorld({ doc: d, geom: computeGeom(d), interactive: false }));
  });
});

describe('a malicious project file', () => {
  const opened = parseOpenedFile(evil('project.blueprint.json'), 'project.blueprint.json');
  const p = opened.kind === 'project' ? opened.project : null!;

  it('opens as a project with clean ids that still connect', () => {
    expect(opened.kind).toBe('project');
    for (const id of [p.id, ...p.folders.map(f => f.id), ...p.elements.map(e => e.id), ...p.relations.flatMap(r => [r.id, r.from, r.to]), ...p.diagrams.map(x => x.id)])
      expect(id).toMatch(SAFE_ID);
    expect(p.relations).toHaveLength(2);   // the class relation and the architecture arrow
    expect(p.diagrams[0].folderId).toBe(p.folders[0].id);
    expect(p.diagrams[0].noteLinks).toHaveLength(1);
  });
  it('its architecture diagram (technology, description, arrow label) renders to inert markup and a safe flowchart', () => {
    const d = toDoc(p, p.diagrams.find(x => x.type === 'architecture')!);
    expectSafeDoc(d);
    expect(d.nodes.map(n => n.kind)).toEqual(['container', 'class']);   // an unknown kind falls back
    expectInert(renderAll(d));
    const m = toMermaidFlow(d, computeGeom(d));
    expect(m).not.toMatch(/[<>]script|onerror="/);
    expect(m).toContain('#lt;script#gt;');
  });
  it('renders to inert markup', () => {
    const d = toDoc(p, p.diagrams[0]);
    expectSafeDoc(d);
    expect(d.nodes.filter(n => n.kind !== 'note')).toHaveLength(2);
    expectInert(renderAll(d));
  });
});

/* ---- zip bombs ---------------------------------------------------------------------------------- */

/** a minimal zip writer: deflated entries, optionally lying about their unpacked size */
function zip(entries: { name: string; data: Buffer; claim?: number }[]): Blob {
  const locals: Buffer[] = [], centrals: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name), body = deflateRawSync(e.data), size = e.claim ?? e.data.length;
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(8, 8);
    lh.writeUInt32LE(body.length, 18); lh.writeUInt32LE(size, 22); lh.writeUInt16LE(name.length, 26);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(8, 10);
    ch.writeUInt32LE(body.length, 20); ch.writeUInt32LE(size, 24); ch.writeUInt16LE(name.length, 28); ch.writeUInt32LE(offset, 42);
    locals.push(lh, name, body); centrals.push(ch, name);
    offset += 30 + name.length + body.length;
  }
  const cd = Buffer.concat(centrals), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return new Blob([...locals, cd, end]);
}
const SMALL: ZipLimits = { maxZipBytes: 1 << 20, maxEntries: 10, maxFileBytes: 64 << 10, maxTotalBytes: 128 << 10 };
const java = (name: string) => Buffer.from(`package a;\npublic class ${name} {}\n`);

describe('zip import limits', () => {
  it('reads an ordinary zip', async () => {
    const files = await unzipJava(zip([{ name: 'src/A.java', data: java('A') }, { name: 'README.md', data: Buffer.from('x') }]), SMALL);
    expect(files.map(f => f.path)).toEqual(['src/A.java']);
  });
  it('stops a file that unpacks to far more than it claims (a zip bomb)', async () => {
    const bomb = zip([{ name: 'Bomb.java', data: Buffer.alloc(8 << 20), claim: 100 }]);   // 8 MB of zeros, about 8 KB packed
    expect(bomb.size).toBeLessThan(64 << 10);
    await expect(unzipJava(bomb, SMALL)).rejects.toBeInstanceOf(ZipLimitError);
  });
  it('stops at the declared size before unpacking anything', async () => {
    await expect(unzipJava(zip([{ name: 'Big.java', data: java('Big'), claim: 1 << 30 }]), SMALL)).rejects.toThrow(/unpacks to more than/);
  });
  it('stops when all files together are too large', async () => {
    const many = Array.from({ length: 4 }, (_, i) => ({ name: `F${i}.java`, data: Buffer.alloc(60 << 10, 32) }));
    await expect(unzipJava(zip(many), SMALL)).rejects.toThrow(/of Java source/);
  });
  it('refuses archives that are too large or have too many entries', async () => {
    await expect(unzipJava(new Blob([new Uint8Array(SMALL.maxZipBytes + 1)]), SMALL)).rejects.toThrow(/larger than/);
    const lots = Array.from({ length: 11 }, (_, i) => ({ name: `F${i}.java`, data: java('F' + i) }));
    await expect(unzipJava(zip(lots), SMALL)).rejects.toThrow(/entries/);
  });
  it('the real limits leave plenty of room for real projects', async () => {
    const { ZIP_LIMITS } = await import('../../src/java/zip');
    expect(ZIP_LIMITS.maxFileBytes).toBeGreaterThanOrEqual(1 << 20);
    expect(ZIP_LIMITS.maxTotalBytes).toBeGreaterThanOrEqual(20 << 20);
  });
});
