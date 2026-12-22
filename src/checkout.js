// Buy buttons of products sold through our own checkout: <a class="buy" href="<fallback>" data-product="<id>">.
// Asks our server for a Stripe page and goes there. If that fails, the link's own address (Etsy) is used instead.
(() => {
  'use strict';
  const STRIPE_PAGE = 'https://checkout.stripe.com/';
  const SORRY = 'Checkout isn’t available right now. Please try again in a minute.';
  const links = document.querySelectorAll('a.buy[data-product]');
  let busy = false; // one for the whole page: the hero, the bar and the closing button all buy the same way

  function setBusy(on) {
    busy = on;
    links.forEach((a) => (on ? a.setAttribute('aria-busy', 'true') : a.removeAttribute('aria-busy')));
  }

  async function checkoutUrl(id) {
    const response = await fetch('/api/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: [{ id, qty: 1 }] }),
      credentials: 'omit',
      signal: AbortSignal.timeout(15000),
    });
    const { url } = await response.json();
    if (!response.ok || typeof url !== 'string' || !url.startsWith(STRIPE_PAGE)) throw new Error('no checkout page');
    return url;
  }

  function sayAfter(link, text) {
    let note = link.nextElementSibling;
    if (!note || !note.classList.contains('buy-msg')) {
      note = document.createElement('span');
      note.className = 'buy-msg';
      note.setAttribute('role', 'alert');
      link.after(note);
    }
    note.textContent = '';
    // A screen reader announces a change inside the box, so the words go in after the box is on the page.
    if (text) setTimeout(() => { note.textContent = text; }, 50);
  }

  links.forEach((link) => link.addEventListener('click', async (event) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    if (link.nextElementSibling?.classList.contains('buy-msg')) sayAfter(link, '');
    try {
      location.assign(await checkoutUrl(link.dataset.product));
      return; // stay busy: the page is leaving
    } catch {
      const fallback = link.getAttribute('href') || '';
      if (fallback.startsWith('https://')) {
        location.assign(fallback);
        return;
      }
      sayAfter(link, SORRY);
      setBusy(false);
    }
  }));

  // Coming back with the browser's back button can bring the page back exactly as it was left: busy.
  addEventListener('pageshow', () => setBusy(false));
})();
