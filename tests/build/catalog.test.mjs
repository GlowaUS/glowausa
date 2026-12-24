import assert from 'node:assert/strict';
import { test } from 'node:test';
import { homeProduct, liveProducts, loadCatalog, validateCatalog } from '../../tools/lib/catalog.mjs';
import { realCatalog, ROOT, SITE } from './helpers.mjs';

const check = (catalog) => validateCatalog(catalog, { siteDir: SITE });

test('the real catalogue has no problems', () => {
  const catalog = loadCatalog(ROOT);
  assert.deepEqual(check(catalog), []);
  assert.equal(homeProduct(catalog).id, 'cozy-wave-lamp');
  assert.ok(liveProducts(catalog).length >= 1);
});

const shipping = { label: 'Standard', amount: 0, minDays: 2, maxDays: 5 };

// The real product, moved to our own checkout with everything that needs: shipping set and no Etsy wording.
const sellOnStripe = (c, p) => {
  p.buy.channel = 'stripe';
  c.site.checkout.shipping = { ...shipping };
  p.fine = ['Plug-in', '14-day returns'];
  p.facts = [{ label: 'Returns', text: '14 days.' }];
};

// [what is planted, how, a text the problem must contain]
const faults = [
  ['automaticTax as text', (c) => { c.site.checkout.automaticTax = 'true'; }, 'checkout.automaticTax'],
  ['automaticTax as number', (c) => { c.site.checkout.automaticTax = 0; }, 'checkout.automaticTax'],
  ['automaticTax null', (c) => { c.site.checkout.automaticTax = null; }, 'checkout.automaticTax'],
  ['automaticTax missing', (c) => { delete c.site.checkout.automaticTax; }, 'checkout.automaticTax'],
  ['other currency', (c) => { c.site.currency = 'JPY'; }, 'field currency'],
  ['currency in lower case', (c) => { c.site.currency = 'usd'; }, 'field currency'],
  ['currency missing', (c) => { delete c.site.currency; }, 'field currency'],
  ['Stripe without shipping', (c, p) => { sellOnStripe(c, p); c.site.checkout.shipping = null; }, 'checkout.shipping: must not be null'],
  ['Stripe with Etsy in fine', (c, p) => { sellOnStripe(c, p); p.fine.push('Checkout on Etsy'); }, 'product cozy-wave-lamp: field fine[2]'],
  ['Stripe with Etsy in a fact', (c, p) => { sellOnStripe(c, p); p.facts[0].text = '14 days, through ETSY.'; }, 'product cozy-wave-lamp: field facts[0].text'],
  ['Stripe with Etsy in a fact label', (c, p) => { sellOnStripe(c, p); p.facts[0].label = 'etsy'; }, 'product cozy-wave-lamp: field facts[0].label'],
  ['Stripe with Etsy in the description', (c, p) => { sellOnStripe(c, p); p.description = 'Also sold on Etsy.'; }, 'product cozy-wave-lamp: field description'],
  ['Stripe with Etsy in the room text', (c, p) => { sellOnStripe(c, p); p.roomText = { ...p.roomText, dark: 'As seen on Etsy.' }; }, 'product cozy-wave-lamp: field roomText.dark'],
  ['second product on Stripe with Etsy text', (c, p) => {
    c.site.checkout.shipping = { ...shipping };
    c.products.push({ ...structuredClone(p), id: 'two', home: false, buy: { channel: 'stripe' } });
  }, 'product two: field facts[3].text'],
  ['bad id', (c, p) => { p.id = 'Bad_Id'; }, 'product Bad_Id: field id'],
  ['repeated id', (c, p) => c.products.push({ ...p, home: false }), 'used by more than one'],
  ['bad status', (c, p) => c.products.push({ ...p, id: 'two', home: false, status: 'sold' }), 'product two: field status'],
  ['no home', (c, p) => { p.home = false; }, 'field home'],
  ['two homes', (c, p) => c.products.push({ ...p, id: 'two' }), 'field home'],
  ['zero price', (c, p) => { p.price = 0; p.compareAt = null; }, 'field price'],
  ['fraction price', (c, p) => { p.price = 49.69; }, 'field price'],
  ['compareAt not above price', (c, p) => { p.compareAt = p.price; }, 'field compareAt'],
  ['compareAt missing', (c, p) => { delete p.compareAt; }, 'field compareAt'],
  ['bad channel', (c, p) => { p.buy.channel = 'ebay'; }, 'field buy.channel'],
  ['etsy channel without link', (c, p) => { delete p.buy.etsy; }, 'field buy.etsy'],
  ['etsy http', (c, p) => { p.buy.etsy = 'http://glowaus.etsy.com'; }, 'field buy.etsy'],
  ['etsy other host', (c, p) => { p.buy.etsy = 'https://www.etsy.com/shop/GlowaUS'; }, 'field buy.etsy'],
  ['etsy look-alike host', (c, p) => { p.buy.etsy = 'https://glowaus.etsy.com.evil.test'; }, 'field buy.etsy'],
  ['hero path', (c, p) => { p.images.hero.src = '../lamp.jpg'; }, 'images.hero.src'],
  ['share missing file', (c, p) => { p.images.share = 'nope.jpg'; }, 'images.share'],
  ['search wrong case', (c, p) => { p.images.search[0] = 'Lamp.jpg'; }, 'images.search[0]'],
  ['color file', (c, p) => { p.images.colors[1].src = 'nope.webp'; }, 'images.colors[1].src'],
  ['scale file', (c, p) => { p.images.scale.src = 'nope.webp'; }, 'images.scale.src'],
  ['roomBright file', (c, p) => { p.images.roomBright = { alt: 'no src' }; }, 'images.roomBright.src'],
  ['roomDark file', (c, p) => { p.images.roomDark = { src: 'a/b.webp' }; }, 'images.roomDark.src'],
  ['swatch', (c, p) => { p.images.colors[0].swatch = 'red'; }, 'images.colors[0].swatch'],
  ['wall', (c, p) => { p.images.colors[2].wall = '#FFF'; }, 'images.colors[2].wall'],
  ['origin slash', (c) => { c.site.origin += '/'; }, 'field origin'],
  ['origin path', (c) => { c.site.origin += '/shop'; }, 'field origin'],
  ['origin http', (c) => { c.site.origin = 'http://glowausa.com'; }, 'field origin'],
  ['no title', (c) => { c.site.title = ''; }, 'field title'],
  ['no countries', (c) => { c.site.checkout.allowedCountries = []; }, 'allowedCountries'],
  ['long country', (c) => { c.site.checkout.allowedCountries = ['USA']; }, 'allowedCountries'],
  ['qty too high', (c) => { c.site.checkout.maxQtyPerLine = 21; }, 'maxQtyPerLine'],
  ['lines zero', (c) => { c.site.checkout.maxLines = 0; }, 'maxLines'],
  ['shipping label', (c) => { c.site.checkout.shipping = { ...shipping, label: ' ' }; }, 'shipping.label'],
  ['shipping amount', (c) => { c.site.checkout.shipping = { ...shipping, amount: -1 }; }, 'shipping.amount'],
  ['shipping days', (c) => { c.site.checkout.shipping = { ...shipping, maxDays: 2.5 }; }, 'shipping.maxDays'],
  ['shipping order', (c) => { c.site.checkout.shipping = { ...shipping, minDays: 9 }; }, 'shipping.minDays'],
  ['shipping zero days', (c) => { c.site.checkout.shipping = { ...shipping, minDays: 0 }; }, 'shipping.minDays'],
  ['shipping too slow', (c) => { c.site.checkout.shipping = { ...shipping, maxDays: 61 }; }, 'shipping.maxDays'],
  ['shipping missing', (c) => { delete c.site.checkout.shipping; }, 'checkout.shipping'],
  ['empty name', (c, p) => { p.name = ''; }, 'field name'],
  ['empty headline', (c, p) => { p.headline = '  '; }, 'field headline'],
  ['no description', (c, p) => { delete p.description; }, 'field description'],
  ['facts not a list', (c, p) => { p.facts = 'x'; }, 'field facts'],
  ['fact without text', (c, p) => { p.facts[0] = { label: 'Light' }; }, 'facts[0]'],
  ['fine not strings', (c, p) => { p.fine = [1]; }, 'field fine'],
];

for (const [name, plant, expected] of faults) {
  test(`caught: ${name}`, () => {
    const catalog = realCatalog();
    plant(catalog, catalog.products[0]);
    const problems = check(catalog);
    assert.ok(problems.some((p) => p.includes(expected)), `no problem mentions "${expected}": ${JSON.stringify(problems)}`);
  });
}

test('valid shipping is accepted', () => {
  const catalog = realCatalog();
  catalog.site.checkout.shipping = shipping;
  assert.deepEqual(check(catalog), []);
});

for (const automaticTax of [true, false]) {
  test(`a Stripe product with shipping, no Etsy wording and automaticTax ${automaticTax} is accepted`, () => {
    const catalog = realCatalog();
    sellOnStripe(catalog, catalog.products[0]);
    catalog.site.checkout.automaticTax = automaticTax;
    assert.equal(catalog.site.checkout.shipping.amount, 0);
    assert.deepEqual(check(catalog), []);
  });
}

test('an Etsy product keeps its Etsy wording next to a Stripe product', () => {
  const catalog = realCatalog();
  catalog.site.checkout.shipping = shipping;
  const second = { ...structuredClone(catalog.products[0]), id: 'two', home: false };
  sellOnStripe(catalog, second);
  catalog.products.push(second);
  assert.deepEqual(check(catalog), []);
});

test('a draft Stripe product does not bring the Stripe rules', () => {
  const catalog = realCatalog();
  catalog.products.push({ ...structuredClone(catalog.products[0]), id: 'two', home: false, status: 'draft', buy: { channel: 'stripe' } });
  assert.equal(catalog.site.checkout.shipping, null);
  assert.deepEqual(check(catalog), []);
});

test('all problems are collected, not only the first', () => {
  const catalog = realCatalog();
  catalog.products[0].price = -1;
  catalog.products[0].name = '';
  catalog.site.checkout.maxLines = 99;
  assert.ok(check(catalog).length >= 3);
});

test('a broken catalogue shape is reported, not crashed on', () => {
  assert.equal(check(null).length, 1);
  assert.ok(check({ site: null, products: [null] }).length >= 2);
});
