"""Tests for qc seams: narration joins heard as cuts. Needs numpy (the qc venv)."""

from __future__ import annotations

import json
import sys
import tempfile
import unittest
import wave
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

try:
    import numpy as np

    import seams
    HAVE_NUMPY = True
except ImportError:  # pragma: no cover
    HAVE_NUMPY = False

RATE = 48000


def write(root: Path, parts: list[tuple[float, float, int, float]], gap_noise: float) -> Path:
    """A narration of clips (start, end, take, speech level 0..1) with speech-like noise inside each clip, a quiet
    background in the clips' pauses, and gap_noise (0 for digital silence) between clips."""
    rng = np.random.default_rng(1)
    total = parts[-1][1] + 0.5
    x = rng.standard_normal(int(total * RATE)) * gap_noise
    lines = []
    for k, (a, b, take, level) in enumerate(parts):
        n = int((b - a) * RATE)
        t = np.arange(n) / RATE
        speech = rng.standard_normal(n) * level * (np.sin(2 * np.pi * 3 * t) > -0.3)  # words and pauses
        fade = np.minimum(1.0, np.minimum(t, t[::-1]) / 0.03)  # the engine fades each clip in and out
        x[int(a * RATE):int(a * RATE) + n] = speech * fade + rng.standard_normal(n) * 0.001
        lines.append({'id': f'l{k}', 'scene': 's', 'start': a + 0.05, 'end': b - 0.05, 'take': take, 'clip': [a, b]})
    (root / 'build').mkdir()
    with wave.open(str(root / 'build' / 'narration.wav'), 'w') as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(RATE)
        w.writeframes((np.clip(x, -1, 1) * 32767).astype(np.int16).tobytes())
    path = root / 'build' / 'timeline.json'
    path.write_text(json.dumps({'lines': lines}))
    return path


def noise(x: 'np.ndarray', rate: int, a: float, b: float, level: float) -> None:
    """Overwrite x from a to b seconds with noise at level (0.1 for speech, 0.001 for room tone or breath)."""
    i, j = int(a * rate), int(b * rate)
    x[i:j] = np.random.default_rng(i).standard_normal(j - i) * level


@unittest.skipUnless(HAVE_NUMPY, 'needs numpy')
class SeamsTest(unittest.TestCase):
    def report(self, parts: list[tuple[float, float, int, float]], gap_noise: float) -> 'seams.Report':
        with tempfile.TemporaryDirectory() as tmp:
            return seams.run(write(Path(tmp), parts, gap_noise))

    def test_digital_silence_between_lines_is_reported_once(self) -> None:
        r = self.report([(0.0, 2.0, 0, 0.1), (2.5, 4.5, 0, 0.1)], 0.0)
        kinds = [k for k, _, _ in r.findings]  # with steps into and out of it at the clip edges
        self.assertEqual(kinds.count('silence'), 1)
        self.assertNotIn('drop-out', kinds)
        self.assertIn('l0 to l1', next(m for k, _, m in r.findings if k == 'silence'))

    def test_a_background_far_under_the_room_tone_is_a_drop_out(self) -> None:
        r = self.report([(0.0, 2.0, 0, 0.1), (2.5, 4.5, 0, 0.1)], 0.00005)  # about -86 dB against -60 in the takes
        self.assertEqual([k for k, _, _ in r.findings if k != 'step'], ['drop-out'])

    def test_room_tone_between_lines_passes(self) -> None:
        r = self.report([(0.0, 2.0, 0, 0.1), (2.5, 4.5, 0, 0.1)], 0.001)
        self.assertEqual(r.findings, [])

    def test_two_takes_at_different_levels_are_a_take_jump(self) -> None:
        r = self.report([(0.0, 2.0, 0, 0.1), (2.5, 4.5, 1, 0.025)], 0.001)
        self.assertEqual([k for k, _, _ in r.findings], ['take jump'])
        self.assertEqual(r.take_joins, 1)


    def test_a_scrap_at_a_line_start_is_reported(self) -> None:
        # Villisca 6:16 (MEDAA-389): "depot?" ends, digital silence, a 0.1 s voiced burst switches on, a second of
        # breath, then "At five"; the timeline put "At" on the burst
        with tempfile.TemporaryDirectory() as tmp:
            path = write(Path(tmp), [(0.0, 2.0, 0, 0.1), (2.3, 5.0, 0, 0.1)], 0.001)
            x, rate = seams.read_wav(path.parent / 'narration.wav')
            noise(x, rate, 2.3, 3.6, 0.001)
            noise(x, rate, 2.3, 2.4, 0.1)
            data = json.loads(path.read_text())
            data['words'] = [{'line': 'l1', 'w': 'At', 'start': 2.3, 'end': 3.65},
                             {'line': 'l1', 'w': 'five', 'start': 3.65, 'end': 4.0}]
            r = seams.check(seams.read_lines(data), x, rate, seams.read_words(data))
        scraps = [m for k, _, m in r.findings if k == 'scrap']
        self.assertEqual(len(scraps), 1, r.findings)
        self.assertIn('"At"', scraps[0])

    def test_a_word_s_final_consonant_is_not_a_scrap(self) -> None:
        # "locked." with its final "t" released 0.1 s after the vowel: close to the speech, so not apart from it
        with tempfile.TemporaryDirectory() as tmp:
            path = write(Path(tmp), [(0.0, 2.0, 0, 0.1), (2.6, 4.6, 0, 0.1)], 0.001)
            x, rate = seams.read_wav(path.parent / 'narration.wav')
            noise(x, rate, 1.6, 2.0, 0.001)
            noise(x, rate, 1.7, 1.78, 0.1)
            r = seams.check(seams.read_lines(json.loads(path.read_text())), x, rate)
        self.assertNotIn('scrap', [k for k, _, _ in r.findings])


if __name__ == '__main__':
    unittest.main()
