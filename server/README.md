# server: checkout with Stripe, and media files in pieces

Checkout is dormant. Nothing here has ever run on real Cloudflare or spoken to the real Stripe. The rules it keeps are in `docs/ARCHITECTURE.md`.

| Address | What it does |
|---|---|
| `POST /api/checkout` | `{"items":[{"id":"...","qty":1}]}` in, `{"url":"https://checkout.stripe.com/..."}` out. Prices come from `catalog/products.json`. |
| `POST /api/stripe-webhook` | Stripe reports a paid order. Signature checked first; then one log line. Nothing is stored or sent. |
| `GET`, `HEAD` for `*.mp3`, `*.mp4` | The film's music and videos, whole or in pieces (`Range`). Always on; needs no settings. |

`checkout.js`, `webhook.js` and `media.js` hold the logic and take everything they need as arguments. `worker.js` is the thin Cloudflare part. `limiter.js` decides who counts as one visitor. `http.js` holds shared helpers.
Tests: `node --test "tests/server/*.test.mjs" "tests/headers/*.test.mjs"` (no network).

## Settings

| Name | Where | Example |
|---|---|---|
| `ENVIRONMENT` | `wrangler.jsonc` | `production` takes only live keys; anything else only test keys |
| `SITE_ORIGIN` | `wrangler.jsonc` | `https://glowausa.com` (no slash at the end) |
| `CHECKOUT_ENABLED` | `wrangler.jsonc` | `"true"` turns checkout on; anything else is off |
| `STRIPE_SECRET_KEY` | Cloudflare secret | `rk_test_…` or `rk_live_…` |
| `STRIPE_WEBHOOK_SECRET` | Cloudflare secret | `whsec_…` |

Secrets: dashboard > Workers & Pages > glowa > Settings > Variables and Secrets, type **Secret**. Previews have their own set ("Previews Base"). Never in a file, a chat or an email.

Outside the secrets, `wrangler.jsonc` also has to give the Worker `CHECKOUT_LIMITER` (the `ratelimits` block). Without it checkout stays off.

In the catalogue, checkout answers 503 until all three of these are right:

- `site.currency` is `USD`. The pages always print "$".
- `site.checkout.automaticTax` is `true` or `false`, not text.
- `site.checkout.shipping` is `{ "label": "Standard shipping", "amount": 799, "minDays": 3, "maxDays": 7 }`: cents, and business days from 1 to 60. Free shipping is `"amount": 0`. `null` means "not decided", and nothing is sold.

## Music and videos (`media.js`)

- **The limitation.** Cloudflare's static files ignore the `Range` header: always 200 with the whole file. Measured in Chrome: "Skip to shop" then sends the music back to the start instead of opening the shop. Cloudflare's docs name Safari video as another case.
- **The fix** is the one in their docs: the Worker reads the file through `env.ASSETS` and answers `206` itself. It never reads from the network, and passes on nothing from the visitor except the path.
- **The cost.** Every media request runs the Worker and counts toward the free plan's 100,000 requests a day. A visit makes 3 in Chrome; Safari may make more. Over the limit, Cloudflare answers 429 instead of falling back to the plain file, so the film would lose sound and video, and checkout and the webhook would stop too.
- **After the first deploy, check it** with `curl -s -o /dev/null -D - -H "Range: bytes=0-1" <site>/music.mp3` (and `gate.mp4`, `real-flood.mp4`): the answer must be `206`. A 200 means the Worker did not get the request.
- The docs promise `*` patterns in `run_worker_first` but show none that ends in an extension. So `wrangler.jsonc` has `/*.mp3` and `/*.mp4` **and** the three file names. If the first deploy shows that the patterns work, the names can go. If it complains about the overlap, remove the names and repeat the check above. If the patterns do not work, every new video needs its own line.
- Lower-case `.mp3` and `.mp4` only. Another format needs a pattern in `wrangler.jsonc` and one in `media.js`; a test fails if a media file in `site/` has no pattern.

## For the owner, before selling

- **Switch the old GitHub Pages copy off** once the domain points to Cloudflare. Otherwise a second shop with old prices stays online.
- **Take the paid Workers plan before selling.** The free plan's 100,000 requests a day are shared by music, videos, checkout and the messages from Stripe. A script can use them up, and then all of them stop until midnight UTC.
- **Previews are public by default.** Put Cloudflare Access (a login) in front of them.

## Previews

`preview_urls` is `false`, so old versions of the shop have no public address. Per Cloudflare's docs the same switch also turns off `workers.dev` addresses for `wrangler preview`. A preview then needs a custom domain meant only for previews:

- Dashboard: Workers & Pages > glowa > Domains > Add Domain, for example `previews.glowausa.com`, **Enable for: Preview**.
- Or in `wrangler.jsonc`, as a route with `"custom_domain": true, "previews_enabled": true, "enabled": false`. Once `routes` is in the file it replaces what the dashboard has, so the real domain must be listed there too.

Do not turn `preview_urls` on instead, not even for a moment.

With Access in front, both `/api/` addresses must be let through without a login: Stripe cannot log in, and our own buy button sends no cookies. They hold only test keys there. (Not tried.)

## Turning checkout on, in this order

1. Stripe account in a sandbox / test mode. Create a **restricted** key with one permission: Checkout Sessions, Write.
2. `node tools/build.mjs`, then `wrangler deploy --dry-run`, to see that both the pages and the bundle build (the bundle was never tried).
3. Make a preview (`node tools/build.mjs`, then `wrangler preview`) and check the media files (above). Put its exact address in `previews.vars.SITE_ORIGIN`, set `CHECKOUT_ENABLED` to `"true"` there, set the test key as a preview secret, and make the preview again.
4. In Stripe, add a webhook endpoint `<preview>/api/stripe-webhook`. **Payload style: Snapshot, not Thin.** API version `2026-12-16.endive`. Only these events: `checkout.session.completed`, `checkout.session.async_payment_succeeded`. Put its signing secret in the preview.
5. Set one product to `"channel": "stripe"`, set `shipping` and `automaticTax`, build, preview, and buy it with a Stripe test card. Check price, shipping, tax, the thank-you page, the `paid` log line, the back link. Also try a declined card, and press buy more than 10 times in a minute: the answer must become 429.
6. Second limit, in the Cloudflare dashboard > Security > rate limiting rule: path equals `/api/checkout`, more than 5 requests in 10 seconds from one IP, block for 10 seconds. (The free plan has one such rule, 10-second periods.)
7. Go live: a new restricted **live** key and a new **live** webhook endpoint (Snapshot again) with its own secret, in the production settings. Set `CHECKOUT_ENABLED: "true"` at the top of `wrangler.jsonc`.
8. **Build, then deploy**: `node tools/build.mjs`, and only if it says it passed, `wrangler deploy`. The same for every price change. The `build` line in `wrangler.jsonc` repeats the build during deploy, but the docs do not promise that a failed build stops the deploy.
9. Buy one item with a real card and refund it.

### Stopping

- **Emergency: expire the Stripe key** in the Stripe dashboard. Code using that key can then open no new payment page, old versions included.
- Normal: `CHECKOUT_ENABLED: "false"`, build, deploy. This changes the newest version only. If version addresses (`preview_urls`, "Version URLs") were ever on, older versions keep their own settings and keep selling. Current code refuses to sell on such an address, but a version from before that check does not.
- **Either way, a payment page already open can still be paid until it expires, at most 60 minutes after it was opened** (`PAGE_LIFE_S`). The same goes for a price change.
- The webhook keeps working when checkout is off, on purpose: those last orders, and bank payments that take days, still have to arrive.
- A leaked key: expire it first, then set a new one.

Keep Cloudflare features that add scripts to pages (Rocket Loader, email obfuscation, automatic Web Analytics) off: the security policy blocks them. Turn on "Always Use HTTPS" and send `www` to the bare domain: `/api/` exists on `SITE_ORIGIN` only.

## Reading the log

| Line | Meaning |
|---|---|
| `paid event=... session=...` | An order was paid |
| `not paid yet ...` | A bank payment on its way; a second event follows |
| `webhook refused reason=...` | Really from Stripe, but unusable: `not_a_snapshot_event` (wrong payload style), `livemode` (test and live mixed), `no_session`, `not_json`. **Look at it: this can be a paid order.** Stripe tries again for up to three days |
| `ignored type=...` | An event we did not need; remove it from the endpoint |
| `checkout off reason=...` | Which setting or catalogue value is wrong |
| `limiter failed ...` | Cloudflare's counter broke; buyers were let through |

## Threats

| Threat | What stops it | Code / test |
|---|---|---|
| Buyer changes the price | Browser sends ids and quantities only; any extra field is a 400 | `readOrder`, `stripeForm` / "client sends a lower price" |
| Card data stolen from our pages | Card fields exist only on Stripe's page | no Stripe script anywhere |
| Injected script on our pages | Security policy with script hashes, no `unsafe-inline` for scripts | `tools/headers.mjs` / `tests/headers` |
| Another site starts checkouts in a visitor's browser | Exact `Origin`, `Sec-Fetch-Site`, JSON only, no CORS | `handleCheckout` / "origin ..." |
| Fake "paid" message | HMAC over the raw bytes, one HMAC per message, every candidate compared in constant time | `isSigned` / "wrong secret", "one byte" |
| Old message sent again | Timestamp within 300 s; within that window a repeat only repeats a log line | "301 s old" |
| Test order taken for a real one | Key kind and `livemode` must match `ENVIRONMENT` | `whyOff`, `handleWebhook` / "fails closed", "livemode" |
| Key leaks through errors or logs | Stripe's words never passed on; only error names, type, code, request id logged | every checkout test looks for the key |
| Stolen key | Restricted to creating and reading Checkout Sessions | step 1 |
| Buyer sent to a false payment page | Address must start with `https://checkout.stripe.com/`, on the server and in the browser | "url on another host" |
| Key follows a redirect | `redirect: 'error'` | happy path test |
| Huge bodies | 2 KB and 1 MB, counted while reading | "stopped while reading" |
| Old version of the shop sells at old prices | No public version addresses; `/api/` is a 404 anywhere but on `SITE_ORIGIN`; pages expire after 60 minutes | `onSite`, `PAGE_LIFE_S` / "on any other address" |
| Paid order lost behind a 200 | An unusable signed event is a 400 with a log line, so Stripe repeats it and shows it | `refuse` in `webhook.js` / "signed but unusable" |
| Page and Worker disagree on the price | Both from one build | `build` in `wrangler.jsonc`, step 8 |
| Scripts creating endless sessions, card testing | **Partly.** 10 requests a minute per visitor (an IPv6 home counts as one); no limiter, no checkout. Then step 6 and Stripe's own checks. The count is approximate and kept per Cloudflare location, so many addresses still get through | `limiter.js` / `limiter.test.mjs` |

## Left out on purpose

- Stock, order storage, emails, customer accounts, a cart page, discount codes, refunds (use the Stripe dashboard).
- **A store of handled events.** Stripe can deliver twice, at the same time, or out of order. Before `onPaid` does anything real, save the event id *and* the session id with a unique constraint, act only on the first, and only then answer 200.
- Reading anything on `/thanks/`: anyone can open that page. Only the webhook means "paid".
- Tax: with `automaticTax: true`, US-style prices are assumed (tax added on top), and each product uses the default tax code from Stripe's Tax settings.

## Checked against the official docs on 2026-12-21

- [Create a Checkout Session](https://docs.stripe.com/api/checkout/sessions/create), [versioning](https://docs.stripe.com/api/versioning), [idempotency](https://docs.stripe.com/api/idempotent_requests), [permissions per endpoint](https://docs.stripe.com/keys/permissions-reference)
- [Webhook signatures](https://docs.stripe.com/webhooks?verify=verify-manually), [thin and snapshot events](https://docs.stripe.com/webhooks/migrate-snapshot-to-thin-events), [fulfilment](https://docs.stripe.com/checkout/fulfillment), [website checklist](https://docs.stripe.com/get-started/checklist/website)
- Cloudflare: [Workers for new sites](https://developers.cloudflare.com/pages/), [`run_worker_first`](https://developers.cloudflare.com/workers/static-assets/binding/), [`_headers`](https://developers.cloudflare.com/workers/static-assets/headers/), [no `Range`](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/), [previews](https://developers.cloudflare.com/workers/previews/configuration/), [preview addresses](https://developers.cloudflare.com/workers/previews/custom-domains/), [version addresses](https://developers.cloudflare.com/workers/versions-and-deployments/version-urls/), [custom builds](https://developers.cloudflare.com/workers/wrangler/custom-builds/), [rate limiting binding](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/), [secrets](https://developers.cloudflare.com/workers/configuration/secrets/), [`fetch_redirect_error`](https://developers.cloudflare.com/workers/configuration/compatibility-flags/), [free rate limiting rule](https://developers.cloudflare.com/waf/rate-limiting-rules/)

## Not verified

- Anything on real Cloudflare or real Stripe, `wrangler.jsonc` included. No bundle was ever built; the JSON import (`with { type: 'json' }`) is proven in Node 24 only.
- Whether the free plan includes the Worker rate limiting binding: the docs do not say. If it does not, the deploy fails or the binding is missing, and checkout stays off.
- Whether a failing `build` command stops `wrangler deploy`, whether it runs before `dist/` is read, and whether `wrangler preview` runs it. The docs only say it runs as part of `wrangler deploy` and `wrangler dev`, before Wrangler processes the code. (`tools/build.mjs` leaves no `dist/` behind when it fails.)
- Previews on a custom domain, with or without Access.
- **Safari and iPhone, for the film and the media fix**, and Firefox. Everything was tried in headless Chrome only, against a local stand-in that ignores `Range` the way Cloudflare's docs describe.
- Whether `/*.mp3` and `/*.mp4` match in `run_worker_first`.
