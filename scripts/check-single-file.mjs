// Fails the build unless dist/ holds exactly one self-contained HTML file:
// no external scripts, stylesheets, fonts or images, and no code that could reach the network.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
const problems = [];

const files = readdirSync(dist, { recursive: true }).filter(f => statSync(join(dist, f)).isFile());
if (files.length !== 1 || files[0] !== 'blueprint.html') problems.push(`dist/ must contain only blueprint.html, found: ${files.join(', ') || 'nothing'}`);

const html = readFileSync(join(dist, 'blueprint.html'), 'utf8');

// references to anything outside the file
const external = [
  [/<script\b[^>]*\bsrc\s*=/i, 'a <script src=…>'],
  [/<link\b(?![^>]*\bhref\s*=\s*["']data:)[^>]*\bhref\s*=/i, 'a <link href=…> that is not a data: URI'],
  [/<img\b[^>]*\bsrc\s*=\s*["'](?!data:)/i, 'an <img> that is not a data: URI'],
  [/@import\s+(url\()?["']?(?!data:)/i, 'a CSS @import'],
  [/url\(\s*["']?(?!data:|#|["']?\))(https?:|\/\/|\.\/|\.\.\/|\/)/i, 'a CSS url() pointing outside the file'],
];
for (const [re, what] of external) if (re.test(html)) problems.push(`found ${what}`);

// code that talks to the network
const network = [/\bfetch\s*\(/, /\bXMLHttpRequest\b/, /\bWebSocket\b/, /\bEventSource\b/, /\bsendBeacon\b/, /\bimportScripts\b/, /\bimport\s*\(\s*["'`]/];
for (const re of network) if (re.test(html)) problems.push(`found network code: ${re}`);

// web addresses: only harmless XML namespaces are allowed
const allowed = new Set(['http://www.w3.org/2000/svg', 'http://www.w3.org/1999/xlink', 'http://www.w3.org/1999/xhtml', 'http://www.w3.org/XML/1998/namespace', 'http://www.w3.org/2000/xmlns/']);
const urls = [...new Set(html.match(/https?:\/\/[^\s"'`)<>\\]+/g) || [])].filter(u => !allowed.has(u));
if (urls.length) problems.push('found web addresses: ' + urls.join(', '));

// Content-Security-Policy: present, strict, first in <head>, and covering exactly the inline scripts
const cspTag = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]*)">/i);
if (!cspTag) problems.push('the Content-Security-Policy meta tag is missing (scripts/add-csp.mjs)');
else {
  const csp = cspTag[1], dir = name => (csp.split(';').map(d => d.trim()).find(d => d.startsWith(name + ' ')) || '').slice(name.length + 1);
  for (const [d, v] of [['default-src', "'none'"], ['connect-src', "'none'"], ['form-action', "'none'"], ['base-uri', "'none'"], ['object-src', "'none'"], ['font-src', 'data:'], ['img-src', 'data: blob:']])
    if (dir(d) !== v) problems.push(`CSP ${d} must be ${v}, is "${dir(d)}"`);
  const scriptSrc = dir('script-src').split(/\s+/).filter(Boolean);
  if (!scriptSrc.length || scriptSrc.some(x => !/^'sha256-[A-Za-z0-9+/=]+'$/.test(x))) problems.push(`CSP script-src must list only script hashes, is "${dir('script-src')}"`);
  const actual = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)].map(m => `'sha256-${createHash('sha256').update(m[1], 'utf8').digest('base64')}'`);
  for (const h of actual) if (!scriptSrc.includes(h)) problems.push('an inline script is not covered by the CSP hash');
  if (html.indexOf(cspTag[0]) > html.search(/<script\b|<style\b|<link\b/i)) problems.push('the CSP meta tag must come before any script, style or link');
}
// no inline event handlers or javascript: links in the markup (outside scripts and styles)
const markup = html.replace(/<script\b[\s\S]*?<\/script>/gi, '').replace(/<style\b[\s\S]*?<\/style>/gi, '');
if (/<[^>]+\son[a-z]+\s*=/i.test(markup)) problems.push('found an inline event handler attribute (on…=) in the markup');
if (/javascript:/i.test(markup)) problems.push('found a javascript: URL in the markup');

const kb = (statSync(join(dist, 'blueprint.html')).size / 1024).toFixed(0);
if (problems.length) {
  console.error('\n✗ single-file check failed:\n  - ' + problems.join('\n  - ') + '\n');
  process.exit(1);
}
console.log(`✓ single-file check passed: dist/blueprint.html (${kb} KB) references nothing outside itself`);
