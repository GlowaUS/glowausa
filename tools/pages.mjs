// Makes the pages that are not hand-made: one per live product (except the home one) and the thank-you page.
// The contract is in docs/ARCHITECTURE.md. Looks: src/shop.css. Behaviour: src/shop.js.
import { access, copyFile, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { escapeHtml, formatPrice, priceNumber, siteFile } from './lib/format.mjs';
import {
  contactLinks, etsyUrl, hexColor, img, isLive, isStripe, jsonForScript, layout, productId, productPath, siteOrigin, text,
} from './pages/parts.mjs';

const CHECKOUT_NOTE = { etsy: 'Checkout on Etsy', stripe: 'Secure checkout by Stripe' };

function channel(product) {
  const c = product.buy?.channel;
  if (!Object.hasOwn(CHECKOUT_NOTE, c)) throw new TypeError(`${product.id}: buy.channel must be "etsy" or "stripe", got ${JSON.stringify(c)}`);
  return c;
}

function buyButton(product) {
  if (channel(product) === 'etsy') return `<a class="buy" href="${escapeHtml(etsyUrl(product.buy.etsy))}">Get yours</a>`;
  const fallback = product.buy.etsy ? escapeHtml(etsyUrl(product.buy.etsy)) : '#';
  return `<a class="buy" href="${fallback}" data-product="${productId(product.id)}">Get yours</a>`;
}

const nameAndPrice = (p) => `${text(p.name, 'name')}<b>${formatPrice(p.price)}</b>`;

function searchData(product, site, url) {
  const origin = siteOrigin(site);
  const { images, size } = product;
  const inches = (value) => ({ '@type': 'QuantitativeValue', value, unitCode: 'INH' });
  const photos = images.search?.length ? images.search : [images.hero.src];
  return jsonForScript({
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: product.name,
    description: product.description,
    image: photos.map((f) => `${origin}/${siteFile(f)}`),
    brand: { '@type': 'Brand', name: site.brand },
    ...(size?.heightIn && { height: inches(size.heightIn) }),
    ...(size?.widthIn && { width: inches(size.widthIn) }),
    offers: {
      '@type': 'Offer',
      price: priceNumber(product.price),
      priceCurrency: site.currency,
      availability: 'https://schema.org/InStock',
      url,
    },
  });
}

function head(product, site) {
  const origin = siteOrigin(site);
  const url = `${origin}${productPath(product)}`;
  const description = text(product.description, `${product.id}: description`);
  const { share, hero } = product.images;
  return `<meta name="description" content="${description}">
<link rel="canonical" href="${url}">
<meta property="og:title" content="${text(site.title, 'site.title')}">
<meta property="og:description" content="${description}">
<meta property="og:type" content="website">
<meta property="og:url" content="${url}">
<meta property="og:image" content="${origin}/${siteFile(share ?? hero.src)}">${share ? '' : `
<meta property="og:image:alt" content="${text(hero.alt, 'hero alt')}">`}
<meta name="twitter:card" content="summary_large_image">
<script type="application/ld+json">
${searchData(product, site, url)}
</script>`;
}

function heroSection(product, site) {
  const { hero } = product.images;
  const colors = product.images.colors ?? [];
  const choice = colors.length > 1;
  // The first color is the photo everyone sees first; the others lie on top of it, invisible until chosen.
  const base = choice ? { ...colors[0], alt: hero.alt } : hero;
  const tint = colors.length ? ` data-tint="${hexColor(colors[0].wall)}"` : '';
  const stacked = choice ? colors.slice(1).map((c) => img(c, { alt: '', cls: 'cl', lazy: true })).join('') : '';
  const swatches = choice ? `
    <p class="swl">Try a color</p>
    <div class="sws" role="radiogroup" aria-label="Try a color">${colors.map((c, i) => `<button class="sw" type="button" role="radio" aria-checked="${i === 0}" tabindex="${i ? -1 : 0}" aria-label="${text(c.name, 'color name')}" data-swatch="${hexColor(c.swatch)}" data-wall="${hexColor(c.wall)}"></button>`).join('')}</div>` : '';
  const was = product.compareAt == null ? '' : `<s>${formatPrice(product.compareAt)}</s>`;
  const note = product.priceNote ? `<span>${text(product.priceNote, 'priceNote')}</span>` : '';
  // Each phrase is one piece, so a line never breaks inside "14-day returns". shop.css hides the dot that would start a line.
  const fine = [...(product.fine ?? []), CHECKOUT_NOTE[channel(product)]]
    .map((f, i) => `<span>${i ? '<i> · </i>' : ''}${text(f, 'fine')}</span>`).join('');
  return `<section class="hero">
  <div class="shot"${tint}><div class="halo"></div>${img(base, { first: true })}${stacked}</div>
  <div class="info">
    <p class="kick">${text(product.name, 'name')} · ${text(site.shop, 'site.shop')}</p>
    <h1>${text(product.headline, `${product.id}: headline`)}</h1>
    <p class="price"><b>${formatPrice(product.price)}</b>${was}${note}</p>${swatches}
    <div class="ctas">${buyButton(product)}</div>
    <p class="fine">${fine}</p>
  </div>
</section>`;
}

function sizeSection(product) {
  if (!product.size?.text) return '';
  const { scale } = product.images;
  return `<section class="m-size${scale ? '' : ' solo'}">${scale ? `
  ${img(scale, { lazy: true })}` : ''}
  <div class="mt">
    <h2>How big is it?</h2>
    <p>${text(product.size.text, 'size.text')}</p>
  </div>
</section>`;
}

function roomSection(product) {
  const { roomBright, roomDark } = product.images;
  if (!roomBright) return '';
  const { bright, dark } = product.roomText ?? {};
  const words = bright || (roomDark && dark) ? `
    <p>${bright ? text(bright, 'roomText.bright') : ''}</p>` : '';
  const darkText = roomDark && dark ? ` data-dark="${text(dark, 'roomText.dark')}"` : '';
  return `<section class="m-room"${darkText}>
  <div class="mp">${img(roomBright, { lazy: true })}${roomDark ? img(roomDark, { cls: 'dk', lazy: true, hidden: true }) : ''}</div>
  <div class="mt">
    <h2>In a bright room</h2>${words}${roomDark ? `
    <button class="mb" type="button">Turn the room lights off</button>` : ''}
  </div>
</section>`;
}

function factsSection(product, site) {
  const rows = (product.facts ?? []).map((f) => [text(f.label, 'fact label'), text(f.text, 'fact text')]);
  rows.push(['Questions', `Message us on ${contactLinks(site)}.`]);
  return `<section class="m-facts">
  <h2>Before you order</h2>
  <dl>
${rows.map(([dt, dd]) => `    <div><dt>${dt}</dt><dd>${dd}</dd></div>`).join('\n')}
  </dl>
</section>`;
}

function moreSection(product, catalog) {
  const others = catalog.products.filter((p) => isLive(p) && p.id !== product.id);
  if (!others.length) return '';
  return `<section class="m-more">
  <h2>More from ${text(catalog.site.shop, 'site.shop')}</h2>
  <ul>
${others.map((p) => `    <li><a href="${productPath(p)}">${img(p.images.hero, { alt: '', lazy: true })}<p>${nameAndPrice(p)}</p></a></li>`).join('\n')}
  </ul>
</section>`;
}

/** The page of one product, as a full HTML document. */
export function renderProductPage(product, catalog) {
  const { site } = catalog;
  productId(product.id);
  if (!product.images?.hero) throw new TypeError(`${product.id}: images.hero is missing`);
  const body = [
    heroSection(product, site),
    sizeSection(product),
    roomSection(product),
    factsSection(product, site),
    `<div class="m-last"><p>${nameAndPrice(product)}</p>${buyButton(product)}</div>`,
    moreSection(product, catalog),
  ].filter(Boolean).join('\n');
  return layout({
    site,
    head: head(product, site),
    body,
    after: `<div class="mbar" inert><p>${nameAndPrice(product)}</p>${buyButton(product)}</div>\n`,
    scripts: isStripe(product) ? ['shop.js', 'checkout.js'] : ['shop.js'],
  });
}

/** Where a buyer lands after paying. Fixed words; it reads nothing from the address. */
export function renderThanksPage(catalog) {
  const { site } = catalog;
  return layout({
    site,
    head: '<meta name="robots" content="noindex">',
    body: `<section class="ty">
  <h1>Thank you.</h1>
  <p>Your order is in. A receipt is on its way to your email.</p>
  <p>Questions? Message us on ${contactLinks(site)}.</p>
  <p><a href="/">Back to ${text(site.brand, 'site.brand')}</a></p>
</section>`,
  });
}

/** Writes the pages and the files they need into distDir. Returns what it wrote, relative to distDir. */
export async function generatePages({ catalog, rootDir, distDir }) {
  const live = catalog.products.filter(isLive);
  const sellsByStripe = live.some(isStripe);

  // Everything that can fail on bad data happens before the first file is written.
  const pages = live.filter((p) => !p.home).map((p) => [`shop/${productId(p.id)}/index.html`, renderProductPage(p, catalog)]);
  if (sellsByStripe) pages.push(['thanks/index.html', renderThanksPage(catalog)]);
  const assets = pages.length ? ['shop.css', 'shop.js'] : [];
  if (sellsByStripe) {
    assets.push('checkout.js');
    await access(path.join(rootDir, 'src', 'checkout.js')).catch(() => {
      throw new Error('src/checkout.js is missing, but a live product sells through Stripe. Its buy button would not work.');
    });
  }

  const written = [];
  for (const [file, html] of pages) {
    await mkdir(path.join(distDir, path.dirname(file)), { recursive: true });
    await writeFile(path.join(distDir, file), html);
    written.push(file);
  }
  if (assets.length) await mkdir(path.join(distDir, 'assets'), { recursive: true });
  for (const name of assets) {
    await copyFile(path.join(rootDir, 'src', name), path.join(distDir, 'assets', name));
    written.push(`assets/${name}`);
  }
  return written;
}
