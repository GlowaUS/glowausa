// Screenshots of the glowa reel site: the landing and any film beat, at phone and desktop size.
// Use it to check a setup or a change against reference/ before showing the owner.
//
//   npm i -D playwright && npx playwright install chromium     (once)
//   npx serve -l 3000 site                                      (in another terminal)
//   node tools/shoot.mjs http://localhost:3000/ shots           (writes shots/*.png)
//   node tools/shoot.mjs http://localhost:3000/ shots 33,41.2,58.8   (only these beats)
//
// Beats are AUDIO beats (what you hear): second = 0.025 + beat * 0.48.
// The film is rendered with ?capture + window.reel.seekAsync(beat): no audio, exact frames.
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const base = process.argv[2] || 'http://localhost:3000/';
const out = process.argv[3] || 'shots';
const BEATS = process.argv[4] ? process.argv[4].split(',').map(Number) : [
  2, 6, 10, 14, 17, 20, 26, 30.8,          // opening: real photos + captions, room switches on, fast cuts, white-out
  33, 35.2,                                // drop 1: lamp photo, "glowa"
  37, 39, 41.2, 44.8,                      // phone app recolours the real room
  50, 51.8, 54.6,                          // words
  58.8, 61, 62.3,                          // 3D night scene
  65, 68.5,                                // real photos, real-flood video
  74.5, 77.5,                              // specs
  81.5, 84, 86.5,                          // lamp grid
  92,                                      // shop card
];
const SIZES = {
  phone: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },   // touch, so the phone hint shows
  desktop: { viewport: { width: 1440, height: 810 } },
};
// software WebGL, so the three.js night scene renders in any headless setup
const ARGS = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];

fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ args: ARGS, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}) });
let failed = false;
for (const [name, opts] of Object.entries(SIZES)) {
  const page = await browser.newPage(opts);
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => {
    const url = (m.location() && m.location().url) || '';
    if (m.type() === 'error' && !url.endsWith('/favicon.ico')) errors.push(`console: ${m.text()} ${url}`);
  });

  // landing (the page before the film starts)
  await page.goto(base, { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(2500);
  await page.screenshot({ path: path.join(out, `${name}_landing.png`) });

  // film frames
  await page.goto(new URL('?capture', base).href, { waitUntil: 'load' });
  await page.waitForFunction(() => window.reel && window.reel.state().glState !== 'loading', null, { timeout: 30000 });
  await page.evaluate(() => document.fonts.ready);
  for (const b of BEATS) {
    await page.evaluate(b => window.reel.seekAsync(b), b);
    await page.waitForTimeout(80);
    await page.screenshot({ path: path.join(out, `${name}_b${b}.png`) });
  }
  const st = await page.evaluate(() => window.reel.state());
  console.log(`${name}: ${BEATS.length} beats, three.js ${st.glState}, ${errors.length ? errors.length + ' errors' : 'no errors'}`);
  errors.slice(0, 10).forEach(e => console.log('  ' + e));
  if (st.glState !== 'ok' || errors.length) failed = true;
  await page.close();
}
await browser.close();
console.log(`saved to ${path.resolve(out)}`);
process.exit(failed ? 1 : 0);
