// Music and videos, served in pieces. Cloudflare's static files ignore the Range header: they always answer 200 with the
// whole file and no Accept-Ranges. A browser then cannot jump inside a file it has not finished ("Skip to shop" does
// nothing), and Safari may refuse to play video at all. So .mp3 and .mp4 come through here (wrangler.jsonc).

const NAME = /\.(?:mp3|mp4)$/;
// Never reached today: Cloudflare takes static files up to 25 MiB. It keeps a bigger one out of memory if that changes.
const MAX_BUFFER = 32 * 1024 * 1024;
// What Cloudflare gives its own static files. The names carry no hash, so a longer time could keep an old film alive.
const CACHE = 'public, max-age=0, must-revalidate';

export const isMediaPath = (pathname) => NAME.test(pathname);

/**
 * "bytes=a-b" -> { start, end } (both included), 'none' when it asks for nothing that exists, or null to ignore it.
 * Several ranges at once are ignored on purpose: the answer would be a multipart body that no media player asks for,
 * and lists of many small ranges are a known way to make a server work hard. RFC 9110 allows ignoring Range.
 */
function readRange(header, size) {
  const m = /^\s*bytes=(\d*)-(\d*)\s*$/i.exec(header ?? '');
  if (!m || (!m[1] && !m[2])) return null;
  if (!m[1]) {
    const last = Math.min(Number(m[2]), size); // "-n": the last n bytes
    return last === 0 ? 'none' : { start: size - last, end: size - 1 };
  }
  const start = Number(m[1]);
  if (m[2] && Number(m[2]) < start) return null; // backwards: not a valid range at all
  if (start >= size) return 'none';
  return { start, end: m[2] ? Math.min(Number(m[2]), size - 1) : size - 1 };
}

/** If-None-Match: a list, compared without the weak mark, as RFC 9110 says. */
function alreadyHas(header, etag) {
  if (!header || !etag) return false;
  const plain = (tag) => tag.trim().replace(/^W\//, '');
  return header.trim() === '*' || header.split(',').some((tag) => plain(tag) === plain(etag));
}

export async function handleMedia(request, env) {
  const headers = new Headers({ 'X-Content-Type-Options': 'nosniff', 'Cache-Control': CACHE });
  const head = request.method === 'HEAD';
  const answer = (status, body = null) => new Response(head ? null : body, { status, headers });

  if (request.method !== 'GET' && !head) {
    headers.set('Allow', 'GET, HEAD');
    return answer(405);
  }

  // A clean request: the same path and nothing else from the visitor. The address is edited, not joined from pieces, so a
  // path like //other.example/x.mp4 stays a path. It only goes to our own files, never out to the network.
  const url = new URL(request.url);
  url.search = '';
  const asset = await env.ASSETS.fetch(new Request(url, { redirect: 'manual' }));

  for (const name of ['Content-Type', 'ETag', 'Last-Modified', 'Location']) {
    const value = asset.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  if (asset.status !== 200) {
    if (head) await asset.body?.cancel();
    return answer(asset.status, asset.body);
  }

  const etag = headers.get('ETag');
  if (alreadyHas(request.headers.get('if-none-match'), etag)) {
    await asset.body?.cancel();
    return answer(304);
  }

  const announced = asset.headers.get('Content-Length');
  if (Number(announced) > MAX_BUFFER) {
    headers.set('Content-Length', announced);
    if (head) await asset.body?.cancel();
    return answer(200, asset.body); // as it comes, without Accept-Ranges: pieces are not on offer here
  }

  const bytes = new Uint8Array(await asset.arrayBuffer());
  const size = bytes.length;
  headers.set('Accept-Ranges', 'bytes');

  // Range is defined for GET only. If-Range means "a piece only if the file is still the one I have": strong comparison,
  // so a weak ETag, or a date, never matches and the whole file is sent.
  const ifRange = request.headers.get('if-range');
  const sameFile = ifRange === null || (ifRange === etag && !ifRange.startsWith('W/'));
  const range = !head && sameFile ? readRange(request.headers.get('range'), size) : null;

  if (range === 'none') {
    headers.set('Content-Range', `bytes */${size}`);
    headers.delete('Content-Type'); // no body
    return answer(416);
  }
  if (range) {
    headers.set('Content-Range', `bytes ${range.start}-${range.end}/${size}`);
    headers.set('Content-Length', String(range.end - range.start + 1));
    return answer(206, bytes.subarray(range.start, range.end + 1));
  }
  headers.set('Content-Length', String(size));
  return answer(200, bytes);
}
