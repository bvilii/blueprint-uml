import type { Doc, DocTree, REdge, RNode } from '../../src/core/doc';
import { blankProject, collectGarbage, fromDoc } from '../../src/model/convert';
import { chatClientTree, chatServerTree } from '../../src/core/threadSamples';
import type { GroupColor, Project } from '../../src/model/types';

/* The chat app example project: the two thread trees, a sequence, state, class and deployment diagram. */

const link = (id: string, type: REdge['type'], from: string, to: string, label = '', instance = false): REdge =>
  ({ id, type, from, to, label, fromMult: '', toMult: '', ...(instance ? { instance: true } : {}) });

/** Phase 4: how a client disconnects, from either side */
export function disconnectDoc(): Doc {
  const P = (id: string, kind: 'thread' | 'element' | 'external', ref: string | null, name: string, color: GroupColor | null = null) => ({ id, kind, ref, name, color });
  const m = (id: string, type: 'sync' | 'async' | 'return', from: string, to: string, label: string) => ({ id, kind: 'msg' as const, type, from, to, label });
  const disconnect = (k: string, wasFirst: boolean) => [
    m(k + '1', 'sync', 'p-handler', 'p-handler', `closed.compareAndSet(false, true) → ${wasFirst}`),
    ...(wasFirst ? [
      m(k + '2', 'sync', 'p-handler', 'p-socket', 'close()'),
      m(k + '3', 'async', 'p-handler', 'p-writer', 'interrupt()'),
      { id: k + 'o', kind: 'begin' as const, frame: 'opt' as const, guard: 'logged in' },
      m(k + '4', 'sync', 'p-handler', 'p-registry', 'unregister(user)'),
      m(k + '5', 'return', 'p-registry', 'p-handler', ''),
      { id: k + 'e', kind: 'end' as const },
    ] : []),
  ];
  return {
    id: 'disconnect', name: 'Client disconnect', type: 'sequence', routing: 'ortho', view: null, updated: 4, nodes: [], edges: [], groups: [], summary: 'What happens, thread by thread, when a client goes away',
    seq: {
      participants: [
        P('p-reader', 'thread', 't-reader', 'client reader', 'green'), P('p-writer', 'thread', 't-writer', 'client writer', 'violet'),
        P('p-handler', 'element', 'e-ClientHandler', 'ClientHandler'), P('p-registry', 'element', 'e-ClientRegistry', 'ClientRegistry'),
        P('p-socket', 'external', null, 'the socket'),
      ],
      rows: [
        { id: 'a', kind: 'begin', frame: 'alt', guard: 'the reader gets null or an IOException' },
        m('a1', 'async', 'p-socket', 'p-reader', 'readLine() → null / IOException'),
        m('a2', 'sync', 'p-reader', 'p-handler', 'finally → disconnect()'),
        ...disconnect('da', true),
        m('a9', 'return', 'p-handler', 'p-reader', ''),
        { id: 'b', kind: 'else', guard: 'the writer gets an IOException' },
        m('b1', 'async', 'p-socket', 'p-writer', 'write() → IOException'),
        m('b2', 'sync', 'p-writer', 'p-handler', 'onConnectionLost() → disconnect()'),
        ...disconnect('db', true),
        m('b6', 'return', 'p-handler', 'p-writer', ''),
        m('b7', 'async', 'p-socket', 'p-reader', 'socket closed: the blocked read wakes up'),
        m('b8', 'sync', 'p-reader', 'p-handler', 'finally → disconnect() again'),
        ...disconnect('dc', false),
        { id: 'bn', kind: 'note', over: ['p-handler'], text: 'compareAndSet fails: already disconnected, so nothing happens twice' },
        m('b9', 'return', 'p-handler', 'p-reader', ''),
        { id: 'z', kind: 'end' },
      ],
    },
  } as Doc;
}

/** Phase 4: the lifecycle of a client connection */
export function connectionStateDoc(): Doc {
  const st = (id: string, kind: 'state' | 'initial' | 'final', name: string, x: number, y: number): RNode => ({ id, kind, name, x, y });
  return {
    id: 'lifecycle', name: 'Client connection', type: 'state', routing: 'ortho', view: null, updated: 5, groups: [], summary: 'The states one client connection goes through',
    nodes: [
      st('s0', 'initial', '', 0, 89), st('s1', 'state', 'Connected', 120, 76), st('s2', 'state', 'Authenticated', 420, 76),
      st('s3', 'state', 'Disconnected', 270, 276), st('s4', 'final', '', 296, 420),
    ],
    edges: [
      link('t0', 'transition', 's0', 's1', 'accepted'),
      link('t1', 'transition', 's1', 's2', 'login ok'),
      link('t2', 'transition', 's2', 's1', 'logout'),
      link('t3', 'transition', 's1', 's3', 'disconnect()'),
      link('t4', 'transition', 's2', 's3', 'disconnect()'),
      link('t5', 'transition', 's3', 's4', ''),
    ],
  };
}

/** the client writer's lifecycle */
export function writerLifecycleDoc(): Doc {
  const st = (id: string, kind: 'state' | 'initial' | 'final', name: string, x: number, y: number): RNode => ({ id, kind, name, x, y });
  return {
    id: 'writer-lifecycle', name: 'Client writer lifecycle', type: 'state', routing: 'ortho', view: null, updated: 8, groups: [], summary: 'How a client writer thread starts, waits and stops',
    nodes: [
      st('w0', 'initial', '', 0, 112), st('w1', 'state', 'created', 100, 100), st('w2', 'state', 'waiting on take()', 360, 100),
      st('w3', 'state', 'sending', 720, 100), st('w4', 'state', 'ended', 540, 330), st('w5', 'final', '', 566, 470),
    ],
    edges: [
      link('wt0', 'transition', 'w0', 'w1', ''),
      link('wt1', 'transition', 'w1', 'w2', 'started'),
      link('wt2', 'transition', 'w2', 'w3', 'message taken'),
      link('wt3', 'transition', 'w3', 'w2', 'sent'),
      link('wt4', 'transition', 'w2', 'w4', 'interrupted'),
      link('wt5', 'transition', 'w3', 'w4', 'IOException → disconnect callback'),
      link('wt6', 'transition', 'w4', 'w5', ''),
    ],
  };
}

/** the chat app's deployment: an architecture diagram with icons, technologies, protocols and ports */
export function deploymentDoc(): Doc {
  const box = (id: string, kind: RNode['kind'], name: string, tech: string, x: number, y: number, icon?: RNode['icon']): RNode =>
    ({ id, kind, name, tech, description: '', x, y, ...(icon ? { icon } : {}) });
  const arrow = (id: string, from: string, to: string, label: string, protocol = '', port = ''): REdge =>
    ({ id, type: 'flow', from, to, label, fromMult: '', toMult: '', ...(protocol ? { protocol } : {}), ...(port ? { port } : {}) });
  return {
    id: 'deployment', name: 'Deployment', type: 'architecture', routing: 'ortho', view: null, updated: 6, summary: 'Where the server and the clients run, and how they connect',
    nodes: [
      box('d-user', 'person', 'User', 'chat user', 0, 60),
      box('d-client', 'container', 'Swing client', 'desktop app · Java 21 Swing', 240, 60),
      box('d-dns', 'external', 'DuckDNS', 'DNS · DuckDNS', 280, -200, 'dns'),
      box('d-fw', 'machine', 'Oracle Security List', 'firewall · ingress TCP 9099', 760, 50, 'firewall'),
      box('d-server', 'container', 'yapper-server', 'Java 21 · Docker container', 1260, 100, 'server'),
      box('d-db', 'database', 'MySQL', 'MySQL 8 · Docker container', 1760, 100),
    ],
    edges: [
      arrow('f1', 'd-user', 'd-client', 'uses'),
      arrow('f2', 'd-client', 'd-dns', 'looks up the host', 'DNS', 'UDP 53'),
      arrow('f3', 'd-client', 'd-fw', 'connects', 'TLS 1.3', 'TCP 9099'),
      arrow('f4', 'd-fw', 'd-server', 'forwards', '', 'TCP 9099'),
      arrow('f5', 'd-server', 'd-db', 'reads and writes', 'JDBC', 'TCP 3306'),
    ],
    groups: [
      { id: 'b-vm', label: 'Oracle VM · Ubuntu 24.04', color: 'amber', x: 1130, y: -20, w: 960, h: 330 },
      { id: 'b-net', label: 'Docker network · yapper-net', color: 'teal', x: 1200, y: 40, w: 860, h: 240 },
    ],
  };
}

/** the two sample thread trees, as diagrams of the example project */
export function threadTreeDocs(): Doc[] {
  // fixed ids for classes and thread types, so the other diagrams can name them and the saved file stays the same
  const ids = (t: DocTree): DocTree => {
    for (const o of t.objects) o.elementId = 'e-' + o.cls;
    for (const b of t.branches) b.threadId = 't-' + b.name.toLowerCase();
    return t;
  };
  const doc = (id: string, name: string, summary: string, tree: DocTree): Doc => ({ id, name, type: 'threads', routing: 'ortho', view: null, updated: 1, nodes: [], edges: [], groups: [], summary, tree: ids(tree) });
  const server = doc('chat-threads', 'Server threads', 'Main accepts clients; each client has a reader and a writer thread', chatServerTree());
  // a walk-through from Anna's reader to Béla's socket, and where to start reading
  server.scenarios = [{ id: 'sc-send', name: 'Anna sends a line', steps: [
    { ref: 'c-arl', text: "Anna's reader reads a line" }, { ref: 'c-send', text: "it is put on Béla's queue" },
    { ref: 'l-q', text: "Béla's writer takes it" }, { ref: 'c-take', text: 'and writes it to the socket' },
  ] }];
  server.startHere = 'c-start';
  return [
    server,
    doc('client-threads', 'Client threads', 'The Swing client: the UI thread and the two threads that talk to the server', chatClientTree()),
  ];
}

/** both diagrams in one project, as saved to a file, plus a class diagram that shows ClientHandler (it gets thread tags) */
export function threadExamplesProject(): Project {
  const p = blankProject('Chat app threads');
  p.id = 'chat-app';
  for (const d of threadTreeDocs()) { fromDoc(p, d); p.diagrams.find(x => x.id === d.id)!.type = 'threads'; }
  for (const d of [disconnectDoc(), connectionStateDoc(), writerLifecycleDoc(), deploymentDoc()]) { fromDoc(p, d); p.diagrams.find(x => x.id === d.id)!.type = d.type!; }
  // Phase 5: the messages' sealed hierarchy has its own diagram; ClientMessage on the class diagram links to it
  const msg = (id: string, name: string, x: number, attrs: string[]): RNode => ({ id, kind: 'record', name, attrs, methods: [], x, y: 220, elementId: 'e-' + name });
  // a small excerpt of the real protocol
  fromDoc(p, { id: 'messages', name: 'Messages', type: 'class', routing: 'ortho', view: null, updated: 7, groups: [], summary: 'The messages a client can send',
    nodes: [
      { id: 'm0', kind: 'interface', name: 'ClientMessage', attrs: [], methods: [], x: 260, y: 0, elementId: 'e-ClientMessage' },
      msg('m1', 'LoginRequest', 0, ['- username: String', '- password: String']), msg('m2', 'SendChat', 260, ['- roomId: long', '- text: String']), msg('m3', 'Logout', 520, []),
    ],
    edges: ['m1', 'm2', 'm3'].map((m, i) => ({ id: 'mr' + i, type: 'realize' as const, from: m, to: 'm0', label: '', fromMult: '', toMult: '', relationId: 'r-sealed-' + i })) });
  fromDoc(p, { id: 'classes', name: 'Server classes', type: 'class', routing: 'ortho', view: null, updated: 3, groups: [], summary: 'The server classes behind the threads',
    nodes: [
      // the same ClientHandler the thread diagrams use
      { id: 'k1', kind: 'class', name: 'ClientHandler', attrs: ['- user: User'], methods: ['+ run()'], x: 0, y: 0, elementId: 'e-ClientHandler' },
      { id: 'k2', kind: 'interface', name: 'ClientMessage', attrs: [], methods: [], x: 300, y: 0, elementId: 'e-ClientMessage', linkTo: 'messages' },
    ],
    edges: [{ id: 'ke1', type: 'dep', from: 'k1', to: 'k2', label: 'reads', fromMult: '', toMult: '', relationId: 'r-reads' }] });
  // fixed ids for the deployment's elements and relations, so the saved example file stays the same
  const dep = p.diagrams.find(d => d.id === 'deployment')!;
  for (const n of dep.nodes) {
    const e = p.elements.find(x => x.id === n.elementId)!, id = 'e-' + n.id;
    for (const r of p.relations) { if (r.from === e.id) r.from = id; if (r.to === e.id) r.to = id; }
    e.id = id; n.elementId = id;
  }
  for (const de of dep.edges) { const r = p.relations.find(x => x.id === de.relationId)!; r.id = 'r-' + de.id; de.relationId = r.id; }
  collectGarbage(p);
  p.created = p.updated = 1;   // fixed times, so the saved example file stays the same
  return p;
}
