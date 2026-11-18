"""Synthesize the engine's own sound effects with numpy and scipy.

Usage: uv run --no-project --with numpy --with scipy python -I engine/sfx/synth.py [<out-dir>]
       (default out-dir: $SFX_LIBRARY/synth; see engine/sfx/library.py)

Ported from research/sfx/scripts/synth_sfx.py (the prototype the owner listened to), with cartoon and mechanism effects
added for the new Shorts style: scanner, boing, sad_slide, slide_whistle, rewind, stamp, bonk, pressure_drop, blip,
collapse, sparkle, scribble, squeak, dizzy, trickle, room_tone, crackle.

Writes 48 kHz 24-bit WAVs plus synth.json (name, tags, anchor, description). Every effect takes a seed, so the same
name and seed always give the same file, and other seeds give round-robin variants.
The anchor is the time inside the file that should land on the cue: 0 for hits, the loudness peak for whooshes.
"""

import json
import sys
import wave
from pathlib import Path
from typing import Protocol

import numpy as np
import numpy.typing as npt
from scipy import signal

type Signal = npt.NDArray[np.float64]  # mono samples at SR
# An effect is its samples, or its samples and the anchor: the time inside the file that lands on the cue.
type Rendered = Signal | tuple[Signal, float]


class Effect(Protocol):
    def __call__(self, seed: int = 0) -> Rendered: ...


SR = 48000


def t_axis(seconds: float) -> Signal:
    return np.arange(int(seconds * SR)) / SR


def exp_env(t: Signal, decay: float) -> Signal:
    """Exponential decay with time constant `decay` seconds."""
    return np.exp(-t / decay)


def attack(x: Signal, ms: float = 1.5) -> Signal:
    """Short linear fade-in so no effect starts with a click unless it is meant to."""
    n = max(1, int(ms * SR / 1000))
    x[:n] *= np.linspace(0, 1, n)
    return x


def tail_fade(x: Signal, ms: float = 8) -> Signal:
    n = int(ms * SR / 1000)
    x[-n:] *= np.linspace(1, 0, n)
    return x


def bandpass(x: Signal, lo: float, hi: float, order: int = 2) -> Signal:
    sos = signal.butter(order, [lo, hi], btype='band', fs=SR, output='sos')
    return signal.sosfilt(sos, x)


def lowpass(x: Signal, hz: float, order: int = 2) -> Signal:
    return signal.sosfilt(signal.butter(order, hz, fs=SR, output='sos'), x)


def highpass(x: Signal, hz: float, order: int = 2) -> Signal:
    return signal.sosfilt(signal.butter(order, hz, btype='high', fs=SR, output='sos'), x)


def sweep_noise(seconds: float, centers: Signal, widths: Signal, env: Signal, rng: np.random.Generator) -> Signal:
    """Noise through a band whose centre moves over time, done in the STFT domain so it stays vectorised.
    centers and widths are arrays of Hz sampled evenly across the duration (interpolated to STFT frames)."""
    n = int(seconds * SR)
    noise = rng.standard_normal(n + 2048)
    f, frames, Z = signal.stft(noise, fs=SR, nperseg=1024, noverlap=768)
    k = Z.shape[1]
    pos = np.linspace(0, 1, k)
    c = np.interp(pos, np.linspace(0, 1, len(centers)), centers)
    w = np.interp(pos, np.linspace(0, 1, len(widths)), widths)
    # A log-frequency Gaussian band: sounds more natural than a linear one for sweeps.
    lf = np.log2(np.maximum(f, 20))[:, None]
    mask = np.exp(-0.5 * ((lf - np.log2(c)[None, :]) / np.log2(1 + w / c)[None, :]) ** 2)
    _, y = signal.istft(Z * mask, fs=SR, nperseg=1024, noverlap=768)
    y = y[:n]
    return y * env[: len(y)]


# ---------- effects ----------

def pop(seed: int = 0) -> Signal:
    """A soft mouth-style pop for a label or icon appearing: a sine whose pitch drops fast, plus a tiny noise tick."""
    rng = np.random.default_rng(seed)
    t = t_axis(0.12)
    f0 = 720 * 2 ** (rng.uniform(-3, 3) / 12)
    freq = f0 * (0.45 + 0.55 * np.exp(-t / 0.018))
    phase = 2 * np.pi * np.cumsum(freq) / SR
    body = np.sin(phase) * exp_env(t, 0.03)
    tick = highpass(rng.standard_normal(len(t)), 2500) * exp_env(t, 0.002) * 0.25
    return tail_fade(attack(body + tick, 0.6))


def bubble(seed: int = 0, radius_mm: float | None = None) -> Signal:
    """One rising bubble (Minnaert resonance): a damped sine whose pitch rises as the bubble moves up."""
    rng = np.random.default_rng(seed)
    r = radius_mm or rng.uniform(1.2, 3.5)
    f0 = 3260 / r                       # Minnaert frequency in Hz for a radius in mm, near the surface
    t = t_axis(0.08 + r * 0.02)
    freq = f0 * (1 + 0.35 * t / t[-1] + 0.6 * (t / t[-1]) ** 2)
    phase = 2 * np.pi * np.cumsum(freq) / SR
    y = np.sin(phase) * exp_env(t, 0.012 + r * 0.006)
    return tail_fade(attack(y, 0.4))


def bubbles(seed: int = 0, seconds: float = 1.6, rate: float = 14) -> Signal:
    """A trail of bubbles, for something swimming or a drop falling into water."""
    rng = np.random.default_rng(seed)
    out = np.zeros(int(seconds * SR) + SR // 4)
    t = 0.0
    while t < seconds:
        b = bubble(int(rng.integers(1 << 30))) * rng.uniform(0.35, 1.0)
        i = int(t * SR)
        out[i:i + len(b)] += b[: len(out) - i]
        t += rng.exponential(1 / rate)
    env = np.minimum(1, np.linspace(0, 6, len(out))) * np.minimum(1, np.linspace(4, 0, len(out)).clip(0))
    return tail_fade(lowpass(out * env, 6000))


def whoosh(seed: int = 0, seconds: float = 0.9, lo: float = 300, hi: float = 2600,
           peak_at: float = 0.62) -> tuple[Signal, float]:
    """Band-passed noise sweeping up then down in pitch, loudest at `peak_at` of its length (the anchor)."""
    rng = np.random.default_rng(seed)
    t = t_axis(seconds)
    p = t / seconds
    env = np.where(p < peak_at, (p / peak_at) ** 2.2, np.exp(-(p - peak_at) / (1 - peak_at) * 4.5))
    centers = np.concatenate([np.geomspace(lo, hi, 12), np.geomspace(hi, lo * 1.4, 6)])
    widths = np.concatenate([np.geomspace(lo * 0.8, hi * 0.6, 12), np.geomspace(hi * 0.6, lo, 6)])
    y = sweep_noise(seconds, centers, widths, env, rng)
    return tail_fade(attack(y, 3)), seconds * peak_at


def swish(seed: int = 0) -> tuple[Signal, float]:
    """A short, bright whoosh for small moves: a card sliding, a label flying in."""
    return whoosh(seed, seconds=0.38, lo=900, hi=5200, peak_at=0.55)


def snap(seed: int = 0) -> Signal:
    """The sharp front of a hit: a 3 ms click and a bright noise crack. Layer under a thud for a punch."""
    rng = np.random.default_rng(seed)
    t = t_axis(0.09)
    crack = bandpass(rng.standard_normal(len(t)), 1800, 9000, 3) * exp_env(t, 0.009)
    click = np.sin(2 * np.pi * 2400 * t) * exp_env(t, 0.0025)
    return tail_fade(crack + 0.6 * click)


def thud(seed: int = 0) -> Signal:
    """The low body of a hit: a pitch-dropping sine from 140 to 45 Hz with a little saturation and a dull noise layer."""
    rng = np.random.default_rng(seed)
    t = t_axis(0.45)
    freq = 45 + 95 * np.exp(-t / 0.035)
    phase = 2 * np.pi * np.cumsum(freq) / SR
    body = np.tanh(2.2 * np.sin(phase) * exp_env(t, 0.11)) / np.tanh(2.2)
    dull = lowpass(rng.standard_normal(len(t)), 500) * exp_env(t, 0.03) * 0.5
    return tail_fade(attack(body + dull, 1.0), 40)


def punch(seed: int = 0) -> Signal:
    """snap and thud together, the thud 6 ms behind, as one file."""
    s, h = snap(seed), thud(seed)
    out = np.zeros(len(h) + 400)
    out[: len(s)] += 0.8 * s
    out[288: 288 + len(h)] += h
    return out


def tick(seed: int = 0) -> Signal:
    """A tiny wooden tick for counters and typing."""
    rng = np.random.default_rng(seed)
    t = t_axis(0.035)
    f = 3100 * 2 ** (rng.uniform(-1, 1) / 12)
    y = np.sin(2 * np.pi * f * t) * exp_env(t, 0.004) + bandpass(rng.standard_normal(len(t)), 3000, 8000) * exp_env(t, 0.0015) * 0.4
    return tail_fade(y, 3)


def chime(seed: int = 0, root: float = 1046.5) -> Signal:
    """A light bell for a reveal: inharmonic partials with longer decays on the low ones."""
    rng = np.random.default_rng(seed)
    t = t_axis(1.6)
    root *= 2 ** (rng.choice([0, 2, 4, 7]) / 12)
    y = np.zeros(len(t))
    for ratio, amp, dec in [(1, 1, 0.9), (2.76, 0.45, 0.35), (5.4, 0.25, 0.16), (8.93, 0.12, 0.08)]:
        y += amp * np.sin(2 * np.pi * root * ratio * t + rng.uniform(0, 6.28)) * exp_env(t, dec)
    return tail_fade(attack(y, 1.0), 60)


def underwater_bed(seed: int = 0, seconds: float = 8.0) -> Signal:
    """A loopable underwater room tone: low rumbling noise with a slow swell and a few distant bubbles."""
    rng = np.random.default_rng(seed)
    n = int(seconds * SR)
    t = np.arange(n) / SR
    rumble = lowpass(np.cumsum(rng.standard_normal(n)) * 0.02, 380, 4)
    rumble = highpass(rumble, 35)
    swell = 0.75 + 0.25 * np.sin(2 * np.pi * t / seconds * 2 + rng.uniform(0, 6))   # whole cycles so it loops
    y: Signal = rumble / np.max(np.abs(rumble)) * swell
    for _ in range(int(seconds * 1.5)):
        b = lowpass(bubble(int(rng.integers(1 << 30)), rng.uniform(2.5, 5)), 1500) * rng.uniform(0.1, 0.3)
        i = int(rng.uniform(0, seconds - 0.3) * SR)
        y[i:i + len(b)] += b
    k = int(0.25 * SR)                  # cross-fade the ends so the loop has no seam
    y[:k] = y[:k] * np.linspace(0, 1, k) + y[-k:] * np.linspace(1, 0, k)
    return y[: n - k]


# ---------- cartoon and mechanism effects (added for the new Shorts style) ----------

def tone(freq: float | Signal, seconds: float, decay: float | None = None, phase0: float = 0.0) -> Signal:
    """A sine whose frequency is an array (or constant) over the duration, with an optional exponential decay."""
    t = t_axis(seconds)
    f = np.broadcast_to(np.asarray(freq, dtype=float), t.shape) if np.ndim(freq) else np.full(t.shape, float(freq))
    y = np.sin(2 * np.pi * np.cumsum(f) / SR + phase0)
    return y * (exp_env(t, decay) if decay else 1.0)


def scanner(seed: int = 0) -> Signal:
    """The channel's signature blueprint scan: a bright rising sweep over a soft electric buzz, with two blips.
    Anchor at the start (the line starts moving on the cue)."""
    rng = np.random.default_rng(seed)
    n = 0.85
    t = t_axis(n)
    sweep = tone(400 * 2 ** (t / n * 2.2), n) * np.minimum(1, t / 0.03) * np.exp(-((t - 0.45) / 0.35) ** 2)
    buzz = np.sign(np.sin(2 * np.pi * 110 * t)) * 0.18 * np.minimum(1, t / 0.05) * np.exp(-t / 0.5)
    buzz = lowpass(buzz, 1800)
    shimmer = bandpass(rng.standard_normal(len(t)), 4000, 9000) * 0.12 * np.exp(-((t - 0.4) / 0.3) ** 2)
    y = 0.6 * sweep + buzz + shimmer
    for at, f in [(0.05, 1760), (0.62, 2349)]:
        i = int(at * SR); b = tone(f, 0.08, 0.02) * 0.35; y[i:i + len(b)] += b[: len(y) - i]
    return tail_fade(attack(y, 2), 40)


def boing(seed: int = 0) -> Signal:
    """A spring boing: a pitch that wobbles around a falling centre, slowly decaying."""
    t = t_axis(0.7)
    f = (220 + 140 * np.exp(-t / 0.15)) * (1 + 0.22 * np.sin(2 * np.pi * 14 * t) * np.exp(-t / 0.35))
    y = tone(f, 0.7, 0.25) + 0.35 * tone(f * 2.01, 0.7, 0.12)
    return tail_fade(attack(y, 1), 30)


def sad_slide(seed: int = 0) -> Signal:
    """A deflating two-note 'wah wah', like a muted trombone: two falling slides with a nasal buzz."""
    out = []
    for f0, f1, d in [(392, 370, 0.32), (349, 262, 0.62)]:
        t = t_axis(d)
        f = f0 * (f1 / f0) ** (t / d) * (1 + 0.012 * np.sin(2 * np.pi * 6 * t))
        ph = 2 * np.pi * np.cumsum(f) / SR
        saw = sum(np.sin(k * ph) / k for k in range(1, 9))
        env = np.minimum(1, t / 0.04) * np.minimum(1, (d - t) / 0.08)
        out.append(lowpass(saw * env, 1400) * 0.7)
        out.append(np.zeros(int(0.04 * SR)))
    return tail_fade(np.concatenate(out), 20)


def slide_whistle(seed: int = 0, up: bool = True) -> Signal:
    """A slide whistle glide (up for things flying off, down for falling)."""
    t = t_axis(0.55)
    a, b = (600, 1900) if up else (1900, 500)
    f = a * (b / a) ** (t / 0.55) * (1 + 0.01 * np.sin(2 * np.pi * 7 * t))
    y = tone(f, 0.55) + 0.15 * lowpass(np.random.default_rng(seed).standard_normal(len(t)), 5000)
    return tail_fade(attack(y * np.minimum(1, t / 0.05) * np.minimum(1, (0.55 - t) / 0.1), 2), 20)


def rewind(seed: int = 0) -> Signal:
    """A tape rewind: a fast chattering, falling-then-rising squeal with noise."""
    rng = np.random.default_rng(seed)
    t = t_axis(0.3)
    f = 1800 - 900 * np.sin(np.pi * t / 0.3)
    chatter = (np.sin(2 * np.pi * 60 * t) > 0) * 0.5 + 0.5
    y = tone(f, 0.3) * chatter * 0.5 + bandpass(rng.standard_normal(len(t)), 2000, 7000) * 0.3
    return tail_fade(attack(y, 3), 15)


def stamp(seed: int = 0) -> Signal:
    """A rubber stamp hitting paper: a dull thump with a short papery slap."""
    rng = np.random.default_rng(seed)
    t = t_axis(0.3)
    body = tone(90 + 120 * np.exp(-t / 0.02), 0.3, 0.06)
    slap = bandpass(rng.standard_normal(len(t)), 800, 4000) * exp_env(t, 0.012) * 0.8
    return tail_fade(attack(body + slap, 0.5), 30)


def bonk(seed: int = 0) -> Signal:
    """A hollow cartoon bonk: a wood-block knock with a quick pitch drop."""
    t = t_axis(0.35)
    f = 520 * (0.75 + 0.25 * np.exp(-t / 0.03))
    y = tone(f, 0.35, 0.07) + 0.5 * tone(f * 2.7, 0.35, 0.025)
    return tail_fade(attack(y, 0.4), 20)


def pressure_drop(seed: int = 0) -> Signal:
    """A low 'whoomp' for a pressure drop: a sub swell that falls."""
    t = t_axis(0.8)
    f = 70 + 60 * np.exp(-t / 0.25)
    env = np.minimum(1, t / 0.08) * np.exp(-np.maximum(0, t - 0.08) / 0.25)
    rng = np.random.default_rng(seed)
    y = tone(f, 0.8) * env + lowpass(rng.standard_normal(len(t)), 300) * env * 0.4
    return tail_fade(y, 40)


def blip(seed: int = 0) -> Signal:
    """A bright bubble blip as a bubble pops into being (a short upward Minnaert chirp)."""
    return bubble(seed, radius_mm=1.0 + (seed % 4) * 0.25)


def collapse(seed: int = 0) -> Signal:
    """A collapsing bubble: an inward suck and a tiny sharp click."""
    rng = np.random.default_rng(seed)
    t = t_axis(0.12)
    suck = tone(2600 * (1 - 0.6 * t / 0.12), 0.12) * np.minimum(1, t / 0.08) * (t < 0.08)
    click = highpass(rng.standard_normal(len(t)), 3000) * exp_env(np.maximum(0, t - 0.08), 0.003) * (t >= 0.08)
    return tail_fade(0.4 * suck + click, 5)


def sparkle(seed: int = 0) -> Signal:
    """A tiny sparkle: three quick high bell pings."""
    out = np.zeros(int(0.7 * SR))
    for k, f in enumerate([2637, 3136, 3951]):
        b = chime(seed + k, root=f)[: int(0.5 * SR)] * (0.8 - k * 0.15)
        i = int(k * 0.06 * SR)
        out[i:i + len(b)] += b[: len(out) - i]
    return tail_fade(out, 40)


def scribble(seed: int = 0) -> Signal:
    """A pencil scribble: bursts of band-passed scratchy noise, for a drawing drawing itself on."""
    rng = np.random.default_rng(seed)
    t = t_axis(0.9)
    strokes = np.clip(np.sin(2 * np.pi * 7 * t + rng.uniform(0, 6)) * 1.5, 0, 1) ** 0.5
    y = bandpass(rng.standard_normal(len(t)), 2500, 8000) * strokes * np.minimum(1, (0.9 - t) / 0.2)
    return tail_fade(attack(y, 5), 20)


def squeak(seed: int = 0) -> Signal:
    """A small rubbery squeak (a character peeking in)."""
    t = t_axis(0.18)
    f = 1300 + 700 * np.sin(np.pi * t / 0.18)
    y = tone(f, 0.18) * np.sin(np.pi * t / 0.18) + 0.3 * tone(f * 2, 0.18) * np.sin(np.pi * t / 0.18)
    return tail_fade(y, 5)


def dizzy(seed: int = 0) -> Signal:
    """Tweeting dizzy stars: a warbling high tone circling around."""
    t = t_axis(1.0)
    f = 2200 + 500 * np.sin(2 * np.pi * 9 * t)
    y = tone(f, 1.0) * (0.5 + 0.5 * np.sin(2 * np.pi * 3 * t)) * np.minimum(1, t / 0.1) * np.minimum(1, (1 - t) / 0.3)
    return tail_fade(y * 0.6, 20)


def trickle(seed: int = 0) -> Signal:
    """Water trickling out of a crack: dense small bubbles over hiss."""
    rng = np.random.default_rng(seed)
    y = bubbles(seed, seconds=1.4, rate=40)
    hiss = lowpass(highpass(rng.standard_normal(len(y)), 1500), 6000) * 0.08
    return tail_fade(y + hiss, 60)


def room_tone(seed: int = 0, seconds: float = 8.0) -> Signal:
    """A quiet indoor room tone that loops: soft pink-ish noise with a faint hum."""
    rng = np.random.default_rng(seed)
    n = int(seconds * SR)
    t = np.arange(n) / SR
    y: Signal = lowpass(np.cumsum(rng.standard_normal(n)) * 0.02, 1200, 2)
    y = highpass(y, 60)
    y = y / np.max(np.abs(y)) * 0.6 + 0.05 * np.sin(2 * np.pi * 60 * t)
    k = int(0.25 * SR)
    y[:k] = y[:k] * np.linspace(0, 1, k) + y[-k:] * np.linspace(1, 0, k)
    return y[: n - k]


def crackle(seed: int = 0) -> Signal:
    """A brittle crack spreading: a sharp snap followed by a run of small ticks, for shells and glass."""
    rng = np.random.default_rng(seed)
    out = np.zeros(int(0.6 * SR))
    s = snap(seed)
    out[: len(s)] += s
    at = 0.01
    for k in range(18):
        at += rng.exponential(0.018)
        if at > 0.5:
            break
        tk = tick(seed + k) * (0.7 - k * 0.03)
        i = int(at * SR)
        out[i:i + len(tk)] += tk[: len(out) - i]
    return tail_fade(out, 30)


def punch_big(seed: int = 0) -> Signal:
    """A heavier punch: snap, a deeper thud and a short low boom."""
    p = punch(seed)
    t = t_axis(0.6)
    boom = tone(55 + 40 * np.exp(-t / 0.05), 0.6, 0.18)
    out = np.zeros(len(t))
    out[: len(p)] += p
    out[300:] += 0.8 * boom[: len(out) - 300]
    return tail_fade(out, 40)


EFFECTS: list[tuple[str, Effect, int, list[str], str]] = [
    # name, function, variants, tags, description
    ('pop', pop, 4, ['pop', 'appear', 'label', 'ui', 'cartoon'], 'Soft pitch-drop pop for a label or icon appearing'),
    ('bubble', bubble, 4, ['bubble', 'underwater', 'water', 'blip'], 'One rising bubble'),
    ('bubbles', bubbles, 2, ['bubbles', 'underwater', 'water', 'swim', 'trail'], 'A 1.6 s trail of bubbles'),
    ('whoosh', whoosh, 3, ['whoosh', 'transition', 'camera', 'move', 'swoosh'], '0.9 s whoosh, peak at 62 percent'),
    ('swish', swish, 3, ['swish', 'whoosh', 'slide', 'fly-in', 'short'], '0.38 s bright swish for small moves'),
    ('snap', snap, 3, ['snap', 'crack', 'hit', 'transient', 'punch'], 'Sharp crack, the front of a hit'),
    ('thud', thud, 3, ['thud', 'impact', 'low', 'hit', 'land', 'punch'], 'Low pitch-drop thud, the body of a hit'),
    ('punch', punch, 3, ['punch', 'hit', 'impact', 'snap', 'thud', 'fight'], 'snap layered on thud'),
    ('tick', tick, 4, ['tick', 'click', 'counter', 'typing', 'ui'], 'Tiny wooden tick'),
    ('chime', chime, 3, ['chime', 'bell', 'reveal', 'ding', 'success'], 'Light bell for a reveal'),
    ('underwater_bed', underwater_bed, 1, ['underwater', 'ambience', 'bed', 'loop', 'ocean'], 'Loopable 7.75 s underwater room tone'),
    ('scanner', scanner, 1, ['scanner', 'scan', 'blueprint', 'signature', 'sweep'], 'Blueprint scan: rising sweep, buzz, two blips'),
    ('boing', boing, 2, ['boing', 'spring', 'cartoon', 'bounce'], 'Spring boing'),
    ('sad_slide', sad_slide, 1, ['sad', 'trombone', 'wah', 'fail', 'cartoon'], 'Deflating two-note wah wah'),
    ('slide_whistle_up', lambda seed=0: slide_whistle(seed, True), 1, ['slide', 'whistle', 'up', 'fly', 'cartoon'], 'Slide whistle glide up'),
    ('slide_whistle_down', lambda seed=0: slide_whistle(seed, False), 1, ['slide', 'whistle', 'down', 'fall', 'cartoon'], 'Slide whistle glide down'),
    ('rewind', rewind, 1, ['rewind', 'tape', 'reverse'], 'Tape rewind chatter'),
    ('stamp', stamp, 2, ['stamp', 'thump', 'paper', 'label'], 'Rubber stamp thump'),
    ('bonk', bonk, 2, ['bonk', 'knock', 'head', 'cartoon', 'wood'], 'Hollow cartoon bonk'),
    ('pressure_drop', pressure_drop, 1, ['pressure', 'whoomp', 'low', 'drop'], 'Low whoomp'),
    ('blip', blip, 4, ['blip', 'bubble', 'appear'], 'Bubble blip'),
    ('collapse', collapse, 4, ['collapse', 'implode', 'bubble', 'click'], 'Bubble collapse: suck and click'),
    ('sparkle', sparkle, 2, ['sparkle', 'twinkle', 'flash', 'magic'], 'Three high pings'),
    ('scribble', scribble, 2, ['scribble', 'pencil', 'draw', 'paper'], 'Pencil scribble'),
    ('squeak', squeak, 2, ['squeak', 'peek', 'cartoon', 'rubber'], 'Small rubbery squeak'),
    ('dizzy', dizzy, 1, ['dizzy', 'tweet', 'stars', 'cartoon'], 'Warbling dizzy tweets'),
    ('trickle', trickle, 1, ['trickle', 'water', 'leak', 'bubbles'], 'Water trickle'),
    ('room_tone', room_tone, 1, ['room', 'ambience', 'bed', 'loop', 'indoor'], 'Loopable indoor room tone'),
    ('crackle', crackle, 3, ['crack', 'crackle', 'shell', 'glass', 'break'], 'Snap and a run of small cracks'),
    ('punch_big', punch_big, 2, ['punch', 'big', 'impact', 'boom', 'hit'], 'Heavier punch with a low boom'),
]


def write_wav(path: Path, x: Signal) -> None:
    x = x / (np.max(np.abs(x)) + 1e-12) * 0.89          # peak -1 dBFS; the mixer sets the real level
    pcm = (np.clip(x, -1, 1) * (2 ** 23 - 1)).astype('<i4')
    raw = np.frombuffer(pcm.tobytes(), dtype=np.uint8).reshape(-1, 4)[:, :3].tobytes()
    with wave.open(str(path), 'wb') as w:
        w.setnchannels(1)
        w.setsampwidth(3)
        w.setframerate(SR)
        w.writeframes(raw)


def main() -> None:
    sys.path.insert(0, str(Path(__file__).parent))
    from index import SynthMeta
    from library import library_root
    out = Path(sys.argv[1]) if len(sys.argv) > 1 else library_root() / 'synth'
    out.mkdir(parents=True, exist_ok=True)
    meta: list[SynthMeta] = []
    for name, fn, variants, tags, desc in EFFECTS:
        for v in range(variants):
            res = fn(seed=v)
            audio, anchor = res if isinstance(res, tuple) else (res, 0.0)
            f = out / f'{name}_{v:02d}.wav'
            write_wav(f, audio)
            meta.append({'file': f.name, 'group': name, 'tags': tags, 'anchor': round(anchor, 3), 'description': desc})
    (out / 'synth.json').write_text(json.dumps(meta, indent=1))
    print(f'wrote {len(meta)} files to {out}')


if __name__ == '__main__':
    main()
