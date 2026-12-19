#!/usr/bin/env python3
"""Rebuild site/music.mp3 for the glowa reel site.

What it does: takes the 125 BPM track (music_only_125bpm.mp3), cuts 8 beats out at beat 64,
adds two "stops" (switch click, near silence, then the drop slams back), reversed-reverb swells
made from the song itself, switch clicks, taps, soft whooshes and impacts, all placed on the
site's beat grid, then limits and encodes to MP3 192k (about -12.7 LUFS, -0.8 dBFS peak).

Needs: Python 3.9+, numpy, scipy, and ffmpeg on PATH.      pip install numpy scipy
Run:   python audio-src/mix.py                 (writes site/music.mp3 next to this folder)
       python audio-src/mix.py --out test.mp3  (writes somewhere else)

Beat grid (must match index.html):  T = 60/125 = 0.48 s per beat,  OFF = 0.025 s,
beat b starts at B(b) = OFF + b*T seconds. All beats below are AUDIO beats (what you hear).
Owner's rule: no shimmer/sparkle sounds and no bright risers. Use clicks, swells, soft hits.
"""
import argparse, os, subprocess
import numpy as np
from scipy.signal import fftconvolve, butter, sosfilt, sosfiltfilt

HERE = os.path.dirname(os.path.abspath(__file__))
SR = 44100
T = 60/125; OFF = 0.025
B = lambda b: OFF + b*T

ap = argparse.ArgumentParser()
ap.add_argument('--out', default=os.path.join(HERE, '..', 'site', 'music.mp3'))
args = ap.parse_args()

def load(path):
    """Decode any audio file to float32 stereo 44.1 kHz with ffmpeg, shape (2, n)."""
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-f', 'f32le', '-ac', '2', '-ar', str(SR), '-'],
                         capture_output=True, check=True).stdout
    return np.frombuffer(raw, dtype='<f4').reshape(-1, 2).T.copy()

SFX = lambda n: os.path.join(HERE, 'sfx', n + '.mp3')
def db(x): return 10**(x/20)

music = load(os.path.join(HERE, 'music_only_125bpm.mp3'))
# The site's old colour cards (film beats 64-72) were removed, so the song loses those 8 beats too.
# The cut sits inside the stop before drop 2, so the music comes back on beat 72's bar
# (same chords as bar 64: the track loops every 2 bars).
S = int((B(64)-0.02)*SR); CUT = int(round(8*T*SR))
music = np.concatenate([music[:, :S], music[:, S+CUT:]], axis=1)
music = music[:, :int((51.9-8*T)*SR)]
k = int(0.3*SR); music[:, -k:] *= np.linspace(1, 0, k)**2
src = music.copy()                      # untouched copy for the reverse swells
out = np.zeros_like(music)

# ---- stops: the music cuts out with the switch click, then slams back on the drop
def stop(a, b, fo=0.008, fi=0.005, floor=0.0):
    g = np.ones(music.shape[1])
    i0 = int(a*SR); i1 = int(b*SR); n0 = int(fo*SR); n1 = int(fi*SR)
    g[i0:i0+n0] = np.linspace(1, floor, n0); g[i0+n0:i1-n1] = floor; g[i1-n1:i1] = np.linspace(floor, 1, n1)
    music[:] *= g
    # a short warm tail of what was playing, so the gap is a breath, not a glitch
    seg = src[:, i0-int(0.12*SR):i0]
    tl = int(0.9*SR); t = np.arange(tl)/SR
    rng = np.random.default_rng(3)
    ir = rng.standard_normal((2, tl))*np.exp(-6.9*t/0.9)
    ir = sosfilt(butter(2, [250, 3500], 'band', fs=SR, output='sos'), ir)
    wet = np.stack([fftconvolve(seg[c], ir[c]) for c in range(2)])[:, int(0.12*SR):]
    wet = wet/(np.sqrt((wet**2).mean())+1e-9)*db(-30)
    L = i1-i0; wet = wet[:, :L]*np.linspace(1, 0, min(L, wet.shape[1]))**1.5
    out[:, i0:i0+wet.shape[1]] += wet

stop(B(31.5)-0.006, B(32)-0.012)     # stop 1: black screen before drop 1 (beat 32)
stop(B(63.75)-0.006, B(64)-0.012)    # stop 2: night scene switch-off before drop 2 (beat 64)
out += music

def place(path, t, peak_db, fade_in=0.0, fade_out=0.0, length=None, start_in=0.0, pan=0.0, rms=None, sig=None):
    """Mix a sound in at time t (seconds). Level by peak_db, or by rms (dB) when given."""
    s = load(path) if sig is None else sig.copy()
    s = s[:, int(start_in*SR):]
    if length: s = s[:, :int(length*SR)]
    if rms is not None:
        r = np.sqrt((s**2).mean())+1e-9; s = s/r*db(rms)
        pk = 20*np.log10(np.abs(s).max())
        if pk > -6: s *= db(-6-pk)
    elif peak_db is not None:
        s = s/(np.abs(s).max()+1e-9)*db(peak_db)
    if fade_in > 0:
        k = min(s.shape[1], int(fade_in*SR)); s[:, :k] *= np.linspace(0, 1, k)
    if fade_out > 0:
        k = min(s.shape[1], int(fade_out*SR)); s[:, -k:] *= np.linspace(1, 0, k)
    if pan: s = s*np.array([[min(1, 1-pan)], [min(1, 1+pan)]])
    i = int(t*SR)
    if i < 0: s = s[:, -i:]; i = 0
    j = min(out.shape[1], i+s.shape[1])
    out[:, i:j] += s[:, :j-i]

# ---- the "light" sound: the music's own next beat, reverb-smeared and played backwards,
#      so every light moment "breathes in" in the song's key (no chimes, no sparkle)
def rswell(src_beat, src_beats, target_t, swell_len, peak_rms_db, hp=220, lp=4200, rt=2.4, curve=1.6):
    a = int(B(src_beat)*SR); b = int(B(src_beat+src_beats)*SR)
    seg = src[:, a:b]
    n = int(rt*SR); t = np.arange(n)/SR
    rng = np.random.default_rng(11)
    ir = rng.standard_normal((2, n))*np.exp(-6.9*t/rt)
    ir[:, :int(0.012*SR)] *= np.linspace(0, 1, int(0.012*SR))
    wet = np.stack([fftconvolve(seg[c], ir[c]) for c in range(2)])
    sos = butter(3, [hp, lp], 'band', fs=SR, output='sos'); wet = sosfiltfilt(sos, wet, axis=1)
    tail = wet[:, seg.shape[1]:]                        # only the reverb tail, after the source has ended
    rev = tail[:, ::-1][:, -int(swell_len*SR):].copy()  # backwards: it rises into the moment
    m = rev.shape[1]; env = np.linspace(0, 1, m)**curve
    k = int(0.015*SR); env[-k:] *= np.linspace(1, 0, k)**.5
    rev *= env
    w = int(0.10*SR); r = np.sqrt((rev[:, -w-k:-k]**2).mean())+1e-9
    rev = rev/r*db(peak_rms_db)
    place(None, target_t-swell_len, None, sig=rev)
    return rev

# ---------------- opening: real photos (audio beats 0-32) ----------------
WP = {'whoosh1': .26, 'whoosh2': .32, 'whoosh3': .33, 'whoosh4': .42}   # each whoosh's peak offset (s)
def wh(name, beat, r, pan=0.0): place(SFX(name), B(beat)-WP[name], 0, rms=r, fade_out=0.25, pan=pan)
wh('whoosh1', 4, -31, .3); wh('whoosh3', 8, -31, -.3); wh('whoosh2', 12, -30, 0)       # caption changes
rswell(16, 1, B(16.02)-0.004, 1.4, -17, lp=3800)                                       # breath in ...
place(SFX('switch4'), B(16.02)-0.03, 0, rms=-21)                                        # ... click, the room lamp comes on
for i, bt in enumerate([24, 25, 26, 27]): wh(['whoosh2', 'whoosh3', 'whoosh1', 'whoosh4'][i], bt, -32+0.6*i, [.35, -.35, .25, -.25][i])
for i, bt in enumerate([28, 28.5, 29, 29.5, 30]): wh(['whoosh1', 'whoosh3', 'whoosh2', 'whoosh1', 'whoosh3'][i], bt, -33+0.5*i, [-.4, .4, -.3, .3, 0][i])
rswell(32, 1, B(31.5)-0.004, 1.9, -14, lp=4500)                                        # swell through the warm white-out
place(SFX('switch4'), B(31.5)-0.03, -2)                                                 # click: black, the music stops
place(SFX('impact2'), B(32)-0.02, -7)                                                   # drop 1: light and music slam back
# ---------------- rest of the film ----------------
place(SFX('whoosh2'), B(36)-0.3, -8)                                                    # phone scene in
for bb, nm in [(38, 'tap2'), (40, 'tap3'), (41, 'tap2'), (42, 'tap3'), (43, 'tap2')]:   # app open + colour taps
    place(SFX(nm), B(bb)-0.01, -4)
place(SFX('tap3'), B(44.5)-0.01, -6)                                                    # party mode tap
place(SFX('impact3'), B(45)-0.005, -10)                                                 # "Glow."
place(SFX('clatter2'), B(50.5)-0.22, -3)                                                # letters of "boring." fall apart
place(SFX('switch1'), B(56)-0.12, -3)                                                   # night scene
rswell(64, 1, B(63.75)-0.004, 1.5, -15, lp=4500)                                        # night: breath in ...
place(SFX('switch4'), B(63.75)-0.03, -3)                                                # ... lights off, music stops
place(SFX('impact3'), B(64)-0.005, -7)                                                  # drop 2: straight into the real photos
place(SFX('whoosh4'), B(87)-0.4, -11)                                                   # into the shop
rswell(88, 1, B(88)-0.004, 1.2, -16, lp=4200)
place(SFX('impact2'), B(88)-0.02, -8)                                                   # shop card lands

pk = np.abs(out).max(); print('raw peak dBFS', round(20*np.log10(pk), 2), '| length s', round(out.shape[1]/SR, 2))
# limiter + MP3 encode (same settings as the live file)
subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'f32le', '-ar', str(SR), '-ac', '2', '-i', '-',
                '-af', 'alimiter=limit=0.89:attack=4:release=60:level=disabled',
                '-c:a', 'libmp3lame', '-b:a', '192k', os.path.abspath(args.out)],
               input=out.T.astype('<f4').tobytes(), check=True)
print('wrote', os.path.abspath(args.out))
