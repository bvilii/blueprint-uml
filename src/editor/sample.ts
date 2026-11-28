import type { Doc, RNode } from '../core/doc';
import { nodeGeom } from '../core/geometry';
import { autoLayout } from '../core/layout';
import { uid } from '../model/ids';

/* The example diagram shown on first start (marked as an example until it is edited). */
export function sampleDoc(): Doc {
  const d: Doc = { id: uid(), name: 'Example: chat server', nodes: [], edges: [], groups: [], routing: 'ortho', view: null, updated: Date.now(), sample: true };
  const N = (kind: RNode['kind'], name: string, attrs: string[], methods: string[]) => { const n: RNode = { id: uid(), kind, name, attrs, methods, x: 0, y: 0 }; d.nodes.push(n); return n.id; };
  const server = N('class', 'ChatServer', ['- port: int', '- sessions: List<ClientSession>', '- rooms: Map<String, Room>'], ['+ start()', '+ broadcast(msg: Message)', '+ stop()']);
  const session = N('class', 'ClientSession', ['- socket: Socket', '- user: User', '- codec: MessageCodec'], ['+ run()', '+ send(msg: Message)', '- readLoop()']);
  const room = N('class', 'Room', ['- name: String', '- members: Set<User>'], ['+ join(u: User)', '+ leave(u: User)']);
  const user = N('record', 'User', ['- id: UUID', '- nick: String'], []);
  const msg = N('abstract', 'Message', ['# sender: User', '# sentAt: Instant'], ['abstract + encode(): String']);
  const text = N('class', 'TextMessage', ['- text: String'], ['+ encode(): String']);
  const sys = N('class', 'SystemMessage', ['- type: MessageType'], ['+ encode(): String']);
  const mtype = N('enum', 'MessageType', ['JOIN', 'LEAVE', 'KICK'], []);
  const codec = N('interface', 'MessageCodec', [], ['+ encode(m: Message): String', '+ decode(raw: String): Message']);
  const json = N('class', 'JsonCodec', ['- mapper: ObjectMapper'], ['+ encode(m: Message): String', '+ decode(raw: String): Message']);
  d.nodes.push({ id: uid(), kind: 'note', text: 'Each client runs on its\nown virtual thread.', x: 0, y: 0 });
  const E = (type: any, from: string, to: string, toMult = '', label = '') => d.edges.push({ id: uid(), type, from, to, label, fromMult: '', toMult });
  E('comp', server, session, '*'); E('comp', server, room, '*'); E('aggr', room, user, '*', 'members');
  E('directed', session, user); E('dep', session, codec); E('inherit', text, msg); E('inherit', sys, msg);
  E('directed', sys, mtype); E('realize', json, codec); E('directed', msg, user, '', 'sender');
  autoLayout(d.nodes, d.edges);
  const note = d.nodes[d.nodes.length - 1], b = d.nodes.slice(0, -1).reduce((m, n) => Math.max(m, n.x + nodeGeom(n).w), 0);
  note.x = b + 60; note.y = 40;
  return d;
}
