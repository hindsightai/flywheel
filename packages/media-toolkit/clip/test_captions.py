"""Tests for the captions and the title: timing against the word times, the engine's chunk rules, the safe area."""

import re
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import captions  # noqa: E402
import formats  # noqa: E402
from errors import MomentError  # noqa: E402
from transcript import Word  # noqa: E402

TEXT = ('So the thing nobody tells you about starting a business, is that the first year is mostly waiting. '
        'Nothing happens. Then everything happens at once!').split()
# a word every 0.45 s, 0.35 s long, with a 1.2 s pause after "business," (word 8)
WORDS = tuple(Word(t, round(0.5 + i * 0.45 + (1.2 if i > 8 else 0), 3), round(0.5 + i * 0.45 + 0.35 + (1.2 if i > 8 else 0), 3))
              for i, t in enumerate(TEXT))
DURATION = WORDS[-1].end + 1.0
DIALOGUE = re.compile(r'Dialogue: (\d),(\d+:\d\d:\d\d\.\d\d),(\d+:\d\d:\d\d\.\d\d),(\w+),,0,0,0,,(.*)')
ACCENT_WORD = re.compile(r'\{\\c' + re.escape(captions.ACCENT) + r'&\}([^{]*)\{')


def seconds(stamp: str) -> float:
    h, m, s = stamp.split(':')
    return int(h) * 3600 + int(m) * 60 + float(s)


def dialogue(style: str) -> list[tuple[float, float, str]]:
    out = []
    for line in captions.build_ass('A title', WORDS, DURATION).splitlines():
        m = DIALOGUE.match(line)
        if m and m.group(4) == style:
            out.append((seconds(m.group(2)), seconds(m.group(3)), m.group(5)))
    return out


class TimingTest(unittest.TestCase):
    def test_every_word_is_lit_from_its_own_start_time(self) -> None:
        lit = [(start, ACCENT_WORD.search(text).group(1)) for start, _, text in dialogue('Caption')  # type: ignore[union-attr]
               if ACCENT_WORD.search(text)]
        self.assertEqual([t for _, t in lit], [w.text for w in WORDS])
        for (start, _), word in zip(lit, WORDS):
            self.assertAlmostEqual(start, word.start, delta=0.011, msg=word.text)

    def test_captions_do_not_overlap_and_stay_on_screen_in_order(self) -> None:
        events = dialogue('Caption')
        for (s1, e1, _), (s2, _, _) in zip(events, events[1:]):
            self.assertLessEqual(e1, s2 + 0.0101)
            self.assertLess(s1, e1)
        self.assertLessEqual(events[-1][1], DURATION + 0.01)

    def test_a_caption_does_not_hang_over_a_long_pause(self) -> None:
        events = dialogue('Caption')
        pause_start = WORDS[8].end
        shown_in_pause = [e for e in events if e[0] < WORDS[9].start - 0.5 and e[1] > pause_start + 0.5]
        self.assertEqual(shown_in_pause, [])

    def test_the_text_of_the_captions_is_the_text_spoken(self) -> None:
        said = []
        for _, _, text in dialogue('Caption'):
            plain = re.sub(r'\{[^}]*\}', '', text).split()
            said.append(plain)
        # each word appears once as the lit word
        lit = [ACCENT_WORD.search(t).group(1) for _, _, t in dialogue('Caption') if ACCENT_WORD.search(t)]  # type: ignore[union-attr]
        self.assertEqual(' '.join(lit), ' '.join(TEXT))


class ChunkTest(unittest.TestCase):
    def test_chunks_follow_the_engines_short_caption_limits(self) -> None:
        limits = formats.profile('short').captions
        chunks = captions.caption_chunks(WORDS)
        self.assertEqual([w for c in chunks for w in c], list(WORDS))
        for chunk in chunks:
            self.assertLessEqual(len(chunk), limits.max_words)
            self.assertLessEqual(len(' '.join(w.text for w in chunk)), max(limits.max_chars, max(len(w.text) for w in chunk)))

    def test_a_chunk_never_spans_a_pause(self) -> None:
        for chunk in captions.caption_chunks(WORDS):
            for a, b in zip(chunk, chunk[1:]):
                self.assertLess(b.start - a.end, captions.PAUSE_BREAK)

    def test_braces_and_backslashes_in_speech_cannot_inject_ass_tags(self) -> None:
        text = captions.build_ass('T', (Word('{\\an9}hi', 0.0, 0.3),), 2.0)
        self.assertNotIn('\\an9', text)


class LayoutTest(unittest.TestCase):
    def test_the_title_sits_below_the_top_margin_and_above_the_captions(self) -> None:
        self.assertGreaterEqual(captions.TITLE_TOP, captions.MARGIN_TOP)
        three_lines = captions.title_bottom(captions.TITLE_MAX_LINES)
        self.assertLess(three_lines, captions.CAPTION_CENTRE_Y - captions.CAPTION_HALF_HEIGHT)

    def test_the_captions_stay_above_the_bottom_margin(self) -> None:
        self.assertLess(captions.CAPTION_CENTRE_Y + captions.CAPTION_HALF_HEIGHT, captions.HEIGHT - captions.MARGIN_BOTTOM)

    def test_the_title_is_on_screen_for_the_whole_clip(self) -> None:
        (start, end, text), = dialogue('Title')
        self.assertEqual((start, end), (0.0, round(DURATION, 2)))
        self.assertIn('A title', text)

    def test_long_titles_wrap_to_balanced_lines(self) -> None:
        lines = captions.wrap_title('He built a million dollar company from his parents garage in six months')
        self.assertEqual(len(lines), 3)
        self.assertTrue(all(len(line) <= captions.TITLE_CHARS_PER_LINE + 6 for line in lines))
        self.assertEqual(' '.join(lines), 'He built a million dollar company from his parents garage in six months')

    def test_a_short_title_stays_on_one_line(self) -> None:
        self.assertEqual(captions.wrap_title('Wait for it'), ['Wait for it'])

    def test_a_title_that_cannot_fit_is_an_error(self) -> None:
        with self.assertRaises(MomentError):
            captions.wrap_title('x' * 80)
        with self.assertRaises(MomentError):
            captions.wrap_title('Supercalifragilisticexpialidocious ' * 2)


if __name__ == '__main__':
    unittest.main()
