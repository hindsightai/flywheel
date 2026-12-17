"""The video's music: the score written for it, or else a library style.

Usage: python3 engine/music.py <project-dir>      (needs numpy)

When script.py defines SCORE, the music is that score, rendered by engine/compose.py (README, Written scores). Each
video's music is written for it; the library styles below are a fallback, and a build without SCORE prints a warning.

The calm bed is the library's default; it loops when the format does (engine/formats.json). In a video told in
chapters it follows them (by default when the format has chapters; MUSIC['follow'] = 'chapters' or 'none' sets it):
the progression restarts at each chapter, the bed breathes out for about a bar before one and lands a bell and a low
note on its first beat, MUSIC['energy'] = {chapter name: 0..1} sets how busy the piano is per chapter (default 0.5),
and MUSIC['hits'] = 'cuts' adds a soft bell on every other visual cut inside a chapter. It writes <project-dir>/build/music.wav, as long as the narration timeline
plus a short tail, and build/beats.json with the beat and bar times, so scene lengths and cuts can be lined up with
the music.
D major, two bars per chord: Dmaj9, Bm9, Gmaj9, A6sus. A warm pad, a soft FM electric piano playing a sparse broken
chord, a sine sub bass and an occasional bell, through a small synthetic reverb. The patterns are seeded with the
project folder's name, so each project gets the same sound with different notes.
Optional in script.py: MUSIC = {'bpm': 68, 'seed': 1234} (or with 'style': 'calm'). MUSIC = {'style': 'mallet', ...}
uses engine/score.py instead, and the other styles (engine/styles.py STYLES) use engine/styles.py. Any other style
is an error.
"""

import json
import sys
import zlib
from pathlib import Path
from typing import Literal, TypedDict

import numpy as np
import numpy.typing as npt

import formats
import score
from schema import SchemaError, Timeline, expect_dict, expect_str, load_module, read_timeline, to_float, to_int

type Signal = npt.NDArray[np.float64]  # mono (n,) or stereo (n, 2) samples at SR


class MusicSettings(TypedDict, total=False):
    """The script.py MUSIC keys this bed reads; score.py and styles.py read their styles' own."""
    style: str
    bpm: float
    seed: int
    follow: Literal['chapters', 'none']
    energy: dict[str, float]  # chapter name -> piano energy 0..1
    hits: Literal['cuts', 'none']


SR = 48000
BPM: float = 68
BEAT = 60 / BPM
BAR = 4 * BEAT
CHORD_BARS = 2


def set_tempo(bpm: float) -> None:
    global BPM, BEAT, BAR
    BPM, BEAT, BAR = bpm, 60 / bpm, 4 * 60 / bpm

# (bass root, pad voicing, piano tones) as MIDI notes
CHORDS = [
    (38, [57, 61, 64, 66, 69], [62, 66, 69, 73, 76]),  # Dmaj9
    (35, [54, 57, 61, 62, 66], [59, 62, 66, 69, 73]),  # Bm9
    (31, [50, 54, 57, 59, 64], [55, 59, 62, 66, 69]),  # Gmaj9
    (33, [52, 54, 57, 59, 62], [57, 59, 62, 64, 69]),  # A6sus
]


def hz(m: int) -> float:
    return 440.0 * 2 ** ((m - 69) / 12)


def env_adsr(n: int, a: int, r: int, sustain_len: int) -> Signal:
    """Linear attack, flat sustain, cosine release; all in samples."""
    e = np.ones(n)
    a = max(1, min(a, n))
    e[:a] = np.linspace(0, 1, a)
    rs = min(sustain_len, n)
    if rs < n:
        k = n - rs
        e[rs:] *= 0.5 * (1 + np.cos(np.linspace(0, np.pi, k)))
    return e


def pad_voice(freq: float, dur: float, seed: int) -> Signal:
    n = int(dur * SR)
    t = np.arange(n) / SR
    rng = np.random.default_rng(seed)
    out = np.zeros((n, 2))
    for ch in range(2):
        det = 1 + (rng.uniform(-1, 1) * 0.0025)
        ph = rng.uniform(0, 2 * np.pi)
        f = freq * det
        tone = (np.sin(2 * np.pi * f * t + ph)
                + 0.28 * np.sin(2 * np.pi * 2 * f * t + ph * 1.3)
                + 0.09 * np.sin(2 * np.pi * 3 * f * t + ph * 0.7))
        lfo = 1 + 0.12 * np.sin(2 * np.pi * (0.07 + 0.02 * ch) * t + ph)
        out[:, ch] = tone * lfo
    e = env_adsr(n, int(2.4 * SR), 0, int((dur - 2.6) * SR))
    return out * e[:, None]


def piano_note(freq: float, dur: float, vel: float) -> Signal:
    """Two-operator FM with a decaying index: a soft electric piano."""
    n = int(dur * SR)
    t = np.arange(n) / SR
    index = 1.1 * np.exp(-t / 0.35) + 0.08
    mod = np.sin(2 * np.pi * freq * t)
    car = np.sin(2 * np.pi * freq * t + index * mod)
    tine = 0.15 * np.sin(2 * np.pi * freq * 4.0 * t) * np.exp(-t / 0.08)
    amp: Signal = np.exp(-t / 1.4) * np.minimum(1, t / 0.006)
    return (car + tine) * amp * vel


def bell_note(freq: float, dur: float) -> Signal:
    n = int(dur * SR)
    t = np.arange(n) / SR
    tone = np.sin(2 * np.pi * freq * t) + 0.35 * np.sin(2 * np.pi * freq * 2.76 * t) * np.exp(-t / 0.9)
    return tone * np.exp(-t / 2.2) * np.minimum(1, t / 0.004)


def bass_note(freq: float, dur: float) -> Signal:
    n = int(dur * SR)
    t = np.arange(n) / SR
    tone = np.sin(2 * np.pi * freq * t) + 0.18 * np.sin(2 * np.pi * 2 * freq * t)
    e = env_adsr(n, int(0.08 * SR), 0, int((dur - 0.9) * SR))
    pulse = 1 - 0.18 * (1 - np.exp(-((t % (2 * BEAT)) / 0.25)))  # a slight swell every half bar
    return tone * e * pulse


def add(buf: Signal, sig: Signal, start: float, gain: float = 1.0, pan: float = 0.0) -> None:
    i = int(start * SR)
    if i >= len(buf) or i + len(sig) <= 0:
        return
    if i < 0:  # a note nudged just before the start keeps its tail
        sig, i = sig[-i:], 0
    sig = sig[: len(buf) - i]
    if sig.ndim == 1:
        left, right = np.sqrt(0.5 * (1 - pan)), np.sqrt(0.5 * (1 + pan))
        buf[i:i + len(sig), 0] += sig * gain * left
        buf[i:i + len(sig), 1] += sig * gain * right
    else:
        buf[i:i + len(sig)] += sig * gain


def reverb(dry: Signal, seconds: float = 2.6, mix: float = 0.32, seed: int = 7) -> Signal:
    """Convolve with decaying, lowpassed stereo noise, block by block."""
    rng = np.random.default_rng(seed)
    n_ir = int(seconds * SR)
    t = np.arange(n_ir) / SR
    ir = rng.standard_normal((n_ir, 2)) * np.exp(-t / (seconds / 5.5))[:, None]
    k = 24
    ir = np.apply_along_axis(lambda x: np.convolve(x, np.ones(k) / k, mode='same'), 0, ir)  # darken
    ir /= np.sqrt((ir ** 2).sum(axis=0))
    block = 1 << 20
    size = 1 << int(np.ceil(np.log2(block + n_ir)))
    wet = np.zeros((len(dry) + n_ir, 2))
    irf = np.fft.rfft(ir, size, axis=0)
    for s in range(0, len(dry), block):
        seg = dry[s:s + block]
        y = np.fft.irfft(np.fft.rfft(seg, size, axis=0) * irf, size, axis=0)[: len(seg) + n_ir]
        wet[s:s + len(y)] += y
    out = wet[: len(dry)]  # summed in place: a ten-minute bed is about 0.5 GB per stereo copy
    out *= mix
    out *= 3.2
    out += dry * (1 - mix)
    return out


def compose(seconds: float, seed: int, loop: bool = False, sections: list[tuple[float, float]] | None = None,
            hits: list[float] | None = None) -> Signal:
    """The bed. sections: (start, piano energy 0..1) per chapter, or None for one continuous progression; hits: the
    times of soft bells (visual cuts)."""
    rng = np.random.default_rng(seed)
    n = int((seconds + 4) * SR)
    buf = np.zeros((n, 2))
    chord_len = CHORD_BARS * BAR
    # chord slots: (start, index in the progression, piano energy, first chord of a later chapter)
    slots: list[tuple[float, int, float, bool]] = []
    if not sections:
        slots = [(c * chord_len, c, 0.5, False) for c in range(int(np.ceil(seconds / chord_len)) + 1)]
    else:
        bounds = [s for s, _ in sections] + [seconds + chord_len]
        for k, (s0, energy) in enumerate(sections):
            c, t = 0, s0
            while t < bounds[k + 1] - 0.5 * BAR:
                slots.append((t, c, energy, c == 0 and k > 0))
                t += chord_len
                c += 1
    patterns = [[0, 2, 4, 1], [0, 3, 1, 4], [1, 2, 0, 3], [0, 4, 2, 3]]
    for idx, (t0, c, energy, first) in enumerate(slots):
        root, pad, keys = CHORDS[c % 4]
        nxt = slots[idx + 1][0] if idx + 1 < len(slots) else t0 + chord_len
        # breathe out before the next chapter: the last chord of a chapter stops about a bar early
        length = max(BAR, nxt - t0 - BAR) if idx + 1 < len(slots) and slots[idx + 1][3] else nxt - t0
        if first:  # a new chapter lands a bell and a low note on its first beat
            add(buf, bell_note(hz(keys[0] + 12), 5.0), t0, gain=0.035)
            add(buf, bass_note(hz(root - 12), 2.4), t0, gain=0.10)
        for j, m in enumerate(pad):
            add(buf, pad_voice(hz(m), length + 2.6, seed * 100 + idx * 10 + j), t0, gain=0.045)
        add(buf, bass_note(hz(root), length + 0.6), t0, gain=0.16)
        # The piano enters after the first two chords and plays a sparse broken chord, on beats, with rests; a
        # chapter's energy sets how often it rests.
        rest = 0.28 if not sections else 0.62 - 0.5 * energy
        if idx >= 2:
            pat = patterns[rng.integers(len(patterns))]
            for beat in range(int(round(length / BEAT))):
                if rng.random() < rest:
                    continue
                m = keys[pat[beat % 4]] + (12 if beat in (3, 7) and rng.random() < 0.3 else 0)
                vel = 0.55 + 0.25 * rng.random()
                when = t0 + beat * BEAT + rng.uniform(0, 0.015)
                add(buf, piano_note(hz(m), 3.0, vel), when, gain=0.05, pan=rng.uniform(-0.35, 0.35))
        if idx >= 3 and idx % 2 == 1 and not first:
            m = keys[rng.integers(len(keys))] + 12
            add(buf, bell_note(hz(m), 5.0), t0 + BEAT * rng.choice([2, 3, 5]), gain=0.02, pan=rng.uniform(-0.6, 0.6))
    for h in hits or []:
        add(buf, bell_note(hz(CHORDS[0][2][rng.integers(5)] + 12), 4.0), h, gain=0.016, pan=rng.uniform(-0.5, 0.5))
    wet = reverb(buf)
    # Gentle high-shelf cut, so the bed never competes with the voice's presence range.
    smooth = np.apply_along_axis(lambda x: np.convolve(x, np.ones(6) / 6, mode='same'), 0, wet)
    out = 0.65 * wet + 0.35 * smooth
    if loop:  # the tail wraps onto the start, so the end runs into the beginning when the video loops
        out = score.fit_length(out, int(seconds * SR), True)
    else:
        out = out[: int(seconds * SR)]
        # a video shorter than the fades (a 2 s hold) fades over its whole length instead
        fade_in, fade_out = min(len(out), int(3.0 * SR)), min(len(out), int(7.0 * SR))
        out[:fade_in] *= np.linspace(0, 1, fade_in)[:, None]
        out[len(out) - fade_out:] *= np.linspace(1, 0, fade_out)[:, None] ** 1.5
    return out / float(np.max(np.abs(out))) * 0.8


def load_music_settings(video_dir: Path) -> MusicSettings:
    raw: object = getattr(load_module(video_dir / 'script.py'), 'MUSIC', {})
    d = expect_dict(raw, 'MUSIC')
    settings: MusicSettings = {}
    if 'style' in d:
        settings['style'] = expect_str(d['style'], "MUSIC['style']")
    if 'bpm' in d:
        settings['bpm'] = to_float(d['bpm'], "MUSIC['bpm']")
    if 'seed' in d:
        settings['seed'] = to_int(d['seed'], "MUSIC['seed']")
    if 'follow' in d:
        follow = expect_str(d['follow'], "MUSIC['follow']")
        if follow not in ('chapters', 'none'):
            raise SchemaError(f"MUSIC['follow'] must be 'chapters' or 'none', not {follow!r}")
        settings['follow'] = 'chapters' if follow == 'chapters' else 'none'
    if 'energy' in d:
        energy = expect_dict(d['energy'], "MUSIC['energy']")
        settings['energy'] = {k: to_float(v, f"MUSIC['energy'][{k!r}]") for k, v in energy.items()}
    if 'hits' in d:
        hits = expect_str(d['hits'], "MUSIC['hits']")
        if hits not in ('cuts', 'none'):
            raise SchemaError(f"MUSIC['hits'] must be 'cuts' or 'none', not {hits!r}")
        settings['hits'] = 'cuts' if hits == 'cuts' else 'none'
    return settings


def chapter_sections(timeline: Timeline, settings: MusicSettings,
                     chapters: bool) -> tuple[list[tuple[float, float]] | None, list[float]]:
    """(start, piano energy) for each chapter and the bell times on visual cuts. The bed follows the chapters when
    MUSIC['follow'] is 'chapters', or by default when the format has chapters (engine/formats.json) and the video
    has two or more."""
    sections: list[tuple[float, float]] = []
    energy = settings.get('energy', {})
    last = None
    for sc in timeline['scenes']:
        ch = sc['chapter']
        if ch and ch != last:
            sections.append((0.0 if not sections else sc['start'], energy.get(ch, 0.5)))
            last = ch
    follow = settings.get('follow', 'chapters' if chapters and len(sections) >= 2 else 'none')
    if follow != 'chapters' or not sections:
        return None, []
    hits: list[float] = []
    if settings.get('hits') == 'cuts':  # a soft bell on every other visual cut inside a chapter
        starts = {s for s, _ in sections}
        prev = None
        for k, sc in enumerate(timeline['scenes']):
            if prev is not None and sc['visual'] != prev and sc['start'] not in starts and k % 2 == 0:
                hits.append(sc['start'])
            prev = sc['visual']
    return sections, hits


def main() -> None:
    if len(sys.argv) != 2:
        raise SystemExit('usage: python3 engine/music.py <project-dir>')
    video_dir = Path(sys.argv[1]).resolve()
    if getattr(load_module(video_dir / 'script.py'), 'SCORE', None) is not None:
        from compose import build as build_score  # imports this module, so it is loaded only for a written score
        build_score(video_dir)
        return
    timeline = read_timeline(video_dir / 'build/timeline.json')
    settings = load_music_settings(video_dir)
    style = settings.get('style', 'calm')
    print(f"warning: script.py has no SCORE, so the music is the library style {style!r}, a fallback. Write this "
          "video's own score (README, Written scores)", file=sys.stderr)
    (video_dir / 'build/music.json').write_text(json.dumps({'kind': 'library', 'style': style}))
    if style == 'mallet':  # the story-following mallet and pluck score
        score.main()
        return
    if style != 'calm':
        import styles  # imports this module, so it is loaded only when a project asks for one of its styles
        if style not in styles.STYLES:
            raise SchemaError(f"MUSIC['style'] {style!r} is not one of calm, mallet, {', '.join(styles.STYLES)}")
        styles.main()
        return
    fmt = formats.from_timeline(timeline).profile
    loop = fmt.loop
    seed = int(settings.get('seed', zlib.crc32(video_dir.name.encode()) % 10_000))
    # a looping bed is exactly the video's length and a whole number of chord changes; otherwise it runs a little past
    # the end and fades
    seconds = timeline['duration'] if loop else timeline['duration'] + 2.0
    bpm = float(settings.get('bpm', BPM))
    if loop:
        bars = max(CHORD_BARS, round(seconds * bpm / 240 / CHORD_BARS) * CHORD_BARS)
        bpm = bars * 240 / seconds
    set_tempo(bpm)
    sections, hits = chapter_sections(timeline, settings, fmt.chapters)
    audio = compose(seconds, seed, loop, sections, hits)
    score.write_music(video_dir, audio, BPM, seconds)
    follows = f', following {len(sections)} chapters' if sections else ''
    print(f"music: {seconds:.1f} s at {BPM:.2f} BPM, {'looping' if loop else 'fades'}{follows}")


if __name__ == '__main__':
    main()
