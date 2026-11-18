"""Typed shapes of the files the engine's steps pass to each other, and the checks that read them.

script.py settings (read with getattr) and JSON files read from disk are checked here once, where they enter a
script, so the code after that can trust them. The JS renderer (render.js, stage.js) reads the same timeline.json,
so the writers keep exactly these keys. Standard library only, like voice.py.
"""

import importlib.util
import json
from collections.abc import Callable
from pathlib import Path
from types import ModuleType
from typing import Literal, NotRequired, TypedDict


class SchemaError(SystemExit):
    """A script.py setting or a JSON file does not have the expected shape. It exits with the message, like the
    scripts' other input errors."""


def load_module(path: Path) -> ModuleType:
    """Run a project's script.py and return it as a module."""
    spec = importlib.util.spec_from_file_location('script', path)
    if spec is None or spec.loader is None:
        raise SchemaError(f'cannot load {path} as a Python module')
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


# ---------- value checks: each returns the value unchanged, typed ----------

def expect_dict(value: object, what: str) -> dict[str, object]:
    if not isinstance(value, dict) or not all(isinstance(k, str) for k in value):
        raise SchemaError(f'{what} must be a dict with string keys, not {type(value).__name__}')
    return value


def expect_list(value: object, what: str) -> list[object]:
    # script.py often writes pairs and lines as tuples, so a tuple counts as a list here
    if isinstance(value, tuple):
        return list(value)
    if not isinstance(value, list):
        raise SchemaError(f'{what} must be a list, not {type(value).__name__}')
    return value


def expect_str(value: object, what: str) -> str:
    if not isinstance(value, str):
        raise SchemaError(f'{what} must be a string, not {type(value).__name__}')
    return value


def expect_number(value: object, what: str) -> float:
    if not isinstance(value, (int, float)):
        raise SchemaError(f'{what} must be a number, not {type(value).__name__}')
    return value


def expect_int(value: object, what: str) -> int:
    if not isinstance(value, int):
        raise SchemaError(f'{what} must be an integer, not {type(value).__name__}')
    return value


def expect_bool(value: object, what: str) -> bool:
    if not isinstance(value, bool):
        raise SchemaError(f'{what} must be true or false, not {type(value).__name__}')
    return value


def optional_number(value: object, what: str) -> float | None:
    return None if value is None else expect_number(value, what)


def to_float(value: object, what: str) -> float:
    """A setting the engine converts with float(), so a number or a numeric string."""
    if not isinstance(value, (int, float, str)):
        raise SchemaError(f'{what} must be a number, not {type(value).__name__}')
    try:
        return float(value)
    except ValueError:
        raise SchemaError(f'{what} must be a number, not {value!r}') from None


def to_int(value: object, what: str) -> int:
    """A setting the engine converts with int(), so a number or an integer string."""
    if not isinstance(value, (int, float, str)):
        raise SchemaError(f'{what} must be an integer, not {type(value).__name__}')
    try:
        return int(value)
    except ValueError:
        raise SchemaError(f'{what} must be an integer, not {value!r}') from None


def field[T](d: dict[str, object], key: str, check: Callable[[object, str], T], what: str) -> T:
    """d[key] checked by `check`; a missing key is an error."""
    if key not in d:
        raise SchemaError(f'{what} has no {key!r}')
    return check(d[key], f'{what}[{key!r}]')


def list_of[T](value: object, item: Callable[[object, str], T], what: str) -> list[T]:
    return [item(v, f'{what}[{i}]') for i, v in enumerate(expect_list(value, what))]


def str_list(value: object, what: str) -> list[str]:
    return list_of(value, expect_str, what)


def read_json(path: Path) -> object:
    data: object = json.loads(path.read_text())
    return data


# ---------- aspects.json ----------

class Aspect(TypedDict):
    tag: str
    width: int
    height: int
    suffix: str
    caption_chars: int
    portrait: bool  # taller than wide: scenes lay out for it (stage.js pick)
    # px of this frame that the platforms' controls cover on a phone, by edge (top, right, bottom, left); qc layout
    # flags text there. They belong to the frame shape, whatever the video's format.
    safe_margins: dict[str, float]


def read_aspect(value: object, what: str) -> Aspect:
    d = expect_dict(value, what)
    margins = field(d, 'safe_margins', expect_dict, what)
    return {'tag': field(d, 'tag', expect_str, what), 'width': field(d, 'width', expect_int, what),
            'height': field(d, 'height', expect_int, what), 'suffix': field(d, 'suffix', expect_str, what),
            'caption_chars': field(d, 'caption_chars', expect_int, what),
            'portrait': field(d, 'portrait', expect_bool, what),
            'safe_margins': {k: expect_number(v, f"{what}['safe_margins'][{k!r}]") for k, v in margins.items()}}


def load_aspects() -> dict[str, Aspect]:
    """engine/aspects.json: frame shape name (16:9, 9:16, 1:1) -> its size, caption width and file names."""
    path = Path(__file__).parent / 'aspects.json'
    return {k: read_aspect(v, f'{path.name}[{k!r}]') for k, v in expect_dict(read_json(path), path.name).items()}


# ---------- align.py output ----------

class HeardWord(TypedDict):
    """A word as the speech recognizer heard it."""
    w: str
    start: float
    end: float


class AlignedWord(TypedDict):
    """A script word with its character offset in the take's text and its times, from align.py or the TTS service."""
    w: str
    offset: int
    start: float
    end: float


class AlignResult(TypedDict):
    words: list[AlignedWord]
    extra: list[HeardWord]
    cut_after: float | None


def read_heard_word(value: object, what: str) -> HeardWord:
    d = expect_dict(value, what)
    return {'w': field(d, 'w', expect_str, what), 'start': field(d, 'start', expect_number, what),
            'end': field(d, 'end', expect_number, what)}


def read_aligned_word(value: object, what: str) -> AlignedWord:
    d = expect_dict(value, what)
    return {'w': field(d, 'w', expect_str, what), 'offset': field(d, 'offset', expect_int, what),
            'start': field(d, 'start', expect_number, what), 'end': field(d, 'end', expect_number, what)}


def read_align_result(text: str) -> AlignResult:
    d = expect_dict(json.loads(text), 'align.py output')
    return {'words': list_of(d.get('words'), read_aligned_word, "align.py output['words']"),
            'extra': list_of(d.get('extra', []), read_heard_word, "align.py output['extra']"),
            'cut_after': optional_number(d.get('cut_after'), "align.py output['cut_after']")}


# ---------- timeline.json (voice.py writes it; music, score, render, finish, mix and the checks read it) ----------

class Word(TypedDict):
    line: str
    w: str
    start: float
    end: float


class CaptionWord(TypedDict):
    w: str
    start: float
    end: float


class TimelineLine(TypedDict):
    id: str
    scene: str
    text: str
    start: float
    end: float
    take: NotRequired[int]  # the narration take the line was cut from (absent in older timelines)
    clip: NotRequired[list[float]]  # [start, end] of the line's audio clip in the narration (qc seams)


class TimelineScene(TypedDict):
    id: str
    visual: str
    chapter: str | None
    start: float
    end: float


class Caption(TypedDict):
    start: float
    end: float
    text: str


class ShortCaption(TypedDict):
    start: float
    end: float
    words: list[CaptionWord]


class Envelope(TypedDict):
    fps: int
    values: list[float]


type AdBreakKind = Literal['chapter', 'scene', 'pause']
AD_BREAK_KINDS: tuple[AdBreakKind, ...] = ('chapter', 'scene', 'pause')


class AdBreak(TypedDict):
    """A natural place for an ad: in a pause between sentences, at a scene change or a chapter start (ad_breaks.py)."""
    t: float  # seconds into the video
    kind: AdBreakKind
    pause_s: float  # the narration pause (or silence) the break sits in
    reason: str  # for a person, for example "chapter start 'The fix', 1.2 s pause"
    chapter: NotRequired[str]  # the chapter that starts here (kind 'chapter')


class Timeline(TypedDict):
    duration: float
    fps: int
    format: NotRequired[str]  # a name in engine/formats.json (formats.py reads it); absent in timelines from before formats
    # the channel's slug, name and @handle (engine/channels.py; render.js gives scenes the name and @handle); absent in
    # older timelines
    channel: NotRequired[str]
    channel_name: NotRequired[str]
    channel_handle: NotRequired[str]
    voice: NotRequired[bool]  # absent in timelines from before --no-voice existed; readers default to True
    narrated_by: str
    # the least silence the layout kept between beats and after the hook line (None: off); absent in older timelines
    beat_pause: NotRequired[float | None]
    hook_pause: NotRequired[float | None]
    scenes: list[TimelineScene]
    lines: list[TimelineLine]
    words: list[Word]
    cues: dict[str, float]
    captions: dict[str, list[Caption]]
    title: str
    envelope: Envelope
    short_captions: NotRequired[list[ShortCaption]]
    # where an ad may break the video (a format with ad_breaks in formats.json); absent in older timelines and in Shorts
    ad_breaks: NotRequired[list[AdBreak]]


def read_word(value: object, what: str) -> Word:
    d = expect_dict(value, what)
    return {'line': field(d, 'line', expect_str, what), 'w': field(d, 'w', expect_str, what),
            'start': field(d, 'start', expect_number, what), 'end': field(d, 'end', expect_number, what)}


def read_caption_word(value: object, what: str) -> CaptionWord:
    d = expect_dict(value, what)
    return {'w': field(d, 'w', expect_str, what), 'start': field(d, 'start', expect_number, what),
            'end': field(d, 'end', expect_number, what)}


def read_timeline_line(value: object, what: str) -> TimelineLine:
    d = expect_dict(value, what)
    return {'id': field(d, 'id', expect_str, what), 'scene': field(d, 'scene', expect_str, what),
            'text': field(d, 'text', expect_str, what), 'start': field(d, 'start', expect_number, what),
            'end': field(d, 'end', expect_number, what)}


def read_timeline_scene(value: object, what: str) -> TimelineScene:
    d = expect_dict(value, what)
    chapter = d.get('chapter')
    return {'id': field(d, 'id', expect_str, what), 'visual': field(d, 'visual', expect_str, what),
            'chapter': None if chapter is None else expect_str(chapter, f"{what}['chapter']"),
            'start': field(d, 'start', expect_number, what), 'end': field(d, 'end', expect_number, what)}


def read_caption(value: object, what: str) -> Caption:
    d = expect_dict(value, what)
    return {'start': field(d, 'start', expect_number, what), 'end': field(d, 'end', expect_number, what),
            'text': field(d, 'text', expect_str, what)}


def read_short_caption(value: object, what: str) -> ShortCaption:
    d = expect_dict(value, what)
    return {'start': field(d, 'start', expect_number, what), 'end': field(d, 'end', expect_number, what),
            'words': list_of(d.get('words'), read_caption_word, f"{what}['words']")}


def read_envelope(value: object, what: str) -> Envelope:
    d = expect_dict(value, what)
    return {'fps': field(d, 'fps', expect_int, what),
            'values': list_of(d.get('values'), expect_number, f"{what}['values']")}


def read_ad_break_kind(value: object, what: str) -> AdBreakKind:
    kind = expect_str(value, what)
    for known in AD_BREAK_KINDS:
        if kind == known:
            return known
    raise SchemaError(f"{what} must be one of {', '.join(AD_BREAK_KINDS)}, not {kind!r}")


def read_ad_break(value: object, what: str) -> AdBreak:
    d = expect_dict(value, what)
    out: AdBreak = {'t': field(d, 't', expect_number, what), 'kind': field(d, 'kind', read_ad_break_kind, what),
                    'pause_s': field(d, 'pause_s', expect_number, what), 'reason': field(d, 'reason', expect_str, what)}
    if 'chapter' in d:
        out['chapter'] = expect_str(d['chapter'], f"{what}['chapter']")
    return out


def read_timeline(path: Path) -> Timeline:
    """build/timeline.json, checked."""
    what = str(path)
    d = expect_dict(read_json(path), what)
    cues = field(d, 'cues', expect_dict, what)
    captions = field(d, 'captions', expect_dict, what)
    timeline: Timeline = {
        'duration': field(d, 'duration', expect_number, what),
        'fps': field(d, 'fps', expect_int, what),
        'narrated_by': field(d, 'narrated_by', expect_str, what),
        'scenes': list_of(d.get('scenes'), read_timeline_scene, f"{what}['scenes']"),
        'lines': list_of(d.get('lines'), read_timeline_line, f"{what}['lines']"),
        'words': list_of(d.get('words'), read_word, f"{what}['words']"),
        'cues': {k: expect_number(v, f"{what}['cues'][{k!r}]") for k, v in cues.items()},
        'captions': {k: list_of(v, read_caption, f"{what}['captions'][{k!r}]") for k, v in captions.items()},
        'title': field(d, 'title', expect_str, what),
        'envelope': field(d, 'envelope', read_envelope, what),
    }
    if 'format' in d:
        timeline['format'] = expect_str(d['format'], f"{what}['format']")
    if 'channel' in d:
        timeline['channel'] = expect_str(d['channel'], f"{what}['channel']")
    if 'channel_name' in d:
        timeline['channel_name'] = expect_str(d['channel_name'], f"{what}['channel_name']")
    if 'channel_handle' in d:
        timeline['channel_handle'] = expect_str(d['channel_handle'], f"{what}['channel_handle']")
    if 'voice' in d:
        timeline['voice'] = expect_bool(d['voice'], f"{what}['voice']")
    if 'beat_pause' in d:
        timeline['beat_pause'] = optional_number(d['beat_pause'], f"{what}['beat_pause']")
    if 'hook_pause' in d:
        timeline['hook_pause'] = optional_number(d['hook_pause'], f"{what}['hook_pause']")
    if 'short_captions' in d:
        timeline['short_captions'] = list_of(d['short_captions'], read_short_caption, f"{what}['short_captions']")
    if 'ad_breaks' in d:
        timeline['ad_breaks'] = list_of(d['ad_breaks'], read_ad_break, f"{what}['ad_breaks']")
    return timeline
