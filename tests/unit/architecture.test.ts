import { beforeAll, describe, expect, it } from 'vitest';
import type { Doc, RNode } from '../../src/core/doc';
import { computeGeom, nodeGeom } from '../../src/core/geometry';
import { renderWorld } from '../../src/core/render';
import { toMermaidFlow } from '../../src/export/text';
import { blankProject, fromDoc, toDoc } from '../../src/model/convert';
import { FileFormatError, parseOpenedFile, readProjectFile, serializeProject } from '../../src/model/migrate';
import { canChangeType, newDiagram } from '../../src/model/tree';
import { useFakeMeasure } from './helpers';

useFakeMeasure();   // some suites compute at collection time
beforeAll(useFakeMeasure);

/** a small deployment: a user, a server in a VM group inside a network group, its database, and a mail provider */
function deployment(): Doc {
  const n = (id: string, kind: RNode['kind'], name: string, tech = '', description = '', x = 0, y = 0): RNode => ({ id, kind, name, tech, description, x, y });
  return {
    id: 'd1', name: 'Deployment', type: 'architecture', routing: 'ortho', view: null, updated: 1,
    nodes: [
      n('user', 'person', 'Chat user', 'Swing'),
      n('srv', 'container', 'Chat server', 'Java 21', 'Routes messages\nbetween clients', 300, 300),
      n('db', 'database', 'Users DB', 'PostgreSQL 16', '', 600, 300),
      n('auth', 'component', 'AuthService', 'Java', '', 300, 500),
      n('mail', 'external', 'Mail provider', 'SMTP', '', 900, 500),
      n('vm', 'machine', 'Oracle VM', 'Ubuntu 24.04', '', 900, 0),
      { id: 'note', kind: 'note', text: 'Ports are fixed', x: 0, y: 700, w: 160 },
    ],
    edges: [
      { id: 'e1', type: 'flow', from: 'user', to: 'srv', label: 'TCP socket', fromMult: '', toMult: '' },
      { id: 'e2', type: 'flow', from: 'srv', to: 'db', label: 'JDBC', fromMult: '', toMult: '' },
      { id: 'e3', type: 'async', from: 'auth', to: 'mail', label: 'sends "welcome" <mail>', fromMult: '', toMult: '' },
      { id: 'e4', type: 'note', from: 'note', to: 'srv', label: '', fromMult: '', toMult: '' },
    ],
    groups: [
      { id: 'net', label: 'Docker network', color: 'teal', x: 250, y: 250, w: 700, h: 400 },
      { id: 'vmg', label: 'Oracle VM', color: 'amber', x: 270, y: 270, w: 300, h: 160 },
    ],
  };
}

describe('architecture model', () => {
  it('keeps every kind, technology, description and arrow through a project file', () => {
    const p = blankProject('Chat');
    fromDoc(p, deployment());
    p.diagrams[0].type = 'architecture';
    expect(p.elements.map(e => e.kind).sort()).toEqual(['component', 'container', 'database', 'external', 'machine', 'person']);
    expect(p.elements.find(e => e.name === 'Chat server')).toMatchObject({ tech: 'Java 21', description: 'Routes messages\nbetween clients', attrs: [], methods: [] });
    expect(p.relations.map(r => r.type).sort()).toEqual(['async', 'flow', 'flow']);
    const text = serializeProject(p);
    expect(JSON.parse(text).schemaVersion).toBe(2);   // older versions of the app cannot hold these, so they must refuse the file
    const opened = parseOpenedFile(text);
    if (opened.kind !== 'project') throw new Error('not a project');
    const back = toDoc(opened.project, opened.project.diagrams[0]);
    const strip = (d: Doc) => ({ ...d, updated: 0 });
    expect(strip(back)).toEqual(strip({ ...toDoc(p, p.diagrams[0]) }));
    expect(back.nodes.find(x => x.id === 'srv')).toMatchObject({ kind: 'container', tech: 'Java 21' });
  });

  it('a class-only project is still written as format 1, and format 1 files open', () => {
    const p = blankProject('Old');
    fromDoc(p, { id: 'c', name: 'C', nodes: [{ id: 'a', kind: 'class', name: 'A', attrs: [], methods: [], x: 0, y: 0 }], edges: [], groups: [], routing: 'ortho' });
    const raw = JSON.parse(serializeProject(p));
    expect(raw.schemaVersion).toBe(1);
    expect(readProjectFile(raw).elements[0].name).toBe('A');
    expect(() => readProjectFile({ ...raw, schemaVersion: 10 })).toThrow(FileFormatError);
  });

  it('unknown kinds and arrow types from a file fall back to safe ones; text stays text', () => {
    const p = blankProject('x');
    fromDoc(p, deployment());
    const raw = JSON.parse(serializeProject(p));
    raw.project.elements[0].kind = 'spaceship';
    raw.project.elements[1].tech = { evil: true };
    raw.project.relations[0].type = 'teleport';
    const q = readProjectFile(raw);
    expect(q.elements[0].kind).toBe('class');
    expect(typeof q.elements[1].tech).toBe('string');
    expect(q.relations[0].type).toBe('assoc');
  });

  it('a diagram with architecture boxes cannot change its type', () => {
    const p = blankProject('x');
    const d = newDiagram(p, 'architecture', null);
    expect(canChangeType(d)).toBe(true);
    fromDoc(p, { ...deployment(), id: d.id });
    expect(canChangeType(p.diagrams.find(x => x.id === d.id)!)).toBe(false);
  });
});

describe('architecture shapes', () => {
  it('grow with the description and the name, and the machine makes room for its depth', () => {
    const base: RNode = { id: 'a', kind: 'container', name: 'Server', tech: 'Java', description: '', x: 0, y: 0 };
    const plain = nodeGeom(base);
    const described = nodeGeom({ ...base, description: 'A long description that certainly needs more than one line to fit in the box' });
    expect(described.arch!.desc.length).toBeGreaterThan(1);
    expect(described.h).toBeGreaterThan(plain.h);
    expect(nodeGeom({ ...base, name: 'A very long container name that is wider than the box' }).w).toBeGreaterThan(plain.w);
    expect(nodeGeom({ ...base, kind: 'machine' }).w).toBeGreaterThanOrEqual(plain.w);
    expect(plain.arch!.kindLine).toBe('container · Java');
  });

  it('each kind has its own shape, and every text is escaped', () => {
    const d = deployment();
    d.nodes[1].tech = '<script>alert(1)</script>';
    const svg = renderWorld({ doc: d, geom: computeGeom(d), interactive: false });
    const node = (id: string) => svg.slice(svg.indexOf(`data-node="${id}"`), svg.indexOf('</g>', svg.indexOf(`data-node="${id}"`)));
    expect(node('db')).toMatch(/<path class="ak-shape" d="M0,9 V\d+ A/);        // a cylinder
    expect(node('db')).toContain('<ellipse class="ak-shape"');
    expect(node('user')).toContain('<circle class="ak-shape"');                  // the head
    expect(node('vm')).toContain('class="ak-face"');                             // a box in 3D
    expect(node('auth')).toContain('class="ak-glyph"');                          // the UML component symbol
    expect(node('srv')).toContain('rx="3"');
    expect(node('mail')).toContain('rx="8"');
    expect(svg).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(svg).not.toContain('<script>');
    expect(svg).toMatch(/class="ed-line dash"/);                                 // the async arrow
  });
});

describe('Mermaid flowchart export', () => {
  const d = deployment();
  const m = toMermaidFlow(d, computeGeom(d));

  it('draws each kind with its own shape and the technology', () => {
    expect(m.startsWith('flowchart LR')).toBe(true);
    expect(m).toContain('Chat_user(["Chat user<br/>[person: Swing]"])');
    expect(m).toContain('Chat_server("Chat server<br/>[container: Java 21]<br/>Routes messages<br/>between clients")');
    expect(m).toContain('Users_DB[("Users DB<br/>[database: PostgreSQL 16]")]');
    expect(m).toContain('AuthService["AuthService<br/>[component: Java]"]');
    expect(m).toContain('Mail_provider[["Mail provider<br/>[external: SMTP]"]]');
    expect(m).toContain('Oracle_VM{{"Oracle VM<br/>[node: Ubuntu 24.04]"}}');
  });

  it('nests groups as subgraphs and keeps arrows, labels and dashes', () => {
    const lines = m.split('\n');
    const at = (s: string) => lines.findIndex(l => l.includes(s));
    expect(at('subgraph G1["Docker network"]')).toBeLessThan(at('subgraph G2["Oracle VM"]'));
    expect(lines[at('subgraph G2')]).toMatch(/^ {4}subgraph/);        // inside the network
    expect(lines[at('Chat_server(')]).toMatch(/^ {6}Chat_server/);    // inside the VM
    expect(m).toContain('Chat_user -->|"TCP socket"| Chat_server');
    expect(m).toContain('AuthService -.->|"sends #quot;welcome#quot; #lt;mail#gt;"| Mail_provider');
    expect(m).not.toMatch(/note/i);
    expect(m).toContain('classDef database fill:#E4F3EB,stroke:#12805A,color:#171E2C');
    expect(m).toContain('class Users_DB database');
  });

  it('never produces an id Mermaid would misread', () => {
    const e = deployment();
    e.nodes[0].name = 'end'; e.nodes[2].name = '3rd party'; e.nodes[3].name = 'end';
    const out = toMermaidFlow(e, computeGeom(e));
    expect(out).toContain('n_end(["end<br/>');
    expect(out).toContain('n_end_2["end<br/>');
    expect(out).toContain('n_3rd_party[(');
    expect(out).not.toMatch(/^\s*end\(/m);
  });
});

describe('the chat app deployment (generic kinds, icons, protocol and port)', () => {
  it('keeps icons, technologies, protocols and ports through a file (format 6), and shows them', async () => {
    const { threadExamplesProject, deploymentDoc } = await import('./threadExamples');
    const p = threadExamplesProject();
    const raw = JSON.parse(serializeProject(p));
    expect(raw.schemaVersion).toBe(9);   // the example project also has scenarios and summaries (format 9)
    const fw = raw.project.elements.find((e: any) => e.name === 'Oracle Security List');
    expect(fw).toMatchObject({ kind: 'machine', icon: 'firewall', tech: 'firewall · ingress TCP 9099' });
    expect(raw.project.relations.find((r: any) => r.label === 'connects')).toMatchObject({ protocol: 'TLS 1.3', port: 'TCP 9099' });
    const o = parseOpenedFile(JSON.stringify(raw)); if (o.kind !== 'project') throw new Error();
    const d = toDoc(o.project, o.project.diagrams.find(x => x.id === 'deployment')!);
    const svg = renderWorld({ doc: d, geom: computeGeom(d), interactive: false });
    expect((svg.match(/class="ak-icon"/g) || []).length).toBe(3);
    expect(svg).toContain('connects (TLS 1.3 · TCP 9099)');
    expect(svg).toContain('forwards (TCP 9099)');
    const m = toMermaidFlow(deploymentDoc(), computeGeom(deploymentDoc()));
    expect(m).toContain('Oracle_Security_List{{"Oracle Security List<br/>[node: firewall · ingress TCP 9099]"}}');
    expect(m).toContain('Swing_client -->|"connects (TLS 1.3 · TCP 9099)"| Oracle_Security_List');
    expect(m).toContain('subgraph G1["Oracle VM · Ubuntu 24.04"]');
    expect(m).toMatch(/subgraph G2\["Docker network · yapper-net"\]\n\s+yapper_server/);
  });

  it('a software system and a queue have their own shapes; unknown icons from a file are dropped', () => {
    const d: Doc = { id: 'x', name: 'x', type: 'architecture', routing: 'ortho', groups: [], edges: [], nodes: [
      { id: 'a', kind: 'system', name: 'Yapper', tech: '', description: '', x: 0, y: 0 },
      { id: 'b', kind: 'queue', name: 'events', tech: 'Kafka', description: '', x: 400, y: 0 },
    ] };
    const svg = renderWorld({ doc: d, geom: computeGeom(d), interactive: false });
    expect(svg).toContain('class="nd k-system"');
    expect(svg).toMatch(/k-queue[\s\S]*A14,/);
    const p = blankProject('x'); fromDoc(p, d);
    const raw = JSON.parse(serializeProject(p)); raw.project.elements[0].icon = '<script>';
    expect(readProjectFile(raw).elements[0].icon).toBeNull();
  });
});
