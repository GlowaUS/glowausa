// Behaviour of a product page: color buttons, the room light switch, the small buy bar on phones.
// Colors and texts come from data-* attributes written by tools/pages.mjs. Each part is skipped when its section is not on the page.
(() => {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => [...document.querySelectorAll(s)];

  /* color buttons: the photos are stacked, the chosen one fades in, the soft light takes the color of the wall in that photo */
  const shot = $('.shot');
  if (shot?.dataset.tint) shot.style.setProperty('--tint', shot.dataset.tint);
  const swatches = $$('.sw');
  const photos = $$('.shot .cl');
  const choose = (i) => {
    swatches.forEach((b, k) => {
      b.setAttribute('aria-checked', String(k === i));
      b.tabIndex = k === i ? 0 : -1;
    });
    photos.forEach((p, k) => p.classList.toggle('on', k === i - 1));
    shot.style.setProperty('--tint', swatches[i].dataset.wall);
  };
  const STEP = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
  swatches.forEach((b, i) => {
    b.style.setProperty('--c', b.dataset.swatch);
    b.addEventListener('click', () => choose(i));
    b.addEventListener('keydown', (e) => {
      if (!STEP[e.key] || e.altKey || e.ctrlKey || e.metaKey) return;
      e.preventDefault();
      const next = (i + STEP[e.key] + swatches.length) % swatches.length;
      choose(next);
      swatches[next].focus();
    });
  });

  /* light switch */
  const room = $('.m-room');
  const button = $('.mb');
  if (room && button) {
    const title = room.querySelector('h2');
    const words = room.querySelector('.mt p');
    const [bright, dark] = room.querySelectorAll('.mp img');
    const brightText = words?.textContent;
    button.addEventListener('click', () => {
      const off = room.classList.toggle('off');
      title.textContent = off ? 'With the lights off' : 'In a bright room';
      if (words) words.textContent = off ? room.dataset.dark ?? '' : brightText;
      button.textContent = off ? 'Turn the room lights on' : 'Turn the room lights off';
      bright.setAttribute('aria-hidden', String(off));
      dark.setAttribute('aria-hidden', String(!off));
    });
  }

  /* buy bar: shown between the hero button and the closing one. The margins make "still below" count for the first
     and "already passed" count for the second, so a long jump down the page cannot leave the bar in the wrong state. */
  const bar = $('.mbar');
  const heroBuy = $('.hero .buy');
  const lastBuy = $('.m-last .buy');
  if (bar && heroBuy && lastBuy) {
    let hero = true;
    let last = false;
    const update = () => {
      const on = !hero && !last;
      bar.classList.toggle('on', on);
      bar.inert = !on;
    };
    const watch = (el, rootMargin, set) => new IntersectionObserver((l) => {
      set(l[l.length - 1].isIntersecting);
      update();
    }, { rootMargin }).observe(el);
    watch(heroBuy, '0px 0px 1000000px 0px', (v) => { hero = v; });
    watch(lastBuy, '1000000px 0px 0px 0px', (v) => { last = v; });
  }
})();
