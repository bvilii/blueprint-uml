/* The two sample thread diagrams: the chat server and the Swing chat client. */
import type { DocBranch, DocObject, DocTree } from './doc';
import type { TreeCall, TreeLine } from '../model/types';

const obj = (id: string, cls: string, name = '', more: Partial<DocObject> = {}): DocObject => ({ id, elementId: '', cls, name, ...more });
const branch = (id: string, name: string, kind: DocBranch['kind'], more: Partial<DocBranch> = {}): DocBranch =>
  ({ id, threadId: '', name, kind, color: 'gray', end: null, ...more });
const call = (id: string, branchId: string, objectId: string, method: string, more: Partial<TreeCall> = {}): TreeCall => ({ id, branchId, objectId, method, ...more });
const line = (id: string, type: TreeLine['type'], from: string, to: string, how: string): TreeLine => ({ id, type, from, to, how });

/** Chat server: Main accepts clients; each client gets a ClientHandler with a reader and a writer thread.
    One box starts one thread, so each accepted client has its own acceptLoop() box. */
export function chatServerTree(): DocTree {
  return {
    objects: [
      obj('o-sc', 'ServerController'),
      obj('o-bela', 'ClientHandler', 'Béla', { count: '1 per client', bornAt: 'c-acc' }),
      obj('o-sw', 'SocketWriter', '', { helper: true }),
      obj('o-anna', 'ClientHandler', 'Anna', { count: '1 per client', bornAt: 'c-acc2' }),
      obj('o-mc', 'MessageController', '', { helper: true }),
      obj('o-cs', 'ChatService', '', { helper: true }),
    ],
    branches: [
      branch('b-main', 'Main', 'platform', { end: 'exit' }),
      branch('b-rb', 'Reader', 'virtual', { objectId: 'o-bela', end: 'end', reason: 'readLine() = null / IOException' }),
      branch('b-wb', 'Writer', 'virtual', { objectId: 'o-bela', end: 'end', reason: 'cancelled' }),
      branch('b-ra', 'Reader', 'virtual', { objectId: 'o-anna', end: 'end', reason: 'readLine() = null / IOException' }),
    ],
    calls: [
      call('c-start', 'b-main', 'o-sc', 'start()'),
      call('c-acc', 'b-main', 'o-sc', 'acceptLoop()'),
      call('c-acc2', 'b-main', 'o-sc', 'acceptLoop()'),
      call('c-run', 'b-rb', 'o-bela', 'run()'),
      call('c-rl', 'b-rb', 'o-bela', 'readLoop()'),
      call('c-rdisc', 'b-rb', 'o-bela', 'disconnect()', { guard: ['AtomicBoolean'] }),
      call('c-take', 'b-wb', 'o-sw', 'take() + write'),
      call('c-wdisc', 'b-wb', 'o-bela', 'disconnect()', { via: 'callback', guard: ['AtomicBoolean'] }),
      call('c-arl', 'b-ra', 'o-anna', 'readLoop()'),
      call('c-route', 'b-ra', 'o-mc', 'route()'),
      call('c-bc', 'b-ra', 'o-cs', 'broadcast()'),
      call('c-send', 'b-ra', 'o-bela', 'send(line)', { guard: ['BlockingQueue'] }),
    ],
    lines: [
      line('l-rb', 'start', 'c-acc', 'b-rb', 'execute'),
      line('l-wb', 'start', 'c-run', 'b-wb', 'submit'),
      line('l-ra', 'start', 'c-acc2', 'b-ra', 'execute'),
      line('l-stop', 'stop', 'c-rdisc', 'b-wb', 'cancel(true)'),
      line('l-q', 'handoff', 'c-send', 'c-take', 'queue'),
    ],
  };
}

/** Chat client: Main is also the reader; the EDT draws; a writer thread sends. */
export function chatClientTree(): DocTree {
  return {
    objects: [
      obj('o-swing', 'SwingUtilities', '', { helper: true }),
      obj('o-cc', 'ClientController'),
      obj('o-cs', 'ChatService'),
      obj('o-mw', 'MainWindow'),
      obj('o-cp', 'ChatPanel'),
      obj('o-sw', 'SocketWriter', '', { helper: true }),
    ],
    branches: [
      branch('b-main', 'Main', 'platform', { end: 'end', reason: 'readLine() = null' }),
      branch('b-edt', 'EDT', 'edt', { end: 'exit' }),
      branch('b-w', 'Writer', 'virtual', { end: 'exit' }),
    ],
    calls: [
      call('c-inv', 'b-main', 'o-swing', 'invokeLater()'),
      call('c-cstart', 'b-main', 'o-cc', 'start()'),
      call('c-rl', 'b-main', 'o-cc', 'readLoop()'),
      call('c-recv', 'b-main', 'o-cs', 'receive()', { guard: ['confined'] }),
      call('c-show', 'b-edt', 'o-mw', 'show()'),
      call('c-send', 'b-edt', 'o-cs', 'send()', { guard: ['BlockingQueue'] }),
      call('c-upd', 'b-edt', 'o-cp', 'update()'),
      call('c-take', 'b-w', 'o-sw', 'take() + write'),
    ],
    lines: [
      line('l-inv', 'handoff', 'c-inv', 'c-show', 'invokeLater'),
      line('l-w', 'start', 'c-cstart', 'b-w', 'execute'),
      line('l-upd', 'handoff', 'c-recv', 'c-upd', 'invokeLater'),
      line('l-q', 'handoff', 'c-send', 'c-take', 'queue'),
    ],
  };
}
