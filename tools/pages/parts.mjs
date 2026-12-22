// Pieces shared by the product page and the thank-you page. Every catalogue value passes through one of the
// checks here before it reaches a page; a bad or missing value throws, so the build stops instead of publishing it.
import { escapeHtml, httpsUrl, siteFile } from '../lib/format.mjs';

const ETSY_HOST = 'glowaus.etsy.com';
const FONTS = 'https://fonts.googleapis.com/css2?family=Gloock&family=Hanken+Grotesk:wght@400;500;600;700&family=Albert+Sans:wght@400;500;600&display=swap';

/** The browser title. The owner's rule: only "glowa", on every page. Change it here if that changes. */
export function pageTitle(site) {
  return site.title;
}

/** Text a customer reads, escaped. Missing text throws; otherwise the page would say "undefined". */
export function text(value, what) {
  if (typeof value !== 'string' || !value.trim()) throw new TypeError(`${what}: text is missing in the catalogue`);
  return escapeHtml(value);
}

export function productId(id) {
  if (typeof id !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)) throw new TypeError(`not a product id: ${JSON.stringify(id)}`);
  return id;
}

export function hexColor(value) {
  if (typeof value !== 'string' || !/^#[0-9A-Fa-f]{6}$/.test(value)) throw new TypeError(`not a color like #FF9F1C: ${JSON.stringify(value)}`);
  return value;
}

export const etsyUrl = (value) => httpsUrl(value, { host: ETSY_HOST });
export const siteOrigin = (site) => new URL(httpsUrl(site.origin)).origin;
export const isLive = (p) => p.status === 'live';
export const isStripe = (p) => p.buy?.channel === 'stripe';
export const productPath = (p) => (p.home ? '/' : `/shop/${productId(p.id)}/`);

/** An <img> for a catalogue photo. alt defaults to the catalogue's; pass alt: '' only for a photo that repeats another. */
export function img(photo, { alt = photo.alt, cls, lazy = false, first = false, hidden = false } = {}) {
  const size = ['width', 'height'].map((k) => {
    if (photo[k] == null) return '';
    if (!Number.isInteger(photo[k]) || photo[k] <= 0) throw new TypeError(`${photo.src}: ${k} must be a whole number of pixels`);
    return ` ${k}="${photo[k]}"`;
  }).join('');
  return `<img${cls ? ` class="${cls}"` : ''} src="/${siteFile(photo.src)}"${size} alt="${alt === '' ? '' : text(alt, `alt of ${photo.src}`)}"`
    + `${lazy ? ' loading="lazy"' : ''}${first ? ' fetchpriority="high"' : ''}${hidden ? ' aria-hidden="true"' : ''}>`;
}

/** JSON for a <script type="application/ld+json"> block: no character in it can close the block. */
export function jsonForScript(data) {
  return JSON.stringify(data).replace(/[<>&\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

/** "Etsy or Instagram", both linked. */
export function contactLinks(site) {
  return `<a href="${escapeHtml(etsyUrl(site.etsyShop))}">Etsy</a> or <a href="${escapeHtml(httpsUrl(site.instagram))}">Instagram</a>`;
}

/** The whole document around a page: head, bar with the wordmark, main, footer. `head` and `body` are finished HTML. */
export function layout({ site, head, body, after = '', scripts = [] }) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${text(pageTitle(site), 'site.title')}</title>
${head}
<meta name="theme-color" content="#0b0806">
<link rel="icon" href="/icon-192.png" type="image/png" sizes="192x192">
<link rel="icon" href="/favicon.ico" sizes="32x32">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="${escapeHtml(FONTS)}" rel="stylesheet">
<link href="/assets/shop.css" rel="stylesheet">
${scripts.map((s) => `<script src="/assets/${siteFile(s)}" defer></script>\n`).join('')}</head>
<body>
<header class="bar"><a class="brand" href="/">${text(site.brand, 'site.brand')}</a></header>
<main>
${body}
</main>
<footer class="ft">${text(site.footer, 'site.footer')} · <a href="${escapeHtml(httpsUrl(site.instagram))}">Instagram</a></footer>
${after}</body>
</html>
`;
}
