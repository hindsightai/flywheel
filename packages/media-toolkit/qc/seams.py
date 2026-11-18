"""qc seams: joins in a video-engine narration that a listener hears as cuts.

The engine cuts each line out of its take and lays the lines on the timeline, so every line join is a seam. A seam
is heard when:
- the voice's background drops out between two lines (digital silence where the takes have room tone): a drop-out;
- the level jumps across a clip edge within a few milliseconds (a hard cut, a click): a step;
- two takes meet at different speech levels: a take jump (the last 5 s of speech before the join against the first 5 s
  after it), or at a different tone (the median spectral centroid of the voiced frames);
- the track falls to digital silence anywhere between the first and the last word (30 ms or more at or under
  -90 dBFS): silence. The room tone and breath switch off and on, which a listener hears as a chop (MEDAA-389);
- a voiced burst shorter than a syllable sits apart from the speech at a line edge: a scrap (a bit of the next or the
  previous line left in at a cut, heard as a stutter; Villisca 6:16, MEDAA-436).

Reads <project>/build/timeline.json and the build/narration.wav beside it. The timeline's lines carry their take and
clip times from this engine version on; an older timeline is measured at its line edges, with takes unknown.
Exit 1 when a drop-out, a step, a take jump over the limit, silence or a scrap is found.
"""

from __future__ import annotations

import json
import wave
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np

HOP = 0.01  # seconds per level frame
EDGE = 0.005  # seconds each side of a clip edge for the step measure
DROPOUT_DB = 12.0  # a gap this far under the quiet moments of the clips on either side is a drop-out
STEP_DB = 30.0  # a level change this large within EDGE of a clip edge is a hard cut (a 30 ms fade stays near 20)
TAKE_JUMP_DB = 3.0  # speech levels of two takes this far apart are heard as a jump
TONE_JUMP = 1.3  # a ratio of median spectral centroids this large across a take join is noted
SILENT_DB = -90.0  # under this a frame is digital silence
SILENCE_S = 0.03  # a run of digital silence this long between the first and the last word is reported
VOICED_UNDER = 18.0  # dB under the narration's median speech level that still counts as voice (for scraps)
SCRAP_PEAK = 10.0  # dB: a scrap peaks within this of the median speech level (a breath stays well under it)
ISLAND_MERGE = 0.08  # seconds: voice separated by a shorter dip is one stretch (the closure inside a word)
SCRAP_S = (0.05, 0.15)  # seconds: a stretch of voice this long is a burst (a quick stressed syllable is 0.15 s+; a
                        # click or a breath peak is under 0.05 s)
SCRAP_APART = (0.2, 0.3)  # seconds of no voice on one side and on the other: a burst this far from the speech either
                          # side is a scrap (a word's final release sits under 0.15 s after it)
SCRAP_EDGE = 0.4  # seconds: how near a line's start or end (or its clip edge) a scrap has to sit


class SeamsError(Exception):
    pass


@dataclass(frozen=True)
class Line:
    id: str
    scene: str
    start: float
    end: float
    take: int | None
    clip: tuple[float, float]


@dataclass(frozen=True)
class Word:
    text: str
    line: str
    start: float
    end: float


@dataclass
class Report:
    joins: int = 0
    take_joins: int = 0
    findings: list[tuple[str, float, str]] = field(default_factory=list)  # (kind, time, message)
    notes: list[str] = field(default_factory=list)
    take_jumps: list[float] = field(default_factory=list)  # dB, at every take join
    gap_drops: list[float] = field(default_factory=list)  # dB the gap sits under the room tone, at every join

    @property
    def failed(self) -> bool:
        return bool(self.findings)


def read_lines(timeline: object) -> list[Line]:
    if not isinstance(timeline, dict) or not isinstance(timeline.get('lines'), list):
        raise SeamsError('not a video-engine timeline (no lines)')
    out = []
    for raw in timeline['lines']:
        if not isinstance(raw, dict):
            raise SeamsError('a line is not an object')
        clip = raw.get('clip')
        take = raw.get('take')
        start, end = float(raw['start']), float(raw['end'])
        out.append(Line(str(raw['id']), str(raw['scene']), start, end, take if isinstance(take, int) else None,
                        (float(clip[0]), float(clip[1])) if isinstance(clip, list) and len(clip) == 2
                        else (start, end)))
    return out


def read_words(timeline: object) -> list[Word]:
    raw = timeline.get('words') if isinstance(timeline, dict) else None
    if not isinstance(raw, list):
        return []
    return [Word(str(w.get('w', '')), str(w.get('line', '')), float(w['start']), float(w['end']))
            for w in raw if isinstance(w, dict) and 'start' in w and 'end' in w]


def read_wav(path: Path) -> tuple[np.ndarray, int]:
    try:
        with wave.open(str(path)) as w:
            if w.getsampwidth() != 2:
                raise SeamsError(f'{path} is not 16-bit PCM')
            pcm = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float64) / 32768
            rate, channels = w.getframerate(), w.getnchannels()
    except (OSError, wave.Error) as err:
        raise SeamsError(f'cannot read {path}: {err}') from err
    return (pcm.reshape(-1, channels).mean(axis=1) if channels > 1 else pcm), rate


def frame_db(x: np.ndarray, rate: int) -> np.ndarray:
    n = int(rate * HOP)
    k = len(x) // n
    return 10 * np.log10((x[:k * n].reshape(k, n) ** 2).mean(axis=1) + 1e-12)


def window_db(x: np.ndarray, rate: int, a: float, b: float) -> float:
    seg = x[max(0, int(a * rate)):max(0, int(b * rate))]
    return float(10 * np.log10((seg ** 2).mean() + 1e-12)) if len(seg) else SILENT_DB - 30


def speech(x: np.ndarray, rate: int, a: float, b: float) -> tuple[float, float] | None:
    """(mean level in dB, median spectral centroid in Hz) of the voiced 10 ms frames between a and b."""
    n = int(rate * HOP)
    seg = x[max(0, int(a * rate)):max(0, int(b * rate))]
    k = len(seg) // n
    if k == 0:
        return None
    frames = seg[:k * n].reshape(k, n)
    db = 10 * np.log10((frames ** 2).mean(axis=1) + 1e-12)
    voiced = frames[db > db.max() - 25]
    if len(voiced) == 0:
        return None
    spec = np.abs(np.fft.rfft(voiced * np.hanning(n), axis=1)) ** 2
    freqs = np.fft.rfftfreq(n, 1 / rate)
    centroid = float(np.median((spec * freqs).sum(axis=1) / (spec.sum(axis=1) + 1e-18)))
    return float(10 * np.log10((voiced ** 2).mean() + 1e-12)), centroid


def room_floor(levels: np.ndarray, a: float, b: float) -> float | None:
    """The background level inside a clip: its quiet moments between words, the 2nd percentile of its frames that
    are not digital silence (the clip's first and last 50 ms, its fades, left out)."""
    seg = levels[int(a / HOP) + 5:int(b / HOP) - 5]
    seg = seg[seg > SILENT_DB]
    return float(np.percentile(seg, 2)) if len(seg) >= 10 else None


def runs(mask: np.ndarray, merge: int = 0) -> list[tuple[int, int]]:
    """(first, last + 1) frame of each run of True in mask, runs closer than `merge` frames joined."""
    idx = np.flatnonzero(np.diff(np.concatenate(([0], mask.astype(np.int8), [0]))))
    out: list[tuple[int, int]] = []
    for a, b in zip(idx[::2], idx[1::2]):
        if out and a - out[-1][1] < merge:
            out[-1] = (out[-1][0], int(b))
        else:
            out.append((int(a), int(b)))
    return out


def around(lines: list[Line], t: float) -> str:
    """The lines either side of time t, for a message: 'l8a_3 to l8b', or 'in l8b'."""
    before = [ln for ln in lines if ln.start <= t]
    after = [ln for ln in lines if ln.end >= t]
    a, b = (before[-1] if before else None), (after[0] if after else None)
    if a is not None and a is b:
        return f'in {a.id}'
    return f'{a.id if a else "start"} to {b.id if b else "end"}'


def check_silence(lines: list[Line], words: list[Word], x: np.ndarray, rate: int, levels: np.ndarray,
                  report: Report) -> list[tuple[float, float]]:
    """Digital silence between the first and the last word; returns the runs (start, end) in seconds."""
    first = words[0].start if words else lines[0].start
    last = words[-1].end if words else lines[-1].end
    out = []
    for a, b in runs(levels <= SILENT_DB):
        t0, t1 = max(a * HOP, first), min(b * HOP, last)
        if t1 - t0 < SILENCE_S - 1e-9:
            continue
        out.append((t0, t1))
        onset = window_db(x, rate, b * HOP, b * HOP + EDGE)
        report.findings.append(('silence', t0, f'{around(lines, t0)} at {t0:.2f}-{t1:.2f} s: {t1 - t0:.2f} s of '
                                               f'digital silence (at or under {SILENT_DB:.0f} dBFS), then the sound '
                                               f'switches on at {onset:.0f} dB'))
    return out


def check_scraps(lines: list[Line], words: list[Word], levels: np.ndarray, report: Report) -> None:
    """Voiced bursts shorter than a syllable, apart from their line's speech, at a line edge."""
    loud = levels[levels > -50]
    if len(loud) < 10:
        return
    speech_db = float(np.median(loud))
    isl = runs(levels > speech_db - VOICED_UNDER, merge=round(ISLAND_MERGE / HOP))
    edges = sorted({t for ln in lines for t in (ln.start, ln.end, *ln.clip)})
    for k, (a, b) in enumerate(isl):
        t0, t1 = a * HOP, b * HOP
        if not SCRAP_S[0] <= t1 - t0 < SCRAP_S[1] or levels[a:b].max() < speech_db - SCRAP_PEAK:
            continue
        gap_before = t0 - isl[k - 1][1] * HOP if k else float('inf')
        gap_after = isl[k + 1][0] * HOP - t1 if k + 1 < len(isl) else float('inf')
        if min(gap_before, gap_after) < SCRAP_APART[0] or max(gap_before, gap_after) < SCRAP_APART[1]:
            continue
        if not any(e - SCRAP_EDGE <= t0 and t1 <= e + SCRAP_EDGE for e in edges):
            continue
        said = [w for w in words if w.start < t1 + 0.05 and w.end > t0 - 0.05]
        timed = (f'; the timeline puts "{said[0].text}" at {said[0].start:.2f}-{said[0].end:.2f} s' if said
                 else '; no timeline word is there')
        report.findings.append(('scrap', t0, f'{around(lines, t0)} at {t0:.2f} s: a {t1 - t0:.2f} s voiced burst '
                                             f'{min(gap_before, gap_after):.2f} s and {max(gap_before, gap_after):.2f} '
                                             f's apart from the speech either side{timed}'))


def check(lines: list[Line], x: np.ndarray, rate: int, words: list[Word] | None = None) -> Report:
    levels = frame_db(x, rate)
    report = Report()
    words = words or []
    if not lines:
        return report
    silent = check_silence(lines, words, x, rate, levels, report)
    check_scraps(lines, words, levels, report)
    for a, b in zip(lines, lines[1:]):
        report.joins += 1
        # drop-out: the gap's level against the quiet moments inside the clips around it
        gap = levels[int(a.clip[1] / HOP):int(b.clip[0] / HOP)]
        floors = [f for f in (room_floor(levels, *a.clip), room_floor(levels, *b.clip)) if f is not None]
        if len(gap) >= 3 and floors:
            tone, level = min(floors), float(np.median(gap))
            drop = tone - level
            report.gap_drops.append(drop)
            quiet = any(t0 < b.clip[0] and t1 > a.clip[1] for t0, t1 in silent)  # reported as silence already
            if tone > SILENT_DB + 10 and drop > DROPOUT_DB and not quiet:
                report.findings.append(('drop-out', a.clip[1], f'{a.id} to {b.id} at {a.clip[1]:.2f} s: the background '
                                                               f'drops {drop:.0f} dB between the lines (the voice\'s '
                                                               f'pauses {tone:.0f} dB, the gap {level:.0f} dB)'))
        # steps at the two clip edges of the join (an older timeline has only word edges, where speech starts)
        for edge, what in ((a.clip[1], f'end of {a.id}'), (b.clip[0], f'start of {b.id}')) if a.take is not None else ():
            before, after = window_db(x, rate, edge - EDGE, edge), window_db(x, rate, edge, edge + EDGE)
            if max(before, after) > SILENT_DB + 30 and abs(after - before) > STEP_DB:
                report.findings.append(('step', edge, f'{what} at {edge:.2f} s: the level steps {after - before:+.0f} '
                                                      f'dB within {EDGE * 1000:.0f} ms'))
        if a.take is not None and b.take is not None and a.take != b.take:
            report.take_joins += 1
            sa, sb = speech(x, rate, max(a.clip[0], a.end - 5), a.end), speech(x, rate, b.start, min(b.clip[1],
                                                                                                    b.start + 5))
            if sa and sb:
                jump = sb[0] - sa[0]
                report.take_jumps.append(abs(jump))
                if abs(jump) > TAKE_JUMP_DB:
                    report.findings.append(('take jump', b.start, f'takes {a.take} to {b.take} at {b.start:.2f} s '
                                                                  f'({a.id} to {b.id}): speech {jump:+.1f} dB'))
                ratio = max(sa[1], sb[1]) / max(1.0, min(sa[1], sb[1]))
                if ratio > TONE_JUMP:
                    report.notes.append(f'takes {a.take} to {b.take} at {b.start:.2f} s: the voice is '
                                        f'{"brighter" if sb[1] > sa[1] else "darker"} after the join (centroid '
                                        f'{sa[1]:.0f} to {sb[1]:.0f} Hz)')
    if lines and lines[0].take is None:
        report.notes.append('the timeline has no takes or clip times (built before qc seams); seams measured at the '
                            'line edges and take joins not checked')
    return report


def report_lines(r: Report) -> list[str]:
    out = [f'{kind}: {msg}' for kind, _, msg in sorted(r.findings, key=lambda f: f[1])]
    out += [f'note: {n}' for n in r.notes]
    worst = max(r.take_jumps) if r.take_jumps else 0.0
    def count(kind: str) -> int:
        return sum(1 for k, _, _ in r.findings if k == kind)
    out.append(f'{r.joins} line joins, {r.take_joins} between takes: {count("drop-out")} drop-outs, '
               f'{sum(1 for k, _, _ in r.findings if k == "step")} steps, '
               f'{sum(1 for k, _, _ in r.findings if k == "take jump")} take jumps over {TAKE_JUMP_DB:g} dB '
               f'(largest {worst:.1f} dB), {count("silence")} digital silences, {count("scrap")} scraps')
    return out


def run(timeline_path: Path) -> Report:
    try:
        data: object = json.loads(timeline_path.read_text())
    except (OSError, ValueError) as err:
        raise SeamsError(f'cannot read {timeline_path}: {err}') from err
    x, rate = read_wav(timeline_path.parent / 'narration.wav')
    return check(read_lines(data), x, rate, read_words(data))
