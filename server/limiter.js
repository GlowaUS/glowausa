// Who counts as "one visitor" for the request limit on /api/checkout, and the question to Cloudflare's counter.

import { logSafe } from './http.js';

/**
 * The key to count under. IPv4: the whole address. IPv6: the first 64 bits, because one home connection owns all
 * addresses behind them and could use a new one for every request. Anything unreadable shares one bucket.
 */
export function limiterKey(ip) {
  if (ip === null) return 'unknown';
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(ip)) return ip;
  if (!/^[0-9a-f:.]+$/i.test(ip)) return 'unknown'; // nothing that could mean something else inside an address
  let host;
  try {
    host = new URL(`http://[${ip}]/`).hostname.slice(1, -1); // checks it, lower case, no dotted tail, shortest form
  } catch {
    return 'unknown';
  }
  const [left, right] = host.split('::').map((side) => (side ? side.split(':') : []));
  const groups = right ? [...left, ...Array(8 - left.length - right.length).fill('0'), ...right] : left;
  if (groups.slice(0, 5).every((g) => g === '0') && groups[5] === 'ffff') {
    // ::ffff:203.0.113.7 is an IPv4 visitor in IPv6 clothes. As a /64 all of them would share one bucket.
    return groups.slice(6).flatMap((g) => [parseInt(g, 16) >> 8, parseInt(g, 16) & 255]).join('.');
  }
  return `${groups.slice(0, 4).join(':')}::/64`;
}

/**
 * True when this visitor has asked too often.
 * A limiter that is MISSING keeps checkout off (whyOff in checkout.js): that is our own mistake, and it would stay
 * unnoticed. A limiter that BREAKS lets the buyer through and is logged: a fault at Cloudflare must not stop sales.
 */
export async function tooMany(request, limiter, log) {
  try {
    // cf-connecting-ip is set by Cloudflare, not by the visitor.
    const { success } = await limiter.limit({ key: limiterKey(request.headers.get('cf-connecting-ip')) });
    if (typeof success !== 'boolean') throw new TypeError('limiter answer');
    return !success;
  } catch (error) {
    log(`limiter failed type=${logSafe(error?.name)}`);
    return false;
  }
}
