import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkHomePage } from '../../tools/lib/homecheck.mjs';
import { realCatalog, realHome } from './helpers.mjs';

const catalog = realCatalog();
const page = realHome();

/** Change one thing in the real page; fails if the thing to change is not there, so the test cannot pass by accident. */
function plant(from, to, html = page) {
  assert.ok(html.includes(from), `the page no longer contains: ${from}`);
  return html.replace(from, () => to);
}

test('the real home page agrees with the catalogue', () => {
  assert.deepEqual(checkHomePage(page, catalog), []);
});

const canaries = [
  ['shop card price', '<p class="price"><b>$49.70</b>', '<p class="price"><b>$39.69</b>', 'shop card'],
  ['landing button price', 'Shop \u00b7 <b>$49.70</b>', 'Shop \u00b7 <b>$39.69</b>', '#toShop'],
  ['one Etsy link', 'href="https://glowaus.etsy.com">Get yours', 'href="https://www.etsy.com/shop/GlowaUS">Get yours', 'Etsy link'],
  ['title', '<title>glowa</title>', '<title>glowa shop</title>', '<title>'],
  ['search data price', '"price":"49.70"', '"price":"39.69"', 'offers.price'],
  ['struck price', '<s>$70.00</s>', '<s>$79.99</s>', 'struck price'],
  ['struck price removed', '<s>$70.00</s>', '', 'struck price'],
  ['meta description', '<meta name="description" content="A 3D', '<meta name="description" content="The 3D', 'meta description'],
  ['noscript price', 'Shop on Etsy \u00b7 $49.70', 'Shop on Etsy \u00b7 $39.69', 'noscript'],
  ['search data name', '"name":"Cozy Wave Lamp"', '"name":"Wave Lamp"', '(ld+json) name'],
  ['search data height', '"value":11.8', '"value":12', 'height.value'],
  ['search data image', 'glowausa.com/room.jpg"', 'glowausa.com/studio.jpg"', '(ld+json) image'],
  ['search data currency', '"priceCurrency":"USD"', '"priceCurrency":"EUR"', 'priceCurrency'],
  ['search data broken', '{"@context"', '{@context"', 'not valid JSON'],
  ['size height', '<b data-size="height">11.8 in</b>', '<b data-size="height">11.9 in</b>', 'data-size="height" reads "11.9 in" but the catalogue says "11.8 in"'],
  ['size width', '<b data-size="width">8.6 in</b>', '<b data-size="width">8.5 in</b>', 'data-size="width" reads "8.5 in" but the catalogue says "8.6 in"'],
  ['size base', '<b data-size="base">4.8 in</b>', '<b data-size="base">4.8 cm</b>', 'data-size="base" reads "4.8 cm" but the catalogue says "4.8 in"'],
  ['size missing', '<b data-size="width">', '<b>', 'exactly one element with data-size="width", found 0'],
  ['size twice', '<b data-size="base">4.8 in</b>', '<b data-size="base">4.8 in</b><b data-size="base">4.8 in</b>', 'exactly one element with data-size="base", found 2'],
  ['price card gone', '<p class="price">', '<p class="cost">', 'could not find the price'],
  ['button gone', 'id="toShop" class', 'id="shopNow" class', 'could not find the <button'],
];

for (const [name, from, to, expected] of canaries) {
  test(`planted fault gives exactly one problem: ${name}`, () => {
    const problems = checkHomePage(plant(from, to), catalog);
    assert.equal(problems.length, 1, JSON.stringify(problems));
    assert.ok(problems[0].includes(expected), problems[0]);
  });
}

test('a struck price on the page is a problem when compareAt is null', () => {
  const c = realCatalog();
  c.products[0].compareAt = null;
  const problems = checkHomePage(page, c);
  assert.equal(problems.length, 1);
  assert.match(problems[0], /compareAt is null/);
});

test('a commented-out price does not satisfy the check', () => {
  const html = plant('<p class="price">', '<!--<p class="price">');
  const problems = checkHomePage(plant('Launch price</span></p>', 'Launch price</span></p>-->', html), catalog);
  assert.ok(problems.some((p) => p.includes('could not find the price')));
});

test('an empty page fails every lookup instead of passing', () => {
  assert.ok(checkHomePage('', catalog).length >= 6);
});

test('switching to Stripe says exactly what to add, and accepts it once added', () => {
  const c = realCatalog();
  c.products[0].buy.channel = 'stripe';
  const before = checkHomePage(page, c);
  assert.equal(before.length, 2, JSON.stringify(before));
  assert.ok(before.some((p) => p.includes('<script src="/assets/checkout.js" defer></script>')));
  assert.ok(before.some((p) => p.includes('data-product="cozy-wave-lamp"')));

  const ready = page
    .replaceAll('<a class="buy"', '<a class="buy" data-product="cozy-wave-lamp"')
    .replace('</body>', '<script src="/assets/checkout.js" defer></script></body>');
  assert.deepEqual(checkHomePage(ready, c), []);
});
