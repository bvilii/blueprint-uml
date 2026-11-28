/* ------------------------------------------------------------------------------------------------
   Browser storage. IndexedDB first (it can also remember a saved-file handle), localStorage if
   IndexedDB is unavailable (e.g. some browsers block it for pages opened from disk), and a plain
   in-memory map as the last resort so the editor still works, just without autosave.
   ------------------------------------------------------------------------------------------------ */

export interface KV {
  kind: 'indexeddb' | 'localstorage' | 'memory';
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  del(key: string): Promise<void>;
  /** remembered file handles (IndexedDB only; structured-clonable objects) */
  getHandle(key: string): Promise<unknown>;
  setHandle(key: string, handle: unknown): Promise<void>;
}

const DB = 'blueprint-uml', STORE = 'kv', HANDLES = 'handles';

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
}

async function openIdb(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') throw new Error('no indexedDB');
  return await new Promise<IDBDatabase>((res, rej) => {
    const r = indexedDB.open(DB, 1);
    const timer = setTimeout(() => rej(new Error('indexedDB open timed out')), 3000);
    r.onupgradeneeded = () => { const db = r.result; db.createObjectStore(STORE); db.createObjectStore(HANDLES); };
    r.onsuccess = () => { clearTimeout(timer); res(r.result); };
    r.onerror = () => { clearTimeout(timer); rej(r.error); };
    r.onblocked = () => { clearTimeout(timer); rej(new Error('indexedDB blocked')); };
  });
}

function idbKV(db: IDBDatabase): KV {
  const tx = (store: string, mode: IDBTransactionMode) => db.transaction(store, mode).objectStore(store);
  return {
    kind: 'indexeddb',
    get: async k => ((await req(tx(STORE, 'readonly').get(k))) as string | undefined) ?? null,
    set: async (k, v) => { await req(tx(STORE, 'readwrite').put(v, k)); },
    del: async k => { await req(tx(STORE, 'readwrite').delete(k)); },
    getHandle: async k => (await req(tx(HANDLES, 'readonly').get(k))) ?? null,
    setHandle: async (k, h) => { await req(tx(HANDLES, 'readwrite').put(h, k)); },
  };
}

function lsKV(): KV {
  // probe: localStorage can exist and still throw (privacy settings, sandboxed or file:// pages in some browsers)
  const probe = '__bp_probe__';
  localStorage.setItem(probe, '1'); localStorage.removeItem(probe);
  return {
    kind: 'localstorage',
    get: async k => localStorage.getItem(k),
    set: async (k, v) => { localStorage.setItem(k, v); },
    del: async k => { localStorage.removeItem(k); },
    getHandle: async () => null,
    setHandle: async () => {},
  };
}

function memoryKV(): KV {
  const m = new Map<string, string>();
  return {
    kind: 'memory',
    get: async k => m.get(k) ?? null,
    set: async (k, v) => { m.set(k, v); },
    del: async k => { m.delete(k); },
    getHandle: async () => null,
    setHandle: async () => {},
  };
}

export async function openKV(): Promise<KV> {
  try {
    const kv = idbKV(await openIdb());
    await kv.set('__probe__', '1'); await kv.del('__probe__');
    return kv;
  } catch { /* fall through */ }
  try { return lsKV(); } catch { /* fall through */ }
  return memoryKV();
}

/* small synchronous preferences (theme, last relationship type, inspector position) */
export const prefs = {
  get(k: string): string | null { try { return localStorage.getItem('bp1.' + k); } catch { return null; } },
  set(k: string, v: string): void { try { localStorage.setItem('bp1.' + k, v); } catch { /* not kept */ } },
};
