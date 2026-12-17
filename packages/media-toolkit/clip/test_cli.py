"""Tests for clip fetch and the clip command's error handling, with a stand-in for yt-dlp (a boundary clip does not own)
and a stand-in for the speech recognizer."""

import contextlib
import io
import json
import os
import shutil
import stat
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))

import clip  # noqa: E402
from errors import FetchError, SourceError  # noqa: E402
from fetch import Transcriber, fetch  # noqa: E402
from fixtures import make_source, make_words  # noqa: E402
from render import has_libass  # noqa: E402
from transcript import Word, load_transcript  # noqa: E402

HAS_FFMPEG = bool(shutil.which('ffmpeg')) and bool(shutil.which('ffprobe'))

# yt-dlp as clip calls it: writes source.mp4 and subtitles named by the -o template, then exits with FAKE_YTDLP_EXIT
FAKE_YTDLP = '''#!/usr/bin/env python3
import os, shutil, sys
out = sys.argv[sys.argv.index('-o') + 1].replace('%(ext)s', 'mp4')
shutil.copy(os.environ['FAKE_VIDEO'], out)
if os.environ.get('FAKE_VTT'):
    shutil.copy(os.environ['FAKE_VTT'], out.replace('.mp4', '.en.vtt'))
sys.exit(int(os.environ.get('FAKE_YTDLP_EXIT', '0')))
'''
WORD_VTT = '''WEBVTT

00:00:01.000 --> 00:00:03.000
one<00:00:01.400><c> two</c><00:00:01.800><c> three</c>
'''
CUE_VTT = 'WEBVTT\n\n00:00:01.000 --> 00:00:03.000\none two three\n'


def recognizer(words: tuple[Word, ...], calls: list[Path]) -> Transcriber:
    def transcribe(media: Path, target: Path) -> None:
        calls.append(media)
        target.write_text(json.dumps({'media': str(media), 'model': 'fake-whisper',
                                      'words': [{'text': w.text, 'start': w.start, 'end': w.end} for w in words]}))
    return transcribe


@unittest.skipUnless(HAS_FFMPEG, 'needs ffmpeg')
class FetchTest(unittest.TestCase):
    tmp: tempfile.TemporaryDirectory[str]
    dir: Path
    video: Path
    bin: Path

    @classmethod
    def setUpClass(cls) -> None:
        cls.tmp = tempfile.TemporaryDirectory()
        cls.dir = Path(cls.tmp.name)
        cls.video = make_source(cls.dir / 'input.mp4', 20)
        bin_dir = cls.dir / 'bin'
        bin_dir.mkdir()
        fake = bin_dir / 'yt-dlp'
        fake.write_text(FAKE_YTDLP)
        fake.chmod(fake.stat().st_mode | stat.S_IXUSR)
        cls.bin = bin_dir

    @classmethod
    def tearDownClass(cls) -> None:
        cls.tmp.cleanup()

    def env(self, vtt: str | None, exit_code: int = 0) -> contextlib.AbstractContextManager[dict[str, str]]:
        extra = {'PATH': f'{self.bin}{os.pathsep}{os.environ["PATH"]}', 'FAKE_VIDEO': str(self.video),
                 'FAKE_YTDLP_EXIT': str(exit_code)}
        if vtt is not None:
            path = Path(tempfile.mkstemp(suffix='.vtt', dir=self.dir)[1])
            path.write_text(vtt)
            extra['FAKE_VTT'] = str(path)
        return mock.patch.dict(os.environ, extra)

    def test_a_url_uses_the_source_captions_when_they_have_word_times(self) -> None:
        calls: list[Path] = []
        out = self.dir / 'url-words'
        with self.env(WORD_VTT):
            result = fetch('https://example.com/watch?v=1', out, transcribe=recognizer((), calls))
        self.assertEqual(calls, [])
        self.assertEqual([w.text for w in result.transcript.words], ['one', 'two', 'three'])
        saved = load_transcript(out / 'transcript.json')
        self.assertEqual(saved.words[1].start, 1.4)
        meta = json.loads((out / 'transcript.json').read_text())
        self.assertEqual(meta['url'], 'https://example.com/watch?v=1')
        self.assertTrue((out / 'source.mp4').exists())
        self.assertIn('[1.0] one two three', (out / 'transcript.txt').read_text())
        self.assertEqual(list(out.glob('*.vtt')), [])

    def test_captions_with_cue_times_only_fall_back_to_the_recognizer(self) -> None:
        calls: list[Path] = []
        heard = (Word('Hello,', 0.5, 0.8), Word('world.', 0.9, 1.3))
        with self.env(CUE_VTT):
            result = fetch('https://example.com/v', self.dir / 'url-cue', transcribe=recognizer(heard, calls))
        self.assertEqual(len(calls), 1)
        self.assertEqual(result.transcript.words, heard)
        self.assertEqual(result.origin, 'fake-whisper')

    def test_captions_source_accepts_cue_times(self) -> None:
        calls: list[Path] = []
        with self.env(CUE_VTT):
            result = fetch('https://example.com/v', self.dir / 'url-cue-ok', captions='source', transcribe=recognizer((), calls))
        self.assertEqual(calls, [])
        self.assertIn('cue times only', result.origin)

    def test_captions_whisper_ignores_the_source_captions(self) -> None:
        calls: list[Path] = []
        with self.env(WORD_VTT):
            fetch('https://example.com/v', self.dir / 'url-whisper', captions='whisper',
                  transcribe=recognizer((Word('hi', 0.1, 0.2),), calls))
        self.assertEqual(len(calls), 1)

    def test_a_url_without_captions_is_recognized(self) -> None:
        calls: list[Path] = []
        with self.env(None):
            fetch('https://example.com/v', self.dir / 'url-none', transcribe=recognizer((Word('hi', 0.1, 0.2),), calls))
        self.assertEqual(len(calls), 1)

    def test_a_subtitle_failure_after_the_video_was_saved_is_not_fatal(self) -> None:
        with self.env(WORD_VTT, exit_code=1):
            result = fetch('https://example.com/v', self.dir / 'url-exit1', transcribe=recognizer((), []))
        self.assertEqual(len(result.transcript.words), 3)

    def test_a_download_that_saves_nothing_is_an_error(self) -> None:
        broken = self.dir / 'bin2'
        broken.mkdir(exist_ok=True)
        fake = broken / 'yt-dlp'
        fake.write_text('#!/bin/sh\necho "ERROR: Video unavailable" >&2\nexit 1\n')
        fake.chmod(fake.stat().st_mode | stat.S_IXUSR)
        with mock.patch.dict(os.environ, {'PATH': f'{broken}{os.pathsep}{os.environ["PATH"]}'}):
            with self.assertRaises(FetchError) as ctx:
                fetch('https://example.com/v', self.dir / 'url-broken', transcribe=recognizer((), []))
        self.assertIn('Video unavailable', str(ctx.exception))

    def test_a_local_file_is_used_where_it_is_and_recognized(self) -> None:
        calls: list[Path] = []
        out = self.dir / 'local'
        result = fetch(str(self.video), out, transcribe=recognizer(make_words(20), calls))
        self.assertEqual(calls, [self.video.resolve()])
        self.assertEqual(result.media, self.video.resolve())
        self.assertEqual(load_transcript(out / 'transcript.json').media, str(self.video.resolve()))
        self.assertFalse((out / 'source.mp4').exists())

    def test_something_that_is_neither_a_file_nor_a_url_is_an_error(self) -> None:
        with self.assertRaises(SourceError):
            fetch('no/such/file.mp4', self.dir / 'nothing', transcribe=recognizer((), []))


@unittest.skipUnless(HAS_FFMPEG, 'needs ffmpeg')
class MakeCommandTest(unittest.TestCase):
    tmp: tempfile.TemporaryDirectory[str]
    dir: Path
    work: Path

    @classmethod
    def setUpClass(cls) -> None:
        cls.tmp = tempfile.TemporaryDirectory()
        cls.dir = Path(cls.tmp.name)
        video = make_source(cls.dir / 'input.mp4', 40)
        cls.work = cls.dir / 'work'
        fetch(str(video), cls.work, transcribe=recognizer(make_words(40), []))

    @classmethod
    def tearDownClass(cls) -> None:
        cls.tmp.cleanup()

    def run_clip(self, moments: object, *extra: str) -> tuple[int, str, str]:
        file = self.dir / 'moments.json'
        file.write_text(json.dumps(moments))
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err), mock.patch.dict(os.environ, {'HEAVY_TICKET': '1'}):
            code = clip.main(['make', str(self.work), '--moments', str(file), *extra])
        return code, out.getvalue(), err.getvalue()

    def test_check_prints_the_clips_without_writing_any(self) -> None:
        code, out, _ = self.run_clip([{'start': 5, 'end': 20, 'title': 'First'}, {'start': 22, 'end': 35, 'title': 'Second'}], '--check')
        self.assertEqual(code, 0)
        self.assertIn('clip-1:', out)
        self.assertIn('"Second"', out)
        self.assertEqual(list(self.work.glob('clip-*')), [])

    def test_a_range_outside_the_source_exits_2_with_the_reason_and_writes_nothing(self) -> None:
        code, _, err = self.run_clip([{'start': 5, 'end': 20, 'title': 'ok'}, {'start': 30, 'end': 55, 'title': 'too far'}])
        self.assertEqual(code, 2)
        self.assertIn('moment 2', err)
        self.assertIn('outside the source', err)
        self.assertEqual(list(self.work.glob('clip-*')), [])

    def test_a_clip_that_is_too_short_or_too_long_exits_2(self) -> None:
        code, _, err = self.run_clip([{'start': 5, 'end': 12, 'title': 'short'}], '--check')
        self.assertEqual((code, '10 to 60 s' in err), (2, True))
        code, _, err = self.run_clip([{'start': 0, 'end': 39, 'title': 'long'}], '--check', '--max-s', '30')
        self.assertEqual((code, '10 to 30 s' in err), (2, True))
        self.assertEqual(self.run_clip([{'start': 5, 'end': 12, 'title': 'short'}], '--check', '--min-s', '5')[0], 0)

    def test_only_selects_moments_and_rejects_unknown_ones(self) -> None:
        code, out, _ = self.run_clip([{'start': 5, 'end': 20, 'title': 'First'}, {'start': 22, 'end': 35, 'title': 'Second'}],
                                     '--check', '--only', '2')
        self.assertEqual(code, 0)
        self.assertNotIn('clip-1:', out)
        code, _, err = self.run_clip([{'start': 5, 'end': 20, 'title': 'First'}], '--check', '--only', '4')
        self.assertEqual(code, 2)
        self.assertIn('moments 1 to 1', err)

    def test_a_missing_folder_or_moments_file_is_a_clear_error(self) -> None:
        err = io.StringIO()
        with contextlib.redirect_stderr(err):
            self.assertEqual(clip.main(['make', str(self.dir / 'nowhere'), '--moments', str(self.dir / 'none.json')]), 2)
            self.assertIn('no moments file', err.getvalue())
            (self.dir / 'm.json').write_text('[{"start": 5, "end": 20, "title": "x"}]')
            self.assertEqual(clip.main(['make', str(self.dir / 'nowhere'), '--moments', str(self.dir / 'm.json')]), 2)
            self.assertIn('no transcript', err.getvalue())

    @unittest.skipUnless(has_libass(), 'needs an ffmpeg with libass')
    def test_make_writes_the_clip_and_its_record(self) -> None:
        code, out, err = self.run_clip([{'start': 5, 'end': 20, 'title': 'First'}])
        self.assertEqual((code, err), (0, ''))
        self.assertTrue((self.work / 'clip-1.mp4').exists())
        record = json.loads((self.work / 'clip-1.json').read_text())
        self.assertEqual(record['title'], 'First')
        self.assertIn('wrote', out)
        self.assertEqual(list(self.work.glob('.work-*')), [])


if __name__ == '__main__':
    unittest.main()
