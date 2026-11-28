/* ------------------------------------------------------------------------------------------------
   Reads the .java entries of a .zip with the browser's own inflater (DecompressionStream).
   A zip can be made to unpack into gigabytes (a "zip bomb"), so everything is limited: the archive
   size, the number of entries, and the unpacked size of each file and of all files together.
   Unpacking is counted chunk by chunk and stops as soon as a limit is passed.
   ------------------------------------------------------------------------------------------------ */

export interface ZipLimits { maxZipBytes: number; maxEntries: number; maxFileBytes: number; maxTotalBytes: number }
export const ZIP_LIMITS: ZipLimits = { maxZipBytes: 100 * 2 ** 20, maxEntries: 20_000, maxFileBytes: 5 * 2 ** 20, maxTotalBytes: 50 * 2 ** 20 };

export class ZipLimitError extends Error {}
const mb = (n: number) => Math.round(n / 2 ** 20) + ' MB';

/** Inflates raw deflate data, giving up as soon as more than `max` bytes come out. */
async function inflateLimited(data: Uint8Array, max: number): Promise<Uint8Array | null> {
  const reader = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > max) { await reader.cancel(); return null; }
    parts.push(value);
  }
  const out = new Uint8Array(total);
  let o = 0; for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

export async function unzipJava(file: Blob, limits: ZipLimits = ZIP_LIMITS): Promise<{ path: string; text: string }[]> {
  if (file.size > limits.maxZipBytes) throw new ZipLimitError(`The zip is larger than ${mb(limits.maxZipBytes)}.`);
  const buf = new Uint8Array(await file.arrayBuffer()), dv = new DataView(buf.buffer), dec = new TextDecoder();
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('not a zip');
  const out: { path: string; text: string }[] = [], count = dv.getUint16(eocd + 10, true);
  if (count > limits.maxEntries) throw new ZipLimitError(`The zip has more than ${limits.maxEntries} entries.`);
  let p = dv.getUint32(eocd + 16, true), total = 0;
  for (let n = 0; n < count && p + 46 <= buf.length && dv.getUint32(p, true) === 0x02014b50; n++) {
    const method = dv.getUint16(p + 10, true), size = dv.getUint32(p + 20, true), declared = dv.getUint32(p + 24, true);
    const nameLen = dv.getUint16(p + 28, true), extraLen = dv.getUint16(p + 30, true), commentLen = dv.getUint16(p + 32, true), local = dv.getUint32(p + 42, true);
    const name = dec.decode(buf.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + commentLen;
    if (!/\.java$/i.test(name) || /(^|\/)__MACOSX\//.test(name)) continue;
    // the declared size is only a hint (it can lie); the real check happens while unpacking
    if (declared > limits.maxFileBytes) throw new ZipLimitError(`${name} unpacks to more than ${mb(limits.maxFileBytes)}.`);
    if (local + 30 > buf.length) continue;
    const start = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true), data = buf.subarray(start, start + size);
    const room = Math.min(limits.maxFileBytes, limits.maxTotalBytes - total);
    let bytes: Uint8Array | null = null;
    if (method === 0) bytes = data.length <= room ? data : null;
    else if (method === 8 && typeof DecompressionStream === 'function') bytes = await inflateLimited(data, room);
    else continue;
    if (!bytes) throw new ZipLimitError(total + room >= limits.maxTotalBytes
      ? `The zip unpacks to more than ${mb(limits.maxTotalBytes)} of Java source.`
      : `${name} unpacks to more than ${mb(limits.maxFileBytes)}.`);
    total += bytes.length;
    out.push({ path: name, text: dec.decode(bytes) });
  }
  return out;
}
