"""A light, story-following score of mallets and plucks, synthesized here (no samples, no outside track).

Usage: python3 engine/score.py <project-dir>      (needs numpy; music.py calls it when MUSIC['style'] == 'mallet')

Instruments, all synthesized: marimba (modal synthesis: partials 1, 3.93 and 9.2 times the fundamental with their
own decays, plus a felt mallet click), pizzicato strings and upright bass (Karplus-Strong plucks), glockenspiel
(inharmonic bell partials), finger snaps on beats 2 and 4, and a soft shaker. No kick drum.

script.py MUSIC options:
  bpm        tempo (default 112). With loop (default: the format's, on for a Short) the tempo is nudged so the film
             is a whole number of bars, so the last bar runs into the first when the video loops.
  seed       melody seed
  sections   [[cue, style], ...]: from each cue's time the arrangement switches. Styles: reef (full: marimba arpeggio,
             pizzicato off-beats, bass, snaps, shaker, a glockenspiel phrase), blueprint (lighter: pizzicato and a
             high glockenspiel motif, soft shaker), tension (a marimba roll on the dominant and a rising pizzicato
             figure, no snaps)
  stops      [[cue, seconds], ...]: the music cuts dead at the cue and comes back after that many seconds; give a
             second cue name instead of seconds ([['triple', 'trick']]) to bring it back on that cue
  stings     [cue, ...]: a short chord hit with a bell on the cue
Writes build/music.wav (stereo, 48 kHz) and build/beats.json, like music.py.
"""

import json
import sys
import wave
import zlib
from pathlib import Path
from typing import TypedDict

import numpy as np
import numpy.typing as npt

import formats

from schema import (SchemaError, Timeline, expect_dict, expect_list, expect_number, list_of, load_module, read_timeline,
                    str_list, to_float, to_int)

type Signal = npt.NDArray[np.float64]  # mono (n,) or stereo (n, 2) samples at SR


class MalletSettings(TypedDict):
    """script.py MUSIC for the mallet score, checked, with its defaults filled in."""
    bpm: float
    seed: int | None  # None: seeded with the project folder's name
    loop: bool | None  # None: the format's (engine/formats.json)
    sections: list[tuple[str, str]]  # (cue or scene id, style)
    stops: list[tuple[str, float | str]]  # (cue or scene id, seconds or the cue it comes back on)
    stings: list[str]  # cue or scene ids


SR = 48000
# F major: I vi IV V, one chord per bar.
PROG = [[53, 57, 60, 64], [50, 53, 57, 62], [46, 50, 53, 57], [48, 52, 55, 58]]
PENTA = [65, 67, 69, 72, 74, 77, 79, 81]


def midi_hz(m: int) -> float:
    return 440.0 * 2 ** ((m - 69) / 12)


def env_exp(n: int, tau: float) -> Signal:
    return np.exp(-np.arange(n) / SR / tau)


def marimba(f: float, vel: float = 1.0, dur: float = 1.2) -> Signal:
    n = int(dur * SR)
    t = np.arange(n) / SR
    y = (np.sin(2 * np.pi * f * t) * np.exp(-t / 0.45) + 0.35 * np.sin(2 * np.pi * f * 3.93 * t) * np.exp(-t / 0.08)
         + 0.12 * np.sin(2 * np.pi * f * 9.2 * t) * np.exp(-t / 0.025))
    click = np.random.default_rng(int(f)).standard_normal(n) * np.exp(-t / 0.002) * 0.15
    y = y + click
    y[: int(0.002 * SR)] *= np.linspace(0, 1, int(0.002 * SR))
    return y * vel


def pluck(f: float, vel: float = 1.0, dur: float = 0.6, bright: float = 0.5, seed: int = 0) -> Signal:
    """Karplus-Strong: a noise burst through a delay line with an averaging filter."""
    n = int(dur * SR)
    p = max(2, int(SR / f))
    rng = np.random.default_rng(seed + int(f * 10))
    buf = rng.uniform(-1, 1, p)
    # soften the excitation for a pizzicato rather than a harpsichord
    for _ in range(int((1 - bright) * 4)):
        buf = 0.5 * (buf + np.roll(buf, 1))
    out = np.zeros(n)
    decay = 0.996 if f < 150 else 0.992
    i = 0
    while i < n:
        k = min(p, n - i)
        out[i:i + k] = buf[:k]
        buf = decay * 0.5 * (buf + np.roll(buf, -1))
        i += k
    out *= np.exp(-np.arange(n) / SR / (dur * 0.45))
    return out * vel


def glock(f: float, vel: float = 1.0, dur: float = 1.4) -> Signal:
    n = int(dur * SR)
    t = np.arange(n) / SR
    y = sum((a * np.sin(2 * np.pi * f * r * t) * np.exp(-t / d) for r, a, d in [(1, 1, 0.9), (2.76, 0.4, 0.3), (5.4, 0.18, 0.12)]),
            start=np.zeros(n))
    return y * vel


def snap(seed: int = 0) -> Signal:
    n = int(0.12 * SR)
    t = np.arange(n) / SR
    rng = np.random.default_rng(seed)
    noise = rng.standard_normal(n)
    # crude band-pass by differencing and smoothing
    hp = np.diff(noise, prepend=0)
    bp = np.convolve(hp, np.ones(6) / 6, mode='same')
    return (bp * np.exp(-t / 0.012) + 0.4 * np.sin(2 * np.pi * 1900 * t) * np.exp(-t / 0.006)) * 0.9


def shaker(seed: int = 0, vel: float = 1.0) -> Signal:
    n = int(0.08 * SR)
    t = np.arange(n) / SR
    rng = np.random.default_rng(seed)
    x = np.diff(rng.standard_normal(n + 1))
    x = np.diff(x, prepend=0)
    env: Signal = np.sin(np.pi * np.minimum(1, t / 0.06)) ** 2
    return x * env * 0.12 * vel


def add(buf: Signal, sig: Signal, at: float, pan: float = 0.0) -> None:
    i = int(at * SR)
    if i >= buf.shape[0] or i + len(sig) <= 0:
        return
    if i < 0:
        sig, i = sig[-i:], 0
    k = min(len(sig), buf.shape[0] - i)
    a = (pan + 1) * np.pi / 4
    buf[i:i + k, 0] += sig[:k] * np.cos(a)
    buf[i:i + k, 1] += sig[:k] * np.sin(a)


def reverb(x: Signal, seconds: float = 1.1, mix: float = 0.18, seed: int = 3) -> Signal:
    """Convolution with a decaying noise impulse (generated, so no impulse-response file is needed)."""
    n = int(seconds * SR)
    rng = np.random.default_rng(seed)
    out = np.copy(x)
    for ch in range(2):
        ir = rng.standard_normal(n) * np.exp(-np.arange(n) / SR / (seconds / 4))
        ir[: int(0.01 * SR)] = 0
        ir /= np.sqrt(np.sum(ir ** 2))
        L = len(x) + n
        size = 1 << (L - 1).bit_length()
        wet = np.fft.irfft(np.fft.rfft(x[:, ch], size) * np.fft.rfft(ir, size), size)[: len(x)]
        out[:, ch] = x[:, ch] + mix * wet
    return out


def compose(seconds: float, bpm: float, seed: int, sections: list[tuple[float, str]], stops: list[tuple[float, float]],
            stings: list[float], loop: bool = False) -> Signal:
    beat = 60 / bpm
    bar = 4 * beat
    rng = np.random.default_rng(seed)
    out = np.zeros((int((seconds + 1.5) * SR), 2))

    def style_at(t: float) -> str:
        return next((s for t0, s in reversed(sections) if t >= t0 - 1e-6), sections[0][1] if sections else 'reef')

    motif = [PENTA[i] for i in rng.integers(0, len(PENTA), 8)]
    n_bars = int(np.ceil(seconds / bar))
    for b in range(n_bars):
        chord = PROG[b % 4]
        t0 = b * bar
        for k in range(8):  # eighth notes
            t = t0 + k * beat / 2
            if t >= seconds:
                break
            st = style_at(t)
            swing = 0.012 if k % 2 else 0.0
            vel = 0.85 + 0.15 * rng.random()
            if st == 'reef':
                if k % 2 == 0 or rng.random() < 0.35:
                    note = chord[[0, 1, 2, 3, 2, 1, 3, 2][k]] + 12
                    add(out, marimba(midi_hz(note), 0.32 * vel), t + swing, pan=-0.25)
                if k in (1, 3, 5, 7):
                    for j, m in enumerate(chord[1:]):
                        add(out, pluck(midi_hz(m + 12), 0.13 * vel, 0.35, 0.3, seed + b * 8 + k + j), t + swing + j * 0.006, pan=0.3)
                if k in (0, 4):
                    add(out, pluck(midi_hz(chord[0] - 12), 0.5, 0.9, 0.2, seed + b), t, pan=0.0)
                if k in (2, 6):
                    add(out, snap(seed + b * 4 + k), t, pan=0.15)
                add(out, shaker(seed + b * 8 + k, 1.0 if k % 2 else 0.6), t + swing, pan=0.45)
                if b % 4 == 3 and k % 2 == 0:
                    add(out, glock(midi_hz(motif[k // 2 + 4]), 0.11), t, pan=-0.4)
            elif st == 'blueprint':
                if k % 2 == 1:
                    add(out, pluck(midi_hz(chord[k // 2 % 4] + 12), 0.16 * vel, 0.4, 0.3, seed + b * 8 + k), t + swing, pan=0.25)
                if k in (0, 3, 6):
                    add(out, glock(midi_hz(motif[(b * 3 + k) % 8] + 12), 0.08), t, pan=-0.35)
                if k == 0:
                    add(out, pluck(midi_hz(chord[0] - 12), 0.35, 0.9, 0.2, seed + b), t)
                add(out, shaker(seed + b * 8 + k, 0.5), t + swing, pan=0.45)
            elif st == 'tension':
                dom = PROG[3]
                for r in range(4):  # marimba roll in sixteenths
                    add(out, marimba(midi_hz(dom[(k + r) % 4] + 12), 0.12 + 0.02 * k), t + r * beat / 8, pan=-0.2)
                add(out, pluck(midi_hz(dom[0] + k), 0.18, 0.3, 0.4, seed + k), t, pan=0.3)
                if k in (0, 4):
                    add(out, pluck(midi_hz(dom[0] - 12), 0.45, 0.8, 0.2, seed + b), t)
    for s in stings:
        for j, m in enumerate(PROG[0]):
            add(out, marimba(midi_hz(m + 12), 0.4), s + j * 0.008, pan=-0.2 + j * 0.13)
            add(out, pluck(midi_hz(m), 0.3, 0.5, 0.5, j), s, pan=0.2)
        add(out, glock(midi_hz(PROG[0][3] + 24), 0.25), s, pan=0)
    out = reverb(out)
    apply_stops(out, stops)
    out = fit_length(out, int(seconds * SR), loop)
    return out / (float(np.max(np.abs(out))) + 1e-9) * 0.8


def apply_stops(out: Signal, stops: list[tuple[float, float]]) -> None:
    """Hard stops: silence (with 15 ms edges) from each stop cue for its duration, except a sting on the cue itself."""
    for t0, d in stops:
        a, b = min(int((t0 + 0.12) * SR), len(out)), min(int((t0 + 0.12 + d) * SR), len(out))
        e = int(0.015 * SR)
        fade_out, fade_in = min(e, len(out) - a), min(e, len(out) - b)  # a stop may run past the end
        out[a:a + fade_out] *= np.linspace(1, 0, e)[:fade_out, None]
        out[a + fade_out:b] = 0
        out[b:b + fade_in] *= np.linspace(0, 1, e)[:fade_in, None]


def fit_length(out: Signal, n: int, loop: bool) -> Signal:
    """The first n samples. With loop, the tempo fits a whole number of bars, so the piece repeats exactly; the reverb
    and decay that ring past the end are wrapped onto the start, so the end of the file runs straight into its
    beginning when the video loops."""
    if loop:
        tail = out[n:]
        out[: len(tail)] += tail
    return out[:n]


def write_music(project: Path, audio: Signal, bpm: float, seconds: float, beats_per_bar: int = 4) -> None:
    """build/music.wav (stereo 16-bit, 48 kHz) and build/beats.json with the beat and bar times."""
    beat = 60 / bpm
    n_beats = int(seconds / beat) + 1
    (project / 'build/beats.json').write_text(json.dumps({
        'bpm': round(bpm, 3), 'beats': [round(i * beat, 3) for i in range(n_beats)],
        'bars': [round(i * beats_per_bar * beat, 3) for i in range(int(seconds / beat / beats_per_bar) + 1)]}))
    write_wav(project / 'build/music.wav', audio)


def write_wav(path: Path, audio: Signal) -> None:
    """Stereo 16-bit, 48 kHz."""
    pcm = (np.clip(audio, -1, 1) * 32767).astype('<i2')
    with wave.open(str(path), 'wb') as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(pcm.tobytes())


def pair[A, B](value: object, first: type[A], second: type[B], what: str) -> tuple[A, B]:
    """A two-item list or tuple from script.py, such as [cue, style]."""
    item = expect_list(value, what)
    if len(item) != 2 or not isinstance(item[0], first) or not isinstance(item[1], second):
        raise SchemaError(f'{what} must be a pair of {first.__name__} and {second.__name__}, not {value!r}')
    return item[0], item[1]


def read_section(value: object, what: str) -> tuple[str, str]:
    return pair(value, str, str, what)


def read_stop(value: object, what: str) -> tuple[str, float | str]:
    cue, until = pair(value, str, object, what)
    return cue, until if isinstance(until, str) else expect_number(until, f'{what}[1]')


def stop_times(timeline: Timeline, stops: list[tuple[str, float | str]]) -> list[tuple[float, float]]:
    """(start, seconds) of each stop. A stop that names a cue instead of seconds comes back 0.12 s before that cue
    (apply_stops starts the silence 0.12 s after its own cue), so the music is back as the word starts."""
    out = []
    for c, until in stops:
        t0 = cue_time(timeline, c)
        d = until if not isinstance(until, str) else cue_time(timeline, until) - 0.24 - t0
        if d <= 0:
            raise SystemExit(f"MUSIC['stops']: {c!r} to {until!r} leaves no silence")
        out.append((t0, float(d)))
    return out


def mallet_settings(project: Path) -> MalletSettings:
    raw: object = getattr(load_module(project / 'script.py'), 'MUSIC', {})
    d = expect_dict(raw, 'MUSIC')
    return {'bpm': to_float(d.get('bpm', 112), "MUSIC['bpm']"),
            'seed': to_int(d['seed'], "MUSIC['seed']") if 'seed' in d else None,
            'loop': bool(d['loop']) if 'loop' in d else None,
            'sections': list_of(d.get('sections', [['', 'reef']]), read_section, "MUSIC['sections']"),
            'stops': list_of(d.get('stops', []), read_stop, "MUSIC['stops']"),
            'stings': str_list(d.get('stings', []), "MUSIC['stings']")}


def cue_time(timeline: Timeline, name: str) -> float:
    """A cue's time, or the start of the scene with that id."""
    cues = timeline['cues']
    return cues[name] if name in cues else next(s['start'] for s in timeline['scenes'] if s['id'] == name)


def main() -> None:
    if len(sys.argv) != 2:
        raise SystemExit('usage: python3 engine/score.py <project-dir>')
    project = Path(sys.argv[1]).resolve()
    timeline = read_timeline(project / 'build/timeline.json')
    m = mallet_settings(project)
    seconds = timeline['duration']
    bpm = m['bpm']
    loop = m['loop'] if m['loop'] is not None else formats.from_timeline(timeline).profile.loop
    if loop:
        bars = max(1, round(seconds * bpm / 240))
        bpm = bars * 240 / seconds
    seed = m['seed'] if m['seed'] is not None else zlib.crc32(project.name.encode()) % 10_000
    sections = sorted((0.0 if i == 0 else cue_time(timeline, c), s) for i, (c, s) in enumerate(m['sections']))
    stops = stop_times(timeline, m['stops'])
    stings = [cue_time(timeline, c) for c in m['stings']]
    audio = compose(seconds, bpm, seed, sections, stops, stings, loop=loop)
    write_music(project, audio, bpm, seconds)
    print(f'score: {seconds:.1f} s at {bpm:.2f} BPM, {len(sections)} sections, {len(stops)} stops, {len(stings)} stings')


if __name__ == '__main__':
    main()
