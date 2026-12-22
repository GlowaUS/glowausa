import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { afterEach, beforeEach, mock, test } from 'node:test';
import worker from '../../server/worker.js';
import { checkoutEnv, checkoutRequest, fakeLimiter, ORIGIN, sign, TEST_KEY, WEBHOOK_SECRET } from './helpers.mjs';

// The adapter uses the real defaults, so the network is replaced for the whole file: any call would be a failure.
let lines;
beforeEach(() => {
  lines = [];
  mock.method(console, 'log', (l) => lines.push(l));
  mock.method(globalThis, 'fetch', () => assert.fail('no network in tests'));
});
afterEach(() => mock.restoreAll());

const call = async (request, env = checkoutEnv()) => {
  const response = await worker.fetch(request, env, {});
  return { status: response.status, body: await response.json() };
};

test('routes exactly two addresses', async () => {
  assert.equal((await call(checkoutRequest({ items: [{ id: 'cozy-wave-lamp', qty: 1 }] }))).status, 400);
  for (const p of ['/api/', '/api/checkout/', '/api/Checkout', '/api/checkout2', '/api/x/checkout', '/api/stripe-webhook/', '/nothing']) {
    assert.deepEqual(await call(new Request(ORIGIN + p, { method: 'POST' })), { status: 404, body: { error: 'not_found' } }, p);
  }
});
test('webhook reaches its handler', async () => {
  const body = JSON.stringify({ id: 'evt_1', object: 'event', type: 'x', livemode: false });
  const t = Math.floor(Date.now() / 1000);
  const request = new Request(`${ORIGIN}/api/stripe-webhook`, { method: 'POST', body, headers: { 'stripe-signature': `t=${t},v1=${sign(body, t)}` } });
  assert.equal((await call(request, { ENVIRONMENT: 'preview', SITE_ORIGIN: ORIGIN, STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET })).status, 200);
});
test('an uncaught error is a plain 500 and the log has only its kind', async () => {
  const env = { SITE_ORIGIN: ORIGIN, get CHECKOUT_ENABLED() { throw new RangeError(`boom ${TEST_KEY}`); } };
  assert.deepEqual(await call(checkoutRequest(), env), { status: 500, body: { error: 'internal' } });
  assert.deepEqual(lines, ['api error type=RangeError']);
});
test('the limiter is part of checkout: over the limit is 429', async () => {
  assert.equal((await call(checkoutRequest(), checkoutEnv({ CHECKOUT_LIMITER: fakeLimiter(() => ({ success: false })) }))).status, 429);
});

test('on any other address there is no API at all, whatever the method or the settings', async () => {
  const body = JSON.stringify({ id: 'evt_1', object: 'event', type: 'x', livemode: false });
  const t = Math.floor(Date.now() / 1000);
  const hosts = ['https://abc123-glowa.shop.workers.dev', 'https://www.glowausa.com', 'http://glowausa.com', 'https://glowausa.com:8443', 'https://glowausa.com.evil.example'];
  for (const at of hosts) {
    const requests = [
      checkoutRequest(undefined, { at }),
      checkoutRequest(undefined, { at, method: 'GET' }),
      new Request(`${at}/api/stripe-webhook`, { method: 'POST', body, headers: { 'stripe-signature': `t=${t},v1=${sign(body, t)}` } }),
    ];
    for (const request of requests) {
      assert.deepEqual(await call(request, checkoutEnv({ STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET })), { status: 404, body: { error: 'not_found' } }, at);
    }
    assert.equal((await worker.fetch(new Request(`${at}/music.mp3`), { ...checkoutEnv(), ...media }, {})).status, 200, 'media is served anywhere');
  }
});
test('no SITE_ORIGIN: no API', async () => {
  for (const SITE_ORIGIN of [undefined, '']) assert.equal((await call(checkoutRequest(), checkoutEnv({ SITE_ORIGIN }))).status, 404);
});

const media = { ASSETS: { fetch: async () => new Response('0123456789', { headers: { 'content-type': 'audio/mpeg' } }) } };
test('music and videos at any depth go to the media handler', async () => {
  for (const p of ['/music.mp3', '/gate.mp4', '/later-product.mp4', '/a/b.mp4', '/music.mp3?x=1']) {
    const response = await worker.fetch(new Request(ORIGIN + p, { headers: { range: 'bytes=2-3' } }), media, {});
    assert.equal(response.status, 206, p);
    assert.equal(await response.text(), '23');
  }
});
test('nothing else does: other files, names in the query, media names under /api/', async () => {
  for (const p of ['/x.mp3.html', '/xmp4', '/index.html?f=music.mp3', '/api/music.mp3', '/api/checkout/x.mp4']) {
    assert.equal((await call(new Request(ORIGIN + p), media)).status, 404, p);
  }
});
test('media works with checkout off and no settings; a broken file store is a plain 500', async () => {
  assert.equal((await worker.fetch(new Request(`${ORIGIN}/music.mp3`), media, {})).status, 200);
  assert.deepEqual(await call(new Request(`${ORIGIN}/music.mp3`), {}), { status: 500, body: { error: 'internal' } });
});

const readConfig = async () => {
  const text = await readFile(new URL('../../wrangler.jsonc', import.meta.url), 'utf8');
  return JSON.parse(text.replace(/^\s*\/\/.*$/gm, '').replace(/,(\s*[}\]])/g, '$1'));
};
test('wrangler.jsonc sends every media file of the site through the Worker', async () => {
  const { assets } = await readConfig();
  assert.equal(assets.binding, 'ASSETS');
  const files = (await readdir(new URL('../../site/', import.meta.url))).filter((f) => /\.(mp3|mp4|m4a|webm|mov|ogg|wav)$/i.test(f));
  assert.ok(files.length >= 3);
  for (const f of files) assert.ok(assets.run_worker_first.includes(`/*${f.slice(f.lastIndexOf('.'))}`), f);
});
test('wrangler.jsonc: no public address for old versions, a limiter everywhere, a fresh build, test settings in previews', async () => {
  const c = await readConfig();
  assert.equal(c.preview_urls, false);
  assert.equal(c.workers_dev, false);
  assert.deepEqual(c.build, { command: 'node tools/build.mjs' });
  for (const part of [c, c.previews]) {
    assert.equal(part.ratelimits.length, 1);
    assert.equal(part.ratelimits[0].name, 'CHECKOUT_LIMITER');
    assert.deepEqual(part.ratelimits[0].simple, { limit: 10, period: 60 });
  }
  assert.notEqual(c.ratelimits[0].namespace_id, c.previews.ratelimits[0].namespace_id);
  assert.equal(c.vars.ENVIRONMENT, 'production');
  assert.notEqual(c.previews.vars.ENVIRONMENT, 'production');
  assert.ok(![c.vars, c.previews.vars].some((v) => 'STRIPE_SECRET_KEY' in v || 'STRIPE_WEBHOOK_SECRET' in v), 'secrets do not belong here');
});
