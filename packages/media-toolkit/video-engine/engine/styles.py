"""Seven more synthesized music styles, beside the calm bed (music.py) and the mallet score (score.py).

Usage: python3 engine/styles.py <project-dir>      (needs numpy; music.py calls it for these MUSIC['style'] values)

  drone      dark ambient bed for horror: a low pedal that swells, slow chords that drift into a minor second, moving
             air, and a rare bowed-metal note that sinks in pitch. No beat. Default 60 BPM (a 4 s bar).
  musicbox   an out-of-tune music box waltz in A minor over a low drone, with one tooth of its comb broken (that pitch
             never sounds). For eerie narrative and found-footage horror. 3/4, default 88 BPM.
  pulse      tense investigation bed: low spiccato strings in eighths (sixteenths before each phrase turns), sustained
             low strings, a soft clock tick and a high string line. For case files and evidence reveals. Default 96 BPM.
  keys       lo-fi soft keys for calm explainers: swung electric piano chords (ninths and thirteenths), a round bass,
             soft brushes and hats, tape wobble and a dull top end. Default 80 BPM.
  pluck      bright and playful: ukulele strums, pizzicato bass, a pizzicato melody with an answer phrase, and a
             woodblock on 2 and 4. For light, fun explainers. Default 116 BPM.
  retro      the keys bed with an 8-bit touch: a soft pulse arpeggio in sixteenths and a triangle lead that calls and
             answers, for pixel-art videos that want normal music. Default 100 BPM.
  chip       chiptune for pixel art: a square-wave bass in eighths, a soft pulse arpeggio in sixteenths, a triangle
             lead with an answer phrase and off-beat noise ticks, all band-limited under 6 kHz. Default 100 BPM.

None has a kick drum, since a kick competes with the voice; percussion is soft and sits away from the 2 to 5 kHz
consonant range. Every style is synthesized here (no samples) and is the same for the same seed.

script.py MUSIC options for these styles:
  style      one of the names above
  bpm        tempo. With loop the tempo is nudged so the video is a whole number of bars.
  seed       pattern seed (default: from the project folder's name)
  loop       wrap the end into the start for a looping video, with no fades (default: the format's, on for a Short;
             without it the music fades in over 2 s and out over 5 s)
  stops      [[cue, seconds], ...]: the music cuts dead at the cue and comes back after that many seconds, or on a
             second cue ([['triple', 'trick']])
  stings     [cue, ...]: the style's hit on the cue (drone and pulse rise into it)
Writes build/music.wav (stereo, 48 kHz) and build/beats.json, like music.py; finish.py sets the levels and ducks it.
"""

import sys
import zlib
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import TypedDict

import numpy as np
import numpy.typing as npt

import formats
import score
from music import add, hz, reverb
from schema import SchemaError, Timeline, expect_dict, list_of, load_module, read_timeline, str_list, to_float, to_int

type Signal = npt.NDArray[np.float64]  # mono (n,) or stereo (n, 2) samples at SR

SR = 48000
TABLE = 4096  # wavetable length


class StyleSettings(TypedDict):
    """script.py MUSIC for these styles, checked, with defaults filled in where they do not depend on the timeline."""
    style: str
    bpm: float | None  # None: the style's default
    seed: int | None  # None: seeded with the project folder's name
    loop: bool | None  # None: the format's (engine/formats.json)
    stops: list[tuple[str, float | str]]  # (cue or scene id, seconds or the cue it comes back on)
    stings: list[str]  # cue or scene ids


@dataclass(frozen=True)
class Sting:
    signal: Signal  # stereo
    preroll: float  # seconds of the hit that come before its cue (a rise into it)


@dataclass(frozen=True)
class Style:
    mood: str
    bpm: float
    beats_per_bar: int
    compose: Callable[[float, float, int], Signal]  # (seconds, bpm, seed) -> stereo, at least seconds long
    sting: Callable[[float, int], Sting]  # (bpm, seed)
    reverb_seconds: float
    reverb_mix: float


# --- building blocks ---------------------------------------------------------------------------------------------

_tables: dict[tuple[str, int], Signal] = {}


def harmonic_table(amps: Sequence[float], key: str) -> Signal:
    """One cycle of a tone with these harmonic amplitudes (fixed phases, so it is the same every run)."""
    cached = _tables.get((key, len(amps)))
    if cached is not None:
        return cached
    spec = np.zeros(TABLE // 2 + 1, dtype=np.complex128)
    phases = np.random.default_rng(len(amps)).uniform(0, 2 * np.pi, len(amps))
    for k, (a, ph) in enumerate(zip(amps, phases), start=1):
        spec[k] = a * np.exp(1j * ph)
    wave_: Signal = np.fft.irfft(spec, TABLE)
    wave_ /= float(np.max(np.abs(wave_)))
    _tables[(key, len(amps))] = wave_
    return wave_


def saw(freq: float, bright: float) -> Signal:
    """A band-limited sawtooth table for this pitch; bright sets how slowly the harmonics roll off."""
    n_harm = max(1, min(48, int(15000 / freq)))
    return harmonic_table([np.exp(-(k - 1) / bright) / k for k in range(1, n_harm + 1)], f'saw{bright}')


def osc(table: Signal, freq: float | Signal, n: int, phase: float = 0.0) -> Signal:
    """Play a wavetable at a fixed or changing frequency (Hz), with linear interpolation."""
    f = np.broadcast_to(np.asarray(freq, dtype=np.float64), (n,))
    out = np.empty(n)
    step = 1 << 20  # in chunks, so a ten-minute drone does not hold several full-length temporaries
    for s in range(0, n, step):
        ph = phase + np.cumsum(f[s:s + step] / SR)
        phase = float(ph[-1]) % 1.0
        ph = ph % 1.0 * TABLE
        i = ph.astype(np.int64)
        lo = table[i % TABLE]
        out[s:s + step] = lo + (table[(i + 1) % TABLE] - lo) * (ph - i)
    return out


def swell(n: int, attack: float, release: float) -> Signal:
    """Raised-cosine attack and release over a held level, in seconds."""
    e = np.ones(n)
    a, r = min(n, int(attack * SR)), min(n, int(release * SR))
    if a:
        e[:a] = 0.5 - 0.5 * np.cos(np.linspace(0, np.pi, a))
    if r:
        e[n - r:] *= 0.5 + 0.5 * np.cos(np.linspace(0, np.pi, r))
    return e


def decay(n: int, tau: float, attack: float = 0.004) -> Signal:
    t = np.arange(n) / SR
    out: Signal = np.exp(-t / tau) * np.minimum(1.0, t / attack)
    return out


def colored_noise(n: int, gain: Callable[[Signal], Signal], rng: np.random.Generator) -> Signal:
    """Mono noise with the spectrum gain(freqs), made in overlapping sine-windowed blocks so it can be any length."""
    block = 1 << 15
    hop = block // 2
    win = np.sin(np.pi * (np.arange(block) + 0.5) / block)  # sin^2 + cos^2 = 1, so the power stays even
    g = gain(np.fft.rfftfreq(block, 1 / SR))
    out = np.zeros(n + 2 * block)
    for s in range(0, n + block, hop):
        spec = np.fft.rfft(rng.standard_normal(block) * win) * g
        out[s:s + block] += np.fft.irfft(spec, block) * win
    trimmed: Signal = out[hop:hop + n]
    return trimmed


def band(center: float, octaves: float) -> Callable[[Signal], Signal]:
    """A gain curve: a bell on a log-frequency axis, centered on center Hz, about octaves wide."""
    def gain(f: Signal) -> Signal:
        out: Signal = np.exp(-0.5 * (np.log2(np.maximum(f, 1.0) / center) / (octaves / 2)) ** 2)
        return out
    return gain


def lfo(n: int, period: float, phase: float, depth: float) -> Signal:
    out: Signal = 1 - depth * (0.5 + 0.5 * np.sin(2 * np.pi * np.arange(n) / SR / period + phase))
    return out


def soften(x: Signal, k: int) -> Signal:
    """A moving-average lowpass (first null at SR / k), per channel."""
    out: Signal = np.apply_along_axis(lambda c: np.convolve(c, np.ones(k) / k, mode='same'), 0, x)
    return out


def pedal(out: Signal, root: int, rng: np.random.Generator, gain: float) -> None:
    """A dark drone on root and its octave, a detuned pair per side that beats slowly, swelling over 10 to 20 s."""
    n = len(out)
    for ch, det in ((0, -0.0012), (1, 0.0013)):
        low = osc(saw(hz(root), 2.5), hz(root) * (1 + det), n, float(rng.random()))
        mid = osc(saw(hz(root + 12), 1.8), hz(root + 12) * (1 - det), n, float(rng.random()))
        fifth = osc(saw(hz(root + 19), 1.2), hz(root + 19) * (1 + 2 * det), n, float(rng.random()))
        mix = 0.3 * low + 0.45 * mid * lfo(n, 13.7, float(rng.uniform(0, 6.3)), 0.6) \
            + 0.18 * fifth * lfo(n, 19.3, float(rng.uniform(0, 6.3)), 0.9)
        out[:, ch] += gain * mix * lfo(n, 11.1, float(rng.uniform(0, 6.3)), 0.35)


def air(out: Signal, rng: np.random.Generator, gain: float) -> None:
    """Moving air: two bands of noise (low hush and a breathier band) that rise and fall independently per side."""
    n = len(out)
    for ch in range(2):
        for center, width, level, period in ((260.0, 1.4, 1.0, 9.0), (900.0, 1.0, 0.45, 14.0)):
            noise = colored_noise(n, band(center, width), rng)
            noise /= float(np.std(noise)) + 1e-12
            out[:, ch] += gain * level * noise * lfo(n, period * rng.uniform(0.8, 1.3), float(rng.uniform(0, 6.3)), 0.85)


def bowed_metal(freq: float, dur: float, sink: float = 0.004) -> Signal:
    """Inharmonic partials with a slow attack, sinking slightly in pitch: a bowed cymbal or saw blade."""
    n = int(dur * SR)
    t = np.arange(n) / SR
    bend = 1 - sink * t
    y = np.zeros(n)
    for ratio, amp in ((1.0, 1.0), (2.32, 0.5), (4.25, 0.22), (6.63, 0.08)):
        f = freq * ratio
        if f * 1.1 < 14000:
            y += amp * np.sin(2 * np.pi * np.cumsum(f * bend) / SR)
    return y * swell(n, dur * 0.35, dur * 0.5)


# --- drone -------------------------------------------------------------------------------------------------------

# Chords over a D pedal, as MIDI notes around the third and fourth octave: D minor, Bb, Eb (the Phrygian second,
# for unease), G minor.
DRONE_CHORDS = [[50, 53, 57, 62], [46, 50, 53, 58], [51, 55, 58, 63], [50, 55, 58, 62]]


def soft_voice(freq: float, dur: float) -> Signal:
    n = int(dur * SR)
    tab = harmonic_table([1.0, 0.3, 0.12, 0.05], 'soft')
    return osc(tab, freq, n) * swell(n, min(4.0, dur / 3), min(4.0, dur / 3))


def compose_drone(seconds: float, bpm: float, seed: int) -> Signal:
    rng = np.random.default_rng(seed)
    out = np.zeros((int((seconds + 8) * SR), 2))
    pedal(out, 26, rng, 0.5)
    air(out, rng, 0.08)
    bar = 240 / bpm
    section = 4 * bar
    order = [0] + [int(i) for i in rng.permutation([1, 2, 3])]
    for s in range(int(np.ceil(seconds / section)) + 1):
        chord = DRONE_CHORDS[0] if s % 2 == 0 else DRONE_CHORDS[order[1 + (s // 2) % 3]]
        t0 = s * section
        for j, m in enumerate(chord):
            # a detuned pair per note, so each chord tone beats slowly
            for d in (-0.002, 0.002):
                add(out, soft_voice(hz(m) * (1 + d + rng.uniform(-0.0005, 0.0005)), section + 4.0), max(0.0, t0 - 2.0),
                    gain=0.08, pan=-0.6 + 0.4 * j + d * 50)
        if s >= 1 and rng.random() < 0.5:  # a minor second that creeps in against a chord tone and leaves
            rub = chord[int(rng.integers(len(chord)))] + 1
            add(out, soft_voice(hz(rub), section * 0.75), t0 + section * 0.2, gain=0.045, pan=float(rng.uniform(-0.7, 0.7)))
    for b in range(1, int(seconds / bar) + 1):
        if rng.random() < 0.3:
            m = int(rng.choice([62, 63, 65, 67, 68, 70, 74]))
            add(out, bowed_metal(hz(m), 7.0), b * bar + float(rng.uniform(0, bar / 2)), gain=0.06,
                pan=float(rng.uniform(-0.8, 0.8)))
    return out


def sting_drone(bpm: float, seed: int) -> Sting:
    """A second-long rise of noise and a cluster into a low, dissonant stab."""
    rng = np.random.default_rng(seed + 7)
    rise, hit = 1.2, 3.5
    n = int((rise + hit) * SR)
    out = np.zeros((n, 2))
    nr = int(rise * SR)
    curve = np.zeros(n)
    curve[:nr] = np.linspace(0, 1, nr) ** 3
    for ch in range(2):
        noise = colored_noise(n, band(700, 2.0), rng)
        out[:, ch] += 0.25 * noise / (float(np.std(noise)) + 1e-12) * curve
    for m in (38, 39, 44, 50, 51):
        tone = osc(saw(hz(m), 3.0), hz(m), n - nr) * decay(n - nr, 1.2, 0.003)
        add(out, np.concatenate([np.zeros(nr), tone]), 0.0, gain=0.6, pan=float(rng.uniform(-0.4, 0.4)))
    impact = colored_noise(n - nr, band(220, 2.0), rng) * decay(n - nr, 0.35, 0.002)
    add(out, np.concatenate([np.zeros(nr), impact / (float(np.std(impact)) + 1e-12)]), 0.0, gain=0.25)
    for m in (50, 51, 56):  # the cluster rises with the noise
        add(out, np.concatenate([osc(saw(hz(m), 1.5), hz(m), nr) * curve[:nr] * 0.4, np.zeros(n - nr)]), 0.0, gain=0.3)
    return Sting(out, rise)


# --- musicbox ----------------------------------------------------------------------------------------------------

# A harmonic minor, one chord a bar (3/4): (root for the waltz bass, chord tones for the melody's strong beats)
MB_CHORDS = {'Am': (57, [69, 72, 76]), 'Dm': (62, [69, 74, 77]), 'E': (52, [68, 71, 76]), 'F': (53, [69, 72, 77])}
MB_PROGRESSIONS = [['Am', 'Dm', 'E', 'Am'], ['Am', 'F', 'Dm', 'E'], ['Am', 'E', 'F', 'E']]
MB_SCALE = [69, 71, 72, 74, 76, 77, 80, 81, 83, 84]  # A harmonic minor, A4 to C6
MB_RHYTHMS: list[list[float]] = [[1, 1, 1], [2, 1], [1, 0.5, 0.5, 1], [3], [1.5, 0.5, 1]]  # beats per note, three beats a bar


def tine(freq: float, vel: float, detune: float, seed: int) -> Signal:
    """A music-box tine: a clamped bar's partials (1 and 6.27 times the fundamental), slightly out of tune."""
    f = freq * 2 ** (detune / 1200)
    dur = 3.0
    n = int(dur * SR)
    t = np.arange(n) / SR
    tau = 1.6 * (440 / f) ** 0.35
    y = np.sin(2 * np.pi * f * t) * np.exp(-t / tau) + 0.08 * np.sin(2 * np.pi * 2 * f * t) * np.exp(-t / 0.4)
    if f * 6.27 < 12000:
        y += 0.1 * np.sin(2 * np.pi * f * 6.27 * t) * np.exp(-t / 0.05)
    click = np.random.default_rng(seed).standard_normal(n) * np.exp(-t / 0.0015) * 0.04
    out: Signal = (y + click) * np.minimum(1.0, t / 0.0015) * vel
    return out


def compose_musicbox(seconds: float, bpm: float, seed: int) -> Signal:
    rng = np.random.default_rng(seed)
    beat = 60 / bpm
    bar = 3 * beat
    out = np.zeros((int((seconds + 8) * SR), 2))
    pedal(out, 33, rng, 0.22)
    air(out, rng, 0.03)
    detune = {m: float(rng.uniform(-18, 18)) for m in range(45, 90)}  # an old comb, each tooth its own way off
    broken = int(rng.choice([71, 74, 77, 83]))  # one tooth that no longer sounds
    prog = MB_PROGRESSIONS[int(rng.integers(len(MB_PROGRESSIONS)))]
    # an eight-bar tune (the four-bar progression twice), written once and repeated, as a music box does
    tune: list[list[tuple[float, float, int]]] = []  # per bar: (beat, length, note)
    note = 76
    for b in range(8):
        tones = MB_CHORDS[prog[b % 4]][1]
        rhythm: list[float] = MB_RHYTHMS[int(rng.integers(len(MB_RHYTHMS)))] if b % 4 != 3 else [2.0, 1.0]
        at, notes = 0.0, []
        for i, length in enumerate(rhythm):
            if i == 0:
                note = min(tones, key=lambda m: abs(m - note) + (0 if m != note else 3))
            else:
                k = MB_SCALE.index(min(MB_SCALE, key=lambda m: abs(m - note)))
                note = MB_SCALE[int(np.clip(k + rng.choice([-2, -1, 1, 2]), 0, len(MB_SCALE) - 1))]
            notes.append((at, length, note))
            at += length
        tune.append(notes)
    for b in range(int(np.ceil(seconds / bar)) + 1):
        t0 = b * bar
        chord = MB_CHORDS[prog[b % 4]]
        lower = (b // 8) % 3 == 2 and b % 8 == 5  # now and then a bar falls an octave
        for at, _, m in tune[b % 8]:
            m = m - 12 if lower else m
            if m % 12 == broken % 12:
                continue
            jitter = float(rng.normal(0, 0.012))
            add(out, tine(hz(m), 0.9 + 0.1 * float(rng.random()), detune.get(m, 0.0), seed + m), t0 + at * beat + jitter,
                gain=0.16, pan=0.15)
        # the waltz underneath: the root on one, a dyad on two and three, softer
        add(out, tine(hz(chord[0]), 0.8, detune[chord[0]], seed + 1), t0 + float(rng.normal(0, 0.01)), gain=0.12, pan=-0.2)
        for k in (1, 2):
            for m in chord[1][:2]:
                if (m - 12) % 12 != broken % 12:
                    add(out, tine(hz(m - 12), 0.45, detune[m - 12], seed + m), t0 + k * beat + float(rng.normal(0, 0.01)),
                        gain=0.09, pan=-0.35)
    return out


def sting_musicbox(bpm: float, seed: int) -> Sting:
    """Three low tines struck together a semitone apart, under a bowed-metal swell."""
    out = np.zeros((int(7.0 * SR), 2))
    for j, m in enumerate((57, 58, 63)):
        add(out, tine(hz(m), 1.0, 0.0, seed + j), j * 0.004, gain=0.4, pan=-0.3 + 0.3 * j)
    add(out, bowed_metal(hz(51), 6.0, sink=0.01), 0.0, gain=0.25)
    return Sting(out, 0.0)


# --- pulse -------------------------------------------------------------------------------------------------------

# D minor, two bars a chord: (low root, chord tones in the third and fourth octave)
PULSE_CHORDS = {'Dm': (38, [50, 53, 57]), 'Bb': (34, [46, 50, 53]), 'Gm': (31, [43, 46, 50]), 'A': (33, [45, 49, 52]),
                'F': (29, [41, 45, 48]), 'C': (36, [48, 52, 55])}
PULSE_PROGRESSIONS = [['Dm', 'Bb', 'Gm', 'A'], ['Dm', 'Gm', 'Bb', 'A'], ['Dm', 'Bb', 'F', 'C']]
OSTINATI = [[0, 0, 12, 0, 0, 12, 0, 7], [0, 12, 0, 12, 0, 12, 7, 12], [0, 0, 0, 12, 0, 0, 7, 0]]
ACCENTS = [1.0, 0.55, 0.7, 0.55, 0.9, 0.55, 0.7, 0.6]


def spiccato(freq: float, vel: float) -> Signal:
    n = int(0.3 * SR)
    return osc(saw(freq, 3.0), freq, n) * decay(n, 0.08, 0.006) * vel


def bowed(freq: float, dur: float) -> Signal:
    """A sustained low string: a darker sawtooth with a slow attack and a light vibrato."""
    n = int(dur * SR)
    t = np.arange(n) / SR
    vib = 1 + 0.0025 * np.sin(2 * np.pi * 5.1 * t) * np.minimum(1.0, t / 1.0)
    return osc(saw(freq, 2.0), freq * vib, n) * swell(n, 0.6, 0.9)


def violin(freq: float, dur: float) -> Signal:
    n = int(dur * SR)
    t = np.arange(n) / SR
    vib = 1 + 0.004 * np.sin(2 * np.pi * 5.6 * t) * np.minimum(1.0, t / 1.5)
    return osc(harmonic_table([1.0, 0.25, 0.1], 'violin'), freq * vib, n) * swell(n, 1.5, 1.5)


def tick(freq: float) -> Signal:
    n = int(0.06 * SR)
    t = np.arange(n) / SR
    out: Signal = np.sin(2 * np.pi * freq * t) * np.exp(-t / 0.012) * np.minimum(1.0, t / 0.0005)
    return out


def compose_pulse(seconds: float, bpm: float, seed: int) -> Signal:
    rng = np.random.default_rng(seed)
    beat = 60 / bpm
    bar = 4 * beat
    out = np.zeros((int((seconds + 6) * SR), 2))
    prog = PULSE_PROGRESSIONS[int(rng.integers(len(PULSE_PROGRESSIONS)))]
    ost = OSTINATI[int(rng.integers(len(OSTINATI)))]
    n_bars = int(np.ceil(seconds / bar)) + 1
    for b in range(n_bars):
        root, tones = PULSE_CHORDS[prog[(b // 2) % 4]]
        t0 = b * bar
        if b % 2 == 0:
            add(out, bowed(hz(root), 2 * bar + 0.9), t0, gain=0.06, pan=-0.15)
            add(out, bowed(hz(root + 12), 2 * bar + 0.9), t0, gain=0.1, pan=-0.1)
            add(out, bowed(hz(root + 19), 2 * bar + 0.9), t0, gain=0.07, pan=0.2)
            add(out, bowed(hz(tones[1]), 2 * bar + 0.9), t0, gain=0.06, pan=0.35)
        # spiccato eighths; sixteenths in the last two bars of every eight, before the phrase turns
        sixteenths = b % 8 >= 6
        steps = 16 if sixteenths else 8
        for k in range(steps):
            e = k // 2 if sixteenths else k
            m = root + (12 if root >= 36 else 24) + ost[e]  # in the cello's register, D3 to Bb3
            vel = ACCENTS[e] * (0.8 if sixteenths and k % 2 else 1.0) * (0.9 + 0.1 * float(rng.random()))
            add(out, spiccato(hz(m), vel), t0 + k * bar / steps, gain=0.14, pan=-0.3)
            if b >= 4:  # an octave doubling joins after the opening
                add(out, spiccato(hz(m + 12), vel * 0.5), t0 + k * bar / steps + 0.004, gain=0.18, pan=0.3)
        if b >= 2:  # the clock, tick and tock, soft
            for q in range(4):
                add(out, tick(1100.0 if q % 2 == 0 else 880.0), t0 + q * beat, gain=0.05, pan=0.4)
        if b % 8 == 4 and b >= 8:  # a high line on the second half of every eight bars, from the second phrase on
            top = int(rng.choice(tones)) + 24
            add(out, violin(hz(top), 2 * bar), t0, gain=0.05, pan=0.5)
            add(out, violin(hz(top + int(rng.choice([1, 2, -1]))), 2 * bar), t0 + 2 * bar, gain=0.05, pan=0.5)
    return out


def sting_pulse(bpm: float, seed: int) -> Sting:
    """Half a second of rising noise into a full D minor string stab with a metal ring."""
    rng = np.random.default_rng(seed + 11)
    rise = 0.5
    n = int((rise + 4.0) * SR)
    out = np.zeros((n, 2))
    nr = int(rise * SR)
    for ch in range(2):
        noise = colored_noise(nr, band(1200, 2.5), rng)
        out[:nr, ch] += 0.2 * noise / (float(np.std(noise)) + 1e-12) * np.linspace(0, 1, nr) ** 2
    for m in (26, 38, 45, 50, 53, 57, 62):
        add(out, osc(saw(hz(m), 4.0), hz(m), n - nr) * decay(n - nr, 0.9, 0.003), rise, gain=0.16,
            pan=float(rng.uniform(-0.5, 0.5)))
    add(out, bowed_metal(hz(74), 3.5, sink=0.0), rise, gain=0.08)
    return Sting(out, rise)


# --- keys --------------------------------------------------------------------------------------------------------

# F major, one chord a bar: (bass root, rootless voicing)
KEYS_CHORDS = {'Gm9': (43, [58, 62, 65, 69]), 'C13': (36, [58, 62, 64, 69]), 'Fmaj9': (41, [57, 60, 64, 67]),
               'Dm9': (38, [53, 57, 60, 64]), 'Bbmaj9': (46, [57, 60, 62, 65]), 'Am7': (45, [55, 60, 64, 67]),
               'C9sus': (36, [58, 62, 65, 67])}
KEYS_PROGRESSIONS = [['Gm9', 'C13', 'Fmaj9', 'Dm9'], ['Fmaj9', 'Dm9', 'Gm9', 'C13'], ['Bbmaj9', 'Am7', 'Gm9', 'C9sus']]
COMPING = [[(0.0, 1.5), (1.5, 1.0), (3.0, 0.8)], [(0.0, 2.5), (2.5, 1.2)], [(0.5, 1.0), (2.0, 1.5), (3.5, 0.5)],
           [(0.0, 3.5)]]
F_PENTA = [65, 67, 69, 72, 74, 77, 79, 81]


def epiano(freq: float, dur: float, vel: float) -> Signal:
    """A soft electric piano: two-operator FM with a quickly falling index, damped at the note's end."""
    n = int((dur + 0.25) * SR)
    t = np.arange(n) / SR
    index = 0.7 * np.exp(-t / 0.22) + 0.05
    y = np.sin(2 * np.pi * freq * t + index * np.sin(2 * np.pi * freq * t))
    damp = np.ones(n)
    k = int(0.25 * SR)
    damp[n - k:] = np.linspace(1, 0, k) ** 2
    out: Signal = y * np.exp(-t / 1.8) * np.minimum(1.0, t / 0.005) * damp * vel
    return out


def round_bass(freq: float, dur: float) -> Signal:
    n = int((dur + 0.1) * SR)
    t = np.arange(n) / SR
    y = np.sin(2 * np.pi * freq * t) + 0.25 * np.sin(4 * np.pi * freq * t) + 0.08 * np.sin(6 * np.pi * freq * t)
    out: Signal = y * decay(n, 0.9, 0.01) * swell(n, 0.0, 0.1)
    return out


def noise_hit(rng: np.random.Generator, center: float, width: float, tau: float, dur: float = 0.25) -> Signal:
    n = int(dur * SR)
    noise = colored_noise(n, band(center, width), rng)
    out: Signal = noise / (float(np.std(noise)) + 1e-12) * decay(n, tau, 0.002)
    return out


def compose_keys(seconds: float, bpm: float, seed: int) -> Signal:
    rng = np.random.default_rng(seed)
    beat = 60 / bpm
    bar = 4 * beat
    n = int((seconds + 6) * SR)
    keys = np.zeros(n)
    rest = np.zeros((n, 2))
    prog = KEYS_PROGRESSIONS[int(rng.integers(len(KEYS_PROGRESSIONS)))]

    def swing(pos: float) -> float:  # beats; the off-beat eighths land late
        return pos + 0.16 if (pos * 2) % 2 == 1 else pos

    hats = [noise_hit(rng, 7000, 1.0, 0.02, 0.1) for _ in range(4)]
    brushes = [noise_hit(rng, 1400, 1.5, 0.09, 0.3) for _ in range(4)]
    for b in range(int(np.ceil(seconds / bar)) + 1):
        root, voicing = KEYS_CHORDS[prog[b % 4]]
        t0 = b * bar
        for pos, length in COMPING[int(rng.integers(len(COMPING)))]:
            at = t0 + swing(pos) * beat + float(rng.uniform(0, 0.02))
            for j, m in enumerate(voicing):
                i = int(at * SR) + j * int(0.008 * SR)  # a slight roll, low to high
                if i >= n:
                    continue
                note = epiano(hz(m) * 2 ** (float(rng.uniform(-6, 6)) / 1200), length * beat, 0.6 + 0.2 * float(rng.random()))
                keys[i:i + len(note)] += note[: max(0, n - i)]
        if b % 4 == 3 and rng.random() < 0.6:  # a short melody fill at the end of each four bars
            m = int(rng.choice(F_PENTA))
            for k, pos in enumerate((2.0, 2.5, 3.0, 3.5)[: int(rng.integers(3, 5))]):
                m = F_PENTA[int(np.clip(F_PENTA.index(m) + rng.choice([-1, 1, 2]), 0, len(F_PENTA) - 1))]
                note = epiano(hz(m), 0.6 * beat, 0.5)
                i = int((t0 + swing(pos) * beat) * SR)
                if i >= n:
                    continue
                keys[i:i + len(note)] += 0.8 * note[: max(0, n - i)]
        add(rest, round_bass(hz(root), 1.5 * beat), t0, gain=0.14)
        if rng.random() < 0.7:
            m = root + int(rng.choice([0, 7, 12]))
            add(rest, round_bass(hz(m), 1.0 * beat), t0 + swing(2.5) * beat, gain=0.11)
        if b >= 1:
            for k in range(8):
                if k % 2 == 1 or rng.random() < 0.3:
                    add(rest, hats[(b + k) % 4], t0 + swing(k / 2) * beat, gain=0.02 if k % 2 else 0.012, pan=0.35)
            for q in (1, 3):
                add(rest, brushes[(b + q) % 4], t0 + q * beat, gain=0.022, pan=-0.2)
    # tape wobble: read the keys bus at a slowly drifting position
    t = np.arange(n) / SR
    warped = np.interp(t + 0.0018 * np.sin(2 * np.pi * 0.45 * t) + 0.0007 * np.sin(2 * np.pi * 3.1 * t), t, keys)
    pan = 0.3 * np.sin(2 * np.pi * 0.21 * t)  # a slow autopan
    rest[:, 0] += 0.09 * warped * np.sqrt(0.5 * (1 - pan))
    rest[:, 1] += 0.09 * warped * np.sqrt(0.5 * (1 + pan))
    for ch in range(2):  # vinyl hiss, dull and very quiet
        hiss = colored_noise(n, band(1800, 3.0), rng)
        rest[:, ch] += 0.0025 * hiss / (float(np.std(hiss)) + 1e-12)
    return soften(rest, 8)


def sting_keys(bpm: float, seed: int) -> Sting:
    """A bright Fmaj9 rolled up the keyboard."""
    out = np.zeros((int(4.0 * SR), 2))
    for j, m in enumerate((41, 57, 60, 64, 67, 72, 76)):
        add(out, epiano(hz(m), 2.5, 0.8), j * 0.03, gain=0.12, pan=-0.4 + 0.13 * j)
    return Sting(out, 0.0)


# --- pluck -------------------------------------------------------------------------------------------------------

# C major, one chord a bar, as a ukulele plays it (strings G4 C4 E4 A4, re-entrant)
UKE = {'C': (48, [67, 60, 64, 72]), 'G': (43, [67, 62, 67, 71]), 'Am': (45, [69, 60, 64, 69]),
       'F': (41, [69, 60, 65, 69])}
UKE_PROGRESSIONS = [['C', 'G', 'Am', 'F'], ['C', 'Am', 'F', 'G'], ['C', 'F', 'Am', 'G']]
STRUMS = [[(0, 'D'), (2, 'D'), (3, 'U'), (5, 'U'), (6, 'D'), (7, 'U')],
          [(0, 'D'), (1, 'U'), (2, 'D'), (4, 'D'), (5, 'U'), (6, 'D'), (7, 'U')],
          [(0, 'D'), (3, 'U'), (4, 'D'), (6, 'D'), (7, 'U')]]
C_PENTA = [72, 74, 76, 79, 81, 84]


def nylon(freq: float, vel: float, dur: float, tau: float = 0.5, pos: float = 0.18) -> Signal:
    """A plucked string by its harmonics: amplitudes of a string plucked at pos along its length, the upper ones
    dying faster, and nothing above 6 kHz, so it stays out of the voice's consonants (score.pluck is brighter)."""
    n = int(dur * SR)
    t = np.arange(n) / SR
    y = np.zeros(n)
    for k in range(1, int(6000 / freq) + 1):
        amp = abs(np.sin(k * np.pi * pos)) / k ** 2
        y += amp * np.sin(2 * np.pi * k * freq * t) * np.exp(-t * (1 + 0.35 * (k - 1) ** 1.5) / tau)
    out: Signal = y * np.minimum(1.0, t / 0.002) * swell(n, 0.0, min(0.04, dur / 4)) * vel / 0.6
    return out


def woodblock(freq: float) -> Signal:
    n = int(0.08 * SR)
    t = np.arange(n) / SR
    out: Signal = (np.sin(2 * np.pi * freq * t) + 0.3 * np.sin(2 * np.pi * freq * 1.48 * t)) * np.exp(-t / 0.018) \
        * np.minimum(1.0, t / 0.0005)
    return out


def compose_pluck(seconds: float, bpm: float, seed: int) -> Signal:
    rng = np.random.default_rng(seed)
    beat = 60 / bpm
    bar = 4 * beat
    out = np.zeros((int((seconds + 4) * SR), 2))
    prog = UKE_PROGRESSIONS[int(rng.integers(len(UKE_PROGRESSIONS)))]
    strum = STRUMS[int(rng.integers(len(STRUMS)))]
    # a two-bar motif in eighths, and its answer (the same start, a new ending)
    def motif() -> list[tuple[int, int]]:  # (eighth, note)
        cells = sorted(int(e) for e in rng.choice(16, size=7, replace=False))
        k = int(rng.integers(len(C_PENTA)))
        notes = []
        for e in cells:
            k = int(np.clip(k + rng.choice([-1, 1, 2, -2]), 0, len(C_PENTA) - 1))
            notes.append((e, C_PENTA[k]))
        return notes
    call = motif()
    answer = call[:4] + motif()[4:]
    for b in range(int(np.ceil(seconds / bar)) + 1):
        root, strings = UKE[prog[b % 4]]
        t0 = b * bar
        for e, direction in strum:
            at = t0 + e * beat / 2 + (0.025 * beat if e % 2 else 0.0)
            order = range(4) if direction == 'D' else range(3, 0, -1)
            vel = (0.9 if e % 4 == 0 else 0.7) if direction == 'D' else 0.45
            for j, s in enumerate(order):
                add(out, nylon(hz(strings[s]), vel, 0.45, 0.6), at + j * 0.007,
                    gain=0.12, pan=-0.35 + 0.2 * s)
        for pos, m in ((0, root), (2, root + 7)):
            add(out, nylon(hz(m - 12 if m > 47 else m), 0.9, 0.5, 0.35, 0.3), t0 + pos * beat,
                gain=0.13)
        if rng.random() < 0.4:
            add(out, nylon(hz(root + 2), 0.6, 0.3, 0.25, 0.3), t0 + 3.5 * beat, gain=0.1)
        if b >= 2:
            for q in (1, 3):
                add(out, woodblock(820.0), t0 + q * beat, gain=0.06, pan=0.35)
        if b >= 4 and b % 4 in (0, 2):  # the melody: a call on bars 1 and 2 of every four, the answer on 3 and 4
            for e, m in (call if b % 4 == 0 else answer):
                add(out, nylon(hz(m), 0.8, 0.3, 0.2, 0.12), t0 + e * beat / 2, gain=0.18, pan=0.4)
    return out


def sting_pluck(bpm: float, seed: int) -> Sting:
    """A quick pizzicato run up a C major chord into a full strum."""
    out = np.zeros((int(2.5 * SR), 2))
    for j, m in enumerate((60, 64, 67, 72, 76)):
        add(out, nylon(hz(m), 0.9, 0.4, 0.2, 0.12), j * 0.05, gain=0.18, pan=-0.3 + 0.15 * j)
    for j, m in enumerate(UKE['C'][1]):
        add(out, nylon(hz(m), 1.0, 0.8, 0.6), 0.25 + j * 0.008, gain=0.14, pan=-0.3 + 0.2 * j)
    add(out, score.glock(hz(84), 0.6), 0.25, gain=0.12)
    return Sting(out, 0.0)


# --- chip --------------------------------------------------------------------------------------------------------

# A major, one chord a bar (root of the bass, the arpeggio's notes), as an 8-bit console plays it
CHIP_CHORDS = {'A': (45, [69, 73, 76, 81]), 'F#m': (42, [66, 69, 73, 78]), 'D': (38, [62, 66, 69, 74]),
               'E': (40, [64, 68, 71, 76]), 'Bm': (47, [66, 71, 74, 78])}
CHIP_PROGRESSIONS = [['A', 'F#m', 'D', 'E'], ['A', 'D', 'Bm', 'E'], ['D', 'E', 'A', 'F#m']]
A_PENTA = [69, 71, 73, 76, 78, 81, 83]


def square(freq: float, dur: float, duty: float, vel: float, release: float = 0.02) -> Signal:
    """A pulse wave by its harmonics (a pulse of this duty, band-limited below 5 kHz so it stays off the voice's
    consonants), with a short attack and release: a console's square channel, softened."""
    n_harm = max(1, min(40, int(5000 / freq)))
    amps = [abs(np.sin(np.pi * k * duty)) / k for k in range(1, n_harm + 1)]
    n = int((dur + release) * SR)
    y = osc(harmonic_table(amps, f'pulse{duty}'), freq, n)
    out: Signal = y * swell(n, 0.003, release) * vel
    return out


def tri(freq: float, dur: float, vel: float) -> Signal:
    """The console's triangle channel (odd harmonics falling as 1/k^2): round, for the lead."""
    n_harm = max(1, min(15, int(6000 / freq)))
    amps = [(1 / k ** 2 if k % 2 else 0.0) for k in range(1, n_harm + 1)]
    n = int((dur + 0.04) * SR)
    t = np.arange(n) / SR
    vib = 1 + 0.004 * np.sin(2 * np.pi * 5.5 * t) * np.minimum(1, t / 0.25)  # a late vibrato
    out: Signal = osc(harmonic_table(amps, 'tri'), freq * vib, n) * swell(n, 0.01, 0.04) * vel
    return out


def compose_chip(seconds: float, bpm: float, seed: int) -> Signal:
    """Square bass in eighths, a soft 25 percent pulse arpeggio in sixteenths, a triangle lead with an answer phrase,
    and a short noise tick on the off-beats. No kick."""
    rng = np.random.default_rng(seed)
    beat = 60 / bpm
    bar = 4 * beat
    out = np.zeros((int((seconds + 4) * SR), 2))
    prog = CHIP_PROGRESSIONS[int(rng.integers(len(CHIP_PROGRESSIONS)))]
    ticks = [noise_hit(rng, 6000, 1.2, 0.012, 0.06) for _ in range(4)]
    def motif() -> list[tuple[int, int, int]]:  # (eighth, length in eighths, note)
        out_: list[tuple[int, int, int]] = []
        e, k = 0, int(rng.integers(2, 5))
        while e < 14:
            ln = int(rng.choice([1, 2, 2, 3]))
            k = int(np.clip(k + rng.choice([-2, -1, 1, 1, 2]), 0, len(A_PENTA) - 1))
            if rng.random() < 0.8:
                out_.append((e, ln, A_PENTA[k]))
            e += ln
        return out_
    call = motif()
    answer = call[:3] + motif()[3:]
    for b in range(int(np.ceil(seconds / bar)) + 1):
        root, arp = CHIP_CHORDS[prog[b % 4]]
        t0 = b * bar
        for e in range(8):  # bass: root and octave in eighths, the fifth on the last
            m = root + (12 if e % 2 else 0) + (7 if e == 7 else 0)
            add(out, square(hz(m), 0.42 * beat, 0.5, 0.9 if e % 2 == 0 else 0.6), t0 + e * beat / 2, gain=0.09)
        if b >= 1:  # the arpeggio, up and back, quiet and to the right
            order = [0, 1, 2, 3, 2, 1, 0, 1] if b % 2 else [0, 2, 1, 3, 0, 2, 1, 3]
            for q in range(16):
                m = arp[order[q % 8]] + (12 if q >= 8 and b % 4 == 3 else 0)
                add(out, square(hz(m), 0.2 * beat, 0.25, 0.55 if q % 4 == 0 else 0.4, 0.01), t0 + q * beat / 4,
                    gain=0.035, pan=0.35)
        if b >= 2:
            for k in range(4):  # off-beat ticks
                add(out, ticks[(b + k) % 4], t0 + (k + 0.5) * beat, gain=0.03, pan=-0.3)
        if b >= 2 and b % 4 in (0, 2):  # the lead: a call on bars 1 and 2 of every four, the answer on 3 and 4
            for e, ln, m in (call if b % 4 == 0 else answer):
                add(out, tri(hz(m), ln * beat / 2 * 0.9, 0.9), t0 + e * beat / 2, gain=0.11, pan=-0.15)
    return soften(out, 3)


def sting_chip(bpm: float, seed: int) -> Sting:
    """A quick square-wave run up the A major chord, ending on a held high A."""
    out = np.zeros((int(1.5 * SR), 2))
    for j, m in enumerate((69, 73, 76, 81, 85, 88)):
        add(out, square(hz(m), 0.06, 0.25, 0.8, 0.01), j * 0.045, gain=0.18, pan=0.2)
    add(out, square(hz(81), 0.5, 0.5, 0.8, 0.2), 0.28, gain=0.16)
    add(out, square(hz(57), 0.5, 0.5, 0.9, 0.2), 0.28, gain=0.16)
    return Sting(out, 0.0)


# --- retro -------------------------------------------------------------------------------------------------------

def compose_retro(seconds: float, bpm: float, seed: int) -> Signal:
    """The `keys` bed (swung electric piano, round bass, brushes) with an 8-bit influence on top: a soft 25 percent
    pulse arpeggio in sixteenths over each chord and a triangle lead that calls and answers in the F major
    pentatonic. Warmer and fuller than `chip`, for pixel-art videos that want normal music."""
    rng0 = np.random.default_rng(seed)
    prog = KEYS_PROGRESSIONS[int(rng0.integers(len(KEYS_PROGRESSIONS)))]  # the first draw compose_keys makes
    out = compose_keys(seconds, bpm, seed)
    rng = np.random.default_rng(seed + 1000)
    beat = 60 / bpm
    bar = 4 * beat

    def motif() -> list[tuple[int, int, int]]:
        res: list[tuple[int, int, int]] = []
        e, k = 0, int(rng.integers(2, 5))
        while e < 14:
            ln = int(rng.choice([1, 2, 2, 3]))
            k = int(np.clip(k + rng.choice([-2, -1, 1, 1, 2]), 0, len(F_PENTA) - 1))
            if rng.random() < 0.75:
                res.append((e, ln, F_PENTA[k]))
            e += ln
        return res
    call = motif()
    answer = call[:3] + motif()[3:]
    for b in range(int(np.ceil(seconds / bar)) + 1):
        root, voicing = KEYS_CHORDS[prog[b % 4]]
        t0 = b * bar
        arp = [m + 12 for m in voicing]
        order = [0, 1, 2, 3, 2, 1, 0, 1] if b % 2 else [0, 2, 1, 3, 0, 2, 1, 3]
        for q in range(16):
            add(out, square(hz(arp[order[q % 8]]), 0.2 * beat, 0.25, 0.55 if q % 4 == 0 else 0.4, 0.01),
                t0 + q * beat / 4, gain=0.04, pan=0.3)
        if b % 4 in (0, 2) and b >= 1:
            for e, ln, m in (call if b % 4 == 0 else answer):
                add(out, tri(hz(m), ln * beat / 2 * 0.9, 0.9), t0 + e * beat / 2, gain=0.1, pan=-0.15)
    return out


def sting_retro(bpm: float, seed: int) -> Sting:
    """A quick pulse-wave run up the F major chord, ending on a held high F over an electric-piano chord."""
    out = np.zeros((int(1.8 * SR), 2))
    for j, m in enumerate((65, 69, 72, 77, 81, 84)):
        add(out, square(hz(m), 0.06, 0.25, 0.8, 0.01), j * 0.045, gain=0.16, pan=0.2)
    for m in (53, 60, 64, 69):
        add(out, epiano(hz(m), 0.9, 0.6), 0.28, gain=0.14)
    return Sting(out, 0.0)


STYLES: dict[str, Style] = {
    'drone': Style('Dark ambient drone and air with no beat, for horror', 60, 4, compose_drone, sting_drone, 5.0, 0.45),
    'musicbox': Style('An out-of-tune music box waltz over a low drone, for eerie, narrative horror', 88, 3,
                      compose_musicbox, sting_musicbox, 3.5, 0.4),
    'pulse': Style('Low string ostinato and a soft clock, for investigations and evidence reveals', 96, 4,
                   compose_pulse, sting_pulse, 2.2, 0.25),
    'keys': Style('Lo-fi swung electric piano, round bass and brushes, for calm explainers', 80, 4, compose_keys,
                  sting_keys, 1.6, 0.2),
    'pluck': Style('Ukulele strums and pizzicato, bright and bouncy, for playful explainers', 116, 4, compose_pluck,
                   sting_pluck, 1.2, 0.18),
    'retro': Style('Warm electric piano and round bass with a soft 8-bit pulse arpeggio and triangle lead, for pixel-art '
                   'videos', 100, 4, compose_retro, sting_retro, 1.2, 0.18),
    'chip': Style('Chiptune: square bass, soft pulse arpeggios and a triangle lead, for pixel-art videos', 100, 4,
                  compose_chip, sting_chip, 0.8, 0.12),
}


# --- rendering ---------------------------------------------------------------------------------------------------

def fitted_bpm(seconds: float, bpm: float, beats_per_bar: int) -> float:
    """The tempo nearest bpm at which seconds is a whole number of bars."""
    bars = max(1, round(seconds * bpm / (60 * beats_per_bar)))
    return bars * 60 * beats_per_bar / seconds


def render(style: str, seconds: float, bpm: float, seed: int, stops: list[tuple[float, float]], stings: list[float],
           loop: bool) -> Signal:
    """The finished bed, exactly seconds long, peak at 0.8 (finish.py sets its loudness)."""
    st = STYLES[style]
    out = st.compose(seconds, bpm, seed)
    for i, at in enumerate(stings):
        hit = st.sting(bpm, seed + i)
        add(out, hit.signal, max(0.0, at - hit.preroll))
    out = reverb(out, seconds=st.reverb_seconds, mix=st.reverb_mix, seed=seed % 1000)
    score.apply_stops(out, stops)
    out = score.fit_length(out, int(seconds * SR), loop)
    if not loop:
        fade_in, fade_out = min(len(out), int(2.0 * SR)), min(len(out), int(5.0 * SR))
        out[:fade_in] *= np.linspace(0, 1, fade_in)[:, None]
        out[len(out) - fade_out:] *= np.linspace(1, 0, fade_out)[:, None] ** 1.5
    peaked: Signal = out / (float(np.max(np.abs(out))) + 1e-9) * 0.8
    return peaked


def style_settings(music: dict[str, object]) -> StyleSettings:
    style = str(music.get('style'))
    if style not in STYLES:
        raise SchemaError(f"MUSIC['style'] {style!r} is not one of {', '.join(STYLES)}")
    return {'style': style,
            'bpm': to_float(music['bpm'], "MUSIC['bpm']") if 'bpm' in music else None,
            'seed': to_int(music['seed'], "MUSIC['seed']") if 'seed' in music else None,
            'loop': bool(music['loop']) if 'loop' in music else None,
            'stops': list_of(music.get('stops', []), score.read_stop, "MUSIC['stops']"),
            'stings': str_list(music.get('stings', []), "MUSIC['stings']")}


def build(project: Path, timeline: Timeline, s: StyleSettings) -> str:
    """Write build/music.wav and build/beats.json for the project; returns a one-line summary."""
    st = STYLES[s['style']]
    seconds = timeline['duration']
    loop = s['loop'] if s['loop'] is not None else formats.from_timeline(timeline).profile.loop
    bpm = s['bpm'] if s['bpm'] is not None else st.bpm
    if loop:
        bpm = fitted_bpm(seconds, bpm, st.beats_per_bar)
    seed = s['seed'] if s['seed'] is not None else zlib.crc32(project.name.encode()) % 10_000
    stops = score.stop_times(timeline, s['stops'])
    stings = [score.cue_time(timeline, c) for c in s['stings']]
    audio = render(s['style'], seconds, bpm, seed, stops, stings, loop)
    score.write_music(project, audio, bpm, seconds, st.beats_per_bar)
    return (f"music: {s['style']}, {seconds:.1f} s at {bpm:.2f} BPM, {'looping' if loop else 'fades'}, "
            f'{len(stops)} stops, {len(stings)} stings')


def main() -> None:
    if len(sys.argv) != 2:
        raise SystemExit('usage: python3 engine/styles.py <project-dir>')
    project = Path(sys.argv[1]).resolve()
    raw: object = getattr(load_module(project / 'script.py'), 'MUSIC', {})
    print(build(project, read_timeline(project / 'build/timeline.json'), style_settings(expect_dict(raw, 'MUSIC'))))


if __name__ == '__main__':
    main()
