"""Render the score an editor wrote for one video (script.py SCORE) to build/music.wav, locked to its timeline.

Usage:
  python3 engine/compose.py <project-dir>            render (music.py calls this when script.py has SCORE)
  python3 engine/compose.py <project-dir> --check    check the score without rendering: the plan of sections, the
                                                     mood guard and the diversity check (exit 1 when either warns)
  python3 engine/compose.py --sounds                 list the sounds, their families and moods

A score names its channel and mood, a key, a tempo and a meter, its instruments, and sections that start on the
video's cues, scenes or chapters. Each section has a chord progression and a pattern per instrument; hits (stabs,
impacts, risers, swells and drops) land on cues. Each section's tempo is fitted so it is a whole number of bars (or
beats) up to the next section, so every section starts on a downbeat at its scene change. The music ducks under the
narration from the timeline's word times, and parts marked 'gaps' play only between lines. The README's Written
scores section documents the format; examples/scores/ has a score for each channel mood.

Writes build/music.wav (stereo, 48 kHz), build/beats.json (the real beat and bar times, section by section) and
build/music.json (the plan, the score's fingerprint and any warnings), and adds the fingerprint to the channel's
score history (score_facts.py).
"""

import json
import re
import sys
from dataclasses import dataclass, field
from pathlib import Path
from typing import Literal

import numpy as np
import numpy.typing as npt

import channels
import formats
import music
import score
import score_facts
import sounds
from schema import (SchemaError, Timeline, expect_dict, expect_list, expect_number, expect_str, load_module,
                    read_timeline)

type Signal = npt.NDArray[np.float64]

SR = 48000
FIT_LIMIT = 0.08  # a section's tempo may move this much (8 %) to fit whole bars, then whole beats, to its end
LEGATO = 0.92  # a note sounds this share of its steps unless the part sets 'length'
ROOMS = {'dry': (0.6, 0.08), 'room': (1.2, 0.18), 'hall': (2.4, 0.28)}  # reverb seconds and wet mix
DUCK_ATTACK, DUCK_RELEASE, SPEECH_JOIN = 0.08, 0.35, 0.3  # seconds

# ---------- keys, chords and notes -------------------------------------------------------------------------------

NOTE_PC = {'C': 0, 'D': 2, 'E': 4, 'F': 5, 'G': 7, 'A': 9, 'B': 11}
MODES: dict[str, tuple[int, ...]] = {
    'major': (0, 2, 4, 5, 7, 9, 11), 'minor': (0, 2, 3, 5, 7, 8, 10), 'dorian': (0, 2, 3, 5, 7, 9, 10),
    'phrygian': (0, 1, 3, 5, 7, 8, 10), 'lydian': (0, 2, 4, 6, 7, 9, 11), 'mixolydian': (0, 2, 4, 5, 7, 9, 10),
    'locrian': (0, 1, 3, 5, 6, 8, 10), 'harmonic minor': (0, 2, 3, 5, 7, 8, 11),
    'melodic minor': (0, 2, 3, 5, 7, 9, 11)}
CHORD_SHAPES: dict[str, tuple[int, ...]] = {
    '': (0, 4, 7), 'm': (0, 3, 7), 'dim': (0, 3, 6), 'aug': (0, 4, 8), '7': (0, 4, 7, 10), 'maj7': (0, 4, 7, 11),
    'm7': (0, 3, 7, 10), 'm7b5': (0, 3, 6, 10), 'dim7': (0, 3, 6, 9), '6': (0, 4, 7, 9), 'm6': (0, 3, 7, 9),
    '9': (0, 4, 7, 10, 14), 'maj9': (0, 4, 7, 11, 14), 'm9': (0, 3, 7, 10, 14), 'add9': (0, 4, 7, 14),
    'madd9': (0, 3, 7, 14), 'sus2': (0, 2, 7), 'sus4': (0, 5, 7), '7sus4': (0, 5, 7, 10), 'mmaj7': (0, 3, 7, 11),
    '5': (0, 7)}
ALIASES = {'°': 'dim', 'o': 'dim', '°7': 'dim7', 'o7': 'dim7', 'ø': 'm7b5', 'ø7': 'm7b5', '+': 'aug', 'min': 'm',
           'M7': 'maj7'}
MINOR_FORM = {'': 'm', '7': 'm7', '9': 'm9', '6': 'm6', 'add9': 'madd9', 'maj7': 'mmaj7'}
ROMAN = {'i': 1, 'ii': 2, 'iii': 3, 'iv': 4, 'v': 5, 'vi': 6, 'vii': 7}
ROMAN_RE = re.compile(r'^([b#]?)(VII|VI|V|IV|III|II|I|vii|vi|v|iv|iii|ii|i)(.*)$')
NAME_RE = re.compile(r'^([A-G])([#b]?)(.*)$')
NOTE_RE = re.compile(r'^([A-G])([#b]?)(-?\d)$')


@dataclass(frozen=True)
class Key:
    tonic: int  # pitch class, C = 0
    mode: str
    scale: tuple[int, ...]

    @property
    def name(self) -> str:
        return f"{['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'][self.tonic]} {self.mode}"


@dataclass(frozen=True)
class Chord:
    root: int  # pitch class
    shape: tuple[int, ...]  # semitones above the root
    name: str
    degree: int  # semitones of the root above the key's tonic, for the fingerprint


def parse_key(text: str, what: str) -> Key:
    m = re.match(r'^([A-G])([#b]?)\s+(.+)$', text.strip())
    if not m or m.group(3).strip().lower() not in MODES:
        raise SchemaError(f"{what} must be a key such as 'G major' or 'D dorian' (modes: {', '.join(MODES)}), "
                          f'not {text!r}')
    pc = (NOTE_PC[m.group(1)] + {'#': 1, 'b': -1, '': 0}[m.group(2)]) % 12
    mode = m.group(3).strip().lower()
    return Key(pc, mode, MODES[mode])


def note_number(text: str) -> int | None:
    """'C4' is 60 (middle C), 'F#5' 78, 'Bb2' 46; None when text is not a note name with an octave."""
    m = NOTE_RE.match(text)
    if not m:
        return None
    return 12 * (int(m.group(3)) + 1) + NOTE_PC[m.group(1)] + {'#': 1, 'b': -1, '': 0}[m.group(2)]


def parse_chord(token: str, key: Key, what: str) -> Chord | None:
    """A Roman numeral in the key ('I', 'vi', 'V7', 'bVII', 'ii7', 'vii°', 'IVsus2') or a chord name ('Am', 'F#m7',
    'Bbmaj7', 'Dsus4'). Upper case numerals are major, lower case minor; b and # move the root. 'NC' is no chord."""
    if token == 'NC':
        return None
    m = ROMAN_RE.match(token)
    if m:
        acc, numeral, suffix = m.groups()
        suffix = ALIASES.get(suffix, suffix)
        if numeral.islower() and suffix not in ('dim', 'dim7', 'm7b5', 'sus2', 'sus4', '7sus4', '5'):
            suffix = MINOR_FORM.get(suffix, suffix)
        if suffix in CHORD_SHAPES:
            degree = (key.scale[ROMAN[numeral.lower()] - 1] + {'#': 1, 'b': -1, '': 0}[acc]) % 12
            return Chord((key.tonic + degree) % 12, CHORD_SHAPES[suffix], token, degree)
    m = NAME_RE.match(token)
    if m:
        letter, acc, suffix = m.groups()
        suffix = ALIASES.get(suffix, suffix)
        if suffix in CHORD_SHAPES:
            root = (NOTE_PC[letter] + {'#': 1, 'b': -1, '': 0}[acc]) % 12
            return Chord(root, CHORD_SHAPES[suffix], token, (root - key.tonic) % 12)
    raise SchemaError(f"{what}: {token!r} is not a chord. Write Roman numerals in the key ('I vi IV V', 'i bVI bIII "
                      f"bVII', 'ii7 V7 Imaj7') or chord names ('Am F C G'); suffixes: "
                      f"{', '.join(s for s in CHORD_SHAPES if s)}")


# ---------- patterns ---------------------------------------------------------------------------------------------

type PitchKind = Literal['chord', 'scale', 'note', 'all']


@dataclass(frozen=True)
class PitchRef:
    kind: PitchKind
    value: int  # chord tone (1, 3, 5, 7, 8, 9), scale degree (1 to 7) or MIDI note
    shift: int = 0  # octaves
    accidental: int = 0


@dataclass(frozen=True)
class Step:
    pitches: tuple[PitchRef, ...]  # empty for a drum hit
    vel: float
    ties: int = 0
    rest: bool = False


type Bar = tuple[Step, ...]

REST = Step((), 0.0, rest=True)
ACCENT, SOFT = 1.25, 0.6


def _pitch_ref(tok: str, what: str) -> PitchRef:
    shift = tok.count("'") - tok.count(',')
    core = tok.rstrip("',")
    if core == '*':
        return PitchRef('all', 0, shift)
    if core in ('1', '3', '5', '7', '8', '9'):
        return PitchRef('chord', int(core), shift)
    m = re.match(r'^s([1-7])([#b]?)$', core)
    if m:
        return PitchRef('scale', int(m.group(1)), shift, {'#': 1, 'b': -1, '': 0}[m.group(2)])
    n = note_number(core)
    if n is not None:
        return PitchRef('note', n + 12 * shift)
    raise SchemaError(f"{what}: {tok!r} is not a step. Steps are '.' (rest), '-' (tie), chord tones 1 3 5 7 8 9, "
                      "scale degrees s1 to s7 (s4#, s7b), note names (C4, F#5, Bb2), '*' (the whole chord), with ' or , "
                      "for an octave up or down, + to stack (1+5), and a leading ! (accent) or ~ (soft)")


def parse_bars(text: str, drums: bool, what: str) -> tuple[Bar, ...]:
    """A pattern: bars separated by '|', steps by spaces; each bar's steps share the bar evenly."""
    bars: list[Bar] = []
    for b, chunk in enumerate(text.split('|')):
        steps: list[Step] = []
        for tok in chunk.split():
            if tok == '.':
                steps.append(REST)
            elif tok in ('-', '_'):
                j = len(steps) - 1
                while j >= 0 and steps[j].ties == -1:  # back over earlier ties to the note they hold
                    j -= 1
                if j < 0 or steps[j].rest:
                    raise SchemaError(f"{what}: a tie '-' must follow a note in the same bar (bar {b + 1})")
                held = steps[j]
                steps[j] = Step(held.pitches, held.vel, held.ties + 1)
                steps.append(Step((), 0.0, rest=True, ties=-1))  # the tied step: silent, holds its place
            elif drums:
                if tok not in ('x', 'X', 'o'):
                    raise SchemaError(f"{what}: drum steps are x (hit), X (accent), o (soft) and '.', not {tok!r}")
                steps.append(Step((), {'x': 1.0, 'X': ACCENT, 'o': SOFT}[tok]))
            else:
                vel = ACCENT if tok.startswith('!') else SOFT if tok.startswith('~') else 1.0
                body = tok.lstrip('!~')
                steps.append(Step(tuple(_pitch_ref(p, what) for p in body.split('+')), vel))
        if not steps:
            raise SchemaError(f'{what}: bar {b + 1} is empty (write . for a silent step)')
        bars.append(tuple(steps))
    return tuple(bars)


# ---------- the score --------------------------------------------------------------------------------------------

type VoiceMode = Literal['duck', 'gaps', 'full']
type HitKind = Literal['stab', 'impact', 'riser', 'swell', 'drop']
HIT_KINDS: tuple[HitKind, ...] = ('stab', 'impact', 'riser', 'swell', 'drop')


@dataclass(frozen=True)
class Instrument:
    name: str
    sound: sounds.Sound
    gain_db: float
    pan: float
    octave: int
    voice: VoiceMode


@dataclass(frozen=True)
class Part:
    instrument: str
    lanes: dict[str, tuple[Bar, ...]]  # one lane '' for a pitched part; drum lane names for a drum kit
    fill: dict[str, tuple[Bar, ...]] | None  # played in the section's last bar instead, when it has two or more
    octave: int | None
    vel: float
    length: float | None  # beats each note sounds; None: its steps
    transpose: int
    gain_db: float


@dataclass(frozen=True)
class Section:
    at: str | float
    name: str
    chords: tuple[Chord | None, ...]
    chord_bars: int
    parts: tuple[Part, ...]
    bpm: float | None
    gain_db: float
    mood: str | None
    fit: bool


@dataclass(frozen=True)
class Hit:
    at: tuple[str | float, ...]  # anchors; 'scenes' and 'chapters' mean every scene or chapter change
    kind: HitKind
    sound: sounds.Sound | None
    notes: tuple[int, ...]  # a stab's notes, or empty for the chord sounding at the time
    octave: int | None
    beats: float | None
    seconds: float | None
    gain_db: float
    mood: str | None


@dataclass(frozen=True)
class Score:
    channel: str
    mood: str
    key: Key
    bpm: float
    meter: int
    seed: int
    swing: float
    humanize: float
    motif: tuple[Bar, ...]
    instruments: dict[str, Instrument]
    sections: tuple[Section, ...]
    hits: tuple[Hit, ...]
    duck_db: float
    room: str
    loop: bool | None


def _num(d: dict[str, object], k: str, default: float, what: str, lo: float, hi: float) -> float:
    v = expect_number(d[k], f'{what}[{k!r}]') if k in d else default
    if not lo <= v <= hi:
        raise SchemaError(f'{what}[{k!r}] must be between {lo:g} and {hi:g}, not {v!r}')
    return float(v)


def _check_keys(d: dict[str, object], allowed: set[str], what: str) -> None:
    extra = sorted(set(d) - allowed)
    if extra:
        raise SchemaError(f"{what} has unknown keys {extra}; it takes {', '.join(sorted(allowed))}")


def _mood(value: object, what: str) -> str:
    m = expect_str(value, what)
    if m not in sounds.MOODS:
        raise SchemaError(f"{what} {m!r} is not a mood; moods: {', '.join(sorted(sounds.MOODS))}")
    return m


def _anchor(value: object, what: str) -> str | float:
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        return float(value)
    return expect_str(value, what)


def read_instrument(name: str, value: object, what: str) -> Instrument:
    d: dict[str, object] = {'sound': value} if isinstance(value, str) else expect_dict(value, what)
    _check_keys(d, {'sound', 'gain', 'pan', 'octave', 'voice'}, what)
    snd = sounds.lookup(expect_str(d.get('sound', name), f"{what}['sound']"), what)
    voice = expect_str(d.get('voice', 'duck'), f"{what}['voice']")
    if voice not in ('duck', 'gaps', 'full'):
        raise SchemaError(f"{what}['voice'] must be 'duck' (lower under the narration), 'gaps' (play only between "
                          f"lines) or 'full', not {voice!r}")
    octave = int(_num(d, 'octave', snd.octave, what, 0, 8))
    mode: VoiceMode = 'gaps' if voice == 'gaps' else 'full' if voice == 'full' else 'duck'
    return Instrument(name, snd, _num(d, 'gain', 0.0, what, -40, 12), _num(d, 'pan', 0.0, what, -1, 1), octave, mode)


def _lanes(value: object, drums: bool, motif: tuple[Bar, ...], what: str) -> dict[str, tuple[Bar, ...]]:
    if drums:
        lanes = expect_dict(value, what)
        out: dict[str, tuple[Bar, ...]] = {}
        for lane, pat in lanes.items():
            if lane not in sounds.DRUM_KEYS and not lane.isdigit():
                raise SchemaError(f"{what}: no drum lane {lane!r}; lanes: {', '.join(sounds.DRUM_KEYS)} or a General "
                                  'MIDI drum key number')
            out[lane] = parse_bars(expect_str(pat, f'{what}[{lane!r}]'), True, f'{what}[{lane!r}]')
        return out
    text = expect_str(value, what)
    if text.strip() == 'motif':
        if not motif:
            raise SchemaError(f"{what} plays 'motif', but SCORE has no 'motif'")
        return {'': motif}
    return {'': parse_bars(text, False, what)}


def read_part(inst_name: str, value: object, instruments: dict[str, Instrument], motif: tuple[Bar, ...],
              what: str) -> Part:
    if inst_name not in instruments:
        raise SchemaError(f"{what}: {inst_name!r} is not one of SCORE['instruments'] ({', '.join(instruments)})")
    drums = instruments[inst_name].sound.drums
    if isinstance(value, str) or (drums and isinstance(value, dict) and 'pattern' not in value):
        d: dict[str, object] = {'pattern': value}
    else:
        d = expect_dict(value, what)
    _check_keys(d, {'pattern', 'fill', 'octave', 'vel', 'length', 'transpose', 'gain'}, what)
    if 'pattern' not in d:
        raise SchemaError(f"{what} has no 'pattern'")
    fill = _lanes(d['fill'], drums, motif, f"{what}['fill']") if 'fill' in d else None
    return Part(inst_name, _lanes(d['pattern'], drums, motif, f"{what}['pattern']"), fill,
                int(_num(d, 'octave', 0, what, 0, 8)) if 'octave' in d else None, _num(d, 'vel', 0.8, what, 0, 1),
                _num(d, 'length', 0, what, 0, 64) if 'length' in d else None,
                int(_num(d, 'transpose', 0, what, -24, 24)), _num(d, 'gain', 0.0, what, -40, 12))


def read_section(i: int, value: object, key: Key, instruments: dict[str, Instrument], motif: tuple[Bar, ...]) -> Section:
    what = f"SCORE['sections'][{i}]"
    d = expect_dict(value, what)
    _check_keys(d, {'at', 'name', 'chords', 'chord_bars', 'parts', 'bpm', 'gain', 'mood', 'fit'}, what)
    if 'at' not in d and i > 0:
        raise SchemaError(f"{what} has no 'at' (the cue, scene id, chapter or time in seconds it starts on)")
    at = _anchor(d.get('at', 0.0), f"{what}['at']")
    chord_text = expect_str(d.get('chords', 'I'), f"{what}['chords']")
    chords = tuple(parse_chord(t, key, f"{what}['chords']") for t in chord_text.replace('|', ' ').split())
    if not chords:
        raise SchemaError(f"{what}['chords'] is empty")
    parts_raw = expect_dict(d.get('parts', {}), f"{what}['parts']")
    parts = tuple(read_part(k, v, instruments, motif, f"{what}['parts'][{k!r}]") for k, v in parts_raw.items())
    return Section(at, expect_str(d.get('name', str(at)), f"{what}['name']"), chords,
                   int(_num(d, 'chord_bars', 1, what, 1, 16)), parts,
                   _num(d, 'bpm', 0, what, 30, 220) if 'bpm' in d else None, _num(d, 'gain', 0.0, what, -40, 12),
                   _mood(d['mood'], f"{what}['mood']") if 'mood' in d else None, bool(d.get('fit', True)))


def read_hit(i: int, value: object) -> Hit:
    what = f"SCORE['hits'][{i}]"
    d = expect_dict(value, what)
    _check_keys(d, {'at', 'type', 'sound', 'notes', 'octave', 'beats', 'seconds', 'gain', 'mood'}, what)
    kind = expect_str(d.get('type'), f"{what}['type']")
    if kind not in HIT_KINDS:
        raise SchemaError(f"{what}['type'] must be one of {', '.join(HIT_KINDS)}, not {kind!r}")
    raw_at = d.get('at')
    if raw_at is None:
        raise SchemaError(f"{what} has no 'at'")
    ats = tuple(_anchor(a, f"{what}['at']") for a in (expect_list(raw_at, what) if isinstance(raw_at, (list, tuple))
                                                       else [raw_at]))
    snd = sounds.lookup(expect_str(d['sound'], f"{what}['sound']"), what) if 'sound' in d else None
    if kind == 'stab' and snd is None:
        raise SchemaError(f"{what}: a stab needs a 'sound' (the instrument that plays the chord)")
    notes: list[int] = []
    for n in expect_list(d.get('notes', []), f"{what}['notes']"):
        num = note_number(expect_str(n, f"{what}['notes']"))
        if num is None:
            raise SchemaError(f"{what}['notes']: {n!r} is not a note name such as 'C5'")
        notes.append(num)
    return Hit(ats, kind, snd, tuple(notes), int(_num(d, 'octave', 4, what, 0, 8)) if 'octave' in d else None,
               _num(d, 'beats', 0, what, 0.25, 64) if 'beats' in d else None,
               _num(d, 'seconds', 0, what, 0.05, 30) if 'seconds' in d else None, _num(d, 'gain', 0.0, what, -40, 12),
               _mood(d['mood'], f"{what}['mood']") if 'mood' in d else None)


def read_score(value: object) -> Score:
    d = expect_dict(value, 'SCORE')
    _check_keys(d, {'channel', 'mood', 'key', 'bpm', 'meter', 'seed', 'swing', 'humanize', 'motif', 'instruments',
                    'sections', 'hits', 'duck', 'room', 'loop'}, 'SCORE')
    for k in ('channel', 'mood', 'key', 'bpm', 'instruments', 'sections'):
        if k not in d:
            raise SchemaError(f"SCORE has no {k!r} (README, Written scores)")
    key = parse_key(expect_str(d['key'], "SCORE['key']"), "SCORE['key']")
    motif = parse_bars(expect_str(d['motif'], "SCORE['motif']"), False, "SCORE['motif']") if 'motif' in d else ()
    inst_raw = expect_dict(d['instruments'], "SCORE['instruments']")
    instruments = {k: read_instrument(k, v, f"SCORE['instruments'][{k!r}]") for k, v in inst_raw.items()}
    sections = tuple(read_section(i, v, key, instruments, motif)
                     for i, v in enumerate(expect_list(d['sections'], "SCORE['sections']")))
    if not sections:
        raise SchemaError("SCORE['sections'] is empty")
    room = expect_str(d.get('room', 'room'), "SCORE['room']")
    if room not in ROOMS:
        raise SchemaError(f"SCORE['room'] must be one of {', '.join(ROOMS)}, not {room!r}")
    loop = d.get('loop')
    if loop is not None and not isinstance(loop, bool):
        raise SchemaError("SCORE['loop'] must be True or False")
    channel = score_facts.channel_slug(expect_str(d['channel'], "SCORE['channel']"))
    return Score(channel, _mood(d['mood'], "SCORE['mood']"), key,
                 _num(d, 'bpm', 100, 'SCORE', 30, 220), int(_num(d, 'meter', 4, 'SCORE', 2, 12)),
                 int(_num(d, 'seed', 1, 'SCORE', 0, 2 ** 31)), _num(d, 'swing', 0.0, 'SCORE', 0, 0.5),
                 _num(d, 'humanize', 1.0, 'SCORE', 0, 2), motif, instruments, sections,
                 tuple(read_hit(i, v) for i, v in enumerate(expect_list(d.get('hits', []), "SCORE['hits']"))),
                 _num(d, 'duck', 4.0, 'SCORE', 0, 24), room, loop)


# ---------- timing -----------------------------------------------------------------------------------------------

def anchor_time(timeline: Timeline, at: str | float, what: str) -> float:
    """A cue (any [[cue]], line id or '<line>.end'), a scene id, a chapter name, or seconds."""
    if isinstance(at, float):
        return at
    if at in timeline['cues']:
        return timeline['cues'][at]
    for s in timeline['scenes']:
        if s['id'] == at:
            return s['start']
    for s in timeline['scenes']:
        if s['chapter'] == at:
            return s['start']
    if at == 'end':
        return timeline['duration']
    raise SchemaError(f'{what}: {at!r} is not a cue, scene id or chapter of this timeline')


def anchor_times(timeline: Timeline, at: str | float, what: str) -> list[float]:
    """Every time an anchor names: 'scenes' is each scene change after the first, 'chapters' each new chapter."""
    if at == 'scenes':
        return [s['start'] for s in timeline['scenes'][1:]]
    if at == 'chapters':
        scenes = timeline['scenes']
        return [s['start'] for prev, s in zip(scenes, scenes[1:]) if s['chapter'] and s['chapter'] != prev['chapter']]
    return [anchor_time(timeline, at, what)]


@dataclass(frozen=True)
class PlacedSection:
    section: Section
    start: float
    end: float
    bpm: float  # after fitting
    fit: str  # 'bars', 'beats' or 'none'

    @property
    def beat(self) -> float:
        return 60 / self.bpm


def fit_tempo(seconds: float, bpm: float, meter: int) -> tuple[float, str]:
    """The tempo nearest bpm at which seconds is a whole number of bars, else of beats, within FIT_LIMIT."""
    for unit, beats_per in (('bars', meter), ('beats', 1)):
        n = max(1, round(seconds * bpm / (60 * beats_per)))
        fitted = n * 60 * beats_per / seconds
        if abs(fitted / bpm - 1) <= FIT_LIMIT:
            return fitted, unit
    return bpm, 'none'


def place_sections(sc: Score, timeline: Timeline, loop: bool) -> list[PlacedSection]:
    duration = timeline['duration']
    starts = [anchor_time(timeline, s.at, f"SCORE['sections'][{i}]['at']") for i, s in enumerate(sc.sections)]
    order = sorted(range(len(starts)), key=lambda i: starts[i])
    out: list[PlacedSection] = []
    for j, i in enumerate(order):
        t0 = starts[i]
        t1 = starts[order[j + 1]] if j + 1 < len(order) else duration
        if t1 - t0 < 0.05:
            if t0 >= duration - 0.05:
                continue
            raise SchemaError(f"SCORE['sections'][{i}] starts at {t0:.2f} s, with no time before the next section")
        s = sc.sections[i]
        bpm = s.bpm or sc.bpm
        last = j + 1 == len(order)
        if s.fit and (not last or loop):
            bpm, how = fit_tempo(t1 - t0, bpm, sc.meter)
        else:
            how = 'none'
        out.append(PlacedSection(s, t0, t1, bpm, how))
    return out


def speech_spans(timeline: Timeline) -> list[tuple[float, float]]:
    """When the narrator speaks: the word times, joined across gaps shorter than SPEECH_JOIN."""
    spans: list[tuple[float, float]] = []
    for w in sorted(timeline['words'], key=lambda w: w['start']):
        if spans and w['start'] - spans[-1][1] < SPEECH_JOIN:
            spans[-1] = (spans[-1][0], max(spans[-1][1], w['end']))
        else:
            spans.append((w['start'], w['end']))
    return spans


def in_speech(spans: list[tuple[float, float]], t0: float, t1: float) -> bool:
    return any(a - 0.1 < t1 and t0 < b for a, b in spans)


DUCK_RATE = 1000  # the duck curve's control rate, Hz


def duck_curve(spans: list[tuple[float, float]], seconds: float, depth_db: float) -> Signal:
    """The ducking gain at DUCK_RATE: depth_db lower while the narrator speaks, ramping down over DUCK_ATTACK before
    each span and back up over DUCK_RELEASE after it."""
    n = int(np.ceil(seconds * DUCK_RATE)) + 1
    speaking = np.zeros(n)
    for a, b in spans:
        speaking[max(0, int(a * DUCK_RATE)):min(n, int(np.ceil(b * DUCK_RATE)))] = 1.0
    att, rel = max(1, int(DUCK_ATTACK * DUCK_RATE)), max(1, int(DUCK_RELEASE * DUCK_RATE))
    # lead[i] is the share of the next att samples that are speech, trail[i] of the last rel samples
    lead = np.convolve(np.concatenate([speaking[att:], np.zeros(att)]), np.ones(att) / att, mode='full')[:n]
    trail = np.convolve(speaking, np.ones(rel) / rel, mode='full')[:n]
    amount = np.clip(np.maximum(np.maximum(lead, trail), speaking), 0, 1)
    curve: Signal = 10 ** (-depth_db * amount / 20)
    return curve


def apply_curve(out: Signal, curve: Signal) -> None:
    """Multiply out by a DUCK_RATE gain curve, in place, block by block (a ten-minute score is 28 million samples)."""
    block = 1 << 20
    grid = np.arange(len(curve), dtype=np.float64)
    for s in range(0, len(out), block):
        e = min(len(out), s + block)
        out[s:e] *= np.interp(np.arange(s, e) / SR * DUCK_RATE, grid, curve)[:, None]


# ---------- events -----------------------------------------------------------------------------------------------

@dataclass(frozen=True)
class NoteEvent:
    time: float
    dur: float
    key: int
    vel: float
    instrument: str
    gain_db: float  # the instrument's, the part's and the section's together


def chord_tone(chord: Chord, key: Key, n: int) -> int:
    """Semitones above the chord root of chord tone n (1, 3, 5, 7, 8, 9); a tone the chord lacks is the key's."""
    shape = chord.shape

    def find(options: tuple[int, ...], fallback: tuple[int, ...]) -> int:
        for iv in shape:
            if iv % 12 in options or iv in options:
                return iv
        for iv in fallback:  # the scale's own tone above this root
            if (chord.root + iv - key.tonic) % 12 in key.scale:
                return iv
        return fallback[0]

    if n == 1:
        return 0
    if n == 8:
        return 12
    if n == 3:
        return find((3, 4, 2, 5), (4, 3))
    if n == 5:
        return find((7, 6, 8), (7, 6))
    if n == 7:
        return find((10, 11, 9), (10, 11))
    return 12 + find((14, 13, 15, 2, 1), (2, 1)) % 12  # 9


def resolve(ref: PitchRef, chord: Chord | None, key: Key, octave: int) -> list[int]:
    base = 12 * (octave + 1)
    if ref.kind == 'note':
        return [ref.value]
    if ref.kind == 'scale':
        return [base + key.tonic + key.scale[ref.value - 1] + ref.accidental + 12 * ref.shift]
    if chord is None:
        return []
    root = base + chord.root
    if ref.kind == 'all':
        return [root + iv + 12 * ref.shift for iv in chord.shape]
    return [root + chord_tone(chord, key, ref.value) + 12 * ref.shift]


def section_events(sc: Score, ps: PlacedSection, rng: np.random.Generator) -> list[NoteEvent]:
    s = ps.section
    bar_len = sc.meter * ps.beat
    n_bars = max(1, int(np.ceil((ps.end - ps.start) / bar_len - 1e-6)))
    out: list[NoteEvent] = []
    for part in s.parts:
        inst = sc.instruments[part.instrument]
        gain_db = inst.gain_db + part.gain_db + s.gain_db
        octave = part.octave if part.octave is not None else inst.octave
        for lane, bars in part.lanes.items():
            for b in range(n_bars):
                use_fill = part.fill is not None and n_bars >= 2 and b == n_bars - 1
                bar = (part.fill or {}).get(lane, bars)[b % len(bars)] if use_fill else bars[b % len(bars)]
                chord = s.chords[(b // s.chord_bars) % len(s.chords)]
                bar_t = ps.start + b * bar_len
                step = bar_len / len(bar)
                per_beat = len(bar) / sc.meter
                for k, st in enumerate(bar):
                    if st.rest:
                        continue
                    t = bar_t + k * step
                    if k % 2 == 1 and per_beat in (2.0, 4.0):
                        t += sc.swing * step
                    if t >= ps.end - 1e-6:
                        break
                    dur = part.length * ps.beat if part.length else (1 + st.ties) * step * LEGATO
                    jitter = 0.0 if (b == 0 and k == 0) else float(np.clip(rng.normal(0, 0.004), -0.008, 0.008))
                    vel = min(1.0, part.vel * st.vel * (1 + float(rng.uniform(-0.05, 0.05)) * sc.humanize))
                    if inst.sound.drums:
                        keys = [int(lane) if lane.isdigit() else sounds.DRUM_KEYS[lane]]
                        dur = 0.25
                    else:
                        keys = [m + part.transpose for p in st.pitches for m in resolve(p, chord, sc.key, octave)]
                    for m in keys:
                        if 0 <= m <= 127:
                            out.append(NoteEvent(max(0.0, t + jitter * sc.humanize), dur, m, vel, part.instrument, gain_db))
    return out


# ---------- hits -------------------------------------------------------------------------------------------------

def impact(rng: np.random.Generator) -> Signal:
    """A low boom (a sine falling from 90 to 38 Hz) under a short, dark noise burst."""
    n = int(2.2 * SR)
    t = np.arange(n) / SR
    f = 38 + 52 * np.exp(-t / 0.09)
    boom = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t / 0.55) * np.minimum(1, t / 0.002)
    noise = rng.standard_normal(n) * np.exp(-t / 0.06)
    dark = np.convolve(noise, np.ones(24) / 24, mode='same')
    return sounds.to_stereo(0.9 * boom + 0.5 * dark)


def riser(seconds: float, rng: np.random.Generator) -> Signal:
    """Noise and a tone that rise together over seconds, loudest at the very end (the cue)."""
    n = max(1, int(seconds * SR))
    t = np.arange(n) / SR
    x = t / max(seconds, 1e-3)
    f = 180 * 2 ** (2.5 * x)
    tone = np.sin(2 * np.pi * np.cumsum(f) / SR) * 0.35
    noise = rng.standard_normal(n)
    k = np.maximum(2, (40 * (1 - x) + 3).astype(int))  # the noise opens up as it rises
    csum = np.cumsum(np.concatenate([[0.0], noise]))
    idx = np.arange(n)
    lo = np.maximum(0, idx + 1 - k)  # a moving average over the last k samples, k shrinking as it rises
    shaped = (csum[idx + 1] - csum[lo]) / (idx + 1 - lo)
    sig = (tone + 0.8 * shaped / (np.std(shaped) + 1e-9) * 0.3) * x ** 2.2
    return sounds.to_stereo(sig)


def section_at(placed: list[PlacedSection], t: float) -> PlacedSection:
    return next((p for p in reversed(placed) if p.start <= t + 1e-6), placed[0])


def chord_at(placed: list[PlacedSection], t: float, meter: int) -> tuple[Chord | None, PlacedSection]:
    """The chord sounding at t, and its section."""
    ps = section_at(placed, t)
    bar = int(max(0.0, t - ps.start) // (meter * ps.beat))
    s = ps.section
    return s.chords[(bar // s.chord_bars) % len(s.chords)], ps


@dataclass
class Rendered:
    audio: Signal
    placed: list[PlacedSection]
    events: int
    hits: list[tuple[float, str]]  # (time, kind) of every hit placed
    drops: list[tuple[float, float]]
    loop: bool
    warnings: list[str] = field(default_factory=list)


def hit_signal(h: Hit, t: float, placed: list[PlacedSection], meter: int, rng: np.random.Generator,
               what: str) -> tuple[float, Signal] | None:
    """A hit's sound and the time it starts, so that a stab or impact begins on the cue, a riser ends on it and a
    swell peaks on it. None for a drop, which silences instead."""
    chord, ps = chord_at(placed, t, meter)
    length = h.seconds if h.seconds is not None else (h.beats if h.beats is not None else 2.0) * ps.beat
    if h.kind == 'drop':
        return None
    if h.kind == 'impact':
        return t, impact(rng)
    if h.kind == 'riser':
        return t - length, riser(length, rng)
    if h.kind == 'swell':
        sig = sounds.play(h.sound or sounds.lookup('reverse cymbal', what), 60, 0.9, 4.0)
        return t - float(np.argmax(np.abs(sig).max(axis=1))) / SR, sig
    assert h.sound is not None  # read_hit requires a stab's sound
    octave = h.octave if h.octave is not None else h.sound.octave
    keys = list(h.notes) or ([12 * (octave + 1) + chord.root + iv for iv in chord.shape] if chord else [])
    parts = [sounds.play(h.sound, m, 0.95, 0.6) for m in keys]
    if not parts:
        return None
    sig = np.zeros((max(len(x) for x in parts), 2))
    for x in parts:
        sig[:len(x)] += x
    return t, sig


# How loud each hit is against the music around it: its loudest 0.4 s, in dB over the music's level
HIT_LEVEL: dict[HitKind, float] = {'impact': 5.0, 'stab': 2.0, 'riser': 3.0, 'swell': 3.0, 'drop': 0.0}
WINDOW = int(0.4 * SR)


def loudest_rms(sig: Signal) -> float:
    """The highest RMS of sig over WINDOW-sample frames."""
    mono = sig.mean(axis=1) if sig.ndim == 2 else sig
    n = max(1, len(mono) // WINDOW)
    frames = np.resize(mono, n * WINDOW).reshape(n, WINDOW) if len(mono) >= WINDOW else mono[None, :]
    return float(np.sqrt((frames ** 2).mean(axis=1)).max())


def music_level(out: Signal) -> float:
    """The music's RMS over the frames where it plays (above -60 dB of its loudest), so rests do not count."""
    mono = out.mean(axis=1)
    n = len(mono) // WINDOW
    if n == 0:
        return 0.0
    rms = np.sqrt((mono[: n * WINDOW].reshape(n, WINDOW) ** 2).mean(axis=1))
    active = rms[rms > rms.max() * 1e-3]
    return float(np.sqrt((active ** 2).mean())) if len(active) else 0.0


CREST_DB = 14.0  # peaks are held to this many dB over the music's loud level (its 95th-percentile 0.4 s RMS)


def limit_peaks(out: Signal, crest_db: float = CREST_DB) -> None:
    """Pull single transients (a rimshot, a stacked chord) down to crest_db over the music's loud level, in place,
    so the loudness finish.py sets is not held down by a few peaks. 5 ms blocks, 10 ms look-ahead, 20 ms release."""
    mono = out.mean(axis=1)
    n = len(mono) // WINDOW
    if n == 0:
        return
    rms = np.sqrt((mono[: n * WINDOW].reshape(n, WINDOW) ** 2).mean(axis=1))
    rms = rms[rms > rms.max() * 1e-3]
    ceiling = float(np.percentile(rms, 95)) * 10 ** (crest_db / 20)
    blk = int(0.005 * SR)
    nb = int(np.ceil(len(out) / blk))
    peaks = np.abs(np.resize(out, (nb * blk, 2))).max(axis=1).reshape(nb, blk).max(axis=1)
    gain = np.minimum(1.0, ceiling / (peaks + 1e-12))
    ahead = np.minimum(gain, np.minimum(np.roll(gain, -1), np.roll(gain, -2)))  # start pulling down before the peak
    smooth = np.convolve(ahead, np.ones(4) / 4, mode='same')
    curve = np.minimum(ahead, smooth)
    for s in range(0, len(out), 1 << 20):
        e = min(len(out), s + (1 << 20))
        out[s:e] *= np.interp(np.arange(s, e) / blk, np.arange(nb) + 0.5, curve)[:, None]


def add_at(buf: Signal, sig: Signal, start: float) -> None:
    i = int(round(start * SR))
    if i < 0:
        sig, i = sig[-i:], 0
    k = min(len(sig), len(buf) - i)
    if k > 0:
        buf[i:i + k] += sig[:k]


# ---------- rendering --------------------------------------------------------------------------------------------

def render(sc: Score, timeline: Timeline) -> Rendered:
    """The score as stereo audio, exactly the timeline's length, peak at 0.8 (finish.py sets its loudness)."""
    duration = timeline['duration']
    loop = sc.loop if sc.loop is not None else formats.from_timeline(timeline).profile.loop
    placed = place_sections(sc, timeline, loop)
    rng = np.random.default_rng(sc.seed)
    events = [e for ps in placed for e in section_events(sc, ps, rng)]
    spans = speech_spans(timeline) if timeline.get('voice', True) else []
    n = int(duration * SR)
    pad = int(8 * SR)  # releases and reverb ring past the end; with loop they wrap onto the start
    ducked = np.zeros((n + pad, 2))
    full = np.zeros((n + pad, 2)) if any(i.voice == 'full' for i in sc.instruments.values()) else None
    for e in events:
        inst = sc.instruments[e.instrument]
        if inst.voice == 'gaps' and in_speech(spans, e.time, e.time + min(e.dur, 0.5)):
            continue
        sig = sounds.play(inst.sound, e.key, e.vel, e.dur)
        a = (inst.pan + 1) * np.pi / 4
        gain = 10 ** (e.gain_db / 20) * np.sqrt(2) * np.array([np.cos(a), np.sin(a)])
        add_at(full if inst.voice == 'full' and full is not None else ducked, sig * gain, e.time)
    seconds_, mix = ROOMS[sc.room]
    out = music.reverb(ducked, seconds=seconds_, mix=mix, seed=sc.seed % 1000)
    del ducked
    if spans and sc.duck_db > 0:
        apply_curve(out, duck_curve(spans, len(out) / SR, sc.duck_db))
    if full is not None:
        out += music.reverb(full, seconds=seconds_, mix=mix, seed=sc.seed % 1000 + 1)
        del full
    # Drops silence the music; the other hits go on top afterwards, so a hit on a drop's cue still sounds. Each hit
    # gets its own short room, rendered on its own segment.
    hits: list[tuple[float, str]] = []
    drops: list[tuple[float, float]] = []
    segments: list[tuple[float, Signal, float]] = []  # (start, sound, dB over the music)
    for i, h in enumerate(sc.hits):
        what = f"SCORE['hits'][{i}]"
        for anchor in h.at:
            for t in anchor_times(timeline, anchor, f"{what}['at']"):
                hits.append((t, h.kind))
                if h.kind == 'drop':
                    ps = section_at(placed, t)
                    drops.append((t, h.seconds if h.seconds is not None else (h.beats or 2.0) * ps.beat))
                    continue
                placed_hit = hit_signal(h, t, placed, sc.meter, rng, what)
                if placed_hit is not None:
                    start, sig = placed_hit
                    padded = np.concatenate([sig, np.zeros((int(1.0 * SR), 2))])
                    wet = music.reverb(padded, seconds=0.9, mix=0.15, seed=sc.seed % 1000 + 2)
                    segments.append((start, wet, HIT_LEVEL[h.kind] + h.gain_db))
    for t, d in drops:
        score.apply_stops(out, [(t - 0.12, d)])  # apply_stops starts 0.12 s after its cue; a drop starts on it
    ref = music_level(out) or 0.1  # a score of hits alone sets them against a nominal level
    for start, sig, over_db in segments:
        add_at(out, sig * (ref * 10 ** (over_db / 20) / (loudest_rms(sig) + 1e-12)), start)
    limit_peaks(out)
    out = score.fit_length(out, n, loop)
    if not loop and n:
        fade_in, fade_out = min(n, int(0.01 * SR)), min(n, int(3.0 * SR))
        out[:fade_in] *= np.linspace(0, 1, fade_in)[:, None]
        out[n - fade_out:] *= np.linspace(1, 0, fade_out)[:, None] ** 1.5
    peak = float(np.max(np.abs(out))) if out.size else 0.0
    if peak > 0:
        out *= 0.8 / peak
    return Rendered(out, placed, len(events), hits, drops, loop)


# ---------- files ------------------------------------------------------------------------------------------------

def beat_grid(placed: list[PlacedSection], meter: int) -> dict[str, object]:
    beats: list[float] = []
    bars: list[float] = []
    for ps in placed:
        k = 0
        while ps.start + k * ps.beat < ps.end - 1e-6:
            t = round(ps.start + k * ps.beat, 3)
            beats.append(t)
            if k % meter == 0:
                bars.append(t)
            k += 1
    return {'bpm': round(placed[0].bpm, 3) if placed else 0.0, 'beats': beats, 'bars': bars,
            'sections': [{'name': p.section.name, 'start': round(p.start, 3), 'end': round(p.end, 3),
                          'bpm': round(p.bpm, 3), 'fit': p.fit} for p in placed]}


def load_score(project: Path) -> Score | None:
    raw: object = getattr(load_module(project / 'script.py'), 'SCORE', None)
    return None if raw is None else read_score(raw)


def plan_lines(r: Rendered) -> list[str]:
    out = []
    for ps in r.placed:
        moved = f'fitted to whole {ps.fit}' if ps.fit != 'none' else 'not fitted'
        out.append(f'  {ps.section.name}: {ps.start:.2f} to {ps.end:.2f} s at {ps.bpm:.2f} BPM ({moved})')
    for t, kind in sorted(r.hits):
        out.append(f'  {kind} at {t:.2f} s')
    return out


def build(project: Path, check_only: bool = False) -> int:
    """Render (or, with check_only, check) the project's SCORE. Returns the number of warnings."""
    channels.use(project)  # the team's channel.json sits next to the project
    sc = load_score(project)
    if sc is None:
        raise SchemaError(f'{project}/script.py has no SCORE')
    timeline = read_timeline(project / 'build/timeline.json')
    name = str(getattr(load_module(project / 'script.py'), 'NAME', project.name))
    fp = score_facts.fingerprint(sc)
    warnings = score_facts.mood_warnings(sc) + score_facts.diversity_warnings(sc.channel, name, fp)
    if check_only:
        loop = sc.loop if sc.loop is not None else formats.from_timeline(timeline).profile.loop
        placed = place_sections(sc, timeline, loop)
        print(f"score: {sc.channel}, {sc.mood}, {sc.key.name}, {sc.bpm:g} BPM in {sc.meter}, {len(placed)} sections")
        for ps in placed:
            moved = f'fitted to whole {ps.fit}' if ps.fit != 'none' else 'not fitted'
            print(f'  {ps.section.name}: {ps.start:.2f} to {ps.end:.2f} s at {ps.bpm:.2f} BPM ({moved})')
        for w in warnings:
            print(f'warning: {w}', file=sys.stderr)
        return len(warnings)
    r = render(sc, timeline)
    r.warnings = warnings
    score.write_wav(project / 'build/music.wav', r.audio)
    (project / 'build/beats.json').write_text(json.dumps(beat_grid(r.placed, sc.meter)))
    (project / 'build/music.json').write_text(json.dumps({
        'kind': 'score', 'channel': sc.channel, 'mood': sc.mood, 'name': name, 'fingerprint': fp,
        'loop': r.loop, 'sections': beat_grid(r.placed, sc.meter)['sections'],
        'hits': [{'time': round(t, 3), 'type': k} for t, k in sorted(r.hits)], 'warnings': warnings}, indent=1))
    score_facts.record(sc.channel, name, fp)
    print(f"music: score, {sc.mood}, {sc.key.name}, {len(r.placed)} sections, {r.events} notes, {len(r.hits)} hits, "
          f"{'looping' if r.loop else 'fades out'}")
    for line in plan_lines(r):
        print(line)
    for w in warnings:
        print(f'warning: {w}', file=sys.stderr)
    return len(warnings)


def list_sounds() -> None:
    path = sounds.soundfont_path()
    print(f"SoundFont: {path if path and path.is_file() else 'not found (sampled sounds unavailable)'}")
    for s in sorted(sounds.sounds().values(), key=lambda s: (s.family, s.name)):
        src = 'sampled' if isinstance(s.source, sounds.Sampled) else 'synth'
        lanes = ' (drum lanes: see README)' if s.drums else ''
        print(f"  {s.name:18} {s.family:8} {src:7} octave {s.octave}  {', '.join(sorted(s.moods))}{lanes}")


def main() -> None:
    args = sys.argv[1:]
    if args == ['--sounds']:
        list_sounds()
        return
    if len(args) not in (1, 2) or (len(args) == 2 and args[1] != '--check'):
        raise SystemExit('usage: python3 engine/compose.py <project-dir> [--check] | --sounds')
    n = build(Path(args[0]).resolve(), check_only=len(args) == 2)
    if len(args) == 2 and n:
        raise SystemExit(1)


if __name__ == '__main__':
    main()
