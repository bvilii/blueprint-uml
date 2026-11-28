// Adds a strict Content-Security-Policy to dist/blueprint.html after the build.
// Scripts may only run if their SHA-256 hash matches the app's own inline script, so a script or an
// event handler (onerror=, onclick=, …) that a malicious file managed to inject could not run.
// Nothing may be loaded from or sent to the network.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const file = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist', 'blueprint.html');
let html = readFileSync(file, 'utf8');

export const scriptHashes = h => [...h.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)]
  .map(m => `'sha256-${createHash('sha256').update(m[1], 'utf8').digest('base64')}'`);

const hashes = scriptHashes(html);
if (!hashes.length) throw new Error('no inline script found in dist/blueprint.html');

const policy = [
  "default-src 'none'",
  `script-src ${hashes.join(' ')}`,
  // styles: the app sets inline styles (colours, positions) and injects its own <style> blocks
  "style-src 'unsafe-inline'",
  'img-src data: blob:',
  'font-src data:',
  "connect-src 'none'",
  "media-src 'none'",
  "object-src 'none'",
  "frame-src 'none'",
  "worker-src 'none'",
  "manifest-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
].join('; ');

html = html.replace(/<meta http-equiv="Content-Security-Policy"[^>]*>\s*/i, '');
const meta = `<meta http-equiv="Content-Security-Policy" content="${policy}">`;
if (!/<meta charset="utf-8">/i.test(html)) throw new Error('no <meta charset> to place the policy after');
html = html.replace(/(<meta charset="utf-8">)/i, `$1\n${meta}`);
writeFileSync(file, html);
console.log(`✓ Content-Security-Policy added (${hashes.length} script hash${hashes.length === 1 ? '' : 'es'})`);
