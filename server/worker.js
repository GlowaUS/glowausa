// The Cloudflare Worker: the two endpoints, and music and videos in pieces (media.js). Pages, images and scripts are
// served by Cloudflare from dist/ without running this file (wrangler.jsonc: assets.run_worker_first). A request, other
// than a page visit, for a file that does not exist can also land here. It gets the same 404 as an unknown API address.

import { handleCheckout } from './checkout.js';
import { json, logSafe, onSite } from './http.js';
import { handleMedia, isMediaPath } from './media.js';
import { handleWebhook } from './webhook.js';

async function route(request, env) {
  const { pathname } = new URL(request.url);
  if (!pathname.startsWith('/api/')) return isMediaPath(pathname) ? handleMedia(request, env) : json(404, { error: 'not_found' });
  // Before anything else: on any other address, old versions of this Worker included, there is no API.
  if (!onSite(request, env)) return json(404, { error: 'not_found' });
  if (pathname === '/api/checkout') return handleCheckout(request, env);
  if (pathname === '/api/stripe-webhook') return handleWebhook(request, env);
  return json(404, { error: 'not_found' });
}

export default {
  async fetch(request, env, _ctx) {
    try {
      return await route(request, env);
    } catch (error) {
      // The kind of error only: a message could quote the request.
      console.log(`api error type=${logSafe(error?.name)}`);
      return json(500, { error: 'internal' });
    }
  },
};
