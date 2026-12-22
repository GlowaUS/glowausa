import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { handleWebhook } from '../../server/webhook.js';
import { ORIGIN, sign, WEBHOOK_SECRET } from './helpers.mjs';

const NOW = 1_800_000_000; // seconds
const paidEvent = (over = {}, session = {}) => ({
  id: 'evt_1',
  object: 'event',
  type: 'checkout.session.completed',
  livemode: false,
  data: {
    object: {
      id: 'cs_1', payment_status: 'paid', amount_total: 4969, currency: 'usd', metadata: { items: 'home-lamp x1' },
      customer_details: { name: 'Ada Buyer', email: 'ada@example.com', address: { line1: '1 Private Road' } }, ...session,
    },
  },
  ...over,
});

/** Sends an event. `header` may be a function of the body, to build a wrong signature. */
async function run(event, { t = NOW, header, env = {}, method = 'POST', tamper = (b) => b, onPaid, log } = {}) {
  const body = typeof event === 'string' ? event : JSON.stringify(event);
  const value = header === undefined ? `t=${t},v1=${sign(body, t)}` : typeof header === 'function' ? header(body) : header;
  const headers = value === null ? {} : { 'stripe-signature': value };
  const paid = [];
  const lines = [];
  const response = await handleWebhook(
    new Request(`${ORIGIN}/api/stripe-webhook`, { method, headers, body: method === 'GET' ? undefined : tamper(body) }),
    { ENVIRONMENT: 'preview', STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET, ...env },
    { now: () => NOW * 1000, log: log ?? ((l) => lines.push(l)), ...(onPaid === null ? {} : { onPaid: (s) => paid.push(s.id) }) },
  );
  return { status: response.status, text: await response.text(), paid, lines };
}

const accepted = (r) => assert.equal(r.status, 200, r.text);
const refused = (r) => {
  assert.equal(r.status, 400);
  assert.equal(r.text, '{"error":"bad_request"}'); // the same words every time: no hint about what was wrong
  assert.deepEqual(r.paid, []);
};

test('a good signature is accepted and onPaid runs once', async () => {
  const r = await run(paidEvent());
  accepted(r);
  assert.deepEqual(r.paid, ['cs_1']);
});
test('non-ASCII bodies are signed as bytes', async () => accepted(await run(paidEvent({}, { metadata: { items: 'Vase “é” x1' } }))));
test('async payment that arrived counts as paid', async () => {
  assert.deepEqual((await run(paidEvent({ type: 'checkout.session.async_payment_succeeded' }))).paid, ['cs_1']);
});
test('completed but not paid yet: acknowledged, onPaid does not run', async () => {
  const r = await run(paidEvent({}, { payment_status: 'unpaid' }));
  accepted(r);
  assert.deepEqual(r.paid, []);
  assert.deepEqual(r.lines, ['not paid yet event=evt_1 session=cs_1 status=unpaid']);
});
test('an unrelated event is acknowledged, onPaid does not run', async () => {
  const r = await run(paidEvent({ type: 'customer.created' }));
  accepted(r);
  assert.deepEqual(r.paid, []);
  assert.deepEqual(r.lines, ['ignored type=customer.created']);
});

test('wrong secret', async () => refused(await run(paidEvent(), { header: (b) => `t=${NOW},v1=${sign(b, NOW, ['whsec', 'r'.repeat(32)].join('_'))}` })));
test('one byte of the body changed', async () => refused(await run(paidEvent(), { tamper: (b) => b.replace('4969', '4968') })));
test('timestamp changed after signing', async () => refused(await run(paidEvent(), { header: (b) => `t=${NOW + 1},v1=${sign(b, NOW)}` })));
test('301 s old', async () => refused(await run(paidEvent(), { t: NOW - 301 })));
test('301 s ahead', async () => refused(await run(paidEvent(), { t: NOW + 301 })));
test('300 s old and ahead are still fine', async () => {
  accepted(await run(paidEvent(), { t: NOW - 300 }));
  accepted(await run(paidEvent(), { t: NOW + 300 }));
});
test('missing header', async () => refused(await run(paidEvent(), { header: null })));
test('two v1 values, the second valid', async () => accepted(await run(paidEvent(), { header: (b) => `t=${NOW},v1=${'0'.repeat(64)},v1=${sign(b, NOW)}` })));
test('unknown entries are ignored', async () => accepted(await run(paidEvent(), { header: (b) => `t=${NOW},v1=${sign(b, NOW)},v0=${'1'.repeat(64)},destination=we_1,payload=a25aefc6` })));
test('a right value under v0 only is not enough', async () => refused(await run(paidEvent(), { header: (b) => `t=${NOW},v0=${sign(b, NOW)}` })));

const MALFORMED = {
  'empty header': '',
  'no fields': 'nonsense',
  'empty v1': `t=${NOW},v1=`,
  'no v1': `t=${NOW}`,
  'no t': (b) => `v1=${sign(b, NOW)}`,
  'empty t': (b) => `t=,v1=${sign(b, '')}`,
  't not a number': (b) => `t=NaN,v1=${sign(b, 'NaN')}`,
  'two t': (b) => `t=${NOW},t=${NOW},v1=${sign(b, NOW)}`,
  'v1 too short': (b) => `t=${NOW},v1=${sign(b, NOW).slice(0, 62)}`,
  'eleven signatures': (b) => `t=${NOW},${`v1=${'0'.repeat(64)},`.repeat(10)}v1=${sign(b, NOW)}`,
};
for (const [name, header] of Object.entries(MALFORMED)) test(`malformed header: ${name}`, async () => refused(await run(paidEvent(), { header })));

test('body over 1 MB', async () => refused(await run(paidEvent({ pad: 'x'.repeat(1024 * 1024) }))));
test('signed, but not JSON or not an object', async () => {
  for (const body of ['{oops', 'null', '[]', '"text"']) refused(await run(body));
});
test('livemode must match the environment, both ways', async () => {
  refused(await run(paidEvent({ livemode: true })));
  refused(await run(paidEvent({ livemode: false }), { env: { ENVIRONMENT: 'production' } }));
  refused(await run(paidEvent({ livemode: undefined })));
  accepted(await run(paidEvent({ livemode: true }), { env: { ENVIRONMENT: 'production' } }));
});
test('no usable secret: 503', async () => {
  for (const secret of [undefined, '', 'whsec_']) assert.equal((await run(paidEvent(), { env: { STRIPE_WEBHOOK_SECRET: secret } })).status, 503);
});
test('POST only', async () => assert.equal((await run(paidEvent(), { method: 'GET' })).status, 405));

test('the default onPaid logs one line without the buyer, and a repeat is harmless', async () => {
  const lines = [];
  for (let i = 0; i < 2; i++) accepted(await run(paidEvent(), { onPaid: null, log: (l) => lines.push(l) }));
  assert.equal(lines.length, 2);
  assert.equal(lines[0], 'paid event=evt_1 session=cs_1 amount=4969 currency=usd livemode=false items=home-lamp_x1');
  assert.doesNotMatch(lines.join(), /Ada|example\.com|Private/);
});
test('metadata cannot start a second log line or fake a field', async () => {
  const lines = [];
  await run(paidEvent({}, { metadata: { items: 'a\npaid event=evt_fake' } }), { onPaid: null, log: (l) => lines.push(l) });
  assert.match(lines[0], /items=a_paid_event_evt_fake$/);
});

// The shape of a thin event as Stripe documents it: the order itself is not in it.
const thin = {
  id: 'evt_2', object: 'v2.core.event', type: 'v1.checkout.session.completed', livemode: false, created: '2026-12-21T00:00:00.000Z',
  related_object: { id: 'cs_1', type: 'checkout.session', url: '/v1/checkout/sessions/cs_1' },
};
const LOST_ORDERS = {
  'thin event': [thin, 'not_a_snapshot_event'],
  'thin event with the classic type': [{ ...thin, type: 'checkout.session.completed' }, 'not_a_snapshot_event'],
  'no object field': [paidEvent({ object: undefined }), 'not_a_snapshot_event'],
  'paid event without data': [paidEvent({ data: undefined }), 'no_session'],
  'paid event, data null': [paidEvent({ data: null }), 'no_session'],
  'paid event without the order': [paidEvent({ data: {} }), 'no_session'],
  'order without id': [paidEvent({}, { id: undefined }), 'no_session'],
  'order without payment_status': [paidEvent({}, { payment_status: undefined }), 'no_session'],
  'wrong livemode': [paidEvent({ livemode: true }), 'livemode'],
  'not JSON': ['{oops', 'not_json'],
};
for (const [name, [event, reason]] of Object.entries(LOST_ORDERS)) {
  test(`signed but unusable is 400 with one log line, so Stripe tries again: ${name}`, async () => {
    const r = await run(event);
    refused(r);
    assert.deepEqual(r.lines, [`webhook refused reason=${reason}`]);
  });
}
test('an unsigned message leaves no log line, so nobody can fill the log', async () => {
  const r = await run(thin, { header: `t=${NOW},v1=${'0'.repeat(64)}` });
  refused(r);
  assert.deepEqual(r.lines, []);
});

test('ten signatures cost one HMAC, and the right one counts at any place', async () => {
  const wrong = `v1=${'0'.repeat(64)}`;
  for (const place of [0, 4, 9]) {
    const signs = mock.method(crypto.subtle, 'sign');
    const verifies = mock.method(crypto.subtle, 'verify');
    const header = (b) => [`t=${NOW}`, ...Array.from({ length: 10 }, (_, i) => (i === place ? `v1=${sign(b, NOW)}` : wrong))].join(',');
    accepted(await run(paidEvent(), { header }));
    assert.equal(signs.mock.callCount() + verifies.mock.callCount(), 1);
    mock.restoreAll();
  }
});
test('a signature that differs in one bit, first or last byte, is refused', async () => {
  for (const at of [0, 63]) {
    const flip = (hex) => hex.slice(0, at) + (parseInt(hex[at], 16) ^ 1).toString(16) + hex.slice(at + 1);
    refused(await run(paidEvent(), { header: (b) => `t=${NOW},v1=${flip(sign(b, NOW))}` }));
  }
});
