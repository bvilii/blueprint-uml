import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

/* One Chrome for the whole run: every worker connects to it, and every test still gets its own
   browser context (own localStorage and IndexedDB). Chrome runs in a small detached helper
   (chrome-server.mjs) because on Windows it can take half a minute or more to shut down; the run
   ends when the last test does and the helper closes Chrome afterwards. */
export default async function globalSetup(): Promise<void> {
  const helper = fileURLToPath(new URL('./chrome-server.mjs', import.meta.url));
  const child = spawn(process.execPath, [helper, String(process.pid)], { detached: true, stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true });
  const ws = await new Promise<string>((resolve, reject) => {
    let out = '';
    child.stdout!.on('data', (d: Buffer) => { out += d; if (out.includes('\n')) resolve(out.trim()); });
    child.on('exit', code => reject(new Error(`the Chrome helper stopped (${code})`)));
  });
  child.stdout!.destroy();
  child.unref();
  process.env.BP_CHROME_WS = ws;
}
