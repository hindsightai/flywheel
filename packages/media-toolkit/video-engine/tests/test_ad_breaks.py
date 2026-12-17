"""Tests for engine/ad_breaks.py: where a long video may be broken for ads, from its timeline (every build) and from
a finished MP4 (ffmpeg silencedetect).

Run: python3 -m unittest discover -s video-engine/tests -p test_ad_breaks.py
Needs ffmpeg on PATH for the finished-video tests.
"""

import contextlib
import io
import json
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ENGINE = ROOT / 'engine'
sys.path.insert(0, str(ENGINE))

import ad_breaks  # noqa: E402
from schema import SchemaError, Timeline, TimelineLine, TimelineScene, Word, read_timeline  # noqa: E402

HAS_FFMPEG = bool(shutil.which('ffmpeg')) and bool(shutil.which('ffprobe'))


def timeline(scene_count: int, scene_s: float = 40.0, chapter_every: int = 3, fmt: str = 'long', lines_per_scene: int = 4,
             lead: float = 1.0, tail: float = 1.2, ends: str = '.') -> Timeline:
    """A narrated timeline: scenes scene_s long, a chapter every chapter_every scenes, each scene a lead pause, its
    lines (sentences of three words, a 0.8 s pause between them) and a tail pause before the next scene."""
    scenes: list[TimelineScene] = []
    lines: list[TimelineLine] = []
    words: list[Word] = []
    gap = 0.8
    for i in range(scene_count):
        start = i * scene_s
        sid = f's{i}'
        chapter = f'Chapter {i // chapter_every + 1}' if i % chapter_every == 0 else None
        scenes.append({'id': sid, 'visual': 'v', 'chapter': chapter, 'start': start, 'end': start + scene_s})
        room = scene_s - lead - tail
        line_s = (room - gap * (lines_per_scene - 1)) / lines_per_scene
        for j in range(lines_per_scene):
            ls = start + lead + j * (line_s + gap)
            lid = f'{sid}.{j}'
            lines.append({'id': lid, 'scene': sid, 'text': f'Sentence number {i}{ends}', 'start': ls, 'end': ls + line_s})
            for k in range(3):
                words.append({'line': lid, 'w': f'w{k}', 'start': ls + k * line_s / 3, 'end': ls + (k + 1) * line_s / 3 - 0.05})
    return {'duration': scene_count * scene_s, 'fps': 30, 'format': fmt, 'narrated_by': 't', 'scenes': scenes,
            'lines': lines, 'words': words, 'cues': {}, 'captions': {}, 'title': 't', 'envelope': {'fps': 30, 'values': []}}


def inside_a_sentence(tl: Timeline, t: float) -> bool:
    return any(line['start'] < t < line['end'] for line in tl['lines'])


class TimelineBreaksTest(unittest.TestCase):
    def test_a_ten_minute_video_gets_one_break_at_a_chapter_start_near_40_percent(self) -> None:
        tl = timeline(15)  # 600 s, chapters every 120 s
        found = ad_breaks.pick_from_timeline(tl)
        self.assertEqual(len(found), 1, found)
        self.assertEqual(found[0]['kind'], 'chapter')
        self.assertAlmostEqual(found[0]['t'], 240.0, delta=0.01)  # 40 percent of 600 s is 240 s, a chapter start
        self.assertIn('chapter start', found[0]['reason'])
        self.assertIn('Chapter 3', found[0]['reason'])
        self.assertEqual(found[0]['chapter'], 'Chapter 3')

    def test_one_break_per_about_seven_minutes_and_the_youtube_limits_hold(self) -> None:
        tl = timeline(45)  # 30 minutes
        found = ad_breaks.pick_from_timeline(tl)
        times = [b['t'] for b in found]
        self.assertEqual(len(found), 4, times)
        self.assertGreaterEqual(times[0], 120.0)
        self.assertLessEqual(times[-1], tl['duration'] - 60.0)
        self.assertEqual(times, sorted(times))
        for a, b in zip(times, times[1:]):
            self.assertGreaterEqual(b - a, 180.0)

    def test_a_break_is_never_inside_a_sentence_or_a_word(self) -> None:
        for scene_s, lead, tail in ((40.0, 1.0, 1.2), (37.3, 0.2, 0.5), (45.0, 0.3, 0.6)):
            tl = timeline(30, scene_s=scene_s, lead=lead, tail=tail)
            for b in ad_breaks.pick_from_timeline(tl):
                self.assertFalse(inside_a_sentence(tl, b['t']), (scene_s, b))
                self.assertFalse(any(w['start'] < b['t'] < w['end'] for w in tl['words']), (scene_s, b))

    def test_a_scene_change_in_the_middle_of_a_sentence_is_passed_over(self) -> None:
        tl = timeline(15, chapter_every=100)  # no chapter starts: every candidate is a plain scene change
        target = 240.0  # scene 6 starts here; make its first sentence run across the boundary of scene 6
        first_of_scene_6 = next(i for i, ln in enumerate(tl['lines']) if ln['scene'] == 's6')
        before = tl['lines'][first_of_scene_6 - 1]
        before['end'] = target + 2.0
        for w in tl['words']:
            if w['line'] == before['id']:
                w['end'] = target + 2.0
        found = ad_breaks.pick_from_timeline(tl)
        self.assertEqual(len(found), 1)
        self.assertNotAlmostEqual(found[0]['t'], target, delta=0.5)
        self.assertFalse(inside_a_sentence(tl, found[0]['t']))

    def test_a_scene_change_in_a_pause_inside_a_sentence_is_passed_over(self) -> None:
        tl = timeline(15, chapter_every=100)
        # scene 5's last sentence is "Sentence number 5" said as two halves with a 2.5 s hush between them, and the
        # scene change at 240 s falls in the hush
        line = next(ln for ln in tl['lines'] if ln['id'] == 's5.3')
        line['end'] = 243.0
        last = [w for w in tl['words'] if w['line'] == 's5.3']
        last[0]['end'], last[1]['start'], last[1]['end'], last[2]['start'], last[2]['end'] = 239.0, 239.0, 239.5, 241.5, 243.0
        found = ad_breaks.pick_from_timeline(tl)
        self.assertEqual(len(found), 1)
        self.assertFalse(inside_a_sentence(tl, found[0]['t']), found)

    def test_two_breaks_are_never_closer_than_three_minutes(self) -> None:
        near = [ad_breaks.Candidate(140.0, 'scene', 1.0), ad_breaks.Candidate(200.0, 'scene', 1.0)]
        self.assertEqual([c.t for c in ad_breaks.choose(near, 420.0, 2)], [140.0])  # the targets are 140 s and 280 s

    def test_a_sentence_that_does_not_end_is_not_a_place_to_break(self) -> None:
        tl = timeline(15, chapter_every=100, ends=',')  # every line ends on a comma: the sentence goes on
        # only the pauses the narrator leaves after a full stop count
        self.assertEqual(ad_breaks.pick_from_timeline(tl), [])

    def test_a_chapter_start_beats_a_slightly_closer_plain_scene_change(self) -> None:
        tl = timeline(15, chapter_every=5)  # chapters at 0, 200, 400 s; scene changes every 40 s; the target is 240 s
        found = ad_breaks.pick_from_timeline(tl)
        self.assertEqual(len(found), 1)
        self.assertEqual(found[0]['kind'], 'chapter')
        self.assertAlmostEqual(found[0]['t'], 200.0, delta=0.01)

    def test_nothing_is_placed_in_the_first_two_minutes_or_the_last_minute(self) -> None:
        tl = timeline(8, scene_s=30.0, chapter_every=2)  # 240 s: the window is 120 s to 180 s
        times = [b['t'] for b in ad_breaks.pick_from_timeline(tl)]
        self.assertTrue(all(120.0 <= t <= 180.0 for t in times), times)
        self.assertGreaterEqual(len(times), 1)

    def test_a_video_too_short_for_the_window_has_no_break(self) -> None:
        self.assertEqual(ad_breaks.pick_from_timeline(timeline(5, scene_s=20.0)), [])  # 100 s

    def test_a_short_has_no_breaks(self) -> None:
        self.assertEqual(ad_breaks.pick_from_timeline(timeline(15, fmt='short')), [])

    def test_a_longer_pause_beats_a_shorter_one_at_the_same_distance(self) -> None:
        short = ad_breaks.Candidate(230.0, 'scene', 0.6)
        long_ = ad_breaks.Candidate(250.0, 'scene', 2.0)
        self.assertEqual(ad_breaks.choose([short, long_], 600.0, 1), [long_])  # the target is 240 s

    def test_the_count_can_be_set(self) -> None:
        found = ad_breaks.pick_from_timeline(timeline(45), count=2)
        self.assertEqual(len(found), 2)

    def test_the_reason_names_the_pause_length(self) -> None:
        found = ad_breaks.pick_from_timeline(timeline(15, chapter_every=100))
        self.assertRegex(found[0]['reason'], r'\d\.\d s pause')
        self.assertGreater(found[0]['pause_s'], 0.4)


class RecordedInTheTimelineTest(unittest.TestCase):
    def test_read_timeline_checks_and_returns_the_recorded_breaks(self) -> None:
        tl = timeline(15)
        tl['ad_breaks'] = ad_breaks.pick_from_timeline(tl)
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'timeline.json'
            path.write_text(json.dumps(tl))
            self.assertEqual(read_timeline(path).get('ad_breaks'), tl['ad_breaks'])
            tl['ad_breaks'] = [{'t': 'soon'}]  # type: ignore[list-item]
            path.write_text(json.dumps(tl))
            with self.assertRaises(SchemaError):
                read_timeline(path)

    def test_the_command_writes_the_breaks_into_the_timeline_and_keeps_the_rest(self) -> None:
        tl = timeline(15)
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'build' / 'timeline.json'
            path.parent.mkdir()
            path.write_text(json.dumps(tl))
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                self.assertEqual(ad_breaks.main([str(Path(tmp)), '--write']), 0)
            written = json.loads(path.read_text())
            self.assertEqual(len(written['ad_breaks']), 1)
            self.assertEqual(written['scenes'], json.loads(json.dumps(tl['scenes'])))
            self.assertIn('4:00', out.getvalue())
            self.assertIn('Chapter 3', out.getvalue())

    def test_a_missing_timeline_is_a_clear_error(self) -> None:
        err = io.StringIO()
        with tempfile.TemporaryDirectory() as tmp, contextlib.redirect_stderr(err):
            self.assertEqual(ad_breaks.main([tmp]), 2)
        self.assertIn('timeline.json', err.getvalue())


def ff(*args: str) -> None:
    subprocess.run(['ffmpeg', '-v', 'error', '-y', *args], check=True)


def video_with_pauses(path: Path, seconds: float, pauses: list[tuple[float, float]], scene_cuts: list[float] | None = None,
                      bed: float = 0.0) -> Path:
    """A 320x180 video whose sound is a tone with pauses at the given (start, end) times, where the tone drops to the
    amplitude `bed` (0: digital silence; a music bed is quieter than the voice but not silent); the picture changes
    colour at each scene cut."""
    mute = '+'.join(f'between(t,{a},{b})' for a, b in pauses) or '0'
    colors = ['red', 'blue', 'green', 'yellow', 'white']
    cuts = [0.0, *(scene_cuts or []), seconds]
    parts = [f'color=c={colors[i % len(colors)]}:s=320x180:r=10:d={cuts[i + 1] - cuts[i]}' for i in range(len(cuts) - 1)]
    inputs: list[str] = []
    for part in parts:
        inputs += ['-f', 'lavfi', '-i', part]
    concat = ''.join(f'[{i}:v]' for i in range(len(parts))) + f'concat=n={len(parts)}:v=1:a=0[v]'
    ff(*inputs, '-f', 'lavfi', '-i', f'sine=f=300:d={seconds}:sample_rate=48000', '-filter_complex', concat,
       '-af', f"volume='if({mute},{bed},0.5)':eval=frame", '-map', '[v]', '-map', f'{len(parts)}:a', '-c:v', 'libx264',
       '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', str(path))
    return path


@unittest.skipUnless(HAS_FFMPEG, 'needs ffmpeg')
class FinishedVideoTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.tmp = tempfile.TemporaryDirectory()
        base = Path(cls.tmp.name)
        # 600 s is long to synthesize in a test, so the video is 300 s at 10 fps of flat colour: fast to encode
        cls.video = video_with_pauses(base / 'v.mp4', 300, [(50, 50.8), (118, 119.5), (126, 127.0), (200, 200.3), (270, 271.0)],
                                      scene_cuts=[126.4])

    @classmethod
    def tearDownClass(cls) -> None:
        cls.tmp.cleanup()

    def test_silences_are_found_with_their_times(self) -> None:
        found = ad_breaks.detect_silences(self.video, noise_db=-35.0, min_s=0.5)
        starts = [round(s.start) for s in found]
        self.assertEqual(starts, [50, 118, 126, 270])  # the 0.3 s pause is too short
        self.assertAlmostEqual(found[1].end - found[1].start, 1.5, delta=0.1)

    def test_the_first_break_is_the_pause_nearest_40_percent_and_after_two_minutes(self) -> None:
        found = ad_breaks.pick_from_video(self.video)
        self.assertEqual(len(found), 1)
        self.assertGreaterEqual(found[0]['t'], 120.0)
        self.assertAlmostEqual(found[0]['t'], 126.5, delta=0.5)  # the 40 percent target is 120 s; 126 s is the pause past 2:00
        self.assertIn('pause', found[0]['reason'])

    def test_pauses_with_a_music_bed_under_them_are_found_without_setting_a_level(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            video = video_with_pauses(Path(tmp) / 'bed.mp4', 300, [(100, 101.0), (126, 127.0), (270, 271.0)], bed=0.06)
            self.assertEqual(ad_breaks.detect_silences(video, -60.0, 0.4), [])  # the bed is not silence at a fixed, very low level
            found = ad_breaks.pick_from_video(video)
            self.assertEqual(len(found), 1)
            self.assertAlmostEqual(found[0]['t'], 126.5, delta=0.5)

    def test_a_scene_change_in_the_pause_is_named_when_scene_detection_is_on(self) -> None:
        found = ad_breaks.pick_from_video(self.video, scene_changes=True)
        self.assertIn('scene change', found[0]['reason'])

    def test_the_last_minute_is_left_alone(self) -> None:
        found = ad_breaks.pick_from_video(self.video, count=3)
        self.assertTrue(all(b['t'] <= 240.0 for b in found), found)  # the pause at 270 s is in the last minute

    def test_a_video_with_no_pause_is_a_clear_error(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            video = video_with_pauses(Path(tmp) / 'steady.mp4', 200, [])
            with self.assertRaises(ad_breaks.AdBreakError) as ctx:
                ad_breaks.pick_from_video(video)
            self.assertIn('no pause', str(ctx.exception))

    def test_the_command_prints_timestamps_and_reasons_and_changes_nothing(self) -> None:
        before = self.video.read_bytes()
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            self.assertEqual(ad_breaks.main(['--from-video', str(self.video)]), 0)
        self.assertRegex(out.getvalue(), r'2:06\s+.*pause')
        self.assertEqual(self.video.read_bytes(), before)

    def test_a_missing_file_is_a_clear_error(self) -> None:
        err = io.StringIO()
        with contextlib.redirect_stderr(err):
            self.assertEqual(ad_breaks.main(['--from-video', '/nonexistent/x.mp4']), 2)
        self.assertIn('/nonexistent/x.mp4', err.getvalue())


if __name__ == '__main__':
    unittest.main()
