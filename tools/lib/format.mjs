// Small helpers shared by the build and the page generator. No dependencies.

/** 4969 -> "$49.69". Prices are whole US cents everywhere; this is the only place they become text. */
export function formatPrice(cents) {
  if (!Number.isInteger(cents) || cents < 0) throw new TypeError(`price must be whole cents, got ${JSON.stringify(cents)}`);
  return `$${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')}`;
}

/** 4969 -> "49.69" (for search data, where the currency is a separate field). */
export function priceNumber(cents) {
  return formatPrice(cents).slice(1);
}

/** Text from the catalogue, safe to put between tags or inside a double-quoted attribute. */
export function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * A link from the catalogue, checked before it goes into a page: https only, and on the expected host when one is given.
 * Throws instead of returning something unsafe.
 */
export function httpsUrl(value, { host } = {}) {
  let u;
  try {
    u = new URL(String(value));
  } catch {
    throw new TypeError(`not a web address: ${JSON.stringify(value)}`);
  }
  if (u.protocol !== 'https:') throw new TypeError(`address must start with https://, got ${JSON.stringify(value)}`);
  if (u.username || u.password) throw new TypeError(`address must not carry a login: ${JSON.stringify(value)}`);
  if (host && u.hostname !== host) throw new TypeError(`address must be on ${host}, got ${JSON.stringify(value)}`);
  return u.href;
}

/** A file name inside site/: no folders, no dots leading out. */
export function siteFile(name) {
  if (typeof name !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name) || name.includes('..')) {
    throw new TypeError(`not a plain file name: ${JSON.stringify(name)}`);
  }
  return name;
}
