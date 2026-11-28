/* ------------------------------------------------------------------------------------------------
   A small Java source reader: types, fields, methods, extends/implements and usage. It is a
   tolerant text scanner, not a compiler, ported unchanged from the single-file version.
   ------------------------------------------------------------------------------------------------ */

export interface ParseOptions { priv?: boolean; meth?: boolean; acc?: boolean; deps?: boolean; rels?: boolean; pkg?: boolean }
export interface JavaType {
  name: string; simple: string; kind: 'class' | 'interface' | 'abstract' | 'enum' | 'record';
  attrs: string[]; methods: string[]; ext: string[]; impl: string[];
  refs: { type: string; st: boolean }[]; deps: string[]; uses: string[]; pkg?: string;
}
/** the part of JavaType that member parsing fills in */
export type MemberSink = Pick<JavaType, 'attrs' | 'methods' | 'refs' | 'deps'> & { kind: string; simple: string; uses?: string[] };

export function balanced(s: string, i: number, o: string, c: string): number {
  let d = 0;
  for (let j = i; j < s.length; j++) { if (s[j] === o) d++; else if (s[j] === c) { d--; if (!d) return j; } }
  return s.length - 1;
}
export function splitTop(s: string): string[] {
  const parts: string[] = []; let d = 0, cur = '';
  for (const ch of s) {
    if ('<([{'.includes(ch)) d++; else if ('>)]}'.includes(ch)) d--;
    if (ch === ',' && d === 0) { parts.push(cur); cur = ''; } else cur += ch;
  }
  if (cur.trim()) parts.push(cur);
  return parts;
}
function topIndexOf(s: string, c: string): number {
  let d = 0;
  for (let i = 0; i < s.length; i++) { const ch = s[i]; if ('<([{'.includes(ch)) d++; else if ('>)]}'.includes(ch)) d--; else if (ch === c && d === 0) return i; }
  return -1;
}
/** strips comments, string and char literals, annotations, package and import lines */
export function cleanJava(src: string): string {
  let out = '', i = 0; const n = src.length;
  while (i < n) {
    const c = src[i], d = src[i + 1];
    if (c === '/' && d === '/') { while (i < n && src[i] !== '\n') i++; continue; }
    if (c === '/' && d === '*') { i += 2; while (i < n && !(src[i] === '*' && src[i + 1] === '/')) i++; i += 2; out += ' '; continue; }
    if (c === '"' && src.startsWith('"""', i)) { i += 3; while (i < n && !src.startsWith('"""', i)) { if (src[i] === '\\') i++; i++; } i += 3; out += '""'; continue; }
    if (c === '"' || c === "'") { i++; while (i < n && src[i] !== c && src[i] !== '\n') { if (src[i] === '\\') i++; i++; } i++; out += c + c; continue; }
    out += c; i++;
  }
  let res = '';
  for (let j = 0; j < out.length;) {
    if (out[j] === '@' && !/^@\s*interface\b/.test(out.slice(j, j + 14))) {
      let k = j + 1; while (k < out.length && /[\w$.]/.test(out[k])) k++;
      let m = k; while (m < out.length && /\s/.test(out[m])) m++;
      if (out[m] === '(') k = balanced(out, m, '(', ')') + 1;
      res += ' '; j = k; continue;
    }
    res += out[j++];
  }
  return res.replace(/\b(?:package|import)\b[^;{}]*;/g, ' ');
}
const TYPE_RE = /\b(class|interface|enum|record)\s+[A-Za-z_$][\w$]*/;
function scanMembers(s: string, cb: (head: string, body: string | null) => void): void {
  let i = 0, start = 0, paren = 0;
  while (i < s.length) {
    const c = s[i];
    if (c === '(') paren++;
    else if (c === ')') paren--;
    else if (paren === 0 && c === ';') { cb(s.slice(start, i), null); start = i + 1; }
    else if (paren === 0 && c === '{') {
      const head = s.slice(start, i), end = balanced(s, i, '{', '}');
      if (topIndexOf(head, '=') >= 0 && !TYPE_RE.test(head)) { i = end + 1; continue; }
      cb(head, s.slice(i + 1, end)); i = end + 1; start = i; continue;
    } else if (c === '}') { start = i + 1; }
    i++;
  }
}
const MOD_RE = /^(public|private|protected|static|final|abstract|synchronized|native|transient|volatile|default|strictfp|sealed|non-sealed)\b\s*/;
function takeMods(s: string): [Set<string>, string] { const mods = new Set<string>(); let m; while ((m = s.match(MOD_RE))) { mods.add(m[1]); s = s.slice(m[0].length); } return [mods, s]; }
function cleanType(t: string): string {
  return t.replace(/\s+/g, ' ').trim().replace(/\s*([<>,\[\]])\s*/g, '$1').replace(/,/g, ', ')
    .replace(/\b(?:[a-z_][\w$]*\.)+(?=[A-Za-z_$])/g, '').replace(/\b(extends|super)\b/g, ' $1 ').replace(/\s+/g, ' ').replace(/\?\s+/g, '? ');
}
const simpleType = (t: string): string => { const s = t.trim().replace(/<[\s\S]*$/, '').replace(/\[\]/g, '').trim(); return s.split('.').pop() as string; };
function visOf(mods: Set<string>, T: { kind: string }): string {
  if (mods.has('public')) return '+'; if (mods.has('private')) return '-'; if (mods.has('protected')) return '#';
  return T.kind === 'interface' ? '+' : '~';
}
function parseParam(p: string): { name: string; type: string } | null {
  const m = p.trim().replace(/^final\s+/, '').match(/^([\s\S]*?)\s*([A-Za-z_$][\w$]*)$/);
  if (!m || !m[1].trim()) return null;
  return { name: m[2], type: cleanType(m[1]) };
}
export function parseMemberHead(h: string, hasBody: boolean, T: MemberSink, opts: ParseOptions): void {
  h = h.replace(/\s+/g, ' ').trim(); if (!h) return;
  const [mods, s] = takeMods(h);
  if (!s) return;
  const eqAt = topIndexOf(s, '=');
  if (s.includes('(') && (eqAt < 0 || s.indexOf('(') < eqAt)) {
    const p = s.indexOf('(');
    let before = s.slice(0, p).trim();
    const params = s.slice(p + 1, balanced(s, p, '(', ')'));
    if (before[0] === '<') before = before.slice(balanced(before, 0, '<', '>') + 1).trim();
    const nm = before.match(/([A-Za-z_$][\w$]*)$/); if (!nm) return;
    const name = nm[1], ret = before.slice(0, before.length - name.length).trim();
    if (!ret && T.simple && name !== T.simple) return;
    if (/[=.]/.test(ret) || /\b(new|return|throw)\b/.test(before)) return;
    const ps = params.trim() ? splitTop(params).map(parseParam).filter((x): x is { name: string; type: string } => !!x) : [];
    ps.forEach(x => T.deps.push(x.type)); if (ret) T.deps.push(ret);
    if (opts.meth === false) return;
    const v = visOf(mods, T);
    if (!opts.priv && v === '-') return;
    if (opts.acc && ps.length <= 1 && /^(get|set|is)[A-Z]/.test(name)) return;
    const rt = ret ? cleanType(ret) : '';
    T.methods.push((mods.has('static') ? 'static ' : '') + (mods.has('abstract') ? 'abstract ' : '') + v + ' ' + name + '(' + ps.map(x => x.name + ': ' + x.type).join(', ') + ')' + (rt && rt !== 'void' ? ': ' + rt : ''));
  } else {
    if (hasBody) return;
    let decl = s; const eq = topIndexOf(decl, '='); if (eq >= 0) { collectUses(decl.slice(eq + 1), T); decl = decl.slice(0, eq); }
    const parts = splitTop(decl);
    const mm = (parts[0] || '').trim().match(/^([\s\S]*?)\s*([A-Za-z_$][\w$]*)\s*((?:\[\s*\])*)$/);
    if (!mm || !mm[1].trim()) return;
    const type = cleanType(mm[1] + (mm[3] || '').replace(/\s/g, ''));
    const names = [mm[2], ...parts.slice(1).map(x => x.trim().match(/^([A-Za-z_$][\w$]*)/)?.[1]).filter((x): x is string => !!x)];
    const v = visOf(mods, T), st = mods.has('static') || T.kind === 'interface';
    names.forEach(n => {
      T.refs.push({ type, st });
      if (opts.priv || v !== '-') T.attrs.push((st ? 'static ' : '') + v + ' ' + n + ': ' + type);
    });
  }
}
/** every capitalised name in a piece of code; javaRelations keeps the ones that are types in the import */
function collectUses(text: string, T: MemberSink): void {
  const u = T.uses || (T.uses = []);
  for (const m of text.matchAll(/\b[A-Z][\w$]*\b/g)) u.push(m[0]);
}
function parseTypeDecl(head: string, body: string | null, out: JavaType[], opts: ParseOptions): void {
  const m = head.match(/^([\s\S]*?)\b(class|interface|enum|record)\s+([A-Za-z_$][\w$]*)([\s\S]*)$/);
  if (!m || /@\s*$/.test(m[1])) return;
  const mods = new Set(m[1].split(/\s+/).filter(Boolean));
  let kind = m[2] as JavaType['kind']; if (kind === 'class' && mods.has('abstract')) kind = 'abstract';
  let rest = m[4].trim(), gen = '', comps = '';
  if (rest[0] === '<') { const j = balanced(rest, 0, '<', '>'); gen = cleanType(rest.slice(0, j + 1)); rest = rest.slice(j + 1).trim(); }
  if (rest[0] === '(') { const j = balanced(rest, 0, '(', ')'); comps = rest.slice(1, j); rest = rest.slice(j + 1).trim(); }
  const grab = (kw: string): string[] => { const g = rest.match(new RegExp('\\b' + kw + '\\b([\\s\\S]*?)(?=\\b(?:extends|implements|permits)\\b|$)')); return g ? splitTop(g[1]).map(simpleType).filter(Boolean) : []; };
  const T: JavaType = { name: m[3] + gen, simple: m[3], kind, attrs: [], methods: [], ext: grab('extends'), impl: grab('implements'), refs: [], deps: [], uses: [] };
  if (comps.trim()) splitTop(comps).map(parseParam).filter((p): p is { name: string; type: string } => !!p).forEach(p => { T.attrs.push('- ' + p.name + ': ' + p.type); T.refs.push({ type: p.type, st: false }); });
  let b = body || '';
  if (kind === 'enum') {
    let d = 0, k = 0;
    for (; k < b.length; k++) { const c = b[k]; if (c === '(' || c === '{') d++; else if (c === ')' || c === '}') d--; else if (c === ';' && d === 0) break; }
    splitTop(b.slice(0, k)).forEach(c => { const id = c.trim().match(/^([A-Za-z_$][\w$]*)/); if (id) T.attrs.push(id[1]); });
    b = b.slice(k + 1);
  }
  out.push(T);
  scanMembers(b, (h, blk) => {
    if (TYPE_RE.test(h) && /^\s*((public|private|protected|static|final|abstract|sealed|non-sealed|strictfp)\s+)*(class|interface|enum|record)\s/.test(h.replace(/\s+/g, ' ') + ' ')) { parseTypeDecl(h, blk, out, opts); return; }
    parseMemberHead(h, blk != null, T, opts);
    if (blk) collectUses(blk, T);   // method, constructor and initializer bodies: new X(), X.call(), local X vars, casts
  });
}
export function parseJava(sources: string[], opts: ParseOptions): JavaType[] {
  const types: JavaType[] = [];
  for (const src of sources) {
    const clean = cleanJava(src), from = types.length;
    const pkg = (src.replace(/\/\*[\s\S]*?\*\//g, '').match(/^\s*package\s+([\w.]+)\s*;/m) || [])[1] || '';
    scanMembers(clean, (h, blk) => { if (blk != null && TYPE_RE.test(h)) parseTypeDecl(h, blk, types, opts); });
    for (let i = from; i < types.length; i++) types[i].pkg = pkg;
  }
  const seen = new Set<string>();
  return types.filter(t => !seen.has(t.simple) && !!seen.add(t.simple));
}

export interface JavaRelation { k: string; type: 'inherit' | 'realize' | 'directed' | 'dep'; from: string; to: string; label: string; fromMult: string; toMult: string }
const COLL = new Set(['List', 'Set', 'Collection', 'Iterable', 'ArrayList', 'LinkedList', 'HashSet', 'TreeSet', 'LinkedHashSet', 'Queue', 'Deque', 'ArrayDeque', 'Stream', 'Map', 'HashMap', 'TreeMap', 'LinkedHashMap', 'ConcurrentHashMap', 'CopyOnWriteArrayList', 'SortedSet', 'NavigableSet', 'PriorityQueue', 'BlockingQueue', 'Vector']);
export function javaRelations(types: JavaType[], opts: ParseOptions): JavaRelation[] {
  const by = new Set(types.map(t => t.simple)), edges: JavaRelation[] = [], keys = new Set<string>();
  const add = (type: JavaRelation['type'], from: string, to: string, extra: { toMult?: string } = {}) => {
    const k = from + '|' + to + '|' + type;
    const ex = edges.find(e => e.k === k);
    if (ex) { if (extra.toMult === '*') ex.toMult = '*'; return; }
    edges.push({ k, type, from, to, label: '', fromMult: '', toMult: extra.toMult || '' }); keys.add(from + '|' + to);
  };
  const idents = (t: string): string[] => t.match(/[A-Za-z_$][\w$]*/g) || [];
  for (const t of types) {
    t.ext.forEach(x => by.has(x) && add('inherit', t.simple, x));
    t.impl.forEach(x => by.has(x) && add(t.kind === 'interface' ? 'inherit' : 'realize', t.simple, x));
  }
  for (const t of types) {
    for (const r of t.refs) {
      if (r.st) continue;
      const ids = idents(r.type), many = /\[\]/.test(r.type) || ids.some(i => COLL.has(i)), opt = ids.includes('Optional');
      const targets = r.type.startsWith('Map') || /^\w*Map</.test(r.type) ? ids.slice(-1) : ids;
      targets.filter(i => by.has(i)).forEach(i => add('directed', t.simple, i, { toMult: many ? '*' : opt ? '0..1' : '' }));
    }
  }
  if (opts.deps) for (const t of types) {
    const used = new Set([...t.deps.flatMap(idents), ...(t.uses || [])]);
    used.forEach(i => { if (by.has(i) && i !== t.simple && !keys.has(t.simple + '|' + i) && !keys.has(i + '|' + t.simple)) add('dep', t.simple, i); });
  }
  return edges;
}

/** Java-ish member typed into the inspector → UML notation */
export function normalizeLine(line: string, n: { kind: string; name?: string }): string[] {
  const t = line.trim();
  if (!t || (n.kind === 'enum' && /^[A-Z_][A-Z0-9_]*(\(.*\))?,?$/.test(t))) return [line];
  if (/^[+\-#~]/.test(t) || /^(static|abstract)\s+[+\-#~]/.test(t) || /\)\s*:|^\w+\s*:/.test(t)) return [line];
  const bare = t.replace(/\(.*\)/, '()');
  if (!/\s/.test(bare)) return [line];
  const T: MemberSink = { kind: n.kind === 'interface' ? 'interface' : 'class', simple: (n.name || '').replace(/<.*$/s, '').trim(), attrs: [], methods: [], refs: [], deps: [] };
  parseMemberHead(t.replace(/[;{]\s*}?\s*$/, ''), false, T, { priv: true, meth: true });
  const out = [...T.attrs, ...T.methods];
  return out.length ? out : [line];
}
