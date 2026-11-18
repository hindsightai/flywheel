"""Tests for moments.json: parsing, range validation, the 10 to 60 s limit, snapping to whole words, reordering."""

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from collections.abc import Sequence  # noqa: E402

from errors import MomentError  # noqa: E402
from moments import LEAD, TAIL, Plan, Span, make_plan, parse_moments, parse_time  # noqa: E402
from transcript import Word  # noqa: E402

# 100 s of speech: a word every 0.5 s, 0.4 s long, so 0.1 s gaps
WORDS = tuple(Word(f'w{i}', round(i * 0.5, 3), round(i * 0.5 + 0.4, 3)) for i in range(200))
SOURCE_SECONDS = 100.0


def moment(**kw: object) -> list[dict[str, object]]:
    return [{'start': 10, 'end': 25, 'title': 'A hook', **kw}]


def plan(raw: Sequence[object], min_s: float = 10, max_s: float = 60) -> Plan:
    return make_plan(parse_moments(raw)[0], WORDS, SOURCE_SECONDS, min_s, max_s)


class ParseTest(unittest.TestCase):
    def test_times(self) -> None:
        self.assertEqual(parse_time(83.4, 't'), 83.4)
        self.assertEqual(parse_time('83.4', 't'), 83.4)
        self.assertEqual(parse_time('1:23.4', 't'), 83.4)
        self.assertEqual(parse_time('1:02:03', 't'), 3723)
        self.assertEqual(parse_time('12s', 't'), 12)
        for bad in ('soon', '1:2:3:4', True, None, [1]):
            with self.assertRaises(MomentError):
                parse_time(bad, 't')

    def test_a_moment_needs_a_title_and_a_forward_range(self) -> None:
        for raw, message in (([{'start': 1, 'end': 20}], 'title'),
                             ([{'start': 20, 'end': 10, 'title': 'x'}], 'after the start'),
                             ([{'start': -1, 'end': 10, 'title': 'x'}], 'at least 0'),
                             ([{'end': 10, 'title': 'x'}], 'start'),
                             ([], 'no moments'), ([{'start': 1, 'end': 20, 'title': 'x' * 80}], 'characters')):
            with self.assertRaises(MomentError) as ctx:
                parse_moments(raw)
            self.assertIn(message, str(ctx.exception))

    def test_an_object_with_a_moments_list_is_accepted(self) -> None:
        self.assertEqual(len(parse_moments({'moments': moment()})), 1)

    def test_options(self) -> None:
        m = parse_moments(moment(reframe='crop', crop_x=0.25))[0]
        self.assertEqual((m.reframe, m.crop_x), ('crop', 0.25))
        for extra in ({'reframe': 'zoom'}, {'crop_x': 1.5}):
            with self.assertRaises(MomentError):
                parse_moments(moment(**extra))

    def test_order_must_stay_inside_the_moment_and_not_overlap(self) -> None:
        with self.assertRaises(MomentError) as ctx:
            parse_moments(moment(order=[[10, 15], [24, 30]]))
        self.assertIn('outside the moment', str(ctx.exception))
        with self.assertRaises(MomentError) as ctx:
            parse_moments(moment(order=[[10, 18], [15, 25]]))
        self.assertIn('overlapping', str(ctx.exception))


class RangeTest(unittest.TestCase):
    def test_a_range_outside_the_source_fails_and_says_by_how_much(self) -> None:
        with self.assertRaises(MomentError) as ctx:
            plan([{'start': 90, 'end': 110, 'title': 'x'}])
        self.assertIn('outside the source', str(ctx.exception))
        self.assertIn('100.0 s long', str(ctx.exception))

    def test_ten_to_sixty_seconds(self) -> None:
        plan([{'start': 10, 'end': 25, 'title': 'x'}])
        plan([{'start': 10, 'end': 70, 'title': 'x'}], max_s=62)
        with self.assertRaises(MomentError) as ctx:
            plan([{'start': 10, 'end': 16, 'title': 'x'}])
        self.assertIn('10 to 60 s', str(ctx.exception))
        with self.assertRaises(MomentError):
            plan([{'start': 10, 'end': 75, 'title': 'x'}])

    def test_the_limits_can_be_changed(self) -> None:
        plan([{'start': 10, 'end': 16, 'title': 'x'}], min_s=5)
        plan([{'start': 10, 'end': 75, 'title': 'x'}], max_s=90)
        with self.assertRaises(MomentError):
            plan([{'start': 10, 'end': 26, 'title': 'x'}], max_s=14)

    def test_silence_is_an_error(self) -> None:
        with self.assertRaises(MomentError) as ctx:
            make_plan(parse_moments([{'start': 150, 'end': 170, 'title': 'x'}])[0], WORDS, 200.0, 10, 60)
        self.assertIn('no speech', str(ctx.exception))


class SnapTest(unittest.TestCase):
    def test_a_range_never_starts_or_ends_inside_a_word(self) -> None:
        # 10.25 is inside w20 (10.0-10.4), past its middle; 24.7 is inside w49 (24.5-24.9), at its middle
        p = plan([{'start': 10.25, 'end': 24.7, 'title': 'x'}])
        cut = p.parts[0].source
        words = {w.text: w for w in WORDS}
        self.assertLess(cut.start, words['w21'].start)
        self.assertLessEqual(cut.start, words['w21'].start - 0.05 + 1e-9)
        self.assertGreaterEqual(cut.end, words['w49'].end)
        self.assertEqual([w.text for w in p.words][0], 'w21')
        for w in WORDS:
            if w.start < cut.start < w.end or w.start < cut.end < w.end:
                self.fail(f'the cut {cut} falls inside {w}')

    def test_ending_where_the_next_sentence_starts_stops_before_it(self) -> None:
        p = plan([{'start': 10.0, 'end': 25.0, 'title': 'x'}])  # w50 starts at 25.0
        self.assertEqual(p.words[-1].text, 'w49')
        self.assertLess(p.parts[0].source.end, 25.0)

    def test_room_around_the_words_is_at_most_lead_and_tail(self) -> None:
        cut = plan([{'start': 10.0, 'end': 25.0, 'title': 'x'}]).parts[0].source
        self.assertLessEqual(10.0 - cut.start, LEAD + 1e-9)
        self.assertLessEqual(cut.end - 24.9, TAIL + 1e-9)

    def test_word_times_are_relative_to_the_clip(self) -> None:
        p = plan([{'start': 10.0, 'end': 25.0, 'title': 'x'}])
        first = p.words[0]
        self.assertAlmostEqual(first.start, 10.0 - p.parts[0].source.start, places=3)
        self.assertLessEqual(p.words[-1].end, p.duration + 1e-6)


class ReorderTest(unittest.TestCase):
    RAW = [{'start': 10, 'end': 40, 'title': 'x', 'order': [[30, 38], [10, 16], [20, 26]]}]

    def test_parts_play_in_the_given_order(self) -> None:
        p = plan(self.RAW)
        self.assertEqual([round(x.source.start) for x in p.parts], [30, 10, 20])

    def test_the_clip_timeline_is_continuous_and_words_follow_their_part(self) -> None:
        p = plan(self.RAW)
        offset = 0.0
        for part in p.parts:
            self.assertAlmostEqual(part.offset, offset, places=6)
            offset += part.source.length
            for w in part.words:
                self.assertGreaterEqual(w.start, part.offset - 1e-6)
                self.assertLessEqual(w.end, part.offset + part.source.length + 1e-6)
        self.assertAlmostEqual(p.duration, offset, places=6)
        # the first words of the clip are the first words of the first range (w60 onward), not of the earliest
        self.assertEqual(p.words[0].text, 'w60')
        starts = [w.start for w in p.words]
        self.assertEqual(starts, sorted(starts))

    def test_the_limit_counts_the_joined_length(self) -> None:
        with self.assertRaises(MomentError):
            plan([{'start': 10, 'end': 40, 'title': 'x', 'order': [[10, 13], [20, 23]]}])


class SpanTest(unittest.TestCase):
    def test_length(self) -> None:
        self.assertEqual(Span(1, 3.5).length, 2.5)


if __name__ == '__main__':
    unittest.main()
