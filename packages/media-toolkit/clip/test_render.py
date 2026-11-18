"""Tests for rendering a clip: the format, the loudness, the reframes, reordering, and (with libass) the burned captions
and title. They make tiny videos with ffmpeg."""

import json
import shutil
import sys
import tempfile
import unittest
from dataclasses import replace
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import captions  # noqa: E402
import finish  # noqa: E402
import formats  # noqa: E402
from fixtures import gray_pixels, make_source, make_words, mean_volume, stream_info  # noqa: E402
from moments import Plan, make_plan, parse_moments  # noqa: E402
from render import FPS, Options, has_libass, probe, render_clip  # noqa: E402

HAS_FFMPEG = bool(shutil.which('ffmpeg')) and bool(shutil.which('ffprobe'))
TARGET = formats.profile('short').loudness
WORDS = make_words(40)


def plan_for(raw: dict[str, object], seconds: float = 40.0) -> Plan:
    return make_plan(parse_moments([raw])[0], WORDS, seconds, 2, 60)


@unittest.skipUnless(HAS_FFMPEG, 'needs ffmpeg')
class RenderTest(unittest.TestCase):
    tmp: tempfile.TemporaryDirectory[str]
    dir: Path
    source: Path

    @classmethod
    def setUpClass(cls) -> None:
        cls.tmp = tempfile.TemporaryDirectory()
        cls.dir = Path(cls.tmp.name)
        cls.source = make_source(cls.dir / 'source.mp4', 40, loud_after=20)

    @classmethod
    def tearDownClass(cls) -> None:
        cls.tmp.cleanup()

    def render(self, raw: dict[str, object], number: int = 1,
               options: Options = Options(burn=False)) -> tuple[Path, dict[str, object]]:
        plan = plan_for({'title': 'Why this works', **raw})
        # the moment number names the files; keep each test's clip apart
        plan = replace(plan, moment=replace(plan.moment, number=number))
        out = self.dir / f'out{number}'
        out.mkdir(exist_ok=True)
        record = render_clip(plan, self.source, 'https://example.com/v', out, options)
        data: dict[str, object] = json.loads((out / f'clip-{number}.json').read_text())
        self.assertEqual(record.file, f'clip-{number}.mp4')
        return out / f'clip-{number}.mp4', data

    def test_the_clip_is_1080x1920_at_the_engine_fps_with_audio_at_the_shorts_loudness(self) -> None:
        clip, _ = self.render({'start': 4, 'end': 8}, 1)
        info = stream_info(clip)
        streams = info['streams']
        assert isinstance(streams, list)
        video = next(s for s in streams if s['codec_type'] == 'video')
        audio = next(s for s in streams if s['codec_type'] == 'audio')
        self.assertEqual((video['width'], video['height']), (1080, 1920))
        self.assertEqual(video['r_frame_rate'], f'{FPS}/1')
        self.assertEqual(video['pix_fmt'], 'yuv420p')
        self.assertEqual(audio['codec_name'], 'aac')
        fmt = info['format']
        assert isinstance(fmt, dict)
        self.assertAlmostEqual(float(fmt['duration']), probe(clip).seconds, places=3)
        lufs, peak = finish.loudness(clip)
        assert lufs is not None and peak is not None
        self.assertAlmostEqual(lufs, TARGET.lufs, delta=1.0)
        self.assertLessEqual(peak, TARGET.true_peak + 0.1)

    def test_a_quiet_source_is_brought_up_and_a_loud_one_down(self) -> None:
        quiet, _ = self.render({'start': 4, 'end': 8}, 2)
        loud, _ = self.render({'start': 24, 'end': 28}, 3)
        for clip in (quiet, loud):
            lufs, _ = finish.loudness(clip)
            assert lufs is not None
            self.assertAlmostEqual(lufs, TARGET.lufs, delta=1.0)

    def test_the_duration_is_the_planned_duration(self) -> None:
        clip, data = self.render({'start': 4, 'end': 8}, 4)
        plan = plan_for({'title': 'x', 'start': 4, 'end': 8})
        self.assertAlmostEqual(probe(clip).seconds, plan.duration, delta=0.1)
        self.assertEqual(data['duration'], round(plan.duration, 3))

    def test_the_record_says_what_the_clip_is(self) -> None:
        _, data = self.render({'start': 4, 'end': 8}, 5)
        plan = plan_for({'title': 'x', 'start': 4, 'end': 8})
        self.assertEqual(data['source'], str(self.source))
        self.assertEqual(data['url'], 'https://example.com/v')
        self.assertEqual(data['title'], 'Why this works')
        self.assertEqual(data['words'], len(plan.words))
        self.assertEqual(data['range'], {'start': plan.parts[0].source.start, 'end': plan.parts[0].source.end})
        self.assertEqual(data['reframe'], 'fit')
        self.assertIn('x264 medium', str(data['encode']))
        self.assertGreater(float(str(data['wall_seconds'])), 0)

    def test_reordered_ranges_play_in_the_given_order(self) -> None:
        # 4-8 s is quiet in the source and 24-28 s is loud; the loudness of each part survives the levelling
        loud_first, _ = self.render({'start': 4, 'end': 30, 'order': [[24, 28], [4, 8]]}, 6)
        quiet_first, _ = self.render({'start': 4, 'end': 30, 'order': [[4, 8], [24, 28]]}, 7)
        self.assertGreater(mean_volume(loud_first, 0.5, 2), mean_volume(loud_first, 5.5, 2) + 6)
        self.assertGreater(mean_volume(quiet_first, 5.5, 2), mean_volume(quiet_first, 0.5, 2) + 6)
        self.assertAlmostEqual(probe(loud_first).seconds, probe(quiet_first).seconds, delta=0.1)

    def test_background_clip_fills_the_lower_half_and_loops(self) -> None:
        background = make_source(self.dir / 'background.mp4', 2)
        clip, data = self.render({'start': 4, 'end': 8}, 8, Options(burn=False, background=background))
        self.assertAlmostEqual(probe(clip).seconds, plan_for({'title': 'x', 'start': 4, 'end': 8}).duration, delta=0.1)
        self.assertEqual(data['reframe'], 'stack')
        # the test pattern is bright; the fill colour around the speaker is dark
        self.assertGreater(max(gray_pixels(clip, 3.0, 0, 1700, 1080, 100)), 120)
        self.assertLess(max(gray_pixels(clip, 3.0, 0, 20, 1080, 100)), 40)

    def test_fit_shows_the_whole_frame_and_crop_cuts_the_sides(self) -> None:
        bars = make_source(self.dir / 'bars.mp4', 40, picture='bars')
        results = {}
        for name in ('fit', 'crop'):
            assert name == 'fit' or name == 'crop'
            plan = plan_for({'title': 'x', 'start': 4, 'end': 8})
            out = self.dir / f'bars-{name}'
            out.mkdir()
            render_clip(plan, bars, None, out, Options(burn=False, reframe=name))
            results[name] = out / 'clip-1.mp4'
        for clip, expect_edges in ((results['fit'], True), (results['crop'], False)):
            left = max(gray_pixels(clip, 2.0, 0, 940, 20, 40))
            right = max(gray_pixels(clip, 2.0, 1060, 940, 20, 40))
            self.assertEqual((left > 200, right > 200), (expect_edges, expect_edges), str(clip))

    def test_crop_x_moves_the_crop_window_across_the_picture(self) -> None:
        bars = make_source(self.dir / 'bars2.mp4', 40, picture='bars')
        seen = {}
        for cx in (0.0, 1.0):
            out = self.dir / f'bars-cx{cx}'
            out.mkdir()
            render_clip(plan_for({'title': 'x', 'start': 4, 'end': 8}), bars, None, out, Options(burn=False, reframe='crop', crop_x=cx))
            clip = out / 'clip-1.mp4'
            seen[cx] = (max(gray_pixels(clip, 2.0, 0, 940, 20, 40)) > 200, max(gray_pixels(clip, 2.0, 1060, 940, 20, 40)) > 200)
        self.assertEqual(seen, {0.0: (True, False), 1.0: (False, True)})

    def test_fit_background_is_a_dark_blur_not_black_bars(self) -> None:
        clip, _ = self.render({'start': 4, 'end': 8}, 9)
        top = gray_pixels(clip, 2.0, 0, 100, 1080, 100)
        self.assertGreater(len(set(top)), 5)  # picture, not a flat fill


@unittest.skipUnless(HAS_FFMPEG and has_libass(), 'needs an ffmpeg with libass')
class BurnTest(unittest.TestCase):
    def test_captions_and_title_are_burned_where_the_words_are_spoken(self) -> None:
        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            source = make_source(tmp / 'black.mp4', 30, picture='black')
            # a word every 0.5 s except a 2 s silence from 9.9 s
            words = tuple(w for w in make_words(30) if not 9.9 <= w.start < 11.9)
            plan = make_plan(parse_moments([{'start': 4, 'end': 14, 'title': 'Why this works'}])[0], words, 30.0, 2, 60)
            render_clip(plan, source, None, tmp, Options())
            clip = tmp / 'clip-1.mp4'
            cut = plan.parts[0].source.start
            caption_band = (0, captions.CAPTION_CENTRE_Y - 90, 1080, 180)
            title_band = (0, captions.TITLE_TOP, 1080, captions.title_bottom(1) - captions.TITLE_TOP)
            self.assertGreater(max(gray_pixels(clip, 1.0, *caption_band)), 200)  # a word is being spoken
            self.assertGreater(max(gray_pixels(clip, 1.0, *title_band)), 100)
            self.assertGreater(max(gray_pixels(clip, plan.duration - 0.5, *title_band)), 100)  # the title stays
            # in the silence, once the last caption's hold is over, there is no caption
            self.assertLess(max(gray_pixels(clip, 9.9 + 0.9 - cut, *caption_band)), 60)
            # the caption and the title do not share pixels
            self.assertLess(max(gray_pixels(clip, 1.0, 0, captions.title_bottom(3) + 20, 1080, 80)), 40)


if __name__ == '__main__':
    unittest.main()
