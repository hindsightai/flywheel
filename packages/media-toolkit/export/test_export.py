"""Tests for export: the ffprobe gate for each platform, the files and manifest it writes, the thumbnail, and the
errors for a project that is not finished. The videos are small synthetic ones made with ffmpeg."""

import contextlib
import io
import json
import re
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

import export as export_tool
from errors import GateError, ProjectError, TextError
from fixtures import LONG_TEXT, SHORT_TEXT, make_project, make_timeline, make_video
from media import probe, sha256

HAS_FFMPEG = bool(shutil.which('ffmpeg')) and bool(shutil.which('ffprobe'))
LONG_S = 190.0
BREAK = {'t': 90.0, 'kind': 'chapter', 'pause_s': 2.2, 'chapter': 'Chapter 2', 'reason': "chapter start 'Chapter 2', 2.2 s pause"}

tmp: tempfile.TemporaryDirectory[str]
videos: dict[str, Path] = {}


def setUpModule() -> None:
    global tmp
    if not HAS_FFMPEG:
        return
    tmp = tempfile.TemporaryDirectory()
    base = Path(tmp.name)
    videos['long'] = make_video(base / 'long.mp4', LONG_S)
    videos['short'] = make_video(base / 'short.mp4', 40, size='720x1280')
    videos['reel_long'] = make_video(base / 'reel_long.mp4', 120, size='720x1280')
    videos['mpeg4'] = make_video(base / 'mpeg4.mp4', LONG_S, size='640x360', vcodec='mpeg4')
    videos['baseline'] = make_video(base / 'baseline.mp4', LONG_S, size='640x360', profile='baseline')
    videos['mono'] = make_video(base / 'mono.mp4', LONG_S, size='640x360', channels=1)
    videos['lowrate'] = make_video(base / 'lowrate.mp4', LONG_S, size='640x360', audio_rate='128k')
    videos['vertical_long'] = make_video(base / 'vertical_long.mp4', LONG_S, size='360x640')
    videos['brief'] = make_video(base / 'brief.mp4', 100, size='640x360')


def tearDownModule() -> None:
    if HAS_FFMPEG:
        tmp.cleanup()


def long_project(root: Path, video: str = 'long', text: str | None = LONG_TEXT, breaks: bool = True) -> Path:
    seconds = probe(videos[video]).duration_s
    return make_project(root / 'p', videos[video], make_timeline(round(seconds / 30) * 30.0, recorded_breaks=[BREAK] if breaks else None), text)  # type: ignore[arg-type]


def short_project(root: Path, video: str = 'short') -> Path:
    seconds = probe(videos[video]).duration_s
    return make_project(root / 'p', videos[video], make_timeline(round(seconds / 10) * 10.0, fmt='short', scene_s=10.0),
                        SHORT_TEXT, 'packaging.md', suffix='-vertical')


def run_export(project: Path, out: Path, platforms: list[export_tool.Platform] | None = None) -> export_tool.Manifest:
    return export_tool.export(project, out, platforms)


@unittest.skipUnless(HAS_FFMPEG, 'needs ffmpeg')
class EveryPlatformTest(unittest.TestCase):
    def check_platforms(self, project: Path, platforms: list[export_tool.Platform]) -> None:
        with tempfile.TemporaryDirectory() as t:
            out = Path(t) / 'out'
            manifest = run_export(project, out, platforms)
            source = sha256(next((project / 'out').glob('*.mp4')))
            for platform in platforms:
                with self.subTest(platform=platform):
                    video = out / platform / f"{manifest['name']}-{platform}.mp4"
                    self.assertTrue(video.is_file(), video)
                    self.assertEqual(sha256(video), source, 'the copy is not bit for bit the source')
                    self.assertEqual(manifest['platforms'][platform]['video'], f"{platform}/{video.name}")
                    self.assertTrue((out / platform / 'title.txt').is_file())
                    self.assertTrue((out / platform / 'description.txt').is_file())
            self.assertEqual(json.loads((out / 'export.json').read_text())['name'], manifest['name'])

    def test_a_long_video_to_spotify_facebook_video_youtube_instagram_and_tiktok(self) -> None:
        self.check_platforms(long_project(Path(self.id_dir())), ['spotify', 'facebook-video', 'youtube', 'instagram', 'tiktok'])

    def test_a_short_to_facebook_reels_and_the_others(self) -> None:
        self.check_platforms(short_project(Path(self.id_dir())), ['facebook-reel', 'facebook-video', 'youtube', 'instagram', 'tiktok'])

    def id_dir(self) -> str:
        d = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, d, True)
        return d


@unittest.skipUnless(HAS_FFMPEG, 'needs ffmpeg')
class ManifestTest(unittest.TestCase):
    def setUp(self) -> None:
        self.dir = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.dir, True)

    def test_the_manifest_holds_the_source_facts_text_chapters_and_breaks(self) -> None:
        project = long_project(self.dir)
        m = run_export(project, self.dir / 'x', ['spotify', 'youtube'])
        self.assertEqual(m['name'], 'demo')
        self.assertEqual(m['format'], 'long')
        self.assertEqual(m['source']['sha256'], sha256(project / 'out' / 'demo.mp4'))
        self.assertEqual(m['facts']['video_codec'], 'h264')
        self.assertEqual(m['facts']['video_profile'], 'High')
        self.assertEqual((m['facts']['width'], m['facts']['height'], m['facts']['aspect']), (1280, 720, '16:9'))
        self.assertEqual((m['facts']['audio_codec'], m['facts']['audio_profile'], m['facts']['audio_channels']), ('aac', 'LC', 2))
        self.assertAlmostEqual(m['facts']['duration_s'], LONG_S, delta=0.5)
        self.assertEqual(m['title'], 'Why Bridges Sway')
        self.assertTrue(m['description'].startswith('Bridges sway'))
        self.assertEqual(m['tags'], ['bridge resonance', 'mechanical resonance', 'Example Explainers'])
        self.assertEqual(m['chapters'][1], {'t': 45.0, 'name': 'Why rhythm matters'})
        self.assertEqual(m['chapters_from'], 'upload text')
        self.assertEqual(m['ad_breaks'], [BREAK])
        self.assertEqual(m['ad_breaks_from'], 'timeline')
        self.assertEqual(sorted(m['platforms']), ['spotify', 'youtube'])
        self.assertEqual(m['platforms']['spotify']['sha256'], m['source']['sha256'])
        self.assertIn('spotify/ad-breaks.txt', m['platforms']['spotify']['files'])
        self.assertEqual(json.loads((self.dir / 'x' / 'export.json').read_text()), json.loads(json.dumps(m)))

    def test_a_short_has_hashtags_no_chapters_no_breaks_and_no_thumbnail(self) -> None:
        m = run_export(short_project(self.dir), self.dir / 'x', ['youtube'])
        self.assertEqual(m['format'], 'short')
        self.assertEqual(m['hashtags'], ['#Honeycomb', '#Biology', '#ExampleExplainers'])
        self.assertEqual(m['title'], 'Why are honeycomb cells hexagons?')
        self.assertEqual((m['chapters'], m['chapters_from'], m['ad_breaks']), ([], 'none', []))
        self.assertIsNone(m['thumbnail'])
        self.assertFalse((self.dir / 'x' / 'thumbnail.jpg').exists())
        self.assertEqual(m['name'], 'demo')
        self.assertTrue((self.dir / 'x' / 'youtube' / 'demo-youtube.mp4').is_file())

    def test_chapters_fall_back_to_the_timeline_when_the_text_has_none(self) -> None:
        text = LONG_TEXT.replace('Chapters\n0:00 A sign on a bridge\n0:45 Why rhythm matters\n1:30 The fix\n2:15 So, can marching break a bridge?\n\n', '')
        m = run_export(long_project(self.dir, text=text), self.dir / 'x', ['youtube'])
        self.assertEqual(m['chapters_from'], 'timeline')
        self.assertEqual([c['name'] for c in m['chapters']], ['Chapter 1', 'Chapter 2'])
        self.assertEqual(m['chapters'][0]['t'], 0.0)
        self.assertTrue(any('chapters taken from the timeline' in w for w in m.get('warnings', [])))

    def test_chapters_in_the_text_past_the_end_of_the_video_are_not_used(self) -> None:
        m = run_export(long_project(self.dir, text=LONG_TEXT.replace('2:15', '9:15')), self.dir / 'x', ['youtube'])
        self.assertEqual(m['chapters_from'], 'timeline')

    def test_ad_breaks_missing_from_an_older_timeline_are_worked_out(self) -> None:
        m = run_export(long_project(self.dir, breaks=False), self.dir / 'x', ['spotify'])
        self.assertEqual(len(m['ad_breaks']), 1)
        self.assertIn('worked out', m['ad_breaks_from'])
        self.assertGreaterEqual(m['ad_breaks'][0]['t'], 120)

    def test_a_video_that_differs_from_its_timeline_in_length_is_flagged(self) -> None:
        project = long_project(self.dir)
        (project / 'build' / 'timeline.json').write_text(json.dumps(make_timeline(420.0, recorded_breaks=[BREAK])))
        m = run_export(project, self.dir / 'x', ['youtube'])
        self.assertTrue(any('timeline says 420' in w for w in m.get('warnings', [])), m.get('warnings'))


@unittest.skipUnless(HAS_FFMPEG, 'needs ffmpeg')
class SpotifyFilesTest(unittest.TestCase):
    def test_ad_breaks_file_readme_and_no_ai_label_anywhere(self) -> None:
        with tempfile.TemporaryDirectory() as t:
            root = Path(t)
            run_export(long_project(root), root / 'x', ['spotify', 'youtube'])
            lines = (root / 'x' / 'spotify' / 'ad-breaks.txt').read_text().splitlines()
            self.assertEqual(lines, ["01:30  chapter start 'Chapter 2', 2.2 s pause"])
            readme = (root / 'x' / 'spotify' / 'README.txt').read_text()
            self.assertIn('Spotify for Creators', readme)
            self.assertIn('demo-spotify.mp4', readme)
            self.assertIn('ad-breaks.txt', readme)
            for path in (root / 'x').rglob('*'):
                if path.suffix in ('.txt', '.json'):
                    self.assertIsNone(re.search(r'\bAI\b|synthetic|artificial|generated by|altered', path.read_text(), re.I), path)
            self.assertFalse((root / 'x' / 'youtube' / 'ad-breaks.txt').exists())

    def test_a_long_ad_break_time_reads_as_hours_minutes_seconds(self) -> None:
        self.assertEqual(export_tool.stamp(3725), '1:02:05')
        self.assertEqual(export_tool.stamp(61.4), '01:01')


@unittest.skipUnless(HAS_FFMPEG, 'needs ffmpeg')
class GateTest(unittest.TestCase):
    def setUp(self) -> None:
        self.dir = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.dir, True)

    def fails(self, video: str, platform: export_tool.Platform, expect: str, project: Path | None = None) -> None:
        project = project or long_project(self.dir, video)
        with self.assertRaises(GateError) as ctx:
            run_export(project, self.dir / 'x', [platform])
        self.assertIn(platform, ctx.exception.failures)
        self.assertRegex(' '.join(ctx.exception.failures[platform]), expect)
        self.assertFalse((self.dir / 'x').exists(), 'a failed gate writes nothing')

    def test_spotify_needs_h264(self) -> None:
        self.fails('mpeg4', 'spotify', r'video codec is mpeg4, needs h264')

    def test_spotify_needs_the_high_profile(self) -> None:
        self.fails('baseline', 'spotify', r'profile is (Baseline|Constrained Baseline), needs High')

    def test_spotify_needs_stereo(self) -> None:
        self.fails('mono', 'spotify', r'1 channel\(s\), needs stereo')

    def test_spotify_needs_192k_audio(self) -> None:
        self.fails('lowrate', 'spotify', r'needs 192 or more')

    def test_spotify_needs_16_9(self) -> None:
        self.fails('vertical_long', 'spotify', r'frame is 9:16, Spotify video needs 16:9')

    def test_spotify_takes_no_short(self) -> None:
        self.fails('short', 'spotify', r'long-form', project=short_project(self.dir))

    def test_spotify_needs_a_video_long_enough_for_an_ad_break(self) -> None:
        self.fails('brief', 'spotify', r'too short for the Spotify ad break rule', project=long_project(self.dir, 'brief', breaks=False))

    def test_facebook_reels_need_9_16(self) -> None:
        self.fails('long', 'facebook-reel', r'frame is 16:9, Reels need 9:16')

    def test_a_reel_over_90_seconds_warns_and_still_exports(self) -> None:
        project = make_project(self.dir / 'r', videos['reel_long'], make_timeline(120.0, fmt='short', scene_s=10.0), SHORT_TEXT,
                               'packaging.md', suffix='-vertical')
        m = run_export(project, self.dir / 'x', ['facebook-reel'])
        self.assertTrue(any('90' in w for w in m['platforms']['facebook-reel']['warnings']), m['platforms'])

    def test_tiktok_needs_h264(self) -> None:
        self.fails('mpeg4', 'tiktok', r'needs h264')

    def test_instagram_needs_h264(self) -> None:
        self.fails('mpeg4', 'instagram', r'needs h264')

    def test_youtube_takes_the_file_unchanged_even_when_it_is_odd(self) -> None:
        m = run_export(long_project(self.dir, 'mpeg4'), self.dir / 'x', ['youtube'])
        self.assertEqual(m['platforms']['youtube']['sha256'], m['source']['sha256'])

    def test_all_the_failures_are_listed_together(self) -> None:
        with self.assertRaises(GateError) as ctx:
            run_export(long_project(self.dir, 'vertical_long'), self.dir / 'x', ['spotify', 'facebook-video', 'facebook-reel'])
        self.assertEqual(sorted(ctx.exception.failures), ['spotify'])  # the vertical long video fits Reels and Facebook video
        self.assertIn('spotify:', str(ctx.exception))

    def test_without_a_platform_list_the_platforms_that_do_not_fit_are_skipped_with_the_reason(self) -> None:
        m = run_export(long_project(self.dir), self.dir / 'x')
        self.assertEqual(sorted(m['platforms']), ['facebook-video', 'instagram', 'spotify', 'tiktok', 'youtube'])
        self.assertIn('Reels need 9:16', ' '.join(m['skipped']['facebook-reel']))
        self.assertFalse((self.dir / 'x' / 'facebook-reel').exists())


@unittest.skipUnless(HAS_FFMPEG, 'needs ffmpeg')
class ThumbnailTest(unittest.TestCase):
    def setUp(self) -> None:
        self.dir = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.dir, True)

    def test_a_1280_by_720_jpeg_is_cut_from_a_chapter_start_when_there_is_no_thumbnail(self) -> None:
        m = run_export(long_project(self.dir), self.dir / 'x', ['youtube'])
        self.assertEqual(m['thumbnail'], 'thumbnail.jpg')
        self.assertEqual(m['thumbnail_from'], 'frame at 91.0 s')  # a second into the second chapter, which starts at 90 s
        info = subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'stream=codec_name,width,height', '-of', 'csv=p=0',
                               str(self.dir / 'x' / 'thumbnail.jpg')], capture_output=True, text=True).stdout.strip()
        self.assertEqual(info, 'mjpeg,1280,720')

    def test_an_existing_recipe_thumbnail_is_used_untouched(self) -> None:
        project = long_project(self.dir)
        thumb = project / 'recipe' / 'thumbnail.jpg'
        subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=red:s=640x360:d=1', '-frames:v', '1', str(thumb)], check=True)
        m = run_export(project, self.dir / 'x', ['youtube'])
        self.assertEqual(m['thumbnail_from'], 'recipe/thumbnail.jpg')
        self.assertEqual((self.dir / 'x' / 'thumbnail.jpg').read_bytes(), thumb.read_bytes())


class ProjectInputTest(unittest.TestCase):
    def setUp(self) -> None:
        self.dir = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.dir, True)
        self.video = self.dir / 'v.mp4'
        self.video.write_bytes(b'not a real video')

    def project(self, **kw: object) -> Path:
        return make_project(self.dir / 'p', self.video, make_timeline(300.0), LONG_TEXT, **kw)  # type: ignore[arg-type]

    def fails(self, project: Path, expect: str, error: type[Exception] = ProjectError) -> None:
        with self.assertRaises(error) as ctx:
            run_export(project, self.dir / 'x')
        self.assertRegex(str(ctx.exception), expect)
        self.assertFalse((self.dir / 'x').exists())

    def test_a_missing_project_folder(self) -> None:
        self.fails(self.dir / 'nope', 'no such project folder')

    def test_a_project_without_a_timeline(self) -> None:
        p = self.project()
        (p / 'build' / 'timeline.json').unlink()
        self.fails(p, r'no build/timeline\.json')

    def test_a_timeline_that_is_not_one(self) -> None:
        p = self.project()
        (p / 'build' / 'timeline.json').write_text('{"duration": 3}')
        self.fails(p, r'is not a build timeline')

    def test_a_project_without_a_final_video(self) -> None:
        p = self.project()
        (p / 'out' / 'demo.mp4').rename(p / 'out' / 'demo-draft.mp4')
        self.fails(p, r'no final 16:9 video')

    def test_a_project_without_an_out_folder(self) -> None:
        p = self.project()
        shutil.rmtree(p / 'out')
        self.fails(p, r'no out/ folder')

    def test_several_final_videos_need_the_video_flag(self) -> None:
        p = self.project()
        (p / 'out' / 'other.mp4').write_bytes(b'x')
        self.fails(p, r'several final videos .*--video')

    def test_a_project_without_upload_text(self) -> None:
        p = self.project()
        (p / 'recipe' / 'upload-text.md').unlink()
        self.fails(p, r'no recipe/upload-text\.md')

    def test_a_text_with_no_title_and_no_description(self) -> None:
        p = self.project()
        (p / 'recipe' / 'upload-text.md').write_text('nothing useful here\n')
        self.fails(p, r'no title and no description', TextError)

    def test_a_file_that_is_not_a_video(self) -> None:
        from errors import ProbeError
        self.fails(self.project(), r'ffprobe cannot read', ProbeError)


@unittest.skipUnless(HAS_FFMPEG, 'needs ffmpeg')
class CommandTest(unittest.TestCase):
    def setUp(self) -> None:
        self.dir = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.dir, True)

    def test_the_command_prints_a_summary_and_exits_0(self) -> None:
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = export_tool.main([str(long_project(self.dir)), '--out', str(self.dir / 'x'), '--platforms', 'spotify,youtube'])
        self.assertEqual(code, 0)
        self.assertIn('spotify:', out.getvalue())
        self.assertIn('ad breaks: 01:30', out.getvalue())

    def test_a_gate_failure_exits_2_and_says_why(self) -> None:
        err = io.StringIO()
        with contextlib.redirect_stderr(err):
            code = export_tool.main([str(long_project(self.dir, 'mono')), '--out', str(self.dir / 'x'), '--platforms', 'spotify'])
        self.assertEqual(code, 2)
        self.assertIn('spotify: audio has 1 channel(s), needs stereo', err.getvalue())

    def test_an_unknown_platform_exits_2(self) -> None:
        err = io.StringIO()
        with contextlib.redirect_stderr(err):
            code = export_tool.main([str(long_project(self.dir)), '--out', str(self.dir / 'x'), '--platforms', 'myspace'])
        self.assertEqual(code, 2)
        self.assertIn("unknown platform 'myspace'", err.getvalue())


if __name__ == '__main__':
    unittest.main()
