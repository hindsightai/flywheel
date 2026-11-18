"""Tests for the build's speech check: the local recognizer when no ElevenLabs key is set, and the cache.

Run: python3 -m unittest discover -s video-engine/tests -p test_stt_check.py
Standard library only. The recognizer is replaced, so nothing is transcribed.
"""

import contextlib
import io
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ENGINE = Path(__file__).resolve().parents[1] / 'engine'
sys.path.insert(0, str(ENGINE))

import stt_check  # noqa: E402

SCRIPT = '''NAME = 'stt-test'
FORMAT = 'short'
SCENES = [
    {'id': 'a', 'lines': [('a1', "Sunlight is a mix of every colour.")]},
    {'id': 'b', 'lines': [('b1', "A raindrop pulls it apart.")]},
]
'''

# What the recognizer "heard": "colour" came out as "color" and "apart" was dropped.
HEARD = [
    {'w': 'Sunlight', 'start': 0.1, 'end': 0.5}, {'w': 'is', 'start': 0.5, 'end': 0.6},
    {'w': 'a', 'start': 0.6, 'end': 0.7}, {'w': 'mix', 'start': 0.7, 'end': 0.9},
    {'w': 'of', 'start': 0.9, 'end': 1.0}, {'w': 'every', 'start': 1.0, 'end': 1.2},
    {'w': 'color.', 'start': 1.2, 'end': 1.6}, {'w': 'A', 'start': 2.0, 'end': 2.1},
    {'w': 'raindrop', 'start': 2.1, 'end': 2.5}, {'w': 'pulls', 'start': 2.5, 'end': 2.8},
    {'w': 'it', 'start': 2.8, 'end': 2.9},
]


class SttCheckTest(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.project = Path(self.tmp.name).resolve() / 'stt-test'
        (self.project / 'build').mkdir(parents=True)
        (self.project / 'script.py').write_text(SCRIPT)
        (self.project / 'build' / 'narration.wav').write_bytes(b'RIFF-not-really-audio')
        self.calls = 0

    def tearDown(self) -> None:
        self.tmp.cleanup()

    def recognize(self, wav: Path) -> list[dict[str, object]]:
        self.calls += 1
        self.assertEqual(wav, self.project / 'build' / 'narration.wav')
        return HEARD

    def run_check(self, env: dict[str, str], local: bool = True) -> str:
        out = io.StringIO()
        with mock.patch.dict(os.environ, env, clear=False), \
                mock.patch.object(stt_check, 'read_timeline', return_value={'voice': True}), \
                mock.patch.object(stt_check, 'recognize_local', side_effect=self.recognize), \
                mock.patch.object(stt_check, 'local_available', return_value=local), \
                mock.patch.object(sys, 'argv', ['stt_check.py', str(self.project)]), \
                contextlib.redirect_stdout(out):
            if 'ELEVENLABS_API_KEY' not in env:
                os.environ.pop('ELEVENLABS_API_KEY', None)
            stt_check.main()
        return out.getvalue()

    def test_no_key_uses_the_local_recognizer_and_lists_each_difference(self) -> None:
        printed = self.run_check({})
        self.assertIn('stt check: local recognizer', printed)
        self.assertIn("script: 'colour'", printed)
        self.assertIn("heard: 'color'", printed)
        self.assertIn("script: 'apart'", printed)
        self.assertIn('2 differences over 12 script words', printed)
        saved = json.loads((self.project / 'build' / 'stt.json').read_text())
        self.assertEqual(saved['engine'], 'local')
        self.assertEqual(saved['words'][0], {'type': 'word', 'text': 'Sunlight', 'start': 0.1, 'end': 0.5})

    def test_an_unchanged_narration_reads_the_cache_and_transcribes_nothing(self) -> None:
        self.run_check({})
        printed = self.run_check({})
        self.assertEqual(self.calls, 1)
        self.assertIn('stt check: local recognizer', printed)
        self.assertIn('2 differences over 12 script words', printed)

    def test_a_changed_narration_is_transcribed_again(self) -> None:
        self.run_check({})
        (self.project / 'build' / 'narration.wav').write_bytes(b'RIFF-another-take')
        self.run_check({})
        self.assertEqual(self.calls, 2)

    def test_with_no_key_and_no_local_recognizer_the_check_is_skipped(self) -> None:
        printed = self.run_check({}, local=False)
        self.assertIn('stt check skipped', printed)
        self.assertIn('local recognizer is not installed', printed)
        self.assertEqual(self.calls, 0)
        self.assertFalse((self.project / 'build' / 'stt.json').exists())

    def test_a_key_sends_the_narration_to_elevenlabs_and_not_to_the_local_recognizer(self) -> None:
        answer = json.dumps({'words': [{'type': 'word', 'text': w['w'], 'start': w['start']} for w in HEARD]}).encode()
        with mock.patch.object(stt_check, 'elevenlabs_transcript', return_value=answer) as eleven:
            printed = self.run_check({'ELEVENLABS_API_KEY': 'test-key'})
        eleven.assert_called_once()
        self.assertEqual(self.calls, 0)
        self.assertIn('stt check: elevenlabs recognizer', printed)
        self.assertIn('2 differences over 12 script words', printed)

    def test_a_failed_local_recognizer_skips_the_check_and_caches_nothing(self) -> None:
        def fails(_wav: Path) -> list[dict[str, object]]:
            raise SystemExit('whisper recognizer failed: no model')
        out = io.StringIO()
        with mock.patch.dict(os.environ, {}, clear=False), \
                mock.patch.object(stt_check, 'read_timeline', return_value={'voice': True}), \
                mock.patch.object(stt_check, 'recognize_local', side_effect=fails), \
                mock.patch.object(stt_check, 'local_available', return_value=True), \
                mock.patch.object(sys, 'argv', ['stt_check.py', str(self.project)]), \
                contextlib.redirect_stdout(out):
            os.environ.pop('ELEVENLABS_API_KEY', None)
            stt_check.main()
        self.assertIn('the local recognizer failed', out.getvalue())
        self.assertFalse((self.project / 'build' / 'stt.sha256').exists())

    def test_a_cache_written_before_the_local_recognizer_names_elevenlabs(self) -> None:
        path = self.project / 'build' / 'stt.json'
        path.write_text(json.dumps({'words': []}))
        self.assertEqual(stt_check.recognizer_of(path), 'elevenlabs')


if __name__ == '__main__':
    unittest.main()
