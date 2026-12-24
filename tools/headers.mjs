// Writes dist/_headers: the security headers Cloudflare adds to every file it serves.
// The content security policy names the hash of every inline script found in the built pages, so a script that somebody
// manages to slip into a page later does not run.

import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const MAX_LINE = 2000; // Cloudflare's limit for one line of _headers, name and spaces included

// Script types a browser runs, or that the policy covers (import maps, speculation rules). Anything else is a data block.
const RUNS = /^(?:(?:application|text)\/(?:x-)?(?:java|ecma)script|text\/(?:javascript1\.[0-5]|jscript|livescript)|module|importmap|speculationrules)$/i;

// Comments first, so nothing inside one counts. Then a start tag with its attributes; quotes may hold a ">".
const TOKEN = /<!--[\s\S]*?(?:-->|$)|<([a-z][^\s/>]*)((?:"[^"]*"|'[^']*'|[^'">])*)>/gi;
const ATTRIBUTE = /([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;

/**
 * Hashes ("sha256-...") of the inline scripts in one page that a browser would run.
 * Throws on what a hash cannot cover: inline event handlers, javascript: links, scripts from another host.
 */
export function scriptHashes(html, name = 'page') {
  // Browsers turn CR LF into LF before they hash.
  const text = html.replace(/\r\n?/g, '\n');
  const hashes = [];
  TOKEN.lastIndex = 0;
  for (let m; (m = TOKEN.exec(text)); ) {
    if (!m[1]) continue;
    const tag = m[1].toLowerCase();
    const attributes = new Map();
    for (const a of m[2].matchAll(ATTRIBUTE)) {
      const key = a[1].toLowerCase();
      if (!attributes.has(key)) attributes.set(key, a[2] ?? a[3] ?? a[4] ?? '');
    }
    for (const [key, value] of attributes) {
      if (/^on[a-z]/.test(key)) throw new Error(`${name}: inline handler ${key}= on <${tag}>. The security policy blocks it; use addEventListener.`);
      if (/^[\s\0]*javascript:/i.test(value)) throw new Error(`${name}: javascript: address in ${key}= on <${tag}>. The security policy blocks it.`);
    }
    if (tag !== 'script' && tag !== 'style') continue;

    // The content of these two is plain text up to the closing tag, whatever it looks like.
    const start = TOKEN.lastIndex;
    const close = new RegExp(`</${tag}(?=[\\s/>])`, 'gi');
    close.lastIndex = start;
    const end = close.exec(text);
    if (!end) throw new Error(`${name}: <${tag}> is never closed`);
    TOKEN.lastIndex = close.lastIndex;
    if (tag === 'style') continue;

    if (attributes.has('src')) {
      if (/^\s*(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(attributes.get('src'))) {
        throw new Error(`${name}: script from another address (${attributes.get('src')}). Only our own files may run.`);
      }
      continue;
    }
    const type = attributes.get('type')?.trim();
    if (type && !RUNS.test(type)) continue;
    hashes.push(`sha256-${createHash('sha256').update(text.slice(start, end.index), 'utf8').digest('base64')}`);
  }
  return hashes;
}

async function htmlFiles(dir) {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  return entries
    .filter((e) => e.isFile() && /\.html?$/i.test(e.name))
    .map((e) => path.join(e.parentPath, e.name))
    .sort();
}

/** The policy. `connect`: whether a page has to reach our own checkout. */
export function contentSecurityPolicy(hashes, { connect = false } = {}) {
  return [
    "default-src 'none'",
    `script-src 'self'${hashes.map((h) => ` '${h}'`).join('')}`,
    // The home page has one large style block and sets styles from its script. Styles cannot run code.
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com", // our own letters (site/glowa-isik.woff2) and Google's
    "img-src 'self' data:", // data: is the film grain, drawn in the page itself
    "media-src 'self'",
    `connect-src ${connect ? "'self'" : "'none'"}`,
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
    'upgrade-insecure-requests',
  ].join('; ');
}

// Browser features neither the site nor Stripe's page (which is a separate page, not a frame) needs from us.
const OFF = ['accelerometer', 'camera', 'display-capture', 'geolocation', 'gyroscope', 'hid', 'magnetometer', 'microphone', 'midi', 'payment', 'serial', 'usb'];

export async function writeHeaders({ distDir, catalog }) {
  const hashes = new Set();
  for (const file of await htmlFiles(distDir)) {
    for (const hash of scriptHashes(await readFile(file, 'utf8'), path.relative(distDir, file))) hashes.add(hash);
  }
  const connect = catalog.products.some((p) => p.status === 'live' && p.buy?.channel === 'stripe');
  const headers = {
    'Content-Security-Policy': contentSecurityPolicy([...hashes].sort(), { connect }),
    'Strict-Transport-Security': 'max-age=31536000',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'X-Frame-Options': 'DENY',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Permissions-Policy': OFF.map((f) => `${f}=()`).join(', '),
  };
  const lines = Object.entries(headers).map(([name, value]) => `  ${name}: ${value}`);
  const long = lines.find((line) => line.length > MAX_LINE);
  if (long) {
    throw new Error(`_headers: a line of ${long.length} characters, Cloudflare allows ${MAX_LINE}. Move inline scripts into files: ${long.slice(0, 40)}...`);
  }
  await writeFile(path.join(distDir, '_headers'), `# Written by tools/headers.mjs. Do not edit.\n/*\n${lines.join('\n')}\n`);
}
