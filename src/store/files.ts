/* ------------------------------------------------------------------------------------------------
   Saving and opening files. Chrome and Edge have the File System Access API: the first save asks
   where to save, later saves write to the same file. Elsewhere Save downloads the file and Open
   uses a normal file picker.
   ------------------------------------------------------------------------------------------------ */

type FileHandle = {
  name: string;
  getFile(): Promise<File>;
  createWritable(): Promise<{ write(data: string | Blob): Promise<void>; close(): Promise<void> }>;
  queryPermission?(o: { mode: 'readwrite' | 'read' }): Promise<PermissionState>;
  requestPermission?(o: { mode: 'readwrite' | 'read' }): Promise<PermissionState>;
};

const w = window as any;
export const canPickFiles = (): boolean => typeof w.showSaveFilePicker === 'function' && typeof w.showOpenFilePicker === 'function';

const TYPES = [{ description: 'Blueprint project', accept: { 'application/json': ['.json'] } }];

export const projectFileName = (name: string): string =>
  ((name || 'project').trim().replace(/[\\/:*?"<>|]+/g, '').replace(/\s+/g, '-') || 'project') + '.blueprint.json';

/** Writes text to the remembered file, asking for a file the first time. Returns the handle used, or null if downloaded. */
export async function saveText(text: string, suggested: string, handle: FileHandle | null, forceNew = false): Promise<FileHandle | null> {
  if (!canPickFiles()) { download(suggested, text, 'application/json'); return null; }
  let h = forceNew ? null : handle;
  if (h) {
    const ok = await ensurePermission(h, 'readwrite');
    if (!ok) h = null;
  }
  if (!h) h = (await w.showSaveFilePicker({ suggestedName: suggested, types: TYPES })) as FileHandle;
  const out = await h.createWritable();
  await out.write(text);
  await out.close();
  return h;
}

/** Asks for a project file. Returns its text, name and (where supported) a handle for saving back. */
export async function pickProjectFile(maxBytes: number): Promise<{ text: string; name: string; handle: FileHandle | null } | null> {
  const tooBig = (f: File) => { if (f.size > maxBytes) throw new Error(`${f.name} is larger than ${Math.round(maxBytes / 2 ** 20)} MB.`); };
  if (canPickFiles()) {
    const [h] = (await w.showOpenFilePicker({ types: TYPES, multiple: false })) as FileHandle[];
    const f = await h.getFile(); tooBig(f);
    return { text: await f.text(), name: f.name, handle: h };
  }
  const f = await pickWithInput('#projectInput');
  if (f) tooBig(f);
  return f ? { text: await f.text(), name: f.name, handle: null } : null;
}

async function ensurePermission(h: FileHandle, mode: 'readwrite' | 'read'): Promise<boolean> {
  try {
    if (!h.queryPermission) return true;
    if ((await h.queryPermission({ mode })) === 'granted') return true;
    return (await h.requestPermission?.({ mode })) === 'granted';
  } catch { return false; }
}

function pickWithInput(sel: string): Promise<File | null> {
  return new Promise(res => {
    const input = document.querySelector(sel) as HTMLInputElement;
    const done = () => { const f = input.files?.[0] || null; input.value = ''; input.removeEventListener('change', done); res(f); };
    input.addEventListener('change', done);
    input.click();
  });
}

export function download(filename: string, data: string | Blob, mime: string): void {
  const blob = data instanceof Blob ? data : new Blob([data], { type: mime });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = filename;
  document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
}

export type { FileHandle };
