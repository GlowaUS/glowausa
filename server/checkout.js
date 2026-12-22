// POST /api/checkout: turns { items: [{ id, qty }] } into a Stripe Checkout page address.
// The browser only names products and quantities. Every price and every address sent to Stripe is built here.

import realCatalog from '../catalog/products.json' with { type: 'json' };
import { isPlainObject, json, logSafe, onSite, parseJson, readBody } from './http.js';
import { tooMany } from './limiter.js';

const STRIPE_URL = 'https://api.stripe.com/v1/checkout/sessions';
const STRIPE_PAGE = 'https://checkout.stripe.com/';
// Pinned so that a change on Stripe's side, or in the account's settings, cannot change what this code sends and gets.
export const STRIPE_VERSION = '2026-12-16.endive';
const MAX_BODY = 2048;
const TIMEOUT_MS = 10_000;
// How long a payment page can be paid. It keeps the price it was opened with, so this is also how long an old price can
// live on after a change. Stripe allows 30 minutes to 24 hours, and takes 24 hours when nothing is sent.
const PAGE_LIFE_S = 60 * 60;

const defaults = () => ({
  fetch: (url, init) => fetch(url, init),
  catalog: realCatalog,
  now: () => Date.now(),
  log: (line) => console.log(line),
  randomId: () => crypto.randomUUID(),
  timeoutMs: TIMEOUT_MS,
});

const unavailable = () => json(503, { error: 'checkout_unavailable' });
const refuse = (status, error) => json(status, { error });

/** Why checkout must stay off, or null when everything needed is in place. Never returns a value from the settings. */
function whyOff(env) {
  if (env.CHECKOUT_ENABLED !== 'true') return 'not_enabled';
  if (!isHttpsOrigin(env.SITE_ORIGIN)) return 'bad_site_origin';
  // sk_ is a full key, rk_ a restricted one. A live key outside production, or a test key in it, must never be used.
  const mode = env.ENVIRONMENT === 'production' ? 'live' : 'test';
  const shape = new RegExp(`^(?:sk|rk)_${mode}_[A-Za-z0-9_]{10,}$`);
  if (typeof env.STRIPE_SECRET_KEY !== 'string' || !shape.test(env.STRIPE_SECRET_KEY)) return 'bad_key';
  if (typeof env.CHECKOUT_LIMITER?.limit !== 'function') return 'no_limiter';
  return null;
}

function isHttpsOrigin(value) {
  try {
    const u = new URL(value);
    return u.protocol === 'https:' && u.origin === value;
  } catch {
    return false;
  }
}

const isWhole = (n, min, max) => Number.isSafeInteger(n) && n >= min && n <= max;
const onlyKeys = (object, allowed) => Object.keys(object).every((k) => allowed.includes(k));

/** The request body -> [{ product, qty }], or null when anything at all is wrong with it. */
function readOrder(body, catalog) {
  const { maxLines, maxQtyPerLine } = catalog.site.checkout;
  // Unknown fields are refused, not ignored: a client that sends "price" is wrong and should hear it.
  if (!isPlainObject(body) || !onlyKeys(body, ['items'])) return null;
  if (!Array.isArray(body.items) || !isWhole(body.items.length, 1, maxLines)) return null;
  const seen = new Set();
  const order = [];
  for (const item of body.items) {
    if (!isPlainObject(item) || !onlyKeys(item, ['id', 'qty'])) return null;
    if (typeof item.id !== 'string' || seen.has(item.id)) return null;
    if (!isWhole(item.qty, 1, maxQtyPerLine)) return null;
    const product = catalog.products.find((p) => p.id === item.id);
    if (!product || product.status !== 'live' || product.buy?.channel !== 'stripe') return null;
    seen.add(item.id);
    order.push({ product, qty: item.qty });
  }
  return order;
}

/** The form fields for Stripe. Throws when the catalogue itself is wrong, so a typo there can never become a charge. */
function stripeForm(order, site, origin, now) {
  const { checkout } = site;
  // The pages always print "$", so any other currency here would charge something else than what the buyer saw.
  if (site.currency !== 'USD') throw new TypeError('catalogue: currency');
  if (typeof checkout.automaticTax !== 'boolean') throw new TypeError('catalogue: automaticTax');
  if (!Array.isArray(checkout.allowedCountries) || !checkout.allowedCountries.length) throw new TypeError('catalogue: allowedCountries');
  const currency = 'usd';
  const tax = checkout.automaticTax;
  const form = new URLSearchParams();
  const set = (name, value) => form.append(name, String(value));

  set('mode', 'payment');
  set('expires_at', Math.floor(now / 1000) + PAGE_LIFE_S);
  order.forEach(({ product, qty }, i) => {
    if (!isWhole(product.price, 1, 99_999_999)) throw new TypeError('catalogue: price');
    if (typeof product.name !== 'string' || !product.name) throw new TypeError('catalogue: name');
    const line = `line_items[${i}]`;
    set(`${line}[quantity]`, qty);
    set(`${line}[price_data][currency]`, currency);
    set(`${line}[price_data][unit_amount]`, product.price);
    set(`${line}[price_data][product_data][name]`, product.name);
    set(`${line}[price_data][product_data][metadata][product_id]`, product.id);
    // US shops show prices without sales tax, so tax is added on top of the price shown.
    if (tax) set(`${line}[price_data][tax_behavior]`, 'exclusive');
  });

  const first = order[0].product;
  set('success_url', `${origin}/thanks/`);
  set('cancel_url', first.home ? `${origin}/` : `${origin}/shop/${encodeURIComponent(first.id)}/`);
  checkout.allowedCountries.forEach((c, i) => set(`shipping_address_collection[allowed_countries][${i}]`, c));

  // null (not decided yet) throws. Free shipping is said with amount 0, never by leaving shipping out.
  const { label, amount, minDays, maxDays } = checkout.shipping ?? {};
  if (typeof label !== 'string' || !label || !isWhole(amount, 0, 99_999_999)) throw new TypeError('catalogue: shipping');
  if (!isWhole(minDays, 1, 60) || !isWhole(maxDays, minDays, 60)) throw new TypeError('catalogue: shipping days');
  const rate = 'shipping_options[0][shipping_rate_data]';
  set(`${rate}[type]`, 'fixed_amount');
  set(`${rate}[display_name]`, label);
  set(`${rate}[fixed_amount][amount]`, amount);
  set(`${rate}[fixed_amount][currency]`, currency);
  set(`${rate}[delivery_estimate][minimum][unit]`, 'business_day');
  set(`${rate}[delivery_estimate][minimum][value]`, minDays);
  set(`${rate}[delivery_estimate][maximum][unit]`, 'business_day');
  set(`${rate}[delivery_estimate][maximum][value]`, maxDays);
  if (tax) {
    set(`${rate}[tax_behavior]`, 'exclusive');
    set(`${rate}[tax_code]`, 'txcd_92010001'); // Stripe's code for shipping
  }
  if (tax) set('automatic_tax[enabled]', 'true');

  // For reading an order at a glance. Stripe allows 500 characters; the line items above stay the real record.
  set('metadata[items]', order.map(({ product, qty }) => `${product.id} x${qty}`).join(', ').slice(0, 500));
  return form;
}

export async function handleCheckout(request, env, deps = {}) {
  const { fetch: send, catalog, now, log, randomId, timeoutMs } = { ...defaults(), ...deps };

  if (request.method !== 'POST') return json(405, { error: 'method_not_allowed' }, { Allow: 'POST' });

  const off = whyOff(env);
  if (off) {
    log(`checkout off reason=${off}`);
    return unavailable();
  }

  if (!onSite(request, env)) return refuse(404, 'not_found');
  // Same-origin only. A missing Origin is refused too: browsers always send it with a POST.
  if (request.headers.get('origin') !== env.SITE_ORIGIN) return refuse(403, 'forbidden');
  const fetchSite = request.headers.get('sec-fetch-site');
  if (fetchSite !== null && fetchSite !== 'same-origin') return refuse(403, 'forbidden');

  if (await tooMany(request, env.CHECKOUT_LIMITER, log)) return json(429, { error: 'too_many_requests' }, { 'Retry-After': '60' });

  const type = (request.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
  if (type !== 'application/json') return refuse(415, 'unsupported_media_type');

  const raw = await readBody(request, MAX_BODY);
  if (raw === null) return refuse(413, 'too_large');
  let body;
  try {
    body = parseJson(raw);
  } catch {
    return refuse(400, 'bad_request');
  }
  const order = readOrder(body, catalog);
  if (!order) return refuse(400, 'bad_request');

  let form;
  try {
    form = stripeForm(order, catalog.site, env.SITE_ORIGIN, now());
  } catch (error) {
    log(`checkout off reason=${logSafe(error.message)}`);
    return unavailable();
  }

  let status = 0;
  let requestId = null;
  let answer = null;
  let problem = null;
  try {
    const response = await send(STRIPE_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.STRIPE_SECRET_KEY}`,
        'Content-Type': 'application/x-www-form-urlencoded',
        'Stripe-Version': STRIPE_VERSION,
        'Idempotency-Key': randomId(),
      },
      body: form.toString(),
      // A redirect would carry the key and the order somewhere else. In a Worker this needs the compatibility flag
      // "fetch_redirect_error" (see wrangler.jsonc); without it fetch throws and checkout answers 502.
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs), // covers reading the answer as well
    });
    status = response.status;
    requestId = response.headers.get('request-id');
    answer = await response.json();
  } catch (error) {
    // Only the kind of error. Its message could quote the request, and the request carries the key.
    problem = error?.name ?? 'Error';
  }

  if (!problem && status === 200 && typeof answer?.url === 'string' && answer.url.startsWith(STRIPE_PAGE)) {
    return json(200, { url: answer.url });
  }
  log(
    `checkout failed status=${status} type=${logSafe(answer?.error?.type ?? problem)} ` +
      `code=${logSafe(answer?.error?.code)} request=${logSafe(requestId)}`,
  );
  return refuse(502, 'checkout_failed');
}
