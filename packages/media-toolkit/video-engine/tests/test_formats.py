"""Tests for engine/formats.py: the two format profiles, how a build chooses its format, and how the steps and checks
read it back.

Run: python3 -m unittest discover -s video-engine/tests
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

import formats  # noqa: E402


def quiet() -> contextlib.redirect_stderr[io.StringIO]:
    return contextlib.redirect_stderr(io.StringIO())


class ProfileTest(unittest.TestCase):
    def test_both_formats_load_with_their_own_values(self) -> None:
        short, long = formats.profile('short'), formats.profile('long')
        self.assertEqual((short.captions.layout, long.captions.layout), ('words', 'sentences'))
        self.assertTrue(short.loop)
        self.assertFalse(long.loop)
        self.assertEqual(short.aspects[0], '9:16')
        self.assertEqual(long.aspects[0], '16:9')
        self.assertLess(short.hold_max_s, long.hold_max_s)

    def test_the_length_bands_meet_without_a_gap(self) -> None:
        short, long = formats.profile('short'), formats.profile('long')
        self.assertEqual(short.length.max_s, long.length.min_s)
        for seconds in (0.0, 59.0, 179.9, 180.0, 180.1, 900.0):
            self.assertTrue(short.length.holds(seconds) or long.length.holds(seconds), seconds)


class ChooseTest(unittest.TestCase):
    def test_format_in_the_script_wins_over_the_evidence(self) -> None:
        c = formats.choose(script_format='long', cli_format=None, seconds=40, aspect='9:16', caption_style='short')
        self.assertEqual((c.profile.name, c.inferred), ('long', False))

    def test_the_flag_and_the_script_must_agree(self) -> None:
        with self.assertRaises(formats.FormatError):
            formats.choose(script_format='short', cli_format='long', seconds=None, aspect=None, caption_style=None)

    def test_an_unknown_format_is_refused(self) -> None:
        with self.assertRaises(formats.FormatError):
            formats.choose(script_format='explainer', cli_format=None, seconds=None, aspect=None, caption_style=None)

    def test_inference_goes_by_captions_then_frame_then_length(self) -> None:
        self.assertEqual(formats.infer(seconds=600, caption_style='short').profile.name, 'short')
        self.assertEqual(formats.infer(seconds=600, aspect='9:16').profile.name, 'short')
        self.assertEqual(formats.infer(seconds=60, aspect='16:9').profile.name, 'long')
        self.assertEqual(formats.infer(seconds=60).profile.name, 'short')
        self.assertEqual(formats.infer(seconds=600).profile.name, 'long')
        self.assertTrue(formats.infer(seconds=600).inferred)

    def test_a_frame_size_maps_to_its_aspect(self) -> None:
        self.assertEqual(formats.aspect_of(1080, 1920), '9:16')
        self.assertEqual(formats.aspect_of(1280, 720), '16:9')
        self.assertIsNone(formats.aspect_of(1000, 300))


class ReadBackTest(unittest.TestCase):
    def test_the_timeline_format_is_read_as_written(self) -> None:
        self.assertEqual(formats.from_timeline({'format': 'long', 'duration': 30}).profile.name, 'long')

    def test_an_older_timeline_is_inferred_with_a_warning(self) -> None:
        err = io.StringIO()
        with contextlib.redirect_stderr(err):
            c = formats.from_timeline({'duration': 500.0, 'short_captions': [{'start': 0}]})
        self.assertEqual(c.profile.name, 'short')
        self.assertIn('no format', err.getvalue())

    def test_a_video_finds_the_timeline_of_its_project(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            project = Path(tmp)
            (project / 'build').mkdir()
            (project / 'out').mkdir()
            (project / 'build' / 'timeline.json').write_text(json.dumps({'format': 'long', 'duration': 50}))
            c = formats.for_video(project / 'out' / 'v.mp4', None, 1080, 1920, 50)
            self.assertEqual(c.profile.name, 'long')
            with quiet():
                alone = formats.for_video(project / 'v.mp4', None, 1080, 1920, 50)
            self.assertEqual((alone.profile.name, alone.inferred), ('short', True))


class BuildRecordsTheFormatTest(unittest.TestCase):
    def test_voice_writes_the_format_to_the_timeline_and_the_facts(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            project = Path(tmp)
            for name in ('script.py', 'scenes.js'):
                shutil.copy(ROOT / 'examples' / 'hello' / name, project / name)
            with (project / 'script.py').open('a') as f:
                f.write("\nFORMAT = 'long'\n")
            res = subprocess.run([sys.executable, str(ENGINE / 'voice.py'), str(project), '--no-voice'],
                                 capture_output=True, text=True, timeout=120)
            self.assertEqual(res.returncode, 0, res.stderr)
            self.assertEqual(json.loads((project / 'build' / 'timeline.json').read_text())['format'], 'long')
            self.assertIn('format: long\n', (project / 'build' / 'short-facts.txt').read_text())

    def test_a_long_build_records_ad_breaks_and_a_short_does_not(self) -> None:
        # 36 scenes of three sentences each: estimated narration of well over ten minutes
        scenes = ', '.join(
            f"{{'id': 's{i}', 'chapter': 'Part {i // 6}' if {i % 6 == 0} else None, 'lines': ["
            + ', '.join(f"('l{i}_{j}', 'This is sentence number {j} of scene {i}, and it has quite a few words in it.')"
                        for j in range(3)) + ']}'
            for i in range(36))
        script = f"NAME = 'long'\nFORMAT = '{{fmt}}'\nSCENES = [{scenes}]\n"
        for fmt, expect_breaks in (('long', True), ('short', False)):
            with self.subTest(fmt=fmt), tempfile.TemporaryDirectory() as tmp:
                project = Path(tmp)
                (project / 'script.py').write_text(script.replace('{fmt}', fmt))
                (project / 'scenes.js').write_text('')
                res = subprocess.run([sys.executable, str(ENGINE / 'voice.py'), str(project), '--no-voice'],
                                     capture_output=True, text=True, timeout=120)
                self.assertEqual(res.returncode, 0, res.stderr)
                timeline = json.loads((project / 'build' / 'timeline.json').read_text())
                self.assertEqual('ad_breaks' in timeline, expect_breaks)
                if expect_breaks:
                    self.assertGreaterEqual(len(timeline['ad_breaks']), 1)
                    self.assertGreaterEqual(timeline['ad_breaks'][0]['t'], 120)

    def test_a_wrong_format_stops_the_build_before_narration(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            project = Path(tmp)
            for name in ('script.py', 'scenes.js'):
                shutil.copy(ROOT / 'examples' / 'hello' / name, project / name)
            with (project / 'script.py').open('a') as f:
                f.write("\nFORMAT = 'long'\n")
            res = subprocess.run([sys.executable, str(ENGINE / 'voice.py'), str(project), '--format', 'short'],
                                 capture_output=True, text=True, timeout=120)
            self.assertEqual(res.returncode, 2, res.stderr)
            self.assertIn('disagrees', res.stderr)
            self.assertFalse((project / 'build' / 'timeline.json').exists())


if __name__ == '__main__':
    unittest.main()


class EngineCheckoutTest(unittest.TestCase):
    """A build from a copy of the engine inside a project folder warns; the shared engine does not."""

    def test_the_shared_engine_does_not_warn(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            project = Path(tmp) / 'p'
            project.mkdir()
            here = subprocess.run([sys.executable, str(ENGINE / 'checkout.py'), '--warn', str(project)],
                                  capture_output=True, text=True)
        self.assertEqual((here.returncode, here.stderr), (0, ''))

    def test_a_copy_inside_a_project_folder_warns(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            project = Path(tmp) / 'p'
            copy = project / 'video-engine' / 'engine'
            copy.mkdir(parents=True)
            (project / 'script.py').write_text("NAME = 'p'\n")
            (project / 'scenes.js').write_text('')
            shutil.copy(ENGINE / 'checkout.py', copy / 'checkout.py')
            env = {'PATH': '/usr/bin:/bin', 'GIT_CEILING_DIRECTORIES': tmp}
            for args in (['--warn', str(project)], ['--warn']):
                res = subprocess.run([sys.executable, str(copy / 'checkout.py'), *args], capture_output=True,
                                     text=True, env=env)
                self.assertEqual(res.returncode, 0)  # a warning, not a refusal
                self.assertIn('WARNING: this engine is a copy inside a project folder', res.stderr)
                self.assertIn('engine_commit: unknown (', res.stderr)
                self.assertNotIn('media-network-tools', res.stderr)

    def test_an_installed_copy_reads_its_commit_file(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            copy = Path(tmp) / 'tools' / 'video-engine' / 'engine'
            copy.mkdir(parents=True)
            shutil.copy(ENGINE / 'checkout.py', copy / 'checkout.py')
            (Path(tmp) / 'tools' / 'COMMIT').write_text('1a2b3c4\n')
            code = ('import sys; sys.path.insert(0, sys.argv[1]); import checkout; '
                    'print(checkout.find().describe())')
            res = subprocess.run([sys.executable, '-c', code, str(copy)], capture_output=True, text=True,
                                 env={'PATH': '/usr/bin:/bin', 'GIT_CEILING_DIRECTORIES': tmp})
            self.assertEqual(res.stdout.strip(), '1a2b3c4 (installed)', res.stderr)
