"""The video formats, short and long, and the few values that differ between them (engine/formats.json).

Every video goes through the same engine, the same checks and the same rules. A format sets only what really differs
between a Short and a long-form video: the frame shapes, the length band, the caption layout, the loudness target,
whether the music loops, the beat and hook pauses, the pace limits, the hold limit, the cold-viewer prompt, whether
the video has chapters, whether it records ad-break points (ad_breaks.py) and whether its final encode may use the
Intel Arc. Everything else (styles, kits, palettes, effects, the mix, caption timing) is one default for both. An improvement goes into that default; a value goes into
formats.json only when the two formats need it different.

A project names its format with FORMAT = 'short' or 'long' in script.py, or build.sh --format. Without either the
engine infers it once (infer()), prints a warning and writes the format to build/timeline.json and
build/short-facts.txt; every later step and every qc check reads it from the timeline (from_timeline()). This module
is the only place that tells a Short from a long-form video, so the tests fail on any other place that does.

Standard library only, so qc and media-db import it too.
"""

from __future__ import annotations

import json
import sys
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from functools import cache
from pathlib import Path
from typing import Literal

from schema import (SchemaError, expect_bool, expect_dict, expect_int, expect_number, expect_str, field, list_of,
                    load_aspects, optional_number, str_list)

type FormatName = Literal['short', 'long']
type CaptionLayout = Literal['words', 'sentences']
NAMES: tuple[FormatName, ...] = ('short', 'long')
# CAPTIONS['style'] in script.py: 'words' (one to three words, the spoken word lit) or 'sentences' (a sentence pill);
# 'short' is the older name of 'words'. It overrides the format's caption layout.
CAPTION_STYLES: dict[str, CaptionLayout] = {'words': 'words', 'short': 'words', 'sentences': 'sentences'}


class FormatError(SchemaError):
    """A FORMAT, a --format or formats.json is not a format the engine knows."""


@dataclass(frozen=True)
class LengthBand:
    min_s: float
    max_s: float | None  # None: no upper limit

    def holds(self, seconds: float) -> bool:
        return seconds >= self.min_s and (self.max_s is None or seconds <= self.max_s)

    def describe(self) -> str:
        return f'{self.min_s:g} s or more' if self.max_s is None else f'{self.min_s:g} to {self.max_s:g} s'


@dataclass(frozen=True)
class Captions:
    layout: CaptionLayout
    max_words: int  # words layout: words per caption
    max_chars: int  # words layout: characters per caption
    min_seconds: float  # a sentence-layout caption chunk on screen less than this joins the one next to it
    max_cps: float  # or one read faster than this many characters a second (qc captions: 0.83 s and 20 a second)


@dataclass(frozen=True)
class Loudness:
    lufs: float  # integrated loudness of the finished mix
    true_peak: float  # highest true peak of the delivered encode, dBTP


@dataclass(frozen=True)
class Pauses:
    beat: float | None  # least silence between the last word of a scene and the first of the next; None: off
    hook: float | None  # least silence after the first line when its scene goes on; None: off


@dataclass(frozen=True)
class PaceLimits:
    beat_min: float  # a beat break under this runs the beats together
    beat_max: float  # a beat break over this is dead air
    beat_target: tuple[float, float]
    hook_min: float  # the pause after the first line


@dataclass(frozen=True)
class RealMediaLimits:
    min_items_per_chapter: int  # real photos and clips each chapter shows at least (0: no rule)
    max_gap_s: float | None  # the longest stretch with no real media on screen; None: no rule
    claim_share_max: float  # share of the running time claim-risk media may fill
    claim_clip_max_s: float  # the longest one claim-risk clip may be on screen


@dataclass(frozen=True)
class Profile:
    name: FormatName
    aspects: tuple[str, ...]  # the frame shapes, the first one the main upload
    length: LengthBand
    captions: Captions
    loudness: Loudness
    loop: bool  # the music and the last caption run into the start
    pauses: Pauses
    pace: PaceLimits
    hold_max_s: float  # most seconds one picture may be on screen (qc holds)
    real_media: RealMediaLimits  # real photos and footage on screen (qc realmedia)
    coldview_prompt: str  # how the cold viewer met the video (qc coldview)
    chapters: bool  # the video is told in chapters
    ad_breaks: bool  # the build records natural ad-break points in the timeline (ad_breaks.py)
    arc_final_encode: bool  # finish.py may encode the final on the Intel Arc when the job coordinator grants it


def read_format_name(value: object, what: str) -> FormatName:
    name = expect_str(value, what)
    for known in NAMES:
        if name == known:
            return known
    raise FormatError(f"{what} must be one of {', '.join(NAMES)}, not {name!r}")


def read_caption_layout(value: object, what: str) -> CaptionLayout:
    style = expect_str(value, what)
    if style not in CAPTION_STYLES:
        raise FormatError(f"{what} must be one of {', '.join(CAPTION_STYLES)}, not {style!r}")
    return CAPTION_STYLES[style]


def _pair(value: object, what: str) -> tuple[float, float]:
    items = list_of(value, expect_number, what)
    if len(items) != 2:
        raise FormatError(f'{what} must be two numbers')
    return items[0], items[1]


def read_profile(name: FormatName, value: object, what: str) -> Profile:
    d = expect_dict(value, what)
    length = field(d, 'length_s', expect_dict, what)
    caps = field(d, 'captions', expect_dict, what)
    loud = field(d, 'loudness', expect_dict, what)
    pauses = field(d, 'pauses', expect_dict, what)
    pace = field(d, 'pace', expect_dict, what)
    real = field(d, 'real_media', expect_dict, what)
    aspects = tuple(field(d, 'aspects', str_list, what))
    known = load_aspects()
    for a in aspects:
        if a not in known:
            raise FormatError(f"{what}['aspects'] names {a!r}, which is not in aspects.json")
    if not aspects:
        raise FormatError(f"{what}['aspects'] is empty")
    return Profile(
        name=name, aspects=aspects,
        length=LengthBand(field(length, 'min', expect_number, f"{what}['length_s']"),
                          optional_number(length.get('max'), f"{what}['length_s']['max']")),
        captions=Captions(read_caption_layout(caps.get('layout'), f"{what}['captions']['layout']"),
                          field(caps, 'max_words', expect_int, f"{what}['captions']"),
                          field(caps, 'max_chars', expect_int, f"{what}['captions']"),
                          field(caps, 'min_seconds', expect_number, f"{what}['captions']"),
                          field(caps, 'max_cps', expect_number, f"{what}['captions']")),
        loudness=Loudness(field(loud, 'lufs', expect_number, f"{what}['loudness']"),
                          field(loud, 'true_peak', expect_number, f"{what}['loudness']")),
        loop=field(d, 'loop', expect_bool, what),
        pauses=Pauses(optional_number(pauses.get('beat'), f"{what}['pauses']['beat']"),
                      optional_number(pauses.get('hook'), f"{what}['pauses']['hook']")),
        pace=PaceLimits(field(pace, 'beat_min', expect_number, f"{what}['pace']"),
                        field(pace, 'beat_max', expect_number, f"{what}['pace']"),
                        _pair(pace.get('beat_target'), f"{what}['pace']['beat_target']"),
                        field(pace, 'hook_min', expect_number, f"{what}['pace']")),
        hold_max_s=field(d, 'hold_max_s', expect_number, what),
        real_media=RealMediaLimits(field(real, 'min_items_per_chapter', expect_int, f"{what}['real_media']"),
                                   optional_number(real.get('max_gap_s'), f"{what}['real_media']['max_gap_s']"),
                                   field(real, 'claim_share_max', expect_number, f"{what}['real_media']"),
                                   field(real, 'claim_clip_max_s', expect_number, f"{what}['real_media']")),
        coldview_prompt=field(d, 'coldview_prompt', expect_str, what),
        chapters=field(d, 'chapters', expect_bool, what),
        ad_breaks=field(d, 'ad_breaks', expect_bool, what),
        arc_final_encode=field(d, 'arc_final_encode', expect_bool, what))


PATH = Path(__file__).with_name('formats.json')


@cache
def profiles() -> Mapping[FormatName, Profile]:
    """engine/formats.json, checked: every format the engine knows, by name."""
    d = expect_dict(json.loads(PATH.read_text()), PATH.name)
    if sorted(d) != sorted(NAMES):
        raise FormatError(f'{PATH.name} must define exactly the formats {", ".join(NAMES)}, not {", ".join(d)}')
    return {name: read_profile(name, d[name], f'{PATH.name}[{name!r}]') for name in NAMES}


def profile(name: FormatName) -> Profile:
    return profiles()[name]


# ---------- choosing the format ----------

@dataclass(frozen=True)
class Choice:
    """The format of one build and how it was chosen."""
    profile: Profile
    source: str  # "FORMAT in script.py", "--format", or what the inference went by

    @property
    def inferred(self) -> bool:
        return self.source.startswith('inferred')


def aspect_of(width: int, height: int) -> str | None:
    """The aspects.json name of a frame size (16:9 for 1280x720 too), or None for a shape the engine does not
    render."""
    if width <= 0 or height <= 0:
        return None
    for name, a in load_aspects().items():
        if abs(width * a['height'] - height * a['width']) <= 0.01 * a['width'] * height:
            return name
    return None


def infer(*, seconds: float | None, aspect: str | None = None, caption_style: str | None = None) -> Choice:
    """The format a video without FORMAT most likely has. The evidence, strongest first: the caption style the
    script chose, a frame shape only one format uses (when one was named), then the length band."""
    if caption_style is not None:
        layout = CAPTION_STYLES.get(caption_style)
        matches = [p for p in profiles().values() if p.captions.layout == layout]
        if len(matches) == 1:
            return Choice(matches[0], f"inferred from CAPTIONS style {caption_style!r}")
    if aspect is not None:
        matches = [p for p in profiles().values() if p.aspects[0] == aspect]
        if len(matches) == 1:
            return Choice(matches[0], f'inferred from the {aspect} frame')
    if seconds is not None:
        for p in profiles().values():
            if p.length.holds(seconds):
                return Choice(p, f'inferred from the length, {seconds:.0f} s ({p.length.describe()})')
    # Nothing to go by (no length, no telling frame): long form, whose defaults add the least.
    return Choice(profile('long'), 'inferred: nothing to go by, so long form')


def choose(*, script_format: object, cli_format: str | None, seconds: float | None, aspect: str | None,
           caption_style: str | None) -> Choice:
    """The format of a build: --format, else FORMAT in script.py, else inferred. They must agree when both are
    given."""
    named = None if script_format is None else read_format_name(script_format, 'FORMAT')
    if cli_format is not None:
        flag = read_format_name(cli_format, '--format')
        if named is not None and named != flag:
            raise FormatError(f'--format {flag} disagrees with FORMAT = {named!r} in script.py')
        return Choice(profile(flag), '--format')
    if named is not None:
        return Choice(profile(named), 'FORMAT in script.py')
    return infer(seconds=seconds, aspect=aspect, caption_style=caption_style)


def warn_if_inferred(choice: Choice) -> None:
    if choice.inferred:
        print(f"warning: no FORMAT in script.py, so this build is {choice.profile.name} ({choice.source}). Set "
              f"FORMAT = {choice.profile.name!r} in script.py (or build.sh --format) so every step and check "
              'agrees on it', file=sys.stderr, flush=True)


def check_length(choice: Choice, seconds: float) -> None:
    """A warning when the video's length is outside its format's band."""
    band = choice.profile.length
    if not band.holds(seconds):
        print(f'warning: this {choice.profile.name} video runs {seconds:.1f} s, outside the {choice.profile.name} '
              f'band of {band.describe()}', file=sys.stderr, flush=True)


# ---------- reading it back ----------

def from_timeline(timeline: Mapping[str, object], what: str = 'timeline.json') -> Choice:
    """The format a build recorded in its timeline. A timeline from before formats existed has none: it is inferred
    from what that build did (word captions, length), with a warning."""
    if 'format' in timeline:
        return Choice(profile(read_format_name(timeline['format'], f"{what}['format']")), what)
    duration = timeline.get('duration')
    seconds = float(duration) if isinstance(duration, (int, float)) and not isinstance(duration, bool) else None
    style = 'words' if timeline.get('short_captions') else None
    choice = infer(seconds=seconds, caption_style=style)
    print(f'warning: {what} has no format (built before formats existed), so it is taken as {choice.profile.name} '
          f'({choice.source})', file=sys.stderr, flush=True)
    return choice


def for_video(video: Path, timeline: Path | None, width: int, height: int, seconds: float) -> Choice:
    """The format of a finished video, for the qc checks: from the build's timeline (the given one, else
    <project>/build/timeline.json next to <project>/out/<video>), else inferred from the video itself."""
    found = timeline if timeline is not None else video.resolve().parent.parent / 'build' / 'timeline.json'
    if found.is_file():
        data: object = json.loads(found.read_text())
        return from_timeline(expect_dict(data, str(found)), str(found))
    if timeline is not None:
        raise FormatError(f'no such timeline: {timeline}')
    choice = infer(seconds=seconds, aspect=aspect_of(width, height))
    print(f'warning: {video.name} has no build/timeline.json beside it, so it is taken as {choice.profile.name} '
          f'({choice.source}); pass --timeline or --format', file=sys.stderr, flush=True)
    return choice


def name_list(names: Sequence[str] = NAMES) -> str:
    return ', '.join(names)
