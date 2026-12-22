import assert from 'node:assert/strict';
import { test } from 'node:test';
import { handleCheckout, STRIPE_VERSION } from '../../server/checkout.js';
import { catalog, checkoutEnv, checkoutRequest, fakeLimiter, fakeStripe, LIVE_KEY, LIVE_RESTRICTED, ORIGIN, PAGE, SHIPPING, TEST_KEY, TEST_RESTRICTED } from './helpers.mjs';

const NOW_MS = 1_800_000_000_999;

/** Runs one request and checks what must hold for every answer: the headers, and no key in the body or the log. */
async function run(request, { env = checkoutEnv(), stripe = fakeStripe(), cat = catalog(), ...deps } = {}) {
  const lines = [];
  const response = await handleCheckout(request, env, { fetch: stripe.fetch, catalog: cat, log: (l) => lines.push(l), randomId: () => 'id-1', now: () => NOW_MS, ...deps });
  const text = await response.text();
  for (const key of [env.STRIPE_SECRET_KEY, TEST_KEY, LIVE_KEY]) {
    if (key) assert.ok(!(text + lines.join('\n')).includes(key), 'the key must never be in the answer or the log');
  }
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.match(response.headers.get('content-type'), /^application\/json/);
  assert.equal(response.headers.get('access-control-allow-origin'), null);
  return { status: response.status, body: JSON.parse(text), headers: response.headers, lines, calls: stripe.calls };
}

const fields = (call) => Object.fromEntries(new URLSearchParams(call.init.body));

test('happy path: exact form fields, headers and answer', async () => {
  const r = await run(checkoutRequest({ items: [{ id: 'vase', qty: 3 }, { id: 'home-lamp', qty: 1 }] }));
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { url: PAGE });
  assert.equal(r.calls.length, 1);
  const { url, init } = r.calls[0];
  assert.equal(url, 'https://api.stripe.com/v1/checkout/sessions');
  assert.equal(init.method, 'POST');
  assert.equal(init.redirect, 'error');
  assert.ok(init.signal instanceof AbortSignal);
  assert.deepEqual(init.headers, {
    Authorization: `Bearer ${TEST_KEY}`,
    'Content-Type': 'application/x-www-form-urlencoded',
    'Stripe-Version': STRIPE_VERSION,
    'Idempotency-Key': 'id-1',
  });
  assert.equal(STRIPE_VERSION, '2026-12-16.endive');
  assert.deepEqual(fields(r.calls[0]), {
    mode: 'payment',
    expires_at: '1800003600', // 60 minutes later, whole seconds
    'line_items[0][quantity]': '3',
    'line_items[0][price_data][currency]': 'usd',
    'line_items[0][price_data][unit_amount]': '2500',
    'line_items[0][price_data][product_data][name]': 'Vase & “Bud”',
    'line_items[0][price_data][product_data][metadata][product_id]': 'vase',
    'line_items[1][quantity]': '1',
    'line_items[1][price_data][currency]': 'usd',
    'line_items[1][price_data][unit_amount]': '4969',
    'line_items[1][price_data][product_data][name]': 'Home Lamp',
    'line_items[1][price_data][product_data][metadata][product_id]': 'home-lamp',
    success_url: `${ORIGIN}/thanks/`,
    cancel_url: `${ORIGIN}/shop/vase/`,
    'shipping_address_collection[allowed_countries][0]': 'US',
    'shipping_options[0][shipping_rate_data][type]': 'fixed_amount',
    'shipping_options[0][shipping_rate_data][display_name]': 'Standard',
    'shipping_options[0][shipping_rate_data][fixed_amount][amount]': '799',
    'shipping_options[0][shipping_rate_data][fixed_amount][currency]': 'usd',
    'shipping_options[0][shipping_rate_data][delivery_estimate][minimum][unit]': 'business_day',
    'shipping_options[0][shipping_rate_data][delivery_estimate][minimum][value]': '3',
    'shipping_options[0][shipping_rate_data][delivery_estimate][maximum][unit]': 'business_day',
    'shipping_options[0][shipping_rate_data][delivery_estimate][maximum][value]': '7',
    'metadata[items]': 'vase x3, home-lamp x1',
  });
});

test('home product goes back to the home page', async () => {
  const r = await run(checkoutRequest());
  assert.equal(fields(r.calls[0]).cancel_url, `${ORIGIN}/`);
});

test('shipping and automatic tax add their fields, and only when set', async () => {
  const cat = catalog({ automaticTax: true, shipping: { label: 'Standard', amount: 799, minDays: 3, maxDays: 7 }, allowedCountries: ['US', 'CA'] });
  const f = fields((await run(checkoutRequest(), { cat })).calls[0]);
  const rate = 'shipping_options[0][shipping_rate_data]';
  const expected = {
    'automatic_tax[enabled]': 'true',
    'line_items[0][price_data][tax_behavior]': 'exclusive',
    [`${rate}[type]`]: 'fixed_amount',
    [`${rate}[display_name]`]: 'Standard',
    [`${rate}[fixed_amount][amount]`]: '799',
    [`${rate}[fixed_amount][currency]`]: 'usd',
    [`${rate}[delivery_estimate][minimum][unit]`]: 'business_day',
    [`${rate}[delivery_estimate][minimum][value]`]: '3',
    [`${rate}[delivery_estimate][maximum][unit]`]: 'business_day',
    [`${rate}[delivery_estimate][maximum][value]`]: '7',
    [`${rate}[tax_behavior]`]: 'exclusive',
    [`${rate}[tax_code]`]: 'txcd_92010001',
    'shipping_address_collection[allowed_countries][1]': 'CA',
  };
  for (const [k, v] of Object.entries(expected)) assert.equal(f[k], v, k);
});

const item = (over) => ({ items: [{ id: 'home-lamp', qty: 1, ...over }] });
const REFUSED = [
  ['GET', 405, checkoutRequest(undefined, { method: 'GET' })],
  ['PUT', 405, checkoutRequest(undefined, { method: 'PUT' })],
  ['OPTIONS', 405, checkoutRequest(undefined, { method: 'OPTIONS' })],
  ['address of an old version', 404, checkoutRequest(undefined, { at: 'https://abc123-glowa.shop.workers.dev' })],
  ['www address', 404, checkoutRequest(undefined, { at: 'https://www.glowausa.com' })],
  ['http address', 404, checkoutRequest(undefined, { at: 'http://glowausa.com' })],
  ['content type missing', 415, checkoutRequest(new TextEncoder().encode('{}'), { headers: { 'content-type': null } })],
  ['content type text/plain', 415, checkoutRequest(undefined, { headers: { 'content-type': 'text/plain' } })],
  ['content type form', 415, checkoutRequest(undefined, { headers: { 'content-type': 'application/x-www-form-urlencoded' } })],
  ['origin missing', 403, checkoutRequest(undefined, { headers: { origin: null } })],
  ['origin null', 403, checkoutRequest(undefined, { headers: { origin: 'null' } })],
  ['origin of another site', 403, checkoutRequest(undefined, { headers: { origin: 'https://evil.example' } })],
  ['origin that only starts like ours', 403, checkoutRequest(undefined, { headers: { origin: `${ORIGIN}.evil.example` } })],
  ['origin http', 403, checkoutRequest(undefined, { headers: { origin: 'http://glowausa.com' } })],
  ['sec-fetch-site cross-site', 403, checkoutRequest(undefined, { headers: { 'sec-fetch-site': 'cross-site' } })],
  ['sec-fetch-site same-site', 403, checkoutRequest(undefined, { headers: { 'sec-fetch-site': 'same-site' } })],
  ['body over 2 KB', 413, checkoutRequest(JSON.stringify({ items: [] }) + ' '.repeat(2048))],
  ['Content-Length over 2 KB', 413, checkoutRequest(undefined, { headers: { 'content-length': '5000' } })],
  ['empty body', 400, checkoutRequest('')],
  ['not JSON', 400, checkoutRequest('{items:')],
  ['bad UTF-8', 400, checkoutRequest(Uint8Array.of(0x22, 0xff, 0x22))],
  ['null', 400, checkoutRequest('null')],
  ['array', 400, checkoutRequest([])],
  ['no items', 400, checkoutRequest({})],
  ['items not a list', 400, checkoutRequest({ items: { 0: { id: 'home-lamp', qty: 1 } } })],
  ['zero items', 400, checkoutRequest({ items: [] })],
  ['too many items', 400, checkoutRequest({ items: ['home-lamp', 'vase', 'third'].map((id) => ({ id, qty: 1 })) })],
  ['same id twice', 400, checkoutRequest({ items: [{ id: 'vase', qty: 1 }, { id: 'vase', qty: 1 }] })],
  ['unknown top-level field', 400, checkoutRequest({ ...item(), success_url: 'https://evil.example' })],
  ['client sends a lower price', 400, checkoutRequest(item({ price: 1 }))],
  ['__proto__ field', 400, checkoutRequest('{"items":[{"id":"home-lamp","qty":1,"__proto__":{}}]}')],
  ['item is null', 400, checkoutRequest({ items: [null] })],
  ['id missing', 400, checkoutRequest({ items: [{ qty: 1 }] })],
  ['id not text', 400, checkoutRequest(item({ id: 7 }))],
  ['id unknown', 400, checkoutRequest(item({ id: 'nope' }))],
  ['id constructor', 400, checkoutRequest(item({ id: 'constructor' }))],
  ['draft product', 400, checkoutRequest(item({ id: 'draft-lamp' }))],
  ['Etsy product', 400, checkoutRequest(item({ id: 'etsy-lamp' }))],
  ['qty missing', 400, checkoutRequest({ items: [{ id: 'home-lamp' }] })],
  ['qty 0', 400, checkoutRequest(item({ qty: 0 }))],
  ['qty -1', 400, checkoutRequest(item({ qty: -1 }))],
  ['qty over the limit', 400, checkoutRequest(item({ qty: 5 }))],
  ['qty 1.5', 400, checkoutRequest(item({ qty: 1.5 }))],
  ['qty "2"', 400, checkoutRequest(item({ qty: '2' }))],
  ['qty true', 400, checkoutRequest(item({ qty: true }))],
  ['qty null', 400, checkoutRequest(item({ qty: null }))],
  ['qty 1e1000', 400, checkoutRequest('{"items":[{"id":"home-lamp","qty":1e1000}]}')],
];
for (const [name, status, request] of REFUSED) {
  test(`refused, Stripe not called: ${name}`, async () => {
    const r = await run(request);
    assert.equal(r.status, status);
    assert.deepEqual(Object.keys(r.body), ['error']);
    assert.equal(r.calls.length, 0);
  });
}

test('a long body without Content-Length is stopped while reading', async () => {
  let sent = 0;
  const long = new ReadableStream({
    pull(c) {
      if (sent > 200_000) return c.close();
      sent += 1024;
      c.enqueue(new Uint8Array(1024).fill(32));
    },
  });
  const r = await run(checkoutRequest(long));
  assert.equal(r.status, 413);
  assert.equal(r.calls.length, 0);
  assert.ok(sent < 10_000, `read ${sent} bytes`);
});

test('no Sec-Fetch-Site (older browser) and a charset are fine', async () => {
  const r = await run(checkoutRequest(undefined, { headers: { 'sec-fetch-site': null, 'content-type': 'Application/JSON; charset=utf-8' } }));
  assert.equal(r.status, 200);
});

const OFF = [
  ['switch missing', { CHECKOUT_ENABLED: undefined }],
  ['switch "false"', { CHECKOUT_ENABLED: 'false' }],
  ['switch "TRUE"', { CHECKOUT_ENABLED: 'TRUE' }],
  ['switch true, not text', { CHECKOUT_ENABLED: true }],
  ['origin missing', { SITE_ORIGIN: undefined }],
  ['origin empty', { SITE_ORIGIN: '' }],
  ['origin http', { SITE_ORIGIN: 'http://glowausa.com' }],
  ['origin with a path', { SITE_ORIGIN: `${ORIGIN}/` }],
  ['limiter missing', { CHECKOUT_LIMITER: undefined }],
  ['limiter without limit()', { CHECKOUT_LIMITER: {} }],
  ['limiter as text', { CHECKOUT_LIMITER: 'on' }],
  ['key missing', { STRIPE_SECRET_KEY: undefined }],
  ['key empty', { STRIPE_SECRET_KEY: '' }],
  ['key with a line end', { STRIPE_SECRET_KEY: `${TEST_KEY}\n` }],
  ['publishable key', { STRIPE_SECRET_KEY: ['pk', 'test', 'x'.repeat(24)].join('_') }],
  ['live key in preview', { STRIPE_SECRET_KEY: LIVE_KEY }],
  ['live restricted key in preview', { STRIPE_SECRET_KEY: LIVE_RESTRICTED }],
  ['live key, ENVIRONMENT missing', { ENVIRONMENT: undefined, STRIPE_SECRET_KEY: LIVE_KEY }],
  ['live key, ENVIRONMENT "Production"', { ENVIRONMENT: 'Production', STRIPE_SECRET_KEY: LIVE_KEY }],
  ['test key in production', { ENVIRONMENT: 'production' }],
  ['test restricted key in production', { ENVIRONMENT: 'production', STRIPE_SECRET_KEY: TEST_RESTRICTED }],
];
for (const [name, over] of OFF) {
  test(`fails closed: ${name}`, async () => {
    const r = await run(checkoutRequest(), { env: checkoutEnv(over) });
    assert.equal(r.status, 503);
    assert.deepEqual(r.body, { error: 'checkout_unavailable' });
    assert.equal(r.calls.length, 0);
  });
}

test('the right kinds of key are accepted', async () => {
  for (const over of [{ STRIPE_SECRET_KEY: TEST_RESTRICTED }, { ENVIRONMENT: 'production', STRIPE_SECRET_KEY: LIVE_KEY }, { ENVIRONMENT: 'production', STRIPE_SECRET_KEY: LIVE_RESTRICTED }]) {
    assert.equal((await run(checkoutRequest(), { env: checkoutEnv(over) })).status, 200);
  }
});

const BAD_CATALOGUE = [
  ['price as text', catalog({}, { price: '2500' })],
  ['price in dollars', catalog({}, { price: 25.5 })],
  ['price 0', catalog({}, { price: 0 })],
  ['no countries', catalog({ allowedCountries: [] })],
  ['currency EUR', catalog({}, {}, { currency: 'EUR' })],
  ['currency in small letters', catalog({}, {}, { currency: 'usd' })],
  ['currency missing', catalog({}, {}, { currency: undefined })],
  ['automaticTax as text', catalog({ automaticTax: 'true' })],
  ['automaticTax missing', catalog({ automaticTax: undefined })],
  ['automaticTax 1', catalog({ automaticTax: 1 })],
  ['shipping null: not decided yet', catalog({ shipping: null })],
  ['shipping missing', catalog({ shipping: undefined })],
  ['shipping amount as text', catalog({ shipping: { label: 'S', amount: '799', minDays: 1, maxDays: 2 } })],
  ['shipping days upside down', catalog({ shipping: { label: 'S', amount: 799, minDays: 5, maxDays: 2 } })],
];
for (const [name, cat] of BAD_CATALOGUE) {
  test(`a mistake in the catalogue never becomes a charge: ${name}`, async () => {
    const r = await run(checkoutRequest({ items: [{ id: 'vase', qty: 1 }] }), { cat });
    assert.equal(r.status, 503);
    assert.equal(r.calls.length, 0);
    assert.match(r.lines.join(), /^checkout off reason=catalogue:/);
  });
}

const stripeError = (status) => () =>
  Response.json({ error: { type: 'invalid_request_error', code: 'parameter_missing', message: `secret detail ${TEST_KEY}` } }, { status, headers: { 'request-id': 'req_42' } });
const page = (url) => () => Response.json({ url });
const STRIPE_FAILS = [
  ['400', stripeError(400)],
  ['401', stripeError(401)],
  ['500', stripeError(500)],
  ['201', () => Response.json({ url: PAGE }, { status: 201 })],
  ['not JSON', () => new Response('<html>')],
  ['null', () => Response.json(null)],
  ['no url', () => Response.json({})],
  ['url on another host', page('https://evil.example/pay')],
  ['url that only starts like Stripe', page('https://checkout.stripe.com.evil.example/')],
  ['url with a login', page('https://checkout.stripe.com@evil.example/')],
  ['http url', page('http://checkout.stripe.com/x')],
  ['network error', () => Promise.reject(new TypeError(`fetch failed ${TEST_KEY}`))],
];
for (const [name, answer] of STRIPE_FAILS) {
  test(`Stripe trouble gives 502 and says nothing: ${name}`, async () => {
    const r = await run(checkoutRequest(), { stripe: fakeStripe(answer) });
    assert.equal(r.status, 502);
    assert.deepEqual(r.body, { error: 'checkout_failed' });
    assert.equal(r.lines.length, 1);
    assert.doesNotMatch(r.lines[0], /secret detail/);
  });
}

test('the log line for a Stripe error', async () => {
  const r = await run(checkoutRequest(), { stripe: fakeStripe(stripeError(400)) });
  assert.deepEqual(r.lines, ['checkout failed status=400 type=invalid_request_error code=parameter_missing request=req_42']);
});

test('Stripe never answers: the call is given up after the timeout', async () => {
  const hang = (_url, { signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
  const alive = setTimeout(() => {}, 5000); // AbortSignal.timeout alone does not keep Node running
  const r = await run(checkoutRequest(), { stripe: fakeStripe(hang), timeoutMs: 20 });
  clearTimeout(alive);
  assert.equal(r.status, 502);
  assert.match(r.lines[0], /type=TimeoutError/);
});

test('real catalogue: the Cozy Wave Lamp sells on Etsy, so our checkout refuses it', async () => {
  const stripe = fakeStripe();
  const request = checkoutRequest({ items: [{ id: 'cozy-wave-lamp', qty: 1 }] });
  const response = await handleCheckout(request, checkoutEnv(), { fetch: stripe.fetch, log: () => {} }); // no catalog given: the real one
  assert.equal(response.status, 400);
  assert.equal(stripe.calls.length, 0);
});

test('defaults: a real random id each time', async () => {
  const stripe = fakeStripe();
  for (let i = 0; i < 2; i++) await handleCheckout(checkoutRequest(), checkoutEnv(), { fetch: stripe.fetch, catalog: catalog() });
  const ids = stripe.calls.map((c) => c.init.headers['Idempotency-Key']);
  assert.match(ids[0], /^[0-9a-f-]{36}$/);
  assert.notEqual(ids[0], ids[1]);
});

test('free shipping is said with amount 0', async () => {
  const f = fields((await run(checkoutRequest(), { cat: catalog({ shipping: { ...SHIPPING, amount: 0 } }) })).calls[0]);
  assert.equal(f['shipping_options[0][shipping_rate_data][fixed_amount][amount]'], '0');
});

test('a missing limiter is named in the log', async () => {
  assert.deepEqual((await run(checkoutRequest(), { env: checkoutEnv({ CHECKOUT_LIMITER: undefined }) })).lines, ['checkout off reason=no_limiter']);
});

test('over the limit: 429, Retry-After, Stripe not called', async () => {
  const limiter = fakeLimiter(() => ({ success: false }));
  const r = await run(checkoutRequest(undefined, { headers: { 'cf-connecting-ip': '203.0.113.7' } }), { env: checkoutEnv({ CHECKOUT_LIMITER: limiter }) });
  assert.equal(r.status, 429);
  assert.equal(r.headers.get('retry-after'), '60');
  assert.equal(r.calls.length, 0);
  assert.deepEqual(limiter.keys, ['203.0.113.7']);
});

test('the limiter counts before the body is read, and only requests that got past the address checks', async () => {
  const count = async (request) => {
    const limiter = fakeLimiter(() => ({ success: false }));
    const r = await run(request, { env: checkoutEnv({ CHECKOUT_LIMITER: limiter }) });
    return [r.status, limiter.keys.length];
  };
  assert.deepEqual(await count(checkoutRequest('{broken')), [429, 1]);
  assert.deepEqual(await count(checkoutRequest(undefined, { method: 'GET' })), [405, 0]);
  assert.deepEqual(await count(checkoutRequest(undefined, { headers: { origin: 'https://evil.example' } })), [403, 0]);
  assert.deepEqual(await count(checkoutRequest(undefined, { at: 'https://old.workers.dev' })), [404, 0]);
});

test('a limiter that breaks lets the buyer through and is logged without details', async () => {
  const broken = [() => { throw new Error(`down ${TEST_KEY}`); }, () => undefined, () => ({}), () => ({ success: 'no' })];
  for (const answer of broken) {
    const r = await run(checkoutRequest(), { env: checkoutEnv({ CHECKOUT_LIMITER: fakeLimiter(answer) }) });
    assert.equal(r.status, 200);
    assert.match(r.lines.join('\n'), /^limiter failed type=(Type)?Error$/);
  }
});
