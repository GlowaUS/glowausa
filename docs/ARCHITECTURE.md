# glowa site: how it is put together

One hand-made page today, built to grow into a small shop: more products, and later our own checkout with Stripe.
This file is the contract between the parts. Change it first when a part's job changes.

## Folders

| Folder | What it is | Who writes it |
|---|---|---|
| `site/` | The hand-made home page: landing, film, shop for the first product (one screen with Color and Size tabs and a details sheet). Published as is. | By hand, with care (see `GLOWA_SITE_HANDOFF.md`) |
| `catalog/products.json` | Every product and every shop fact. The one place a price, a link or a size is written. | By hand |
| `src/` | Styles and scripts for the generated pages (`shop.css`, `shop.js`, `checkout.js`). | By hand |
| `tools/` | The build: checks, page generator, security headers. Node 24, no packages. | By hand |
| `server/` | The only code that runs on a server: checkout, the Stripe webhook, and byte ranges for music and video. | By hand, reviewed for security |
| `wrangler.jsonc` | Cloudflare settings. No secrets in it, ever. | By hand |
| `tests/` | `node --test`. No browser, no network. | By hand |
| `dist/` | What gets published: `site/` + generated pages + `_headers`. Never edited, never committed. | `node tools/build.mjs` |

## The catalogue (`catalog/products.json`)

- `site`: shop-wide facts (origin, names, links, checkout rules).
- `products[]`, each with:
  - `id`: lowercase letters, digits, dashes. Also the page address: `/shop/<id>/` (not `/lamps/`: a later product may not be a lamp, and an address is hard to change once people have linked to it).
  - `status`: `live` (published) or `draft` (ignored by the build).
  - `home`: `true` for the one product whose page is the hand-made home page `/`. It gets no generated page.
  - `price`, `compareAt`: US cents, whole numbers. `compareAt` may be `null`. It is shown struck through, so it must be a price the product really sold at.
  - `buy.channel`: `etsy` (button goes to `buy.etsy`) or `stripe` (button starts our checkout; `buy.etsy`, if present, is the fallback).
  - `buy.etsy`: always in the `https://glowaus.etsy.com...` form. Etsy refunds part of its fee only for links in that form.
  - `images.*.src`: file names inside `site/` (shared by every page). `images.hero` and every `images.colors[].src` are square photos taken from the same spot, so they lie exactly on top of each other and nothing is cut off in the round frame.
  - Everything a customer reads (`headline`, `description`, `size.text`, `facts`, `fine`, `roomText`) is written here, in plain English. The generator adds no claims of its own.
- A section of a product page appears only when its data is there: no `images.colors` means no color buttons, no `roomDark` means no light switch, and so on.

## The build (`node tools/build.mjs`)

1. Check: the catalogue is well formed, and the hand-made home page says the same as the catalogue (price, struck price, the three sizes, Etsy links, product name, search data, title). Any difference stops the build.
2. Check: no secret keys anywhere in the files that would be committed or published. Every file is read as raw bytes, whatever its name, size or folder.
3. Copy `site/` to `dist/` (without `CNAME` and `.nojekyll`, which only GitHub Pages reads). Only known kinds of files are published; anything else in `site/` stops the build.
4. `generatePages({ catalog, rootDir, distDir })` from `tools/pages.mjs`: one page per live product that is not `home`, at `dist/shop/<id>/index.html`; the thank-you page `dist/thanks/index.html` only if some live product sells through Stripe; `src/*` copied to `dist/assets/` only if a page needs it. Returns the list of files it wrote (paths relative to `dist/`).
5. `sitemap.xml` and `robots.txt`.
6. `writeHeaders({ distDir, catalog })` from `tools/headers.mjs`: writes `dist/_headers` with the security headers. The content security policy lists the hash of every inline script found in `dist/**/*.html`, so it is always computed from the files that will be served.

`node tools/build.mjs --check` runs steps 1 and 2 only and writes nothing.
With one product, the build output is the home page plus `sitemap.xml`, `robots.txt` and `_headers`. Nothing else appears until a second product is added.

## Publishing today (GitHub Pages)

- The live site, glowausa.com, is GitHub Pages serving the root of the `main` branch. GitHub Pages cannot run the build, so `main` holds only what is published: the contents of `dist/` plus `site/CNAME` and `site/.nojekyll`. The source lives on the working branch. Never edit `main` by hand.
- To publish: on the source branch, with nothing uncommitted, run `npm test` and `npm run build`. Then replace everything in `main` with `dist/`, `CNAME` and `.nojekyll` in one commit whose message names the source commit, and push it. To take a publish back, revert that commit and push.
- GitHub Pages does not read `_headers`, so the live site is served without the security policy until it moves to a host that reads it. The page does not depend on the policy to work.
- Only the owner decides when to publish.

## Our own letters on the home page

- `site/glowa-isik.woff2` is the brand's typeface, Glowa (a copy; the original lives in the brand kit). Only the shop headline and the stage's headline use it. The logo is a drawing inside the page, not text. The film captions and the price stay in Gloock.
- The font has one axis, `ISIK`: 0 is thin ("small light"), 100 is heavy ("big light"). Letters keep their width along the whole axis, so text never reflows.
- The shop headline stays at `ISIK` 0. The stage's headline moves along the axis through the CSS variable `--isik` on `.pk-h`: 100 while the big light is on (opening B), 0 otherwise.
- The lit "o" is the zero-width character U+E000, which only this font has. It is drawn only when `<html>` has the class `glowa`, set after the font has loaded.
- `font-src` in the security policy therefore allows `'self'` next to Google's font host. Without it the browser blocks the file.
- The logo is the kit's small-size drawing (`glowa-kucuk-boy.svg`, thicker hairlines), because both places show it under 100 px wide. The light inside its "o" is an ellipse fitted to that drawing.
- `--lamp` on `:root` is the colour of the lamp the visitor picked (the swatch itself). The lit "o" in the headline and in the logo use it. `--tint` is something else: the colour of the glow on the wall in each photo, which for the pink lamp is blue.

## The stage: the first screen of the home page

- `#pick` is a layer on top of the home page. It shows one picture with every lamp on it, the line "turn off the big light." and a label under each lamp. Picking the Wave walks into its page, which is the same document underneath; the logo and the browser's Back button return to the stage. The address becomes `#wave` at the pick, and a load with `#wave` in the address (a shared link, a reload, coming back from Etsy) opens the shop directly.
- The door: the first pick of a visit opens the page's own landing (`#gate`), where the visitor chooses "Watch it glow" (the film, which ends in the shop) or "Shop". Its video starts from the beginning at the pick; nothing else plays. Back or the landing's logo returns to the stage, and the next pick opens the landing again. Once the film or the shop has been opened, later picks in the same visit go straight to the shop. The page itself remembers this: `#gate` has the class `off` from then on.
- The stage's script is always in one of five modes: `stage`, `going` (the walk in), `door` (the landing is up), `shop` (past the landing: the film or the shop) and `coming` (the walk back). Keys reach the page only in `door` and `shop`. While the landing is up, everything else in the page is inert, so the keyboard cannot reach the film's top bar before it is shown. Under the stage the landing is inert and its video is paused; coming back from the landing leaves the page as it is, coming back from the film or the shop also stops them (`reel.seek(96)`).
- A lamp without a page of its own says "Coming soon" and cannot be picked. Today that is the Rattan lamp (left) and the three bear lamps (right). Their names, prices and links must come from the owner; nothing is invented.
- `site/sahne/` holds 14 pictures: two sets of seven states. `uzun-*` (1080 x 2340) is for tall screens, `genis-*` (2400 x 1500) for wide ones; only the set in use is loaded. The states are stacked and cross-faded through `data-lit` on `#pick`: `all` (every lamp on), `a0` and `a01` (the Wave alone, then the Wave and the Rattan: the steps of opening A), `big` (the big light on, for opening B), and `f0`, `f1`, `f2` (the Wave, the left lamp or the right group in focus while the pointer or finger is on it).
- The pictures are renders of the real print files in their real colours, graded to the brand's evening look. The Wave is the lamp that is on sale (shade "Tur 35", 219 mm wide, on the KAT2 base). The scene, its light passes and the grading recipe are large and are kept outside this repository.
- Everything on the stage is placed in the picture's own units (a 1200 x 1500 frame). The zones of the three lamps, the label line, the zoom origin and the Wave's shade (width and centre) are numbers in the stage's style and script. They are measured in the 3D scene and must be measured again whenever the picture changes.
- The walk scales and moves the stage until the Wave's shade lies on the shade of the picture behind it, then cross-fades, so the visitor never sees two lamps. For the landing that is the first frame of `gate.mp4` (shade 352 wide, centre 361,712 in 720 x 1280), mapped through the video's box, `object-fit: cover` and `object-position`; for the shop it is `lamp.jpg` (646 wide, centre 600,405 in the 1200 square). Measure again if either file changes. On wide screens the landing's video is a card on the right, so the picture slides there more than it grows, and its left and top edges melt into the background on the way. If the video's box cannot be measured, the simple zoom is used. With reduced motion there is only a short cross-fade, and the landing's video stands still.
- The opening plays once per visit and never with reduced motion. `?open=a` (the default) turns the lamps on one after another, `?open=b` turns the big light off, `?open=none` skips it. `?debug=1` draws the zones. `?zoom=plain` uses a simple zoom instead of the aimed one.
- The stage has its own inline script, apart from the page's script, so that a failure in one leaves the other running. The security policy therefore lists two script hashes, and a test pins that number.
- The stage only uses the page's public parts: `#gate` with its video, logo and class `off`, `#go`, `#toShop`, `window.reel.seek` and the `shop` class on `#ui`.

## Generated pages

- No inline scripts and no inline event handlers. Scripts and styles are files under `/assets/`.
- A buy button for a Stripe product is `<a class="buy" href="<fallback>" data-product="<id>">`. `assets/checkout.js` takes over the click. Without JavaScript, or if checkout fails, the link leads to `buy.etsy` when the product has one. A Stripe-only product has no fallback: its link is `#` and a failed checkout shows a short note next to the button.
- The browser title is `site.title` on every page unless the owner decides otherwise (his rule: the site title is only "glowa").

## Checkout (dormant until the owner opens Stripe and turns it on)

Card data never touches this site. The buyer pays on Stripe's own page.

```
browser  --POST /api/checkout {items:[{id,qty}]}-->  server/  --Stripe API-->  Checkout Session
browser  <--{url}--   then goes to checkout.stripe.com
Stripe   --POST /api/stripe-webhook (signed)-->  server/
```

Rules the server code must keep:

1. **Prices come from the catalogue on the server.** The browser sends product ids and quantities, nothing else is trusted.
2. **Fails closed.** No key, wrong kind of key for the environment, or `CHECKOUT_ENABLED` not `"true"`: answer 503, do nothing.
3. **Secrets live only in the host's encrypted settings**: `STRIPE_SECRET_KEY` (a restricted key), `STRIPE_WEBHOOK_SECRET`. Never in the repository, never in logs, never in an answer to the browser.
4. **Test and live never mix.** `ENVIRONMENT=production` accepts only live keys; anything else accepts only test keys.
5. **Every input is checked**: method, content type, body size, origin, shape, known product id, whole quantity within limits.
6. **Webhook events are believed only after the signature and its timestamp are verified** on the raw body.
7. **Errors say little.** The browser gets a short code. Details go to the log, without personal data or secrets.
8. **Never on without a request limit.** Checkout enabled without the rate-limit binding answers 503.
9. **One address only.** `/api/*` answers only on `SITE_ORIGIN`. Cloudflare's public per-version addresses stay switched off (`preview_urls: false`): they would keep an old version, with its old prices and the live key, reachable after a change.
10. **Nothing is guessed from the catalogue.** Currency is `USD`, `automaticTax` is a real boolean, and shipping is stated (free shipping is amount 0) whenever a product sells through Stripe. Anything else is a build failure and a 503.
11. **Pages and server come from the same catalogue.** Build, then deploy, always together.
12. **A payment page lives 60 minutes.** After a price change or a stop, an already open page can still be paid for that long, not longer.
13. **A signed Stripe message that cannot be used is refused with 400 and logged**, so Stripe retries and shows the failure. A paid order never disappears behind a 200.

## Music and video need byte ranges

The film seeks inside `music.mp3`, and iPhones ask for video in pieces. Cloudflare's static file serving answers such requests with the whole file, which breaks seeking. So requests for `.mp3` and `.mp4` go through `server/media.js`, which cuts out the requested bytes. A host that serves ranges by itself does not need this.

## Working rules

- No packages from npm. If something seems to need one, stop and say why.
- Never write a secret, not even a test key, into a file. Tests build fake keys from parts at run time.
- Do not open pages in a visible browser. Checks are headless.
- Customer-facing words: English, short, concrete, no claims that are not in the catalogue.
