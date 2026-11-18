"""What a written score is (its fingerprint), whether it fits its channel (the mood guard), and whether it is too
close to the channel's recent scores (the diversity check, from the score history).

The fingerprint is the key, tempo, meter, sounds and their families, the motif's intervals, the first section's
progression (relative to the key) and the mood. compose.py writes it to build/music.json and adds it to the score
history: one JSON line per build at $MUSIC_HISTORY, else /workspace/.video-engine/music-history.jsonl in a runner
(where every editor's builds meet), else ~/.cache/video-engine/music-history.jsonl. A video's latest build counts, by
channel and script.py NAME.
"""

import json
import math
import os
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import TYPE_CHECKING, TypedDict

import channels
import sounds
from schema import SchemaError, expect_dict, expect_int, expect_list, expect_number, expect_str, str_list

if TYPE_CHECKING:
    from compose import Score

RECENT = 8  # the diversity check compares with this many of the channel's latest other videos
TOO_CLOSE = 0.65  # similarity at or above this warns
WEIGHTS = {'key': 0.2, 'tempo': 0.15, 'sounds': 0.3, 'motif': 0.25, 'progression': 0.1}


@dataclass(frozen=True)
class ChannelMoods:
    name: str
    fits: frozenset[str]
    feel: str  # how the channel's playbook describes its music


# Moods that fit each channel, by its registry slug (the `channel` value in short-facts). Board, 2026-10-13: Made to
# Work is curious, inventive, workshop and playful; Sample Mysteries (once Signal Archive) is eerie and tense. A new
# channel adds its line. The label is the channel's name in channels.json, so a rename shows in the warnings.
_NAMES = {slug: c.name for slug, c in channels.channels().items()}
CHANNEL_MOODS = {
    'example-explainers': ChannelMoods(_NAMES['example-explainers'], frozenset({'playful', 'curious', 'inventive', 'workshop',
                                                                    'bright', 'warm', 'triumphant', 'dramatic', 'calm'}),
                                 'curious, inventive, workshop, playful'),
    'mysteries': ChannelMoods(_NAMES['mysteries'], frozenset({'eerie', 'tense', 'dread', 'mysterious', 'melancholy',
                                                              'urgent', 'dramatic'}),
                              'eerie, tense'),
}
def channel_slug(name: str) -> str:
    """The registry slug for a channel name a score may use ('sample-mysteries' and 'signal-archive' are 'mysteries';
    channels.json)."""
    return channels.slug(name)
DARK_MODES = ('phrygian', 'locrian', 'harmonic minor')
MINOR_MODES = ('minor', 'dorian', 'phrygian', 'locrian', 'harmonic minor', 'melodic minor')


class Fingerprint(TypedDict):
    key: str
    tonic: int
    mode: str
    bpm: float
    meter: int
    sounds: list[str]
    families: list[str]
    motif: list[int]  # semitones from each motif note to the next
    progression: list[str]  # the first section's chords: semitones above the tonic, then 'm' for minor
    mood: str


class HistoryEntry(TypedDict):
    channel: str
    name: str
    built_at: str
    fingerprint: Fingerprint


def fingerprint(sc: 'Score') -> Fingerprint:
    import compose
    tonic_chord = compose.parse_chord('I' if sc.key.scale[2] == 4 else 'i', sc.key, 'motif')
    pitches = [compose.resolve(st.pitches[0], tonic_chord, sc.key, 5)[0]
               for bar in sc.motif for st in bar if not st.rest and st.pitches]
    used = sorted({i.sound.name for i in sc.instruments.values()})
    prog = [f"{c.degree}{'m' if c.shape[:2] == (0, 3) else ''}" if c else 'NC' for c in sc.sections[0].chords]
    return {'key': sc.key.name, 'tonic': sc.key.tonic, 'mode': sc.key.mode, 'bpm': round(sc.bpm, 2),
            'meter': sc.meter, 'sounds': used, 'families': sorted({sounds.lookup(s, 'fingerprint').family for s in used}),
            'motif': [b - a for a, b in zip(pitches, pitches[1:])], 'progression': prog, 'mood': sc.mood}


def _levenshtein(a: Sequence[int], b: Sequence[int]) -> int:
    row = list(range(len(b) + 1))
    for i, x in enumerate(a, 1):
        prev, row[0] = row[0], i
        for j, y in enumerate(b, 1):
            prev, row[j] = row[j], min(row[j] + 1, row[j - 1] + 1, prev + (x != y))
    return row[-1]


def similarity(a: Fingerprint, b: Fingerprint) -> tuple[float, dict[str, float]]:
    """0 (nothing alike) to 1 (the same score), and the score of each part of the fingerprint."""
    scale_a = {(a['tonic'] + i) % 12 for i in _scale(a['mode'])}
    scale_b = {(b['tonic'] + i) % 12 for i in _scale(b['mode'])}
    key = 1.0 if (a['tonic'], a['mode']) == (b['tonic'], b['mode']) else 0.6 if scale_a == scale_b else \
        0.4 if a['mode'] == b['mode'] else 0.0
    tempo = max(0.0, 1 - abs(math.log(a['bpm'] / b['bpm'])) / math.log(1.2))
    sa, sb = set(a['sounds']), set(b['sounds'])
    snd = len(sa & sb) / len(sa | sb) if sa | sb else 0.0
    ma, mb = a['motif'], b['motif']
    motif = 1 - _levenshtein(ma, mb) / max(len(ma), len(mb)) if ma and mb else 0.0
    pa, pb = a['progression'][:4], b['progression'][:4]
    prog = 1.0 if pa == pb else 0.6 * len(set(pa) & set(pb)) / max(1, len(set(pa) | set(pb)))
    parts = {'key': key, 'tempo': tempo, 'sounds': snd, 'motif': motif, 'progression': prog}
    return sum(WEIGHTS[k] * v for k, v in parts.items()), parts


def _scale(mode: str) -> tuple[int, ...]:
    import compose
    return compose.MODES.get(mode, compose.MODES['major'])


# ---------- the score history ------------------------------------------------------------------------------------

def history_path() -> Path:
    env = os.environ.get('MUSIC_HISTORY', '').strip()
    if env:
        return Path(env)
    if Path('/workspace').is_dir() and os.access('/workspace', os.W_OK):
        return Path('/workspace/.video-engine/music-history.jsonl')
    return Path.home() / '.cache/video-engine/music-history.jsonl'


def read_fingerprint(value: object, what: str) -> Fingerprint:
    d = expect_dict(value, what)
    return {'key': expect_str(d.get('key'), f'{what}.key'), 'tonic': expect_int(d.get('tonic'), f'{what}.tonic'),
            'mode': expect_str(d.get('mode'), f'{what}.mode'), 'bpm': float(expect_number(d.get('bpm'), f'{what}.bpm')),
            'meter': expect_int(d.get('meter'), f'{what}.meter'), 'sounds': str_list(d.get('sounds'), f'{what}.sounds'),
            'families': str_list(d.get('families'), f'{what}.families'),
            'motif': [expect_int(v, f'{what}.motif') for v in expect_list(d.get('motif'), f'{what}.motif')],
            'progression': str_list(d.get('progression'), f'{what}.progression'),
            'mood': expect_str(d.get('mood'), f'{what}.mood')}


def read_history(path: Path) -> tuple[list[HistoryEntry], int]:
    """The entries in build order, and how many lines could not be read."""
    if not path.is_file():
        return [], 0
    out: list[HistoryEntry] = []
    bad = 0
    for i, line in enumerate(path.read_text().splitlines()):
        if not line.strip():
            continue
        try:
            d = expect_dict(json.loads(line), f'{path}:{i + 1}')
            out.append({'channel': expect_str(d.get('channel'), 'channel'), 'name': expect_str(d.get('name'), 'name'),
                        'built_at': expect_str(d.get('built_at'), 'built_at'),
                        'fingerprint': read_fingerprint(d.get('fingerprint'), 'fingerprint')})
        except (json.JSONDecodeError, SchemaError):
            bad += 1
    return out, bad


def recent(entries: list[HistoryEntry], channel: str, exclude: str) -> list[HistoryEntry]:
    """The channel's latest RECENT videos other than `exclude`, newest first, each video's latest build only."""
    latest: dict[str, HistoryEntry] = {}
    for e in entries:
        if e['channel'] == channel and e['name'] != exclude:
            latest.pop(e['name'], None)
            latest[e['name']] = e  # re-inserted, so the dict keeps build order
    return list(reversed(latest.values()))[:RECENT]


def record(channel: str, name: str, fp: Fingerprint, path: Path | None = None) -> None:
    p = path or history_path()
    p.parent.mkdir(parents=True, exist_ok=True)
    entry: HistoryEntry = {'channel': channel, 'name': name,
                           'built_at': datetime.now(timezone.utc).isoformat(timespec='seconds'), 'fingerprint': fp}
    with p.open('a') as f:
        f.write(json.dumps(entry) + '\n')


def diversity_warnings(channel: str, name: str, fp: Fingerprint, path: Path | None = None) -> list[str]:
    entries, bad = read_history(path or history_path())
    out = [f'{bad} unreadable lines in the score history {path or history_path()}'] if bad else []
    for e in recent(entries, channel, name):
        total, parts = similarity(fp, e['fingerprint'])
        if total >= TOO_CLOSE:
            same = ', '.join(k for k, v in parts.items() if v >= 0.7) or 'several parts'
            out.append(f"this score is {total:.0%} like {e['name']!r} ({e['fingerprint']['key']}, "
                       f"{e['fingerprint']['bpm']:g} BPM, {', '.join(e['fingerprint']['sounds'])}); alike: {same}. "
                       'Change the key, tempo, instruments or motif so the video sounds like itself')
    return out


# ---------- the mood guard ---------------------------------------------------------------------------------------

def mood_warnings(sc: 'Score') -> list[str]:
    ch = CHANNEL_MOODS.get(sc.channel)
    if ch is None:
        return [f"no mood list for channel {sc.channel!r} (known: {', '.join(CHANNEL_MOODS)}); add it to "
                'engine/score_facts.py CHANNEL_MOODS']
    out: list[str] = []
    who = f'{ch.name} ({ch.feel})'
    if sc.mood not in ch.fits:
        out.append(f"SCORE['mood'] {sc.mood!r} does not fit {who}; moods that fit: {', '.join(sorted(ch.fits))}")
    for s in sc.sections:
        if s.mood is not None and s.mood not in ch.fits:
            out.append(f'section {s.name!r} has mood {s.mood!r}, which does not fit {who}')
    for i, h in enumerate(sc.hits):
        if h.mood is not None and h.mood not in ch.fits:
            out.append(f'hit {i} ({h.kind}) has mood {h.mood!r}, which does not fit {who}')
    for inst in sc.instruments.values():
        if not inst.sound.moods & ch.fits:
            out.append(f"instrument {inst.name!r} ({inst.sound.name}) suits {', '.join(sorted(inst.sound.moods))}, "
                       f'none of which fit {who}')
    light = 'playful' in ch.fits
    if light and (sc.key.mode in DARK_MODES or (sc.key.mode in MINOR_MODES and sc.bpm < 80)):
        out.append(f'{sc.key.name} at {sc.bpm:g} BPM reads dark for {who} (a major, lydian or mixolydian key, or '
                   'dorian above 80 BPM, fits)')
    if not light and sc.key.mode in ('major', 'lydian') and sc.bpm >= 110:
        out.append(f'{sc.key.name} at {sc.bpm:g} BPM reads bright for {who}')
    return out
