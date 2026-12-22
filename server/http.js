// Small helpers shared by the two endpoints. No dependencies, web standard APIs only (same in Node 24 and in a Worker).

/** Every answer from the API: JSON, never cached, never sniffed. No CORS headers on purpose: only our own pages may call it. */
export function json(status, body, extra = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...extra,
    },
  });
}

/**
 * The raw body, or null when it is longer than `limit` bytes.
 * Content-Length is only a hint a client can leave out or lie about, so the bytes that really arrive are counted,
 * and reading stops at the limit instead of filling memory first.
 */
export async function readBody(request, limit) {
  if (Number(request.headers.get('content-length')) > limit) return null;
  if (!request.body) return new Uint8Array(0);
  const reader = request.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.byteLength;
  }
  return out;
}

/** Bytes -> parsed JSON. Throws on bad UTF-8 or bad JSON. */
export function parseJson(bytes) {
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
}

/**
 * True when the request came in on the shop's own address. Cloudflare can also answer on other names, among them
 * addresses that run an old version of this code with an old price list and the real keys. Nothing is sold there.
 */
export const onSite = (request, env) => new URL(request.url).origin === env.SITE_ORIGIN;

export const isPlainObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * A value made safe for one log line: short, and only characters that cannot start a new line or fake another field.
 * Anything that came from outside goes through here before it is logged.
 */
export function logSafe(value, max = 120) {
  if (value === null || value === undefined || value === '') return '-';
  return String(value).slice(0, max).replace(/[^A-Za-z0-9_.:-]/g, '_');
}
