"""Tests for clip's transcript reading: WebVTT with and without word times, the engine's `qc transcribe` output,
sentences and transcript.txt."""

import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from errors import SourceError  # noqa: E402
from transcript import Transcript, Word, capitalize_pronoun, load_transcript, parse_vtt, render_text, sentences, write_transcript  # noqa: E402

# YouTube's automatic captions: each cue repeats the previous line without timestamps and adds a tagged line.
ROLLING_VTT = '''WEBVTT
Kind: captions
Language: en

00:00:01.000 --> 00:00:03.500 align:start position:0%
 
so<00:00:01.200><c> today</c><00:00:01.600><c> we</c><00:00:01.800><c> talk</c><00:00:02.200><c> about</c><00:00:02.600><c> money</c>

00:00:03.500 --> 00:00:03.510 align:start position:0%
so today we talk about money
 

00:00:03.510 --> 00:00:06.000 align:start position:0%
so today we talk about money
and<00:00:03.900><c> why</c><00:00:04.300><c> it</c><00:00:04.500><c> matters</c><00:00:05.200><c> [Music]</c>
'''

CUE_VTT = '''WEBVTT

00:00:00.000 --> 00:00:04.000
Hello and welcome to the show.

00:00:04.000 --> 00:00:06.000
>> Thanks for having me.
'''


class VttTest(unittest.TestCase):
    def test_inline_timestamps_give_each_word_its_own_time(self) -> None:
        parsed = parse_vtt(ROLLING_VTT)
        self.assertTrue(parsed.word_level)
        self.assertEqual([w.text for w in parsed.words],
                         'so today we talk about money and why it matters'.split())
        start = {w.text: w.start for w in parsed.words}
        self.assertEqual(start['so'], 1.0)
        self.assertEqual(start['today'], 1.2)
        self.assertEqual(start['and'], 3.51)
        self.assertEqual(start['matters'], 4.5)

    def test_words_do_not_overlap_and_the_repeated_lines_add_nothing(self) -> None:
        words = parse_vtt(ROLLING_VTT).words
        for a, b in zip(words, words[1:]):
            self.assertLessEqual(a.end, b.start + 1e-9)
            self.assertGreater(a.end, a.start)
        self.assertEqual(len(words), 10)

    def test_the_pronoun_i_is_capitalized_in_lower_case_captions(self) -> None:
        vtt = ROLLING_VTT.replace('<00:00:04.300><c> it</c>', "<00:00:04.300><c> i'm</c>").replace('so<', 'i<')
        words = [w.text for w in parse_vtt(vtt).words]
        self.assertEqual((words[0], 'I\'m' in words, 'it' in words), ('I', True, False))
        self.assertEqual(capitalize_pronoun('image'), 'image')
        self.assertEqual(capitalize_pronoun("i'll"), "I'll")

    def test_sound_tags_are_dropped(self) -> None:
        self.assertNotIn('[Music]', ' '.join(w.text for w in parse_vtt(ROLLING_VTT).words))

    def test_cue_only_captions_are_spread_over_the_cue_and_reported_as_estimates(self) -> None:
        parsed = parse_vtt(CUE_VTT)
        self.assertFalse(parsed.word_level)
        words = parsed.words
        self.assertEqual([w.text for w in words], 'Hello and welcome to the show. Thanks for having me.'.split())
        self.assertEqual(words[0].start, 0.0)
        self.assertAlmostEqual(words[5].end, 4.0, places=2)
        self.assertAlmostEqual(words[6].start, 4.0, places=2)
        self.assertAlmostEqual(words[-1].end, 6.0, places=2)


class QcTranscriptTest(unittest.TestCase):
    def test_reads_the_output_of_qc_transcribe(self) -> None:
        qc_output = {'media': '/x/video.mp4', 'model': 'faster-whisper-small.en',
                     'words': [{'text': 'Hello,', 'start': 0.5, 'end': 0.9}, {'text': 'world.', 'start': 1.0, 'end': 1.4}]}
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / 'video.transcript.json'
            path.write_text(json.dumps(qc_output))
            t = load_transcript(path)
        self.assertEqual(t.media, '/x/video.mp4')
        self.assertEqual(t.source, 'faster-whisper-small.en')
        self.assertEqual(t.words, (Word('Hello,', 0.5, 0.9), Word('world.', 1.0, 1.4)))

    def test_a_file_that_is_not_a_transcript_is_a_clear_error(self) -> None:
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / 't.json'
            path.write_text('{"words": [{"text": "a"}]}')
            with self.assertRaises(SourceError) as ctx:
                load_transcript(path)
            self.assertIn('not a transcript', str(ctx.exception))
            with self.assertRaises(SourceError):
                load_transcript(Path(d) / 'missing.json')

    def test_round_trip(self) -> None:
        t = Transcript('/v.mp4', 'source captions', (Word('a', 0.0, 0.2), Word('b.', 0.3, 0.6)))
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / 'transcript.json'
            write_transcript(path, t, title='T', duration=12.5)
            self.assertEqual(load_transcript(path), t)
            self.assertEqual(json.loads(path.read_text())['title'], 'T')


class SentenceTest(unittest.TestCase):
    WORDS = (Word('Hello', 0.0, 0.3), Word('there.', 0.35, 0.8), Word('How', 1.0, 1.2), Word('are', 1.25, 1.4),
             Word('you', 1.45, 1.6), Word('well', 3.0, 3.3), Word('thanks', 3.35, 3.7))

    def test_sentences_end_at_punctuation_and_at_pauses(self) -> None:
        got = [(s.start, s.text) for s in sentences(self.WORDS)]
        self.assertEqual(got, [(0.0, 'Hello there.'), (1.0, 'How are you'), (3.0, 'well thanks')])

    def test_text_has_one_stamped_line_per_sentence(self) -> None:
        text = render_text(Transcript('/v.mp4', 's', self.WORDS), 'Title')
        lines = [ln for ln in text.splitlines() if not ln.startswith('#')]
        self.assertEqual(lines, ['[0.0] Hello there.', '[1.0] How are you', '[3.0] well thanks'])
        self.assertTrue(text.startswith('# Title'))

    def test_a_long_run_without_punctuation_is_cut(self) -> None:
        words = tuple(Word(f'w{i}', i * 0.3, i * 0.3 + 0.2) for i in range(75))
        self.assertEqual([len(s.text.split()) for s in sentences(words)], [30, 30, 15])


if __name__ == '__main__':
    unittest.main()
