import type { Doc, REdge, RNode } from '../../src/core/doc';
import { blankProject, collectGarbage, fromDoc } from '../../src/model/convert';
import { computeGeom } from '../../src/core/geometry';
import { layoutThreads } from '../../src/core/forkBars';
import type { Project } from '../../src/model/types';

/* The two thread diagrams from the Phase 3 brief: the chat server and the Swing client. */

const W = 300, GAP = 30, H = 560;
type LaneSpec = { id: string; name: string; tkind: RNode['tkind']; multi: RNode['multi']; of?: string; color: RNode['color']; startedBy: string; endsWhen: string };
const lane = (i: number, s: LaneSpec, y = 0, h = H): RNode => ({ ...s, kind: 'lane', threadId: 't-' + s.id, of: s.of || '', x: i * (W + GAP), y, w: W, h });
const step = (id: string, laneIx: number, row: number, cls: string, method: string, top = 0): RNode => ({ id, kind: 'step', elementId: 'e-' + cls, name: cls, member: method, x: laneIx * (W + GAP) + 20, y: top + 110 + row * 80 });
const shared = (id: string, row: number, cls: string, member: string, badge: RNode['badge'], owner: string | null = null, x = 4 * (W + GAP) + 100): RNode =>
  ({ id, kind: 'shared', elementId: 'e-' + cls, name: cls, member, badge, owner, x, y: 80 + row * 150 });
const link = (id: string, type: REdge['type'], from: string, to: string, label = '', instance = false): REdge =>
  ({ id, type, from, to, label, fromMult: '', toMult: '', ...(instance ? { instance: true } : {}) });

/** Example 1: the chat server. A "client connection" group (1 per client) holds the reader and writer
 *  lanes and the objects each connection has for itself; ClientRegistry is shared by all of them. */
export function chatServerDoc(): Doc {
  const T = 60, LH = 430;   // lanes start under the group's header
  return {
    id: 'chat-threads', name: 'Server threads', type: 'threads', routing: 'ortho', view: null, updated: 2,
    nodes: [
      { id: 'conn', kind: 'tgroup', name: 'client connection', multi: 'per', of: 'client', color: 'gray', instances: ['Alice', 'Bob'], x: 2 * (W + GAP) - 20, y: 0, w: 2 * W + GAP + 40, h: 720 },
      lane(0, { id: 'main', name: 'main', tkind: 'platform', multi: 'app', color: 'gray', startedBy: 'java Main', endsWhen: 'the server shuts down' }, T, LH),
      lane(1, { id: 'accept', name: 'accept loop', tkind: 'platform', multi: 'app', color: 'blue', startedBy: 'ServerController.startServer()', endsWhen: 'the server socket closes' }, T, LH),
      lane(2, { id: 'reader', name: 'client reader', tkind: 'virtual', multi: 'app', color: 'green', startedBy: 'the accept loop, per connection', endsWhen: 'the client disconnects' }, T, LH),
      { ...lane(3, { id: 'writer', name: 'client writer', tkind: 'virtual', multi: 'app', color: 'violet', startedBy: 'the accept loop, per connection', endsWhen: 'interrupted or IOException' }, T, LH), linkTo: 'writer-lifecycle' },
      step('s-main', 0, 0, 'Main', 'main()', T),
      step('s-start', 0, 1, 'ServerController', 'startServer()', T),
      step('s-accept', 1, 0, 'ServerController', 'acceptClientLoop()', T),
      step('s-run', 2, 0, 'ClientHandler', 'run()', T),
      step('s-handle', 2, 1, 'MessageController', 'handleMessage()', T),
      step('s-write', 3, 0, 'SocketWriter', 'run()', T),
      // disconnect(): in the reader's finally block, and in the writer through the callback it was given
      step('s-rdisc', 2, 2, 'ClientHandler', 'disconnect()', T),
      { ...step('s-wdisc', 3, 1, 'ClientHandler', 'disconnect()', T), via: 'callback' },
      // each connection's own objects, inside the group
      { ...shared('o-queue', 0, 'SocketWriter', 'messageQueue : BlockingQueue', 'concurrent', null, 2 * (W + GAP) + 10), y: 530 },
      { ...shared('o-user', 0, 'ClientHandler', 'user : User', 'volatile', null, 3 * (W + GAP) + 30), y: 530 },
      // shared by every connection
      shared('o-registry', 0, 'ClientRegistry', 'clients : ConcurrentHashMap', 'concurrent', null, 4 * (W + GAP) + 100),
    ],
    edges: [
      { ...link('h1', 'spawn', 's-start', 'accept', 'new Thread'), how: 'thread' },
      { ...link('h2', 'spawn', 's-accept', 'reader', 'per connection'), how: 'startVirtual' },
      { ...link('h3', 'spawn', 's-accept', 'writer', 'and its writer'), how: 'startVirtual' },
      link('h4', 'signal', 's-rdisc', 's-write', 'interrupt() on disconnect'),
      // the writer gets an IOException and calls the disconnect callback; closing the socket wakes the reader blocked on readLine()
      link('h5', 'callback', 's-run', 's-wdisc', 'this::disconnect'),
      link('h6', 'signal', 's-wdisc', 's-run', 'closes the socket → wakes the blocked reader'),
      link('a1', 'readwrite', 's-handle', 'o-registry', 'register, look up'),
      link('a2', 'queue', 's-handle', 'o-queue', 'put(message)'),
      link('a3', 'reads', 's-write', 'o-queue', 'take()'),
      link('a4', 'writes', 's-run', 'o-user', 'on login'),
      link('a5', 'reads', 's-handle', 'o-user', ''),
      // instance view: Alice's reader puts a chat message into Bob's writer queue
      link('i1', 'queue', 's-handle~A', 'o-queue~B', 'chat message to Bob', true),
    ],
    groups: [],
    summary: 'Which threads the chat server runs, who starts them, and what they share',
    startHere: 's-main',
    scenarios: [
      { id: 'sc-send', name: 'Alice sends a message to Bob', steps: [
        { ref: 's-run', text: "Alice's reader thread reads her message from the socket." },
        { ref: 's-handle', text: 'MessageController.handleMessage() works out who it is for.' },
        { ref: 'a1', text: 'It looks Bob up in the client registry, which every connection shares.' },
        { ref: 'a2', text: "It puts the message into Bob's writer queue." },
        { ref: 'o-queue', text: 'The queue is a BlockingQueue, so two threads can use it safely.' },
        { ref: 'a3', text: "Bob's writer thread takes the message from the queue..." },
        { ref: 's-write', text: '...and writes it to his socket.' },
      ] },
      { id: 'sc-disc', name: 'The client disconnects', steps: [
        { ref: 's-rdisc', text: 'The reader sees the socket close and calls disconnect() in its finally block.' },
        { ref: 'h4', text: 'disconnect() interrupts the writer, which may be waiting on take().' },
        { ref: 'h5', text: 'If the writer fails first, it calls the disconnect callback it was given.' },
        { ref: 's-wdisc', text: 'So disconnect() can run on the writer thread too: it must be safe to call twice.' },
        { ref: 'h6', text: 'Closing the socket wakes a reader blocked on readLine().' },
      ] },
    ],
  };
}

/** Example 2: the Swing client */
export function swingClientDoc(): Doc {
  return {
    id: 'client-threads', name: 'Client threads', type: 'threads', routing: 'ortho', view: null, updated: 1, summary: 'The Swing client: the UI thread and the two threads that talk to the server',
    nodes: [
      lane(0, { id: 'cmain', name: 'main', tkind: 'platform', multi: 'app', color: 'gray', startedBy: 'java Main', endsWhen: 'after starting the UI and the connection' }),
      lane(1, { id: 'edt', name: 'Swing EDT', tkind: 'edt', multi: 'app', color: 'amber', startedBy: 'the first invokeLater', endsWhen: 'the window closes' }),
      lane(2, { id: 'creader', name: 'reader', tkind: 'virtual', multi: 'app', color: 'green', startedBy: 'ServerConnection.connect()', endsWhen: 'the connection closes' }),
      lane(3, { id: 'cwriter', name: 'writer', tkind: 'virtual', multi: 'app', color: 'violet', startedBy: 'ClientController.start()', endsWhen: 'interrupted on disconnect' }),
      step('c-main', 0, 0, 'Main', 'main()'),
      step('c-ui', 1, 0, 'MainWindow', 'show()'),
      step('c-update', 1, 1, 'ChatScreen', 'onMessage()'),
      step('c-send', 1, 2, 'ChatPanel', 'send()'),
      step('c-read', 2, 0, 'SocketReader', 'run()'),
      step('c-observe', 2, 1, 'MessageController', 'handle()'),
      step('c-write', 3, 0, 'SocketWriter', 'run()'),
      shared('c-queue', 0, 'SocketWriter', 'messageQueue : BlockingQueue', 'concurrent'),
    ],
    edges: [
      link('ch1', 'invokeLater', 'c-main', 'edt', 'build the UI'),
      link('ch2', 'spawn', 'c-main', 'creader', 'connect()'),
      link('ch3', 'spawn', 'c-main', 'cwriter', 'start()'),
      link('ch4', 'invokeLater', 'c-observe', 'c-update', 'observers update the UI'),
      link('ch5', 'queue', 'c-send', 'c-queue', 'put(text)'),
      link('ch6', 'reads', 'c-write', 'c-queue', 'take()'),
    ],
    groups: [],
  };
}

/** Phase 4: how a client disconnects, from either side */
export function disconnectDoc(): Doc {
  const P = (id: string, kind: 'thread' | 'element' | 'external', ref: string | null, name: string, color: RNode['color'] | null = null) => ({ id, kind, ref, name, color });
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

/** the client writer's lifecycle, opened from the writer lane */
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

/** both diagrams in one project, as saved to a file, plus a class diagram that shows ClientHandler (it gets thread tags) */
export function threadExamplesProject(): Project {
  const p = blankProject('Chat app threads');
  p.id = 'chat-app';
  for (const d of [chatServerDoc(), swingClientDoc()]) { computeGeom(d); layoutThreads({ ...d, type: 'threads' }); computeGeom(d); fromDoc(p, d); p.diagrams.find(x => x.id === d.id)!.type = 'threads'; }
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

/**
 * A readability fixture: twelve lanes in three thread groups. main starts three services; inside each
 * service a lane starts the next one, and each service has one object its first and last lane share.
 */
export function twelveLanesDoc(): Doc {
  const T = 60, LH = 430, LW = 300, STEP = 330, GW = 4 * STEP - 30 + 40;
  const hows: Partial<REdge>[] = [{ how: 'thread' }, { how: 'virtual' }, { how: 'submit', executor: 'workerPool' }];
  const nodes: RNode[] = [
    { id: 'main', kind: 'lane', threadId: 't-main', name: 'main', tkind: 'platform', multi: 'app', of: '', color: 'gray', startedBy: 'java App', endsWhen: 'shutdown', x: 0, y: T, w: LW, h: LH },
    ...['orders', 'billing', 'mail'].map((svc, k): RNode => ({ id: 's-main-' + svc, kind: 'step', elementId: 'e-App', name: 'App', member: `start${svc[0].toUpperCase() + svc.slice(1)}()`, x: 20, y: T + 110 + k * 80 })),
  ];
  const edges: REdge[] = [];
  const colors: RNode['color'][] = ['blue', 'green', 'violet'];
  ['orders', 'billing', 'mail'].forEach((svc, k) => {
    const gx = 400 + k * (GW + 100), g = 'g-' + svc;
    nodes.push({ id: g, kind: 'tgroup', name: svc + ' service', multi: 'per', of: 'request', color: 'gray', instances: ['A', 'B'], x: gx, y: 0, w: GW, h: 720 });
    for (let i = 0; i < 4; i++) {
      const id = `${svc}${i}`, x = gx + 20 + i * STEP, pool = k === 2 && i === 3;
      nodes.push({ id, kind: 'lane', threadId: 't-' + id, name: pool ? 'worker pool' : `${svc} ${['receiver', 'parser', 'handler', 'sender'][i]}`, tkind: pool ? 'pool' : i ? 'virtual' : 'platform',
        multi: 'app', of: '', color: colors[k], startedBy: i ? '' : 'main', endsWhen: '', x, y: T, w: LW, h: LH });
      const cls = svc[0].toUpperCase() + svc.slice(1) + ['Receiver', 'Parser', 'Handler', 'Sender'][i];
      nodes.push({ id: 's-' + id, kind: 'step', elementId: 'e-' + cls, name: cls, member: 'run()', x: x + 20, y: T + 110 });
      edges.push(i === 0
        ? { id: 'sp-' + id, type: 'spawn', from: 's-main-' + svc, to: id, label: '', fromMult: '', toMult: '', how: 'thread' }
        : { id: 'sp-' + id, type: 'spawn', from: `s-${svc}${i - 1}`, to: id, label: '', fromMult: '', toMult: '', ...hows[k === 2 && i === 3 ? 2 : 1] });
    }
    nodes.push({ id: 'o-' + svc, kind: 'shared', elementId: `e-${svc}-state`, name: svc[0].toUpperCase() + svc.slice(1) + 'State', member: 'pending : ConcurrentHashMap', badge: 'concurrent', owner: null, x: gx + 30, y: 530 });
    edges.push({ id: 'w-' + svc, type: 'writes', from: `s-${svc}0`, to: 'o-' + svc, label: '', fromMult: '', toMult: '' });
    edges.push({ id: 'r-' + svc, type: 'reads', from: `s-${svc}3`, to: 'o-' + svc, label: '', fromMult: '', toMult: '' });
  });
  const d: Doc = { id: 'twelve', name: 'Twelve lanes', type: 'threads', routing: 'ortho', view: null, updated: 1, nodes, edges, groups: [],
    summary: 'Three services, four threads each, started from main' };
  computeGeom(d); layoutThreads(d);
  return d;
}
export function twelveLanesProject(): Project {
  const p = blankProject('Twelve lanes');
  p.id = 'twelve-lanes';
  const d = twelveLanesDoc(); computeGeom(d); fromDoc(p, d); p.diagrams.find(x => x.id === d.id)!.type = 'threads';
  p.created = p.updated = 1;
  return p;
}
