"""moments.json: the moments of a source to make into clips, and the plan for each (the exact ranges to cut and the
words that will be spoken, on the clip's own timeline). Standard library only."""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Literal

import engine_path  # noqa: F401
from errors import MomentError
from schema import SchemaError, expect_dict, expect_list, expect_number, expect_str
from transcript import Word

type Reframe = Literal['fit', 'crop']
REFRAMES: tuple[Reframe, ...] = ('fit', 'crop')

MIN_SECONDS = 10.0  # a clip is 10 to 60 s unless the caller says otherwise
MAX_SECONDS = 60.0
LEAD = 0.12  # seconds of room kept before the first word of a range and ...
TAIL = 0.30  # ... after its last word, less when the next word is closer
JOIN_TOLERANCE = 0.01  # sub-ranges may touch but not overlap
MAX_TITLE_CHARS = 72


@dataclass(frozen=True)
class Span:
    start: float
    end: float

    @property
    def length(self) -> float:
        return self.end - self.start


@dataclass(frozen=True)
class Moment:
    number: int  # 1-based position in moments.json; names clip-N.mp4
    span: Span  # the whole stretch of the source the moment is taken from
    title: str
    order: tuple[Span, ...]  # sub-ranges of span in the order they play; just (span,) when not reordered
    reframe: Reframe | None  # this moment's choice, over the command's
    crop_x: float | None  # 0 (left) to 1 (right): how far across the picture the subject is; a crop reframe centres there


@dataclass(frozen=True)
class Part:
    """One cut of the source and the words in it, on the clip's timeline."""
    source: Span  # what is cut from the source
    offset: float  # where it starts in the clip
    words: tuple[Word, ...]  # times relative to the clip, not the source


@dataclass(frozen=True)
class Plan:
    moment: Moment
    parts: tuple[Part, ...]

    @property
    def duration(self) -> float:
        return sum(p.source.length for p in self.parts)

    @property
    def words(self) -> tuple[Word, ...]:
        return tuple(w for p in self.parts for w in p.words)


def parse_time(value: object, what: str) -> float:
    """Seconds as a number, "83.4", "83.4s", "1:23.4" or "1:02:03"."""
    if isinstance(value, bool):
        raise MomentError(f'{what} must be a time, not true or false')
    if isinstance(value, (int, float)):
        return float(value)
    if isinstance(value, str):
        text = value.strip().removesuffix('s')
        if re.fullmatch(r'\d+(\.\d+)?', text):
            return float(text)
        if re.fullmatch(r'\d+(:\d+){1,2}(\.\d+)?', text):
            seconds = 0.0
            for part in text.split(':'):
                seconds = seconds * 60 + float(part)
            return seconds
    raise MomentError(f'{what} must be seconds (83.4) or m:ss (1:23.4), not {value!r}')


def parse_span(value: object, what: str) -> Span:
    if isinstance(value, (list, tuple)) and len(value) == 2:
        span = Span(parse_time(value[0], f'{what} start'), parse_time(value[1], f'{what} end'))
    else:
        d = expect_dict(value, what)
        if 'start' not in d or 'end' not in d:
            raise MomentError(f'{what} needs "start" and "end"')
        span = Span(parse_time(d['start'], f'{what} start'), parse_time(d['end'], f'{what} end'))
    if span.start < 0 or span.end <= span.start:
        raise MomentError(f'{what}: the end ({span.end:g} s) must be after the start ({span.start:g} s), and the start '
                          f'at least 0')
    return span


def parse_moments(raw: object) -> list[Moment]:
    """moments.json: a list of moments (or {"moments": [...]}). A moment has start, end and title, and may have
    "order" (sub-ranges of start..end, as [start, end] pairs, in the order to play them), "reframe" ("fit" or "crop")
    and "crop_x" (0 to 1)."""
    try:
        data = expect_dict(raw, 'moments.json').get('moments') if isinstance(raw, dict) else raw
        items = expect_list(data, 'moments.json')
        if not items:
            raise MomentError('moments.json has no moments')
        return [parse_moment(i + 1, expect_dict(item, f'moment {i + 1}')) for i, item in enumerate(items)]
    except SchemaError as e:
        raise MomentError(str(e)) from e


def parse_moment(number: int, d: dict[str, object]) -> Moment:
    what = f'moment {number}'
    span = parse_span(d, what)
    title = expect_str(d.get('title'), f'{what} title').strip() if d.get('title') is not None else ''
    if not title:
        raise MomentError(f'{what} has no "title" (the hook shown at the top of the clip)')
    if len(title) > MAX_TITLE_CHARS:
        raise MomentError(f'{what}: the title is {len(title)} characters; the most that fits is {MAX_TITLE_CHARS}')
    order: tuple[Span, ...] = (span,)
    if d.get('order') is not None:
        parts = tuple(parse_span(p, f'{what} order[{i}]') for i, p in enumerate(expect_list(d['order'], f'{what} order')))
        if not parts:
            raise MomentError(f'{what}: "order" is empty')
        for i, p in enumerate(parts):
            if p.start < span.start - 1e-6 or p.end > span.end + 1e-6:
                raise MomentError(f'{what}: order[{i}] ({p.start:g}-{p.end:g} s) is outside the moment '
                                  f'({span.start:g}-{span.end:g} s)')
        by_start = sorted(parts, key=lambda p: p.start)
        for a, b in zip(by_start, by_start[1:]):
            if b.start < a.end - JOIN_TOLERANCE:
                raise MomentError(f'{what}: order has overlapping ranges ({a.start:g}-{a.end:g} and {b.start:g}-{b.end:g} s)')
        order = parts
    reframe = None
    if d.get('reframe') is not None:
        value = expect_str(d['reframe'], f'{what} reframe')
        match value:
            case 'fit' | 'crop':
                reframe = value
            case _:
                raise MomentError(f'{what}: reframe must be "fit" or "crop", not {value!r}')
    crop_x = None
    if d.get('crop_x') is not None:
        crop_x = expect_number(d['crop_x'], f'{what} crop_x')
        if not 0 <= crop_x <= 1:
            raise MomentError(f'{what}: crop_x must be between 0 (left) and 1 (right), not {crop_x:g}')
    return Moment(number, span, title, order, reframe, crop_x)


def snap(span: Span, words: tuple[Word, ...], source_seconds: float, what: str) -> Span:
    """The range to cut for the speech in span: it never starts or ends inside a word. A word belongs to the span when
    its middle is inside, so a range that ends where the next sentence begins stops before that sentence. The range
    gets LEAD before the first word and TAIL after the last, less where the neighbouring word is closer."""
    inside = [i for i, w in enumerate(words) if span.start <= (w.start + w.end) / 2 <= span.end]
    if not inside:
        raise MomentError(f'{what}: there is no speech between {span.start:g} and {span.end:g} s in the transcript')
    first, last = words[inside[0]], words[inside[-1]]
    before = words[inside[0] - 1].end if inside[0] > 0 else None
    after = words[inside[-1] + 1].start if inside[-1] + 1 < len(words) else None
    lead = LEAD if before is None else min(LEAD, max(0.0, (first.start - before) / 2))
    tail = TAIL if after is None else min(TAIL, max(0.0, (after - last.end) / 2))
    return Span(max(0.0, round(first.start - lead, 3)), min(source_seconds, round(last.end + tail, 3)))


def make_plan(moment: Moment, words: tuple[Word, ...], source_seconds: float, min_s: float, max_s: float) -> Plan:
    """Check the moment against the source and the length limits, and cut it into parts. Raises MomentError."""
    what = f'moment {moment.number}'
    if moment.span.end > source_seconds + 0.05:
        raise MomentError(f'{what}: {moment.span.start:g}-{moment.span.end:g} s is outside the source, which is '
                          f'{source_seconds:.1f} s long')
    parts: list[Part] = []
    offset = 0.0
    for i, sub in enumerate(moment.order):
        label = what if len(moment.order) == 1 else f'{what} order[{i}]'
        cut = snap(sub, words, source_seconds, label)
        inside = tuple(Word(w.text, round(max(w.start, cut.start) - cut.start + offset, 3),
                            round(min(w.end, cut.end) - cut.start + offset, 3))
                       for w in words if cut.start <= (w.start + w.end) / 2 <= cut.end)
        parts.append(Part(cut, offset, inside))
        offset += cut.length
    plan = Plan(moment, tuple(parts))
    if plan.duration < min_s or plan.duration > max_s:
        raise MomentError(f'{what}: {plan.duration:.1f} s of speech after trimming to whole words (asked '
                          f'{sum(s.length for s in moment.order):.1f} s); a clip must be {min_s:g} to {max_s:g} s')
    return plan
