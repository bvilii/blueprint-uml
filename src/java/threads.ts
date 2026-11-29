/* ------------------------------------------------------------------------------------------------
   Thread hints from Java source (optional in Java import). Reads only what the code shows, with
   plain text matching, in the browser:
   - lanes from new Thread / Thread.ofVirtual() / Thread.ofPlatform() / Thread.startVirtualThread /
     executor.submit / executor.execute, and a Swing EDT lane from SwingUtilities / EventQueue.invokeLater;
   - hand-offs: spawn (who starts a lane), queue (BlockingQueue put / offer / add, take / poll),
     invokeLater, and callbacks (a method reference handed over and called on another thread);
   - shared objects with badges from volatile fields, java.util.concurrent types and synchronized code;
   - stops: cancel(true) and interrupt() on a kept thread or task, close() on what a thread blocks in.
   It never adds a lane without a thread start in the code; whatever it cannot settle goes to "to check".
   ------------------------------------------------------------------------------------------------ */

export interface JField { type: string; name: string; mods: string; init: string }
export interface JMethod { cls: string; name: string; params: { type: string; name: string }[]; ret: string; body: string; sync: boolean }
export interface JClass { name: string; fields: JField[]; methods: JMethod[]; main: boolean }

export type HintKind = 'platform' | 'virtual' | 'edt' | 'pool';
export interface HintLane { id: string; name: string; kind: HintKind; per: boolean; evidence: string; step: { cls: string; method: string } | null; startedIn: string;
  /** format 9: how the thread is started (a SPAWN_HOWS key) and, for submit / execute, the executor */
  how?: string; executor?: string;
  /** the variable the started thread or task is kept in (for cancel / interrupt) */
  handle?: string }
export interface HintStep { lane: string; cls: string; method: string; via?: 'callback' }
export interface HintShared { cls: string; field: string; type: string; badge: 'volatile' | 'concurrent' | 'locked'; inGroup: boolean }
export interface HintLink { type: 'spawn' | 'queue' | 'reads' | 'invokeLater' | 'callback'; from: { lane: string; cls: string; method: string }; to: { lane?: string; shared?: string; cls?: string; method?: string }; label: string;
  /** the method where it happens (the put, the take, the invokeLater) */
  at?: { cls: string; method: string } }
/** a thread stopped from code: cancel(true), interrupt() or close() in a method; lane is the thread it stops */
export interface HintStop { at: { cls: string; method: string }; how: string; lane: string }
export interface ThreadHints {
  lanes: HintLane[]; steps: HintStep[]; shared: HintShared[]; links: HintLink[]; stops: HintStop[];
  group: { name: string; of: string; lanes: string[] } | null;
  toCheck: string[];
  files: number;
}

const KEYWORDS = new Set(['if', 'for', 'while', 'switch', 'catch', 'synchronized', 'return', 'new', 'else', 'try', 'do', 'throw']);
const CONCURRENT = /^(ConcurrentHashMap|ConcurrentMap|ConcurrentLinkedQueue|ConcurrentLinkedDeque|ConcurrentSkipList\w*|CopyOnWrite\w+|Atomic\w+|BlockingQueue|LinkedBlockingQueue|ArrayBlockingQueue|LinkedBlockingDeque|PriorityBlockingQueue|SynchronousQueue|DelayQueue|LinkedTransferQueue|TransferQueue)\b/;
const QUEUE = /^(BlockingQueue|LinkedBlockingQueue|ArrayBlockingQueue|LinkedBlockingDeque|PriorityBlockingQueue|SynchronousQueue|DelayQueue|LinkedTransferQueue|TransferQueue)\b/;
const FUNCTIONAL = /^(Runnable|Consumer|BiConsumer|Supplier|Callable|Function|BiFunction)\b/;

/** the matching closing bracket for the opening one at i */
function close(s: string, i: number, open = '{', shut = '}'): number {
  let d = 0;
  for (let k = i; k < s.length; k++) { if (s[k] === open) d++; else if (s[k] === shut && --d === 0) return k; }
  return s.length - 1;
}
/** the arguments of a call whose "(" is at i, split at top-level commas */
function args(s: string, i: number): string[] {
  const end = close(s, i, '(', ')'), out: string[] = [];
  let d = 0, from = i + 1;
  for (let k = i + 1; k < end; k++) {
    const c = s[k];
    if (c === '(' || c === '{' || c === '[' || (c === '<' && /\w/.test(s[k - 1] || ''))) d++;
    else if (c === ')' || c === '}' || c === ']' || (c === '>' && s[k - 1] !== '-' && d > 0)) d--;
    else if (c === ',' && d === 0) { out.push(s.slice(from, k).trim()); from = k + 1; }
  }
  const last = s.slice(from, end).trim();
  if (last) out.push(last);
  return out;
}
const simpleType = (t: string) => t.replace(/<.*$/s, '').replace(/\[\]/g, '').replace(/^.*\./, '').trim();

/** reads the classes, fields and methods of some Java source files (comments and string contents removed first) */
export function readClasses(sources: string[]): { classes: JClass[]; strings: string[] } {
  const strings: string[] = [], classes: JClass[] = [];
  for (const raw of sources) {
    const src = raw.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/[^\n]*/g, ' ')
      .replace(/"(?:[^"\\\n]|\\.)*"/g, m => { strings.push(m.slice(1, -1)); return `"S${strings.length - 1}"`; })
      .replace(/'(?:[^'\\\n]|\\.)'/g, "'c'");
    const re = /\b(class|record|enum|interface)\s+(\w+)[^{;]*\{/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(src))) {
      const open = src.indexOf('{', m.index + m[0].length - 1), end = close(src, open), body = src.slice(open + 1, end);
      const c: JClass = { name: m[2], fields: [], methods: [], main: false };
      // members at depth 0 of the class body
      let k = 0, start = 0;
      while (k < body.length) {
        const ch = body[k];
        if (ch === '{') {
          const head = body.slice(start, k), e = close(body, k);
          const mm = /([\w<>\[\],.? ]*?)\b(\w+)\s*\(([^()]*(?:\([^()]*\)[^()]*)*)\)\s*(?:throws[\w\s,.]+)?$/.exec(head.trim());
          if (mm && !KEYWORDS.has(mm[2])) {
            const pre = mm[1].trim(), mods = pre.split(/\s+/), ret = mods.filter(x => !/^(public|private|protected|static|final|synchronized|abstract|default|@\w+)$/.test(x)).join(' ');
            const params = mm[3].split(',').map(p => p.trim().replace(/@\w+\s+/g, '').replace(/\bfinal\s+/, '')).filter(Boolean).map(p => { const i = p.lastIndexOf(' '); return { type: p.slice(0, i).trim(), name: p.slice(i + 1) }; });
            c.methods.push({ cls: c.name, name: mm[2], params, ret, body: body.slice(k + 1, e), sync: /\bsynchronized\b/.test(pre) });
            if (mm[2] === 'main' && /\bstatic\b/.test(pre)) c.main = true;
          }
          k = e + 1; start = k; continue;
        }
        if (ch === ';') {
          const stmt = body.slice(start, k).trim();
          const fm = /^((?:@\w+\s+)*(?:(?:public|private|protected|static|final|volatile|transient)\s+)*)([\w<>\[\],.? ]+?)\s+(\w+)\s*(?:=\s*([\s\S]*))?$/.exec(stmt);
          if (fm && !stmt.includes('(') || (fm && fm[4] != null)) c.fields.push({ mods: fm![1], type: fm![2].trim(), name: fm![3], init: (fm![4] || '').trim() });
          start = k + 1;
        }
        k++;
      }
      classes.push(c);
    }
  }
  return { classes, strings };
}

export function analyzeThreads(sources: string[]): ThreadHints {
  const { classes, strings } = readClasses(sources);
  const str = (s: string) => { const m = /"S(\d+)"/.exec(s); return m ? strings[+m[1]] : null; };
  const cls = (n: string) => classes.find(c => c.name === n);
  const methodsNamed = (n: string) => classes.flatMap(c => c.methods.filter(m => m.name === n));
  const hints: ThreadHints = { lanes: [], steps: [], shared: [], links: [], stops: [], group: null, toCheck: [], files: sources.length };

  /** the type of a name seen in a method: a local, a parameter or a field */
  const typeOf = (m: JMethod, v: string): string | null => {
    const local = new RegExp(`([A-Z][\\w<>,.? \\[\\]]*?)\\s+${v}\\s*[=;:)]`).exec(m.body);
    if (local) return simpleType(local[1]);
    const p = m.params.find(x => x.name === v); if (p) return simpleType(p.type);
    const f = cls(m.cls)?.fields.find(x => x.name === v); if (f) return simpleType(f.type);
    return null;
  };
  /** what a Runnable-like expression runs: "this::x", "() -> call()", a variable, "new X(...)" */
  const target = (m: JMethod, e: string): { cls: string; method: string } | null => {
    e = e.trim();
    let r = /^(this|\w+)::(\w+)$/.exec(e);
    if (r) return { cls: r[1] === 'this' ? m.cls : typeOf(m, r[1]) || r[1], method: r[2] };
    r = /^\([^)]*\)\s*->\s*\{?\s*(?:(\w+)\.)?(\w+)\s*\(/.exec(e);
    if (r) return { cls: r[1] ? typeOf(m, r[1]) || r[1] : m.cls, method: r[2] };
    r = /^new\s+(\w+)\s*\(/.exec(e);
    if (r) return { cls: r[1], method: cls(r[1])?.methods.some(x => x.name === 'call') ? 'call' : 'run' };
    if (/^\w+$/.test(e)) { const t = typeOf(m, e); if (t) return { cls: t, method: cls(t)?.methods.some(x => x.name === 'call') ? 'call' : 'run' }; }
    return null;
  };
  const inLoop = (body: string, at: number): boolean => {
    const re = /\b(while|for)\s*\(/g; let x: RegExpExecArray | null;
    while ((x = re.exec(body)) && x.index < at) {
      const cond = close(body, body.indexOf('(', x.index), '(', ')'), open = body.indexOf('{', cond);
      if (open > 0 && open < at && close(body, open) > at) return true;
    }
    return false;
  };
  const pretty = (s: string) => s.replace(/[-_]+/g, ' ').trim();

  // executor kinds seen anywhere in the project
  const executorKinds = classes.flatMap(c => c.fields.filter(f => /Executor/.test(f.type)).map(f => ({ where: `${c.name}.${f.name}`, kind: /newVirtualThreadPerTaskExecutor/.test(f.init) ? 'virtual' as const : /Executors\.\w+/.test(f.init) ? 'pool' as const : null })).filter(x => x.kind));

  // ---- lanes: one per thread start in the code ----
  let n = 0;
  const addLane = (m: JMethod, at: number, kind: HintKind, how: string, expr: string | undefined, name: string | null, start?: { how: string; executor?: string }): void => {
    const t = expr ? target(m, expr) : null;
    const lname = name ? pretty(name) : t ? `${t.cls}${t.method !== 'run' && t.method !== 'call' ? '.' + t.method : ''} thread` : `thread ${n + 1}`;
    if (hints.lanes.some(l => l.name === lname && l.startedIn === `${m.cls}.${m.name}`)) return;
    // "task = executor.submit(…)", "Thread t = new Thread(…)": the variable that can stop it later
    const stmt = m.body.slice(Math.max(m.body.lastIndexOf(';', at), m.body.lastIndexOf('{', at), m.body.lastIndexOf('}', at)) + 1, at);
    const handle = /(\w+)\s*=\s*$/.exec(stmt)?.[1];
    hints.lanes.push({ id: 'h' + ++n, name: lname, kind, per: inLoop(m.body, at), evidence: `${how} in ${m.cls}.${m.name}()`, step: t, startedIn: `${m.cls}.${m.name}`, ...start, ...(handle ? { handle } : {}) });
    if (!t) hints.toCheck.push(`${lname}: what this thread runs is not clear from ${m.cls}.${m.name}().`);
  };
  for (const c of classes) for (const m of c.methods) {
    const b = m.body; let x: RegExpExecArray | null;
    const nt = /\bnew\s+Thread\s*\(/g;
    while ((x = nt.exec(b))) { const a = args(b, b.indexOf('(', x.index)); addLane(m, x.index, 'platform', 'new Thread', a[0], a[1] ? str(a[1]) : null, { how: 'thread' }); }
    const of = /\bThread\.of(Virtual|Platform)\(\)([^;]*?)\.(start|unstarted)\s*\(/g;
    while ((x = of.exec(b))) {
      const a = args(b, x.index + x[0].length - 1), nm = /\.name\(\s*("S\d+")/.exec(x[2]);
      addLane(m, x.index, x[1] === 'Virtual' ? 'virtual' : 'platform', `Thread.of${x[1]}()`, a[0], nm ? str(nm[1]) : null, { how: x[1] === 'Virtual' ? 'virtual' : 'thread' });
    }
    const sv = /\bThread\.startVirtualThread\s*\(/g;
    while ((x = sv.exec(b))) { const a = args(b, b.indexOf('(', x.index)); addLane(m, x.index, 'virtual', 'Thread.startVirtualThread', a[0], null, { how: 'startVirtual' }); }
    const ex = /\b(\w+)\.(submit|execute)\s*\(/g;
    while ((x = ex.exec(b))) {
      const t = typeOf(m, x[1]); if (!t || !/Executor/.test(t)) continue;
      const own = cls(m.cls)?.fields.find(f => f.name === x![1]);
      let kind: HintKind = 'pool';
      if (own && /newVirtualThreadPerTaskExecutor/.test(own.init)) kind = 'virtual';
      else if (!own && executorKinds.length === 1) { kind = executorKinds[0].kind!; hints.toCheck.push(`${m.cls}.${m.name}(): the executor comes from outside; assumed to be ${executorKinds[0].where} (${kind === 'virtual' ? 'virtual threads' : 'a pool'}).`); }
      else if (!own) hints.toCheck.push(`${m.cls}.${m.name}(): which executor runs this (pool size, virtual or not) is not visible here.`);
      const a = args(b, b.indexOf('(', x.index));
      addLane(m, x.index, kind, `${x[1]}.${x[2]}()`, a[0], null, { how: x[2], executor: x[1] });
    }
  }

  // ---- who reaches what: calls by method name (a draft, so over-approximating is fine) ----
  // code handed to a thread start (or to invokeLater) runs on the other thread: it is not a call of this one
  const ownCode = (body: string): string => body
    .replace(/(\b(?:new\s+Thread|\.start|\.unstarted|startVirtualThread|\.submit|\.execute|invokeLater)\s*)\(/g, '$1⟨')
    .replace(/⟨[^;]*?\)\s*;/g, '();');
  const calls = (m: JMethod): string[] => [...ownCode(m.body).matchAll(/\b(\w+)\s*\(/g)].map(r => r[1]).filter(nm => !KEYWORDS.has(nm) && methodsNamed(nm).length);
  const reach = (fromCls: string, fromMethod: string, depth = 6): Set<string> => {
    const seen = new Set<string>(), queue: [string, number][] = [[`${fromCls}.${fromMethod}`, 0]];
    while (queue.length) {
      const [k, d] = queue.shift()!; if (seen.has(k)) continue; seen.add(k);
      const [c, m] = k.split('.'), me = cls(c)?.methods.find(x => x.name === m);
      if (!me || d >= depth) continue;
      for (const nm of calls(me)) for (const t of methodsNamed(nm)) queue.push([`${t.cls}.${t.name}`, d + 1]);
    }
    return seen;
  };
  const laneReaching = (key: string, not?: string): HintLane[] => hints.lanes.filter(l => l.id !== not && l.step && reach(l.step.cls, l.step.method).has(key));

  // a main method is evidence of the main thread
  const mainCls = classes.find(c => c.main);
  if (mainCls) hints.lanes.unshift({ id: 'h0', name: 'main', kind: 'platform', per: false, evidence: `main() in ${mainCls.name}`, step: { cls: mainCls.name, method: 'main' }, startedIn: '' });

  // spawn: the lane whose code reaches the start site starts the new lane; started from a per lane, it is per too
  for (const l of hints.lanes) {
    if (!l.startedIn) continue;
    // the lane whose own code is the start site wins; otherwise any lane whose code reaches it
    const exact = hints.lanes.filter(o => o.id !== l.id && o.step && `${o.step.cls}.${o.step.method}` === l.startedIn);
    const by = exact.length ? exact : laneReaching(l.startedIn, l.id);
    if (by.length === 1) {
      hints.links.push({ type: 'spawn', from: { lane: by[0].id, ...by[0].step! }, to: { lane: l.id }, label: l.per ? 'per ' + (l.startedIn.includes('accept') || /accept\(/.test(cls(l.startedIn.split('.')[0])?.methods.find(x => x.name === l.startedIn.split('.')[1])?.body || '') ? 'connection' : 'task') : 'start' });
      if (by[0].per) l.per = true;
    } else if (by.length > 1) hints.toCheck.push(`${l.name}: started from code that several threads run (${by.map(x => x.name).join(', ')}).`);
  }
  // threads started once per connection: one group, but the grouping is a guess to check
  const per = hints.lanes.filter(l => l.per);
  if (per.length) {
    const accept = per.some(l => /accept/i.test(l.startedIn) || /\.accept\(\)/.test(cls(l.startedIn.split('.')[0])?.methods.find(x => x.name === l.startedIn.split('.')[1])?.body || ''));
    hints.group = { name: accept ? 'connection' : 'task', of: accept ? 'connection' : 'task', lanes: per.map(l => l.id) };
    hints.toCheck.push(`Grouped ${per.map(l => l.name).join(' and ')} as "1 per ${hints.group.of}" because each is started once per ${hints.group.of}; check the name and that they belong together.`);
  }

  // ---- Swing: invokeLater hands work to the EDT ----
  for (const c of classes) for (const m of c.methods) {
    const re = /\b(SwingUtilities|EventQueue)\.invokeLater\s*\(/g; let x: RegExpExecArray | null;
    while ((x = re.exec(m.body))) {
      let edt = hints.lanes.find(l => l.kind === 'edt');
      if (!edt) { edt = { id: 'edt', name: 'Swing EDT', kind: 'edt', per: false, evidence: `${x[1]}.invokeLater in ${c.name}.${m.name}()`, step: null, startedIn: '' }; hints.lanes.push(edt); }
      const t = target(m, args(m.body, m.body.indexOf('(', x.index))[0] || '');
      if (t) hints.steps.push({ lane: edt.id, ...t });
      const by = hints.lanes.filter(l => l.id !== edt!.id && l.step && reach(l.step.cls, l.step.method).has(`${c.name}.${m.name}`));
      if (by.length === 1) hints.links.push({ type: 'invokeLater', from: { lane: by[0].id, ...by[0].step! }, to: { lane: edt.id, ...(t || {}) }, label: t ? `${t.method}()` : '', at: { cls: c.name, method: m.name } });
      else hints.toCheck.push(`invokeLater in ${c.name}.${m.name}(): which thread calls it is ${by.length ? 'one of ' + by.map(l => l.name).join(', ') : 'not visible'}.`);
    }
  }

  // ---- shared objects: volatile, java.util.concurrent, synchronized ----
  const inPerLane = (c: string) => hints.lanes.some(l => l.per && l.step?.cls === c);
  for (const c of classes) {
    for (const f of c.fields) {
      if (/\bstatic\b/.test(f.mods) && /\bfinal\b/.test(f.mods) && !CONCURRENT.test(simpleType(f.type))) continue;
      const t = simpleType(f.type);
      const badge = /\bvolatile\b/.test(f.mods) ? 'volatile' : CONCURRENT.test(t) ? 'concurrent' : null;
      if (badge) hints.shared.push({ cls: c.name, field: f.name, type: t, badge, inGroup: inPerLane(c.name) });
    }
    if (c.methods.some(m => m.sync || /\bsynchronized\s*\(/.test(m.body))) hints.shared.push({ cls: c.name, field: '', type: 'synchronized', badge: 'locked', inGroup: inPerLane(c.name) });
  }

  // ---- queues: put / offer / add hands a message over, take / poll receives it ----
  for (const c of classes) for (const f of c.fields) {
    if (!QUEUE.test(simpleType(f.type))) continue;
    const key = `${c.name}.${f.name}`;
    for (const m of c.methods) {
      const put = new RegExp(`\\b${f.name}\\.(put|offer|add)\\s*\\(`).exec(m.body), take = new RegExp(`\\b${f.name}\\.(take|poll)\\s*\\(`).exec(m.body);
      if (take) {
        const ls = hints.lanes.filter(l => l.step && reach(l.step.cls, l.step.method, 1).has(`${c.name}.${m.name}`));
        for (const l of ls) hints.links.push({ type: 'reads', from: { lane: l.id, ...l.step! }, to: { shared: key }, label: `${take[1]}()`, at: { cls: c.name, method: m.name } });
      }
      if (put) {
        const ls = laneReaching(`${c.name}.${m.name}`).filter(l => !(l.step?.cls === c.name));
        if (ls.length) for (const l of ls) hints.links.push({ type: 'queue', from: { lane: l.id, ...l.step! }, to: { shared: key }, label: `${put[1]}(…)`, at: { cls: c.name, method: m.name } });
        else hints.toCheck.push(`${key}: ${c.name}.${m.name}() puts into the queue, but which thread calls it is not visible.`);
      }
    }
  }

  // ---- callbacks: a method reference handed over, then called on another thread ----
  for (const c of classes) for (const m of c.methods) {
    const re = /\b(this|\w+)::(\w+)/g; let x: RegExpExecArray | null;
    while ((x = re.exec(m.body))) {
      // the call it is passed to
      let d = 0, i = x.index - 1;
      for (; i >= 0; i--) { if (m.body[i] === ')') d++; else if (m.body[i] === '(') { if (d === 0) break; d--; } }
      const callee = /(\w+)\s*$/.exec(m.body.slice(0, i))?.[1];
      if (!callee || callee === 'start' || callee === 'submit' || callee === 'execute' || callee === 'Thread') continue;   // thread starts are lanes, not callbacks
      const ref = { cls: x[1] === 'this' ? c.name : typeOf(m, x[1]) || x[1], method: x[2] };
      // follow it: the callee's functional parameter, maybe passed on to "new D(...)", is called in some method of D
      const targets: { cls: string; method: string }[] = [];
      for (const f of methodsNamed(callee)) {
        const p = f.params.find(q => FUNCTIONAL.test(simpleType(q.type))); if (!p) continue;
        const carried = [...f.body.matchAll(/\bnew\s+(\w+)\s*\(([^;]*)\)/g)].filter(r => new RegExp(`\\b${p.name}\\b`).test(r[2])).map(r => r[1]);
        for (const dn of carried.length ? carried : [f.cls]) {
          const dc = cls(dn); if (!dc) continue;
          const fnFields = dc.fields.filter(ff => FUNCTIONAL.test(simpleType(ff.type))).map(ff => ff.name);
          for (const g of dc.methods) if (fnFields.some(ff => new RegExp(`\\b${ff}\\.(run|accept|get|apply|call)\\s*\\(`).test(g.body))) targets.push({ cls: dn, method: g.name });
        }
      }
      const fromLane = hints.lanes.find(l => l.step && l.step.cls === c.name && l.step.method === m.name) || laneReaching(`${c.name}.${m.name}`)[0];
      const toLanes = [...new Set(targets.flatMap(t => hints.lanes.filter(l => l.step && l.step.cls === t.cls && l.step.method === t.method)))];
      if (fromLane && toLanes.length === 1) {
        hints.steps.push({ lane: toLanes[0].id, ...ref, via: 'callback' });
        hints.links.push({ type: 'callback', from: { lane: fromLane.id, ...fromLane.step! }, to: { lane: toLanes[0].id, ...ref }, label: `${x[1]}::${x[2]}`, at: { cls: c.name, method: m.name } });
        // called directly as well (e.g. in a finally block): the method runs in the caller's lane too
        if (fromLane.step && new RegExp(`(^|[^\\w.:])${ref.method}\\s*\\(`).test(cls(fromLane.step.cls)?.methods.find(q => q.name === fromLane.step!.method)?.body || '')) hints.steps.push({ lane: fromLane.id, ...ref });
      } else hints.toCheck.push(`${x[1]}::${x[2]} is passed to ${callee}(); which thread calls it is ${toLanes.length ? 'one of ' + toLanes.map(l => l.name).join(', ') : 'not visible'}.`);
    }
  }

  // ---- stops: cancel(true) and interrupt() on a kept thread or task; close() on what a thread may block in ----
  const BLOCKING = /Socket|Stream|Reader|Writer|Channel|Selector/;
  for (const c of classes) for (const m of c.methods) {
    const re = /\b(\w+)\.(cancel\s*\(\s*true\s*\)|interrupt\s*\(\s*\)|close\s*\(\s*\))/g; let x: RegExpExecArray | null;
    while ((x = re.exec(m.body))) {
      const v = x[1], how = x[2].replace(/\s+/g, '');
      if (v === 'currentThread' || v === 'Thread') continue;   // re-setting its own interrupt flag
      const where = `${c.name}.${m.name}()`;
      const kept = hints.lanes.filter(l => l.handle === v && (l.startedIn.startsWith(c.name + '.') || cls(c.name)?.fields.some(f => f.name === v)));
      if (how !== 'close()') {
        if (kept.length === 1) hints.stops.push({ at: { cls: c.name, method: m.name }, how, lane: kept[0].id });
        else hints.toCheck.push(`${v}.${how} in ${where} stops a thread; which one is not clear.`);
        continue;
      }
      const t = typeOf(m, v);
      if (kept.length === 1) hints.stops.push({ at: { cls: c.name, method: m.name }, how, lane: kept[0].id });
      else if (t && BLOCKING.test(t)) hints.toCheck.push(`${v}.close() in ${where}: a thread blocked on this ${t} stops with an exception. Draw a stop line if one does.`);
    }
  }
  return hints;
}

/** a one-line count of what was found, for the import summary */
export function hintCounts(h: ThreadHints): { label: string; count: number; ok: boolean }[] {
  return [
    { label: h.lanes.length === 1 ? 'lane' : 'lanes', count: h.lanes.length, ok: true },
    { label: h.links.filter(l => l.type === 'queue').length === 1 ? 'queue hand-off' : 'queue hand-offs', count: h.links.filter(l => l.type === 'queue').length, ok: true },
    { label: h.links.filter(l => l.type === 'callback').length === 1 ? 'callback' : 'callbacks', count: h.links.filter(l => l.type === 'callback').length, ok: true },
    { label: 'invokeLater', count: h.links.filter(l => l.type === 'invokeLater').length, ok: true },
    { label: h.stops.length === 1 ? 'stop' : 'stops', count: h.stops.length, ok: true },
    { label: h.shared.length === 1 ? 'shared object, with a badge' : 'shared objects, all with badges', count: h.shared.length, ok: true },
    { label: h.toCheck.length === 1 ? 'thing to check' : 'things to check', count: h.toCheck.length, ok: false },
  ].filter(x => x.count);
}
