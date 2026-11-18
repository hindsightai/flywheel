"""Tests for the qc checks: the loudness verdict, qc pace, qc layout and qc holds (holds needs numpy and Pillow).

    /opt/qc-venv/bin/python3 qc/test_checks.py
"""

from __future__ import annotations

import contextlib
import io
import json
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import holds  # noqa: E402
import joins  # noqa: E402
import layout  # noqa: E402
import pace  # noqa: E402
import qc  # noqa: E402


def run_qc(*argv: str) -> tuple[int, str]:
    out = io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(out):
        code = qc.main(list(argv))
    return code, out.getvalue()


class LoudnessTest(unittest.TestCase):
    def verdict(self, integrated: float, peak: float, fmt: str = 'long', target: float | None = None,
                max_peak: float | None = None) -> tuple[bool, bool]:
        goal = qc.loudness_target(choice(fmt), target, max_peak)
        return qc.loudness_verdict(qc.Loudness(integrated, 6.0, peak), goal)

    def test_a_correct_short_passes_the_short_targets_and_fails_the_long_ones(self) -> None:
        self.assertEqual(self.verdict(-14.1, -1.6, 'short'), (True, True))
        self.assertEqual(self.verdict(-14.1, -1.6, 'long'), (False, True))

    def test_short_peaks_between_minus_one_and_a_half_and_minus_one_fail(self) -> None:
        self.assertEqual(self.verdict(-14.0, -1.2, 'short'), (True, False))
        self.assertEqual(self.verdict(-16.0, -1.2, 'long'), (True, True))

    def test_explicit_flags_override_the_format(self) -> None:
        goal = qc.loudness_target(choice('short'), -15.0, -2.0)
        self.assertEqual((goal.lufs, goal.max_peak), (-15.0, -2.0))
        self.assertEqual(self.verdict(-14.1, -1.6, 'short', max_peak=-2.0), (True, False))

    def test_the_line_names_the_targets_it_used(self) -> None:
        short = qc.loudness_target(choice('short'), None, None)
        line = qc.loudness_line('a.mp4', qc.Loudness(-14.2, 5.0, -1.2), short)
        self.assertIn('target -14 +-1: ok', line)
        self.assertIn('OVER -1.5 dBTP', line)
        self.assertIn('targets: short format (from test)', line)
        long = qc.loudness_target(choice('long'), -15.5, None)
        other = qc.loudness_line('a.mp4', qc.Loudness(-16.0, 5.0, -1.2), long)
        self.assertIn('target -15.5 +-1', other)
        self.assertIn('at most -1 dBTP: ok', other)
        self.assertIn('--target given', other)

    def test_the_default_targets_are_the_format_the_build_recorded(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / 'build').mkdir()
            (root / 'build' / 'timeline.json').write_text(json.dumps({'format': 'short', 'duration': 3}))
            subprocess.run(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'sine=f=440:d=3',
                            str(root / 'build' / 'mix.wav')], check=True)
            code, out = run_qc('loudness', str(root / 'build' / 'mix.wav'))
            self.assertIn('targets: short format', out)
            self.assertEqual(code, 1)  # a plain tone is far off the -14 LUFS target


def choice(fmt: str) -> 'qc.formats.Choice':
    return qc.formats.Choice(qc.formats.profile(qc.formats.read_format_name(fmt, 'test')), 'test')


def timeline(scenes: list[list[list[tuple[str, float, float]]]], duration: float,
             fmt: str = 'short') -> dict[str, object]:
    """A timeline.json of a video in format fmt from scenes -> lines -> (word, start, end)."""
    lines: list[dict[str, object]] = []
    words: list[dict[str, object]] = []
    for s, scene in enumerate(scenes):
        for k, line in enumerate(scene):
            line_id = f'l{s}{k}'
            lines.append({'id': line_id, 'scene': f'b{s}', 'text': ' '.join(w for w, _, _ in line),
                          'start': line[0][1], 'end': line[-1][2]})
            words += [{'line': line_id, 'w': w, 'start': a, 'end': b} for w, a, b in line]
    return {'duration': duration, 'format': fmt, 'scenes': [{'id': f'b{s}'} for s in range(len(scenes))],
            'lines': lines, 'words': words}


def spoken(text: str, start: float, wps: float, sentence_gap: float = 0.2) -> list[tuple[str, float, float]]:
    """Words read at wps words a second from start, each 80 percent sound and 20 percent space, with sentence_gap
    added after a sentence ends inside the text."""
    out: list[tuple[str, float, float]] = []
    t, step = start, 1 / wps
    for word in text.split():
        out.append((word, round(t, 3), round(t + step * 0.8, 3)))
        t += step + (sentence_gap if word[-1] in '.?!' else 0)
    return out


def good_short(beat_gap: float = 0.5, sentence_gap: float = 0.2, hook_gap: float = 0.3,
               end_gap: float = 0.3) -> dict[str, object]:
    hook = spoken('This mantis shrimp.', 0.0, 2.7)
    rest = spoken('It just punched a shell.', hook[-1][2] + hook_gap, 2.7, sentence_gap)
    b2 = spoken('You would think that takes muscles. It does not.', rest[-1][2] + beat_gap, 2.7, sentence_gap)
    b3 = spoken('So it cheats with a spring.', b2[-1][2] + beat_gap, 2.7, sentence_gap)
    return timeline([[hook, rest], [b2], [b3]], b3[-1][2] + end_gap)


def pace_report(data: dict[str, object], pacing: str | None = None,
                max_wps: float | None = None) -> pace.Report:
    return pace.check(pace.read_timeline(data), pacing, max_wps)


def findings(report: pace.Report, level: str) -> list[str]:
    return [f.kind for f in report.findings if f.level == level]


class PaceTest(unittest.TestCase):
    def test_a_well_paced_short_passes(self) -> None:
        report = pace_report(good_short())
        self.assertEqual(report.findings, [])
        self.assertEqual([round(b.gap, 2) for b in report.breaks], [0.5, 0.5])
        self.assertGreater(report.wps, 2.2)
        self.assertLessEqual(report.wps, 2.6)

    def test_the_beat_limits_are_the_format_s(self) -> None:
        # one 1.2 s beat break: dead air in a Short, a long-form break just over its target
        scenes = [[spoken('One idea here.', 0.0, 2.4)], [spoken('Next idea there.', 2.4, 2.4)]]
        first_end = scenes[0][0][-1][2]
        scenes[1] = [[(w, a - 2.4 + first_end + 1.2, b - 2.4 + first_end + 1.2) for w, a, b in scenes[1][0]]]
        short = pace_report(timeline(scenes, 8.0, 'short'))
        long = pace_report(timeline(scenes, 8.0, 'long'))
        self.assertEqual([round(b.gap, 2) for b in short.breaks], [1.2])
        self.assertIn('beat', findings(short, 'fail'))
        self.assertNotIn('beat', findings(long, 'fail'))
        self.assertIn('beat', findings(long, 'note'))

    def test_pace_counts_pauses(self) -> None:
        words = [('one', 0.0, 0.2), ('two', 1.0, 1.2), ('three', 1.8, 2.0)]
        report = pace_report(timeline([[words]], 2.5))
        self.assertAlmostEqual(report.wps, 1.5)  # 3 words over 2 s
        self.assertEqual(findings(report, 'note'), ['pace'])  # slow is a note only
        self.assertFalse(report.failed)

    def test_too_fast_fails_against_the_default_and_the_planned_pacing(self) -> None:
        fast = timeline([[spoken('a b c d e f g h i j k l', 0.0, 2.75)]], 6.0)  # 2.8 words a second
        self.assertEqual(findings(pace_report(fast), 'fail'), ['pace'])
        self.assertEqual(findings(pace_report(fast, 'brisk'), 'fail'), [])  # brisk allows 2.86
        self.assertEqual(findings(pace_report(fast, 'calm'), 'fail'), ['pace'])  # calm allows 2.42
        self.assertEqual(findings(pace_report(fast, 'brisk', 2.7), 'fail'), ['pace'])  # --max-wps wins

    def test_short_and_long_beat_breaks_fail(self) -> None:
        for gap in (0.3, 0.95):
            report = pace_report(good_short(beat_gap=gap))
            self.assertEqual(findings(report, 'fail'), ['beat', 'beat'], gap)
        self.assertEqual(findings(pace_report(good_short(beat_gap=0.7)), 'note'), ['beat', 'beat'])

    def test_a_short_hook_pause_is_a_note(self) -> None:
        report = pace_report(good_short(hook_gap=0.15))
        self.assertEqual(findings(report, 'note'), ['hook'])
        self.assertFalse(report.failed)

    def test_sentences_that_run_together_fail(self) -> None:
        report = pace_report(good_short(sentence_gap=-0.15))
        self.assertIn('sentence', findings(report, 'fail'))

    def test_initials_are_not_sentence_ends(self) -> None:
        # "J. B. Moore" read as one name (the Villisca verdict, MEDAA-389): no gap is owed after an initial
        words = [('We', 0.0, 0.3), ('found', 0.4, 0.7), ('J.', 0.8, 1.0), ('B.', 1.02, 1.2), ('Moore.', 1.25, 1.6)]
        self.assertNotIn('sentence', findings(pace_report(timeline([[words]], 2.0)), 'fail'))

    def test_the_last_word_must_end_before_the_timeline(self) -> None:
        self.assertEqual(findings(pace_report(good_short(end_gap=0.05)), 'fail'), ['end'])

    def test_the_command_prints_a_line_per_beat_break_and_exits_1_on_a_problem(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            good, bad = Path(tmp) / 'good.json', Path(tmp) / 'bad.json'
            good.write_text(json.dumps(good_short()))
            bad.write_text(json.dumps(good_short(beat_gap=1.2)))
            code, out = run_qc('pace', str(good))
            self.assertEqual(code, 0, out)
            self.assertEqual(sum(line.startswith('beat ') for line in out.splitlines()), 2)
            self.assertIn('0 problems, 0 notes', out)
            code, out = run_qc('pace', str(bad))
            self.assertEqual(code, 1, out)
            self.assertIn('dead air', out)
            self.assertEqual(run_qc('pace', str(Path(tmp) / 'missing.json'))[0], 2)

    def test_a_clip_scene_between_beats_is_not_dead_air(self) -> None:
        # a real clip heard on its own (a scene with no narration) sits between two beats: the break is the
        # narration's silence on either side of it, and the clip's time is left out of the pace
        b1 = spoken('The sportscaster comes back on.', 0.0, 2.5)
        clip_start = b1[-1][2] + 0.25
        clip_end = clip_start + 8.0
        b2 = spoken('Two hours later he is back.', clip_end + 0.3, 2.5)
        data = timeline([[b1], [b2]], b2[-1][2] + 0.5)
        data['scenes'] = [{'id': 'b0', 'start': 0.0, 'end': clip_start},
                          {'id': 'clip', 'start': clip_start, 'end': clip_end},
                          {'id': 'b1', 'start': clip_end, 'end': data['duration']}]
        report = pace_report(data)
        self.assertEqual([round(b.gap, 2) for b in report.breaks], [0.55])
        self.assertEqual(report.breaks[0].across, ('clip',))
        self.assertNotIn('beat', findings(report, 'fail'))
        self.assertEqual(report.clips, 1)
        self.assertAlmostEqual(report.span, b2[-1][2] - 8.0, places=3)
        self.assertGreater(report.wps, 2.0)  # with the clip counted it would read as 0.8 words a second

    def test_a_word_on_an_unknown_line_is_a_format_error(self) -> None:
        data = good_short()
        data['lines'] = []
        with self.assertRaises(pace.PaceError):
            pace.read_timeline(data)


def item(text: str, box: list[float], kind: str = 'label') -> dict[str, object]:
    return {'text': text, 'kind': kind, 'box': box}


def layout_file(frames: dict[int, list[dict[str, object]]], width: int = 1080, height: int = 1920,
                band: list[float] | None = None) -> dict[str, object]:
    return {'version': 1, 'aspects': {'9:16' if height > width else '16:9': {
        'width': width, 'height': height, 'fps': 30,
        'caption_band': band if band is not None else [0, 1290, width, 110],
        'frames': [{'frame': f, 't': round(f / 30, 3), 'items': items} for f, items in sorted(frames.items())]}}}


def problems(data: dict[str, object]) -> list[layout.Problem]:
    found: list[layout.Problem] = []
    for lay in layout.read_layouts(data):
        found += layout.check(lay)
    return found


CLEAN = [item('spring', [300, 600, 200, 70]), item('latch', [300, 900, 160, 70]),
         item('So it cheats', [300, 1300, 480, 80], 'caption')]


class LayoutTest(unittest.TestCase):
    def test_a_clean_layout_passes(self) -> None:
        self.assertEqual(problems(layout_file({0: CLEAN, 1: CLEAN})), [])

    def test_overlapping_and_crowded_labels_collide(self) -> None:
        overlap = [item('spring', [300, 600, 200, 70]), item('latch', [450, 640, 160, 70])]
        close = [item('spring', [300, 600, 200, 70]), item('latch', [300, 690, 160, 60])]  # 20 px apart, needs 30
        found = problems(layout_file({0: overlap, 5: close}))
        self.assertEqual([(p.worst.check, p.worst.texts) for p in found],
                         [('collision', ('latch', 'spring'))] * 2)
        self.assertIn('overlap by', found[0].worst.detail)
        self.assertIn('20 px apart', found[1].worst.detail)

    def test_a_label_in_the_caption_band_is_reported_once(self) -> None:
        frame = [item('muscle', [400, 1330, 200, 60]), item('So it cheats', [300, 1300, 480, 80], 'caption')]
        found = problems(layout_file({0: frame}))
        self.assertEqual([p.worst.check for p in found], ['caption band'])

    def test_platform_margins_come_from_the_frame_shape(self) -> None:
        corner = [item('HITS', [960, 300, 100, 60])]  # inside the right 120 px
        top = [item('1,000', [400, 200, 200, 80])]  # crosses into the top 250 px
        found = problems(layout_file({0: corner, 3: top}))
        self.assertEqual([p.worst.check for p in found], ['margin', 'margin'])
        self.assertIn('the right 120 px', found[0].worst.detail)
        self.assertIn('the top 250 px', found[1].worst.detail)
        self.assertEqual(problems(layout_file({0: [item('HITS', [1700, 30, 100, 60])]}, 1920, 1080,
                                              band=[0, 950, 1920, 80])), [])

    def test_text_past_the_frame_edge_is_cropped_but_text_wholly_outside_is_not_reported(self) -> None:
        found = problems(layout_file({0: [item('CRACK!', [-40, 700, 300, 90])],
                                      1: [item('far away', [-900, 700, 300, 90])]}))
        self.assertEqual([p.worst.check for p in found], ['cropped'])
        self.assertIn('40 px past the left edge', found[0].worst.detail)

    def test_consecutive_frames_are_one_problem_with_the_worst_frame(self) -> None:
        def pair(dx: float) -> list[dict[str, object]]:
            return [item('spring', [300, 600, 200, 70]), item('latch', [480 - dx, 600, 160, 70])]
        found = problems(layout_file({10: pair(0), 11: pair(30), 12: pair(10), 20: pair(0)}))
        self.assertEqual([(p.first, p.last) for p in found], [(10, 12), (20, 20)])
        self.assertEqual(found[0].worst_frame, 11)
        line = layout.describe(found[0], 30)
        self.assertIn('0.33-  0.43 s', line)
        self.assertIn('"latch" [450,600,160,70] and "spring" [300,600,200,70]', line)

    def test_a_rolling_number_stays_one_problem(self) -> None:
        frames = {f: [item(f'{1000 + 37 * f:,}', [400, 235, 234, 102], 'other'),
                      item('hits and counting', [376, 344, 327, 39], 'other')] for f in range(100, 110)}
        found = problems(layout_file(frames))
        self.assertEqual([(p.worst.check, p.first, p.last) for p in found], [('collision', 100, 109),
                                                                            ('margin', 100, 109)])

    def test_the_command_checks_one_aspect_and_exits_1_on_a_problem(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'layout.json'
            path.write_text(json.dumps(layout_file({0: [item('CRACK!', [-40, 700, 300, 90])]})))
            code, out = run_qc('layout', str(path), '--aspect', '9:16')
            self.assertEqual(code, 1, out)
            self.assertIn('cropped: "CRACK!"', out)
            self.assertIn('9:16 1080x1920: 1 problems in 1 frames with text', out)
            self.assertEqual(run_qc('layout', str(path), '--aspect', '16:9')[0], 2)
            path.write_text(json.dumps(layout_file({0: CLEAN})))
            self.assertEqual(run_qc('layout', str(path))[0], 0)

    def test_a_malformed_box_is_a_format_error(self) -> None:
        with self.assertRaises(layout.LayoutError):
            problems(layout_file({0: [item('x', [1, 2, 3])]}))



# ---------------------------------------------------------------- qc holds
# Synthetic videos at 256x144: "photographs" (soft shapes with edges, dark and smooth in places) and "pages" (dark
# strokes of type over light paper everywhere), seen through a camera that pans and zooms.

def photo(seed: int, w: int = 1024, h: int = 576) -> 'np.ndarray':
    import numpy as np
    from PIL import Image, ImageDraw
    rng = np.random.default_rng(seed)
    base = Image.fromarray((rng.random((9, 16)) * 120 + 40).astype(np.uint8)).resize((w, h), Image.Resampling.BICUBIC)
    draw = ImageDraw.Draw(base)
    for _ in range(40):
        x, y = rng.integers(0, w), rng.integers(0, h)
        r = int(rng.integers(15, 90))
        shape = draw.ellipse if rng.random() < 0.5 else draw.rectangle
        shape([x - r, y - r, x + r, y + int(r * rng.uniform(0.5, 1.5))], fill=int(rng.integers(0, 255)))
    return np.asarray(base, np.float32)


def page(seed: int, w: int = 1024, h: int = 2400) -> 'np.ndarray':
    import numpy as np
    rng = np.random.default_rng(seed)
    a = np.full((h, w), 215.0, np.float32)
    for y in range(8, h - 16, 18):  # lines of type: words of short dark strokes
        x = 8
        while x < w - 40:
            word = int(rng.integers(20, 70))
            for cx in range(x, min(w - 8, x + word), 5):
                a[y:y + 11, cx:cx + 3] = rng.uniform(20, 70)
            x += word + 12
    return a


def view(source: 'np.ndarray', cx: float, cy: float, zoom: float, w: int = 256, h: int = 144) -> 'np.ndarray':
    """What a camera sees of source: a w:h window `zoom` times the frame size, centred at (cx, cy)."""
    import numpy as np
    from PIL import Image
    cw, ch = w * zoom, h * zoom
    box = (cx - cw / 2, cy - ch / 2, cx + cw / 2, cy + ch / 2)
    return np.asarray(Image.fromarray(source).resize((w, h), Image.Resampling.BILINEAR, box=box), np.float32)


def shots_to_frames(parts: list[tuple[float, object]], step: float = 0.5) -> holds.Frames:
    """parts: (seconds, f) where f(u) gives the frame at u (0..1) through the part."""
    import numpy as np
    grey = []
    for seconds, f in parts:
        n = round(seconds / step)
        grey += [f(k / max(1, n - 1)) for k in range(n)]
    g = np.stack(grey)
    return holds.Frames(np.arange(len(g)) * step, g, np.repeat(g.mean(axis=(1, 2))[:, None], 3, axis=1), 1920, 1080,
                        len(g) * step)


def pan(source: 'np.ndarray', a: tuple[float, float, float], b: tuple[float, float, float]):  # type: ignore[no-untyped-def]
    return lambda u: view(source, *(x + (y - x) * u for x, y in zip(a, b)))


def black(u: float) -> 'np.ndarray':
    import numpy as np
    return np.zeros((144, 256), np.float32)


class HoldsTest(unittest.TestCase):
    def found(self, parts: list[tuple[float, object]]) -> list[holds.Hold]:
        return holds.holds(shots_to_frames(parts), 0.5, 8.0)

    def longest(self, found: list[holds.Hold]) -> holds.Hold:
        return max(found, key=lambda h: h.on_screen)

    def test_the_caption_band_does_not_link_two_dark_pictures(self) -> None:
        import numpy as np
        def dark(seed: int):  # type: ignore[no-untyped-def]
            def f(u: float) -> 'np.ndarray':
                a = view(photo(seed), 500 + 20 * u, 290, 3.0) * 0.25
                a[100:112, 60:200] = 0.0
                for x in range(64, 196, 9):  # the same bold caption words on both pictures
                    a[102:110, x:x + 6] = 235.0
                return a
            return f
        parts = [(6, dark(3)), (6, dark(4))]
        self.assertEqual(max(h.on_screen for h in holds.holds(shots_to_frames(parts), 0.5, 8.0)), 12.0)
        frames = shots_to_frames(parts)
        holds.mask_band(frames, 100 / 144 * 1080, 112 / 144 * 1080)
        self.assertEqual(max(h.on_screen for h in holds.holds(frames, 0.5, 8.0)), 6.0)

    def test_caption_band_is_read_from_the_layout_of_the_same_size(self) -> None:
        layout = {'aspects': {'9:16': {'width': 1080, 'height': 1920, 'caption_band': [0, 1299.3, 1080, 81.4]}}}
        self.assertEqual(holds.caption_band(layout, 1080, 1920), (1299.3, 1380.7))
        self.assertEqual(holds.caption_band(layout, 540, 960), (649.65, 690.35))  # a half-size draft
        self.assertIsNone(holds.caption_band(layout, 1920, 1080))

    def test_a_slow_zoom_and_pan_over_one_photo_is_one_hold(self) -> None:
        found = self.found([(30, pan(photo(1), (400, 280, 3.0), (600, 300, 2.2)))])
        self.assertEqual(len(found), 1)
        self.assertEqual((found[0].on_screen, found[0].cutaways), (30.0, 0))

    def test_a_fast_push_in_stays_one_shot(self) -> None:
        # 12 percent closer every half second: frames match only at another scale
        found = self.found([(6, pan(photo(8), (520, 290, 3.0), (560, 300, 3.0 * 0.88 ** 11)))])
        self.assertEqual([(h.on_screen, len(h.shots)) for h in found], [(6.0, 1)])

    def test_cuts_between_photos_make_short_holds(self) -> None:
        found = self.found([(5, pan(photo(k), (500, 290, 3.0), (520, 300, 2.7))) for k in range(6)])
        self.assertEqual(len(found), 6)
        self.assertEqual(max(h.on_screen for h in found), 5.0)

    def test_a_page_after_a_short_cutaway_continues_the_hold(self) -> None:
        # the camera reads down the column; during the cutaway it moves on, so the two views share no pixels
        p = page(7)
        found = self.found([(12, pan(p, (512, 300, 2.5), (512, 700, 2.5))), (4, pan(photo(3), (500, 300, 3), (510, 300, 3))),
                            (12, pan(p, (512, 1300, 2.5), (512, 1700, 2.5)))])
        hold = self.longest(found)
        self.assertEqual((hold.on_screen, hold.cutaways, hold.start, hold.end), (24.0, 1, 0.0, 28.0))

    def test_a_cutaway_longer_than_the_bridge_ends_the_hold(self) -> None:
        p = page(7)
        found = self.found([(12, pan(p, (512, 300, 2.5), (512, 700, 2.5))), (10, pan(photo(3), (500, 300, 3), (510, 300, 3))),
                            (12, pan(p, (512, 1300, 2.5), (512, 1700, 2.5)))])
        self.assertEqual(sorted(h.on_screen for h in found), [10.0, 12.0, 12.0])

    def test_photos_on_either_side_of_a_cutaway_join_only_when_they_match(self) -> None:
        same = self.found([(8, pan(photo(4), (500, 300, 3), (520, 300, 2.8))), (3, pan(photo(5), (500, 300, 3), (500, 300, 3))),
                           (8, pan(photo(4), (520, 300, 2.8), (540, 290, 2.6)))])
        self.assertEqual(self.longest(same).on_screen, 16.0)
        other = self.found([(8, pan(photo(4), (500, 300, 3), (520, 300, 2.8))), (3, pan(photo(5), (500, 300, 3), (500, 300, 3))),
                            (8, pan(photo(6), (520, 300, 2.8), (540, 290, 2.6)))])
        self.assertEqual(self.longest(other).on_screen, 8.0)

    def test_black_frames_are_not_a_picture(self) -> None:
        found = self.found([(6, pan(photo(1), (500, 300, 3), (500, 300, 3))), (6, black)])
        self.assertEqual([h.on_screen for h in found], [6.0])

    def test_print_and_photographs_are_told_apart(self) -> None:
        import numpy as np
        grey = view(page(2), 512, 600, 2.5)
        self.assertTrue(holds.is_print(holds.look(grey, np.full(3, 150.0))))
        grey = view(photo(2), 512, 300, 3)
        self.assertFalse(holds.is_print(holds.look(grey, np.full(3, 100.0))))

    def test_the_limit_is_the_format_the_build_recorded(self) -> None:
        import argparse
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / 'build').mkdir()
            (root / 'out').mkdir()
            (root / 'build' / 'timeline.json').write_text(json.dumps({'format': 'long', 'duration': 60}))
            video = root / 'out' / 'v.mp4'
            # a 60 s vertical video recorded as long form gets the long-form limit, not a guess from its shape
            choice = qc.video_format(argparse.Namespace(format=None, timeline=None), video, 1080, 1920, 60)
            self.assertEqual(choice.profile.hold_max_s, qc.formats.profile('long').hold_max_s)
            short = qc.video_format(argparse.Namespace(format='short', timeline=None), video, 1920, 1080, 600)
            self.assertEqual(short.profile.hold_max_s, qc.formats.profile('short').hold_max_s)

    def test_chapters_from_a_timeline_and_from_upload_text(self) -> None:
        data = {'scenes': [{'chapter': 'The box', 'start': 0, 'end': 30}, {'chapter': 'The box', 'start': 30, 'end': 65},
                           {'chapter': 'Exhibit 1', 'start': 65, 'end': 110}, {'start': 110, 'end': 120}]}
        self.assertEqual(holds.chapters_from_timeline(data), [('The box', 0.0, 65.0), ('Exhibit 1', 65.0, 110.0)])
        text = 'Chapters:\n0:00 The box\n1:05 Exhibit 1: The front page\n1:02:03 - Late\nSources: x'
        self.assertEqual(holds.chapters_from_text(text, 4000.0),
                         [('The box', 0, 65), ('Exhibit 1: The front page', 65, 3723), ('Late', 3723, 4000.0)])

    def test_the_report_names_each_hold_and_each_chapters_longest(self) -> None:
        found = [holds.Hold([], 154.5, 212.5, 42.5, 3), holds.Hold([], 220.0, 232.0, 12.0, 0)]
        lines = holds.report_lines(found, 20.0, [('Exhibit 3', 144.7, 193.9), ('Exhibit 4', 193.9, 268.6),
                                                 ('Exhibit 5', 268.6, 300.0)], {})
        self.assertEqual(lines[0], 'HOLD 2:34.5-3:32.5 (154.5-212.5 s): the same picture on screen 42.5 s of 58.0 s, '
                                   '3 cutaways not counted')
        self.assertEqual(lines[1], 'chapter 2:24.7 Exhibit 3: longest hold 42.5 s at 2:34.5-3:32.5 OVER')
        self.assertEqual(lines[2], 'chapter 3:13.9 Exhibit 4: longest hold 12.0 s at 3:40.0-3:52.0 ok')
        self.assertEqual(lines[3], 'chapter 4:28.6 Exhibit 5: no picture held')
        self.assertEqual(lines[4], '1 holds over 20 s; longest 42.5 s at 2:34.5-3:32.5')

    @unittest.skipUnless(shutil.which('ffmpeg'), 'needs ffmpeg')
    def test_the_command_reads_a_video_and_exits_1_on_a_hold(self) -> None:
        import numpy as np
        frames = shots_to_frames([(12, pan(photo(1), (400, 280, 3.0), (600, 300, 2.4))),
                                  (4, pan(photo(2), (500, 300, 3), (500, 300, 3)))], step=0.1)
        with tempfile.TemporaryDirectory() as tmp:
            video = Path(tmp) / 'v.mp4'
            raw = np.clip(frames.grey, 0, 255).astype(np.uint8).tobytes()
            subprocess.run(['ffmpeg', '-v', 'error', '-f', 'rawvideo', '-pix_fmt', 'gray', '-s', '256x144', '-r', '10',
                            '-i', '-', '-pix_fmt', 'yuv420p', str(video)], input=raw, check=True)
            code, out = run_qc('holds', str(video), '--max', '10')
            self.assertEqual(code, 1, out)
            self.assertIn('limit 10 s on screen (set by --max)', out)
            self.assertIn('HOLD 0:00.0-0:12.0', out)
            self.assertTrue((Path(tmp) / 'v-hold-0m00.0s.png').exists())
            self.assertEqual(run_qc('holds', str(video), '--max', '13')[0], 0)


class JoinsTest(unittest.TestCase):
    # "Gone." ends at 1.0 s; "Next" starts at 1.6 s (a 0.6 s pause); "it" and "ran" follow without a pause
    WORDS = [{'w': 'Gone.', 'start': 0.5, 'end': 1.0}, {'w': 'Next', 'start': 1.6, 'end': 1.9},
             {'w': 'it', 'start': 1.95, 'end': 2.1}, {'w': 'ran.', 'start': 2.15, 'end': 2.6}]

    def test_cut_on_the_word_fails_and_cut_in_the_pause_passes(self) -> None:
        late = joins.judge([1.5], self.WORDS).joins[0]
        self.assertTrue(late.failed)
        self.assertAlmostEqual(late.lead, 0.1, places=2)
        self.assertAlmostEqual(late.since, 0.5, places=2)
        mid = joins.judge([1.3], self.WORDS)
        self.assertFalse(mid.failed)
        self.assertAlmostEqual(mid.joins[0].lead, 0.3, places=2)
        self.assertTrue(joins.judge([1.3], self.WORDS, lead=0.4).failed)

    def test_cut_inside_a_sentence_is_listed_and_not_judged(self) -> None:
        report = joins.judge([1.92, 2.5], self.WORDS)
        self.assertEqual([c.kind for c in report.cuts], ['mid', 'outside'])
        self.assertEqual(report.joins, [])
        self.assertFalse(report.failed)

    def test_changes_inside_a_footage_clip_are_skipped(self) -> None:
        # The clip runs 1.2 to 3.0 s: our cut into it at 1.2 s is judged, the tape's own breakup at 1.5 s is not
        report = joins.judge([1.2, 1.5], self.WORDS, footage=[(1.2, 3.0)])
        self.assertEqual([c.kind for c in report.cuts], ['join', 'footage'])
        self.assertFalse(report.failed)
        self.assertTrue(joins.judge([1.2, 1.5], self.WORDS).failed)  # without the clip, 1.5 s lands on "Next"
        lines = joins.report_lines(report)
        self.assertIn('1 picture changes inside footage clips', lines[-2])
        self.assertTrue(lines[-1].startswith('1 cuts, 1 joins, 0 land'), lines)
        spans = joins.footage_spans({'real_media': [
            {'kind': 'footage', 'aspect': '9:16', 'start': 1.2, 'end': 3.0},
            {'kind': 'footage', 'aspect': '16:9', 'start': 5.0, 'end': 6.0},
            {'kind': 'photo', 'aspect': '9:16', 'start': 7.0, 'end': 8.0}]}, '9:16')
        self.assertEqual(spans, [(1.2, 3.0)])

    def test_a_short_burst_and_the_shot_after_it_are_one_cut(self) -> None:
        # A 0.13 s static burst at 1.25 s, then the new shot at 1.38 s (0.22 s before "Next"): one cut, from the burst
        report = joins.judge([1.25, 1.38], self.WORDS)
        self.assertEqual([round(c.t, 2) for c in report.cuts], [1.25])
        self.assertEqual(report.merged, 1)
        self.assertFalse(report.failed)
        self.assertAlmostEqual(report.joins[0].lead, 0.35, places=2)
        # a shot held 0.3 s or more is a shot of its own and is judged
        self.assertTrue(joins.judge([1.0, 1.45], self.WORDS).failed)

    def test_soft_changes_are_found(self) -> None:
        def run(scores, t0=1.0):
            return joins.scene_events([(t0 + i * 0.04, v) for i, v in enumerate(scores)])
        crossfade = [0.0] * 5 + [0.05] * 10 + [0.0] * 5  # 0.5 s fade, 0.5 in total: half done 0.2 s in
        self.assertEqual(len(run(crossfade)), 1)
        self.assertAlmostEqual(run(crossfade)[0], 1.0 + 0.04 * 9, places=2)
        self.assertEqual(len(run([0.0, 0.9, 0.0])), 1)  # hard cut
        self.assertEqual(run([0.0] * 3 + [0.03] * 13 + [0.0] * 3), [])  # camera push: no frame over the peak
        self.assertEqual(run([0.05] * 3 + [0.0] * 3), [])  # too little change in total
        self.assertEqual(run([0.05] * 40), [])  # a 1.6 s drift

    def test_command_reads_the_video(self) -> None:
        if not shutil.which('ffmpeg'):
            self.skipTest('no ffmpeg')
        with tempfile.TemporaryDirectory() as tmp:
            video = Path(tmp) / 'v.mp4'
            subprocess.run(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=red:s=320x180:r=25:d=1.5',
                            '-f', 'lavfi', '-i', 'color=c=blue:s=320x180:r=25:d=1.5', '-filter_complex',
                            '[0][1]concat=n=2:v=1:a=0', '-pix_fmt', 'yuv420p', str(video)], check=True)
            timeline = Path(tmp) / 'timeline.json'
            timeline.write_text(json.dumps({'words': self.WORDS}))  # the cut is at 1.5 s, 0.1 s before "Next"
            code, out = run_qc('joins', str(video), '--timeline', str(timeline))
            self.assertEqual(code, 1, out)
            self.assertIn('FAIL', out)
            self.assertIn('1 cuts, 1 joins, 1 land on the next word', out)
            self.assertEqual(run_qc('joins', str(video), '--timeline', str(timeline), '--lead', '0.05')[0], 0)


if __name__ == '__main__':
    unittest.main()
