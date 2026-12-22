import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { afterEach, beforeEach, mock, test } from 'node:test';
import { handleMedia } from '../../server/media.js';
import { ORIGIN } from './helpers.mjs';

const FILE = randomBytes(1000);
const ETAG = '"abc123"';
const MODIFIED = 'Mon, 21 Dec 2026 10:00:00 GMT';
const CACHE = 'public, max-age=0, must-revalidate';

// Any call to the network is a failure: the Worker may only read its own files.
beforeEach(() => mock.method(globalThis, 'fetch', () => assert.fail('no network')));
afterEach(() => mock.restoreAll());

/** Behaves as Cloudflare documents: ignores Range, 200 with the whole file, no Accept-Ranges. Remembers its requests. */
function fakeAssets({ body = FILE, status = 200, headers = {} } = {}) {
  const seen = [];
  return {
    seen,
    fetch: async (request) => {
      seen.push(request);
      const h = new Headers({ 'content-type': 'audio/mpeg', etag: ETAG, 'last-modified': MODIFIED, 'cache-control': CACHE });
      for (const [k, v] of Object.entries(headers)) v === null ? h.delete(k) : h.set(k, v);
      return new Response(body, { status, headers: h });
    },
  };
}

async function run(headers = {}, { method = 'GET', path = '/music.mp3', assets = fakeAssets() } = {}) {
  const response = await handleMedia(new Request(ORIGIN + path, { method, headers }), { ASSETS: assets });
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(response.headers.get('cache-control'), CACHE);
  return { status: response.status, h: (n) => response.headers.get(n), body: Buffer.from(await response.arrayBuffer()), seen: assets.seen };
}

function whole(r) {
  assert.equal(r.status, 200);
  assert.ok(r.body.equals(FILE));
  assert.equal(r.h('content-length'), '1000');
  assert.equal(r.h('content-range'), null);
  assert.equal(r.h('accept-ranges'), 'bytes');
  assert.equal(r.h('content-type'), 'audio/mpeg');
  assert.equal(r.h('etag'), ETAG);
  assert.equal(r.h('last-modified'), MODIFIED);
}

test('no Range: the whole file, and pieces are offered', async () => whole(await run()));

const PIECES = {
  'bytes=0-': [0, 999], // what Chrome sends first
  'bytes=0-1': [0, 1], // what Safari is known to send first
  'bytes=0-0': [0, 0],
  'bytes=100-199': [100, 199],
  'bytes=999-': [999, 999],
  'bytes=999-999': [999, 999],
  'bytes=0-999': [0, 999],
  'bytes=500-1000': [500, 999],
  'bytes=500-99999999999999999999999': [500, 999],
  'bytes=-1': [999, 999],
  'bytes=-300': [700, 999],
  'bytes=-1000': [0, 999],
  'bytes=-5000': [0, 999],
  'Bytes=5-6': [5, 6],
};
for (const [range, [a, b]] of Object.entries(PIECES)) {
  test(`206 for ${range}`, async () => {
    const r = await run({ range });
    assert.equal(r.status, 206);
    assert.equal(r.h('content-range'), `bytes ${a}-${b}/1000`);
    assert.equal(r.h('content-length'), String(b - a + 1));
    assert.ok(r.body.equals(FILE.subarray(a, b + 1)));
    assert.equal(r.h('accept-ranges'), 'bytes');
    assert.equal(r.h('content-type'), 'audio/mpeg');
    assert.equal(r.h('etag'), ETAG);
    assert.equal(r.h('last-modified'), MODIFIED);
  });
}

for (const range of ['bytes=1000-', 'bytes=1000-1001', 'bytes=5000-', 'bytes=-0']) {
  test(`416 for ${range}`, async () => {
    const r = await run({ range });
    assert.equal(r.status, 416);
    assert.equal(r.h('content-range'), 'bytes */1000');
    assert.equal(r.body.length, 0);
  });
}
test('416 for any range of an empty file', async () => {
  for (const range of ['bytes=0-', 'bytes=-5']) {
    const r = await run({ range }, { assets: fakeAssets({ body: new Uint8Array(0) }) });
    assert.equal(r.status, 416);
    assert.equal(r.h('content-range'), 'bytes */0');
  }
});

for (const range of ['bytes=', 'bytes=-', 'bytes=a-b', 'bytes=5-2', 'bytes 0-1', 'items=0-1', 'bytes=0-1,5-6', 'bytes=0-1, -5', 'bytes=1.5-3', 'bytes=--5']) {
  test(`ignored, whole file: ${range}`, async () => whole(await run({ range })));
}

test('If-Range: a piece only for the very same file', async () => {
  assert.equal((await run({ range: 'bytes=0-9', 'if-range': ETAG })).status, 206);
  for (const other of ['"old"', `W/${ETAG}`, 'abc123', MODIFIED]) whole(await run({ range: 'bytes=0-9', 'if-range': other }));
  // A weak ETag never matches, not even itself; and with no ETag there is nothing to compare.
  const weak = await run({ range: 'bytes=0-9', 'if-range': `W/${ETAG}` }, { assets: fakeAssets({ headers: { etag: `W/${ETAG}` } }) });
  assert.equal(weak.status, 200);
  assert.equal((await run({ range: 'bytes=0-9', 'if-range': ETAG }, { assets: fakeAssets({ headers: { etag: null } }) })).status, 200);
});

test('If-None-Match: 304 without a body when the browser has the file', async () => {
  for (const tag of [ETAG, `W/${ETAG}`, `"x", ${ETAG}`, '*']) {
    const r = await run({ 'if-none-match': tag });
    assert.equal(r.status, 304, tag);
    assert.equal(r.body.length, 0);
    assert.equal(r.h('etag'), ETAG);
  }
  whole(await run({ 'if-none-match': '"old"' }));
});

test('HEAD: the headers of the whole file, no body, Range ignored', async () => {
  for (const headers of [{}, { range: 'bytes=0-9' }]) {
    const r = await run(headers, { method: 'HEAD' });
    assert.equal(r.status, 200);
    assert.equal(r.body.length, 0);
    assert.equal(r.h('content-length'), '1000');
    assert.equal(r.h('accept-ranges'), 'bytes');
    assert.equal(r.h('etag'), ETAG);
  }
});

test('other methods: 405, the files are not touched', async () => {
  for (const method of ['POST', 'PUT', 'DELETE', 'OPTIONS']) {
    const r = await run({}, { method });
    assert.equal(r.status, 405);
    assert.equal(r.h('allow'), 'GET, HEAD');
    assert.equal(r.seen.length, 0);
  }
});

test('an answer other than 200 keeps its status, with or without Range', async () => {
  for (const status of [404, 500, 503]) {
    for (const headers of [{}, { range: 'bytes=0-1' }]) {
      const r = await run(headers, { assets: fakeAssets({ body: 'gone', status }) });
      assert.equal(r.status, status);
      assert.equal(r.body.toString(), 'gone');
      assert.equal(r.h('accept-ranges'), null);
    }
    assert.equal((await run({}, { method: 'HEAD', assets: fakeAssets({ body: 'gone', status }) })).body.length, 0);
  }
});

test('the files get a clean request: own path only, no header of the visitor', async () => {
  const headers = { range: 'bytes=0-1', cookie: 'a=b', authorization: 'x', 'if-range': ETAG, 'if-none-match': '"x"', 'x-forwarded-host': 'evil.example' };
  const r = await run(headers, { path: '/gate.mp4?file=/etc/passwd&u=https://evil.example/x.mp4' });
  assert.equal(r.status, 206);
  assert.equal(r.seen.length, 1);
  assert.equal(r.seen[0].url, `${ORIGIN}/gate.mp4`);
  assert.equal(r.seen[0].method, 'GET');
  assert.deepEqual([...r.seen[0].headers.keys()], []);
  assert.equal((await run({}, { method: 'HEAD' })).seen[0].method, 'GET');
});
test('a path that looks like another host stays a path', async () => {
  assert.equal((await run({}, { path: '//evil.example/x.mp4' })).seen[0].url, `${ORIGIN}//evil.example/x.mp4`);
});

test('a file over 32 MB is passed on without being read into memory', async () => {
  let pulled = 0;
  const body = new ReadableStream({ pull(c) { pulled++ < 3 ? c.enqueue(FILE) : c.close(); } }, { highWaterMark: 0 });
  const assets = fakeAssets({ body, headers: { 'content-length': String(32 * 1024 * 1024 + 1) } });
  const response = await handleMedia(new Request(`${ORIGIN}/big.mp4`, { headers: { range: 'bytes=0-1' } }), { ASSETS: assets });
  assert.equal(response.status, 200);
  assert.equal(pulled, 0, 'nothing read before the browser asks');
  assert.equal(response.headers.get('accept-ranges'), null);
  assert.equal(Buffer.from(await response.arrayBuffer()).length, 3000);
});
test('a file of exactly 32 MB still comes in pieces', async () => {
  const assets = fakeAssets({ headers: { 'content-length': String(32 * 1024 * 1024) } });
  assert.equal((await run({ range: 'bytes=0-1' }, { assets })).status, 206);
});
