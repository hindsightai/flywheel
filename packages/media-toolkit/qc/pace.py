"""Narration pace and pauses measured on a video-engine timeline (qc pace). Standard library only.

The timeline is the engine's build/timeline.json: `words` ({line, w, start, end}, in seconds), `lines` ({id, scene}),
`scenes` (in order), `duration` and `format`. A beat is a script scene; a beat break is the silence between the last
word of one scene and the first word of the next scene that has words. A scene without words between them (a real clip
heard on its own, a held picture) is not silence: the break is then the narration's silence on either side of it, from
the last word to that scene's start plus from its end to the next word. The beat and hook limits are the video's
format's (`pace` in video-engine/engine/formats.json): the same check for a Short and a long-form video, with the gaps
each format reads best with.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Literal

import engine_path  # noqa: F401  (formats.py)
import formats

PLANNED_WPS: dict[str, float] = {'calm': 2.2, 'brisk': 2.6}
DEFAULT_MAX_WPS = 2.6
PLANNED_MARGIN = 1.10  # the planned rate plus 10 percent
SLOW_WPS = 2.2  # below this the read is noted as slow
SENTENCE_MIN = 0.1  # sentences inside a beat closer than this run together
END_MIN = 0.15  # the last word ends at least this long before the timeline does
SENTENCE_END = re.compile(r'[.?!]["”’)\]]*$')
NOT_AN_END = re.compile(r'^(?:[A-Z]\.|Dr\.|Mr\.|Mrs\.|Ms\.|Rev\.|St\.)$')  # an initial or a title ("J. B. Moore")

Level = Literal['fail', 'note']


class PaceError(Exception):
    """The timeline file does not have the shape qc pace reads."""


@dataclass(frozen=True)
class Word:
    text: str
    line: str
    scene: str
    start: float
    end: float


@dataclass(frozen=True)
class Timeline:
    duration: float
    words: tuple[Word, ...]  # in spoken order
    first_line: str
    limits: formats.PaceLimits  # the format's
    format: formats.FormatName
    spans: tuple[tuple[str, float, float], ...] = ()  # scenes without words: (id, start, end)


@dataclass(frozen=True)
class Finding:
    level: Level
    kind: Literal['pace', 'beat', 'sentence', 'hook', 'end']
    message: str


@dataclass(frozen=True)
class BeatBreak:
    before: str  # scene id
    after: str
    at: float  # end of the last word before the break
    gap: float
    verdict: str  # 'ok', a note or a failure, as printed
    across: tuple[str, ...] = ()  # scenes without words inside the break (clips)


@dataclass
class Report:
    words: int
    span: float
    wps: float
    limit: float
    limit_source: str
    gaps: formats.PaceLimits
    format: formats.FormatName
    breaks: list[BeatBreak] = field(default_factory=list)
    findings: list[Finding] = field(default_factory=list)
    clips: int = 0  # scenes without words inside the span, left out of it

    @property
    def failed(self) -> bool:
        return any(f.level == 'fail' for f in self.findings)


def _dict(value: object, what: str) -> dict[str, object]:
    if not isinstance(value, dict):
        raise PaceError(f'{what} must be an object')
    return {str(k): v for k, v in value.items()}


def _list(value: object, what: str) -> list[object]:
    if not isinstance(value, list):
        raise PaceError(f'{what} must be a list')
    return value


def _str(d: dict[str, object], key: str, what: str) -> str:
    v = d.get(key)
    if not isinstance(v, str):
        raise PaceError(f'{what} has no string {key!r}')
    return v


def _num(d: dict[str, object], key: str, what: str) -> float:
    v = d.get(key)
    if isinstance(v, bool) or not isinstance(v, (int, float)):
        raise PaceError(f'{what} has no number {key!r}')
    return float(v)


def read_timeline(data: object) -> Timeline:
    """A video-engine timeline.json (parsed JSON), checked."""
    d = _dict(data, 'the timeline')
    scene_of: dict[str, str] = {}
    order: list[str] = []
    for i, raw in enumerate(_list(d.get('lines'), "the timeline's lines")):
        line = _dict(raw, f'line {i}')
        line_id = _str(line, 'id', f'line {i}')
        scene_of[line_id] = _str(line, 'scene', f'line {line_id}')
        order.append(line_id)
    words: list[Word] = []
    for i, raw in enumerate(_list(d.get('words'), "the timeline's words")):
        w = _dict(raw, f'word {i}')
        line_id = _str(w, 'line', f'word {i}')
        if line_id not in scene_of:
            raise PaceError(f'word {i} belongs to line {line_id!r}, which is not in the timeline\'s lines')
        words.append(Word(_str(w, 'w', f'word {i}'), line_id, scene_of[line_id], _num(w, 'start', f'word {i}'),
                          _num(w, 'end', f'word {i}')))
    if not words:
        raise PaceError('the timeline has no spoken words')
    words.sort(key=lambda w: w.start)
    try:
        profile = formats.from_timeline(d).profile
    except formats.FormatError as err:
        raise PaceError(str(err)) from err
    spoken = {w.scene for w in words}
    spans: list[tuple[str, float, float]] = []
    for i, raw in enumerate(_list(d.get('scenes', []), "the timeline's scenes")):
        sc = _dict(raw, f'scene {i}')
        sid = sc.get('id')
        if isinstance(sid, str) and sid not in spoken and 'start' in sc and 'end' in sc:
            spans.append((sid, _num(sc, 'start', f'scene {sid}'), _num(sc, 'end', f'scene {sid}')))
    return Timeline(_num(d, 'duration', 'the timeline'), tuple(words), words[0].line, profile.pace, profile.name,
                    tuple(spans))


def wps_limit(pacing: str | None, max_wps: float | None) -> tuple[float, str]:
    """The highest allowed pace and where it comes from: an explicit --max-wps, else the planned pacing plus 10
    percent, else the default."""
    if max_wps is not None:
        return max_wps, '--max-wps'
    if pacing is not None:
        if pacing not in PLANNED_WPS:
            raise PaceError(f'--pacing must be one of {", ".join(PLANNED_WPS)}, not {pacing!r}')
        planned = PLANNED_WPS[pacing]
        return round(planned * PLANNED_MARGIN, 3), f'{pacing} pacing {planned:g} + 10%'
    return DEFAULT_MAX_WPS, 'default'


def beat_verdict(gap: float, limits: formats.PaceLimits) -> tuple[str, Level | None]:
    if gap < limits.beat_min:
        return f'FAIL: under {limits.beat_min:g} s, the beats run together', 'fail'
    if gap > limits.beat_max:
        return f'FAIL: over {limits.beat_max:g} s, dead air', 'fail'
    lo, hi = limits.beat_target
    if gap < lo or gap > hi:
        return f'outside the {lo:g} to {hi:g} s target', 'note'
    return 'ok', None


def check(timeline: Timeline, pacing: str | None = None, max_wps: float | None = None) -> Report:
    words = timeline.words
    limit, source = wps_limit(pacing, max_wps)
    span = words[-1].end - words[0].start
    # time a clip or held picture fills between the first and last word is not narration time
    span -= sum(e - b for _, b, e in timeline.spans if b >= words[0].start and e <= words[-1].end)
    wps = len(words) / span if span > 0 else float('inf')
    report = Report(len(words), span, wps, limit, source, timeline.limits, timeline.format)
    report.clips = len([1 for _, b, e in timeline.spans if b >= words[0].start and e <= words[-1].end])
    if wps > limit:
        report.findings.append(Finding('fail', 'pace', f'pace {wps:.2f} words a second is over the {limit:g} limit '
                                                       f'({source})'))
    elif wps < SLOW_WPS:
        report.findings.append(Finding('note', 'pace', f'pace {wps:.2f} words a second is under {SLOW_WPS:g}'))

    for a, b in zip(words, words[1:]):
        gap = b.start - a.end
        if a.scene != b.scene:
            inside = [s for s in timeline.spans if s[1] >= a.end - 1e-6 and s[2] <= b.start + 1e-6]
            if inside:  # a clip or held picture fills the break: only the narration's silence around it counts
                gap = (inside[0][1] - a.end) + (b.start - inside[-1][2])
            verdict, level = beat_verdict(gap, timeline.limits)
            report.breaks.append(BeatBreak(a.scene, b.scene, a.end, gap, verdict, tuple(s[0] for s in inside)))
            if level is not None:
                report.findings.append(Finding(level, 'beat', f'beat break {a.scene} to {b.scene} at {a.end:.2f} s '
                                                              f'is {gap:.2f} s: {verdict}'))
        elif SENTENCE_END.search(a.text) and not NOT_AN_END.match(a.text) and gap < SENTENCE_MIN:
            report.findings.append(Finding('fail', 'sentence', f'sentences run together at {a.end:.2f} s: '
                                                               f'"{a.text} {b.text}" has a {gap:.2f} s gap, under '
                                                               f'{SENTENCE_MIN:g} s'))

    hook = [i for i, w in enumerate(words) if w.line == timeline.first_line]
    after = hook[-1] + 1
    if after < len(words):
        gap = words[after].start - words[after - 1].end
        if gap < timeline.limits.hook_min:
            report.findings.append(Finding('note', 'hook', f'the hook pause after the first line is {gap:.2f} s, '
                                                           f'under {timeline.limits.hook_min:g} s'))

    tail = timeline.duration - words[-1].end
    if tail < END_MIN:
        report.findings.append(Finding('fail', 'end', f'the last word ends {tail:.2f} s before the end of the '
                                                      f'timeline, under {END_MIN:g} s'))
    return report


def report_lines(report: Report) -> list[str]:
    out = [f'beat {b.before} -> {b.after} at {b.at:7.2f} s: gap {b.gap:.2f} s'
           f'{" around " + ", ".join(b.across) + " (the narration silence on either side)" if b.across else ""}'
           f'  {b.verdict}' for b in report.breaks]
    lo, hi = report.gaps.beat_target
    out.append(f'pace {report.wps:.2f} words a second ({report.words} words over {report.span:.2f} s, pauses '
               f'included{f", {report.clips} scenes without words left out" if report.clips else ""}; '
               f'limit {report.limit:g}, {report.limit_source})')
    out.append(f'{len(report.breaks)} beat breaks (the {report.format} format: target {lo:g} to {hi:g} s, fail under '
               f'{report.gaps.beat_min:g} or over {report.gaps.beat_max:g} s)')
    for f in report.findings:
        if f.kind == 'beat':
            continue  # already on its beat line
        out.append(f'{"FAIL" if f.level == "fail" else "note"}: {f.message}')
    fails = sum(1 for f in report.findings if f.level == 'fail')
    notes = len(report.findings) - fails
    out.append(f'{fails} problems, {notes} notes')
    return out
