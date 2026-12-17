"""Render the sound-effect bus for a build: place every sfx() cue on its time and write one stereo stem.

Usage (finish.py calls this): python3 engine/sfx/mix.py <project-dir> --aspect 9:16
Reads build/<aspect>/sfx.json (written by render.js from the scenes' sfx() calls), build/timeline.json (word times),
engine/sfx/palette.json plus script.py SFX['palette'] overrides, and the library index ($SFX_LIBRARY/index.json).
Writes build/<aspect>/sfx.wav and build/<aspect>/sfx-events.json, and prints one line per event plus warnings.
Standard library only. Ported from research/sfx/scripts/demo_mix.py.

Placement, per event and per layer of its palette name:
  - the variant rotates per group (never the same file twice running), seeded by the group so rebuilds match;
  - the file's anchor (the loudness peak of a whoosh, the onset of a hit) lands on the cue time;
  - gain = level target - the file's loudest-100-ms RMS + a seeded jitter of +-1 dB + the event's gain, minus 2 dB
    per extra layer, minus 3 dB when more than 30 percent of the sound's first half second overlaps a spoken word,
    capped so the file's peak stays at or below -4 dBFS;
  - pitch jitter (cents) from the palette, seeded by the cue; 'rate' in the palette slows or speeds a sound;
  - loop: true names (beds) repeat from the cue until opts.until, with half-second fades.
"""

import argparse
import hashlib
import json
import math
import subprocess
import sys
from collections.abc import Sequence
from pathlib import Path
from typing import NotRequired, TypedDict

sys.path.insert(0, str(Path(__file__).parent))
sys.path.insert(0, str(Path(__file__).parents[1]))
from index import LibrarySound, read_library_sound  # noqa: E402
from library import library_root  # noqa: E402
from schema import (expect_dict, expect_number, expect_str, field, list_of, load_aspects, load_module,  # noqa: E402
                    read_json, read_timeline, str_list)


class SfxEvent(TypedDict):
    """One sfx() cue from build/<aspect>/sfx.json (stage.js writes name, time and the cue's opts)."""
    name: str
    time: float
    level: NotRequired[str]
    gain: NotRequired[float]
    pan: NotRequired[float]
    pitch: NotRequired[float]
    until: NotRequired[float]
    offset: NotRequired[float]


class PaletteSpec(TypedDict):
    """A sound name in engine/sfx/palette.json or script.py SFX['palette']."""
    layers: list[str]
    level: NotRequired[str]
    pitch_jitter: NotRequired[float]
    rate: NotRequired[float]
    gain: NotRequired[float]
    loop: NotRequired[bool]


class SfxSettings(TypedDict, total=False):
    """script.py SFX, checked."""
    palette: dict[str, PaletteSpec]
    off: bool


class SpeechSpan(TypedDict):
    """The times of a spoken word (timeline.json words carry these and more)."""
    start: float
    end: float


class PlacedSound(TypedDict):
    """One placed file, as written to build/<aspect>/sfx-events.json."""
    name: str
    file: str
    time: float
    start: float
    gain_db: float
    ratio: float
    pan: float
    under_speech: bool
    level: str
    until: float | None
    duration: float
    video_end: float


SR = 48000
LEVELS = {'bed': -36.0, 'soft': -30.0, 'normal': -24.0, 'accent': -19.0}
UNDER_SPEECH_DB = -3.0
LEVEL_JITTER_DB = 1.0
PEAK_CEILING_DB = -4.0
ASPECTS = load_aspects()


def unit(key: str) -> float:
    return int(hashlib.sha256(key.encode()).hexdigest()[:8], 16) / 2 ** 32


def overlaps_speech(start: float, end: float, words: Sequence[SpeechSpan]) -> bool:
    spoken = sum(max(0.0, min(end, w['end']) - max(start, w['start'])) for w in words)
    return spoken / max(end - start, 1e-6) > 0.3


def read_sfx_event(value: object, what: str) -> SfxEvent:
    d = expect_dict(value, what)
    ev: SfxEvent = {'name': field(d, 'name', expect_str, what), 'time': field(d, 'time', expect_number, what)}
    if 'level' in d:
        ev['level'] = expect_str(d['level'], f"{what}['level']")
    if 'gain' in d:
        ev['gain'] = expect_number(d['gain'], f"{what}['gain']")
    if 'pan' in d:
        ev['pan'] = expect_number(d['pan'], f"{what}['pan']")
    if 'pitch' in d:
        ev['pitch'] = expect_number(d['pitch'], f"{what}['pitch']")
    if 'until' in d:
        ev['until'] = expect_number(d['until'], f"{what}['until']")
    if 'offset' in d:
        ev['offset'] = expect_number(d['offset'], f"{what}['offset']")
    return ev


def read_palette_spec(value: object, what: str) -> PaletteSpec:
    d = expect_dict(value, what)
    spec: PaletteSpec = {'layers': str_list(d.get('layers'), f"{what}['layers']")}
    if 'level' in d:
        spec['level'] = expect_str(d['level'], f"{what}['level']")
    if 'pitch_jitter' in d:
        spec['pitch_jitter'] = expect_number(d['pitch_jitter'], f"{what}['pitch_jitter']")
    if 'rate' in d:
        spec['rate'] = expect_number(d['rate'], f"{what}['rate']")
    if 'gain' in d:
        spec['gain'] = expect_number(d['gain'], f"{what}['gain']")
    if 'loop' in d:
        spec['loop'] = bool(d['loop'])
    return spec


def read_palette(d: dict[str, object], what: str) -> dict[str, PaletteSpec]:
    # Keys starting with an underscore hold notes for the reader, such as palette.json's "_doc".
    return {k: read_palette_spec(v, f'{what}[{k!r}]') for k, v in d.items() if not k.startswith('_')}


def load_palette(project: Path) -> tuple[dict[str, PaletteSpec], SfxSettings]:
    path = Path(__file__).parent / 'palette.json'
    pal = read_palette(expect_dict(read_json(path), path.name), path.name)
    raw: object = getattr(load_module(project / 'script.py'), 'SFX', {})
    d = expect_dict(raw, 'SFX')
    cfg: SfxSettings = {}
    if 'palette' in d:
        cfg['palette'] = read_palette(expect_dict(d['palette'], "SFX['palette']"), "SFX['palette']")
    if 'off' in d:
        cfg['off'] = bool(d['off'])
    pal.update(cfg.get('palette', {}))
    return pal, cfg


def place(events: list[SfxEvent], palette: dict[str, PaletteSpec], index: Sequence[LibrarySound],
          words: Sequence[SpeechSpan], duration: float) -> tuple[list[PlacedSound], list[str]]:
    by_group: dict[str, list[LibrarySound]] = {}
    for e in index:
        by_group.setdefault(e['group'], []).append(e)
    for g in by_group.values():
        g.sort(key=lambda e: e['file'])
    used: dict[str, int] = {}
    placed: list[PlacedSound] = []
    warnings: list[str] = []
    for n, ev in enumerate(sorted(events, key=lambda e: e['time'])):
        name = ev['name']
        fallback: PaletteSpec | None = {'layers': [name]} if name in by_group else None
        spec = palette.get(name) or fallback
        if not spec:
            warnings.append(f"unknown sound {name!r} at {ev['time']:.2f} s")
            continue
        if ev['time'] > duration or ev['time'] < -1:
            warnings.append(f"{name} at {ev['time']:.2f} s is outside the video")
            continue
        layers = spec['layers']
        level = ev.get('level', spec.get('level', 'normal'))
        for li, group in enumerate(layers):
            variants = by_group.get(group)
            if not variants:
                warnings.append(f'library group {group!r} for {name!r} is missing')
                continue
            k = used.get(group, 0)
            used[group] = k + 1
            e = variants[(k + int(unit(group) * len(variants))) % len(variants)]
            key = f"{name}/{n}/{li}"
            cents = (unit(key + 'p') * 2 - 1) * spec.get('pitch_jitter', 50) + ev.get('pitch', 0)
            ratio = 2 ** (cents / 1200) * spec.get('rate', 1.0)
            t = ev['time'] + ev.get('offset', 0.0)
            start = t - e['anchor'] / ratio
            gain = LEVELS[level] - e['rms100_db'] + (unit(key + 'g') * 2 - 1) * LEVEL_JITTER_DB + ev.get('gain', 0.0) \
                + spec.get('gain', 0.0) - 2.0 * (len(layers) - 1)
            loop_until = ev.get('until') if spec.get('loop') else None
            under = False
            if not loop_until:
                under = overlaps_speech(max(start, t - 0.05), start + min(e['duration'] / ratio, 0.5), words)
                if under:
                    gain += UNDER_SPEECH_DB
            gain = min(gain, PEAK_CEILING_DB - e['peak_db'])
            placed.append({'name': name, 'file': e['file'], 'time': round(t, 3), 'start': round(start, 3),
                           'gain_db': round(gain, 1), 'ratio': round(ratio, 4), 'pan': ev.get('pan', 0.0),
                           'under_speech': under, 'level': level, 'until': loop_until, 'duration': e['duration'],
                           'video_end': duration})
    # density warning: more than eight cues starting in any 2 s window
    times = sorted(p['time'] for p in placed if not p['until'])
    for i in range(len(times)):
        j = i
        while j < len(times) and times[j] - times[i] < 2.0:
            j += 1
        if j - i > 8:
            warnings.append(f'{j - i} sounds start within 2 s of {times[i]:.2f} s')
            break
    return placed, warnings


def pan_expr(p: float) -> str:
    a = (max(-1.0, min(1.0, p)) + 1) * math.pi / 4
    return f'pan=stereo|c0={math.cos(a):.4f}*c0|c1={math.sin(a):.4f}*c0'


def render(placed: list[PlacedSound], root: Path, duration: float, out: Path) -> None:
    files = sorted({p['file'] for p in placed})
    idx = {f: i for i, f in enumerate(files)}
    uses: dict[str, list[PlacedSound]] = {}
    for p in placed:
        uses.setdefault(p['file'], []).append(p)
    parts: list[str] = []
    labels: list[str] = []
    for f, ps in uses.items():
        i = idx[f]
        src = [f'[{i}:a]aformat=sample_rates={SR}:channel_layouts=mono']
        if len(ps) > 1:
            parts.append(''.join(src) + f',asplit={len(ps)}' + ''.join(f'[u{i}_{k}]' for k in range(len(ps))))
            heads = [f'[u{i}_{k}]' for k in range(len(ps))]
        else:
            parts.append(''.join(src) + f'[u{i}_0]')
            heads = [f'[u{i}_0]']
        for k, (h, p) in enumerate(zip(heads, ps)):
            chain: list[str] = []
            if p['until']:
                length = max(0.1, p['until'] - p['time'])
                chain += ['aloop=loop=-1:size=2e9', f'atrim=0:{length:.3f}', 'asetpts=PTS-STARTPTS']
                # Fade a bed in and out inside the video; at the video's own start and end it runs through, so a
                # looping Short has no dip at the seam (finish.py adds a few milliseconds against clicks).
                if p['time'] > 0.05:
                    chain.append('afade=t=in:d=0.5')
                if p['until'] < p.get('video_end', 1e9) - 0.05:
                    chain.append(f'afade=t=out:st={max(0, length - 0.5):.3f}:d=0.5')
                start = max(0.0, p['time'])
            else:
                if abs(p['ratio'] - 1) > 1e-4:
                    chain += [f"asetrate={SR * p['ratio']:.1f}", f'aresample={SR}']
                start = p['start']
                if start < 0:
                    chain += [f'atrim=start={-start:.4f}', 'asetpts=PTS-STARTPTS']
                    start = 0.0
            chain += [f"volume={p['gain_db']:.1f}dB", pan_expr(p['pan']), f'adelay={round(start * 1000)}:all=1']
            lab = f'[s{i}_{k}]'
            parts.append(h + ','.join(chain) + lab)
            labels.append(lab)
    parts.append(''.join(labels) + f'amix=inputs={len(labels)}:normalize=0:duration=longest,'
                 f'apad=whole_dur={duration:.3f},atrim=end_sample={round(duration * SR)}[out]')
    argv = ['ffmpeg', '-v', 'error', '-y']
    for f in files:
        argv += ['-i', str(root / f)]
    argv += ['-filter_complex', ';'.join(parts), '-map', '[out]', '-ar', str(SR), '-c:a', 'pcm_s24le', str(out)]
    subprocess.run(argv, check=True)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument('project')
    ap.add_argument('--aspect', default='16:9', choices=sorted(ASPECTS))
    a = ap.parse_args()
    project = Path(a.project).resolve()
    aspect_name: str = a.aspect
    build = project / 'build' / ASPECTS[aspect_name]['tag']
    sfx_json = build / 'sfx.json'
    events = list_of(read_json(sfx_json), read_sfx_event, str(sfx_json)) if sfx_json.exists() else []
    out = build / 'sfx.wav'
    # finish.py mixes whatever sfx.wav exists, so an earlier build's effects must not survive a build without them.
    out.unlink(missing_ok=True)
    if not events:
        print('sfx: no cues')
        return
    palette, cfg = load_palette(project)
    if cfg.get('off'):
        print('sfx: turned off in script.py')
        return
    root = library_root()
    index_file = root / 'index.json'
    if not index_file.exists():
        raise SystemExit(f'no sound library index at {index_file}: run engine/sfx/synth.py and engine/sfx/index.py')
    index = list_of(read_json(index_file), read_library_sound, str(index_file))
    timeline = read_timeline(project / 'build' / 'timeline.json')
    placed, warnings = place(events, palette, index, timeline['words'], timeline['duration'])
    for w in warnings:
        print(f'  warning: {w}')
    if not placed:
        print('sfx: no cue resolved to a sound')
        return
    render(placed, root, timeline['duration'], out)
    (build / 'sfx-events.json').write_text(json.dumps(placed, indent=1))
    for p in placed:
        print(f"  {p['time']:6.2f}s {p['name']:16s} {p['file'].split('/')[-1]:28s} {p['gain_db']:+6.1f} dB"
              f"{'  under speech' if p['under_speech'] else ''}{'  loop to %.1f' % p['until'] if p['until'] else ''}")
    print(f'sfx: {len(placed)} sounds from {len(events)} cues -> {out}')


if __name__ == '__main__':
    main()
