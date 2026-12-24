import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { scriptHashes, writeHeaders } from '../../tools/headers.mjs';

const sha = (s) => `sha256-${createHash('sha256').update(s).digest('base64')}`;
const catalog = (channel = 'etsy') => ({ products: [{ status: 'live', buy: { channel } }] });

/** Writes the pages into a temporary dist folder and returns the finished _headers, one entry per header. */
async function build(t, pages, cat = catalog()) {
  const distDir = await mkdtemp(path.join(tmpdir(), 'glowa-headers-'));
  t.after(() => rm(distDir, { recursive: true, force: true }));
  for (const [name, html] of Object.entries(pages)) {
    await mkdir(path.dirname(path.join(distDir, name)), { recursive: true });
    await writeFile(path.join(distDir, name), html);
  }
  await writeHeaders({ distDir, catalog: cat });
  const text = await readFile(path.join(distDir, '_headers'), 'utf8');
  const rule = text.split('\n').filter((l) => l && !l.startsWith('#'));
  assert.equal(rule[0], '/*');
  const headers = Object.fromEntries(rule.slice(1).map((l) => [l.trim().split(': ')[0], l.slice(l.indexOf(': ') + 2)]));
  const policy = Object.fromEntries(headers['Content-Security-Policy'].split('; ').map((d) => [d.split(' ')[0], d.split(' ').slice(1)]));
  return { text, headers, policy };
}

test('hashes match node:crypto, from every page, each once', async (t) => {
  const a = 'let a = "<b onclick=1>";\n', b = '\nimport "/x.js"\n';
  const { policy } = await build(t, {
    'index.html': `<!doctype html><script>${a}</script>`,
    'shop/x/index.html': `<script type="module">${b}</script><SCRIPT type='text/javascript' data-x="a>b">${a}</SCRIPT >`,
  });
  assert.deepEqual(policy['script-src'], ["'self'", ...[sha(a), sha(b)].sort().map((h) => `'${h}'`)]);
});
test('CR LF is hashed the way a browser hashes it', () => assert.deepEqual(scriptHashes('<script>\r\na\r\n</script>'), [sha('\na\n')]));
test('data blocks, our own script files and commented-out scripts are skipped', () => {
  assert.deepEqual(scriptHashes('<script type="application/ld+json">{"a":1}</script><script src="/assets/a.js" defer></script><!-- <script>x</script> <b onclick="x"> -->'), []);
});
test('import maps are covered by the policy, so they are hashed', () => assert.equal(scriptHashes('<script type="importmap">{}</script>').length, 1));
test('what a hash cannot cover stops the build', () => {
  for (const html of ['<button onclick="buy()">', '<img src=x\nONERROR=alert(1)>', "<body data-a='>' onload='x'>", '<svg/onload=x>']) assert.throws(() => scriptHashes(html), /inline handler/, html);
  assert.throws(() => scriptHashes('<a href=" JavaScript:x">'), /javascript:/);
  assert.throws(() => scriptHashes('<script src="https://cdn.example/x.js"></script>'), /another address/);
  assert.throws(() => scriptHashes('<script src="//cdn.example/x.js"></script>'), /another address/);
  assert.throws(() => scriptHashes('<script>x'), /never closed/);
});
test('words like "once" or handlers inside text and styles do not count', () => {
  assert.deepEqual(scriptHashes('<p title="onclick=">onclick="x"</p><style>a[onclick="x"]{}</style><a data-onclick="x" href="/on">x</a>'), []);
});
test('the policy is strict', async (t) => {
  const { policy, headers } = await build(t, { 'index.html': '<script>1</script>' });
  assert.ok(!policy['script-src'].some((s) => /unsafe|http|\*|data:/.test(s)));
  for (const d of ['default-src', 'connect-src', 'object-src', 'base-uri', 'form-action', 'frame-ancestors']) assert.deepEqual(policy[d], ["'none'"], d);
  assert.deepEqual(policy['font-src'], ["'self'", 'https://fonts.gstatic.com'], 'our own font file and Google fonts, nothing else');
  assert.ok('upgrade-insecure-requests' in policy);
  assert.equal(headers['Strict-Transport-Security'], 'max-age=31536000');
  assert.equal(headers['X-Content-Type-Options'], 'nosniff');
  assert.equal(headers['X-Frame-Options'], 'DENY');
  assert.equal(headers['Referrer-Policy'], 'strict-origin-when-cross-origin');
  assert.equal(headers['Cross-Origin-Opener-Policy'], 'same-origin');
  assert.match(headers['Permissions-Policy'], /camera=\(\)/);
});
test('pages may call our server only when a live product sells through Stripe', async (t) => {
  assert.deepEqual((await build(t, { 'index.html': '' }, catalog('stripe'))).policy['connect-src'], ["'self'"]);
});
test('a line over 2,000 characters stops the build', async (t) => {
  const many = Array.from({ length: 40 }, (_, i) => `<script>${i}</script>`).join('');
  await assert.rejects(build(t, { 'index.html': many }), /Cloudflare allows 2000/);
});
test('the real home page has exactly two inline scripts to allow: the film and shop, and the stage', async (t) => {
  const html = await readFile(new URL('../../site/index.html', import.meta.url), 'utf8');
  assert.equal(scriptHashes(html).length, 2); // kept apart on purpose: if one of them fails, the other still runs
  const { text } = await build(t, { 'index.html': html });
  assert.ok(Math.max(...text.split('\n').map((l) => l.length)) <= 2000);
});
