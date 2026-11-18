"""qc realmedia: how much of a video shows the real thing, chapter by chapter, from the engine's record.

The person found a ten-minute explainer that is only animation hard to watch (MEDAA-419): the animation explains how a
thing works, real photos and footage show the real thing, and a long form needs both in every chapter. The engine
records every real photo and clip (engine/media.js: photo(), footage()) with each span it is on screen, its source
and its owner class in build/timeline.json (`real_media`, per aspect; `real_media_aspects` names the aspects
recorded). This reads that record; it does not look at the pixels, so a real photo drawn without photo() does not
count.

Per chapter (scenes with the same chapter in a row): the real items on screen, the share of the chapter's time with
real media on screen, and the longest stretch with none. For the whole video: the longest stretch with none, the
time claim-risk media (news, documentary or other channels' clips) is on screen against a share of the running time,
and each claim-risk clip's time on screen.

Defects, with the limits of the video's format (video-engine/engine/formats.json `real_media`; flags change them): a
chapter with fewer than min_items_per_chapter real items, a stretch over max_gap_s with no real media, claim-risk
media over claim_share_max of the running time, a claim-risk clip on screen over claim_clip_max_s. A timeline that
does not record real media for the aspect (built before the record, or a part render) fails, with a note.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Optional, Sequence

Interval = tuple[float, float]


class RealMediaError(Exception):
    pass


@dataclass(frozen=True)
class Limits:
    min_items: int
    max_gap: Optional[float]
    claim_share: float
    claim_clip: float


@dataclass
class Chapter:
    title: Optional[str]  # None: scenes outside any chapter (a cold open, a title card)
    start: float
    end: float
    items: int = 0
    share: float = 0.0
    longest_gap: Interval = (0.0, 0.0)
    problems: list[str] = field(default_factory=list)


@dataclass
class Report:
    aspect: Optional[str]
    recorded: bool
    duration: float
    chapters: list[Chapter]
    items: int  # distinct real items on screen
    photos: int
    clips: int
    share: float  # of the running time with real media on screen
    longest_gap: Interval
    gaps_over: list[Interval]
    claim_time: float
    claim_clips: list[tuple[str, float]]  # (file, seconds on screen) of each claim-risk clip
    limits: Limits
    problems: list[str] = field(default_factory=list)

    @property
    def failed(self) -> bool:
        return bool(self.problems) or any(c.problems for c in self.chapters)


def union(spans: Sequence[Interval]) -> list[Interval]:
    out: list[Interval] = []
    for a, b in sorted(spans):
        if b <= a:
            continue
        if out and a <= out[-1][1] + 1e-6:
            out[-1] = (out[-1][0], max(out[-1][1], b))
        else:
            out.append((a, b))
    return out


def clip_to(spans: Sequence[Interval], a: float, b: float) -> list[Interval]:
    return [(max(a, s), min(b, e)) for s, e in spans if min(b, e) > max(a, s)]


def gaps(covered: Sequence[Interval], a: float, b: float) -> list[Interval]:
    """The stretches of [a, b] that covered (a union) leaves open."""
    out, at = [], a
    for s, e in clip_to(covered, a, b):
        if s > at:
            out.append((at, s))
        at = max(at, e)
    if b > at:
        out.append((at, b))
    return out


def length(spans: Sequence[Interval]) -> float:
    return sum(e - s for s, e in spans)


def chapters_of(timeline: dict) -> list[Chapter]:
    out: list[Chapter] = []
    for scene in timeline.get("scenes") or []:
        title = scene.get("chapter") or None
        start, end = float(scene["start"]), float(scene["end"])
        if out and out[-1].title == title and abs(out[-1].end - start) < 0.05:
            out[-1].end = end
        else:
            out.append(Chapter(title, start, end))
    return out


def pick_aspect(timeline: dict, wanted: Optional[str], main: Optional[str]) -> Optional[str]:
    recorded = list(timeline.get("real_media_aspects") or [])
    if wanted:
        return wanted
    if main and main in recorded:
        return main
    return recorded[0] if recorded else main


def analyse(timeline: dict, duration: float, limits: Limits, aspect: Optional[str]) -> Report:
    if not isinstance(timeline, dict) or not isinstance(timeline.get("scenes"), list):
        raise RealMediaError("not a video-engine timeline (no scenes)")
    recorded = aspect is not None and aspect in (timeline.get("real_media_aspects") or [])
    spans = [e for e in (timeline.get("real_media") or []) if e.get("aspect") == aspect] if recorded else []
    for e in spans:
        if e.get("owner") not in ("free", "claim-risk"):
            raise RealMediaError(f"real_media span of {e.get('file')!r} has owner {e.get('owner')!r}, not free or claim-risk")
    iv = lambda e: (float(e["start"]), min(duration, float(e["end"])))  # noqa: E731
    covered = union([iv(e) for e in spans])
    open_ = gaps(covered, 0.0, duration)
    longest = max(open_, key=lambda g: g[1] - g[0], default=(0.0, 0.0))
    claim = union([iv(e) for e in spans if e["owner"] == "claim-risk"])
    per_clip: dict[str, float] = {}
    for e in spans:
        if e["owner"] == "claim-risk" and e.get("kind") == "footage":
            key = f"{e['file']} ({e.get('in', 0)}-{e.get('out', '')} s)"
            per_clip[key] = per_clip.get(key, 0.0) + iv(e)[1] - iv(e)[0]
    kinds = {e["id"]: e.get("kind") for e in spans}
    report = Report(aspect, recorded, duration, chapters_of(timeline), len(kinds),
                    sum(1 for k in kinds.values() if k == "photo"), sum(1 for k in kinds.values() if k == "footage"),
                    length(covered) / duration if duration else 0.0, longest,
                    [g for g in open_ if limits.max_gap is not None and g[1] - g[0] > limits.max_gap + 1e-6],
                    length(claim), sorted(per_clip.items(), key=lambda kv: -kv[1]), limits)
    for c in report.chapters:
        span = c.end - c.start
        mine = [e for e in spans if iv(e)[1] > c.start + 1e-6 and iv(e)[0] < c.end - 1e-6]
        c.items = len({e["id"] for e in mine})
        inside = clip_to(covered, c.start, c.end)
        c.share = length(inside) / span if span > 0 else 0.0
        c.longest_gap = max(gaps(covered, c.start, c.end), key=lambda g: g[1] - g[0], default=(c.start, c.start))
        if c.title is not None and c.items < limits.min_items:
            c.problems.append(f"{c.items} real item{'s' if c.items != 1 else ''}, fewer than {limits.min_items}")
        if limits.max_gap is not None and c.longest_gap[1] - c.longest_gap[0] > limits.max_gap + 1e-6:
            c.problems.append(f"{c.longest_gap[1] - c.longest_gap[0]:.1f} s with no real media, over {limits.max_gap:g} s")
    if not recorded:
        report.problems.append(f"the timeline records no real media for {aspect or 'any aspect'}: built before the engine "
                               "recorded photo() and footage() (2026-10-14), or a part render; render the picture again")
    for g in report.gaps_over:
        crossed = [c for c in report.chapters if c.end > g[0] + 1e-6 and c.start < g[1] - 1e-6]
        if not any(any('no real media' in p for p in c.problems) for c in crossed):
            report.problems.append(f"{g[0]:.1f}-{g[1]:.1f} s: {g[1] - g[0]:.1f} s with no real media, over "
                                   f"{limits.max_gap:g} s (across a chapter break)")
    if duration and report.claim_time > limits.claim_share * duration + 1e-6:
        report.problems.append(f"claim-risk media {report.claim_time:.1f} s, over {limits.claim_share:.0%} of the "
                               f"running time ({limits.claim_share * duration:.1f} s)")
    for name, secs in report.claim_clips:
        if secs > limits.claim_clip + 1e-6:
            report.problems.append(f"claim-risk clip {name} on screen {secs:.1f} s, over {limits.claim_clip:g} s")
    return report


def clock(t: float) -> str:
    return f"{int(t // 60)}:{t % 60:04.1f}"


def report_lines(r: Report) -> list[str]:
    lim = r.limits
    gap = "no gap limit" if lim.max_gap is None else f"no stretch over {lim.max_gap:g} s without one"
    lines = [f"real media ({r.aspect or 'no aspect'}): {r.items} items ({r.photos} photos, {r.clips} clips), on screen "
             f"{r.share:.0%} of {r.duration:.1f} s; limits: {lim.min_items} real items a chapter, {gap}, claim-risk "
             f"under {lim.claim_share:.0%} of the running time and {lim.claim_clip:g} s a clip"]
    for c in r.chapters:
        g = c.longest_gap[1] - c.longest_gap[0]
        name = c.title if c.title is not None else "(no chapter)"
        mark = "FAIL" if c.problems else "ok  "
        lines.append(f"  {mark} {clock(c.start)}-{clock(c.end)} {name}: {c.items} items, real media {c.share:.0%} of "
                     f"{c.end - c.start:.1f} s, longest stretch with none {g:.1f} s "
                     f"({clock(c.longest_gap[0])}-{clock(c.longest_gap[1])})"
                     + (" -- " + "; ".join(c.problems) if c.problems else ""))
    lg = r.longest_gap[1] - r.longest_gap[0]
    lines.append(f"  whole video: longest stretch with no real media {lg:.1f} s ({clock(r.longest_gap[0])}-"
                 f"{clock(r.longest_gap[1])}); claim-risk {r.claim_time:.1f} s of {lim.claim_share * r.duration:.1f} s "
                 f"allowed" + "".join(f"; {n} {s:.1f} s" for n, s in r.claim_clips))
    for p in r.problems:
        lines.append(f"  FAIL {p}")
    bad = sum(1 for c in r.chapters if c.problems)
    lines.append(f"realmedia: {'FAIL' if r.failed else 'ok'}" + (f" ({bad} of {len(r.chapters)} chapters)" if bad else ""))
    return lines
