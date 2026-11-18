"""Narration for one project: takes with character timings, cut into lines and laid on a timeline.

Usage: python3 engine/voice.py <project-dir> [--no-voice | --check] [--allow-qwen-last-resort <issue>]

--check sends nothing to synthesis: it prints what the TTS service will read for each take (numbers written out,
SPOKEN applied) and the heteronyms it flags, so misreadings can be fixed with SPOKEN before the first take.

Narration is Gemini TTS (board requirement, 2026-10-13, after the Qwen "Ryan" narration of the marching-soldiers long
form was rejected). Engines:
  gemini      the default, for every format: the channel's voice and style (engine/channels.json, picked by CHANNEL
              or SCORE['channel'] in script.py; Example Explainers' Achird without either), with NARRATION = {'voice': ...,
              'style': ...} in script.py overriding them for one video. Gemini TTS with the delivery in speech metadata, so the
              style is never read aloud. Each take is one request, to the Gemini API's free tier (GEMINI_API_KEY)
              first; on a quota or rate-limit error, or when the free tier cannot be used, to the same model, voice
              and style through Vertex AI (VERTEX_API_KEY, billed to the Google Cloud project), so the voice stays the
              same. When both fail for quota, credits, rate limits or an outage, the take is retried after
              GEMINI_RETRY_DELAYS; if it still fails, the build stops with exit status 3 and "Gemini TTS quota
              exhausted: narration held for the board" (or the cause it found). It never switches engines on its own.
              Word times come from a local recognizer matched back onto the text (engine/align.py).
  qwen        the board's last resort only: --allow-qwen-last-resort <issue> names the board issue where the Gemini
              hold was flagged. With it, a Gemini build that Gemini cannot narrate is read by the server's TTS service
              (Qwen3-TTS) in the last-resort voice (NARRATION_QWEN_VOICE, default Aiden), and narrated_by in
              timeline.json and build/short-facts.txt names the issue and the reason. The Qwen voice Ryan is refused
              in every mode, with the flag or without.
  Any other engine (NARRATION engine 'qwen' or 'kokoro' for the TTS service, NARRATION_BACKEND=elevenlabs, or engine
  'file' for a take rendered elsewhere) is not Gemini, so it needs the same flag and is recorded the same way.

Reads <project-dir>/script.py and writes, under <project-dir>/build/:
  voice/<hash>.json, voice/<hash>.mp3   one cached take per request (re-used while its text, voice and model are unchanged;
                                         .wav instead of .mp3 for the tts backend)
  narration.wav                          the laid-out narration, 48 kHz mono
  timeline.json                          scenes, lines, words, word cues and captions, in seconds
  captions-<aspect>.srt                  the captions per aspect ratio, for uploads that take a subtitle file

The ElevenLabs key is read from the ELEVENLABS_API_KEY environment variable, and only when an ElevenLabs take is not
already cached. With --no-voice nothing is sent anywhere: line timing is estimated from the text (about 2.6 words a second)
and narration.wav is silence. Use it for drafts, layout work and machines without a key.

script.py defines NAME (the output file name), optional TITLE, and SCENES, a list of dicts:
  {'id': 'hook', 'chapter': 'The problem', 'visual': 'hook', 'lines': [(line_id, text) or (line_id, text, opts)],
   'hold': seconds for a scene with no lines, 'lead': seconds before its first line, 'tail': seconds after its last}
Line text may contain [[cue]] markers. A cue's time is when the next spoken word starts.
Optional: SPOKEN (dict of written token -> spoken form, for words the voice misreads, such as {'Resume': 'rezoom'}),
NARRATION (dict with engine, voice and style for Gemini; instruct and speed for the TTS service), TAKE_STARTS (scene
ids that begin a new request), BEAT_PAUSE and HOOK_PAUSE (the least silence, in seconds, between the last word of one scene and the first
word of the next, and after the script's first line when its scene goes on; the format's pauses in engine/formats.json
by default; 0 or None turns one off), FORMAT (a format in engine/formats.json), CAPTIONS (style 'words' or
'sentences' in place of the format's caption layout, max_words, chunks). The engine adds the pause time to the timeline
in silence, never by changing the voice.
Also writes build/short-facts.txt (length, voice, engine commit, beat pause, and last_resort when the flag was used).
"""

import argparse
import base64
import hashlib
import json
import math
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request
from collections.abc import Callable, Collection, Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from types import ModuleType
from typing import Literal, NotRequired, TypedDict

import ad_breaks
import channels
import checkout
import formats
import phrases
from formats import Pauses
from schema import (AlignedWord, Caption, CaptionWord, Envelope, SchemaError, ShortCaption, Timeline, TimelineLine,
                    TimelineScene, Word, expect_bool, expect_dict, expect_int, expect_list, expect_number, expect_str,
                    field, list_of, load_aspects, load_module, optional_number, read_align_result, read_aligned_word,
                    read_json, str_list, to_float)


class TtsSettings(TypedDict):
    """The TTS service's voice for a take. Part of the take's cache key, so the key order stays as it is."""
    engine: str
    voice: str
    instruct: str
    speed: float


class TtsOverrides(TypedDict, total=False):
    """The TTS settings a script.py NARRATION sets."""
    engine: str
    voice: str
    instruct: str
    speed: float


class NarrationSettings(TtsOverrides, total=False):
    """script.py NARRATION, checked."""
    model: str
    style: str
    tempo: float
    file: str
    context: bool


class GeminiSettings(TypedDict):
    engine: Literal['gemini']
    model: str
    voice: str
    style: str
    tempo: NotRequired[float]
    level: NotRequired[float]  # LUFS every take is normalized to, when the script has VOICES (so the voices match)
    filter: NotRequired[str]  # an ffmpeg audio filter for one speaker's takes (a telephone or period sound)


class FileSettings(TypedDict):
    engine: Literal['file']
    file: str
    tempo: float


type ExternalSettings = GeminiSettings | FileSettings


class Alignment(TypedDict):
    """Per-character times of a take, in the shape ElevenLabs returns them."""
    characters: list[str]
    character_start_times_seconds: list[float]
    character_end_times_seconds: list[float]


type GeminiPath = Literal['gemini-api', 'vertex']
GEMINI_PATHS: dict[GeminiPath, str] = {'gemini-api': 'Gemini API', 'vertex': 'Vertex AI'}


class TakeMeta(TypedDict):
    """build/voice/<hash>.json: one cached take's text and character times."""
    text: str
    alignment: Alignment
    external: NotRequired[dict[str, object]]
    cut_after: NotRequired[float | None]
    tts: NotRequired[dict[str, object]]
    via: NotRequired[GeminiPath]  # which service made a Gemini take


class TtsReading(TypedDict):
    meaning: str
    respell: str | None


class TtsWarning(TypedDict):
    """A heteronym the TTS service may misread."""
    level: str
    word: str
    context: str
    readings: list[TtsReading]


class TtsChunk(TypedDict):
    spoken: str
    paragraph_start: bool


class CaptionSettings(TypedDict, total=False):
    """script.py CAPTIONS, checked."""
    style: str
    max_words: int
    chunks: dict[str, list[str]]  # line id -> the short captions of that line, in order, as the words are written
    keep: list[str]  # phrases no caption, caption line or upload cue may break inside (engine/phrases.py KEEP)


@dataclass(frozen=True)
class ClipSpan:
    """Where a line's words sit inside its clip, in seconds from the clip's start."""
    first: float  # the first spoken character starts
    last: float  # the last spoken character ends
    seconds: float  # the clip's length


@dataclass(frozen=True)
class Placement:
    """The timeline layout: where each line's clip starts, each scene's (start, end), and the total length."""
    lines: dict[str, float]
    scenes: list[tuple[float, float]]
    duration: float


@dataclass
class ScriptLine:
    id: str
    text: str
    pause: float  # seconds after the line when another line of its scene follows
    speaker: str = ''  # a key of script.py VOICES; '' is the narrator


@dataclass
class Scene:
    """One script.py SCENES entry, with its defaults filled in."""
    id: str
    visual: str
    chapter: str | None
    lines: list[ScriptLine]
    hold: float
    lead: float
    tail: float


@dataclass
class LineRecord:
    """A parsed line on its way into a take."""
    id: str
    scene: str
    caption: str
    spoken: str
    cues: dict[str, int]
    cmap: list[tuple[int, int]]
    pause: float
    speaker: str = ''


@dataclass
class Clip:
    """One line's audio: 16-bit mono PCM at RATE, its length, and per-character (start, end) times in the clip;
    the room tone of its take (16-bit PCM, b'' when the take has none) and the take's index."""
    pcm: bytes
    seconds: float
    chars: dict[int, tuple[float, float]]
    tone: bytes = b''
    take: int = 0


# '' (the default) lets script.py's NARRATION choose, Gemini when it names no engine; 'gemini', 'tts' or 'elevenlabs'
# override it.
BACKEND = os.environ.get('NARRATION_BACKEND', '').strip()
VOICE_ID = os.environ.get('NARRATION_VOICE_ID', 'nPczCjzI2devNBz1zQrb')  # ElevenLabs built-in "Brian"
MODEL = os.environ.get('NARRATION_MODEL', 'eleven_v3')
SETTINGS = {'stability': float(os.environ.get('NARRATION_STABILITY', '1.0'))}  # v3's steadiest setting keeps a long read even
TTS_URL = (os.environ.get('TTS_URL') or 'http://agent-tts:8800').rstrip('/')
# The Qwen voice Ryan is refused in every mode (board, 2026-10-13: its narration of the marching-soldiers long form was
# rejected). Compared lower-case, as the TTS service matches speakers.
BANNED_QWEN_VOICES = frozenset({'ryan'})
# The voice of a board-allowed Qwen last resort. Aiden is the one native English speaker among Qwen3-TTS's speakers
# besides Ryan; the others are Chinese, Japanese and Korean voices that read English with an accent.
QWEN_LAST_RESORT_VOICE = 'Aiden'
# Seconds to wait before each new try of a Gemini take that failed on every path for quota, credits, rate limits or
# an outage. Per-minute limits clear within these; a daily limit or a billing problem does not, and the build stops.
GEMINI_RETRY_DELAYS: tuple[float, ...] = (30.0, 60.0, 120.0)
EXIT_HELD = 3  # voice.py's exit status when Gemini cannot narrate and the narration is held for the board
# Narration through the TTS service (a board-allowed last resort only): script.py's NARRATION overrides these, and
# NARRATION_TTS_* variables override both. The instruct describes a narrator and a pace, not a mood; moods such as
# "relaxed" made Qwen laugh now and then (2026-10-11).
TTS_DEFAULTS: TtsSettings = {
    'engine': 'qwen',
    'voice': '',  # qwen: the last-resort voice (last_resort_voice()); kokoro: its default, af_heart
    'instruct': 'Read the script exactly as written, as a calm, clear narrator explaining a topic to a curious listener. Warm, even and steady.',
    'speed': 1.0,  # kokoro only
}
GEMINI_MODEL = 'gemini-3.8-flash-tts'
GEMINI_API_URL = 'https://generativelanguage.googleapis.com/v1beta/interactions'
VERTEX_LOCATION = 'global'  # the only location that serves the Gemini 3.8 TTS models (2026-10-11)
TTS_ENV = {'engine': 'NARRATION_TTS_ENGINE', 'voice': 'NARRATION_TTS_VOICE', 'instruct': 'NARRATION_TTS_INSTRUCT',
           'speed': 'NARRATION_TTS_SPEED'}
ASPECTS = load_aspects()
WORDS_PER_SECOND = 2.6  # pace of the estimated timing used by --no-voice
RATE = 48000
LATE_ONSET = 0.25  # seconds; speech this far after a line's aligned start: the aligner started it in the breath
EARLY_ONSET = 0.08  # seconds; speech this far before a line's aligned start: the aligner started its first word late
MAX_TAKE_CHARS = 4500  # v3 accepts up to 5,000 characters per request

LINE_PAUSE = 0.42
SCENE_LEAD = 0.55
SCENE_TAIL = 0.95
CUE_RE = re.compile(r'\[\[([A-Za-z0-9_.-]+)\]\]')
TOKEN_RE = re.compile(r"[A-Za-z0-9][A-Za-z0-9.'’\-]*[A-Za-z0-9%]|[A-Za-z0-9]|\s+|.", re.S)


def load_script(project_dir: Path) -> ModuleType:
    path = project_dir / 'script.py'
    if not path.exists():
        raise SystemExit(f'{project_dir} has no script.py')
    mod = load_module(path)
    for attr in ('NAME', 'SCENES'):
        if not hasattr(mod, attr):
            raise SystemExit(f'{path} must define {attr}')
    return mod


def read_script_line(value: object, what: str) -> ScriptLine:
    item = expect_list(value, what)
    if len(item) < 2:
        raise SchemaError(f'{what} must be (line_id, text) or (line_id, text, opts)')
    opts = expect_dict(item[2], f'{what}[2]') if len(item) > 2 else {}
    return ScriptLine(id=expect_str(item[0], f'{what}[0]'), text=expect_str(item[1], f'{what}[1]'),
                      pause=expect_number(opts.get('pause', LINE_PAUSE), f"{what}[2]['pause']"),
                      speaker=expect_str(opts.get('speaker', ''), f"{what}[2]['speaker']"))


def read_scene(value: object, what: str) -> Scene:
    d = expect_dict(value, what)
    scene_id = field(d, 'id', expect_str, what)
    chapter = d.get('chapter')
    return Scene(id=scene_id, visual=expect_str(d.get('visual', scene_id), f"{what}['visual']"),
                 chapter=None if chapter is None else expect_str(chapter, f"{what}['chapter']"),
                 lines=list_of(d.get('lines', []), read_script_line, f"{what}['lines']"),
                 hold=expect_number(d.get('hold', 3.0), f"{what}['hold']"),
                 lead=expect_number(d.get('lead', SCENE_LEAD), f"{what}['lead']"),
                 tail=expect_number(d.get('tail', SCENE_TAIL), f"{what}['tail']"))


def script_scenes(script: ModuleType) -> list[Scene]:
    """script.py SCENES, checked."""
    scenes: object = getattr(script, 'SCENES')
    return list_of(scenes, read_scene, 'SCENES')


def spoken_subs(script: ModuleType) -> dict[str, str]:
    """script.py SPOKEN: written token -> spoken form."""
    spoken: object = getattr(script, 'SPOKEN', {})
    return {k: expect_str(v, f'SPOKEN[{k!r}]') for k, v in expect_dict(spoken, 'SPOKEN').items()}


def add_tts_overrides[T: TtsOverrides](out: T, d: dict[str, object], what: str) -> T:
    """Copy the TTS settings in d (a NARRATION) into out, checked."""
    if 'engine' in d:
        out['engine'] = expect_str(d['engine'], f"{what}['engine']")
    if 'voice' in d:
        out['voice'] = expect_str(d['voice'], f"{what}['voice']")
    if 'instruct' in d:
        out['instruct'] = expect_str(d['instruct'], f"{what}['instruct']")
    if 'speed' in d:
        out['speed'] = to_float(d['speed'], f"{what}['speed']")
    return out


def narration_settings(script: ModuleType) -> NarrationSettings:
    """script.py NARRATION, checked. Keys the engine does not use are left out."""
    raw: object = getattr(script, 'NARRATION', {})
    d = expect_dict(raw, 'NARRATION')
    n = add_tts_overrides(NarrationSettings(), d, 'NARRATION')
    if 'model' in d:
        n['model'] = expect_str(d['model'], "NARRATION['model']")
    if 'style' in d:
        n['style'] = expect_str(d['style'], "NARRATION['style']")
    if 'tempo' in d:
        n['tempo'] = expect_number(d['tempo'], "NARRATION['tempo']")
    if 'file' in d:
        n['file'] = expect_str(d['file'], "NARRATION['file']")
    if 'context' in d:
        n['context'] = expect_bool(d['context'], "NARRATION['context']")
    if 'fallback' in d:
        # Older scripts set a TTS service voice for when Gemini failed. The engine no longer switches engines on its
        # own (board, 2026-10-13), so the key is ignored rather than failing the build of an older project.
        print("warning: NARRATION['fallback'] is ignored: narration is Gemini only, and a Gemini failure holds the "
              'narration for the board (see --allow-qwen-last-resort)', flush=True)
    return n


TAKE_LEVEL = -20.0  # LUFS of every take when a script has VOICES, so the narrator and the speakers match


def speaker_settings(script: ModuleType, narrator: ExternalSettings | None,
                     channel: channels.Channel | None = None) -> dict[str, GeminiSettings]:
    """script.py VOICES: speaker name -> {'voice', 'style'[, 'model', 'tempo', 'filter']}, the Gemini voices that
    read the lines whose opts name that 'speaker' (a witness, a document read aloud). Each speaker inherits the
    narrator's model and is levelled to TAKE_LEVEL like the narrator. Empty without VOICES."""
    raw = expect_dict(getattr(script, 'VOICES', {}), 'VOICES')
    channel = channel or channels.channels()[channels.DEFAULT]
    out: dict[str, GeminiSettings] = {}
    for name, value in raw.items():
        what = f'VOICES[{name!r}]'
        d = expect_dict(value, what)
        cfg: GeminiSettings = {'engine': 'gemini',
                               'model': expect_str(d.get('model', narrator.get('model', GEMINI_MODEL)
                                                         if narrator and narrator['engine'] == 'gemini'
                                                         else GEMINI_MODEL), f"{what}['model']"),
                               'voice': field(d, 'voice', expect_str, what),
                               'style': expect_str(d.get('style', channel.style), f"{what}['style']"),
                               'level': TAKE_LEVEL}
        if 'tempo' in d:
            cfg['tempo'] = expect_number(d['tempo'], f"{what}['tempo']")
        if 'filter' in d:
            cfg['filter'] = expect_str(d['filter'], f"{what}['filter']")
        out[name] = cfg
    return out


def caption_settings(script: ModuleType) -> CaptionSettings:
    raw: object = getattr(script, 'CAPTIONS', {})
    d = expect_dict(raw, 'CAPTIONS')
    cfg: CaptionSettings = {}
    if 'style' in d:
        cfg['style'] = expect_str(d['style'], "CAPTIONS['style']")
    if 'max_words' in d:
        cfg['max_words'] = expect_int(d['max_words'], "CAPTIONS['max_words']")
    if 'chunks' in d:
        ch = expect_dict(d['chunks'], "CAPTIONS['chunks']")
        cfg['chunks'] = {k: chunk_plan(v, f"CAPTIONS['chunks'][{k!r}]") for k, v in ch.items()}
    if 'keep' in d:
        cfg['keep'] = list_of(d['keep'], expect_str, "CAPTIONS['keep']")
    return cfg


def chunk_plan(value: object, what: str) -> list[str]:
    """One line's caption chunks as script.py writes them: a list of parts (['Why are', 'honeycomb cells']) or the
    line's text with '|' between parts ('Why are | honeycomb cells'). Both become the list."""
    if isinstance(value, str):
        return [p.strip() for p in value.split('|') if p.strip()]
    return [p.strip() for x in list_of(value, expect_str, what) for p in x.split('|') if p.strip()]


def manual_chunks(words: list[CaptionWord], parts: list[str], line_id: str) -> list[list[CaptionWord]]:
    """Split a line's caption words at the breaks the script gives in CAPTIONS['chunks'] (phrase breaks a writer or
    engineer chose, so a caption never splits a phrase or leaves one word alone). The parts must spell the line."""
    sizes = [len(p.split()) for p in parts]
    if sum(sizes) != len(words) or ' '.join(parts).split() != [w['w'] for w in words]:
        raise SystemExit(f"CAPTIONS['chunks'][{line_id!r}] does not match the line's words: "
                         f"{' / '.join(parts)!r} vs {' '.join(w['w'] for w in words)!r}")
    out, i = [], 0
    for n in sizes:
        out.append(words[i:i + n])
        i += n
    return out


def optional_pause(script: ModuleType, name: str, default: float | None) -> float | None:
    """A script.py pause setting in seconds; 0 and None turn it off."""
    raw: object = getattr(script, name, default)
    if raw is None:
        return None
    value = expect_number(raw, name)
    if value < 0:
        raise SchemaError(f'{name} must be 0 or more seconds, not {value}')
    return value or None


def pause_settings(script: ModuleType, fmt: formats.Profile) -> Pauses:
    """BEAT_PAUSE and HOOK_PAUSE from script.py, else the format's pauses (engine/formats.json)."""
    return Pauses(beat=optional_pause(script, 'BEAT_PAUSE', fmt.pauses.beat),
                  hook=optional_pause(script, 'HOOK_PAUSE', fmt.pauses.hook))


NO_PAUSES = Pauses(beat=None, hook=None)


def caption_layout(captions: CaptionSettings, fmt: formats.Profile) -> formats.CaptionLayout:
    """CAPTIONS['style'] when the script sets one, else the format's caption layout."""
    style = captions.get('style')
    return fmt.captions.layout if style is None else formats.read_caption_layout(style, "CAPTIONS['style']")


def lay_out(scenes: Sequence[Scene], spans: Mapping[str, ClipSpan], pauses: Pauses) -> Placement:
    """Place every line on the timeline. A scene is its lead, its lines (each followed by its pause, except the last)
    and its tail; a scene without lines lasts its hold. Then the pauses are guaranteed on the actual word times: when
    the silence between the last word of one scene and the first word of the next is under pauses.beat, the previous
    scene's end moves later by the difference (so the next scene's lead before its first word is kept); when the
    silence after the script's first line is under pauses.hook and its scene goes on, the next line moves later. Time
    is only added, never taken away, so a gap the script set larger stays as it is."""
    t = 0.0
    starts: dict[str, float] = {}
    out: list[tuple[float, float]] = []
    last_word_end: float | None = None
    hook_line = next((scene.lines[0].id for scene in scenes if scene.lines), None)
    for scene in scenes:
        if not scene.lines:
            out.append((t, t + scene.hold))
            t += scene.hold
            continue
        if pauses.beat and last_word_end is not None:
            short_by = last_word_end + pauses.beat - (t + scene.lead + spans[scene.lines[0].id].first)
            if short_by > 0:
                t += short_by
                if out:
                    out[-1] = (out[-1][0], t)
        start = t
        t += scene.lead
        for k, line in enumerate(scene.lines):
            span = spans[line.id]
            if k == 1 and pauses.hook and scene.lines[0].id == hook_line and last_word_end is not None:
                t += max(0.0, last_word_end + pauses.hook - (t + span.first))
            starts[line.id] = t
            last_word_end = t + span.last
            t += span.seconds
            t += line.pause if k < len(scene.lines) - 1 else 0
        t += scene.tail
        out.append((start, t))
    return Placement(starts, out, t)


def clip_span(clip: Clip, spoken: str) -> ClipSpan:
    nonspace = [i for i in clip.chars if not spoken[i].isspace()]
    return ClipSpan(first=clip.chars[nonspace[0]][0], last=clip.chars[nonspace[-1]][1], seconds=clip.seconds)


def engine_commit() -> str:
    """The engine's commit and branch ('3d1b023 (main)'), or 'unknown (why)' outside a checkout of
    media-network-tools (engine/checkout.py)."""
    return checkout.find().describe()


def write_short_facts(path: Path, duration: float, narrated_by: str, voice_name: str, beat_pause: float | None,
                      last_resort: str | None = None, video_format: formats.FormatName | None = None) -> None:
    """build/short-facts.txt: facts about this build that a publisher or reviewer quotes, one 'key: value' a line.
    last_resort, when the board allowed narration other than Gemini, names the board issue and the reason."""
    facts = {'length_s': f'{duration:.2f}', 'narrated_by': narrated_by, 'voice': voice_name or 'unknown',
             'engine_commit': engine_commit(), 'beat_pause': 'none' if beat_pause is None else f'{beat_pause:g}'}
    if video_format is not None:
        facts['format'] = video_format
    if last_resort:
        facts['last_resort'] = last_resort
    path.write_text(''.join(f'{k}: {v}\n' for k, v in facts.items()))


def parse_line(text: str, spoken_subs: Mapping[str, str]) -> tuple[str, str, dict[str, int], list[tuple[int, int]]]:
    """Split a line into caption text, spoken text, cue offsets and a caption->spoken offset map."""
    caption, spoken = '', ''
    cues: dict[str, int] = {}
    cmap: list[tuple[int, int]] = []
    pos = 0
    for m in list(CUE_RE.finditer(text)) + [None]:
        piece = text[pos:m.start()] if m else text[pos:]
        for tok in TOKEN_RE.findall(piece):
            cmap.append((len(caption), len(spoken)))
            caption += tok
            spoken += spoken_subs.get(tok, tok)
        if m:
            cues[m.group(1)] = len(spoken)
            pos = m.end()
    cmap.append((len(caption), len(spoken)))
    return caption, spoken, cues, cmap


def spoken_at(cmap: list[tuple[int, int]], cpos: int) -> int:
    best = 0
    for c, s in cmap:
        if c <= cpos:
            best = s
        else:
            break
    return best


def require_key() -> str:
    key = os.environ.get('ELEVENLABS_API_KEY', '').strip()
    if not key:
        raise SystemExit('ELEVENLABS_API_KEY is not set, and this build needs a new narration take.\n'
                         'Export the key, or build with --no-voice for a silent draft with estimated timing.')
    return key


class NarrationRefused(Exception):
    """Narration the board's rules forbid (2026-10-13): an engine other than Gemini without
    --allow-qwen-last-resort, or the Qwen voice Ryan. The build stops before any request."""


ISSUE_RE = re.compile(r'[A-Z][A-Z0-9]*-[0-9]+')


@dataclass(frozen=True)
class LastResort:
    """The board's leave to narrate with something other than Gemini: the board issue where the hold was flagged."""
    issue: str


def read_last_resort(value: str | None) -> LastResort | None:
    if value is None:
        return None
    issue = value.strip()
    if not ISSUE_RE.fullmatch(issue):
        raise NarrationRefused(f'--allow-qwen-last-resort needs the board issue where the Gemini hold was flagged, '
                               f'for example MEDAA-419, not {value!r}')
    return LastResort(issue)


def check_qwen_voice(name: str, what: str) -> str:
    """name, unless it is a banned Qwen voice."""
    if name.strip().lower() in BANNED_QWEN_VOICES:
        raise NarrationRefused(f'{what} is the Qwen voice {name!r}, which the board banned (2026-10-13, after its '
                               f'narration of the marching-soldiers long form was rejected). Narrate with Gemini; a '
                               f'board-allowed Qwen last resort uses {QWEN_LAST_RESORT_VOICE} '
                               '(NARRATION_QWEN_VOICE).')
    return name


def last_resort_voice() -> str:
    """The Qwen voice of a board-allowed last resort: NARRATION_QWEN_VOICE, else QWEN_LAST_RESORT_VOICE."""
    configured = os.environ.get('NARRATION_QWEN_VOICE', '').strip()
    return check_qwen_voice(configured, 'NARRATION_QWEN_VOICE') if configured else QWEN_LAST_RESORT_VOICE


def tts_voice(narration: NarrationSettings) -> TtsSettings:
    """The service settings for this project: defaults, then script.py NARRATION, then NARRATION_TTS_* variables.
    A Qwen voice with no name is the last-resort voice; the banned voice is refused."""
    env = {key: os.environ.get(name, '') for key, name in TTS_ENV.items()}
    voice: TtsSettings = {
        'engine': env['engine'] or narration.get('engine', TTS_DEFAULTS['engine']),
        'voice': env['voice'] or narration.get('voice', TTS_DEFAULTS['voice']),
        'instruct': env['instruct'] or narration.get('instruct', TTS_DEFAULTS['instruct']),
        'speed': float(env['speed'] or narration.get('speed', TTS_DEFAULTS['speed'])),
    }
    if voice['engine'] == 'qwen':
        what = 'NARRATION_TTS_VOICE' if env['voice'] else "NARRATION['voice']"
        voice['voice'] = check_qwen_voice(voice['voice'], what) if voice['voice'] else last_resort_voice()
    else:
        voice['instruct'] = ''
    return voice


def last_resort_tts() -> TtsSettings:
    """The TTS service settings for a board-allowed Qwen last resort after Gemini could not narrate: the last-resort
    voice (or NARRATION_TTS_VOICE), the default narrator instruct (or NARRATION_TTS_INSTRUCT)."""
    configured = os.environ.get(TTS_ENV['voice'], '').strip()
    return {'engine': 'qwen',
            'voice': check_qwen_voice(configured, TTS_ENV['voice']) if configured else last_resort_voice(),
            'instruct': os.environ.get(TTS_ENV['instruct'], '').strip() or TTS_DEFAULTS['instruct'],
            'speed': 1.0}


def external_voice(narration: NarrationSettings,
                   channel: channels.Channel | None = None) -> ExternalSettings | None:
    """Settings for a take made outside the TTS service, or None.

    NARRATION engine 'gemini', or no engine at all (the default, unless NARRATION_BACKEND names another), requests
    Gemini TTS takes; NARRATION_BACKEND=gemini makes every project Gemini.
    NARRATION engine 'file' uses a take already rendered elsewhere, for example by a local Qwen3-TTS run:
    {'engine': 'file', 'file': 'narration/take.wav'} (relative to the project). Its words must be the script's text.
    Both accept 'tempo' (for example 1.07) to speed the take up with ffmpeg's atempo, and both get their word times
    from a local recognizer (engine/align.py)."""
    engine = 'gemini' if BACKEND == 'gemini' else narration.get('engine', 'gemini' if BACKEND == '' else '')
    if engine == 'gemini':
        ch = channel or channels.channels()[channels.DEFAULT]
        cfg: GeminiSettings = {'engine': 'gemini', 'model': narration.get('model', GEMINI_MODEL),
                               'voice': narration.get('voice', ch.voice), 'style': narration.get('style', ch.style)}
        if 'tempo' in narration:
            cfg['tempo'] = narration['tempo']
        return cfg
    if engine == 'file':
        file = narration.get('file')
        if not file:
            raise SystemExit("NARRATION engine 'file' needs a 'file'")
        return {'engine': 'file', 'file': file, 'tempo': narration.get('tempo', 1.0)}
    return None


class NarrationUnavailable(Exception):
    """A cloud narration engine could not make a take (no key, HTTP error, unreachable, no audio)."""


type HoldKind = Literal['quota', 'credits', 'unavailable', 'unconfigured']
type FailureKind = HoldKind | Literal['rejected']
HOLD_CAUSES: dict[HoldKind, str] = {
    'quota': 'Gemini TTS quota exhausted',
    'credits': 'Gemini TTS credits exhausted (Google Cloud billing)',
    'unavailable': 'Gemini TTS unavailable',
    'unconfigured': 'Gemini TTS not configured (no VERTEX_API_KEY)',
}


class GeminiFailure(NarrationUnavailable):
    """A failed Gemini TTS request. kind is 'quota' (HTTP 429 or RESOURCE_EXHAUSTED: a rate or daily limit ran out),
    'credits' (a billing or credit problem on the Google Cloud project), 'rejected' (HTTP 400 INVALID_ARGUMENT: the
    text or settings, which the model rejects on any path), 'unconfigured' (no Vertex AI key) or 'unavailable' (the
    free tier not offered, another HTTP error, unreachable, or no audio in the answer)."""

    def __init__(self, kind: FailureKind, message: str) -> None:
        super().__init__(message)
        self.kind: FailureKind = kind


class GeminiHeld(NarrationUnavailable):
    """Gemini could not narrate on any path, after the retries. The narration is held for the board: the editor
    flags it, and only the board's last resort (--allow-qwen-last-resort) narrates with anything else."""

    def __init__(self, kind: HoldKind, detail: str, retryable: bool = True) -> None:
        self.kind: HoldKind = kind
        self.cause = HOLD_CAUSES[kind]
        self.retryable = retryable  # False when trying again cannot help (no Vertex AI key)
        super().__init__(f'{self.cause}: narration held for the board\n{detail}')


def google_error(body: str) -> tuple[str, str]:
    """(status, message) of a Google API error body, or ('', the start of the body) when it is not one."""
    try:
        data: object = json.loads(body)
    except ValueError:
        return '', body[:300]
    err = data.get('error') if isinstance(data, dict) else None
    if not isinstance(err, dict):
        return '', body[:300]
    status, message = err.get('status'), err.get('message')
    return (status if isinstance(status, str) else '',
            message[:500] if isinstance(message, str) else body[:300])


def classify_http_error(code: int, body: str) -> FailureKind:
    """What a failed Gemini or Vertex AI answer means for the next step: every kind but 'rejected' sends a Gemini API
    take to Vertex AI; 'rejected' does not (the same text and settings would be rejected there too)."""
    status, message = google_error(body)
    if code == 429 or status == 'RESOURCE_EXHAUSTED':
        return 'quota'
    if (code in (402, 403) or status in ('PERMISSION_DENIED', 'FAILED_PRECONDITION')) and (
            'billing' in message.lower() or 'credit' in message.lower()):
        return 'credits'
    if code == 400 and status in ('', 'INVALID_ARGUMENT'):
        return 'rejected'
    # Includes 400 FAILED_PRECONDITION, which the Gemini API answers where its free tier is not offered.
    return 'unavailable'


def post_google(url: str, key: str, body: dict[str, object], service: str) -> dict[str, object]:
    """POST a JSON request with the key in the x-goog-api-key header (never in the URL, so it stays out of error
    messages) and return the JSON answer. Raises GeminiFailure."""
    req = urllib.request.Request(url, data=json.dumps(body).encode(), method='POST',
                                 headers={'Content-Type': 'application/json', 'x-goog-api-key': key})
    try:
        with urllib.request.urlopen(req, timeout=300) as resp:
            return expect_dict(json.loads(resp.read()), f'{service} response')
    except urllib.error.HTTPError as e:
        with e:
            text = e.read().decode(errors='replace')
        status, message = google_error(text)
        raise GeminiFailure(classify_http_error(e.code, text),
                            f'{service} returned HTTP {e.code}{" " + status if status else ""}: {message}')
    except (urllib.error.URLError, TimeoutError) as e:
        raise GeminiFailure('unavailable', f'could not reach {service}: {getattr(e, "reason", e)}')


def gemini_api_audio(text: str, cfg: GeminiSettings) -> tuple[bytes, str]:
    """One take from the Gemini API (Interactions API, the style in a speech_metadata annotation): (audio, MIME type)."""
    key = os.environ.get('GEMINI_API_KEY', '').strip()
    if not key:
        raise GeminiFailure('unavailable', 'GEMINI_API_KEY is not set, and this build needs a new Gemini narration take.')
    body: dict[str, object] = {
        'model': cfg['model'],
        'input': [{'type': 'user_input', 'content': [{'type': 'text', 'text': text, 'annotations': [
            {'type': 'speech_metadata', 'style': cfg['style']}]}]}],
        'response_format': {'type': 'audio'},
        'generation_config': {'speech_config': [{'voice': cfg['voice']}]}}
    data = post_google(GEMINI_API_URL, key, body, 'the Gemini API')
    audio = [c for st in list_of(data.get('steps', []), expect_dict, "Gemini response['steps']")
             if st.get('type') == 'model_output'
             for c in list_of(st.get('content', []), expect_dict, "Gemini response step['content']")
             if c.get('type') == 'audio']
    if not audio:
        raise GeminiFailure('unavailable', f'the Gemini API returned no audio: {json.dumps(data)[:300]}')
    return (base64.b64decode(field(audio[-1], 'data', expect_str, 'Gemini audio')),
            expect_str(audio[-1].get('mime_type', ''), "Gemini audio['mime_type']"))


def vertex_url(model: str) -> str:
    """The Vertex AI generateContent URL. With VERTEX_PROJECT it names the project and VERTEX_LOCATION (default
    global); without, the key's own project is used, in the global location."""
    project = os.environ.get('VERTEX_PROJECT', '').strip()
    location = os.environ.get('VERTEX_LOCATION', '').strip() or VERTEX_LOCATION
    if not project:
        return f'https://aiplatform.googleapis.com/v1/publishers/google/models/{model}:generateContent'
    host = 'aiplatform.googleapis.com' if location == 'global' else f'{location}-aiplatform.googleapis.com'
    return f'https://{host}/v1/projects/{project}/locations/{location}/publishers/google/models/{model}:generateContent'


def usage_log_path() -> Path:
    """Where Vertex AI usage is logged: GOOGLE_USAGE_LOG, else ~/.local/state/agent-business/google-usage.jsonl.
    On a runner the home directory is the host's /DATA/AppData/runners/<business>/home, outside the per-run copies
    of /workspace, so every run appends to the same file and deploy/google-spend reads it there."""
    configured = os.environ.get('GOOGLE_USAGE_LOG', '').strip()
    return Path(configured) if configured else Path.home() / '.local/state/agent-business/google-usage.jsonl'


def record_vertex_usage(data: dict[str, object], model: str, take: str | None) -> None:
    """Append the tokens Vertex AI billed for one answer (its usageMetadata) to the usage log, which
    deploy/google-spend prices into the Google Cloud cost. A billed answer is logged even when it holds no audio. The
    take never fails over the log: a missing usageMetadata or an unwritable log prints a warning. `take` is the
    cached take's tag (build/voice/<tag>.gemini.wav), which deploy/google-spend matches against the takes it finds on
    disk, so a take made by an engine copy without this log is still counted, once."""
    usage = data.get('usageMetadata')
    text_tokens = usage.get('promptTokenCount') if isinstance(usage, dict) else None
    audio_tokens = usage.get('candidatesTokenCount') if isinstance(usage, dict) else None
    if not isinstance(text_tokens, int) or not isinstance(audio_tokens, int):
        print('warning: Vertex AI answered without token counts; this take is missing from the Google Cloud spend',
              flush=True)
        return
    version = data.get('modelVersion')
    entry = {'at': datetime.now(timezone.utc).isoformat(timespec='seconds'),
             'model': version if isinstance(version, str) and version else model,
             'textTokens': text_tokens, 'audioTokens': audio_tokens, 'take': take,
             'project': os.environ.get('VERTEX_PROJECT', '').strip() or None}
    path = usage_log_path()
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        # One short line per append, so concurrent builds do not interleave their lines.
        with path.open('a') as log:
            log.write(json.dumps(entry) + '\n')
    except OSError as err:
        print(f'warning: could not log Vertex AI usage to {path}: {err}', flush=True)


def vertex_audio(text: str, cfg: GeminiSettings, take: str | None = None) -> tuple[bytes, str]:
    """One take of the same model, voice and style through Vertex AI generateContent, with the style in the part's
    speechMetadata so it is not read aloud: (audio, MIME type)."""
    key = os.environ.get('VERTEX_API_KEY', '').strip()
    if not key:
        raise GeminiFailure('unconfigured', 'VERTEX_API_KEY is not set.')
    body: dict[str, object] = {
        'contents': [{'role': 'user', 'parts': [{'text': text, 'speechMetadata': {'style': cfg['style']}}]}],
        'generationConfig': {'responseModalities': ['AUDIO'], 'speechConfig': {'voiceConfig': {'voice': cfg['voice']}}}}
    data = post_google(vertex_url(cfg['model']), key, body, 'Vertex AI')
    record_vertex_usage(data, cfg['model'], take)
    for cand in list_of(data.get('candidates', []), expect_dict, "Vertex AI response['candidates']"):
        content = expect_dict(cand.get('content', {}), "Vertex AI candidate['content']")
        for part in list_of(content.get('parts', []), expect_dict, "Vertex AI content['parts']"):
            inline = part.get('inlineData')
            if isinstance(inline, dict):
                d = expect_dict(inline, "Vertex AI part['inlineData']")
                return (base64.b64decode(field(d, 'data', expect_str, 'Vertex AI audio')),
                        expect_str(d.get('mimeType', ''), "Vertex AI audio['mimeType']"))
    raise GeminiFailure('unavailable', f'Vertex AI returned no audio: {json.dumps(data)[:300]}')


def write_take_audio(audio: bytes, mime: str, dest: Path) -> None:
    """Write a Gemini answer (a WAV file, or raw 16-bit PCM when the MIME type says L16 and a rate) as a 48 kHz mono
    WAV."""
    raw = dest.with_suffix('.download')
    raw.write_bytes(audio)
    rate = re.search(r'rate=(\d+)', mime)
    pcm_in = ['-f', 's16le', '-ar', rate.group(1), '-ac', '1'] if ('L16' in mime or 'pcm' in mime) and rate else []
    subprocess.run(['ffmpeg', '-v', 'error', '-y', *pcm_in, '-i', str(raw), '-ac', '1', '-ar', str(RATE), str(dest)],
                   check=True)
    raw.unlink()


class GeminiTts:
    """Gemini TTS takes for one build, in the same voice whichever service makes them.

    Each take goes to the Gemini API (the free tier) first. On a quota or rate-limit error, or when the free tier
    cannot be used (no key, not offered, another HTTP error, unreachable, no audio), the same model, voice and style
    go to Vertex AI. A request the API rejects as invalid is not sent again (GeminiFailure 'rejected'). After a quota
    error the build's later takes go straight to Vertex AI. When Vertex AI fails too, for quota, credits, rate limits
    or an outage, the take is tried again after each of retry_delays seconds; then, or at once when Vertex AI has no
    key, it raises GeminiHeld. It never narrates with another engine."""

    def __init__(self, retry_delays: Sequence[float] | None = None,
                 sleep: Callable[[float], None] = time.sleep) -> None:
        self.api_exhausted = False
        self.retry_delays = tuple(GEMINI_RETRY_DELAYS if retry_delays is None else retry_delays)
        self.sleep = sleep

    def take(self, text: str, cfg: GeminiSettings, dest: Path) -> GeminiPath:
        for tries, delay in enumerate(self.retry_delays, 1):
            try:
                return self.try_take(text, cfg, dest)
            except GeminiHeld as err:
                if not err.retryable:
                    raise
                print(f'warning: {err.cause} (try {tries} of {len(self.retry_delays) + 1}); trying the take again in '
                      f'{delay:g} s', flush=True)
            self.sleep(delay)
        return self.try_take(text, cfg, dest)

    def try_take(self, text: str, cfg: GeminiSettings, dest: Path) -> GeminiPath:
        """One try along both paths. Raises GeminiFailure 'rejected' or GeminiHeld."""
        api_error = 'the Gemini API quota ran out earlier in this build'
        api_kind: FailureKind = 'quota'
        if not self.api_exhausted:
            try:
                write_take_audio(*gemini_api_audio(text, cfg), dest)
                return 'gemini-api'
            except GeminiFailure as err:
                if err.kind == 'rejected':
                    raise
                self.api_exhausted = err.kind == 'quota'
                api_error, api_kind = str(err), err.kind
            print(f"warning: {api_error}\nwarning: requesting the take from {cfg['model']} {cfg['voice']} through "
                  'Vertex AI instead', flush=True)
        try:
            write_take_audio(*vertex_audio(text, cfg, dest.name.split('.', 1)[0]), dest)
        except GeminiFailure as err:
            vertex_kind = err.kind
            if vertex_kind == 'rejected':
                raise
            # Without a Vertex AI key, the cause to report is the free tier's quota when that is what ran out.
            kind: HoldKind = 'quota' if vertex_kind == 'unconfigured' and api_kind == 'quota' else vertex_kind
            raise GeminiHeld(kind, f'{api_error}\nThrough Vertex AI: {err}',
                             retryable=vertex_kind != 'unconfigured') from err
        return 'vertex'


def gemini_raw_take(text: str, cfg: GeminiSettings, cache_dir: Path, gemini: GeminiTts) -> tuple[Path, GeminiPath]:
    """The Gemini take for this text, model, voice and style, as a 48 kHz WAV, and the service that made it. Cached
    by those four only, so a take made through either service is reused by both."""
    voice_key = {'model': cfg['model'], 'voice': cfg['voice'], 'style': cfg['style']}
    raw_tag = hashlib.sha256(json.dumps([text, voice_key], sort_keys=True).encode()).hexdigest()[:16]
    raw = cache_dir / f'{raw_tag}.gemini.wav'
    via_file = cache_dir / f'{raw_tag}.gemini.via'
    if raw.exists():
        # Takes cached before Vertex AI was added have no .via file and came from the Gemini API.
        return raw, read_gemini_path(via_file.read_text().strip() if via_file.exists() else 'gemini-api', str(via_file))
    via = gemini.take(text, cfg, raw)
    via_file.write_text(via + '\n')
    print(f"  new Gemini take {raw_tag} ({len(text)} chars, {cfg['voice']} through {GEMINI_PATHS[via]})", flush=True)
    return raw, via


def read_gemini_path(value: object, what: str) -> GeminiPath:
    path = expect_str(value, what)
    if path == 'gemini-api':
        return 'gemini-api'
    if path == 'vertex':
        return 'vertex'
    raise SchemaError(f'{what} must be gemini-api or vertex, not {path!r}')


def read_alignment(value: object, what: str) -> Alignment:
    d = expect_dict(value, what)
    return {'characters': str_list(d.get('characters'), f"{what}['characters']"),
            'character_start_times_seconds': list_of(d.get('character_start_times_seconds'), expect_number,
                                                     f"{what}['character_start_times_seconds']"),
            'character_end_times_seconds': list_of(d.get('character_end_times_seconds'), expect_number,
                                                   f"{what}['character_end_times_seconds']")}


def read_take_meta(path: Path) -> TakeMeta:
    """A cached take's build/voice/<hash>.json, checked. Only the keys the engine reads back are kept."""
    what = str(path)
    d = expect_dict(read_json(path), what)
    meta: TakeMeta = {'text': field(d, 'text', expect_str, what),
                      'alignment': field(d, 'alignment', read_alignment, what)}
    if 'cut_after' in d:
        meta['cut_after'] = optional_number(d['cut_after'], f"{what}['cut_after']")
    if 'via' in d:
        meta['via'] = read_gemini_path(d['via'], f"{what}['via']")
    return meta


def read_tts_reading(value: object, what: str) -> TtsReading:
    d = expect_dict(value, what)
    respell = d.get('respell')
    return {'meaning': field(d, 'meaning', expect_str, what),
            'respell': None if respell is None else expect_str(respell, f"{what}['respell']")}


def read_tts_warning(value: object, what: str) -> TtsWarning:
    d = expect_dict(value, what)
    return {'level': field(d, 'level', expect_str, what), 'word': field(d, 'word', expect_str, what),
            'context': field(d, 'context', expect_str, what),
            'readings': list_of(d.get('readings'), read_tts_reading, f"{what}['readings']")}


def read_tts_chunk(value: object, what: str) -> TtsChunk:
    d = expect_dict(value, what)
    return {'spoken': field(d, 'spoken', expect_str, what),
            'paragraph_start': field(d, 'paragraph_start', expect_bool, what)}


def request_external_take(text: str, cache_dir: Path, cfg: ExternalSettings, project_dir: Path,
                          gemini: GeminiTts) -> tuple[TakeMeta, Path]:
    """A Gemini or pre-rendered take, cached by text and settings, with word times from a local recognizer."""
    key: dict[str, object] = dict(cfg)
    if cfg['engine'] == 'file':
        src = (project_dir / cfg['file']).resolve()
        if not src.exists():
            raise SystemExit(f'narration file not found: {src}')
        key['sha'] = hashlib.sha256(src.read_bytes()).hexdigest()
    tag = hashlib.sha256(json.dumps([text, key], sort_keys=True).encode()).hexdigest()[:16]
    meta, wav = cache_dir / f'{tag}.json', cache_dir / f'{tag}.wav'
    if meta.exists() and wav.exists():
        print(f'  cached take {tag}', flush=True)
        return read_take_meta(meta), wav
    raw = cache_dir / f'{tag}.raw.wav'
    via: GeminiPath | None = None
    if cfg['engine'] == 'gemini':
        raw, via = gemini_raw_take(text, cfg, cache_dir, gemini)
    else:
        subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', str(src), '-ac', '1', '-ar', str(RATE), str(raw)], check=True)
    tempo = float(cfg.get('tempo', 1.0))
    chain = [f'atempo={tempo}'] if abs(tempo - 1) > 1e-3 else []
    if cfg['engine'] == 'gemini' and 'filter' in cfg:
        chain.append(cfg['filter'])
    if cfg['engine'] == 'gemini' and 'level' in cfg:  # every take at one level, so the voices match each other
        chain.append(f"loudnorm=I={cfg['level']}:TP=-2:LRA=7")
    filters = ['-af', ','.join(chain)] if chain else []
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', str(raw), *filters, '-ac', '1', '-ar', str(RATE), str(wav)],
                   check=True)
    text_file = cache_dir / f'{tag}.txt'
    text_file.write_text(text)
    res = subprocess.run([sys.executable, str(Path(__file__).parent / 'align.py'), str(wav), str(text_file)],
                         capture_output=True, text=True)
    if res.returncode != 0:
        raise SystemExit(f'word alignment failed: {res.stderr[-600:]}')
    print('  ' + res.stderr.strip().splitlines()[-1], flush=True)
    out = read_align_result(res.stdout)
    take: TakeMeta = {'text': text, 'alignment': alignment_from_words(text, out['words']), 'external': key,
                      'cut_after': out['cut_after']}
    if via:
        take['via'] = via
    meta.write_text(json.dumps(take))
    return read_take_meta(meta), wav


def request_take(text: str, cache_dir: Path, tts: TtsSettings, external: ExternalSettings | None,
                 project_dir: Path, backend: str, gemini: GeminiTts) -> tuple[TakeMeta, Path]:
    if external:
        return request_external_take(text, cache_dir, external, project_dir, gemini)
    if backend == 'tts':
        return request_tts_take(text, cache_dir, tts)
    if backend != 'elevenlabs':
        raise SystemExit(f'NARRATION_BACKEND must be elevenlabs, gemini or tts, not {BACKEND!r}')
    tag = hashlib.sha256(json.dumps([text, VOICE_ID, MODEL, SETTINGS]).encode()).hexdigest()[:16]
    meta, mp3 = cache_dir / f'{tag}.json', cache_dir / f'{tag}.mp3'
    if not (meta.exists() and mp3.exists()):
        key = require_key()
        body = json.dumps({'text': text, 'model_id': MODEL, 'voice_settings': SETTINGS}).encode()
        req = urllib.request.Request(
            f'https://api.elevenlabs.io/v1/text-to-speech/{VOICE_ID}/with-timestamps?output_format=mp3_44100_128',
            data=body, headers={'xi-api-key': key, 'Content-Type': 'application/json'})
        try:
            with urllib.request.urlopen(req, timeout=600) as resp:
                data = expect_dict(json.loads(resp.read()), 'ElevenLabs response')
        except urllib.error.HTTPError as e:
            raise SystemExit(f'ElevenLabs returned HTTP {e.code}: {e.read().decode(errors="replace")[:300]}')
        except urllib.error.URLError as e:
            raise SystemExit(f'could not reach ElevenLabs: {e.reason}')
        mp3.write_bytes(base64.b64decode(field(data, 'audio_base64', expect_str, 'ElevenLabs response')))
        # The alignment is stored as ElevenLabs sent it and checked when the take is read back.
        meta.write_text(json.dumps({'text': text, 'alignment': data['alignment']}))
        print(f'  new take {tag} ({len(text)} chars)', flush=True)
    else:
        print(f'  cached take {tag}', flush=True)
    return read_take_meta(meta), mp3


def request_tts_take(text: str, cache_dir: Path, tts: TtsSettings) -> tuple[TakeMeta, Path]:
    """A take from the shared TTS service, with an ElevenLabs-shaped alignment built from its word times."""
    tag = hashlib.sha256(json.dumps([text, 'tts', tts]).encode()).hexdigest()[:16]
    meta, wav = cache_dir / f'{tag}.json', cache_dir / f'{tag}.wav'
    if meta.exists() and wav.exists():
        print(f'  cached take {tag}', flush=True)
        return read_take_meta(meta), wav
    body = {'text': text, 'timings': True, **{k: v for k, v in tts.items() if v != ''}}
    try:
        req = urllib.request.Request(f'{TTS_URL}/v1/speech', data=json.dumps(body).encode(),
                                     headers={'Content-Type': 'application/json'})
        # The service queues behind Plex and other heavy jobs, so allow a long wait.
        with urllib.request.urlopen(req, timeout=3 * 3600) as resp:
            timings = expect_dict(json.loads(resp.read()), 'TTS service response')
        url = field(timings, 'url', expect_str, 'TTS service response')
        with urllib.request.urlopen(f'{TTS_URL}{url}', timeout=600) as resp:
            wav.write_bytes(resp.read())
    except urllib.error.HTTPError as e:
        raise SystemExit(f'TTS service returned HTTP {e.code}: {e.read().decode(errors="replace")[:300]}')
    except urllib.error.URLError as e:
        raise SystemExit(f'could not reach the TTS service at {TTS_URL}: {e.reason}')
    words = list_of(timings.get('words'), read_aligned_word, "TTS service response['words']")
    take: TakeMeta = {'text': text, 'alignment': alignment_from_words(text, words),
                      'tts': {k: timings.get(k) for k in ('engine', 'voice', 'instruct', 'duration', 'word_times',
                                                           'warnings')}}
    meta.write_text(json.dumps(take))
    print(f"  new take {tag} ({len(text)} chars, {timings['engine']} {timings['voice']}, "
          f"{timings['cached_chunks']}/{timings['total_chunks']} chunks cached, word times {timings['word_times']})",
          flush=True)
    for w in list_of(timings.get('warnings', []), read_tts_warning, "TTS service response['warnings']"):
        if w['level'] == 'likely':
            fixes = [r['respell'] for r in w['readings'] if r['respell']]
            print(f"  warning: {w['word']!r} is likely misread in \"{w['context']}\". Add it to SPOKEN with the "
                  f"reading you mean{', for example ' + repr({w['word']: fixes[0]}) if fixes else ''}.", flush=True)
    return read_take_meta(meta), wav


def check_take(text: str, tts: TtsSettings) -> None:
    """Print the service's spoken text and heteronym warnings for one take, without synthesis."""
    if BACKEND == 'elevenlabs':
        raise SystemExit('--check needs the TTS service or Gemini, not elevenlabs')
    body = {'text': text, 'engine': tts['engine']}
    try:
        req = urllib.request.Request(f'{TTS_URL}/v1/check', data=json.dumps(body).encode(),
                                     headers={'Content-Type': 'application/json'})
        with urllib.request.urlopen(req, timeout=60) as resp:
            out = expect_dict(json.loads(resp.read()), 'TTS check response')
    except urllib.error.HTTPError as e:
        raise SystemExit(f'TTS service returned HTTP {e.code}: {e.read().decode(errors="replace")[:300]}')
    except urllib.error.URLError as e:
        raise SystemExit(f'could not reach the TTS service at {TTS_URL}: {e.reason}')
    for c in list_of(out.get('chunks'), read_tts_chunk, "TTS check response['chunks']"):
        print(('\n' if c['paragraph_start'] else '') + c['spoken'])
    warnings = list_of(out.get('warnings'), read_tts_warning, "TTS check response['warnings']")
    for w in warnings:
        fixes = ', '.join(f"{r['meaning']}: {{{w['word']!r}: {r['respell']!r}}}" if r['respell'] else r['meaning']
                          for r in w['readings'])
        print(f"{w['level']}: {w['word']!r} in \"{w['context']}\" ({fixes})")
    likely = sum(1 for w in warnings if w['level'] == 'likely')
    print(f"{len(warnings)} heteronyms, {likely} likely misread. Fix likely ones with SPOKEN in script.py.")


def alignment_from_words(text: str, words: Sequence[AlignedWord]) -> Alignment:
    """Per-character start and end times from word times: spread evenly over each word's characters; spaces between
    words get the previous word's end."""
    starts, ends = [0.0] * len(text), [0.0] * len(text)
    covered = [False] * len(text)
    for w in words:
        n = len(w['w'])
        for k in range(n):
            i = w['offset'] + k
            if i < len(text):
                starts[i] = w['start'] + (w['end'] - w['start']) * k / n
                ends[i] = w['start'] + (w['end'] - w['start']) * (k + 1) / n
                covered[i] = True
    last = 0.0
    for i in range(len(text)):
        if covered[i]:
            last = ends[i]
        else:
            starts[i] = ends[i] = last
    return {'characters': list(text), 'character_start_times_seconds': starts, 'character_end_times_seconds': ends}


def frame_levels(pcm: bytes, hop: float = 0.01) -> tuple[list[float], float]:
    """Level in dB of each 10 ms frame of 16-bit mono PCM at RATE, and a quiet floor 30 dB under the median voiced
    level."""
    import array
    import math
    a = array.array('h', pcm[: len(pcm) // 2 * 2])
    n = int(RATE * hop)
    levels: list[float] = []
    for i in range(0, len(a) - n + 1, n):
        seg = a[i:i + n]
        levels.append(10 * math.log10(sum(v * v for v in seg) / n / 32768 ** 2 + 1e-12))
    voiced = sorted(v for v in levels if v > -60)
    floor: float = (voiced[len(voiced) // 2] - 30) if voiced else -60
    return levels, floor


def quiet_edge(levels: list[float], floor: float, t: float, direction: int, limit: float, hop: float = 0.01,
               run: int = 3) -> float:
    """From time t, step forward (direction 1) or back (-1) until `run` frames in a row sit under the floor; return
    that time, never past limit."""
    i = int(t / hop)
    quiet = 0
    while 0 <= i < len(levels) and (i * hop - limit) * direction < 0:
        quiet = quiet + 1 if levels[i] < floor else 0
        if quiet >= run:
            return (i - direction * (run - 1)) * hop
        i += direction
    return limit


SNAP = 0.1  # seconds: a first or last word time this far inside the clip's sound is moved to the sound's edge
SNAP_OVER_FLOOR = 20.0  # dB over the quiet floor that counts as the voice for SNAP (a breath before a line is under it)
SNAP_RUN = 3  # frames in a row over it


SCRAP_SECONDS = 0.15  # seconds: voice shorter than a syllable (a quick stressed one runs 0.15 s or more)
SCRAP_APART = 0.25  # seconds of no voice between such a burst and the line's speech make it a scrap
SCRAP_WORD = 3  # letters: a script word this short can be said as quickly as a scrap ("At" in 0.09 s)
SCRAP_MERGE = 8  # frames (10 ms): voice separated by a shorter dip is one stretch (the closure inside a word)


def voice_runs(levels: Sequence[float], over: float, lo: float, hi: float, hop: float = 0.01) -> list[tuple[int, int]]:
    """(first, last + 1) frame of each stretch of voice (frames over `over`) between lo and hi seconds, stretches
    closer than SCRAP_MERGE frames joined."""
    out: list[tuple[int, int]] = []
    for k in range(max(0, int(lo / hop)), min(len(levels), int(hi / hop))):
        if levels[k] <= over:
            continue
        if out and k - out[-1][1] < SCRAP_MERGE:
            out[-1] = (out[-1][0], k + 1)
        else:
            out.append((k, k + 1))
    return out


def drop_scraps(levels: Sequence[float], floor: float, lo: float, hi: float, spoken: str, first: float, last: float,
                hop: float = 0.01) -> tuple[float, float]:
    """lo and hi moved past any scrap at the clip's edges: a burst of voice shorter than a syllable and as loud as
    speech, SCRAP_APART or more from the line's speech, that is not a script word: it lies outside the line's
    aligned words (first word start, last word end), or the line's first (last) word cannot be that burst: it is
    longer than a short word, or no pause follows (precedes) it in the script. It is a bit of the neighbouring line of the take left in at the
    cut, heard as a stutter; the aligner and the first-word snap took it for the line's first word (Villisca 6:16,
    "At" put on a 0.1 s burst 1.1 s before it was said, MEDAA-436)."""
    words = spoken.split()
    if len(words) < 2:
        return lo, hi
    pause = re.compile(r'[,.;:?!\u2014\u2026"\u201d)-]$')
    runs = voice_runs(levels, floor + 12, lo, hi, hop)

    def could_be(word: str, pause_by: str) -> bool:  # a short word with a pause after (before) it can be a burst
        return len(re.sub(r'[^A-Za-z0-9]', '', word)) <= SCRAP_WORD and bool(pause.search(pause_by))

    def burst(run: tuple[int, int]) -> bool:  # short, and loud as speech (a breath stays under floor + 20)
        return (run[1] - run[0]) * hop < SCRAP_SECONDS and max(levels[run[0]:run[1]]) > floor + SNAP_OVER_FLOOR
    while len(runs) > 1 and burst(runs[0]) and (runs[1][0] - runs[0][1]) * hop >= SCRAP_APART \
            and (runs[0][1] * hop <= first + 0.02 or not could_be(words[0], words[0])):
        lo = runs[0][1] * hop + 0.02
        runs.pop(0)
    while len(runs) > 1 and burst(runs[-1]) and (runs[-1][0] - runs[-2][1]) * hop >= SCRAP_APART \
            and (runs[-1][0] * hop >= last - 0.02 or not could_be(words[-1], words[-2])):
        hi = runs[-1][0] * hop - 0.02
        runs.pop()
    return lo, hi


def snap_edges(char_t: dict[int, tuple[float, float]], spoken: str, levels: list[float], floor: float, lo: float,
               hi: float, hop: float = 0.01) -> None:
    """Move the line's first word start to where its voice starts, and its last word end to where the voice ends, when
    the recognizer put them more than SNAP away: inside the voice (it sometimes gives the first word no length at all,
    at the second word's start) or on a breath before it. Captions then start on the voice, and pauses measure the real silence (MEDAA-389).
    A scrap at the clip's edge (drop_scraps) is not the voice."""
    idx = [i for i in sorted(char_t) if not spoken[i].isspace()]
    if not idx:
        return
    voiced = floor + SNAP_OVER_FLOOR  # a breath before the first word sits under this; speech is well over it
    # a scrap of the neighbouring line at the clip's edge is not the line's first or last word
    a, b = drop_scraps(levels, floor, lo, hi, spoken, char_t[idx[0]][0] + lo, char_t[idx[-1]][1] + lo, hop)
    span = range(int(a / hop), min(len(levels), int(b / hop) + 1))
    # the voice: SNAP_RUN frames in a row over `voiced` (a breath's short peaks do not count)
    loud = [k for k in span if all(levels[j] > voiced for j in range(k, min(len(levels), k + SNAP_RUN)))
            or all(levels[j] > voiced for j in range(max(0, k - SNAP_RUN + 1), k + 1))]
    if not loud:
        return
    onset, offset = loud[0] * hop - lo, (loud[-1] + 1) * hop - lo
    first, last = idx[0], idx[-1]
    if abs(char_t[first][0] - onset) > SNAP:  # late (no length) or early (on a breath before the voice)
        char_t[first] = (max(0.0, onset), max(char_t[first][1], onset))
    if abs(offset - char_t[last][1]) > SNAP:
        char_t[last] = (min(char_t[last][0], offset), offset)


ONSET_SPEECH_DB = 15.0  # dB over the quiet floor that speech reaches and a breath doesn't


def refine_onsets(text: str, starts: list[float], ends: list[float], levels: Sequence[float], floor: float,
                  hop: float = 0.01, breath: bool = False, skip: Collection[int] = ()) -> list[float]:
    """Word starts after a pause, moved to where the speech starts. Aligners often give the pause before a sentence
    (or after a comma) to the next word, so a caption or cue on that word came up to half a second early (MEDAA-323:
    "Electricity" at 209.47 s, said at 209.98 s). For each word after . ? ! , ; : or a closing quote the start moves to
    the first voiced frame after a run of at least 80 ms under the quiet floor inside the word's aligned span. With
    breath, a breath is not the onset either: voiced frames that don't reach ONSET_SPEECH_DB over the floor within
    80 ms count as quiet (MEDAA-428: "and" after a comma captioned at a breath 0.65 s before the word). Words at the
    indices in skip (a line's first word, where the cut handles the breath) stay as they are."""
    for m in re.finditer(r'\S+', text):
        i0, i1 = m.start(), m.end() - 1
        if i0 in skip:
            continue
        before = text[:i0].rstrip()
        if not before or before[-1] not in '.?!,;:"”':
            continue
        # with breath, the search runs on into the next word when the word's own span has no speech in it: the
        # aligner put the whole word in the breath
        nxt = re.compile(r'\S+').search(text, m.end())
        own = levels[max(0, int(starts[i0] / hop)):int(ends[i1] / hop) + 1]
        in_breath = breath and nxt is not None and (not own or max(own) < floor + ONSET_SPEECH_DB)
        last = ends[nxt.end() - 1] if in_breath and nxt else ends[i1]
        a, b = int(starts[i0] / hop), int(min(last, starts[i0] + 1.0) / hop)
        quiet, onset = 0, None
        for k in range(max(a, 0), min(b, len(levels))):
            if levels[k] < floor or breath and max(levels[k:k + 8]) < floor + ONSET_SPEECH_DB:
                quiet += 1
            elif quiet >= 8:
                onset = k * hop
                break
            else:
                quiet = 0
        if onset is not None and onset - starts[i0] > 0.08:
            if breath and onset > ends[i0]:  # the word's first letters were aligned in the breath: they move onto the voice
                for i in range(i0, i1 + 1):
                    starts[i], ends[i] = max(starts[i], onset - 0.02), max(ends[i], onset)
            starts[i0] = min(onset - 0.02, ends[i0])
    return starts


PAUSE_RUN = 12  # frames (10 ms): the quiet a pause between lines has; a stop consonant's closure is shorter


def line_edge(levels: list[float], floor: float, t: float, direction: int, limit: float) -> float:
    """Where a line's audio starts (direction -1) or ends (1), searching from its aligned word edge t. The edge is
    the first stretch of PAUSE_RUN quiet frames, so the short silence inside a word (the closure of the "c" in
    "Doctors") is not taken for the pause before it when the aligner put the word's start late; only when no such
    pause lies before the limit does a 3-frame quiet count (MEDAA-389: a context-read take lost "Doc-")."""
    edge = quiet_edge(levels, floor, t, direction, limit, run=PAUSE_RUN)
    if edge != limit:
        return edge
    return quiet_edge(levels, floor, t, direction, limit)


def decode_pcm(mp3: Path, gain_db: float = 0.0) -> bytes:
    """Decode to 16-bit mono PCM at RATE, gain_db louder."""
    gain = ['-af', f'volume={gain_db:.2f}dB'] if abs(gain_db) > 0.005 else []
    return subprocess.run(['ffmpeg', '-v', 'error', '-i', str(mp3), *gain, '-ac', '1', '-ar', str(RATE), '-f', 's16le',
                           '-'], check=True, capture_output=True).stdout


def looped(tone: bytes, samples: int) -> bytes:
    """samples of 16-bit PCM from the tone, repeated; silence without a tone."""
    if samples <= 0:
        return b''
    if not tone:
        return b'\x00\x00' * samples
    return (tone * (samples // (len(tone) // 2) + 1))[:2 * samples]


def mix_ramp(audio: bytearray, at: int, tone: bytes, rising: bool) -> None:
    """Add tone (16-bit PCM) into audio from sample `at`, fading in (rising) or out over its length."""
    import array
    a = array.array('h', bytes(audio[2 * at:2 * at + len(tone)]))
    b = array.array('h', tone[:2 * len(a)])
    n = len(b)
    for k in range(n):
        g = (k + 1) / n if rising else 1 - k / n
        a[k] = max(-32768, min(32767, a[k] + int(b[k] * g)))
    audio[2 * at:2 * at + 2 * n] = a.tobytes()


def join_overlap(audio: bytearray, prev: tuple[float, Clip], cur: tuple[float, Clip], fade: int) -> None:
    """Lay a clip that starts before the previous clip ends at its own time: the two are joined at the middle of the
    quiet between the previous line's last word and this line's first, the previous clip fading out and this one in
    over `fade` samples there. Appending it after the previous clip instead put the voice up to 0.5 s later than
    timeline.json, so captions, cues and qc pace read times the audio did not have (curved-dams l4, MEDAA-531)."""
    import array
    (pt, pclip), (t, clip) = prev, cur
    last_word = pt + max(e for _, e in pclip.chars.values())
    first_word = t + min(s for s, _ in clip.chars.values())
    at = int(round(t * RATE))
    cut = int(round((last_word + first_word) / 2 * RATE))
    cut = max(at, min(cut, len(audio) // 2, at + len(clip.pcm) // 2 - fade))
    n = min(fade, len(audio) // 2 - cut)
    head = array.array('h', bytes(audio[2 * cut:2 * (cut + n)]))
    rest = array.array('h', clip.pcm[2 * (cut - at):])
    for i in range(n):  # the previous clip fades out as this one fades in
        g = (i + 1) / (n + 1)
        rest[i] = max(-32768, min(32767, int(head[i] * (1 - g) + rest[i] * g)))
    del audio[2 * cut:]
    audio += rest.tobytes()


def lay_audio(placed: Sequence[tuple[float, Clip]], seconds: float) -> bytes:
    """The narration track: each clip at its start, the time between clips filled with room tone (the earlier take's
    up to the middle of a gap between two takes, then the later one's), and the tone crossfaded with each clip's fade
    in and out, so the voice's background runs on under every join."""
    audio = bytearray()
    fade = int(CLIP_FADE * RATE)
    for k, (t, clip) in enumerate(placed):
        at = int(round(t * RATE))
        need = at - len(audio) // 2
        if need < 0 and k:  # this clip starts inside the previous one (a negative lead, a long breath head)
            join_overlap(audio, placed[k - 1], (t, clip), fade)
            continue
        before = placed[k - 1][1].tone if k else clip.tone
        if need > 0:
            first = need // 2 if before != clip.tone else need
            if k and before:  # the tone fades in under the end of the previous clip
                tail = min(fade, len(audio) // 2)
                mix_ramp(audio, len(audio) // 2 - tail, looped(before, tail), True)
            audio += looped(before, first) + looped(clip.tone, need - first)
        start = len(audio) // 2
        audio += clip.pcm
        if need > 0 and clip.tone:  # and fades out under the start of this clip
            mix_ramp(audio, start, looped(clip.tone, min(fade, len(clip.pcm) // 2)), False)
    end = int(round(seconds * RATE)) - len(audio) // 2
    if end > 0:
        last = placed[-1][1].tone if placed else b''
        if placed and last:
            tail = min(fade, len(audio) // 2)
            mix_ramp(audio, len(audio) // 2 - tail, looped(last, tail), True)
        audio += looped(last, end)
    return bytes(audio)


def headroom(pcm: bytes) -> float:
    """dB a take can be raised before its loudest sample reaches -1 dBFS (a quiet take is raised only that far)."""
    import array
    import math
    peak = max((abs(v) for v in array.array('h', pcm[: len(pcm) // 2 * 2])), default=0)
    return -1.0 - 20 * math.log10(max(peak, 1) / 32768)


TAKE_SPEECH_DB = -20.0  # every take's voiced frames are brought to this mean level, so takes join without a jump
CLIP_FADE = 0.03  # seconds: each line's clip fades in and out over this, crossfaded with the room tone
TONE_SECONDS = 1.5  # the most room tone kept from a take


def speech_level(levels: Sequence[float], floor: float) -> float | None:
    """The mean level in dB of a take's voiced frames (20 dB or more over its quiet floor), or None without any."""
    import math
    voiced = [10 ** (v / 10) for v in levels if v > floor + 20]
    return 10 * math.log10(sum(voiced) / len(voiced)) if voiced else None


def room_tone(pcm: bytes, levels: Sequence[float], floor: float, hop: float = 0.01) -> bytes:
    """A take's room tone: its quiet stretches (frames among the quietest fifth that are not digital silence, at least
    10 dB under the speech floor, 50 ms or longer, their edges trimmed) joined, up to TONE_SECONDS. The layout fills the time between lines with it, so the
    voice's background does not switch off between lines (Villisca: every one of 147 line joins dropped from about
    -63 dB to digital silence). b'' for a take with no tone, whose pauses are already silent."""
    sound = sorted(v for v in levels if v > -90.0)
    if not sound:
        return b''
    quiet = min(sound[len(sound) // 5] + 3.0, floor + 10.0)
    n = int(RATE * hop)
    out = bytearray()
    run: list[int] = []
    for i, v in enumerate([*levels, 0.0]):
        if -90.0 < v < quiet:
            run.append(i)
            continue
        if len(run) >= 5:
            out += pcm[2 * n * (run[0] + 1):2 * n * run[-1]]
            if len(out) >= 2 * TONE_SECONDS * RATE:
                break
        run = []
    return bytes(out[:2 * int(TONE_SECONDS * RATE)]) if len(out) >= 2 * 0.3 * RATE else b''


def char_times(alignment: Alignment, text: str) -> tuple[list[float], list[float]]:
    chars = alignment['characters']
    starts, ends = alignment['character_start_times_seconds'], alignment['character_end_times_seconds']
    if ''.join(chars) != text:
        raise SystemExit(f'alignment text differs from the request ({len(chars)} vs {len(text)} chars)')
    return starts, ends


def caption_chunks(caption: str, max_len: int = 86) -> list[str]:
    """Split one line's caption into display chunks at sentence ends, then at the best phrase break
    (engine/phrases.py)."""
    sentences = re.split(r'(?:(?<=[.!?])|(?<=[.!?]["”’)]))\s+', caption)
    chunks: list[str] = []
    for s in (x.strip() for x in sentences if x.strip()):
        while len(s) > max_len:
            cut = phrases.best_text_break(s, max_len)
            chunks.append(s[:cut].strip())
            s = s[cut:].strip()
        chunks.append(s)
    return chunks


CAPTION_MAX_SECONDS = 6.5  # a caption chunk on screen longer than this is split at a phrase break


def split_slow_chunks(chunk_times: list[tuple[str, float]], r: LineRecord, t: float,
                      ct: Mapping[int, tuple[float, float]], line_end: float) -> list[tuple[str, float]]:
    """Caption chunks that would stay on screen longer than CAPTION_MAX_SECONDS (a slow, paused line), each split in
    two at its best phrase break and timed to the spoken word that starts the second part. qc captions fails a
    caption over 7 s (MEDAA-323: a 7.2 s caption)."""
    out: list[tuple[str, float]] = []
    for ci, (chunk, cs) in enumerate(chunk_times):
        ce = chunk_times[ci + 1][1] if ci + 1 < len(chunk_times) else line_end + CAPTION_HOLD
        if ce - cs <= CAPTION_MAX_SECONDS or len(chunk) < 30:
            out.append((chunk, cs))
            continue
        cut = phrases.best_text_break(chunk, len(chunk) - 12)
        a, b = chunk[:cut].strip(), chunk[cut:].strip()
        at = r.caption.find(chunk) + chunk.find(b, len(a))
        sp = spoken_at(r.cmap, at)
        sp = next((j for j in range(sp, len(r.spoken)) if not r.spoken[j].isspace()), sp)
        out.extend([(a, cs), (b, t + ct[sp][0])])
    return out


def merge_fast_chunks(chunk_times: list[tuple[str, float]], words: list[CaptionWord], line_end: float, max_len: int,
                      min_seconds: float, max_cps: float) -> list[tuple[str, float]]:
    """One line's caption chunks with none on screen under min_seconds, none read faster than max_cps characters a
    second and no word left alone, where the words allow (MEDAA-519, the board's Chicago 1987 Short: "and then the
    signal" for 0.69 s, "though nothing in the case" at 30 a second, "twenty-second," alone). The worst chunk and
    its neighbours are cut again at the word breaks that read best: merged into one when that fits max_len, else
    split at another break. A new break comes after punctuation, before a word that opens a phrase or before the verb
    of a long subject, never inside a phrase, a number or a name (phrases.GLUE_COST), and no chunk
    grows past max_len or CAPTION_MAX_SECONDS. A chunk ends where the next one starts; the line's last one
    CAPTION_HOLD after the line."""
    n = len(words)
    if n < 2 or len(chunk_times) < 2 or sum(len(c.split()) for c, _ in chunk_times) != n:
        return chunk_times
    starts, k = [], 0
    for c, _ in chunk_times:
        starts.append(k)
        k += len(c.split())
    old = set(starts)

    def text(a: int, b: int) -> str:
        return ' '.join(w['w'] for w in words[a:b])

    def seconds(a: int, b: int) -> float:
        return (words[b]['start'] if b < n else line_end + CAPTION_HOLD) - words[a]['start']

    def bad(a: int, b: int) -> float:
        d = max(seconds(a, b), 0.001)
        return (30 * max(0.0, min_seconds - d) + max(0.0, len(text(a, b)) / d - max_cps) + (5.0 if b - a == 1 else 0.0)
                + 30 * max(0.0, d - CAPTION_MAX_SECONDS))

    def new_break_ok(a: int, m: int) -> bool:
        # after punctuation, before a word that opens a phrase ("... nothing | in the case files"), or before the verb
        # of a subject of four words or more ("The people who worked at Channel 11 | have a guess"), and never inside
        # a phrase, a number or a name
        left, right = words[m - 1]['w'], words[m]['w']
        after = words[m + 1]['w'] if m + 1 < n else ''
        return (phrases.break_cost(left, right) < phrases.GLUE_COST
                and (bool(phrases.CLOSING.search(left)) or phrases.opens_phrase(right, after)
                     or (phrases.bare(right) in phrases.CLAUSE_VERBS and m - clause_start(a, m) >= 4)))

    def clause_start(a: int, m: int) -> int:
        return next((k for k in range(m - 1, a, -1) if phrases.CLOSING.search(words[k - 1]['w'])), a)

    def cuts_of(lo: int, hi: int, parts: int) -> list[list[int]]:
        inner = range(lo + 1, hi)
        if parts == 1:
            return [[]]
        if parts == 2:
            return [[m] for m in inner]
        return [[m, k] for m in inner for k in inner if k > m]

    for _ in range(4 * len(starts)):
        edges = starts + [n]
        spans = list(zip(edges, edges[1:]))
        worst = sorted((i for i, (a, b) in enumerate(spans) if bad(a, b) > 0), key=lambda i: -bad(*spans[i]))
        changed = False
        for i in worst:
            lo_i, hi_i = max(0, i - 1), min(len(spans) - 1, i + 1)
            lo, hi = spans[lo_i][0], spans[hi_i][1]
            before = sum(bad(a, b) for a, b in spans[lo_i:hi_i + 1])
            best: tuple[float, float, float, list[int]] | None = None
            for parts in range(1, hi_i - lo_i + 2):
                for cuts in cuts_of(lo, hi, parts):
                    bounds = [lo, *cuts, hi]
                    pieces = list(zip(bounds, bounds[1:]))
                    if any(len(text(a, b)) > max_len for a, b in pieces):
                        continue
                    cost = sum(phrases.break_cost(words[m - 1]['w'], words[m]['w']) for m in cuts)
                    if any(m not in old and not new_break_ok(a, m) for a, m in zip(bounds, cuts)):
                        continue
                    after = sum(bad(a, b) for a, b in pieces)
                    even = max(seconds(a, b) for a, b in pieces) - min(seconds(a, b) for a, b in pieces)
                    key = (round(after, 3), cost, even, cuts)
                    if after < before - 1e-6 and (best is None or key[:3] < best[:3]):
                        best = key
            if best is not None:
                starts = sorted(set(starts) - set(range(lo + 1, hi)) | set(best[3]))
                changed = True
                break
        if not changed:
            break
    edges = starts + [n]
    return [(text(a, b), words[a]['start']) for a, b in zip(edges, edges[1:])]


def line_words(r: LineRecord, t: float, ct: Mapping[int, tuple[float, float]], nonspace: list[int]) -> list[CaptionWord]:
    """The words of a line's caption, each timed from its spoken form's first character to its last."""
    cwords: list[CaptionWord] = []
    for m in re.finditer(r'\S+', r.caption):
        sp = spoken_at(r.cmap, m.start())
        sp = next((j for j in range(sp, len(r.spoken)) if not r.spoken[j].isspace()), nonspace[-1])
        sp_end = sp  # the last character of this word's spoken form
        while sp_end + 1 < len(r.spoken) and not r.spoken[sp_end + 1].isspace():
            sp_end += 1
        cwords.append({'w': m.group(), 'start': round(t + ct[sp][0], 3), 'end': round(t + ct[sp_end][1], 3)})
    return cwords


def estimate_clip(spoken: str) -> Clip:
    """A silent stand-in for a spoken line: per-character times from word length and punctuation pauses."""
    chars: dict[int, tuple[float, float]] = {}
    t = 0.06
    for m in re.finditer(r'\S+', spoken):
        word = m.group()
        dur = 0.12 + 0.052 * len(re.sub(r'\W', '', word)) * (2.6 / WORDS_PER_SECOND)
        for k in range(m.start(), m.end()):
            frac = (k - m.start()) / len(word)
            chars[k] = (t + dur * frac, t + dur * (frac + 1 / len(word)))
        t += dur
        end = word[-1]
        pause = 0.3 if end in '.!?:;' else 0.15 if end in ',)' else 0.0
        for k in range(m.end(), len(spoken)):
            if not spoken[k].isspace():
                break
            chars[k] = (t, t + pause)
        t += pause
    return Clip(pcm=b'\x00\x00' * int((t + 0.2) * RATE), seconds=t + 0.2, chars=chars)


def short_chunks(words: list[CaptionWord], max_words: int = 3, max_chars: int = 18) -> list[list[CaptionWord]]:
    """Group a line's caption words into chunks of 1 to max_words words. A chunk ends after punctuation, never on a
    word that opens the next phrase, takes a lone lead-in word ("Now,") into the phrase after it when that fits, and
    avoids leaving a single word behind when a line has four or five words left."""
    chunks: list[list[CaptionWord]] = []
    i = 0
    while i < len(words):
        take = 1
        while (take < max_words and i + take < len(words)
               and not re.search(r'[.,!?;:]$', words[i + take - 1]['w'])
               and len(' '.join(w['w'] for w in words[i:i + take + 1])) <= max_chars):
            take += 1
        # a lone lead-in word ("Now,", "So,") would flash by alone: join it to the phrase after it when the whole
        # phrase, up to its own punctuation, still fits in one chunk
        if take == 1 and words[i]['w'].endswith(','):
            j = i + 1
            while j < len(words) and j - i < max_words and (j == i + 1 or not re.search(r'[.,!?;:]$', words[j - 1]['w'])):
                j += 1
            if (j > i + 1 and re.search(r'[.,!?;:]$', words[j - 1]['w'])
                    and len(' '.join(w['w'] for w in words[i:j])) <= max_chars):
                take = j - i
        # do not end a chunk on a word that opens the next phrase ("You turn a | handle"): hand it to the next chunk
        while take > 1 and i + take < len(words) and phrases.opens_phrase(words[i + take - 1]['w'],
                                                                           words[i + take]['w']):
            take -= 1
        rest = len(words) - i - take
        if rest == 1 and take == max_words and not re.search(r'[.,!?;:]$', words[i + take - 1]['w']):
            take -= 1  # 3 + 1 becomes 2 + 2
        chunks.append(words[i:i + take])
        i += take
    return chunks


CAPTION_BRIDGE = 0.6  # seconds: a shorter gap between two captions is closed, so the caption does not blink off
CAPTION_HOLD = 0.25  # seconds a caption stays after its last word when the next one is further away
CAPTION_MAX_ON_SCREEN = 6.8  # a bridge never stretches a caption past this (qc captions fails one over 7 s)


def caption_spans(spans: Sequence[tuple[float, float]], duration: float, loop: bool) -> list[tuple[float, float]]:
    """The on-screen times of a list of captions, from each caption's first word start to its last word end, for
    either caption layout. Each stays until the next starts when the gap is under CAPTION_BRIDGE, else
    CAPTION_HOLD more; none overlaps the next. In a looping video the last caption holds to the final frame and the
    first starts on frame 0 when its word is close to it, so the seam has no caption gap."""
    out: list[tuple[float, float]] = []
    for i, (s, e) in enumerate(spans):
        nxt = spans[i + 1][0] if i + 1 < len(spans) else None
        if nxt is None:
            end = duration if loop else min(e + CAPTION_HOLD, duration)
        elif nxt - e < CAPTION_BRIDGE and nxt - s <= CAPTION_MAX_ON_SCREEN:
            end = nxt
        else:
            end = min(e + CAPTION_HOLD, nxt)
        out.append((s, max(s, end)))
    if loop and out and out[0][0] < 0.3:
        out[0] = (0.0, out[0][1])
    return [(round(s, 3), round(e, 3)) for s, e in out]


def loudness_envelope(wav: Path, fps: int = 30, lo: float = -42.0, hi: float = -14.0) -> Envelope:
    """Narration level per video frame, 0 (silent) to 1 (loud), for mouth movement in scenes."""
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', str(wav), '-ac', '1', '-ar', '16000', '-f', 's16le', '-'],
                         capture_output=True, check=True).stdout
    import array
    import math
    pcm = array.array('h', raw)
    n = 16000 // fps
    vals: list[float] = []
    for i in range(0, len(pcm), n):
        seg = pcm[i:i + n]
        e = sum(v * v for v in seg) / max(1, len(seg))
        db = 10 * math.log10(e / 32768 ** 2 + 1e-12)
        vals.append(round(min(1.0, max(0.0, (db - lo) / (hi - lo))), 3))
    return {'fps': fps, 'values': vals}


MAX_CUE_SECONDS = 6.0  # an upload caption longer than this is split (MEDAA-322 review: an 11.9 s opening cue)
CLAUSE_START = {'where', 'until', 'who', 'which', 'when', 'while', 'because', 'but', 'after', 'before', 'and'}
MIN_CUE_SECONDS = 1.0  # a cue shorter than this joins the next sentence when they fit (qc captions: under 0.83 s)
MAX_CUE_CPS = 18.0  # or one read faster than this many characters a second (qc captions fails over 20)


def split_cue(ws: list[Word], width: int, max_s: float = MAX_CUE_SECONDS) -> list[list[Word]]:
    """Split one sentence's words into caption cues of at most `max_s` seconds and two lines of `width`
    characters, choosing all the breaks together: the fewest cues, breaks at commas and clause words, never inside a
    phrase, a number or a name (phrases.break_cost), not between a name and its age ("Katherine, | ten"), cues of
    even length, and no cue of one or two words or under MIN_CUE_SECONDS when the sentence has more (Villisca
    rework: greedy breaks left "the night." alone and split "Katherine, ten")."""
    def fits(chunk: list[Word]) -> bool:
        return (chunk[-1]['end'] - chunk[0]['start'] <= max_s
                and len(' '.join(x['w'] for x in chunk)) <= 2 * width)
    if fits(ws):
        return [ws]
    n = len(ws)

    def cut_cost(k: int) -> float:  # a break before ws[k]
        left, right = ws[k - 1]['w'], ws[k]['w']
        c = phrases.break_cost(left, right)
        if not phrases.CLOSING.search(left):
            c += 30 if phrases.bare(right) in CLAUSE_START else 60  # a break with no comma
        elif phrases.bare(right).split('-')[0] in phrases.NUMBER_WORDS:
            c += 80  # a name and its age, a date and its year
        return c

    def piece_cost(j: int, i: int) -> float:
        dur = ws[i - 1]['end'] - ws[j]['start']
        c = 40 + 30 * (dur / max_s) ** 2
        if i - j <= 2:
            c += 400
        if dur < MIN_CUE_SECONDS:
            c += 150
        return c
    best: list[tuple[float, int]] = [(0.0, 0)] + [(math.inf, 0)] * n
    for i in range(1, n + 1):
        for j in range(i - 1, -1, -1):
            if not fits(ws[j:i]):
                if i - j > 1:
                    break
                cost = best[j][0] + piece_cost(j, i) + (cut_cost(j) if j else 0) + 1000  # one word too long
            else:
                cost = best[j][0] + piece_cost(j, i) + (cut_cost(j) if j else 0)
            if cost < best[i][0]:
                best[i] = (cost, j)
    out: list[list[Word]] = []
    i = n
    while i > 0:
        j = best[i][1]
        out.append(ws[j:i])
        i = j
    return out[::-1]


def sentence_end(word: str) -> bool:
    """A word that ends a sentence: it ends in . ! or ?, and is not an initial or a title ("F." in "F. F. Jones",
    "Dr."), which left a one-word cue (MEDAA-389)."""
    return bool(re.search(r'[.!?]["”’)]?$', word)) and not re.fullmatch(r'[A-Z]\.|(?:Mr|Mrs|Dr|Rev|St)\.', word)


def write_upload_srt(path: Path, lines: list[TimelineLine], words: list[Word], duration: float,
                     width: int = 42) -> None:
    """Closed captions for upload: one cue per sentence (two sentences when both are short), split at clause marks
    into cues of at most MAX_CUE_SECONDS, each starting on its first word, at most two lines of `width` characters,
    no overlaps, nothing past the end of the video."""
    cues: list[Caption] = []
    for line in lines:
        ws = [w for w in words if w['line'] == line['id']]
        sentence: list[Word] = []
        for w in ws:
            sentence.append(w)
            if sentence_end(w['w']) or w is ws[-1]:
                for part in split_cue(sentence, width):
                    text = re.sub(r'\s+', ' ', ' '.join(x['w'] for x in part))
                    prev = cues[-1] if cues else None
                    # a short sentence joins the next one in a cue: on one line when both are short, or on two lines
                    # when the earlier cue alone would be too brief or too fast to read (MEDAA-389: "It was locked."
                    # on screen 0.66 s)
                    brief = prev is not None and (prev['end'] - prev['start'] < MIN_CUE_SECONDS
                                                  or len(prev['text']) / max(0.1, prev['end'] - prev['start'] + 0.3)
                                                  > MAX_CUE_CPS)
                    if (prev is not None and sentence_end(prev['text'].split()[-1])
                            and part[-1]['end'] - prev['start'] <= MAX_CUE_SECONDS
                            and (len(prev['text']) + len(text) + 1 <= width and part[0]['start'] - prev['end'] < 0.4
                                 or brief and len(prev['text']) + len(text) + 1 <= 2 * width
                                 and part[0]['start'] - prev['end'] < 1.0)):
                        cues[-1]['text'] += ' ' + text
                        cues[-1]['end'] = part[-1]['end']
                    else:
                        cues.append({'start': part[0]['start'], 'end': part[-1]['end'], 'text': text})
                sentence = []
    # Each cue stays 0.3 s after its last word, and a cue read faster than MAX_CUE_CPS stays on into the pause
    # after it until it has had that reading time, up to 0.05 s before the next cue. A fast narrator ended many
    # cues on their last word with most of a second of pause left, at 20 to 24 characters a second (MEDAA-428).
    # A short cue ("Here is why.") also stays MIN_CUE_SECONDS in all when the pause allows (qc captions fails one
    # under 0.83 s).
    def hold(c: Caption, limit: float) -> float:
        return min(max(c['end'] + 0.3, c['start'] + len(c['text']) / MAX_CUE_CPS, c['start'] + MIN_CUE_SECONDS), limit)
    for a, b in zip(cues, cues[1:]):
        a['end'] = max(a['end'], hold(a, b['start'] - 0.05))
    if cues:
        cues[-1]['end'] = hold(cues[-1], duration)
    with open(path, 'w') as f:
        for i, c in enumerate(cues, 1):
            f.write(f"{i}\n{srt_time(c['start'])} --> {srt_time(c['end'])}\n{phrases.wrap_two_lines(c['text'], width)}\n\n")


def srt_time(t: float) -> str:
    ms = int(round(t * 1000))
    return f'{ms // 3600000:02d}:{ms // 60000 % 60:02d}:{ms // 1000 % 60:02d},{ms % 1000:03d}'


def take_separators(take: list[LineRecord], external: ExternalSettings | None, backend: str) -> list[str]:
    """What joins a take's lines: for the tts backend the lines of one scene are one paragraph (joined by a space), so
    the model phrases them together, and a blank line separates scenes; an external take is one paragraph."""
    return [' ' if external or (backend == 'tts' and b.scene == a.scene) else '\n\n'
            for a, b in zip(take, take[1:])] + ['']


def describe_voice(cfg: TtsSettings | ExternalSettings, paths: Sequence[GeminiPath] = ()) -> str:
    """The voice for timeline.json's narrated_by, with the services that made Gemini takes, for example
    'gemini Achird gemini-3.8-flash-tts (Vertex AI)'."""
    parts = [cfg['engine'], cfg.get('voice'), cfg.get('model')]
    label = ' '.join(str(p) for p in parts if p)
    used = [name for path, name in GEMINI_PATHS.items() if path in paths]
    return f"{label} ({', '.join(used)})" if used else label


def context_text(takes: list[list[LineRecord]], ti: int) -> tuple[str, str]:
    """The narrator's line before take ti and after it, read with the take and cut away again (NARRATION
    'context'), so each take starts and ends mid-flow and the read runs on across the joins."""
    prev = [r for t in takes[:ti] for r in t if not r.speaker]
    nxt = [r for t in takes[ti + 1:] for r in t if not r.speaker]
    return (prev[-1].spoken + ' ' if prev else ''), (' ' + nxt[0].spoken if nxt else '')


def narrate(takes: list[list[LineRecord]], cache: Path, tts: TtsSettings, external: ExternalSettings | None,
            backend: str, video_dir: Path, gemini: GeminiTts, speakers: Mapping[str, GeminiSettings] | None = None,
            context: bool = False) -> tuple[dict[str, Clip], list[GeminiPath], list[str]]:
    """Request each take and cut it into one PCM clip per line; also returns the service of each Gemini take and
    the cache tag of every take used. A take of a speaker's lines (VOICES) is read in that speaker's Gemini voice;
    with `context` a narrator take is requested with the narrator's neighbouring lines around it. Raises GeminiHeld
    when Gemini cannot narrate."""
    clips: dict[str, Clip] = {}
    paths: list[GeminiPath] = []
    used: list[str] = []
    for ti, take in enumerate(takes):
        seps = take_separators(take, external, backend)
        body = ''.join(r.spoken + sep for r, sep in zip(take, seps))
        speaker = take[0].speaker
        cfg = external
        if speaker and external is not None and speakers:
            cfg = speakers[speaker]
        pre, suf = context_text(takes, ti) if context and not speaker and external is not None else ('', '')
        text = pre + body + suf
        meta, mp3 = request_take(text, cache, tts, cfg, video_dir, backend, gemini)
        used.append(mp3.name.split('.', 1)[0])
        if cfg and cfg['engine'] == 'gemini':
            paths.append(meta.get('via', 'gemini-api'))  # takes cached before Vertex AI came from the Gemini API
        starts, ends = char_times(meta['alignment'], text)
        ends = list(ends)
        pcm = decode_pcm(mp3)
        n = len(pcm) // 2
        levels, floor = frame_levels(pcm)
        level = speech_level(levels, floor)
        if level is not None and abs(TAKE_SPEECH_DB - level) > 0.1:  # every take at one speech level
            gain = min(TAKE_SPEECH_DB - level, headroom(pcm))
            pcm = decode_pcm(mp3, gain)
            levels, floor = [v + gain for v in levels], floor + gain
        tone = room_tone(pcm, levels, floor)
        starts = refine_onsets(text, list(starts), ends, levels, floor)
        offset = len(pre)
        bounds: list[tuple[float, float, int]] = []
        firsts: set[int] = set()
        for r, sep in zip(take, seps):
            idx = [i for i in range(offset, offset + len(r.spoken)) if not text[i].isspace()]
            firsts.add(idx[0])
            bounds.append((starts[idx[0]], ends[idx[-1]], offset))
            offset += len(r.spoken) + len(sep)
        # inside a line, a breath after a comma or a full stop is not the next word's start either
        starts = refine_onsets(text, starts, ends, levels, floor, breath=True, skip=firsts)
        for k, (r, (s, e, off)) in enumerate(zip(take, bounds)):
            # Cut each line where its audio is actually quiet, not at the aligned word edges: recognizers often end a
            # word before its last consonant has died away, and a fixed pad clipped the final "m" of a take.
            lo_limit = 0.0 if k == 0 else (bounds[k - 1][1] + s) / 2
            hi_limit = (meta.get('cut_after') or n / RATE) if k == len(take) - 1 else (e + bounds[k + 1][0]) / 2
            if k == 0 and pre:  # halfway between the context line's last sound and this line's first
                ci = [i for i in range(len(pre)) if not text[i].isspace()]
                lo_limit = (ends[ci[-1]] + s) / 2
            if k == len(take) - 1 and suf:
                ci = [i for i in range(len(text) - len(suf), len(text)) if not text[i].isspace()]
                hi_limit = min(hi_limit, (e + starts[ci[0]]) / 2)
            lo = max(lo_limit, line_edge(levels, floor, s, -1, lo_limit) - 0.03)
            hi = min(hi_limit, line_edge(levels, floor, e, 1, hi_limit) + 0.06)
            lo, hi = max(lo, 0), min(hi, n / RATE)
            lo, hi = drop_scraps(levels, floor, lo, hi, r.spoken, s, e)
            # The aligner can also start a line's first word late (a Gemini take put "Trouble" 0.15 s and "So" 0.2 s
            # after their sound began): the caption then shows after the word is heard. Speech in the clip before the
            # aligned start moves the first word's start back onto it; speech well after it means the aligner
            # started the line in the breath, so the clip is cut just before the speech and the early characters move
            # onto it.
            onset = next((i * 0.01 for i in range(int(lo / 0.01), min(int(hi / 0.01), len(levels)))
                          if levels[i] > floor + 12), s)
            if onset - s > LATE_ONSET:
                lo = max(lo, onset - 0.08)
                for i in range(off, off + len(r.spoken)):
                    starts[i], ends[i] = max(starts[i], onset), max(ends[i], onset)
            elif s - onset > EARLY_ONSET:
                first = off + next((j for j, ch in enumerate(r.spoken) if ch.isspace()), len(r.spoken))
                for i in range(off, first):
                    starts[i] = min(starts[i], onset)
            a, b = int(lo * RATE), int(hi * RATE)
            clip = bytearray(pcm[2 * a:2 * b])
            fade = min(int(CLIP_FADE * RATE), len(clip) // 4)  # the room tone crossfades in under these
            for i in range(fade):
                for j, g in ((i, i / fade), (len(clip) // 2 - 1 - i, i / fade)):
                    v = int.from_bytes(clip[2 * j:2 * j + 2], 'little', signed=True)
                    clip[2 * j:2 * j + 2] = int(v * g).to_bytes(2, 'little', signed=True)
            char_t = {i - off: (starts[i] - lo, ends[i] - lo) for i in range(off, off + len(r.spoken))}
            snap_edges(char_t, r.spoken, levels, floor, lo, hi)
            clips[r.id] = Clip(pcm=bytes(clip), seconds=len(clip) // 2 / RATE, chars=char_t, tone=tone, take=ti)
    fill_tones(clips)
    return clips, paths, used


SILENCE_SAMPLES = int(0.005 * RATE)  # a run of digital silence this long inside a clip is filled with room tone
SILENT_AMP = 8  # samples this small (-72 dBFS) count as silence: a filtered voice (VOICES 'filter', an echo or a
                # high-pass) turns Gemini's gated zeros into a residue of 2 to 5 that is still under -90 dB a frame
TONE_RAMP = int(0.0025 * RATE)  # the filled tone fades in and out over this inside the run


def synthetic_tone(seconds: float = TONE_SECONDS, db: float = -72.0) -> bytes:
    """A quiet noise floor (db RMS) for a narration whose takes have no room tone at all (a clean TTS voice), so the
    track never falls to digital silence between lines."""
    import array
    import random
    rnd = random.Random(436)
    amp = 32768 * 10 ** (db / 20)
    smooth, out = 0.0, array.array('h')
    for _ in range(int(seconds * RATE)):  # gently low-passed noise: a soft hiss, not a bright one
        smooth = 0.6 * smooth + 0.4 * rnd.gauss(0.0, amp * 1.6)
        out.append(max(-32768, min(32767, int(smooth))))
    return out.tobytes()


def fill_silence(pcm: bytes, tone: bytes) -> bytes:
    """pcm with every run of digital silence (SILENCE_SAMPLES or longer at |sample| <= SILENT_AMP) filled with the room
    tone, faded in and out over TONE_RAMP: Gemini gates some pauses inside a take to zero (Villisca l5e, eight 30 to
    60 ms drop-outs), which is heard as the background switching off. A period filter leaves a residue of a few
    units in those gates (Villisca rework, the verdict: nine runs at -90 dB or under), so that counts as silence too."""
    import array
    if not tone:
        return pcm
    a = array.array('h', pcm)
    t = array.array('h', looped(tone, len(a)))
    k = 0
    while k < len(a):
        if abs(a[k]) > SILENT_AMP:
            k += 1
            continue
        j = k
        while j < len(a) and abs(a[j]) <= SILENT_AMP:
            j += 1
        if j - k >= SILENCE_SAMPLES:
            ramp = min(TONE_RAMP, (j - k) // 2)
            for i in range(k, j):
                g = min(1.0, (i - k + 1) / ramp, (j - i) / ramp)
                a[i] = int(t[i] * g)
        k = j
    return a.tobytes()


def fill_tones(clips: dict[str, Clip]) -> None:
    """Give a take without room tone the tone of the nearest take that has one (a synthetic floor when none has),
    and fill the digital silence inside every clip with its tone: the narration never drops to digital silence
    between the first word and the last (MEDAA-436)."""
    tones = {c.take: c.tone for c in clips.values() if c.tone}
    floor = b''
    for c in clips.values():
        if not c.tone and tones:
            c.tone = tones[min(tones, key=lambda t: (abs(t - c.take), t))]
        elif not c.tone:
            floor = floor or synthetic_tone()
            c.tone = floor
        c.pcm = fill_silence(c.pcm, c.tone)


def parse_args(argv: Sequence[str] | None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(prog='voice.py', description='Narrate a video project and lay out its timeline.')
    parser.add_argument('project', help='the project folder, with script.py')
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--no-voice', action='store_true', help='estimated timing and a silent track; no requests')
    mode.add_argument('--check', action='store_true', help='print what the voice will read; no synthesis')
    parser.add_argument('--format', choices=formats.NAMES,
                        help='short or long (default: FORMAT in script.py, else inferred from the frame and length)')
    parser.add_argument('--aspect', help='the frame shapes the build renders, for example 9:16 or 16:9,9:16 (build.sh '
                                         'passes its --aspect when one was given; it helps infer the format)')
    parser.add_argument('--allow-qwen-last-resort', metavar='ISSUE',
                        help="the board issue where the Gemini hold was flagged: lets the TTS service's Qwen narrate "
                             'when Gemini cannot (never the voice Ryan), and records it in the build facts')
    return parser.parse_args(argv)


def main(argv: Sequence[str] | None = None) -> None:
    opts = parse_args(argv)
    no_voice: bool = opts.no_voice
    check_only: bool = opts.check
    last_resort = read_last_resort(opts.allow_qwen_last_resort)
    if BACKEND not in ('', 'gemini', 'tts', 'elevenlabs'):
        raise SystemExit(f'NARRATION_BACKEND must be gemini, tts or elevenlabs, not {BACKEND!r}')
    video_dir = Path(opts.project).resolve()
    script = load_script(video_dir)
    scenes = script_scenes(script)
    build = video_dir / 'build'
    cache = build / 'voice'
    cache.mkdir(parents=True, exist_ok=True)
    subs = spoken_subs(script)
    take_starts = set(str_list(getattr(script, 'TAKE_STARTS', []), 'TAKE_STARTS'))
    narration = narration_settings(script)
    tts = tts_voice(narration)
    channel = channels.of_script(script)
    external = external_voice(narration, channel)
    backend = BACKEND if BACKEND in ('tts', 'elevenlabs') else 'tts'  # for takes that are not external
    qwen_last_resort = last_resort_tts()  # checked in every mode, so a banned voice setting stops any build
    gemini_narrator = external is not None and external['engine'] == 'gemini'
    if not gemini_narrator and not (check_only or no_voice) and last_resort is None:
        engine = external['engine'] if external else backend if backend == 'elevenlabs' else tts['engine']
        raise NarrationRefused(f'this project narrates with {engine}, and narration is Gemini TTS only (board, '
                               "2026-10-13). Set NARRATION = {'engine': 'gemini', 'voice': ...} to the channel's "
                               'voice (Achird for Example Explainers, the default). Only the board allows another engine, '
                               'as a last resort: --allow-qwen-last-resort <board issue>.')
    if opts.format is not None or getattr(script, 'FORMAT', None) is not None:
        # a wrong FORMAT stops the build before any narration request
        formats.choose(script_format=getattr(script, 'FORMAT', None), cli_format=opts.format, seconds=None,
                       aspect=None, caption_style=None)
    speakers = speaker_settings(script, external, channel)
    if speakers and external is not None and external['engine'] == 'gemini':
        external['level'] = TAKE_LEVEL  # the narrator's takes at the speakers' level
    context = bool(narration.get('context', False))
    short_cfg = caption_settings(script)
    phrases.keep_together(short_cfg.get('keep', []))
    if 'style' in short_cfg:
        formats.read_caption_layout(short_cfg['style'], "CAPTIONS['style']")  # checked before any request
    title = expect_str(getattr(script, 'TITLE', ''), 'TITLE')

    # Parse every line and group lines into takes.
    takes: list[list[LineRecord]] = []
    current: list[LineRecord] = []
    size = 0
    for scene in scenes:
        for line in scene.lines:
            caption, spoken, line_cues, cmap = parse_line(line.text, subs)
            if line.speaker and line.speaker not in speakers:
                raise SystemExit(f"line {line.id}: speaker {line.speaker!r} is not in VOICES")
            rec = LineRecord(id=line.id, scene=scene.id, caption=caption, spoken=spoken, cues=line_cues, cmap=cmap,
                             pause=line.pause, speaker=line.speaker)
            if current and (scene.id in take_starts and current[-1].scene != scene.id
                            or current[-1].speaker != rec.speaker
                            or size + len(spoken) > MAX_TAKE_CHARS):
                takes.append(current)
                current, size = [], 0
            current.append(rec)
            size += len(spoken) + 2
    if current:
        takes.append(current)

    # Request each take, then cut it into one PCM clip per line.
    clips: dict[str, Clip] = {}
    used_takes: list[str] = []
    last_resort_note: str | None = None
    if check_only or no_voice:
        for take in takes:
            seps = take_separators(take, external, backend)
            text = ''.join(r.spoken + sep for r, sep in zip(take, seps))
            if check_only and external:
                print(text)
            elif check_only:
                check_take(text, tts)
            else:
                for r in take:
                    clips[r.id] = estimate_clip(r.spoken)
        if check_only:
            return
        narrated_by = 'none (estimated timing)'
        voice_name = 'none'
    else:
        gemini = GeminiTts()
        try:
            clips, paths, used_takes = narrate(takes, cache, tts, external, backend, video_dir, gemini, speakers,
                                               context)
            narrated_by = describe_voice(external or tts, paths)
            # a take from a file names no voice
            voice_name = (tts['voice'] if external is None else
                          external['voice'] if external['engine'] == 'gemini' else 'unknown')
            if not gemini_narrator and last_resort is not None:
                last_resort_note = (f'board issue {last_resort.issue}: the project names a narration engine other '
                                    'than Gemini')
                narrated_by += f' (last resort, {last_resort_note})'
        except GeminiHeld as err:
            if last_resort is None:
                raise
            last_resort_note = f'board issue {last_resort.issue}: {err.cause}'
            print(f'warning: {err}\nwarning: the board allowed a Qwen last resort on {last_resort.issue}: narrating '
                  f'with {describe_voice(qwen_last_resort)}', flush=True)
            if speakers:
                print('warning: the last-resort voice also reads the VOICES lines', flush=True)
            clips, _, used_takes = narrate(takes, cache, qwen_last_resort, None, 'tts', video_dir, gemini)
            narrated_by = f'{describe_voice(qwen_last_resort)} (last resort, {last_resort_note})'
            voice_name = qwen_last_resort['voice']

    # Lay out the timeline: placement first (lead, pauses, tail and the beat and hook pauses), then words, cues and
    # captions at each line's place.
    lines_by_scene: dict[str, list[LineRecord]] = {}
    for take in takes:
        for r in take:
            lines_by_scene.setdefault(r.scene, []).append(r)
    spans = {r.id: clip_span(clips[r.id], r.spoken) for rs in lines_by_scene.values() for r in rs}
    aspect_opt: str | None = opts.aspect
    choice = formats.choose(script_format=getattr(script, 'FORMAT', None), cli_format=opts.format,
                            seconds=lay_out(scenes, spans, NO_PAUSES).duration,
                            aspect=aspect_opt.split(',')[0].strip() if aspect_opt else None,
                            caption_style=short_cfg.get('style'))
    formats.warn_if_inferred(choice)
    fmt = choice.profile
    pauses = pause_settings(script, fmt)
    layout = caption_layout(short_cfg, fmt)
    placement = lay_out(scenes, spans, pauses)
    out_scenes: list[TimelineScene] = []
    out_lines: list[TimelineLine] = []
    words: list[Word] = []
    cues: dict[str, float] = {}
    caption_words: list[Word] = []  # written form (SPOKEN respellings undone), for the upload captions
    captions: dict[str, list[Caption]] = {a['tag']: [] for a in ASPECTS.values()}
    placed_clips: list[tuple[float, Clip]] = []
    short: list[ShortCaption] = []

    for scene, (scene_start, scene_end) in zip(scenes, placement.scenes):
        for r in lines_by_scene.get(scene.id, []):
            t = placement.lines[r.id]
            clip = clips[r.id]
            placed_clips.append((t, clip))
            ct = clip.chars
            nonspace = [i for i in ct if not r.spoken[i].isspace()]
            line_start, line_end = t + ct[nonspace[0]][0], t + ct[nonspace[-1]][1]
            for name, pos in r.cues.items():
                i = next((j for j in range(pos, len(r.spoken)) if not r.spoken[j].isspace()), nonspace[-1])
                cues[name] = round(t + ct[i][0], 3)
            cues[r.id] = round(line_start, 3)
            cues[r.id + '.end'] = round(line_end, 3)
            for m in re.finditer(r'\S+', r.spoken):
                words.append({'line': r.id, 'w': m.group(), 'start': round(t + ct[m.start()][0], 3),
                              'end': round(t + ct[m.end() - 1][1], 3)})
            # Captions: each chunk starts at its first word's time. Narrow frames get shorter chunks.
            for aspect in ASPECTS.values():
                cpos = 0
                chunk_times: list[tuple[str, float]] = []
                for chunk in caption_chunks(r.caption, aspect['caption_chars']):
                    at = r.caption.find(chunk, cpos)
                    cpos = at + len(chunk)
                    sp = spoken_at(r.cmap, at)
                    sp = next((j for j in range(sp, len(r.spoken)) if not r.spoken[j].isspace()), nonspace[-1])
                    chunk_times.append((chunk, t + ct[sp][0]))
                chunk_times = split_slow_chunks(chunk_times, r, t, ct, line_end)
                chunk_times = merge_fast_chunks(chunk_times, line_words(r, t, ct, nonspace), line_end,
                                                aspect['caption_chars'], fmt.captions.min_seconds,
                                                fmt.captions.max_cps)
                for ci, (chunk, cs) in enumerate(chunk_times):
                    ce = chunk_times[ci + 1][1] if ci + 1 < len(chunk_times) else line_end
                    captions[aspect['tag']].append({'start': round(cs, 3), 'end': round(ce, 3), 'text': chunk,
                                                     'display': phrases.glue(chunk)})
            cwords = line_words(r, t, ct, nonspace)
            caption_words.extend({'line': r.id, **w} for w in cwords)
            manual = short_cfg.get('chunks', {}).get(r.id)
            for chunk_words in (manual_chunks(cwords, manual, r.id) if manual else
                                short_chunks(cwords, short_cfg.get('max_words', fmt.captions.max_words),
                                             fmt.captions.max_chars)):
                short.append({'start': chunk_words[0]['start'], 'end': chunk_words[-1]['end'],
                              'words': chunk_words})
            out_lines.append({'id': r.id, 'scene': scene.id, 'text': r.caption, 'start': round(line_start, 3),
                              'end': round(line_end, 3), 'take': clip.take,
                              'clip': [round(t, 3), round(t + clip.seconds, 3)]})
        out_scenes.append({'id': scene.id, 'visual': scene.visual, 'chapter': scene.chapter,
                           'start': round(scene_start, 3), 'end': round(scene_end, 3)})
    t = placement.duration
    audio = lay_audio(placed_clips, t)

    raw = build / 'narration.raw'
    raw.write_bytes(bytes(audio))
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 's16le', '-ar', str(RATE), '-ac', '1', '-i', str(raw),
                    str(build / 'narration.wav')], check=True)
    raw.unlink()
    formats.check_length(choice, t)
    timeline: Timeline = {'duration': round(t, 3), 'fps': 30, 'format': choice.profile.name, 'channel': channel.slug,
                          'voice': not no_voice, 'narrated_by': narrated_by,
                          'beat_pause': pauses.beat, 'hook_pause': pauses.hook, 'scenes': out_scenes,
                          'lines': out_lines, 'words': words, 'cues': cues, 'captions': captions, 'title': title,
                          'envelope': loudness_envelope(build / 'narration.wav')}
    write_upload_srt(build / 'captions-upload.srt', out_lines, caption_words, t)
    # one timing pass for both caption layouts
    for caps in captions.values():
        for c, (s, e) in zip(caps, caption_spans([(c['start'], c['end']) for c in caps], t, fmt.loop)):
            c['start'], c['end'] = s, e
    for sc, (s, e) in zip(short, caption_spans([(c['start'], c['end']) for c in short], t, fmt.loop)):
        sc['start'], sc['end'] = s, e
    if layout == 'words':
        timeline['short_captions'] = short
        with open(build / 'captions-short.srt', 'w') as f:
            for i, sc in enumerate(short, 1):
                f.write(f"{i}\n{srt_time(sc['start'])} --> {srt_time(sc['end'])}\n{' '.join(w['w'] for w in sc['words'])}\n\n")
    if choice.profile.ad_breaks:  # where an ad may break the video (YouTube mid-rolls, Spotify); finish.py prints them
        timeline['ad_breaks'] = ad_breaks.pick_from_timeline(timeline)
    (build / 'timeline.json').write_text(json.dumps(timeline, indent=1))
    write_short_facts(build / 'short-facts.txt', round(t, 3), narrated_by, voice_name, pauses.beat, last_resort_note,
                      choice.profile.name)
    # The takes this build used, so project-backup keeps only these of the cache's takes (earlier script
    # versions leave stale takes behind).
    takes_file = build / 'takes.json'
    if used_takes:
        takes_file.write_text(json.dumps({'takes': sorted(set(used_takes))}, indent=1) + '\n')
    else:
        takes_file.unlink(missing_ok=True)
    for tag, items in captions.items():
        with open(build / f'captions-{tag}.srt', 'w') as f:
            for i, c in enumerate(items, 1):
                f.write(f"{i}\n{srt_time(c['start'])} --> {srt_time(c['end'])}\n{c['text']}\n\n")
    mode = 'estimated timing, silent' if no_voice else f'narrated by {narrated_by}'
    print(f"{video_dir.name}: {choice.profile.name} ({choice.source}), {len(out_lines)} lines, "
          f"{len(captions['landscape'])} captions, {t:.1f} s ({mode})")


def run() -> int:
    """main() with the board's narration rules turned into exit statuses: 2 for refused settings, EXIT_HELD (3) when
    Gemini cannot narrate and the narration is held for the board, 1 for a take Gemini rejects."""
    try:
        main()
    except formats.FormatError as err:
        print(f'error: {err}', file=sys.stderr)
        return 2
    except NarrationRefused as err:
        print(f'error: {err}', file=sys.stderr)
        return 2
    except GeminiHeld as err:
        print(f'error: {err}\nStop here: flag the hold on the video\'s issue and to the producer, who asks the board. '
              'Do not narrate with another engine unless the board allows a last resort (--allow-qwen-last-resort).',
              file=sys.stderr)
        return EXIT_HELD
    except GeminiFailure as err:
        print(f'error: {err}', file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(run())
