"""qc joins: where each picture change (hard cut, crossfade, wipe, fade-in) lands against the narration (the person, MEDAA-417, MEDAA-418).

A join is a picture change inside a pause of 0.3 s or more after a sentence ends. It fails when the new picture arrives
less than LEAD seconds before the next word: the whole pause stayed on the old shot and the new one lands on the
word, which reads as a jump. A cut inside a sentence is listed and not judged (a cut on an action word is a
choice). This checks the picture only; `qc seams` checks the voice track.

Only our own edits are judged (MEDAA-519): a picture change inside a footage() clip (the timeline's real_media spans
of kind footage) is the source's own cut or tape breakup and is skipped, and a flash or static burst shorter than
BURST followed by the next shot is one cut, timed from the burst.
"""

from __future__ import annotations

import re
import subprocess
from dataclasses import dataclass
from pathlib import Path

LEAD = 0.25  # s the new picture should be on screen before the next line's first word
MIN_PAUSE = 0.3  # s of silence after a sentence for a cut to count as a join
SOFT_FRAME = 0.015  # per-frame scene score that counts as part of a change
SOFT_TOTAL = 0.25  # the scores of one change add up to at least this (a hard cut is one frame over it)
SOFT_PEAK = 0.045  # the strongest frame of a soft change scores at least this; camera pushes and animations on the word score lower
SOFT_SPAN = 1.0  # s; a longer run is a camera drift or motion, not a join
BURST = 0.3  # s; a picture on screen for less than this (a static burst, a flash) and the shot after it are one cut
EDGE = 0.1  # s; a change this close to a footage clip's start or end is our cut into or out of the clip


class JoinsError(Exception):
    pass


@dataclass
class Cut:
    t: float
    kind: str  # join, mid, outside, footage (inside a footage clip: the source's own, not judged)
    pause: float = 0.0
    since: float = 0.0  # s after the last word
    lead: float = 0.0  # s before the next word
    prev: str = ""
    next: str = ""
    failed: bool = False


@dataclass
class Report:
    cuts: list[Cut]
    lead: float
    merged: int = 0  # changes folded into the burst before them

    @property
    def footage(self) -> list[Cut]:
        return [c for c in self.cuts if c.kind == "footage"]

    @property
    def joins(self) -> list[Cut]:
        return [c for c in self.cuts if c.kind == "join"]

    @property
    def failed(self) -> list[Cut]:
        return [c for c in self.cuts if c.failed]


def scene_events(frames: list[tuple[float, float]]) -> list[float]:
    """Times of picture changes from per-frame scene scores: a hard cut is one frame over SCENE, a crossfade,
    wipe or fade-in is a run of small scores (over SOFT_FRAME, one-frame gaps allowed) that add up to SOFT_TOTAL
    or more within SOFT_SPAN s, with a frame of SOFT_PEAK or more. Each is placed where half of it has happened. Slow drifts and long motion are skipped."""
    events: list[list[tuple[float, float]]] = []
    cur: list[tuple[float, float]] = []
    gap = 0
    for t, s in frames:
        if s > SOFT_FRAME:
            cur.append((t, s))
            gap = 0
        elif cur:
            gap += 1
            if gap > 1:
                events.append(cur)
                cur, gap = [], 0
    if cur:
        events.append(cur)
    out = []
    for e in events:
        total = sum(s for _, s in e)
        if total < SOFT_TOTAL or e[-1][0] - e[0][0] > SOFT_SPAN or max(x for _, x in e) < SOFT_PEAK:
            continue
        acc = 0.0
        for t, s in e:
            acc += s
            if acc >= total / 2:
                out.append(t)
                break
    return out


def frame_scores(video: Path) -> list[tuple[float, float]]:
    """(time, scene score) of every frame, from ffmpeg on a 270 px copy of the video."""
    try:
        out = subprocess.run(["ffmpeg", "-hide_banner", "-i", str(video), "-vf",
                              "scale=270:-1,select='gte(scene,0)',metadata=print:file=-", "-an", "-f", "null", "-"],
                             capture_output=True, text=True).stdout
    except OSError as e:
        raise JoinsError(f"cannot run ffmpeg: {e}") from e
    return [(float(t), float(s)) for t, s in re.findall(r"pts_time:([\d.]+)\s*\n\s*lavfi\.scene_score=([\d.]+)", out)]


def find_cuts(video: Path) -> list[float]:
    """Times of the picture changes (hard cuts and soft ones)."""
    return scene_events(frame_scores(video))


def sentence_end(word: str) -> bool:
    return word.rstrip("\"')”’").endswith((".", "?", "!", ":", "…"))


def merge_bursts(cuts: list[float], burst: float = BURST) -> list[float]:
    """A picture held for less than burst s (a static burst, a flash) and the shot after it read as one cut, at the
    time the burst began."""
    out: list[float] = []
    for t in sorted(cuts):
        if out and t - out[-1] < burst:
            continue
        out.append(t)
    return out


def inside(t: float, spans: list[tuple[float, float]]) -> bool:
    return any(a + EDGE < t < b - EDGE for a, b in spans)


def judge(cuts: list[float], words: list[dict], lead: float = LEAD,
          footage: list[tuple[float, float]] | None = None) -> Report:
    words = sorted(words, key=lambda w: w["start"])
    out: list[Cut] = []
    kept = merge_bursts(cuts)
    for t in kept:
        if inside(t, footage or []):
            out.append(Cut(t, "footage"))
            continue
        prev = [w for w in words if w["end"] <= t]
        nxt = [w for w in words if w["start"] >= t]
        if not prev or not nxt:
            out.append(Cut(t, "outside"))
            continue
        p, n = prev[-1], nxt[0]
        pause = n["start"] - p["end"]
        if pause < MIN_PAUSE or not sentence_end(p["w"]):
            out.append(Cut(t, "mid", pause, t - p["end"], n["start"] - t, p["w"], n["w"]))
            continue
        c = Cut(t, "join", pause, t - p["end"], n["start"] - t, p["w"], n["w"])
        c.failed = c.lead < lead
        out.append(c)
    return Report(out, lead, len(cuts) - len(kept))


def read_words(timeline: dict) -> list[dict]:
    words = timeline.get("words") if isinstance(timeline, dict) else None
    if not words:
        raise JoinsError("the timeline has no words (a video without narration has no joins to check)")
    return words


def footage_spans(timeline: dict, aspect: str | None = None) -> list[tuple[float, float]]:
    """(start, end) of each footage() clip on screen, from the timeline's real_media (for this aspect when given)."""
    spans = []
    for e in timeline.get("real_media") or [] if isinstance(timeline, dict) else []:
        if not isinstance(e, dict) or e.get("kind") != "footage":
            continue
        if aspect and e.get("aspect") and e["aspect"] != aspect:
            continue
        spans.append((float(e["start"]), float(e["end"])))
    return spans


def report_lines(r: Report) -> list[str]:
    lines = []
    for c in r.cuts:
        if c.kind == "footage":
            continue
        if c.kind == "outside":
            lines.append(f"{c.t:7.2f} s  outside the narration")
        elif c.kind == "mid":
            lines.append(f"{c.t:7.2f} s  mid-sentence (pause {c.pause:.2f} s), {c.lead:.2f} s before \"{c.next}\"  not judged")
        else:
            verdict = f"FAIL: new picture lands {c.lead:.2f} s before the word (want {r.lead:g} s or more)" \
                if c.failed else "ok"
            lines.append(f"{c.t:7.2f} s  join: {c.since:.2f} s after \"{c.prev}\", {c.lead:.2f} s before \"{c.next}\"  {verdict}")
    if r.merged or r.footage:
        lines.append(f"skipped: {len(r.footage)} picture changes inside footage clips (the source's own), "
                     f"{r.merged} shots after a burst under {BURST:g} s (one cut with the burst)")
    lines.append(f"{len(r.cuts) - len(r.footage)} cuts, {len(r.joins)} joins, {len(r.failed)} land on the next word"
                 + ("  FAIL" if r.failed else "  ok"))
    if r.failed:
        lines.append("  Move each failed cut into the middle of its pause (at least "
                     f"{r.lead:g} s before the line), with the old shot settled.")
    return lines
