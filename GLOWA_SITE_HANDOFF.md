# glowa reel site: setup and development guide

> **Sahibi için kısa not (Türkçe)**
> Bu dosya kod ajanın (Claude Code) için yazıldı. Yapman gereken üç şey var:
> 1. `glowa-site.zip` dosyasını ve bu dosyayı sitenin proje klasörüne koy.
> 2. Kod ajanına şunu yaz: **"GLOWA_SITE_HANDOFF.md dosyasını baştan sona oku, glowa-site.zip içindeki siteyi birebir kur, çalıştığını kontrol et ve bana Türkçe anlat."**
> 3. Sonraki geliştirmeleri her zamanki gibi ona söyle. Ajan bu dosyadaki kurallara uyacak.

---

**For the coding agent.** Read this whole file before touching anything. It explains what the site is, how to run it exactly as it is today, how it works inside, the owner's design rules, and what is still missing before it can sell on glowausa.com.

## 0. Summary

- **What:** a full-screen, music-driven "reel" film that sells one product, the **Cozy Wave Lamp** by **glowa / GlowaUS** (Massachusetts). The visitor lands on a page with a real video of the lamp, taps **Watch it glow**, and watches a 46-second film cut to the beat of the music. It ends on a shop card with the price. It is meant to become the home page of **glowausa.com**.
- **Stack:** one static `index.html` (vanilla JS and CSS, no framework, no build step) plus media files next to it. three.js r170 (ES module) draws one 3D scene. Fonts come from Google Fonts. There is no server code and no secret.
- **Source of truth:** `site/` inside `glowa-site.zip`. These are the exact files of the live prototype (version v9.1, 18 Dec 2026).
- **Your job, in this order:**
  1. **Phase 1:** set it up exactly as it is and prove it matches `reference/`. Change nothing in the design, text, timing or music.
  2. **Phase 2:** the production work in section 9 (checkout, page meta, legal pages, hosting). Ask the owner where it says so.
  3. Later: changes the owner asks for, following the rules in section 7.
- **Talking to the owner:** they write in Turkish, often by voice dictation, so expect typos and misheard words. Answer in Turkish, short and plain. For any visual change, show screenshots or a short video before calling it done.

## 1. What is in the zip

```
glowa-site/
  GLOWA_SITE_HANDOFF.md     this file
  site/                     the website (deploy this folder as the web root)
  audio-src/                sources and script to rebuild site/music.mp3
  tools/shoot.mjs           screenshots of the landing and any film beat
  reference/                how it must look (made from these exact files)
```

### site/ (3.9 MB in total)

| File | Size / format | What it is | Where it is used |
|---|---|---|---|
| `index.html` | 86 KB | the whole site: CSS, HTML and JS in one file | everything |
| `music.mp3` | 48.09 s, 192k, 44.1 kHz | final soundtrack: music and sound effects mixed together, about -12.7 LUFS | master clock of the film |
| `gate.mp4` + `gate.jpg` | 720×1280, 7.2 s loop, muted | owner's real video of the lamp changing color in a room, plus its poster | landing |
| `studio.jpg` | 2400×2400 | macro photo of the lit lamp on black | opening shots marked `S` |
| `room.jpg` | 1080×1920 | real room photo with the lamp | opening shots marked `R` |
| `lamp.jpg` | 1200×1200 | product photo, lamp glowing | drop at beat 32, specs, shop card |
| `real-amber.jpg`, `real-red.jpg`, `real-orange.jpg`, `real-white.jpg`, `real-crimson.jpg` | 720×1280 | real photos of the lamp in different colors | phone scene, "The real lamp" scene |
| `real-flood.mp4` | 720×1280, 2.2 s | real clip, light floods the room | "The real lamp" scene |
| `shade-mask.png` | 600×600 | mask of the shade in `lamp.jpg` | shop card color preview |
| `three.module.min.js` | three.js r170, MIT | local copy of three.js | fallback for the 3D night scene |

All URLs in `index.html` are relative, so keep these files together in one folder.

### audio-src/

- `music_only_125bpm.mp3`: the original track without effects (125 BPM, B♭ minor).
- `sfx/`: the 11 sound effects the mix uses (whooshes, switch clicks, taps, impacts, clatter).
- `mix.py`: rebuilds `site/music.mp3` from those files. It was checked against the live file: same length, same loudness, correlation 0.9998. See section 6.

### reference/

- `landing_phone.jpg` (390×844, touch) and `landing_desktop.jpg` (1440×810).
- `film_phone_sheet.jpg` and `film_desktop_sheet.jpg`: 28 frames of the film, each labelled with its audio beat and second.

The owner also has the whole film with sound as a phone video (`glowa_film_v7_telefon.mp4` in their files). Ask for it if you want to watch the timing.

## 2. Run it locally (Phase 1)

1. Unzip, then serve `site/` with a static server that supports **HTTP Range requests**:
   ```bash
   npx serve -l 3000 glowa-site/site
   ```
   Open http://localhost:3000. Tested with `serve` 14: media requests get `206 Partial Content`.
2. Do **not** use `python -m http.server`. It ignores Range, so Safari will not play the audio or video and seeking breaks. Do not open the file with `file://` either, because the ES module import and the media will fail.
3. Click **Watch it glow**. Audio can only start from a click, which is why the film never autoplays.
4. You need internet for the fonts (Google Fonts) and for three.js, which loads from jsdelivr first and falls back to the local copy.

### Check that it matches

```bash
npm i -D playwright && npx playwright install chromium     # once
node glowa-site/tools/shoot.mjs http://localhost:3000/ shots
```

This saves the landing at phone and desktop size, plus 28 film frames. Compare them with `reference/`. The script lists any page errors and exits with an error code if there were some or if three.js did not load. If the only error is a failed jsdelivr request, that CDN is blocked on your network and the local copy took over, which is fine. Also check by hand:

- `curl -s -D - -o /dev/null -H "Range: bytes=0-1" http://localhost:3000/music.mp3` returns `206 Partial Content`.
- In a real browser with sound: drop 1 at about 15.4 s, the night scene's switch-off and drop 2 at about 30.7 s, the shop card at about 42.2 s, no console errors.

Report back to the owner only after these pass.

## 3. Deploy

- It is a static site. Use whatever hosting glowausa.com already has. If there is none, ask the owner; Cloudflare Pages or Netlify are good free choices (HTTPS, CDN, Range support).
- Deploy the contents of `site/` as the web root. Keep the whole `glowa-site/` folder in the repo, so the audio sources, tools and references stay versioned.
- Media files can be cached for a long time; keep `index.html` on a short cache.
- After deploying, test on a real iPhone (Safari) and an Android phone (Chrome): the landing video plays muted, the tap starts the sound, tapping the sides skips, holding pauses, and the shop card works.
- Security basics: no secrets in the repo (Stripe Payment Links need none), HTTPS only, and 2FA on the host, the domain registrar, GitHub and Stripe.

## 4. How it works

### 4.1 The audio is the clock

- `<audio id="music" src="music.mp3">` drives everything. `now()` returns `audio.currentTime`. If the audio fails, it falls back to `performance.now()` and the film still plays silently.
- Beat grid: `T = 60/125` (0.48 s per beat), `OFF = 0.025`, `B(b) = OFF + b*T` turns a beat into seconds. The track's kicks sit on this grid.
- Every frame calls `render(b, t)` with the current beat. Each scene function draws itself as a pure function of the beat, so any beat can be rendered exactly, in any order. Seeking, skipping and the capture mode all rely on this.
- The render code writes styles through small cached helpers (`vis`, `op`, `tf`, `txt`) that only touch the DOM when a value changes. Keep using them.

### 4.2 Audio beats and film beats

In v7, an 8-beat scene (synthetic color cards, film beats 64 to 72) was removed and the music lost the same 8 beats. To keep every scene's own beat numbers, the code maps:

```js
const VB = b => b < 64 ? b : b + 8;   // audio beat -> film beat
function render(b, t){ const v = VB(b); rBg(v); rOpen(v); rGL(v); /* ...all scenes get film beats... */ rUI(b); }
```

- Scene functions (`r*`) take **film** beats.
- Chapters (`CH`), skip, tap navigation, `rUI` and `window.reel.seek` use **audio** beats.
- Example: the shop card starts at film beat 95.9, which is audio beat 87.9, at 42.2 s.

### 4.3 Scene map

Seconds = 0.025 + audio beat × 0.48.

| Audio beats | Film beats | Seconds | Scene (function) | What happens |
|---|---|---|---|---|
| 0 to 31.5 | same | 0.0 to 15.1 | **Opening, real photos** (`rOpen`, `SHOTS`, `CAPS`) | Macro shots of `studio.jpg` with captions rising from a mask: "Soft light," (0.8), "in slow waves." (4.4), "Printed layer by layer." (8.4), "The Cozy Wave Lamp." (13.4, big). At 15.5 the room (`room.jpg`) is dark; at 16 the lamp switches on and its light spreads from the shade. "It changes the whole room." (17.2). Cuts every beat from 24, every half beat from 28, white-out from 30. |
| 31.5 to 32 | same | 15.1 to 15.4 | stop 1 | switch click, black, the music stops |
| 32 to 36 | same | 15.4 to 17.3 | **Drop 1** (`rReal0`, `rWord`) | `lamp.jpg` slams in with a bloom; the letters "glowa" appear (34.7) |
| 36 to 48 | same | 17.3 to 23.1 | **Phone app** (`rApp`, `TAPS`) | An app icon flies into the dock and opens (38). The real room photo appears next to the phone. Taps at 40, 41, 42, 43 and 44.5 switch red, orange, yellow, amber and party, and the real photo changes with them. Headline "Plug in." (36.6), "Tap." (39.6), "Glow." (45). |
| 48 to 56 | same | 23.1 to 26.9 | **Words** (`rText`) | "Your room isn't boring." (the letters of "boring." fall apart at 50.5), then "It's just missing a glow." with a glowing "glow." |
| 56 to 64 | same | 26.9 to 30.7 | **Night, 3D** (`rNight`, `rGL`) | three.js lamp in a dark room. "Some lights / you don't want / to turn off." (57, 58.5, 60). The lamp flickers from 61.4 and switches off at 63.75, when the music stops. |
| 64 to 72 | 72 to 80 | 30.7 to 34.6 | **The real lamp** (`rReal`) | Drop 2. One real photo per beat (red, orange, amber, white), then `real-flood.mp4`. Caption "The real lamp. No filter." |
| 72 to 80 | 80 to 88 | 34.6 to 38.4 | **Specs** (`rSpecs`) | `lamp.jpg` lights up, dimension lines draw (8.6 in wide, 11.8 in tall, Ø 4.8 in base), three facts appear |
| 80 to 88 | 88 to 96 | 38.4 to 42.3 | **Lamp grid** (`rGrid`, `buildGrid`) | A grid of lamp icons. A red lamp lights in the middle (89.4), then rings of colored lamps light outward and pulse, then the camera zooms into the shop. |
| 87.9 to end | 95.9 and up | 42.2 to 48.1 | **Shop card** (`rShop`) | Product photo, "Some lights you don't want to turn off.", $49.69 (was $69.99), color swatches, **Get yours**, **Watch again**, three details. The music ends at about 46.1 s. |

Overlays on top of all scenes: `rFlash` (short white flashes on cuts and drops), `rLeak` (light leaks), `rFX` (a small camera pulse on bar downbeats, and film grain), `rBg` (background glow). All of them turn off with `prefers-reduced-motion`.

### 4.4 Landing (`#gate`, class `vb`)

- Phone: the video fills the top part and the text sits below it. Desktop (aspect ratio 21/20 or wider): text on the left, the video in a rounded 9:16 card on the right, with a "Real lamp, no filter" badge.
- Copy: "glowa" logo, "Made in Massachusetts", "Cozy Wave Lamp", headline "Some lights you don’t want to *turn off.*", "Plug it in, then pick its color from your phone. Made in small batches.", buttons **Watch it glow** and **Shop · $49.69**, and the hint "Sound on, 46 seconds." plus "Tap the sides to skip." on touch screens or "Use ← → to skip, space to pause." with a mouse.
- The glow behind the video follows the lamp's color in `gate.mp4`. `GK` holds color keyframes measured from the clip; `gateGlow()` sets `--gc` every frame. "turn off." is tinted with `color-mix(in srgb, var(--gc) 40%, #fff4e6)`. This is the only colored word on the landing.
- Fonts: the logo is Gloock. All other landing text is **Albert Sans** (headline 500, label and buttons 600, body 400) through `--tk` on `#gate`. The owner may still pick Schibsted Grotesk, Host Grotesk or Bricolage Grotesque instead; to switch, change `--tk` and the Google Fonts link.
- Clicking anywhere on the landing except the Shop button starts the film. **Shop · $49.69** (`#toShop`) jumps straight to the shop card without music.

### 4.5 Controls (like stories)

- Top bar (`#ui`): progress bars for the chapters `CH` (audio beats: Intro 0, Light 32, Phone 36, Words 48, Night 56, Real 64, Made 72, Shop 88). Tapping a bar jumps there. There is a mute button, and **Skip to shop** jumps to audio beat 88 and hides itself from 87.9.
- Tapping the right 60 % of the screen goes to the next chapter; the left 40 % goes back (or restarts the current chapter). Holding for 260 ms pauses and shows "Paused". Keyboard: ← → and space. All of this turns off on the shop card.
- The film pauses when the tab is hidden, until the shop card.
- Shop card: the swatches only preview a color on the shade (`--tint` with `shade-mask.png`). **Get yours** (`.buy`) shows a placeholder toast for now (see section 9). **Watch again** restarts the film.
- With `prefers-reduced-motion`, the landing video does not autoplay and the flashes, light leaks and shake are off.

### 4.6 The 3D night scene

- `initGL(THREE)` builds the lamp from profiles measured off the product photo (`PR`, `SHADE`, `BASE`, in cm) as surfaces of revolution with a procedural knit bump texture: an emissive shade, a point light, a spot on the wall and a glow sprite.
- three.js is loaded by dynamic `import()`: jsdelivr first, then `./three.module.min.js` (the order is reversed in capture mode). If WebGL is missing, `GL` stays `null` and the night scene still shows its text and a CSS glow.
- `rGL` renders only between film beats 55.9 and 64.05. `initGL` still contains the code of older versions (a 3D "printing" opening and the removed color cards). Only the `night` branch is used. You may prune the rest later, but keep the night scene pixel-identical.
- For production, consider importing the local file first so the site does not depend on a CDN.

### 4.7 Capture and test API

- Add `?capture` to the URL: nothing plays, transitions are off (`html.capmode`), WebGL keeps its drawing buffer, and the page waits to be driven.
- `await window.reel.seekAsync(b)` renders audio beat `b` and waits for the flood video to seek and for two frames. `window.reel.seek(b)` does the same without waiting.
- `window.reel.state()` returns `{gl, glState: 'loading'|'ok'|'fail', ready}`. `window.reel.gate()` shows the landing again.
- To make a phone video of the film: use a 405×720 viewport at `deviceScaleFactor` 8/3 (1080×1920 output), take 30 frames per second over 48.06 s, and for frame i at time t = i/30 call `seekAsync((t - 0.025) / 0.48)` and take a screenshot. Then run:
  ```bash
  ffmpeg -framerate 30 -i f_%05d.jpg -i site/music.mp3 -c:v libx264 -crf 23 -pix_fmt yuv420p -c:a aac -b:a 192k -shortest -movflags +faststart film.mp4
  ```

### 4.8 Loading

- The film starts right away. The first beats are dark, so the music has time to buffer. If the audio stalls for more than 350 ms, a small spinner (`#buf`) shows.
- The photos are preloaded on page load. The landing video autoplays muted and loops.

## 5. Recipes for common changes

- **Change a text:** opening captions are in `CAPS`; the phone headline is `.ahead`; the words scene is `.t1` / `.t2`; the night text is `.nt`; the real-photos caption is `.cap`; the specs are `.facts`; the shop card is `.info` and `.det`; the landing is `#gate`. In `.t1`, "boring." is split into letters for the fall-apart animation, so keep that markup.
- **Change the price:** it appears in the shop card (`.price`: $49.69 and $69.99) and on the landing button (`#toShop`). Change both.
- **Replace a photo:** keep the same file name, size and aspect ratio. `SHOTS` frames `studio.jpg` and `room.jpg` in photo-pixel coordinates (`OPI` holds their sizes), so a different photo needs new framings. The `real-*.jpg` files are 720×1280 portraits.
- **Change scene timing:** move the beat numbers inside that scene's `r*` function, update `CH` if a chapter moves, and keep cuts on whole or half beats. Sound effects and stops are placed by beat in `audio-src/mix.py`, so move them too and rebuild the music.
- **Add or remove time:** cut or add whole 2-bar blocks (8 beats). The track loops every 2 bars, so the harmony stays continuous, as the v7 cut did at beat 64. Hide the cut inside a stop or a drop, then update `VB` and `ENDB` to match.
- **Change the landing font:** edit `--tk` on `#gate` and the Google Fonts `<link>`.

## 6. Music and sound

- The track is an original instrumental with wordless vocals, made with ElevenLabs Music on the owner's account (125 BPM, B♭ minor, girl-group dance-pop). The owner gave a song as a style reference; no melody or lyrics were copied. For reference, the generation was ElevenLabs flow `PC4LmjYdn1AANX44Yshr`, take `kvLZV7MC07VjfW3bZDc2`.
- `music.mp3` is that track, with 8 beats removed at audio beat 64, two stops, and effects, mixed by `audio-src/mix.py`:
  - stop 1, beats 31.5 to 32: switch click, near silence, then the drop
  - stop 2, beats 63.75 to 64: switch click, near silence, then drop 2
  - reversed reverb swells made from the song itself lead into the light moments (beats 16, 31.5, 63.75 and 88)
  - real switch clicks, phone taps in the app scene, soft whooshes on cuts, low impacts on the drops
- To rebuild it, you need Python 3.9+, `pip install numpy scipy`, and ffmpeg on PATH. Then run `python glowa-site/audio-src/mix.py`, which writes `site/music.mp3` (limiter at 0.89, MP3 192k).
- **The owner's sound rules:** no shimmer or sparkle sounds and no bright risers (they called them cheap). Keep the stops and the switch clicks; the owner likes them. If the picture timing changes, edit the music to match. Never change the beat grid.

## 7. The owner's design rules

These come from many rounds of feedback. Follow them unless the owner says otherwise.

1. **Real photos and real footage beat synthetic graphics.** Rejected so far: a 3D "printing" opening, a blueprint opening, a scratchboard drawing opening, synthetic 3D color cards ("fake"), and an older dark landing with a lamp outline ("low quality").
2. **Keep these; the owner loves them:** the real-photo opening "Soft light, / in slow waves." with Gloock captions rising from a mask; the phone app recoloring real room photos; the 3D night scene "Some lights you don't want to turn off."; the lamp grid that lights from the middle outward; and the music with its stops and drops.
3. **Type must not look AI-made.** That means no tracked all-caps labels, no thin serif text fading in word by word, and no accent-colored words everywhere. In the film: Gloock (display serif) and Hanken Grotesk. On the landing: Albert Sans. Do not make it heavy; TikTok Sans 800 was "too bold". The only colored word on the landing is "turn off.".
4. **The landing** is the real video, the headline, **Watch it glow** and **Shop · $49.69**. No "3D" wording.
5. **Copy:** short, warm, plain English, no hype words. The logo is written "glowa", the shop is "GlowaUS", the product is "Cozy Wave Lamp".
6. **Ask before** changing the film's look, order, timing or music. Show screenshots or a video of every visual change.
7. **What the owner's words mean:** "giriş" or "video başlamadan önceki sayfa" is the **landing** (`#gate`), not the film's opening; a past mistake came from mixing these up. "parlama" is the shimmer sound (banned). "kalitesiz" means low quality. "yapay zeka gibi duruyor" means it looks AI-made. "çok kalın" means too bold.

## 8. Product facts (for copy, checkout and SEO)

- **Cozy Wave Lamp** by GlowaUS, Massachusetts, USA. 3D printed layer by layer in small batches. Plug-in. A smart color bulb is included and its color is set from a phone app.
- Size: 11.8 in tall, 8.6 in wide, base 4.8 in across.
- 14-day returns. Every lamp is checked before it ships. It ships from Massachusetts, US only for now.
- Price on the site: **$49.69** launch price, with **$69.99** struck through. This mirrors the Etsy launch sale, which ends 9 Jan 2027. Ask the owner what the price on their own site should be and for how long.
- The lamp is also sold on Etsy (listing 4635021554). That could be a temporary checkout link until Stripe is ready, if the owner agrees.

## 9. Phase 2: production work

Do these in order. Items marked **(ask)** need the owner's decision or their account.

1. **Checkout (ask):** replace the `.buy` toast with a Stripe Payment Link. The owner creates it in their Stripe dashboard; no keys go in the code. Make the landing's **Shop · $49.69** lead to the same purchase path. The swatches are only a preview (the buyer picks the color later in the app), so keep the "Try a color" wording honest.
2. **Page meta:** replace `<title>Glowa reel site</title>` (for example "Cozy Wave Lamp · glowa") and delete `<meta name="claude:search" ...>`, which was only for the prototype's host. Add a meta description, Open Graph and Twitter tags with a 1200×630 image made from `gate.jpg` or `lamp.jpg`, a favicon (it is missing now and returns 404), and a canonical link to https://glowausa.com/.
3. **Content that search engines can read:** the film is visual, so add real HTML that describes the product (name, price, short description), for example inside or under the shop card, plus Product JSON-LD with price, currency and availability. Note that `html, body` have `overflow: hidden`.
4. **Pages (ask):** privacy policy, returns (14 days), shipping, contact, and terms. Link them from the shop card footer (`.ft`).
5. **Sales tax (ask):** Massachusetts sales tax (6.25 %) applies to own-site sales to MA buyers. Stripe Tax can calculate it. The owner should confirm with an accountant.
6. **Analytics (ask, optional):** a privacy-friendly option such as Cloudflare Web Analytics or Plausible. If cookies are used, add consent.
7. **Self-host three.js:** import `./three.module.min.js` first.
8. **Performance:** total weight is about 3.9 MB (music 1.15 MB, three.js 0.69 MB, `gate.mp4` 0.53 MB, `real-flood.mp4` 0.45 MB). You may add WebP or AVIF versions of the photos, but keep the originals and check that nothing changes visually. Test on slow 4G.
9. **Device QA:** iOS Safari, Android Chrome, and desktop Chrome, Safari and Firefox. Check notches and safe areas, the start tap, mute, skip, hold to pause, and the shop card.
10. **Project memory:** add a `CLAUDE.md` in the repo (or append to the existing one) with sections 4 and 7 of this file in short form, and a link to this file, so every future session keeps the rules.

### Known leftovers (safe to leave, or clean up carefully)

- The 3D code for the old opening and the color cards in `initGL`, the `#sc-colors` section, `COLS` and `rColors()` are unused since v7.
- The `rFlash` entry at film beat 64 never fires and the `rLeak` entry at 64 only shows its first frames, because film beats 64 to 72 are skipped.
- The shop card still has two small tracked-caps labels ("Cozy Wave Lamp · GlowaUS" and "Try a color"). The owner disliked that style on the landing, so consider matching the landing type, but ask first.

## 10. Version history

- **v1 to v4:** first reel-style site (the owner loved v1). Then a phone app scene with real photos, a 3D print opening and a scratchboard opening, both rejected.
- **v5:** the real-photo opening, the real-video landing, and new 125 BPM music with switch-click stops. Shimmer sounds and risers were removed.
- **v6:** a premium pass on type (Gloock and Hanken Grotesk), with words rising from masks.
- **v7:** the lamp grid came back near the end, the synthetic color cards were removed (along with 8 beats of music), and drop 2 now cuts from the night scene straight to the real photos.
- **v8:** boxed captions were tried on the film's opening by mistake and reverted. The owner had meant the landing.
- **v9 and v9.1 (current):** the landing type was redone without AI tropes, using Albert Sans 500, with "turn off." in the lamp's color.

## 11. Rights and credits

- Photos and videos: the owner's own (their lamp, their room).
- Music and sound effects: generated on the owner's ElevenLabs account. Commercial use depends on that account's plan, so the owner should confirm their plan allows it.
- Fonts: Gloock, Hanken Grotesk and Albert Sans, under the SIL Open Font License, served by Google Fonts.
- three.js r170: MIT license.
