"""The instruments a written score can use: sampled ones from a SoundFont and synthesized ones from the engine.

Sampled sounds come from GeneralUser GS (a General MIDI SoundFont, free for commercial music; README, Written
scores) played by engine/sf2.py. The file is found at $MUSIC_SOUNDFONT, else in soundfonts/ of the sound-effect
library ($SFX_LIBRARY, or /opt/sfx-library in a runner). Synthesized sounds need no file.

Every sound lists the moods it suits, so the mood guard (score_facts.py) can say when a score's instruments do not
fit its channel. `python3 engine/compose.py --sounds` prints this table.
"""

import os
from collections.abc import Callable
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

import numpy as np
import numpy.typing as npt

import sf2
from schema import SchemaError

type Signal = npt.NDArray[np.float64]

SR = 48000
FONT_NAME = 'GeneralUser-GS.sf2'


class SoundError(SchemaError):
    """A score names a sound that does not exist, or needs the SoundFont where there is none."""


@dataclass(frozen=True)
class Sampled:
    bank: int
    program: int


@dataclass(frozen=True)
class Synth:
    play: Callable[[float, float, float], Signal]  # (Hz, velocity 0..1, seconds held) -> mono or stereo


@dataclass(frozen=True)
class Sound:
    name: str
    source: Sampled | Synth
    family: str  # keys, mallets, plucked, strings, winds, brass, voices, pads, drums, fx
    octave: int  # the octave chord tones sit in by default (C4 is middle C)
    moods: frozenset[str]
    drums: bool = False


# Moods a score, section or hit may name. The channel's `music` moods (engine/channels.py) say which fit it.
MOODS = frozenset({'playful', 'curious', 'inventive', 'workshop', 'bright', 'warm', 'triumphant', 'dramatic', 'calm',
                   'eerie', 'tense', 'dread', 'mysterious', 'melancholy', 'urgent'})
LIGHT = frozenset({'playful', 'curious', 'inventive', 'workshop', 'bright', 'warm', 'triumphant', 'calm'})
DARK = frozenset({'eerie', 'tense', 'dread', 'mysterious', 'melancholy'})
ANY = LIGHT | DARK | {'dramatic', 'urgent'}


def _m(*moods: str) -> frozenset[str]:
    return frozenset(moods)


def _sampled(name: str, program: int, family: str, octave: int, moods: frozenset[str], bank: int = 0,
             drums: bool = False) -> Sound:
    return Sound(name, Sampled(bank, program), family, octave, moods, drums)


SAMPLED = [
    _sampled('piano', 0, 'keys', 4, ANY),
    _sampled('bright piano', 1, 'keys', 4, LIGHT | {'dramatic'}),
    _sampled('electric piano', 4, 'keys', 4, LIGHT | _m('mysterious', 'melancholy')),
    _sampled('fm piano', 5, 'keys', 4, LIGHT),
    _sampled('harpsichord', 6, 'keys', 4, _m('playful', 'curious', 'inventive', 'workshop', 'mysterious')),
    _sampled('clavinet', 7, 'keys', 4, _m('playful', 'inventive', 'workshop', 'bright', 'urgent')),
    _sampled('celesta', 8, 'mallets', 5, _m('playful', 'curious', 'bright', 'eerie', 'mysterious')),
    _sampled('glockenspiel', 9, 'mallets', 5, _m('playful', 'curious', 'bright', 'inventive', 'workshop', 'eerie')),
    _sampled('music box', 10, 'mallets', 5, _m('playful', 'curious', 'eerie', 'mysterious', 'melancholy')),
    _sampled('vibraphone', 11, 'mallets', 4, _m('curious', 'warm', 'calm', 'mysterious', 'melancholy')),
    _sampled('marimba', 12, 'mallets', 4, _m('playful', 'curious', 'inventive', 'workshop', 'bright', 'warm')),
    _sampled('xylophone', 13, 'mallets', 5, _m('playful', 'curious', 'inventive', 'workshop', 'bright')),
    _sampled('tubular bells', 14, 'mallets', 4, _m('dramatic', 'eerie', 'dread', 'triumphant', 'mysterious')),
    _sampled('dulcimer', 15, 'plucked', 4, _m('curious', 'warm', 'mysterious')),
    _sampled('organ', 16, 'keys', 4, _m('playful', 'warm', 'mysterious')),
    _sampled('pipe organ', 19, 'keys', 3, _m('dramatic', 'dread', 'eerie')),
    _sampled('reed organ', 20, 'keys', 4, _m('warm', 'melancholy', 'eerie')),
    _sampled('accordion', 21, 'keys', 4, _m('playful', 'warm', 'curious', 'melancholy')),
    _sampled('harmonica', 22, 'winds', 4, _m('playful', 'warm', 'melancholy')),
    _sampled('nylon guitar', 24, 'plucked', 3, _m('warm', 'curious', 'calm', 'melancholy')),
    _sampled('steel guitar', 25, 'plucked', 3, _m('warm', 'bright', 'playful', 'calm')),
    _sampled('muted guitar', 28, 'plucked', 3, _m('playful', 'inventive', 'workshop', 'curious', 'urgent')),
    _sampled('acoustic bass', 32, 'strings', 2, ANY),
    _sampled('finger bass', 33, 'strings', 2, LIGHT | {'urgent'}),
    _sampled('fretless bass', 35, 'strings', 2, _m('warm', 'calm', 'mysterious', 'melancholy')),
    _sampled('violin', 40, 'strings', 5, ANY),
    _sampled('viola', 41, 'strings', 4, ANY),
    _sampled('cello', 42, 'strings', 3, ANY),
    _sampled('double bass', 43, 'strings', 2, ANY),
    _sampled('tremolo strings', 44, 'strings', 4, _m('tense', 'dread', 'eerie', 'dramatic', 'urgent')),
    _sampled('pizzicato', 45, 'strings', 3, _m('playful', 'curious', 'inventive', 'workshop', 'tense', 'mysterious')),
    _sampled('harp', 46, 'plucked', 4, _m('curious', 'calm', 'warm', 'bright', 'mysterious', 'eerie')),
    _sampled('timpani', 47, 'drums', 2, _m('dramatic', 'tense', 'dread', 'triumphant', 'urgent')),
    _sampled('strings', 48, 'strings', 4, ANY),
    _sampled('slow strings', 49, 'strings', 4, _m('calm', 'warm', 'melancholy', 'eerie', 'dread', 'mysterious')),
    _sampled('choir', 52, 'voices', 4, _m('dramatic', 'eerie', 'dread', 'triumphant', 'mysterious')),
    _sampled('oohs', 53, 'voices', 4, _m('calm', 'warm', 'eerie', 'mysterious', 'melancholy')),
    _sampled('orchestra hit', 55, 'fx', 4, _m('dramatic', 'urgent', 'triumphant')),
    _sampled('trumpet', 56, 'brass', 4, _m('bright', 'triumphant', 'playful', 'dramatic')),
    _sampled('trombone', 57, 'brass', 3, _m('playful', 'dramatic', 'triumphant')),
    _sampled('tuba', 58, 'brass', 2, _m('playful', 'workshop', 'dramatic')),
    _sampled('muted trumpet', 59, 'brass', 4, _m('playful', 'curious', 'mysterious')),
    _sampled('french horn', 60, 'brass', 3, _m('warm', 'triumphant', 'dramatic', 'mysterious', 'melancholy')),
    _sampled('brass', 61, 'brass', 3, _m('triumphant', 'dramatic', 'bright')),
    _sampled('oboe', 68, 'winds', 4, _m('curious', 'playful', 'melancholy', 'mysterious')),
    _sampled('english horn', 69, 'winds', 4, _m('melancholy', 'mysterious', 'eerie', 'calm')),
    _sampled('bassoon', 70, 'winds', 3, _m('playful', 'curious', 'inventive', 'workshop', 'mysterious')),
    _sampled('clarinet', 71, 'winds', 4, _m('playful', 'curious', 'inventive', 'workshop', 'warm', 'mysterious')),
    _sampled('piccolo', 72, 'winds', 5, _m('playful', 'bright')),
    _sampled('flute', 73, 'winds', 5, ANY),
    _sampled('recorder', 74, 'winds', 5, _m('playful', 'curious', 'calm')),
    _sampled('pan flute', 75, 'winds', 5, _m('calm', 'mysterious', 'eerie')),
    _sampled('bottle', 76, 'winds', 5, _m('playful', 'curious', 'eerie')),
    _sampled('whistle', 78, 'winds', 5, _m('playful', 'bright')),
    _sampled('ocarina', 79, 'winds', 5, _m('playful', 'curious', 'calm', 'mysterious')),
    _sampled('square lead', 80, 'synth', 4, _m('playful', 'inventive', 'bright')),
    _sampled('calliope', 82, 'synth', 5, _m('playful', 'eerie')),
    _sampled('warm pad', 89, 'pads', 4, _m('calm', 'warm', 'melancholy', 'mysterious')),
    _sampled('space voice', 91, 'pads', 4, _m('eerie', 'mysterious', 'dread')),
    _sampled('bowed glass', 92, 'pads', 4, _m('eerie', 'mysterious', 'dread', 'tense')),
    _sampled('halo pad', 94, 'pads', 4, _m('calm', 'eerie', 'mysterious', 'melancholy')),
    _sampled('sweep pad', 95, 'pads', 4, _m('eerie', 'tense', 'mysterious')),
    _sampled('atmosphere', 99, 'pads', 4, _m('eerie', 'mysterious', 'calm')),
    _sampled('goblin', 101, 'pads', 4, _m('eerie', 'dread')),
    _sampled('kalimba', 108, 'mallets', 5, _m('playful', 'curious', 'calm', 'warm', 'mysterious')),
    _sampled('banjo', 105, 'plucked', 4, _m('playful', 'workshop', 'bright')),
    _sampled('koto', 107, 'plucked', 4, _m('curious', 'mysterious', 'calm')),
    _sampled('fiddle', 110, 'strings', 5, _m('playful', 'warm', 'bright')),
    _sampled('steel drums', 114, 'mallets', 4, _m('playful', 'bright')),
    _sampled('wood block', 115, 'drums', 5, _m('playful', 'workshop', 'inventive', 'curious', 'tense')),
    _sampled('taiko', 116, 'drums', 2, _m('dramatic', 'urgent', 'tense', 'dread')),
    _sampled('reverse cymbal', 119, 'fx', 4, ANY),
    # drum kits: a part plays them by lane names (DRUM_KEYS)
    _sampled('drums', 0, 'drums', 3, ANY, bank=128, drums=True),
    _sampled('room kit', 8, 'drums', 3, ANY, bank=128, drums=True),
    _sampled('jazz kit', 32, 'drums', 3, ANY, bank=128, drums=True),
    _sampled('brush kit', 40, 'drums', 3, LIGHT | _m('mysterious', 'melancholy'), bank=128, drums=True),
    _sampled('orchestral kit', 48, 'drums', 3, ANY, bank=128, drums=True),
    _sampled('electronic kit', 24, 'drums', 3, _m('playful', 'inventive', 'urgent', 'tense'), bank=128, drums=True),
]

# General MIDI drum keys, by the lane names a drum part uses
DRUM_KEYS = {'kick': 36, 'rim': 37, 'snare': 38, 'clap': 39, 'snare2': 40, 'tom1': 41, 'hat': 42, 'tom2': 43,
             'pedal hat': 44, 'tom3': 45, 'open hat': 46, 'tom4': 47, 'tom5': 48, 'crash': 49, 'tom6': 50,
             'ride': 51, 'china': 52, 'bell': 53, 'tambourine': 54, 'splash': 55, 'cowbell': 56, 'crash2': 57,
             'vibraslap': 58, 'ride2': 59, 'bongo': 60, 'low bongo': 61, 'mute conga': 62, 'conga': 63,
             'low conga': 64, 'timbale': 65, 'low timbale': 66, 'agogo': 67, 'low agogo': 68, 'cabasa': 69,
             'maracas': 70, 'whistle': 71, 'guiro': 73, 'claves': 75, 'woodblock': 76, 'low woodblock': 77,
             'cuica': 78, 'triangle': 81, 'shaker': 82, 'sleigh bells': 83, 'chimes': 84, 'castanets': 85}


def _synth_sounds() -> list[Sound]:
    import score
    import styles

    def mono(f: Callable[[float, float, float], Signal]) -> Synth:
        return Synth(f)

    return [
        Sound('synth marimba', mono(lambda hz, v, d: score.marimba(hz, v)), 'mallets', 4,
              _m('playful', 'curious', 'inventive', 'workshop', 'bright')),
        Sound('synth pluck', mono(lambda hz, v, d: score.pluck(hz, v, max(0.3, d + 0.3), 0.3, int(hz))), 'plucked', 3,
              _m('playful', 'curious', 'workshop', 'tense')),
        Sound('synth glock', mono(lambda hz, v, d: score.glock(hz, v)), 'mallets', 5, _m('playful', 'bright', 'eerie')),
        Sound('synth nylon', mono(lambda hz, v, d: styles.nylon(hz, v, d + 0.5)), 'plucked', 4,
              _m('playful', 'warm', 'curious', 'calm')),
        Sound('synth epiano', mono(lambda hz, v, d: styles.epiano(hz, d, v)), 'keys', 4, _m('calm', 'warm', 'mysterious')),
        Sound('synth music box', mono(lambda hz, v, d: styles.tine(hz, v, 0.0, int(hz))), 'mallets', 5,
              _m('eerie', 'mysterious', 'melancholy')),
        Sound('synth strings', mono(lambda hz, v, d: styles.bowed(hz, d + 0.6) * v), 'strings', 3,
              _m('tense', 'dread', 'eerie', 'dramatic')),
        Sound('synth bass', mono(lambda hz, v, d: styles.round_bass(hz, d) * v), 'strings', 2, ANY),
        Sound('drone pad', mono(lambda hz, v, d: styles.soft_voice(hz, d + 2.0) * v), 'pads', 3,
              _m('eerie', 'dread', 'mysterious', 'calm')),
        Sound('bowed metal', mono(lambda hz, v, d: styles.bowed_metal(hz, max(d, 2.0) + 2.0) * v), 'fx', 4,
              _m('eerie', 'dread', 'tense')),
        Sound('synth woodblock', mono(lambda hz, v, d: styles.woodblock(hz) * v), 'drums', 5,
              _m('playful', 'workshop', 'inventive')),
    ]


@lru_cache(maxsize=1)
def sounds() -> dict[str, Sound]:
    return {s.name: s for s in [*SAMPLED, *_synth_sounds()]}


def soundfont_path() -> Path | None:
    env = os.environ.get('MUSIC_SOUNDFONT', '').strip()
    if env:
        return Path(env)
    for lib in (os.environ.get('SFX_LIBRARY', '').strip(), '/opt/sfx-library'):
        if lib and (Path(lib) / 'soundfonts' / FONT_NAME).is_file():
            return Path(lib) / 'soundfonts' / FONT_NAME
    return None


@lru_cache(maxsize=1)
def soundfont() -> sf2.SoundFont:
    path = soundfont_path()
    if path is None or not path.is_file():
        raise SoundError(f'no SoundFont for the sampled sounds: put {FONT_NAME} in $SFX_LIBRARY/soundfonts/ or set '
                         'MUSIC_SOUNDFONT (README, Written scores), or use only the synth sounds')
    return sf2.SoundFont(path)


def lookup(name: str, what: str) -> Sound:
    s = sounds().get(name)
    if s is None:
        raise SoundError(f"{what}: no sound {name!r}; `python3 engine/compose.py --sounds` lists them")
    return s


def to_stereo(x: Signal) -> Signal:
    if x.ndim == 2:
        return x
    out: Signal = np.stack([x, x], axis=1) * np.sqrt(0.5)
    return out


@lru_cache(maxsize=600)
def _sampled_note(bank: int, program: int, key: int, vel: int, dur_ms: int) -> npt.NDArray[np.float32]:
    font = soundfont()
    out: npt.NDArray[np.float32] = font.note(font.preset(bank, program), key, vel, dur_ms / 1000).astype(np.float32)
    return out


def play(sound: Sound, key: int, vel: float, dur: float) -> Signal:
    """One note of a sound, stereo: MIDI key, velocity 0..1, held for dur seconds (the release rings after)."""
    v = max(1, min(127, round(vel * 127)))
    if isinstance(sound.source, Sampled):
        # notes repeat in patterns, so equal notes (to the millisecond) are rendered once
        return _sampled_note(sound.source.bank, sound.source.program, key, v, max(1, round(dur * 1000))).astype(np.float64)
    hz = 440.0 * 2 ** ((key - 69) / 12)
    return to_stereo(sound.source.play(hz, v / 127, dur))
