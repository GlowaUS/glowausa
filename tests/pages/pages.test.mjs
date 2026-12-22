import assert from 'node:assert/strict';
import { access, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { generatePages, renderProductPage, renderThanksPage } from '../../tools/pages.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const load = async (f) => JSON.parse(await readFile(path.join(root, f), 'utf8'));
const real = await load('catalog/products.json');
const fixture = await load('tests/fixtures/two-products.json');

/** A copy of the fixture with its test product changed by `edit`. */
function variant(edit = () => {}) {
  const catalog = structuredClone(fixture);
  const product = catalog.products.find((p) => p.id === 'test-lamp');
  edit(product, catalog);
  return { catalog, product, html: () => renderProductPage(product, catalog) };
}
const bare = () => variant((p) => {
  p.buy = { channel: 'stripe' };
  for (const k of ['size', 'roomText', 'fine', 'facts', 'priceNote', 'compareAt']) delete p[k];
  p.images = { hero: p.images.hero };
});

async function temp(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'glowa-pages-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}
/** A root folder with our src files and, if asked, a stand-in checkout.js. */
async function tempRoot(t, { checkout }) {
  const dir = await temp(t);
  await mkdir(path.join(dir, 'src'));
  for (const f of ['shop.css', 'shop.js']) await writeFile(path.join(dir, 'src', f), await readFile(path.join(root, 'src', f)));
  if (checkout) await writeFile(path.join(dir, 'src', 'checkout.js'), '// stand-in\n');
  return dir;
}

/** What the content security policy would block. Looks only inside tags, so text such as "on=" does not count. */
function inlineCode(html) {
  const found = [];
  for (const [, attrs, body] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    if (!/\bsrc=/.test(attrs) && !/type="application\/ld\+json"/.test(attrs) && body.trim()) found.push('script');
  }
  for (const [tag] of html.matchAll(/<[a-z][^\s>]*(?:\s+[^\s=>]+(?:=(?:"[^"]*"|'[^']*'|[^\s>]+))?)*\s*\/?>/gi)) {
    const names = tag.replace(/=(?:"[^"]*"|'[^']*'|[^\s>]+)/g, '=');
    if (/\son[a-z]+=/i.test(names)) found.push('on*=');
    if (/\sstyle=/i.test(names)) found.push('style=');
  }
  return found;
}

const SECTIONS = {
  colors: 'role="radiogroup"',
  size: 'How big is it?',
  room: 'class="m-room"',
  switch: 'class="mb"',
  struck: '<s>',
  more: 'More from GlowaUS',
};
const present = (html) => Object.keys(SECTIONS).filter((k) => html.includes(SECTIONS[k]));

test('the real catalogue generates nothing', async (t) => {
  const dist = await temp(t);
  assert.deepEqual(await generatePages({ catalog: real, rootDir: root, distDir: dist }), []);
  assert.deepEqual(await readdir(dist), []);
});

test('the fixture writes one page and its two files, and lists exactly what it wrote', async (t) => {
  const dist = await temp(t);
  const files = await generatePages({ catalog: fixture, rootDir: root, distDir: dist });
  assert.deepEqual(files, ['shop/test-lamp/index.html', 'assets/shop.css', 'assets/shop.js']);
  const onDisk = (await readdir(dist, { recursive: true, withFileTypes: true })).filter((e) => e.isFile())
    .map((e) => path.relative(dist, path.join(e.parentPath, e.name)).replaceAll('\\', '/'));
  assert.deepEqual(onDisk.sort(), [...files].sort());
});

test('a draft gets no page and no card', async (t) => {
  const { catalog } = variant((p) => { p.status = 'draft'; });
  assert.deepEqual(await generatePages({ catalog, rootDir: root, distDir: await temp(t) }), []);
  assert.ok(!renderProductPage(catalog.products[0], catalog).includes('More from'));
});

test('sections follow the data', () => {
  assert.deepEqual(present(variant().html()), ['colors', 'size', 'room', 'switch', 'more']);
  assert.deepEqual(present(bare().html()), ['more']);
  assert.ok(present(variant((p) => { p.compareAt = 5000; }).html()).includes('struck'));
  assert.ok(variant((p) => { p.compareAt = 5000; p.priceNote = 'A note'; }).html().includes('<b>$39.50</b><s>$50.00</s><span>A note</span>'));
  assert.ok(!present(variant((p) => { p.images.colors.length = 1; }).html()).includes('colors'));

  const noSwitch = variant((p) => { delete p.images.roomDark; }).html();
  assert.ok(present(noSwitch).includes('room') && !present(noSwitch).includes('switch'));
  assert.ok(!present(variant((p) => { delete p.images.roomBright; }).html()).includes('room'));

  const noScale = variant((p) => { delete p.images.scale; }).html();
  assert.ok(noScale.includes('How big is it?') && !noScale.includes('scale.webp'));
  assert.ok(!variant((p) => { delete p.size; }).html().includes('scale.webp'));

  const alone = variant((p, c) => { c.products = [p]; }).html();
  assert.ok(!alone.includes('More from'));
  assert.ok(bare().html().includes('<dt>Questions</dt>'));
  assert.ok(!bare().html().includes('undefined'));
});

test('cards link home for the home product and to /shop/<id>/ for the others', () => {
  const { catalog, html } = variant();
  assert.match(html(), /<li><a href="\/"><img src="\/lamp\.jpg"/);
  assert.match(renderProductPage(catalog.products[0], catalog), /<li><a href="\/shop\/test-lamp\/"><img src="\/studio\.jpg"/);
});

test('head: title, canonical, share picture and search data', () => {
  const html = variant().html();
  assert.equal(html.match(/<title>(.*?)<\/title>/)[1], fixture.site.title);
  assert.ok(html.includes('<link rel="canonical" href="https://glowausa.com/shop/test-lamp/">'));
  assert.ok(html.includes('property="og:image" content="https://glowausa.com/studio.jpg"'));
  assert.ok(variant((p) => { p.images.share = 'og.jpg'; }).html().includes('property="og:image" content="https://glowausa.com/og.jpg"'));
  const data = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
  assert.equal(data.name, 'Test Lamp');
  assert.deepEqual(data.image, ['https://glowausa.com/studio.jpg']);
  assert.equal(data.height.value, 10);
  assert.deepEqual(data.offers, {
    '@type': 'Offer', price: '39.50', priceCurrency: 'USD', availability: 'https://schema.org/InStock', url: 'https://glowausa.com/shop/test-lamp/',
  });
});

test('search data has the same shape as on the hand-made home page', async () => {
  const pick = (html) => JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
  const home = pick(await readFile(path.join(root, 'site/index.html'), 'utf8'));
  assert.deepEqual(pick(renderProductPage(real.products[0], real)), home);
});

test('canary: catalogue text cannot become markup', () => {
  const evil = '<script>alert(1)</script>"\'</title><img src=x onerror=alert(1)>';
  const html = variant((p, c) => {
    p.name = p.headline = p.description = p.priceNote = p.size.text = p.roomText.bright = p.roomText.dark = evil;
    p.images.hero.alt = p.images.scale.alt = p.images.roomBright.alt = p.images.roomDark.alt = p.images.colors[1].name = evil;
    p.fine = [evil];
    p.facts = [{ label: evil, text: evil }];
    c.products[0].name = c.site.shop = c.site.brand = c.site.footer = evil;
  }).html();
  assert.ok(!html.includes('<script>alert(1)'));
  assert.ok(!html.includes('<img src=x'));
  assert.ok(!html.includes(evil));
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;&quot;'));
  assert.deepEqual(inlineCode(html), []);
  assert.equal(JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]).name, evil);
});

test('canary: bad links throw', () => {
  for (const bad of ['javascript:alert(1)', 'http://glowaus.etsy.com', 'https://glowaus.etsy.com.evil.test', 'https://www.etsy.com/shop/glowaus', '', undefined]) {
    assert.throws(() => variant((p) => { p.buy.etsy = bad; }).html(), TypeError, String(bad));
  }
  assert.throws(() => variant((p) => { p.buy = { channel: 'stripe', etsy: 'javascript:alert(1)' }; }).html(), TypeError);
  assert.throws(() => variant((p, c) => { c.site.instagram = 'javascript:alert(1)'; }).html(), TypeError);
  assert.throws(() => variant((p, c) => { c.site.etsyShop = 'https://evil.test'; }).html(), TypeError);
});

test('canary: bad picture names throw, wherever they are', () => {
  const places = {
    hero: (p, v) => { p.images.colors = []; p.images.hero.src = v; },
    share: (p, v) => { p.images.share = v; },
    search: (p, v) => { p.images.search = [v]; },
    color: (p, v) => { p.images.colors[1].src = v; },
    scale: (p, v) => { p.images.scale.src = v; },
    bright: (p, v) => { p.images.roomBright.src = v; },
    dark: (p, v) => { p.images.roomDark.src = v; },
    card: (p, v, c) => { c.products[0].images.hero.src = v; },
  };
  for (const [name, put] of Object.entries(places)) {
    assert.throws(() => variant((p, c) => put(p, '../secret.jpg', c)).html(), /not a plain file name/, name);
  }
});

test('bad ids, colors, sizes, channels and missing words throw', () => {
  const bad = [
    (p) => { p.id = '../x'; },
    (p) => { p.images.colors[1].swatch = 'red;}'; },
    (p) => { p.images.colors[1].wall = undefined; },
    (p) => { p.images.scale.width = '1" onload="x'; },
    (p) => { p.buy.channel = 'paypal'; },
    (p) => { p.price = 39.5; },
    (p) => { delete p.headline; },
    (p) => { delete p.images.hero; },
  ];
  bad.forEach((edit, i) => assert.throws(() => variant(edit).html(), TypeError, `case ${i}`));
});

test('nothing is written when any product is bad', async (t) => {
  const dist = await temp(t);
  const { catalog } = variant((p) => { p.images.scale.src = '../secret.jpg'; });
  await assert.rejects(generatePages({ catalog, rootDir: root, distDir: dist }));
  assert.deepEqual(await readdir(dist), []);
});

test('no inline script, handler or style', () => {
  for (const html of [variant().html(), bare().html(), renderThanksPage(fixture)]) assert.deepEqual(inlineCode(html), []);
  // the check itself can fail
  const plant = (s) => inlineCode(variant().html().replace('<main>', `<main>${s}`));
  assert.deepEqual(plant('<script>x()</script>'), ['script']);
  assert.deepEqual(plant('<a href="#" onclick="x()">x</a>'), ['on*=']);
  assert.deepEqual(plant('<p style="color:red">x</p>'), ['style=']);
});

test('Stripe pages hand the click to checkout.js, Etsy pages do not', () => {
  const etsy = variant().html();
  assert.ok(!etsy.includes('data-product') && !etsy.includes('checkout.js'));
  assert.equal(etsy.match(/<a class="buy" href="https:\/\/glowaus\.etsy\.com\/listing\/1">Get yours<\/a>/g).length, 3);
  assert.ok(etsy.includes('Checkout on Etsy'));

  const stripe = bare().html();
  assert.equal(stripe.match(/<a class="buy" href="#" data-product="test-lamp">Get yours<\/a>/g).length, 3);
  assert.ok(stripe.includes('<script src="/assets/checkout.js" defer></script>'));
  assert.ok(stripe.includes('Secure checkout by Stripe') && !stripe.includes('Checkout on Etsy'));
  const both = variant((p) => { p.buy.channel = 'stripe'; }).html();
  assert.ok(both.includes('<a class="buy" href="https://glowaus.etsy.com/listing/1" data-product="test-lamp">'));
});

test('the thank-you page and checkout.js appear only with a Stripe product', async (t) => {
  const rootDir = await tempRoot(t, { checkout: true });
  const dist = await temp(t);
  assert.deepEqual(await generatePages({ catalog: bare().catalog, rootDir, distDir: dist }),
    ['shop/test-lamp/index.html', 'thanks/index.html', 'assets/shop.css', 'assets/shop.js', 'assets/checkout.js']);

  // the home product alone on Stripe: no product page, but the button on the home page needs checkout.js
  const home = structuredClone(real);
  home.products[0].buy.channel = 'stripe';
  assert.deepEqual(await generatePages({ catalog: home, rootDir, distDir: await temp(t) }),
    ['thanks/index.html', 'assets/shop.css', 'assets/shop.js', 'assets/checkout.js']);
});

test('a missing checkout.js stops the build before anything is written', async (t) => {
  const dist = await temp(t);
  const rootDir = await tempRoot(t, { checkout: false });
  await assert.rejects(generatePages({ catalog: bare().catalog, rootDir, distDir: dist }), /src\/checkout\.js is missing/);
  await assert.rejects(access(path.join(dist, 'shop')));
});

test('thank-you page: its words, noindex, no script', () => {
  const html = renderThanksPage(fixture);
  assert.ok(html.includes('<meta name="robots" content="noindex">'));
  assert.ok(html.includes(`<title>${fixture.site.title}</title>`));
  const words = html.match(/<main>([\s\S]*?)<\/main>/)[1].replace(/<[^>]+>/g, '').split('\n').map((s) => s.trim()).filter(Boolean);
  assert.deepEqual(words, ['Thank you.', 'Your order is in. A receipt is on its way to your email.', 'Questions? Message us on Etsy or Instagram.', 'Back to glowa']);
  assert.ok(!html.includes('<script'));
});

test('fine print: the catalogue phrases, then where checkout happens', () => {
  const words = variant().html().match(/<p class="fine">(.*?)<\/p>/)[1].replace(/<[^>]+>/g, '');
  assert.equal(words, 'Test fixture · Plug-in · US shipping only · Checkout on Etsy');
});
