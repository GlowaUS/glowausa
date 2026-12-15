/*
  glowaUS — launch runtime.
  One fixed canvas. The page plays like a film: the opening is dark, the ring lamp comes down on its cord as an
  orange neon ring and the slogan is written in the same neon; then it waits for one tap (or click, key, wheel,
  swipe). The tap lights the ring and, a beat later, the film drives the scroll position by itself
  (the visitor cannot scroll). A small "director" maps that position to scenes:
    opening  (scroll 0)   the dark wall, the wordmark as a ghost, the neon ring and slogan; lit by the tap
    through  [0, A)       the camera pushes into the glowing "o"; the dark lamp waits behind its opening
    lamp     [A, B)       the studio photograph of Dalga Kat: a cool ghost in the dark; a moment after arrival
                          the lamp lights its own pixels, GLOWA comes up with the light; a slow push-in throughout
    closing  (the end)    the last screen of the lamp scene: the caption (slogan, Coming soon, Etsy and Instagram) comes up
                          under the lit lamp, which rises just enough to stay clear of it
  New scenes: add a <section data-scene="id"> and an entry in SCENES; give it a draw hook.
  Capture mode (?capture=1): nothing runs on real time; window.__glow.render(t) draws one frame.
*/
(function () {
  'use strict';
  window.__glowBoot = true;
  var root = document.documentElement;
  var SH = window.GLOW_SHADERS;
  var Q = new URLSearchParams(location.search);
  var CAPTURE = Q.has('capture');
  var reduce = !CAPTURE && !!window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  var canvas = document.getElementById('gl');

  /* texture promise exists from the start, so a harness can hold it before anything else */
  var texResolve, texturesReady = new Promise(function (r) { texResolve = r; });
  var api = window.__glow = { ready: false, texturesReady: texturesReady };

  function goStatic() { root.classList.remove('gl'); root.classList.add('nogl'); texResolve('none'); }
  if (reduce || !SH || !canvas) { goStatic(); return; }

  var seen = false;
  try { seen = sessionStorage.getItem('glowaus:seen') === '1'; sessionStorage.setItem('glowaus:seen', '1'); } catch (e) {}
  var QUICK = Q.has('quick') || (!CAPTURE && !Q.has('full') && seen);

  var gl = null;
  try { gl = canvas.getContext('webgl', { antialias: false, alpha: false, preserveDrawingBuffer: CAPTURE, powerPreference: 'high-performance' }); } catch (e) {}
  if (!gl) { goStatic(); return; }
  root.classList.add('gl');
  if (!CAPTURE && 'scrollRestoration' in history) history.scrollRestoration = 'manual';

  /* ---------- opening timeline (s) ----------
     load/out: the loader counts and leaves; drop0/dropDur: the neon ring comes down on its cord (hang: it hangs);
     nav: the header; slog: the slogan is written in neon; soon: "Coming soon" (the cue follows .9 s later);
     zoomDur: the slow camera settle of the whole intro; settled: the opening waits, a request starts the film */
  var TL = QUICK
    ? { load: .35, out: .4, drop0: 0,   dropDur: 0,    nav: .6,  slog: .8,  soon: 2.6, zoomDur: 2.4 }
    : { load: .9,  out: .9, drop0: 1.0, dropDur: 1.35, nav: 2.4, slog: 2.7, soon: 4.6, zoomDur: 5.2 };
  TL.hang = TL.drop0 + TL.dropDur;
  TL.settled = TL.soon + 1.3;

  /* ---------- scene-1/2 design constants ---------- */
  var TH = {
    sR: .58,        // through: the ring's rim leaves the frame
    sw: .68,        // through: ring light fully behind us, the lamp program takes over
    mR: .80,        // the lamp scene's scale (vs its framing at arrival) at the moment the rim leaves
    exDark: 1,      // the dark lamp is drawn at its final level (a ghost of the photograph): no exposure lift
    adaptDip: .45,  // how far the eye closes down while the ring's light floods the frame
    bloom: 1.35,    // the ring's screen bloom at its strongest (as the tube crosses the frame edges)
    hal: .15        // lamp: halation strength
  };

  var coarse = !!window.matchMedia && matchMedia('(pointer: coarse)').matches;
  /* quality level 0 (full) .. 2 (lightest). ?ql=0|1|2 pins it; otherwise it starts at 0 and the real-time loop
     raises it on a slow device (see "weak device" below) */
  var QL_PIN = /^[012]$/.test(Q.get('ql') || '') ? +Q.get('ql') : null;
  var QL = QL_PIN === null ? 0 : QL_PIN;
  function stepsA() { return [coarse ? 18 : 30, 14, 10][QL]; }
  function dustN()  { return [coarse ? 22 : 34, 16, 10][QL]; }
  function pixCap() { return (coarse ? 1.6e6 : 2.8e6) * [1, .68, .48][QL]; }

  /* ---------- WebGL programs ---------- */
  /* the room program is compiled while the opening plays; with KHR_parallel_shader_compile the
     driver does it off the main thread and we only pick it up once it is done */
  var PX = gl.getExtension('KHR_parallel_shader_compile');
  var VS = 'attribute vec2 a; void main(){ gl_Position = vec4(a, 0., 1.); }';
  function startProgram(fsSrc, samplers) {
    var p = gl.createProgram(), vs = gl.createShader(gl.VERTEX_SHADER), fs = gl.createShader(gl.FRAGMENT_SHADER);
    gl.shaderSource(vs, VS); gl.compileShader(vs); gl.shaderSource(fs, fsSrc); gl.compileShader(fs);
    gl.attachShader(p, vs); gl.attachShader(p, fs); gl.bindAttribLocation(p, 0, 'a'); gl.linkProgram(p);
    return { p: p, vs: vs, fs: fs, samplers: samplers };
  }
  function programDone(j) { return !PX || gl.getProgramParameter(j.p, PX.COMPLETION_STATUS_KHR); }
  function finishProgram(j) {
    var p = j.p, samplers = j.samplers;
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      console.error('link: ' + gl.getProgramInfoLog(p) + ' ' + (gl.getShaderInfoLog(j.fs) || '')); return null;
    }
    var u = {}, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (var i = 0; i < n; i++) { var nm = gl.getActiveUniform(p, i).name.replace(/\[0\]$/, ''); u[nm] = gl.getUniformLocation(p, nm); }
    gl.useProgram(p);
    for (var k in samplers) if (u[k]) gl.uniform1i(u[k], samplers[k]);
    return { p: p, u: u };
  }
  function defs(o) { var s = ''; for (var k in o) s += '#define ' + k + ' ' + o[k] + '\n'; return s; }
  var PA = null, PB = null, jobB = null, failed = false;
  function srcA() { return defs({ STEPS: stepsA(), DUST: dustN() }) + SH.COMMON + SH.OPENING; }
  function srcB() { return SH.COMMON + SH.LAMP; }
  var SAMP_A = { uMask: 0, uSlog: 1, uPhoto: 2, uLo: 3 }, SAMP_B = { uPhoto: 2, uLo: 3, uHal: 4 };
  function beginRoomProgram() { if (!PB && !jobB) jobB = startProgram(srcB(), SAMP_B); }
  /* force = the room is needed now (fast scroller, capture): wait for the driver */
  function roomProgram(force) {
    if (PB) return PB;
    beginRoomProgram();
    if (!force && !programDone(jobB)) return null;
    PB = finishProgram(jobB); jobB = null;
    if (!PB) { failed = true; goStatic(); }
    return PB;
  }
  function buildPrograms() {
    var a = finishProgram(startProgram(srcA(), SAMP_A)), b = finishProgram(startProgram(srcB(), SAMP_B));
    if (!a || !b) return false;
    if (PA) gl.deleteProgram(PA.p); if (PB) gl.deleteProgram(PB.p);
    PA = a; PB = b; return true;
  }
  PA = finishProgram(startProgram(srcA(), SAMP_A));
  if (!PA) { goStatic(); return; }
  var buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

  /* every texture lives on its own unit for good: 0 mask, 1 slogan, 2 photo, 3 lo (blurred copy + lamp matte), 4 halation */
  function mkTex(unit) {
    var t = gl.createTexture(); gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
    return t;
  }
  var TX = { mask: mkTex(0), slog: mkTex(1), photo: mkTex(2), lo: mkTex(3), hal: mkTex(4) };
  var UNIT = { mask: 0, slog: 1, photo: 2, lo: 3, hal: 4 };
  function upload(name, src) {
    gl.activeTexture(gl.TEXTURE0 + UNIT[name]); gl.bindTexture(gl.TEXTURE_2D, TX[name]);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
  }
  function uploadData(name, w, h, data) {
    gl.activeTexture(gl.TEXTURE0 + UNIT[name]); gl.bindTexture(gl.TEXTURE_2D, TX[name]);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
  }

  /* ---------- helpers ---------- */
  function clamp(x) { return x < 0 ? 0 : x > 1 ? 1 : x; }
  function smooth(x) { x = clamp(x); return x*x*(3 - 2*x); }
  function lerp(a, b, k) { return a + (b - a)*k; }
  function expoOut(x) { return x >= 1 ? 1 : 1 - Math.pow(2, -10*x); }
  function expoInOut(x) { return x <= 0 ? 0 : x >= 1 ? 1 : x < .5 ? Math.pow(2, 20*x - 10)/2 : (2 - Math.pow(2, -20*x + 10))/2; }
  function cubicInOut(x) { return x < .5 ? 4*x*x*x : 1 - Math.pow(-2*x + 2, 3)/2; }
  var FAM = 'px "Jost", "Avenir Next", "Futura", "Century Gothic", system-ui, sans-serif';
  /* blurred copy of a drawing into the canvas (ctx.filter where available, shadow trick elsewhere) */
  function blurred(ctx, W, color, blur, draw) {
    if ('filter' in ctx) { ctx.filter = 'blur(' + blur.toFixed(1) + 'px)'; ctx.fillStyle = color; draw(); ctx.filter = 'none'; }
    else { ctx.save(); ctx.shadowColor = color; ctx.shadowBlur = blur*2; ctx.shadowOffsetX = W*2; ctx.translate(-W*2, 0); ctx.fillStyle = color; draw(); ctx.restore(); }
  }

  /* =====================================================================
     Opening: wordmark mask, slogan, ring geometry (ported from the live page)
     ===================================================================== */
  var mask = document.createElement('canvas'), mctx = mask.getContext('2d');
  var slog = document.createElement('canvas'), sctx = slog.getContext('2d');
  var SLOGAN = ["Some lights you", "don't want to turn off."];
  var G = {};
  function buildMask() {
    var W = canvas.width, H = canvas.height, cssW = canvas.clientWidth || innerWidth;
    var fsz = Math.min(W*(cssW < 700 ? .20 : .16), H*.36);
    var font = '300 ' + fsz + FAM;
    mask.width = W; mask.height = H;
    mctx.font = font; mctx.textBaseline = 'alphabetic'; mctx.textAlign = 'left';
    var word = 'glowaUS', ls = .045*fsz, widths = [], total = 0, i;
    for (i = 0; i < word.length; i++) { widths.push(mctx.measureText(word[i]).width); total += widths[i]; }
    total += ls*(word.length - 1);
    var mo = mctx.measureText('o');
    var asc = mo.actualBoundingBoxAscent || fsz*.46, desc = mo.actualBoundingBoxDescent || fsz*.01;
    var cy = H*.46, base = cy + (asc - desc)/2;
    var x = (W - total)/2, xs = [], ox = 0;
    for (i = 0; i < word.length; i++) { xs.push(x); if (word[i] === 'o') ox = x; x += widths[i] + ls; }
    var oL = mo.actualBoundingBoxLeft || 0, oR = mo.actualBoundingBoxRight || widths[2];
    var cx = ox + (oR - oL)/2, R = (asc + desc)/2;
    var stroke = fsz*.062;
    try {
      var t = document.createElement('canvas'), tw = Math.ceil(fsz*1.2); t.width = tw; t.height = tw;
      var tc = t.getContext('2d'); tc.font = font; tc.textBaseline = 'alphabetic'; tc.fillStyle = '#fff';
      tc.fillText('o', tw*.2, tw*.7);
      var row = tc.getImageData(0, Math.round(tw*.7 - (asc - desc)/2), tw, 1).data, run = 0, started = false;
      for (i = 0; i < tw; i++) { var on = row[i*4 + 3] > 127; if (on) { started = true; run++; } else if (started) break; }
      if (run > 1 && run < fsz*.2) stroke = run;
    } catch (e) {}
    function draw() { for (var j = 0; j < word.length; j++) if (word[j] !== 'o') mctx.fillText(word[j], xs[j], base); }
    mctx.globalCompositeOperation = 'source-over'; mctx.filter = 'none';
    mctx.fillStyle = '#000'; mctx.fillRect(0, 0, W, H);
    mctx.globalCompositeOperation = 'lighter';
    mctx.fillStyle = 'rgb(255,0,0)'; draw();
    blurred(mctx, W, 'rgb(0,255,0)', fsz*.03, draw);
    upload('mask', mask);

    var mg = mctx.measureText(word[0]), ms = mctx.measureText(word[word.length - 1]);
    var inkL = xs[0] - (mg.actualBoundingBoxLeft || 0), inkR = xs[word.length - 1] + (ms.actualBoundingBoxRight || widths[word.length - 1]);
    var lines = cssW < 700 ? SLOGAN : [SLOGAN.join(' ')];
    sctx.font = '300 100' + FAM;
    var wmax = 0; lines.forEach(function (l) { wmax = Math.max(wmax, sctx.measureText(l).width); });
    var ssz = Math.min(100*(inkR - inkL)/wmax, fsz*.36), lh = ssz*1.32;
    var slTop = base + fsz*.215 + Math.max(fsz*.16, ssz*.9) - ssz*.26;
    slog.width = W; slog.height = H;
    sctx.globalCompositeOperation = 'source-over'; sctx.filter = 'none';
    sctx.fillStyle = '#000'; sctx.fillRect(0, 0, W, H);
    sctx.font = '300 ' + ssz + FAM; sctx.textBaseline = 'alphabetic'; sctx.textAlign = 'left';
    var nCh = lines.join('').length, done = 0, ext = ssz*.8, items = [], sweep = lines.length > 1 ? 1.35 : 1.15, lineU = [];
    lines.forEach(function (l, j) {
      var lw = sctx.measureText(l).width, x0 = (inkL + inkR)/2 - lw/2;
      items.push({ l: l, x: x0, y: Math.round(slTop + j*lh) + ssz });
      lineU.push([x0, x0 + lw, sweep*done/nCh, sweep*(done + l.length)/nCh]);
      done += l.length;
    });
    function sdraw() { items.forEach(function (it) { sctx.fillText(it.l, it.x, it.y); }); }
    sctx.globalCompositeOperation = 'lighter';
    sctx.fillStyle = 'rgb(255,0,0)'; sdraw();
    blurred(sctx, W, 'rgb(0,255,0)', ssz*.10, sdraw);
    upload('slog', slog);
    mctx.save(); mctx.globalCompositeOperation = 'lighter'; mctx.font = sctx.font; mctx.textBaseline = 'alphabetic'; mctx.textAlign = 'left';
    mctx.strokeStyle = 'rgb(0,0,255)'; mctx.lineWidth = ssz*.09; mctx.lineJoin = 'round';
    function wdraw() { items.forEach(function (it) { mctx.fillText(it.l, it.x, it.y); mctx.strokeText(it.l, it.x, it.y); }); }
    blurred(mctx, W, 'rgb(0,0,255)', ssz*.30, wdraw);
    mctx.restore();
    upload('mask', mask);
    var slBottom = slTop + lines.length*lh;

    var pivotY = -Math.max(H*.06, R*2.4);
    var dpr = W/Math.max(1, canvas.clientWidth || innerWidth);
    var visH = Math.min(H, Math.round(innerHeight*dpr));
    G = { W: W, H: H, dpr: dpr, visH: visH, fs: fsz, cx: cx, cy: cy, R: R, stroke: stroke, pivotY: pivotY, L: cy - pivotY,
          horizon: Math.min(H*.80, Math.max(cy + fsz*1.7, slBottom + ssz*1.5)), slTop: slTop - ext, slBot: slBottom + ext,
          slA: lineU[0], slB: lineU[lineU.length - 1], slSplit: lines.length > 1 ? slTop + ssz*1.415 : H*4, slSoft: ssz*.16, slSweep: sweep, slSize: ssz };
    G.L0 = Math.max(0, -R*1.6 - pivotY);
    /* the push must carry the ring's inner edge past the farthest corner of the canvas */
    var sc = [W*.5, visH*.5], far = Math.max(Math.hypot(sc[0], sc[1]), Math.hypot(sc[0], H - sc[1]));
    G.Mmax = far*1.1/Math.max(R - stroke - 2, 2);
  }

  /* =====================================================================
     Lamp scene layout. The studio photograph (assets/hero-*, the uncropped 4:5 frame) is placed like the
     closing shot of the reel: the reel's 9:16 frame is mapped onto the viewport and the photo sits in it at the
     reel's scale. The push-in (x1.15 about the frame centre) runs from arrival to the end of the scene, so the
     shade is ~56% of a phone's width at ignition and ~64% at the end. GLOWA does not scale.
     Everything here is in canvas px at push 1 ("reference px").
     ===================================================================== */
  var PHOTO = {
    aspect: .8,
    shade: { x0: .194, x1: .805, y0: .189, y1: .605 },
    base:  { x0: .32, x1: .693, y0: .612, y1: .922 },
    core:  [.5015, .4064]                        // the lit shade's luminance centroid
  };
  /* the reel's last frame (fractions of its 1080x1920 frame): the photo at scale .5625, the wordmark's centre */
  var REEL = { px: -.0219, pw: 1.0417, py: .187, ph: .7323, push: 1.15, gwY: .25, gwFs: .1389 };
  var RL = {}, GW = {}, capEm = .7;
  var gwEl = document.getElementById('gw'), gwLet = gwEl ? Array.prototype.slice.call(gwEl.querySelectorAll('span')) : [];
  var gwBase = gwEl ? gwEl.querySelector('.gb') : null;
  var copyEl = document.querySelector('.stage .copy');
  var soonEl = document.querySelector('#opening .soon'), lastSoon = -1, lastCopy = -1;
  var closeEl = document.getElementById('closing'), topEl = document.querySelector('.top');
  var closeIn = closeEl ? closeEl.querySelector('.close-in') : null;
  /* the top-bar links (Etsy, the Instagram glyph) take their addresses from the closing buttons */
  var igEl = document.getElementById('ig'), etsyEl = document.getElementById('etsy'), lastIg = -1;
  var topLinks = [[etsyEl, 'cta-etsy'], [igEl, 'cta-ig']].filter(function (p) {
    var src = document.getElementById(p[1]);
    if (p[0] && src) p[0].setAttribute('href', src.getAttribute('href'));
    return !!p[0];
  }).map(function (p) { return p[0]; });
  var fontsReady = false;
  var measureCtx = document.createElement('canvas').getContext('2d');

  function layoutLamp() {
    var W = G.W, H = G.H, P = PHOTO;
    var wide = W/H >= 1, lay = wide ? 1 : 0;
    /* the reel frame in canvas px */
    var fw, fh, fx, fy;
    if (!wide) { var k = Math.min(W/1080, H/1920); fw = 1080*k; fh = 1920*k; fx = (W - fw)/2; fy = (H - fh)/2; }
    else { fh = 1.12*H; fw = fh*9/16; fx = (W - fw)/2; fy = (H - fh)/2 - .03*H; }   // wide screens: centred like the reel, the lamp ~52-60% of the height
    var Z = REEL.push;
    /* the photo at the end of the push; the push centre (the frame centre) */
    var e = { x: fx + REEL.px*fw, y: fy + REEL.py*fh, w: REEL.pw*fw, h: REEL.ph*fh };
    if (!wide) { var gs = 1.015, gc = [fx + fw*.5, fy + fh*.5];      // phones: shade ~57% of the width at ignition, ~64.6% at the end
      e = { x: gc[0] + (e.x - gc[0])*gs, y: gc[1] + (e.y - gc[1])*gs, w: e.w*gs, h: e.h*gs }; }
    var pc = [fx + fw*.5, fy + fh*.5];
    var r = { x: pc[0] + (e.x - pc[0])/Z, y: pc[1] + (e.y - pc[1])/Z, w: e.w/Z, h: e.h/Z };
    RL = { x: r.x, y: r.y, w: r.w, h: r.h, wide: wide, layout: lay, pushC: pc, push: Z,
           light: [r.x + P.core[0]*r.w, r.y + P.core[1]*r.h], lightUV: P.core,
           shade: { x0: r.x + P.shade.x0*r.w, x1: r.x + P.shade.x1*r.w, y0: r.y + P.shade.y0*r.h, y1: r.y + P.shade.y1*r.h },
           lampY1: r.y + P.base.y1*r.h, frame: [fx, fy, fw, fh] };
    RL.shadeW = RL.shade.x1 - RL.shade.x0;
    layoutText();
  }
  /* reference px -> css px at push z */
  function atPush(x, y, z) { var c = RL.pushC, d = G.dpr; return [(c[0] + (x - c[0])*z)/d, (c[1] + (y - c[1])*z)/d]; }

  /* GLOWA: real text over the canvas, set like the reel (Jost 300 at 13.89% of the frame width, tracking .36em),
     centred above the shade. Never wider than 86% of the viewport, never closer to the shade than 4.2% of the
     viewport height at the end of the push. */
  function layoutText() {
    if (!fontsReady || !gwEl || !G.W) return;
    var d = G.dpr, W = G.W/d, H = G.H/d, f = RL.frame.map(function (v) { return v/d; }), Z = RL.push;
    measureCtx.font = '300 100' + FAM;
    var mh = measureCtx.measureText('H'); if (mh.actualBoundingBoxAscent) capEm = mh.actualBoundingBoxAscent/100;
    gwEl.style.fontSize = '100px';
    var w100 = gwEl.offsetWidth || 480, fs = Math.min(REEL.gwFs*f[2], 100*.86*W/w100);
    var shadeTop = atPush(0, RL.shade.y0, Z)[1];
    GW = { fs: fs, x: W/2, cy: Math.min(f[1] + REEL.gwY*f[3], shadeTop - .042*H - capEm*fs/2), align: 'c' };
    gwEl.style.fontSize = fs.toFixed(2) + 'px';
    GW.w = gwEl.offsetWidth; GW.base = gwBase ? gwBase.offsetTop : fs*.85; GW.cap = capEm*fs;
    lastGwT = '';
  }
  var lastGwT = '';
  function placeCopy(z, yOff) {
    var o = yOff/G.dpr, s;
    if (gwEl && GW.fs) {
      var x = GW.align === 'c' ? GW.x - GW.w/2 : GW.x, y = GW.cy - (GW.base - GW.cap/2) - o;
      s = 'translate3d(' + x.toFixed(1) + 'px,' + y.toFixed(1) + 'px,0)';
      if (s !== lastGwT) { lastGwT = s; gwEl.style.transform = s; }
    }
  }
  /* a small tracking settle as the letters come up */
  var lastTrk = -1;
  function trackLetters(k) {
    k = Math.round(k*200)/200; if (k === lastTrk || !GW.fs) return; lastTrk = k;
    var m = (gwLet.length - 1)/2;
    for (var i = 0; i < gwLet.length; i++) gwLet[i].style.transform = k > 0 ? 'translate3d(' + ((i - m)*GW.fs*.08*k).toFixed(2) + 'px,0,0)' : '';
  }

  function resize(force) {
    var cssW = canvas.clientWidth || innerWidth, cssH = canvas.clientHeight || innerHeight;
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    var px = cssW*cssH*dpr*dpr, cap = pixCap();
    if (px > cap) dpr *= Math.sqrt(cap/px);
    var w = Math.max(2, Math.round(cssW*dpr)), h = Math.max(2, Math.round(cssH*dpr));
    if (!force && w === canvas.width && h === canvas.height && G.W) { G.visH = Math.min(h, Math.round(innerHeight*G.dpr)); return; }
    canvas.width = w; canvas.height = h;
    gl.viewport(0, 0, w, h);
    buildMask();
    layoutLamp();
  }

  /* =====================================================================
     Lamps. The ring (opening) and the product lamp share one character: ignition flickers like a filament;
     the product lamp, switched off on the last screen, cools like an ember.
     ===================================================================== */
  function flick(u) { return u < 0 ? 0 : u < .05 ? .9 : u < .16 ? .06 : u < .24 ? 1 : u < .30 ? .3 : 1 + .28*Math.exp(-(u - .30)/.35); }
  function warm(u)  { return u < 0 ? 0 : u < .05 ? .9 : u < .16 ? .35 : u < .24 ? 1 : u < .30 ? .6 : 1; }
  /* The ring stands by as orange neon until the visitor's request: no light on the room, a low fixed heat (the
     tube glows orange, the wordmark stays a ghost), the slogan in the same neon (glow 1). ignite() lights it with
     the filament flicker; the slogan's neon gives way to the light within a few tenths of a second. */
  var NEON_HEAT = .04;
  var lamp = { on: false, tEv: 0 };
  function lightAt(t) { return lamp.on ? flick(t - lamp.tEv) : 0; }
  function heatAt(t)  { return lamp.on ? Math.max(warm(t - lamp.tEv), NEON_HEAT) : NEON_HEAT; }
  function glowAt(t)  { return lamp.on ? Math.exp(-(t - lamp.tEv)/.15) : 1; }
  function ignite(t) { if (lamp.on) return; lamp.on = true; lamp.tEv = t; renderSwitch(); }

  /* The product lamp's ignition (~1.2 s, never blocks scrolling): a deep red ember in the hottest bands of the
     shade while the room stays dark, a short flicker and a dark beat, then it catches with ~12% overshoot and
     settles on the photograph. Same curves as lampL() in shaders.js. */
  var CATCH = .80;
  function flash2(u) { return u < .45 ? 0 : u < .50 ? .55 : u < .56 ? .06 : u < .62 ? .80 : 0; }
  function ember2(u) { return .10*smooth(u/.45)*(u > .62 ? .8 : 1); }
  function catch2(c) { if (c <= 0) return 0; var b = (c - .23)/.12; return (1 - Math.exp(-c/.07))*(1 + .16*Math.exp(-b*b)); }
  var lamp2 = { on: false, tEv: -1e9, l0: 0, h0: 0, w0: 0 };
  function l2Light(t) {
    var u = t - lamp2.tEv;
    if (!lamp2.on) return Math.max(lamp2.l0*Math.exp(-u/.09), .07*lamp2.h0*Math.exp(-u/.45));
    return u < CATCH ? Math.max(ember2(u), flash2(u)) : Math.max(catch2(u - CATCH), .08);
  }
  function easeOut3(x) { x = clamp(x); return 1 - (1 - x)*(1 - x)*(1 - x); }
  /* GLOWA comes up with the light (from the catch, ~1 s ease-out) and dims within .4 s when it goes out */
  function gwAt(t) { var u = t - lamp2.tEv; return lamp2.on ? easeOut3((u - CATCH - .08)/.95) : lamp2.w0*(1 - smooth(u/.4)); }
  /* once settled the light breathes very slowly (+-1.2%) */
  function breathAt(t) { var u = t - lamp2.tEv; return lamp2.on ? 1 + .012*Math.sin(t*2*Math.PI/5.2)*smooth((u - CATCH - .5)/1.2) : 1; }
  function setLamp2(on, t) {
    if (on === lamp2.on) return;
    var l = l2Light(t);
    lamp2.w0 = gwAt(t);
    lamp2.l0 = Math.min(l, 1.2); lamp2.h0 = clamp(l); lamp2.on = on; lamp2.tEv = t; renderSwitch();
  }

  /* pendulum: once the ring hangs the cursor pulls the target angle; settles while we fly into the ring */
  var th = QUICK ? -.02 : -.105, om = 0;
  var cur = { x: .5, y: .5, tx: .5, ty: .5 };
  function physics(dt, t, calm) {
    var target = (.0035*Math.sin(t*.7) + .0025*Math.sin(t*1.31 + 1.))*(1 - calm);
    if (t > TL.hang + .6) {
      var a = Math.min(1, dt*5);
      cur.x += (cur.tx - cur.x)*a; cur.y += (cur.ty - cur.y)*a;
      target += (cur.x - .5)*2*.036*(1 - calm);
    }
    var n = Math.max(1, Math.ceil(dt*120)), h = dt/n;
    for (var i = 0; i < n; i++) { om += (-16.4*(th - target) - (.95 + 6*calm)*om)*h; th += om*h; }
  }

  /* =====================================================================
     Director: scenes measured from the DOM, in css px of scroll position
     ===================================================================== */
  var SCENES = [
    { id: 'opening', range: 'point' },
    { id: 'through', range: 'lead' },      // from scroll 0 to the start of the next scene
    { id: 'lamp',    range: 'pin' },       // its stage is sticky for the section's length
    { id: 'closing', range: 'enter' }      // starts as its caption enters the viewport, ends at the bottom
  ];
  var SC = {}, vhPx = 0, docH = 0;
  function measure() {
    var op = document.getElementById('opening');
    vhPx = (op && op.offsetHeight) || innerHeight;
    docH = document.documentElement.scrollHeight;
    var maxY = Math.max(0, docH - innerHeight);
    var els = SCENES.map(function (s) { return document.querySelector('[data-scene="' + s.id + '"]'); });
    SCENES.forEach(function (s, i) {
      var el = els[i], top = 0, bottom = 0;
      if (!el) { SC[s.id] = { id: s.id, top: 1e9, bottom: 1e9 }; return; }
      if (s.range === 'lead') { top = 0; bottom = els[i + 1] ? els[i + 1].offsetTop : el.offsetTop + el.offsetHeight; }
      else if (s.range === 'pin') { top = el.offsetTop; bottom = el.offsetTop + el.offsetHeight - vhPx; }
      else if (s.range === 'enter') { var inner = el.querySelector('.close-in'); top = el.offsetTop + (inner ? inner.offsetTop : 0) - vhPx; bottom = Math.max(top + 1, maxY); }
      SC[s.id] = { id: s.id, top: top, bottom: bottom };
    });
  }
  /* the room is "here" (tap lights the lamp) once the glare has gone: the last few percent of the push */
  function roomTop() { return SC.lamp.top - .04*SC.through.bottom; }
  function prog(id, y) { var s = SC[id]; return s ? clamp((y - s.top)/Math.max(1, s.bottom - s.top)) : 0; }
  function sceneAt(y) { var id = 'opening'; SCENES.forEach(function (s) { if (SC[s.id] && y >= SC[s.id].top && s.range !== 'point' && y > 0) id = s.id; }); return id; }

  /* =====================================================================
     The film. The opening plays by itself and waits (state "wait"). One tap, click, key, wheel or swipe: the
     ring lamp lights (wordmark and slogan lit by it) and, a beat later, the camera goes in; the product lamp
     lights a moment after arrival, GLOWA comes up and the caption rises. The film owns the scroll position:
     y(t) over the scenes measured above (seconds per part in FILM).
     ===================================================================== */
  /* ignite: from the request (the ring lights) to the start of the flight; dark: the product lamp's ember starts
     just before the camera settles */
  var FILM = { ignite: 1.0, through: 5.0, dark: -.3, drift: 5.0, caption: 1.7 };
  var film = { state: 'wait', want: false, wantTl: 0, t: 0, lit: false }, yS = 0;
  function filmEnd() { return FILM.ignite + FILM.through + FILM.drift + FILM.caption; }
  function smoother(x) { x = clamp(x); return x*x*x*(x*(6*x - 15) + 10); }
  function filmY(u) {
    var A = SC.lamp.top, C = Math.max(A, SC.closing.top), E = Math.max(C, SC.closing.bottom);
    var a = FILM.ignite, b = a + FILM.through, c = b + FILM.drift;
    if (u <= a) return 0;
    if (u < b) return A*smoother((u - a)/FILM.through);
    if (u < c) return A + (C - A)*smooth((u - b)/FILM.drift);
    return C + (E - C)*easeOut3((u - c)/FILM.caption);
  }

  /* =====================================================================
     Lamp scene textures, loaded after the opening's first frame: the studio photograph in the size the layout
     needs (AVIF, else WebP, else JPEG), and two small copies derived from it here (no extra downloads):
     a blurred copy carrying the lamp's matte (the frame's continuation) and a blurred bright-pass (halation).
     Until the photo is on the GPU the glare holds.
     ===================================================================== */
  var texState = 'pending', roomRdy = 0, roomLoaded = false, texStarted = false, PT = { size: 0, w: 1000, h: 1250 };
  function loadImg(url) {
    return new Promise(function (res, rej) {
      var i = new Image(); i.decoding = 'async';
      i.onload = function () { (i.decode ? i.decode() : Promise.resolve()).then(function () { res(i); }, function () { res(i); }); };
      i.onerror = function () { rej(new Error('load ' + url)); };
      i.src = url;
    });
  }
  /* hero-1000, or hero-1600 where 1000 would be upscaled by more than ~5% at the end of the push
     (at the lower quality levels by more than ~20%) */
  function pickPhoto() { var need = RL.w*RL.push; return need <= (QL > 0 ? 1200 : 1050) ? 1000 : 1600; }
  function boxBlur(a, w, h, ch, r, passes) {
    var t = new Float32Array(a.length), n = 2*r + 1, p, x, y, c, k, s;
    for (p = 0; p < passes; p++) {
      for (y = 0; y < h; y++) for (c = 0; c < ch; c++) {
        for (s = 0, k = -r; k <= r; k++) s += a[(y*w + Math.min(w - 1, Math.max(0, k)))*ch + c];
        for (x = 0; x < w; x++) { t[(y*w + x)*ch + c] = s/n; s += a[(y*w + Math.min(w - 1, x + r + 1))*ch + c] - a[(y*w + Math.max(0, x - r))*ch + c]; }
      }
      for (x = 0; x < w; x++) for (c = 0; c < ch; c++) {
        for (s = 0, k = -r; k <= r; k++) s += t[(Math.min(h - 1, Math.max(0, k))*w + x)*ch + c];
        for (y = 0; y < h; y++) { a[(y*w + x)*ch + c] = s/n; s += t[(Math.min(h - 1, y + r + 1)*w + x)*ch + c] - t[(Math.max(0, y - r)*w + x)*ch + c]; }
      }
    }
  }
  function derive(img) {
    var w = 160, h = 200, n = w*h, i, j;
    var cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    var x = cv.getContext('2d'); x.imageSmoothingEnabled = true; if ('imageSmoothingQuality' in x) x.imageSmoothingQuality = 'high';
    x.drawImage(img, 0, 0, w, h);
    var d = x.getImageData(0, 0, w, h).data, lut = new Float32Array(256);
    for (i = 0; i < 256; i++) lut[i] = Math.pow(i/255, 2.2);
    var lo = new Float32Array(n*3), ha = new Float32Array(n*3), ma = new Float32Array(n), S = PHOTO.shade, B = PHOTO.base;
    for (i = 0; i < n; i++) {
      var r = lut[d[i*4]], g = lut[d[i*4 + 1]], b = lut[d[i*4 + 2]], y = .2126*r + .7152*g + .0722*b;
      var y8 = .2126*d[i*4] + .7152*d[i*4 + 1] + .0722*d[i*4 + 2], u = (i % w + .5)/w, v = (Math.floor(i/w) + .5)/h;
      lo[i*3] = r; lo[i*3 + 1] = g; lo[i*3 + 2] = b;
      var k = y > .12 ? (y - .12)/y : 0;                                   // bright-pass, the hue kept
      ha[i*3] = r*k; ha[i*3 + 1] = g*k; ha[i*3 + 2] = b*k;
      var shade = y8 > 40 && u > S.x0 - .03 && u < S.x1 + .03 && v > S.y0 - .03 && v < S.y1 + .03;
      var base = v > B.y0 - .012 && v < B.y1 && u > B.x0 && u < B.x1;
      ma[i] = shade || base ? 1 : 0;
    }
    boxBlur(lo, w, h, 3, 6, 2); boxBlur(ha, w, h, 3, 5, 3); boxBlur(ma, w, h, 1, 1, 1);
    var lo8 = new Uint8Array(n*4), ha8 = new Uint8Array(n*4);
    for (i = 0; i < n; i++) {
      for (j = 0; j < 3; j++) {
        lo8[i*4 + j] = Math.round(255*Math.pow(Math.min(1, lo[i*3 + j]), 1/2.2));
        ha8[i*4 + j] = Math.round(255*Math.pow(Math.min(1, ha[i*3 + j]), 1/2.2));
      }
      lo8[i*4 + 3] = Math.round(255*Math.min(1, ma[i])); ha8[i*4 + 3] = 255;
    }
    uploadData('lo', w, h, lo8); uploadData('hal', w, h, ha8);
  }
  function startTextures() {
    if (texStarted) return; texStarted = true;
    beginRoomProgram();
    var size = pickPhoto(), base = 'assets/hero-' + size + '.';
    loadImg(base + 'avif').catch(function () { return loadImg(base + 'webp'); }).catch(function () { return loadImg(base + 'jpg'); })
      .then(function (img) {
        upload('photo', img);
        PT = { size: size, w: img.naturalWidth || size, h: img.naturalHeight || size*1.25 };
        derive(img);
        roomLoaded = true; texState = 'ready'; texResolve('ready');
      })
      .catch(function (e) { console.warn('lamp photo: ' + (e && e.message)); texState = 'error'; texResolve('error'); });
  }

  /* =====================================================================
     Scene 1: one camera move through the ring
     ===================================================================== */
  function through(s, tl, len, introZ) {
    var M = G.Mmax, sR = TH.sR;
    var u = s/sR, e = u <= 1 ? Math.pow(u, 1.45) : 1 + 1.45*(u - 1);
    var zw = Math.exp(Math.log(M)*e);
    /* the room plane sits behind the ring: same camera, so it grows slower (parallax) and keeps
       the camera's speed as we pass the ring, decelerating into the final framing */
    var lnM = Math.log(M), v = lnM*1.45/(sR*M), Dl = 1 - sR;
    var DR = v*Dl/(2*(1 - TH.mR)), gap = Math.max(.04, DR - 1/M), Dend = DR - v*Dl/2;
    var D = s <= sR ? gap + 1/zw : DR - v*(s - sR) + v/(2*Dl)*(s - sR)*(s - sR);
    var mr = Dend/D;
    var z = introZ*zw;
    var bob = [G.cx + len*Math.sin(th), G.pivotY + len*Math.cos(th)];
    var cen = [G.W*.5, G.H*.46], scr = [G.W*.5, G.visH*.5];
    var k = 1 - smooth(s/.3);
    var anchor = [lerp(scr[0], cen[0] + (bob[0] - cen[0])*z, k), lerp(scr[1], cen[1] + (bob[1] - cen[1])*z, k)];
    var settle = smooth((s - sR)/(1 - sR));
    var Ra = [lerp(anchor[0], RL.light[0], settle), lerp(anchor[1], RL.light[1], settle)];
    var hold = 1 - roomRdy;
    /* The room stays dim; the light source in front of it changes. The tube's bloom lives in screen space
       (a lens effect, so it does not grow with the zoom): it floods the edges as the tube crosses them and
       leaves by the edges. The eye closes down a little in the flood and reopens, slightly under, after. */
    var flood = smooth((s - .30)/.24)*(1 - smooth((s - .58)/.16));
    var adapt = smooth((s - .14)/.40)*(1 - smooth((s - .62)/.30));
    /* the "o"'s afterimage lingers, shrinks onto the lamp's hot core and fades there: the bulb hands over */
    var ghost = smooth((s - .56)/.08)*(1 - smooth((s - .72)/.26));
    var hand = smooth((s - .60)/.34), gR = (G.R - G.stroke*.5)*introZ*Math.exp(lnM*.62);
    return {
      z: z, focus: bob, anchor: anchor,
      aper: smooth(s/.2), pass: smooth((s - (sR - .06))/(TH.sw - (sR - .06))), dust: 1 - smooth(s/.25),
      halo: 1 - smooth(s/.16),                                   // the opening's centred glow hands over to the tube's
      tw: s > 0 ? Math.pow(introZ/z, .85) : 1,                    // tube glow width: screen-constant once we move
      roomCam: [RL.light[0], RL.light[1], Ra[0], Ra[1]], roomZ: mr,
      expo: TH.exDark, eye: 1 - TH.adaptDip*adapt,
      veil: hold*smooth((s - .3)/.3)*2.6,                        // no room yet: the glare holds
      afterR: (G.R - G.stroke*.5)*z, afterW: G.stroke*.5*z, after: TH.bloom*flood,
      ghost: [lerp(anchor[0], Ra[0], hand), lerp(anchor[1], Ra[1], hand), lerp(gR, (RL.shadeW || G.W*.5)*.10, hand), .022*ghost],
      ghostW: lerp(gR*.05 + 2, (RL.shadeW || G.W*.5)*.16, hand),
      vig: lerp(.62, .46, smooth((s - .35)/.5))
    };
  }

  /* =====================================================================
     Frame
     ===================================================================== */
  var count = document.getElementById('count'), loaderEl = document.getElementById('loader');
  var loaderParts = loaderEl ? loaderEl.querySelectorAll('.count, small') : [];
  var cueEl = document.getElementById('cue'), lastCue = -1;
  var sw = document.getElementById('switch');
  var rv = [];
  function add(sel, start, stagger, dur, dist) {
    Array.prototype.forEach.call(document.querySelectorAll(sel), function (el, i) { rv.push({ el: el, t0: start + i*stagger, dur: dur, dist: dist || 105, done: false }); });
  }
  add('.top .rv', TL.nav, .07, 1.2); add('#opening .soon .rv', TL.soon, 0, 1.3, 170);
  var assets = false, lastCount = -1, lastLum = -1, loaderGone = false;
  function uiOpening(t, light) {
    if (!loaderGone && loaderEl) {
      var pr = cubicInOut(clamp(t/TL.load)); if (!assets) pr = Math.min(pr, .92);
      var c = Math.round(pr*100);
      if (c !== lastCount) { lastCount = c; count.textContent = ('00' + c).slice(-3); }
      var out = expoInOut(clamp((t - TL.load - .12)/TL.out));
      for (var j = 0; j < loaderParts.length; j++) loaderParts[j].style.transform = 'translate3d(0,' + (-105*out).toFixed(2) + '%,0)';
      if (out >= 1) { loaderGone = true; loaderEl.style.display = 'none'; }
    }
    for (var i = 0; i < rv.length; i++) {
      var r = rv[i]; if (r.done) continue;
      var e = expoOut(clamp((t - r.t0)/r.dur));
      r.el.style.transform = 'translate3d(0,' + ((1 - e)*r.dist).toFixed(2) + '%,0)';
      if (e >= 1) r.done = true;
    }
  }
  function setLum(v) { var l = Math.round(clamp(v)*50)/50; if (l !== lastLum) { lastLum = l; root.style.setProperty('--lum', l); } }
  var lastV = [-1, -1, -1];
  function setVar(n, v, i) { var l = Math.round(clamp(v)*50)/50; if (l !== lastV[i]) { lastV[i] = l; root.style.setProperty(n, l); } }

  function renderSwitch() {
    var inRoom = SC.lamp && yS !== null && yS >= roomTop();
    var on = inRoom ? lamp2.on : lamp.on;
    sw.setAttribute('aria-checked', String(on));
    sw.textContent = (inRoom ? 'Switch the lamp ' : 'Switch the light ') + (on ? 'off' : 'on');
  }

  var tl = 0, tReal = 0, lastScene = '';
  function set1(P, n, v) { var l = P.u[n]; if (l) gl.uniform1f(l, v); }
  function set2(P, n, a, b) { var l = P.u[n]; if (l) gl.uniform2f(l, a, b); }
  function set4(P, n, a, b, c, d) { var l = P.u[n]; if (l) gl.uniform4f(l, a, b, c, d); }
  function setCommon(P, t, cam) {
    set2(P, 'uRes', G.W, G.H); set1(P, 'uTime', t);
    set4(P, 'uRoomRect', RL.x, RL.y, RL.w, RL.h);
    set4(P, 'uRoomCam', cam.roomCam[0], cam.roomCam[1], cam.roomCam[2], cam.roomCam[3]); set1(P, 'uRoomZ', cam.roomZ);
    set2(P, 'uLightUV', RL.lightUV[0], RL.lightUV[1]); set1(P, 'uExpo', cam.expo); set1(P, 'uVeil', cam.veil); set1(P, 'uEye', cam.eye);
    set4(P, 'uAfter', cam.anchor[0], cam.anchor[1], cam.afterR, cam.after || 0); set1(P, 'uVig', cam.vig);
    set4(P, 'uAfter2', cam.afterW || 0, G.H*.035, G.H*.24, cam.ghostW || 0);
    var g = cam.ghost || [0, 0, 1, 0]; set4(P, 'uGhost', g[0], g[1], g[2], g[3]);
    /* photo texels per screen px (above ~1 the photo is averaged over the pixel's footprint) */
    set4(P, 'uPhotoTx', 1/PT.w, 1/PT.h, PT.w/Math.max(1, RL.w*cam.roomZ*(cam.push || 1)), 0);
  }

  function frame(t, dt) {
    if (failed) return;
    /* the film clock; it never flies into a room whose photograph is not there yet */
    if (film.state === 'play') {
      var gate = film.t >= FILM.ignite - .3;
      if (gate && texState === 'error') { failed = true; goStatic(); return; }
      if (!(gate && texState === 'pending')) film.t += dt;
      if (film.t >= filmEnd()) { film.t = filmEnd(); film.state = 'done'; }
    }
    var y = film.state === 'wait' ? 0 : filmY(film.t);
    yS = y;
    if (Math.abs((window.scrollY || window.pageYOffset || 0) - y) > .4) window.scrollTo(0, y);
    if (!PB && jobB) roomProgram(false);
    var sT = SC.through;
    var s1 = clamp(y/Math.max(1, sT.bottom)), s2 = prog('lamp', y), s3 = prog('closing', y);
    var scene = sceneAt(y);
    if (scene !== lastScene) { lastScene = scene; renderSwitch(); }

    /* opening clock: runs ahead if the visitor asks for the film before the intro has settled */
    tl += dt*(film.want && film.state === 'wait' && tl < TL.settled ? 4 : 1);
    if (film.state === 'wait' && film.want && tl >= TL.settled) { film.state = 'play'; film.t = 0; ignite(tl); }   // the ring lights; the flight follows
    var calm = smooth(s1/.3);
    physics(dt, tl, calm);
    if (roomLoaded) roomRdy = Math.min(1, roomRdy + dt/.6);

    var light = lightAt(tl), heat = heatAt(tl);
    var dp = TL.dropDur > 0 ? clamp((tl - TL.drop0)/TL.dropDur) : 1;
    var len = G.L0 + (G.L - G.L0)*expoOut(dp);
    var introZ = 1 + .07*(1 - expoOut(clamp(tl/TL.zoomDur)));
    var cam = through(s1, tl, len, introZ);
    cam.after *= heat; cam.ghost[3] *= heat;

    /* the product lamp lights as the camera settles, once */
    var inRoom = y >= roomTop();
    if (inRoom && roomRdy > .6 && !film.lit && film.t >= FILM.ignite + FILM.through + FILM.dark) { film.lit = true; setLamp2(true, t); }
    var l2 = l2Light(t);

    if (s1 < TH.sw && !inRoom) drawOpening(tl, light, heat, len, cam);
    else if (roomProgram(true)) drawLamp(t, cam, s1, s2, s3, inRoom);
    if (failed) return;

    /* DOM */
    uiOpening(tl, light);
    /* the cue (Tap / Click) breathes while the opening waits and leaves with the tap */
    if (cueEl) {
      var cueT = tl - (TL.soon + .9);
      var co = expoOut(clamp(cueT/1.4))*(.66 + .34*Math.cos(Math.max(0, cueT - 1.4)*2.4))*(film.want ? 1 - smooth((tl - film.wantTl)/.35) : 1);
      co = Math.round(co*50)/50;
      if (co !== lastCue) { lastCue = co; cueEl.style.opacity = co; }
    }
    var glare = cam.veil + cam.after*.5;
    setLum(inRoom ? clamp(l2) : Math.max(clamp(light), clamp(glare)));
    var gw = inRoom ? gwAt(t) : 0;
    setVar('--gw', gw, 0);
    var uE = t - lamp2.tEv, lit = inRoom ? (lamp2.on ? smooth(uE/.3) : 1 - smooth((uE - .4)/.35)) : 0;
    setVar('--hb', 1 - Math.max(lit, gw), 2);
    trackLetters(lamp2.on && inRoom ? 1 - gw : 0);
    var so = Math.round((1 - smooth(y/(vhPx*.16)))*50)/50;
    if (soonEl && so !== lastSoon) { lastSoon = so; soonEl.style.opacity = so; }
    /* the top-bar links come in with the header and leave on the last screen (its buttons take over) */
    var ig = Math.round(expoOut(clamp((tl - TL.nav)/1.2))*(1 - smooth(s3/.5))*50)/50;
    if (ig !== lastIg) {
      lastIg = ig;
      for (var k = 0; k < topLinks.length; k++) { topLinks[k].style.opacity = ig; topLinks[k].style.visibility = ig < .04 ? 'hidden' : 'visible'; }
    }
    var cp = inRoom ? 1 : 0;
    if (copyEl && cp !== lastCopy) { lastCopy = cp; copyEl.style.opacity = cp; }
  }

  function drawOpening(tl, light, heat, len, cam) {
    var P = PA; gl.useProgram(P.p);
    var lightDraw = light*(1 + .012*Math.sin(tl*37.) + .008*Math.sin(tl*13.7));
    setCommon(P, tl, cam);
    set2(P, 'uPivot', G.cx, G.pivotY); set1(P, 'uTheta', th);
    set1(P, 'uLen', len); set1(P, 'uLenFull', G.L);
    set1(P, 'uR', G.R); set1(P, 'uStroke', G.stroke);
    set1(P, 'uLight', lightDraw); set1(P, 'uHeat', heat);
    set1(P, 'uHorizon', G.horizon); set1(P, 'uZoom', cam.z);
    set2(P, 'uFocus', cam.focus[0], cam.focus[1]); set2(P, 'uAnchor', cam.anchor[0], cam.anchor[1]);
    var par = 1 - cam.aper;
    set2(P, 'uShift', (cur.x - .5)*G.fs*.05*par, (cur.y - .5)*G.fs*.03*par);
    set1(P, 'uFs', G.fs);
    var st = tl - TL.slog, slAll = clamp((st - G.slSweep*.8)/.9); slAll = slAll*slAll*(3 - 2*slAll);
    set1(P, 'uSlT', st); set1(P, 'uSlAll', slAll); set1(P, 'uSlFade', 1);
    set1(P, 'uGlow', glowAt(tl));                              // the shader lights the neon where the slogan is written
    set1(P, 'uSlTop', G.slTop); set1(P, 'uSlBot', G.slBot); set1(P, 'uSlSplit', G.slSplit); set1(P, 'uSlSoft', G.slSoft);
    set4(P, 'uSlA', G.slA[0], G.slA[1], G.slA[2], G.slA[3]); set4(P, 'uSlB', G.slB[0], G.slB[1], G.slB[2], G.slB[3]);
    set1(P, 'uAper', cam.aper); set1(P, 'uPass', cam.pass); set1(P, 'uDust', cam.dust);
    set1(P, 'uHalo', cam.halo); set1(P, 'uTW', cam.tw);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /* the push-in: from arrival (already drifting in the dark) to the end of the scene, 1 -> 1.15 */
  var lastPush = 1;
  function pushAt(s2) { return 1 + (RL.push - 1)*(.5*s2 + .5*smooth(s2)); }
  /* The closing caption comes up from below, glued to the real scroll position. The lamp (and GLOWA with it)
     rises just enough to stay clear of it; where GLOWA would leave the top of the screen (short phones) the
     push eases back instead. Returns [push, lift in canvas px, the caption's top edge in canvas px]. */
  function fitClose(z) {
    var d = G.dpr, H = G.H/d;
    var cT = closeIn ? closeEl.offsetTop + closeIn.offsetTop - (window.scrollY || 0) : 1e6;
    var pcY = RL.pushC[1]/d, bRef = RL.lampY1/d - pcY, m = .02*H, r = .04*H;
    var o = pcY + bRef*z + m - cT;
    var sh = o <= -r ? 0 : o >= r ? o : (o + r)*(o + r)/(4*r);
    var maxSh = GW.fs ? Math.max(0, GW.cy - GW.cap/2 - Math.max(.045*H, 26)) : 0;
    if (sh > maxSh) { sh = maxSh; z = Math.max(.86, Math.min(z, (cT - m + maxSh - pcY)/Math.max(1, bRef))); }
    return [z, sh*d, cT*d];
  }
  function drawLamp(t, cam, s1, s2, s3, inRoom) {
    var P = PB; gl.useProgram(P.p);
    var fit = inRoom ? fitClose(pushAt(s2)) : [1, 0, 1e6];
    var yOff = fit[1], z = fit[0];
    var settled = inRoom && s1 >= 1;                       // until the passage ends, its camera stays in charge
    if (settled) { cam.roomCam = [0, yOff, 0, 0]; cam.roomZ = 1; }
    cam.push = z; lastPush = z;
    setCommon(P, t, cam);
    if (settled) { set1(P, 'uExpo', 1); set1(P, 'uVeil', (1 - roomRdy)*2.6); set4(P, 'uAfter', 0, 0, 1, 0); set4(P, 'uGhost', 0, 0, 1, 0); set1(P, 'uVig', .46); set1(P, 'uEye', 1); }
    set2(P, 'uPushC', RL.pushC[0], RL.pushC[1]); set1(P, 'uPush', z);
    set4(P, 'uLamp', lamp2.on ? 1 : 0, t - lamp2.tEv, lamp2.l0, lamp2.h0);
    set1(P, 'uBreath', breathAt(t)); set1(P, 'uHalK', TH.hal); set1(P, 'uAspect', PHOTO.aspect);
    /* under the caption the table falls softly into the dark */
    set2(P, 'uInk', fit[2] - .035*G.H, Math.max(1, .4*G.H));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (inRoom) placeCopy(z, yOff);
  }

  /* ---------- one tap (click, key, wheel, swipe) asks for the film; on the last screen a tap switches the lamp ---------- */
  function act(switchToo) {
    if (film.state === 'wait') { if (!film.want) { film.want = true; film.wantTl = tl; } return; }
    if (film.state === 'done' && switchToo && roomRdy > .6) setLamp2(!lamp2.on, tReal);
  }
  function toggle() { act(true); }
  api.toggle = toggle;
  /* keyboard focus reaches the caption before the film has played: go straight to the last screen */
  function finish() {
    if (film.state === 'done') return;
    tl = Math.max(tl, TL.settled); ignite(tl);
    film.state = 'done'; film.want = true; film.t = filmEnd(); film.lit = true;
    setLamp2(true, tReal); renderSwitch();
  }

  function startAssets(cb) {
    var done = false;
    function go() { if (done) return; done = true; fontsReady = true; resize(true); measure(); assets = true; cb && cb(); }
    if (document.fonts && document.fonts.load) {
      Promise.all([document.fonts.load('300 100px Jost'), document.fonts.load('400 20px Jost')]).then(go, go);
      setTimeout(go, 2000);
    } else go();
  }

  api.info = function () {
    var e = gl.getExtension('WEBGL_debug_renderer_info'), z = lastPush, r = RL;
    function rn(v) { return Math.round(v*10)/10; }
    function box(x0, y0, x1, y1) { var a = atPush(x0, y0, z), b = atPush(x1, y1, z); return [a[0], a[1], b[0], b[1]].map(rn); }
    function rc(el) { if (!el) return null; var q = el.getBoundingClientRect(); return [q.left, q.top, q.right, q.bottom].map(rn); }
    return { scenes: SCENES.map(function (s) { return { id: s.id, top: SC[s.id].top, bottom: SC[s.id].bottom }; }),
             docHeight: docH, textures: texState === 'ready' ? 'ready' : 'pending', textureState: texState,
             film: { state: film.state, t: Math.round(film.t*1000)/1000, length: filmEnd() },
             layout: r.wide ? r.layout : 'phone', photo: { size: PT.size, w: PT.w, h: PT.h },
             push: Math.round(z*1000)/1000,
             lamp: { on: lamp2.on, light: Math.round(l2Light(tReal)*1000)/1000, wordmark: Math.round(gwAt(tReal)*1000)/1000 },
             ring: { on: lamp.on, light: Math.round(lightAt(tl)*1000)/1000, heat: Math.round(heatAt(tl)*1000)/1000, neon: Math.round(glowAt(tl)*1000)/1000, tl: Math.round(tl*1000)/1000 },
             timeline: { quick: QUICK, opening: JSON.parse(JSON.stringify(TL)), film: JSON.parse(JSON.stringify(FILM)) },
             css: { photo: box(r.x, r.y, r.x + r.w, r.y + r.h), shade: box(r.shade.x0, r.shade.y0, r.shade.x1, r.shade.y1),
                    lamp: box(r.shade.x0, r.shade.y0, r.shade.x1, r.lampY1), shadeFrac: Math.round(r.shadeW*z/G.W*1000)/1000 },
             text: { wordmark: rc(gwEl), wordmarkPx: GW.fs ? rn(GW.fs) : 0, cue: rc(cueEl), ig: rc(igEl), etsy: rc(etsyEl), caption: rc(closeIn), header: rc(topEl && topEl.querySelector('.brand')) },
             quality: { level: QL, pinned: QL_PIN !== null, steps: [stepsA()], dust: dustN(), pixels: G.W*G.H },
             viewport: { w: innerWidth, h: innerHeight, canvas: [G.W, G.H] },
             renderer: e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : 'n/a' };
  };

  if (CAPTURE) {
    resize(true); measure();
    var tPrev = 0;                                              // as on the live page: the clock starts at 0
    startAssets(function () {
      startTextures();
      api.render = function (t) {
        var dt = Math.max(0, Math.min(.05, t - tPrev)); tPrev = t; tReal = t;
        measure(); frame(t, dt);
      };
      api.cursor = function (nx, ny) { cur.tx = nx; cur.ty = ny; };
      roomProgram(true); if (failed) return;
      api.ready = true;
    });
    return;
  }

  /* ---------- real time ---------- */
  resize(true); measure();
  var t0 = performance.now(), prev = t0, first = true, slow = 0;
  startAssets();
  function loop(now) {
    var dtReal = Math.min(.05, Math.max(0, (now - prev)/1000)); prev = now;
    if (!assets && tl >= TL.load*.92) dtReal = 0;                    // fonts still loading: the opening's clock waits
    tReal = (now - t0)/1000;
    frame(tReal, first ? 0 : dtReal);
    if (first) { first = false; setTimeout(startTextures, 60); }
    /* weak device: fewer pixels and steps instead of a broken frame rate */
    var raw = (now - (loop.last || now))/1000; loop.last = now;
    if (QL_PIN === null && roomLoaded && tl > TL.settled && raw < .25 && !document.hidden) {
      slow = raw > 1/42 ? slow + raw : Math.max(0, slow - raw*.5);
      if (slow > 1.5 && QL < 2) { QL++; slow = 0; if (buildPrograms()) resize(true); }
    }
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);

  var rt; addEventListener('resize', function () { clearTimeout(rt); rt = setTimeout(function () { resize(false); measure(); }, 120); });
  addEventListener('load', measure);
  addEventListener('pointermove', function (e) { if (e.pointerType === 'mouse') { cur.tx = e.clientX/innerWidth; cur.ty = e.clientY/innerHeight; } });
  document.addEventListener('pointerleave', function () { cur.tx = .5; cur.ty = .5; });
  /* a click asks for the film (on the last screen it switches the lamp), never on links, buttons or the caption */
  document.addEventListener('click', function (e) {
    var el = e.target;
    if (el.closest && el.closest('a, button, .close-in')) return;
    toggle();
  });
  sw.addEventListener('click', function (e) { e.stopPropagation(); toggle(); });
  /* the visitor cannot scroll: a wheel, a swipe or a scroll key asks for the film instead */
  addEventListener('wheel', function (e) { if (!e.ctrlKey && Math.abs(e.deltaY) > 2) act(false); }, { passive: true });
  var ty0 = null;
  addEventListener('touchstart', function (e) { ty0 = e.touches.length === 1 ? e.touches[0].clientY : null; }, { passive: true });
  addEventListener('touchmove', function (e) {
    if (failed || e.touches.length !== 1) return;                                   // the static page scrolls; pinch-zoom stays
    if (window.visualViewport && window.visualViewport.scale > 1.01) return;       // zoomed in: panning stays
    if (e.cancelable) e.preventDefault();
    if (ty0 !== null && Math.abs(e.touches[0].clientY - ty0) > 24) act(false);
  }, { passive: false });
  addEventListener('keydown', function (e) {
    var el = e.target;
    if (failed || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || (el.closest && el.closest('a, button, input, textarea, select'))) return;
    if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); act(true); }
    else if (e.key === 'ArrowDown' || e.key === 'PageDown') { e.preventDefault(); act(false); }
  });
  if (closeEl) closeEl.addEventListener('focusin', finish);
  renderSwitch();
})();
