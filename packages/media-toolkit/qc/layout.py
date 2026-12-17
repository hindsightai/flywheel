"""On-screen text layout checks on per-frame text boxes (qc layout). Standard library only.

The video engine writes build/layout.json while it renders (video-engine/engine/layout.js); the format is in
qc/README.md ("Layout file"). Each problem is reported once per run of consecutive frames, with the boxes at the
frame where it is largest.
"""

from __future__ import annotations

import math
import re
from dataclasses import dataclass
from typing import Literal

import engine_path  # noqa: F401  (the frame shapes and their safe margins: video-engine/engine/aspects.json)
from schema import load_aspects

Kind = Literal['label', 'caption', 'title', 'other']
KINDS: tuple[Kind, ...] = ('label', 'caption', 'title', 'other')
Check = Literal['collision', 'caption band', 'margin', 'cropped']
GAP_RATIO = 0.5  # two items closer than this times the smaller item's height collide
CROP_TOLERANCE = 1.0  # px a box may pass the frame edge before it counts as cropped
NUMBER = re.compile(r'\d[\d,.]*')


class LayoutError(Exception):
    """The layout file does not have the documented shape."""


@dataclass(frozen=True)
class Box:
    x: float
    y: float
    w: float
    h: float

    @property
    def right(self) -> float:
        return self.x + self.w

    @property
    def bottom(self) -> float:
        return self.y + self.h

    def overlap(self, other: Box) -> float:
        """Area shared with other (0 when they only touch or are apart)."""
        w = min(self.right, other.right) - max(self.x, other.x)
        h = min(self.bottom, other.bottom) - max(self.y, other.y)
        return w * h if w > 0 and h > 0 else 0.0

    def distance(self, other: Box) -> float:
        """Shortest distance between the two boxes; 0 when they touch or overlap."""
        dx = max(0.0, max(self.x, other.x) - min(self.right, other.right))
        dy = max(0.0, max(self.y, other.y) - min(self.bottom, other.bottom))
        return math.hypot(dx, dy)

    def text(self) -> str:
        return f'[{self.x:.0f},{self.y:.0f},{self.w:.0f},{self.h:.0f}]'


@dataclass(frozen=True)
class Item:
    text: str
    kind: Kind
    box: Box


@dataclass(frozen=True)
class Frame:
    index: int
    items: tuple[Item, ...]


@dataclass(frozen=True)
class Layout:
    aspect: str
    width: int
    height: int
    fps: float
    caption_band: Box | None
    frames: tuple[Frame, ...]  # frames with text, in order; a missing index has no text


@dataclass(frozen=True)
class Hit:
    """One problem in one frame."""
    check: Check
    texts: tuple[str, ...]
    boxes: tuple[Box, ...]
    size: float  # how large the problem is, to pick the frame to show
    detail: str

    @property
    def key(self) -> tuple[str, ...]:
        """What makes this the same problem in the next frame: the check and the texts, with numbers reduced to #
        so a rolling counter ("1,000", then "1,234") stays one item."""
        return (self.check, *(NUMBER.sub('#', t) for t in self.texts))


@dataclass(frozen=True)
class Problem:
    """A problem over a run of consecutive frames."""
    aspect: str
    first: int
    last: int
    worst_frame: int
    worst: Hit


# ---------------------------------------------------------------- reading


def _dict(value: object, what: str) -> dict[str, object]:
    if not isinstance(value, dict):
        raise LayoutError(f'{what} must be an object')
    return {str(k): v for k, v in value.items()}


def _list(value: object, what: str) -> list[object]:
    if not isinstance(value, list):
        raise LayoutError(f'{what} must be a list')
    return value


def _num(value: object, what: str) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise LayoutError(f'{what} must be a number')
    return float(value)


def _box(value: object, what: str) -> Box:
    nums = [_num(v, what) for v in _list(value, what)]
    if len(nums) != 4 or nums[2] < 0 or nums[3] < 0:
        raise LayoutError(f'{what} must be [x, y, w, h] with w and h at least 0')
    return Box(*nums)


def _kind(value: object, what: str) -> Kind:
    for kind in KINDS:
        if value == kind:
            return kind
    raise LayoutError(f'{what} must be one of {", ".join(KINDS)}, not {value!r}')


def _item(value: object, what: str) -> Item:
    d = _dict(value, what)
    text = d.get('text')
    if not isinstance(text, str):
        raise LayoutError(f'{what} has no string text')
    return Item(text, _kind(d.get('kind', 'other'), f'{what} kind'), _box(d.get('box'), f'{what} box'))


def _layout(aspect: str, value: object) -> Layout:
    what = f'aspect {aspect}'
    d = _dict(value, what)
    width, height, fps = _num(d.get('width'), f'{what} width'), _num(d.get('height'), f'{what} height'), \
        _num(d.get('fps'), f'{what} fps')
    if width <= 0 or height <= 0 or fps <= 0:
        raise LayoutError(f'{what}: width, height and fps must be above 0')
    band = d.get('caption_band')
    frames: list[Frame] = []
    for i, raw in enumerate(_list(d.get('frames'), f'{what} frames')):
        f = _dict(raw, f'{what} frame {i}')
        index = f.get('frame')
        if not isinstance(index, int) or isinstance(index, bool) or index < 0:
            raise LayoutError(f'{what} frame {i} has no frame number')
        frames.append(Frame(index, tuple(_item(v, f'{what} frame {index} item {k}')
                                         for k, v in enumerate(_list(f.get('items'), f'{what} frame {index} items')))))
    frames.sort(key=lambda fr: fr.index)
    return Layout(aspect, int(width), int(height), fps, None if band is None else _box(band, f'{what} caption_band'),
                  tuple(frames))


def read_layouts(data: object) -> list[Layout]:
    """A parsed layout.json: {"version": 1, "aspects": {"9:16": {...}, ...}}."""
    d = _dict(data, 'the layout file')
    if d.get('version') != 1:
        raise LayoutError('the layout file must have "version": 1')
    aspects = _dict(d.get('aspects'), 'aspects')
    return [_layout(name, value) for name, value in aspects.items()]


# ---------------------------------------------------------------- checks


def platform_margins(aspect: str, width: int, height: int) -> dict[str, float]:
    """Edges that platform controls cover, in px of this frame: the aspect's safe_margins in the engine's
    aspects.json (the Shorts and TikTok controls on a 9:16 frame), scaled to this frame's size. None for a shape the
    engine does not know."""
    shape = load_aspects().get(aspect)
    if shape is None:
        return {}
    sx, sy = width / shape['width'], height / shape['height']
    return {edge: px * (sy if edge in ('top', 'bottom') else sx) for edge, px in shape['safe_margins'].items() if px > 0}


def margin_zones(layout: Layout) -> list[tuple[str, Box]]:
    width, height = layout.width, layout.height
    zones: list[tuple[str, Box]] = []
    for edge, px in platform_margins(layout.aspect, width, height).items():
        box = {'top': Box(0, 0, width, px), 'bottom': Box(0, height - px, width, px),
               'right': Box(width - px, 0, px, height), 'left': Box(0, 0, px, height)}[edge]
        zones.append((f'the {edge} {px:.0f} px', box))
    return zones


def frame_hits(layout: Layout, frame: Frame) -> list[Hit]:
    """Every problem in one frame. Items wholly outside the frame are not visible and are skipped."""
    screen = Box(0, 0, layout.width, layout.height)
    items = [it for it in frame.items if it.box.overlap(screen) > 0]
    band = layout.caption_band
    in_band: set[int] = set()
    hits: list[Hit] = []
    for i, it in enumerate(items):
        b = it.box
        if band is not None and it.kind != 'caption' and b.overlap(band) > 0:
            in_band.add(i)
            hits.append(Hit('caption band', (it.text,), (b,), b.overlap(band),
                            f'inside the caption band y {band.y:.0f} to {band.bottom:.0f}'))
        zones = [(name, b.overlap(zone)) for name, zone in margin_zones(layout)]
        inside = [(name, area) for name, area in zones if area > 0]
        if inside:
            hits.append(Hit('margin', (it.text,), (b,), sum(a for _, a in inside),
                            'in ' + ' and '.join(name for name, _ in inside) + ' that platform controls cover'))
        past = {'left': -b.x, 'top': -b.y, 'right': b.right - layout.width, 'bottom': b.bottom - layout.height}
        cut = {edge: px for edge, px in past.items() if px > CROP_TOLERANCE}
        if cut:
            hits.append(Hit('cropped', (it.text,), (b,), max(cut.values()),
                            ', '.join(f'{px:.0f} px past the {edge} edge' for edge, px in cut.items())))
    for i, one in enumerate(items):
        for j in range(i + 1, len(items)):
            other = items[j]
            captions = (one.kind == 'caption') + (other.kind == 'caption')
            if captions == 2 or (captions == 1 and (i in in_band or j in in_band)):
                continue  # a text inside the caption band is already reported once
            need = GAP_RATIO * min(one.box.h, other.box.h)
            gap = one.box.distance(other.box)
            if gap >= need:
                continue
            area = one.box.overlap(other.box)
            first, second = sorted([one, other], key=lambda it: (it.text, it.box.x, it.box.y))
            detail = (f'overlap by {area:.0f} px2' if area > 0
                      else f'{gap:.0f} px apart, closer than {need:.0f} px (half the smaller height)')
            hits.append(Hit('collision', (first.text, second.text), (first.box, second.box),
                            area + (need - gap), detail))
    return hits


def check(layout: Layout) -> list[Problem]:
    """Problems grouped into runs of consecutive frames; the boxes come from the frame where each is largest."""
    open_runs: dict[tuple[str, ...], tuple[int, int, int, Hit]] = {}
    done: list[Problem] = []

    def close(key: tuple[str, ...]) -> None:
        first, last, worst_frame, worst = open_runs.pop(key)
        done.append(Problem(layout.aspect, first, last, worst_frame, worst))

    for frame in layout.frames:
        seen: dict[tuple[str, ...], Hit] = {}
        for hit in frame_hits(layout, frame):
            if hit.key not in seen or hit.size > seen[hit.key].size:
                seen[hit.key] = hit  # the same two texts twice in one frame: keep the larger
        for key in [k for k, (_, last, _, _) in open_runs.items() if last != frame.index - 1 or k not in seen]:
            close(key)
        for key, hit in seen.items():
            if key in open_runs:
                first, _, worst_frame, worst = open_runs[key]
                if hit.size > worst.size:
                    worst_frame, worst = frame.index, hit
                open_runs[key] = (first, frame.index, worst_frame, worst)
            else:
                open_runs[key] = (frame.index, frame.index, frame.index, hit)
    for key in list(open_runs):
        close(key)
    return sorted(done, key=lambda p: (p.first, p.worst.key))


def describe(problem: Problem, fps: float) -> str:
    hit = problem.worst
    start, end = problem.first / fps, (problem.last + 1) / fps
    name = {'collision': 'overlap' if 'overlap by' in hit.detail else 'too close', 'caption band': 'caption band',
            'margin': 'platform margin', 'cropped': 'cropped'}[hit.check]
    texts = ' and '.join(f'"{t}" {b.text()}' for t, b in zip(hit.texts, hit.boxes))
    return (f'{problem.aspect} {start:6.2f}-{end:6.2f} s  {name}: {texts} {hit.detail} '
            f'(boxes at {problem.worst_frame / fps:.2f} s)')
