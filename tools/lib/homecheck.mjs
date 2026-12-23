// The home page is written by hand, so nothing stops it drifting away from the catalogue. This stops the build when it does.
// Small patterns for one known file, not an HTML parser. A thing that cannot be found is a problem, never a silent pass.

import { formatPrice, priceNumber } from './format.mjs';

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", apos: "'", nbsp: '\u00a0', middot: '\u00b7', rsquo: '\u2019' };
const decode = (s) => s.replace(/&(amp|lt|gt|quot|#39|apos|nbsp|middot|rsquo);/g, (_, name) => ENTITIES[name]);

/** Value of one attribute inside a single opening tag, or null. */
function attr(tag, name) {
  const m = tag.match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i'));
  return m ? decode(m[1] ?? m[2] ?? m[3]) : null;
}

export function checkHomePage(html, catalog) {
  const product = catalog.products.find((p) => p.status === 'live' && p.home === true);
  if (!product) return ['home page: the catalogue has no live product with "home": true to compare with'];
  const { site } = catalog;
  const problems = [];
  const bad = (text) => problems.push(`home page (site/index.html): ${text}`);

  // Text inside a comment is not on the page, so it must not satisfy a check.
  const page = html.replace(/<!--[\s\S]*?-->/g, '');
  const price = formatPrice(product.price);

  const title = page.match(/<title>([\s\S]*?)<\/title>/i);
  if (!title) bad('could not find the <title>');
  else if (decode(title[1]) !== site.title) bad(`the <title> is "${decode(title[1])}" but site.title is "${site.title}"`);

  const meta = (page.match(/<meta\b[^>]*>/gi) ?? []).find((tag) => attr(tag, 'name') === 'description');
  if (!meta) bad('could not find the meta description');
  else if (attr(meta, 'content') !== product.description) bad('the meta description differs from the product description in the catalogue');

  checkShopCard(page, product, price, bad);
  checkSize(page, product, bad);

  const toShop = page.match(/<button\b[^>]*\sid="toShop"[^>]*>([\s\S]*?)<\/button>/i);
  if (!toShop) bad('could not find the <button id="toShop">');
  else if (!toShop[1].includes(`<b>${price}</b>`)) bad(`the landing button #toShop does not show <b>${price}</b>`);

  const noscriptLinks = [...page.matchAll(/<noscript>([\s\S]*?)<\/noscript>/gi)]
    .flatMap((block) => [...block[1].matchAll(/<a\b[^>]*>([\s\S]*?)<\/a>/gi)]);
  if (noscriptLinks.length === 0) bad('could not find the shop link inside <noscript>');
  for (const link of noscriptLinks) {
    const text = decode(link[1]).trim();
    if (!text.endsWith(price)) bad(`the <noscript> shop link reads "${text}" and should end with ${price}`);
  }

  checkEtsyLinks(page, product, site, bad);
  checkSearchData(page, product, site, bad);
  if (product.buy.channel === 'stripe') checkStripe(page, product, bad);
  return problems;
}

function checkShopCard(page, product, price, bad) {
  const cards = [...page.matchAll(/<p\s+class="price"[^>]*>([\s\S]*?)<\/p>/gi)];
  if (cards.length === 0) return bad('could not find the price in the shop card (<p class="price">)');
  for (const [, inner] of cards) {
    const m = inner.match(/^\s*<b>([^<]*)<\/b>(?:\s*<s>([^<]*)<\/s>)?/i);
    if (!m) {
      bad('could not find the price in the shop card (expected <b>price</b> first inside <p class="price">)');
      continue;
    }
    const [, shown, struck] = m;
    if (shown !== price) bad(`the price in the shop card is ${shown} but the catalogue says ${price}`);
    if (product.compareAt === null) {
      if (/<s[\s>]/i.test(inner)) bad('the shop card shows a struck price (<s>) but compareAt is null');
    } else {
      const want = formatPrice(product.compareAt);
      if (struck === undefined) bad(`could not find the struck price <s>${want}</s> right after the price in the shop card`);
      else if (struck !== want) bad(`the struck price in the shop card is ${struck} but the catalogue says ${want}`);
    }
  }
}

// The three figures on the Size tab: <b data-size="height">11.8 in</b> and so on.
function checkSize(page, product, bad) {
  const tags = page.match(/<[a-z][^>]*\sdata-size\b[^>]*>[^<]*/gi) ?? [];
  for (const [name, field] of [['height', 'heightIn'], ['width', 'widthIn'], ['base', 'baseIn']]) {
    const found = tags.filter((tag) => attr(tag, 'data-size') === name);
    if (found.length !== 1) {
      bad(`expected exactly one element with data-size="${name}", found ${found.length}`);
      continue;
    }
    const inches = product.size?.[field];
    const shown = decode(found[0].slice(found[0].indexOf('>') + 1));
    if (inches === undefined) bad(`the page shows data-size="${name}" but the catalogue has no size.${field}`);
    else if (shown !== `${inches} in`) bad(`data-size="${name}" reads "${shown}" but the catalogue says "${inches} in"`);
  }
}

function checkEtsyLinks(page, product, site, bad) {
  let count = 0;
  for (const m of page.matchAll(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi)) {
    const href = decode(m[1] ?? m[2] ?? m[3]);
    let host;
    try {
      host = new URL(href, site.origin).hostname.replace(/\.$/, '');
    } catch {
      continue;
    }
    if (host !== 'etsy.com' && !host.endsWith('.etsy.com')) continue;
    count += 1;
    if (href !== product.buy.etsy) {
      const line = page.slice(0, m.index).split('\n').length;
      bad(`Etsy link "${href}" (near line ${line}, comments not counted) must be exactly "${product.buy.etsy ?? '(no buy.etsy in the catalogue)'}"`);
    }
  }
  if (count === 0 && product.buy.etsy) bad('could not find any Etsy link');
}

function checkSearchData(page, product, site, bad) {
  const blocks = [...page.matchAll(/<script\b[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi)];
  if (blocks.length !== 1) return bad(`expected one application/ld+json block (search data), found ${blocks.length}`);
  let data;
  try {
    data = JSON.parse(blocks[0][1]);
  } catch (err) {
    return bad(`the search data (ld+json) is not valid JSON: ${err.message}`);
  }
  const same = (field, got, want) => {
    if (got === undefined || want === undefined) bad(`search data (ld+json) ${field}: missing on the page or in the catalogue`);
    else if (got !== want) bad(`search data (ld+json) ${field} is ${JSON.stringify(got)} but the catalogue says ${JSON.stringify(want)}`);
  };
  same('name', data?.name, product.name);
  same('description', data?.description, product.description);
  same('offers.price', data?.offers?.price, priceNumber(product.price));
  same('offers.priceCurrency', data?.offers?.priceCurrency, site.currency);
  same('height.value', data?.height?.value, product.size?.heightIn);
  same('width.value', data?.width?.value, product.size?.widthIn);

  const got = [data?.image ?? []].flat();
  const want = (product.images?.search ?? []).map((name) => `${site.origin}/${name}`);
  if (got.length === 0) bad('search data (ld+json) image: none listed');
  else if (got.length !== want.length || got.some((url, i) => url !== want[i])) {
    bad(`search data (ld+json) image is ${JSON.stringify(got)} but images.search gives ${JSON.stringify(want)}`);
  }
}

// Without these two the Stripe button would quietly behave like a plain link.
function checkStripe(page, product, bad) {
  const scripts = page.match(/<script\b[^>]*>/gi) ?? [];
  if (!scripts.some((tag) => ['assets/checkout.js', '/assets/checkout.js'].includes(attr(tag, 'src')))) {
    bad(`${product.id} sells through Stripe: add <script src="/assets/checkout.js" defer></script> to the page`);
  }
  const buyLinks = (page.match(/<a\b[^>]*>/gi) ?? []).filter((tag) => (attr(tag, 'class') ?? '').split(/\s+/).includes('buy'));
  if (buyLinks.length === 0) bad('could not find any <a class="buy"> button');
  const missing = buyLinks.filter((tag) => attr(tag, 'data-product') !== product.id).length;
  if (missing) bad(`${product.id} sells through Stripe: add data-product="${product.id}" to every <a class="buy"> (${missing} of ${buyLinks.length} lack it)`);
}
