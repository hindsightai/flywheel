#!/usr/bin/env python3
"""Natural ad-break points for a long video: YouTube mid-rolls and Spotify's required break.

Usage: ad-breaks <project-dir | timeline.json> [--breaks N] [--write] [--json]
       ad-breaks --from-video FILE.mp4 [--breaks N] [--scene-changes] [--json]

From a build's timeline (every long-form build records the result in build/timeline.json as ad_breaks, and finish.py
prints it): a break sits where the narration is paused and a sentence has ended, never inside a sentence or a word.
The candidates are the scene changes that fall in such a pause and the pauses between sentences inside a scene.
Scene changes are preferred, and a chapter start more than a plain scene change, then longer pauses.

From a finished MP4 (nothing is re-edited or re-encoded): ffmpeg's silencedetect finds the pauses, and with
--scene-changes a pause that holds a picture cut is preferred. "Silent" means 6 dB under the video's mean volume, so
a pause with a music bed under it counts; --noise-db sets a fixed level instead.

The rules, for both:
  how many   one break per about 7 minutes of runtime, at least one (--breaks N sets it)
  where      the first break is at about 40 percent of the runtime when there is one, else spread evenly
  limits     none in the first 2 minutes or the last 60 s; at least 3 minutes between two breaks
A video too short for a pause inside those limits gets no break. A Short gets none.

Standard library only (ffmpeg and ffprobe for --from-video).
"""

from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path

import formats
from schema import AdBreak, AdBreakKind, SchemaError, Timeline, TimelineLine, TimelineScene, Word, read_timeline

FIRST_BREAK_AFTER_S = 120.0  # YouTube mid-rolls: not in the first 2 minutes
LAST_BREAK_BEFORE_END_S = 60.0  # and not in the last minute
MIN_GAP_S = 180.0  # least time between two breaks
BREAK_EVERY_S = 420.0  # one break per about 7 minutes
FIRST_BREAK_SHARE = 0.4  # the single break, or the first, goes at about this share of the runtime
MIN_PAUSE_S = 0.4  # a shorter pause is a breath, not a place to cut away
NEAR_S = 90.0  # a break further than this from its target is only used when nothing nearer exists, and then for the first
AUTO_NOISE_BELOW_MEAN_DB = 6.0  # a finished video's pauses still carry its music bed: silent is this far under its mean
TOL_S = 0.02  # timing noise when comparing a word's end with a scene start
SENTENCE_END = re.compile(r'''[.!?…]['")\]’”]*$''')
# What a candidate is worth, in seconds of distance from its target.
CHAPTER_BONUS_S = 45.0
SCENE_CHANGE_BONUS_S = 20.0  # a picture cut in the pause of a finished video
PAUSE_BONUS_S_PER_S = 10.0
PAUSE_BONUS_CAP_S = 3.0
INSIDE_A_SCENE_PENALTY_S = 90.0  # a pause between sentences inside a scene, against a scene change


class AdBreakError(Exception):
    """The input cannot give ad breaks: no timeline, no video, or no pause to break at."""


@dataclass(frozen=True)
class Candidate:
    t: float
    kind: AdBreakKind
    pause_s: float
    chapter: str | None = None
    scene_change: bool = False  # finished video: a picture cut falls in the pause
    inside_scene: bool = False

    @property
    def worth(self) -> float:
        """Seconds of distance this candidate is worth: a negative cost."""
        return ((CHAPTER_BONUS_S if self.kind == 'chapter' else 0.0)
                + (SCENE_CHANGE_BONUS_S if self.scene_change else 0.0)
                + min(self.pause_s, PAUSE_BONUS_CAP_S) * PAUSE_BONUS_S_PER_S
                - (INSIDE_A_SCENE_PENALTY_S if self.inside_scene else 0.0))

    def reason(self) -> str:
        pause = f'{self.pause_s:.1f} s pause'
        if self.kind == 'chapter':
            return f"chapter start '{self.chapter}', {pause}"
        if self.kind == 'scene':
            return f'scene change in a {pause}'
        return pause + (' between sentences' if self.inside_scene else '') + (', with a scene change' if self.scene_change else '')


def break_count(duration: float) -> int:
    return max(1, round(duration / BREAK_EVERY_S))


def targets(duration: float, count: int) -> list[float]:
    """Where the breaks would ideally go: the single break at 40 percent, several spread evenly."""
    if count <= 1:
        return [FIRST_BREAK_SHARE * duration]
    return [duration * k / (count + 1) for k in range(1, count + 1)]


def limits(duration: float) -> tuple[float, float]:
    return FIRST_BREAK_AFTER_S, duration - LAST_BREAK_BEFORE_END_S


def choose(candidates: list[Candidate], duration: float, count: int) -> list[Candidate]:
    """Up to `count` candidates, each the best for one target, inside the limits and at least MIN_GAP_S apart.
    A target with nothing within NEAR_S is skipped, unless nothing at all was found: the first break is then the best
    candidate anywhere inside the limits."""
    lo, hi = limits(duration)
    inside = sorted((c for c in candidates if lo <= c.t <= hi), key=lambda c: c.t)
    chosen: list[Candidate] = []

    def best(target: float, radius: float | None) -> Candidate | None:
        fits = [c for c in inside if all(abs(c.t - b.t) >= MIN_GAP_S for b in chosen)
                and (radius is None or abs(c.t - target) <= radius)]
        return min(fits, key=lambda c: (abs(c.t - target) - c.worth, c.t), default=None)

    for target in targets(duration, count):
        found = best(target, NEAR_S)
        if found:
            chosen.append(found)
    if not chosen:
        found = best(targets(duration, count)[0], None)
        if found:
            chosen.append(found)
    return sorted(chosen, key=lambda c: c.t)


def as_break(c: Candidate) -> AdBreak:
    out: AdBreak = {'t': round(c.t, 3), 'kind': c.kind, 'pause_s': round(c.pause_s, 2), 'reason': c.reason()}
    if c.chapter is not None:
        out['chapter'] = c.chapter
    return out


# ---------- from a build's timeline ----------

def chapter_starts(scenes: list[TimelineScene]) -> dict[str, float]:
    """Chapter name -> start, by the scene where a chapter title first appears (a scene without one continues the
    last chapter)."""
    starts: dict[str, float] = {}
    last: str | None = None
    for scene in scenes:
        name = scene['chapter']
        if name is not None and name != last:
            starts[name] = scene['start']
            last = name
    return starts


def ends_a_sentence(text: str) -> bool:
    return bool(SENTENCE_END.search(text.strip()))


def pause_around(t: float, words: list[Word]) -> float | None:
    """The silence between the last word before t and the first after it; None when a word spans t or there is no
    word on one side."""
    before = [w['end'] for w in words if w['end'] <= t + TOL_S]
    after = [w['start'] for w in words if w['start'] >= t - TOL_S]
    if not before or not after or any(w['start'] < t - TOL_S and w['end'] > t + TOL_S for w in words):
        return None
    return min(after) - max(before)


def timeline_candidates(timeline: Timeline) -> list[Candidate]:
    words = timeline['words']
    lines = sorted(timeline['lines'], key=lambda ln: ln['start'])
    chapters = {start: name for name, start in chapter_starts(timeline['scenes']).items()}
    found: list[Candidate] = []
    for scene in timeline['scenes'][1:]:
        t = scene['start']
        spoken = [ln for ln in lines if ln['end'] <= t + TOL_S]
        pause = pause_around(t, words)
        if pause is None or pause < MIN_PAUSE_S or not spoken or not ends_a_sentence(spoken[-1]['text']):
            continue
        if any(ln['start'] < t - TOL_S and ln['end'] > t + TOL_S for ln in lines):
            continue
        name = chapters.get(t)
        found.append(Candidate(t, 'chapter' if name else 'scene', pause, name))
    boundaries = [c.t for c in found]
    for a, b in zip(lines, lines[1:]):
        gap = b['start'] - a['end']
        if gap < MIN_PAUSE_S or not ends_a_sentence(a['text']) or any(a['end'] - TOL_S <= t <= b['start'] + TOL_S for t in boundaries):
            continue
        found.append(Candidate((a['end'] + b['start']) / 2, 'pause', gap, inside_scene=True))
    return found


def pick_from_timeline(timeline: Timeline, count: int | None = None) -> list[AdBreak]:
    """The ad breaks of a build, [] for a format without them (a Short) or a video too short for one."""
    if not formats.from_timeline(timeline).profile.ad_breaks:
        return []
    wanted = count if count is not None else break_count(timeline['duration'])
    return [as_break(c) for c in choose(timeline_candidates(timeline), timeline['duration'], wanted)]


# ---------- from a finished video ----------

@dataclass(frozen=True)
class Silence:
    start: float
    end: float


def run_ffmpeg(args: list[str], what: str) -> str:
    """ffmpeg's stderr, where silencedetect and showinfo log."""
    try:
        res = subprocess.run(['ffmpeg', '-hide_banner', '-nostats', '-nostdin', *args], capture_output=True, text=True)
    except FileNotFoundError as e:
        raise AdBreakError('ffmpeg is not installed') from e
    if res.returncode != 0:
        raise AdBreakError(f'ffmpeg could not read {what}: {res.stderr.strip().splitlines()[-1] if res.stderr.strip() else res.returncode}')
    return res.stderr


def video_seconds(path: Path) -> float:
    try:
        res = subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', str(path)],
                             capture_output=True, text=True)
    except FileNotFoundError as e:
        raise AdBreakError('ffprobe is not installed') from e
    try:
        return float(res.stdout.strip())
    except ValueError:
        raise AdBreakError(f'{path} is not a video ffprobe can read') from None


def mean_volume_db(path: Path) -> float:
    log = run_ffmpeg(['-i', str(path), '-vn', '-af', 'volumedetect', '-f', 'null', '-'], str(path))
    m = re.search(r'mean_volume: (-?[\d.]+) dB', log)
    if not m:
        raise AdBreakError(f'{path} has no sound to find pauses in')
    return float(m.group(1))


def detect_silences(path: Path, noise_db: float, min_s: float = 0.4) -> list[Silence]:
    log = run_ffmpeg(['-i', str(path), '-vn', '-af', f'silencedetect=noise={noise_db}dB:d={min_s}', '-f', 'null', '-'], str(path))
    found: list[Silence] = []
    start: float | None = None
    for line in log.splitlines():
        m = re.search(r'silence_start: (-?[\d.]+)', line)
        if m:
            start = max(0.0, float(m.group(1)))
            continue
        m = re.search(r'silence_end: ([\d.]+)', line)
        if m and start is not None:
            found.append(Silence(start, float(m.group(1))))
            start = None
    return found


def detect_scene_changes(path: Path, threshold: float = 0.3) -> list[float]:
    """Times of picture cuts, found on a small, slow copy of the picture so the pass is cheap."""
    log = run_ffmpeg(['-i', str(path), '-an', '-vf', f'fps=4,scale=160:-2,select=gt(scene\\,{threshold}),showinfo', '-f', 'null', '-'], str(path))
    return [float(m.group(1)) for m in re.finditer(r'pts_time:([\d.]+)', log)]


def silence_candidates(silences: list[Silence], cuts: list[float] | None) -> list[Candidate]:
    return [Candidate((s.start + s.end) / 2, 'pause', s.end - s.start,
                      scene_change=bool(cuts) and any(s.start - 0.5 <= c <= s.end + 0.5 for c in cuts or []))
            for s in silences]


def pick_from_video(path: Path, count: int | None = None, noise_db: float | None = None, min_pause: float = MIN_PAUSE_S,
                    scene_changes: bool = False) -> list[AdBreak]:
    """Ad breaks for a finished MP4 from its own sound (and picture cuts). noise_db is the level below which sound
    counts as silence (default: AUTO_NOISE_BELOW_MEAN_DB under the video's mean volume). Raises AdBreakError when the
    video has no pause inside the limits to break at."""
    if not path.is_file():
        raise AdBreakError(f'no such video: {path}')
    duration = video_seconds(path)
    lo, hi = limits(duration)
    if hi < lo:
        raise AdBreakError(f'{path.name} runs {duration:.0f} s, too short for a break between {lo:.0f} s and {LAST_BREAK_BEFORE_END_S:.0f} s from the end')
    level = noise_db if noise_db is not None else mean_volume_db(path) - AUTO_NOISE_BELOW_MEAN_DB
    silences = detect_silences(path, level, min_pause)
    cuts = detect_scene_changes(path) if scene_changes else None
    wanted = count if count is not None else break_count(duration)
    picked = choose(silence_candidates(silences, cuts), duration, wanted)
    if not picked:
        raise AdBreakError(f'no pause of {min_pause:g} s or more below {level:.0f} dB between {lo:.0f} s and {hi:.0f} s in '
                           f'{path.name} ({len(silences)} pauses elsewhere); try --noise-db with a higher level, or --min-pause 0.3')
    return [as_break(c) for c in picked]


# ---------- the command ----------

def clock(t: float) -> str:
    whole = int(t)
    h, rest = divmod(whole, 3600)
    m, s = divmod(rest, 60)
    return f'{h}:{m:02d}:{s:02d}' if h else f'{m}:{s:02d}'


def render(found: list[AdBreak]) -> str:
    return '\n'.join(f"{clock(b['t']):>7}  {b['reason']}" for b in found)


def timeline_path(given: Path) -> Path:
    path = given / 'build' / 'timeline.json' if given.is_dir() else given
    if not path.is_file():
        raise AdBreakError(f'no timeline at {path}; give a project folder or a build/timeline.json')
    return path


def write_into(path: Path, found: list[AdBreak]) -> None:
    raw: dict[str, object] = json.loads(path.read_text())
    raw['ad_breaks'] = found
    path.write_text(json.dumps(raw, indent=1))


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog='ad-breaks', description=__doc__.split('\n\n')[0] if __doc__ else None)
    ap.add_argument('project', nargs='?', help='a project folder or its build/timeline.json')
    ap.add_argument('--from-video', metavar='FILE', help='find the pauses of a finished MP4 instead (no re-edit, no re-encode)')
    ap.add_argument('--breaks', type=int, metavar='N', help='how many breaks (default: one per about 7 minutes, at least one)')
    ap.add_argument('--write', action='store_true', help='record the breaks in the timeline as ad_breaks')
    ap.add_argument('--json', action='store_true', help='print the breaks as JSON')
    ap.add_argument('--scene-changes', action='store_true', help='with --from-video: prefer a pause that holds a picture cut')
    ap.add_argument('--noise-db', type=float, help='with --from-video: below this level is silence (default: 6 dB under the video\'s mean volume)')
    ap.add_argument('--min-pause', type=float, default=MIN_PAUSE_S, help=f'with --from-video: the shortest pause in seconds (default {MIN_PAUSE_S:g})')
    args = ap.parse_args(argv)
    try:
        if args.breaks is not None and args.breaks < 1:
            raise AdBreakError('--breaks must be 1 or more')
        if (args.from_video is None) == (args.project is None):
            raise AdBreakError('give a project folder or timeline, or --from-video FILE')
        if args.from_video is not None:
            if args.write:
                raise AdBreakError('--write records breaks in a timeline; it does not go with --from-video')
            found = pick_from_video(Path(args.from_video), args.breaks, args.noise_db, args.min_pause, args.scene_changes)
        else:
            path = timeline_path(Path(args.project))
            found = pick_from_timeline(read_timeline(path), args.breaks)
            if args.write:
                write_into(path, found)
    except (AdBreakError, SchemaError) as e:
        print(f'ad-breaks: {e}', file=sys.stderr)
        return 2
    if args.json:
        print(json.dumps(found, indent=1))
    else:
        print(render(found) if found else 'no ad breaks (a Short, or no pause inside the limits)')
    return 0


if __name__ == '__main__':
    sys.exit(main())
