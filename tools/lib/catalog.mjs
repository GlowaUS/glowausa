// The catalogue is the one place a price or a link is written, so a mistake in it goes everywhere.
// Validation collects every problem at once, so one run shows the whole list to fix.

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { httpsUrl, siteFile } from './format.mjs';

export function loadCatalog(rootDir) {
  const file = join(rootDir, 'catalog', 'products.json');
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch (err) {
    throw new Error(`cannot read catalog/products.json (${err.code ?? err.message})`);
  }
  try {
    return JSON.parse(text);
  } catch (err) {
    throw new Error(`catalog/products.json is not valid JSON: ${err.message}`);
  }
}

export function liveProducts(catalog) {
  const list = Array.isArray(catalog?.products) ? catalog.products : [];
  return list.filter((p) => p?.status === 'live');
}

export function homeProduct(catalog) {
  return liveProducts(catalog).find((p) => p.home === true);
}

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isText = (v) => typeof v === 'string' && v.trim() !== '';
const isWhole = (v, min, max = Number.MAX_SAFE_INTEGER) => Number.isInteger(v) && v >= min && v <= max;

export function validateCatalog(catalog, { siteDir }) {
  const problems = [];
  if (!isObject(catalog)) return ['catalog: must be an object with "site" and "products"'];
  validateSite(catalog.site, problems);

  if (!Array.isArray(catalog.products) || catalog.products.length === 0) {
    problems.push('catalog: products must be a non-empty list');
    return problems;
  }

  // Exact names, because Windows ignores letter case but the web host does not.
  let siteFiles = new Set();
  try {
    siteFiles = new Set(readdirSync(siteDir, { withFileTypes: true }).filter((e) => e.isFile()).map((e) => e.name));
  } catch {
    problems.push('catalog: the site/ folder could not be read');
  }

  const seen = new Set();
  catalog.products.forEach((product, i) => validateProduct(product, i, { seen, siteFiles, problems }));

  validateOwnCheckout(catalog, problems);

  const homes = liveProducts(catalog).filter((p) => p.home === true);
  if (homes.length !== 1) {
    const names = homes.map((p) => p.id).join(', ') || 'none';
    problems.push(`catalog: field home: exactly one live product must have "home": true (found: ${names})`);
  }
  return problems;
}

function validateSite(site, problems) {
  const bad = (field, why) => problems.push(`site: field ${field}: ${why}`);
  if (!isObject(site)) return bad('site', 'is missing');

  let origin;
  try {
    origin = new URL(site.origin);
  } catch {
    origin = null;
  }
  if (!origin || origin.protocol !== 'https:' || origin.origin !== site.origin) {
    bad('origin', 'must be an https address with no path and no trailing slash, like https://example.com');
  }
  // The home page check compares against these two.
  if (!isText(site.title)) bad('title', 'must be a non-empty string');
  // Every page prints "$", so any other currency would charge something else than the page says.
  if (site.currency !== 'USD') bad('currency', 'must be "USD"');

  const checkout = site.checkout;
  if (!isObject(checkout)) return bad('checkout', 'is missing');

  const countries = checkout.allowedCountries;
  if (!Array.isArray(countries) || countries.length === 0 || !countries.every((c) => typeof c === 'string' && /^[A-Z]{2}$/.test(c))) {
    bad('checkout.allowedCountries', 'must be a non-empty list of two-letter codes, like ["US"]');
  }
  for (const field of ['maxQtyPerLine', 'maxLines']) {
    if (!isWhole(checkout[field], 1, 20)) bad(`checkout.${field}`, 'must be a whole number from 1 to 20');
  }

  // The server collects tax only when this is exactly true, so "true" or a missing field would silently collect none.
  if (typeof checkout.automaticTax !== 'boolean') bad('checkout.automaticTax', 'must be true or false, without quotes');

  const shipping = checkout.shipping;
  if (shipping === null) return;
  if (!isObject(shipping)) return bad('checkout.shipping', 'must be null or { label, amount, minDays, maxDays }');
  if (!isText(shipping.label)) bad('checkout.shipping.label', 'must be a non-empty string');
  if (!isWhole(shipping.amount, 0)) bad('checkout.shipping.amount', 'must be whole cents, 0 or more');
  for (const field of ['minDays', 'maxDays']) {
    // Stripe refuses 0, and server/checkout.js refuses anything outside 1 to 60: caught here, checkout never goes dark over it.
    if (!isWhole(shipping[field], 1, 60)) bad(`checkout.shipping.${field}`, 'must be a whole number of business days from 1 to 60');
  }
  if (shipping.minDays > shipping.maxDays) bad('checkout.shipping.minDays', 'must not be greater than maxDays');
}

// Rules that start to matter once something live is sold through our own checkout instead of Etsy.
function validateOwnCheckout(catalog, problems) {
  const sold = liveProducts(catalog).filter((p) => p.buy?.channel === 'stripe');
  if (sold.length === 0) return;
  if (catalog.site?.checkout?.shipping === null) {
    problems.push('site: field checkout.shipping: must not be null while a product sells through Stripe; for free shipping write an amount of 0');
  }
  for (const p of sold) {
    // Everything a customer reads on the product's page.
    const texts = [['headline', p.headline], ['description', p.description], ['priceNote', p.priceNote], ['size.text', p.size?.text]];
    for (const key of Object.keys(p.roomText ?? {})) texts.push([`roomText.${key}`, p.roomText[key]]);
    if (Array.isArray(p.fine)) p.fine.forEach((line, i) => texts.push([`fine[${i}]`, line]));
    if (Array.isArray(p.facts)) p.facts.forEach((f, i) => texts.push([`facts[${i}].label`, f?.label], [`facts[${i}].text`, f?.text]));
    for (const [field, value] of texts) {
      if (typeof value === 'string' && /etsy/i.test(value)) {
        problems.push(`product ${p.id}: field ${field}: mentions Etsy, but this product sells through our own checkout`);
      }
    }
  }
}

function validateProduct(p, index, { seen, siteFiles, problems }) {
  if (!isObject(p)) {
    problems.push(`product #${index + 1}: must be an object`);
    return;
  }
  const name = isText(p.id) ? p.id : `#${index + 1}`;
  const bad = (field, why) => problems.push(`product ${name}: field ${field}: ${why}`);

  if (typeof p.id !== 'string' || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(p.id)) {
    bad('id', 'must be lowercase letters, digits and single dashes');
  } else if (seen.has(p.id)) {
    bad('id', 'is used by more than one product');
  }
  seen.add(p.id);

  if (p.status !== 'live' && p.status !== 'draft') bad('status', 'must be "live" or "draft"');
  if (!isWhole(p.price, 1)) bad('price', 'must be a positive whole number of cents');
  if (p.compareAt !== null && !(Number.isInteger(p.compareAt) && p.compareAt > p.price)) {
    bad('compareAt', 'must be null or a whole number of cents greater than price');
  }
  for (const field of ['name', 'headline', 'description']) {
    if (!isText(p[field])) bad(field, 'must be a non-empty string');
  }

  validateBuy(p.buy, bad);
  validateImages(p.images, siteFiles, bad);

  if (!Array.isArray(p.facts)) bad('facts', 'must be a list of { label, text }');
  else {
    p.facts.forEach((f, i) => {
      if (!isText(f?.label) || !isText(f?.text)) bad(`facts[${i}]`, 'needs a non-empty label and text');
    });
  }
  if (!Array.isArray(p.fine) || !p.fine.every((line) => typeof line === 'string')) bad('fine', 'must be a list of strings');
}

function validateBuy(buy, bad) {
  if (!isObject(buy)) return bad('buy', 'is missing');
  if (buy.channel !== 'etsy' && buy.channel !== 'stripe') bad('buy.channel', 'must be "etsy" or "stripe"');
  if (buy.etsy !== undefined && buy.etsy !== null) {
    try {
      httpsUrl(buy.etsy, { host: 'glowaus.etsy.com' });
      if (new URL(buy.etsy).port) throw new TypeError('address must not carry a port');
    } catch (err) {
      bad('buy.etsy', err.message);
    }
  } else if (buy.channel === 'etsy') {
    bad('buy.etsy', 'is required when buy.channel is "etsy"');
  }
}

// Each picture section is optional; a section that is there must point at a real file.
function validateImages(images, siteFiles, bad) {
  if (!isObject(images)) return bad('images', 'is missing');

  const file = (field, value) => {
    try {
      siteFile(value);
    } catch (err) {
      return bad(field, err.message);
    }
    if (!siteFiles.has(value)) bad(field, `no file named "${value}" in site/ (letter case counts)`);
  };
  const list = (field, value, each) => {
    if (value === undefined) return;
    if (!Array.isArray(value)) return bad(field, 'must be a list');
    value.forEach((item, i) => each(item, `${field}[${i}]`));
  };

  for (const key of ['hero', 'scale', 'roomBright', 'roomDark']) {
    if (images[key] !== undefined) file(`images.${key}.src`, images[key]?.src);
  }
  if (images.share !== undefined) file('images.share', images.share);
  list('images.search', images.search, (item, field) => file(field, item));
  list('images.colors', images.colors, (color, field) => {
    file(`${field}.src`, color?.src);
    for (const key of ['swatch', 'wall']) {
      if (typeof color?.[key] !== 'string' || !/^#[0-9A-Fa-f]{6}$/.test(color[key])) bad(`${field}.${key}`, 'must be a color like #RRGGBB');
    }
  });
}
