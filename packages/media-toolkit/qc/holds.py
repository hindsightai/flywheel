"""qc holds: stretches where one picture fills the screen too long, camera moves included.

A viewer who has looked at the same newspaper page for half a minute stops looking, however the camera moves over
it, and a contact sheet hides it because every frame of a pan looks different. This measures it from the finished
video, so it works for any build:

1. Frames every --step seconds (default 0.5), small and grey.
2. Shots: two frames close together show the same picture when one is a zoom and pan of the other (phase correlation
   of the high-passed frames at several scales, then the normalised correlation where they overlap), or when both
   are print (fine detail over nearly the whole frame: a page of type) of the same tone. A cut, a dissolve to
   something else or a new set ends the shot; a camera move, a pencil mark or a tag does not.
3. Holds: a shot that comes back after a cutaway shorter than --bridge seconds (default 8) continues the hold when it
   shows the same picture by the same test: the frames match, or both are print of the same tone (a newspaper
   column after the camera has moved down the page during the cutaway). The cutaway is not counted.

A hold is a defect when its time on screen is over --max seconds (default: the video's format's hold_max_s,
video-engine/engine/formats.json). Exit 1 when one is.
"""

from __future__ import annotations

import json
import math
import subprocess
from dataclasses import dataclass, field
from pathlib import Path
from typing import Optional, Sequence

import numpy as np

SIZE = 256  # the longer side of the analysed frame, px
# zooms tried between two frames, nearest 1 first: 0.75x to 1.33x in steps of 7.5 percent (then refined)
SCALE_STEP = (4 / 3) ** 0.25
SCALES = tuple(sorted((float(SCALE_STEP ** k) for k in range(-4, 5)), key=lambda s: abs(math.log(s))))
LINK = 0.55  # correlation at which two frames show the same picture
LOOK = 0.40  # look distance under which two pages of print look like the same picture
COVER_LEVELS = (3.0, 5.0, 8.0, 12.0)  # levels of fine detail (mean grey step between neighbours) for the look
PRINT_COVER = (0.8, 0.5)  # a page of type: at least these shares of the frame above the first two levels
MIN_SHOT = 1.5  # seconds; a shorter run is a camera whip or a dissolve, not a picture of its own
MIN_OVERLAP = 0.4  # share of the frame two matched frames must overlap in
BLANK_STD = 4.0  # a frame with less contrast than this (0-255 grey) is black or a flat fade: no picture


class HoldsError(Exception):
    pass


# ---------------------------------------------------------------- frames


@dataclass
class Frames:
    times: np.ndarray  # seconds
    grey: np.ndarray  # (n, h, w) float32 0-255
    colour: np.ndarray  # (n, 3) mean R, G, B
    width: int  # the video's size
    height: int
    duration: float


def probe(video: Path) -> tuple[int, int, float]:
    proc = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
                           "stream=width,height:format=duration", "-of", "json", str(video)],
                          capture_output=True, text=True)
    if proc.returncode != 0:
        raise HoldsError(f"ffprobe failed on {video}: {proc.stderr.strip()[-300:]}")
    data = json.loads(proc.stdout)
    stream = (data.get("streams") or [{}])[0]
    return int(stream.get("width", 0)), int(stream.get("height", 0)), float(data["format"]["duration"])


def read_frames(video: Path, step: float, workers: int = 3) -> Frames:
    """A frame every step seconds, decoded by up to `workers` ffmpeg processes on parts of the video."""
    from concurrent.futures import ThreadPoolExecutor
    width, height, duration = probe(video)
    if not width or not height:
        raise HoldsError(f"{video} has no video stream")
    if width >= height:
        w, h = SIZE, max(2, round(SIZE * height / width / 2) * 2)
    else:
        w, h = max(2, round(SIZE * width / height / 2) * 2), SIZE
    count = max(1, int(duration / step + 1e-6))
    per = math.ceil(count / workers)
    parts = [(k, min(per, count - k)) for k in range(0, count, per)]

    def decode(part: tuple[int, int]) -> np.ndarray:
        first, n = part
        # fps=1/step after an input seek puts output frame k at first*step + k*step
        proc = subprocess.run(["ffmpeg", "-v", "error", "-ss", f"{first * step:.3f}", "-i", str(video),
                               "-vf", f"fps=1/{step},scale={w}:{h}:flags=area", "-frames:v", str(n),
                               "-pix_fmt", "rgb24", "-f", "rawvideo", "-"], capture_output=True)
        if proc.returncode != 0:
            raise HoldsError(f"ffmpeg failed on {video}: {proc.stderr.decode(errors='replace').strip()[-300:]}")
        raw = np.frombuffer(proc.stdout, np.uint8)
        got = min(n, raw.size // (w * h * 3))
        return raw[:got * w * h * 3].reshape(got, h, w, 3)

    with ThreadPoolExecutor(max_workers=workers) as pool:
        chunks = list(pool.map(decode, parts))
    # a part that came back short (the last frames of a file) only shortens the end
    rgb = np.concatenate(chunks).astype(np.float32) if chunks else np.zeros((0, h, w, 3), np.float32)
    grey = rgb @ np.array([0.299, 0.587, 0.114], np.float32)
    return Frames(np.arange(len(rgb)) * step, grey, rgb.mean(axis=(1, 2)), width, height, duration)


def mask_band(frames: Frames, top: float, bottom: float) -> None:
    """Flatten the rows from top to bottom (px of the video) in every frame, so burned-in captions take no part.

    Captions of the same style in the same place look alike from shot to shot; in a dark frame they are most of the
    fine detail, and two different pictures matched on them (a Short cut from a dark still to a dark map was one
    12 s hold)."""
    n, h, _ = frames.grey.shape
    y0 = max(0, int(math.floor(top / frames.height * h)) - 1)
    y1 = min(h, int(math.ceil(bottom / frames.height * h)) + 1)
    if y1 <= y0:
        return
    frames.grey[:, y0:y1, :] = frames.grey[:, y0:y1, :].mean(axis=(1, 2))[:, None, None]


def caption_band(layout: object, width: int, height: int) -> Optional[tuple[float, float]]:
    """(top, bottom) in px of this video of the caption band a video-engine build/layout.json records for its frame
    shape (a half-size draft has the same band at half the px)."""
    if not isinstance(layout, dict) or not width or not height:
        return None
    for a in (layout.get("aspects") or {}).values():
        band = a.get("caption_band") if isinstance(a, dict) else None
        w, h = (float(a.get("width", 0)), float(a.get("height", 0))) if isinstance(a, dict) else (0.0, 0.0)
        if band and w and h and abs(w / h - width / height) < 0.01:
            k = height / h
            return float(band[1]) * k, (float(band[1]) + float(band[3])) * k
    return None


# ---------------------------------------------------------------- matching


def box_blur(a: np.ndarray, r: int) -> np.ndarray:
    """Mean over a (2r+1) square, edges repeated."""
    p = np.pad(a, r, mode="edge")
    c = np.cumsum(np.cumsum(p, axis=0), axis=1)
    c = np.pad(c, ((1, 0), (1, 0)))
    k = 2 * r + 1
    return (c[k:, k:] - c[:-k, k:] - c[k:, :-k] + c[:-k, :-k]) / (k * k)


def high_pass(a: np.ndarray) -> np.ndarray:
    """The frame less its broad light: vignettes, fades and lighting changes do not count as a match."""
    return a - box_blur(box_blur(a, 6), 6)


def zoom(a: np.ndarray, s: float) -> np.ndarray:
    """The middle 1/s of the frame enlarged back to its size (s >= 1)."""
    from PIL import Image
    h, w = a.shape
    cw, ch = w / s, h / s
    x0, y0 = (w - cw) / 2, (h - ch) / 2
    img = Image.fromarray(a, mode="F").resize((w, h), Image.Resampling.BILINEAR, box=(x0, y0, x0 + cw, y0 + ch))
    return np.asarray(img, np.float32)


def overlap_ncc(a: np.ndarray, b: np.ndarray, dy: int, dx: int) -> float:
    """Normalised correlation of a and b where b moved by (dy, dx) overlaps a; -1 when they hardly overlap."""
    h, w = a.shape
    hh, ww = h - abs(dy), w - abs(dx)
    if hh <= 0 or ww <= 0 or hh * ww < MIN_OVERLAP * h * w:
        return -1.0
    p = a[max(0, dy):max(0, dy) + hh, max(0, dx):max(0, dx) + ww]
    q = b[max(0, -dy):max(0, -dy) + hh, max(0, -dx):max(0, -dx) + ww]
    p = p - p.mean()
    q = q - q.mean()
    d = float(np.sqrt((p * p).sum() * (q * q).sum()))
    return float((p * q).sum()) / d if d > 1e-6 else -1.0


class Matcher:
    """How well frame j shows the same picture as frame i, allowing for a zoom of 0.75x to 1.33x and any pan."""

    def __init__(self, grey: np.ndarray) -> None:
        self.grey = grey
        h, w = grey.shape[1:]
        self.window = np.outer(np.hanning(h), np.hanning(w)).astype(np.float32)
        self.cache: dict[tuple[int, float], tuple[np.ndarray, np.ndarray]] = {}

    def prepared(self, i: int, s: float, keep: bool = True) -> tuple[np.ndarray, np.ndarray]:
        """Frame i zoomed by s, high-passed, and its spectrum; the last few frames' are kept (frames are compared
        with their neighbours)."""
        key = (i, s)
        if key in self.cache:
            return self.cache[key]
        a = high_pass(self.grey[i] if s == 1.0 else zoom(self.grey[i], s))
        found = (a, np.fft.rfft2(a * self.window))
        if keep:
            if len(self.cache) >= 4 * len(SCALES):
                self.cache.pop(next(iter(self.cache)))
            self.cache[key] = found
        return found

    def at_scale(self, i: int, j: int, s: float, keep: bool = True) -> float:
        h, w = self.grey.shape[1:]
        # zoom into one of the two, never out (no empty borders)
        a, fa = self.prepared(i, 1.0 if s >= 1 else 1 / s, keep)
        b, fb = self.prepared(j, s if s >= 1 else 1.0, keep)
        r = fa * np.conj(fb)
        r /= np.abs(r) + 1e-6
        corr = np.fft.irfft2(r, s=(h, w))
        best = -1.0
        for idx in np.argsort(corr.ravel())[-3:]:
            dy, dx = (int(v) for v in np.unravel_index(int(idx), corr.shape))
            dy = dy - h if dy > h // 2 else dy
            dx = dx - w if dx > w // 2 else dx
            best = max(best, overlap_ncc(a, b, dy, dx))
        return best

    def score(self, i: int, j: int) -> float:
        best, best_s = -1.0, 1.0
        for s in SCALES:
            v = self.at_scale(i, j, s)
            if v > best:
                best, best_s = v, s
            if best > 0.9:
                return best
        # a third of a step either side of the best scale: a zoom between two steps loses detail at both
        for k in (-1 / 3, 1 / 3):
            best = max(best, self.at_scale(i, j, best_s * SCALE_STEP ** k, keep=False))
        return best


# ---------------------------------------------------------------- look


def look(grey: np.ndarray, colour: np.ndarray) -> np.ndarray:
    """What a frame looks like wherever the camera is on the picture: its tone (a grey histogram), how much of it is
    covered in fine detail (the share of 16 px blocks above four levels of detail) and its colour cast."""
    hist = np.histogram(grey, bins=12, range=(0, 255))[0].astype(np.float32)
    hist /= hist.sum() or 1
    fine = np.abs(grey - box_blur(grey, 1))
    h, w = (grey.shape[0] // 16) * 16, (grey.shape[1] // 16) * 16
    blocks = fine[:h, :w].reshape(h // 16, 16, w // 16, 16).mean(axis=(1, 3))
    cover = np.array([(blocks > level).mean() for level in COVER_LEVELS], np.float32)
    cast = (colour - colour.mean()) / 64.0
    return np.concatenate([hist, cover, cast.astype(np.float32)])


def is_print(a: np.ndarray) -> bool:
    """Fine detail nearly everywhere: a page of type. Photographs and drawn sets leave dark or smooth areas."""
    return bool(a[12] >= PRINT_COVER[0] and a[13] >= PRINT_COVER[1])


def look_distance(a: np.ndarray, b: np.ndarray) -> float:
    """Mostly tone: how much of the grey histogram differs (0-1), plus the colour cast, plus a quarter of the
    difference in detail cover (a highlight band or a headline changes it on the same page)."""
    return float(np.abs(a[:12] - b[:12]).sum() / 2 + np.abs(a[12:16] - b[12:16]).sum() / 4
                 + np.abs(a[16:] - b[16:]).sum())


# ---------------------------------------------------------------- shots and holds


@dataclass
class Shot:
    first: int  # frame indexes, inclusive
    last: int
    look: np.ndarray = field(repr=False, default_factory=lambda: np.zeros(0))

    def frames(self) -> range:
        return range(self.first, self.last + 1)


@dataclass
class Hold:
    shots: list[Shot]
    start: float
    end: float
    on_screen: float  # seconds, cutaways not counted
    cutaways: int = 0  # breaks in the hold where something else was on screen

    def frames(self) -> list[int]:
        return [k for s in self.shots for k in s.frames()]


def print_alike(a: np.ndarray, b: np.ndarray) -> bool:
    """Two looks of print that look the same (see same_picture)."""
    return is_print(a) and is_print(b) and look_distance(a, b) <= LOOK


def shots(frames: Frames, matcher: Matcher) -> list[Shot]:
    """Runs of frames that each show the same picture as the frame before (or the one before that, so one odd frame,
    an impact flash or a dissolve's middle, does not cut a shot). A fast move over a page blurs the frames past
    matching, so two frames of print that look the same continue a shot too. Blank frames belong to no shot."""
    n = len(frames.times)
    blank = frames.grey.reshape(n, -1).std(axis=1) < BLANK_STD
    looks = [look(frames.grey[k], frames.colour[k]) for k in range(n)]

    def linked(i: int, j: int) -> bool:
        return print_alike(looks[i], looks[j]) or matcher.score(i, j) >= LINK

    out: list[Shot] = []
    cur: Optional[Shot] = None
    for i in range(n):
        if blank[i]:
            cur = None
            continue
        joined = False
        if cur is not None:
            joined = linked(cur.last, i)
            if not joined and cur.last == i - 1 and cur.last > cur.first and not blank[i - 2]:
                joined = linked(i - 2, i)
        if joined and cur is not None:
            cur.last = i
        else:
            cur = Shot(i, i)
            out.append(cur)
    for s in out:
        s.look = np.median(np.stack([looks[k] for k in s.frames()]), axis=0)
    return out


def same_picture(a: Shot, b: Shot, matcher: Matcher) -> bool:
    """The same picture: the frames on either side of the gap match, or both are print that looks the same (the camera
    can move down a page during a cutaway; a photograph does not look the same somewhere else on it, so only the
    frames count for one)."""
    if print_alike(a.look, b.look):
        return True
    ends = [a.last, max(a.first, a.last - 2)]
    starts = [b.first, min(b.last, b.first + 2)]
    return any(matcher.score(i, j) >= LINK for i in ends for j in starts)


def holds(frames: Frames, step: float, bridge: float, matcher: Optional[Matcher] = None) -> list[Hold]:
    matcher = matcher or Matcher(frames.grey)
    found = shots(frames, matcher)
    groups: list[list[Shot]] = []
    for s in found:
        t = frames.times[s.first]
        home = None
        # the most recent picture first; a cutaway can hold pictures of its own, so look past them
        for g in sorted(groups, key=lambda g: -g[-1].last):
            if t - (frames.times[g[-1].last] + step) > bridge:
                break
            if same_picture(g[-1], s, matcher):
                home = g
                break
        if home is not None:
            home.append(s)
        elif (s.last - s.first + 1) * step >= MIN_SHOT:
            groups.append([s])
    out = []
    for g in groups:
        out.append(Hold(g, float(frames.times[g[0].first]), float(min(frames.times[g[-1].last] + step, frames.duration)),
                        float(sum((s.last - s.first + 1) * step for s in g)),
                        sum(1 for a, b in zip(g, g[1:]) if b.first > a.last + 1)))
    return out


# ---------------------------------------------------------------- chapters


def chapters_from_timeline(data: object) -> list[tuple[str, float, float]]:
    """(title, start, end) for each chapter of a video-engine timeline: scenes with the same chapter in a row are one."""
    if not isinstance(data, dict) or not isinstance(data.get("scenes"), list):
        raise HoldsError("not a video-engine timeline (no scenes)")
    out: list[tuple[str, float, float]] = []
    for scene in data["scenes"]:
        title = scene.get("chapter")
        if not title:
            continue
        start, end = float(scene["start"]), float(scene["end"])
        if out and out[-1][0] == title and abs(out[-1][2] - start) < 0.05:
            out[-1] = (title, out[-1][1], end)
        else:
            out.append((title, start, end))
    return out


def chapters_from_text(text: str, duration: float) -> list[tuple[str, float, float]]:
    """YouTube chapter lines ('0:00 The box', '1:05:30 Title') from an upload text."""
    import re
    marks = []
    for line in text.splitlines():
        m = re.match(r"\s*(?:(\d+):)?(\d{1,2}):(\d{2})\s+[-–—:]?\s*(.+)", line)
        if m:
            h, mi, s, title = m.groups()
            marks.append((title.strip(), int(h or 0) * 3600 + int(mi) * 60 + int(s)))
    return [(title, t, marks[k + 1][1] if k + 1 < len(marks) else duration) for k, (title, t) in enumerate(marks)]


def clock(t: float) -> str:
    m, s = divmod(t, 60)
    return f"{int(m)}:{s:04.1f}"


def report_lines(found: Sequence[Hold], limit: float, chapters: Sequence[tuple[str, float, float]],
                 stills: dict[int, Path]) -> list[str]:
    lines = []
    over = [h for h in found if h.on_screen > limit]
    for k, h in enumerate(found):
        if h.on_screen <= limit:
            continue
        cut = f", {h.cutaways} cutaway{'s' if h.cutaways != 1 else ''} not counted" if h.cutaways else ""
        still = f"  still {stills[k]}" if k in stills else ""
        lines.append(f"HOLD {clock(h.start)}-{clock(h.end)} ({h.start:.1f}-{h.end:.1f} s): the same picture on screen "
                     f"{h.on_screen:.1f} s of {h.end - h.start:.1f} s{cut}{still}")
    for title, start, end in chapters:
        inside = [h for h in found if start <= (h.start + h.end) / 2 < end]
        if inside:
            h = max(inside, key=lambda x: x.on_screen)
            mark = "OVER" if h.on_screen > limit else "ok"
            lines.append(f"chapter {clock(start)} {title}: longest hold {h.on_screen:.1f} s at "
                         f"{clock(h.start)}-{clock(h.end)} {mark}")
        else:
            lines.append(f"chapter {clock(start)} {title}: no picture held")
    longest = max(found, key=lambda x: x.on_screen) if found else None
    lines.append(f"{len(over)} holds over {limit:g} s" + (
        f"; longest {longest.on_screen:.1f} s at {clock(longest.start)}-{clock(longest.end)}" if longest else ""))
    return lines
