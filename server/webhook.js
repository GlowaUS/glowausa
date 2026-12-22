// POST /api/stripe-webhook: Stripe tells us an order was paid.
// Nothing in the body is believed, or even parsed, before the signature on the exact bytes has been checked.

import { isPlainObject, json, logSafe, parseJson, readBody } from './http.js';

const MAX_BODY = 1024 * 1024;
const TOLERANCE_S = 300;
const MAX_SIGNATURES = 10; // Stripe sends one per active secret; the limit stops a header made to burn CPU

const PAID_EVENTS = new Set(['checkout.session.completed', 'checkout.session.async_payment_succeeded']);

const defaults = (deps) => {
  const log = deps.log ?? ((line) => console.log(line));
  return { now: () => Date.now(), log, onPaid: (session, event) => logPaid(session, event, log) };
};

/**
 * What happens when an order is paid. Today: one log line, so running twice does no harm.
 * Before this does anything real (email, stock, a database), add a store of handled event and session ids: see README.
 * Never log the buyer's name, email or address here.
 */
function logPaid(session, event, log) {
  log(
    `paid event=${logSafe(event.id)} session=${logSafe(session.id)} amount=${logSafe(session.amount_total)} ` +
      `currency=${logSafe(session.currency)} livemode=${event.livemode} items=${logSafe(session.metadata?.items, 500)}`,
  );
}

/** "t=123,v1=abc,v1=def,v0=..." -> { t, signatures }, or null. Everything except t and v1 is ignored, as Stripe asks. */
function parseSignature(header) {
  if (!header) return null;
  let t = null;
  const signatures = [];
  for (const part of header.split(',')) {
    const eq = part.indexOf('=');
    const key = part.slice(0, eq).trim();
    const value = part.slice(eq + 1).trim();
    if (key === 't') {
      if (t !== null || !/^\d{1,12}$/.test(value)) return null;
      t = value;
    } else if (key === 'v1' && /^[0-9a-f]{64}$/.test(value)) {
      signatures.push(Uint8Array.from(value.match(/../g), (h) => parseInt(h, 16)));
    }
  }
  if (t === null || !signatures.length || signatures.length > MAX_SIGNATURES) return null;
  return { t, signatures };
}

/** Same bytes? Looks at every byte whatever it finds, so the time taken does not tell how much of a guess was right. */
function sameBytes(a, b) {
  let difference = a.length ^ b.length;
  for (let i = 0; i < a.length; i++) difference |= a[i] ^ b[i];
  return difference === 0;
}

async function isSigned({ t, signatures }, raw, secret) {
  const encoder = new TextEncoder();
  const prefix = encoder.encode(`${t}.`);
  const signed = new Uint8Array(prefix.length + raw.length);
  signed.set(prefix);
  signed.set(raw, prefix.length);
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  // Once, however many signatures were sent: this is the expensive part, and anybody can send ten false ones.
  const expected = new Uint8Array(await crypto.subtle.sign('HMAC', key, signed));
  let ok = false;
  for (const signature of signatures) ok = sameBytes(expected, signature) || ok; // compares every one, no early way out
  return ok;
}

const bad = () => json(400, { error: 'bad_request' });

export async function handleWebhook(request, env, deps = {}) {
  const { now, log, onPaid } = { ...defaults(deps), ...deps };

  if (request.method !== 'POST') return json(405, { error: 'method_not_allowed' }, { Allow: 'POST' });
  // The shape is checked because an empty or half-pasted secret would be one an attacker can guess.
  if (typeof env.STRIPE_WEBHOOK_SECRET !== 'string' || !/^whsec_[\x21-\x7e]{16,}$/.test(env.STRIPE_WEBHOOK_SECRET)) {
    log('webhook off reason=no_secret');
    return json(503, { error: 'webhook_unavailable' });
  }

  const header = parseSignature(request.headers.get('stripe-signature'));
  if (!header) return bad();
  if (Math.abs(Math.floor(now() / 1000) - Number(header.t)) > TOLERANCE_S) return bad(); // an old, replayed message
  const raw = await readBody(request, MAX_BODY);
  if (raw === null) return bad();
  if (!(await isSigned(header, raw, env.STRIPE_WEBHOOK_SECRET))) return bad();

  // From here on the message is really from Stripe. Refusing it with 400 makes Stripe try again and show the failure in
  // its dashboard; a 200 would make a paid order disappear without a trace. So every refusal also leaves a log line.
  const refuse = (reason) => {
    log(`webhook refused reason=${reason}`);
    return bad();
  };
  let event;
  try {
    event = parseJson(raw);
  } catch {
    return refuse('not_json');
  }
  // Only the classic "snapshot" event carries the order. A "thin" one ("v2.core.event") has just a reference to it.
  if (!isPlainObject(event) || event.object !== 'event') return refuse('not_a_snapshot_event');
  // Test orders must never look like real ones, nor the other way round.
  if (event.livemode !== (env.ENVIRONMENT === 'production')) return refuse('livemode');

  if (!PAID_EVENTS.has(event.type)) {
    log(`ignored type=${logSafe(event.type)}`);
    return json(200, { received: true });
  }
  const session = event.data?.object;
  if (!isPlainObject(session) || typeof session.id !== 'string' || typeof session.payment_status !== 'string') return refuse('no_session');
  if (session.payment_status === 'paid') {
    await onPaid(session, event);
  } else {
    // A bank payment still on its way. It comes again as "async_payment_succeeded" when the money is there.
    log(`not paid yet event=${logSafe(event.id)} session=${logSafe(session.id)} status=${logSafe(session.payment_status)}`);
  }
  return json(200, { received: true });
}
