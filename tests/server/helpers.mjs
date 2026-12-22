// Shared by the server tests. Fake keys are put together at run time: nothing key-shaped may stand in a file.
import { createHmac } from 'node:crypto';

export const ORIGIN = 'https://glowausa.com';
export const TEST_KEY = ['sk', 'test', 'x'.repeat(24)].join('_');
export const LIVE_KEY = ['sk', 'live', 'y'.repeat(24)].join('_');
export const TEST_RESTRICTED = ['rk', 'test', 'z'.repeat(24)].join('_');
export const LIVE_RESTRICTED = ['rk', 'live', 'w'.repeat(24)].join('_');
export const WEBHOOK_SECRET = ['whsec', 'q'.repeat(32)].join('_');
export const PAGE = 'https://checkout.stripe.com/c/pay/cs_test_a1#frag';

export const SHIPPING = { label: 'Standard', amount: 799, minDays: 3, maxDays: 7 };

export const catalog = (checkout = {}, product = {}, site = {}) => ({
  site: {
    currency: 'USD',
    checkout: { allowedCountries: ['US'], maxQtyPerLine: 4, maxLines: 2, automaticTax: false, shipping: SHIPPING, ...checkout },
    ...site,
  },
  products: [
    { id: 'home-lamp', name: 'Home Lamp', status: 'live', home: true, price: 4969, buy: { channel: 'stripe' } },
    { id: 'vase', name: 'Vase & “Bud”', status: 'live', price: 2500, buy: { channel: 'stripe' }, ...product },
    { id: 'third', name: 'Third', status: 'live', price: 100, buy: { channel: 'stripe' } },
    { id: 'etsy-lamp', name: 'Etsy Lamp', status: 'live', price: 100, buy: { channel: 'etsy', etsy: 'https://glowaus.etsy.com' } },
    { id: 'draft-lamp', name: 'Draft Lamp', status: 'draft', price: 100, buy: { channel: 'stripe' } },
  ],
});

/** A stand-in for Cloudflare's counter that remembers every key it was asked about. */
export function fakeLimiter(answer = () => ({ success: true })) {
  const keys = [];
  return { keys, limit: async ({ key }) => (keys.push(key), answer()) };
}

export const checkoutEnv = (over = {}) => ({
  ENVIRONMENT: 'preview', SITE_ORIGIN: ORIGIN, CHECKOUT_ENABLED: 'true', STRIPE_SECRET_KEY: TEST_KEY, CHECKOUT_LIMITER: fakeLimiter(), ...over,
});

/** A checkout request as our own page sends it. Header value null removes that header. */
export function checkoutRequest(body = { items: [{ id: 'home-lamp', qty: 1 }] }, { headers = {}, method = 'POST', at = ORIGIN } = {}) {
  const h = new Headers({ origin: ORIGIN, 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' });
  for (const [k, v] of Object.entries(headers)) v === null ? h.delete(k) : h.set(k, v);
  const init = { method, headers: h };
  if (method !== 'GET' && method !== 'HEAD') {
    init.body = typeof body === 'string' || body instanceof Uint8Array || body instanceof ReadableStream ? body : JSON.stringify(body);
    init.duplex = 'half';
  }
  return new Request(`${at}/api/checkout`, init);
}

/** A stand-in for Stripe that remembers every call. */
export function fakeStripe(answer = () => Response.json({ url: PAGE }, { headers: { 'request-id': 'req_1' } })) {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url, init });
    return answer(url, init);
  };
  return { calls, fetch };
}

/** Stripe-Signature made with node:crypto, not with the code under test. */
export const sign = (body, t, secret = WEBHOOK_SECRET) => createHmac('sha256', secret).update(`${t}.`).update(body).digest('hex');
