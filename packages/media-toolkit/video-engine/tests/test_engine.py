"""Tests for the engine's narration alignment, captions, narration rules, sound effects, score and music styles.

Run: python3 -m unittest discover -s video-engine/tests
Needs ffmpeg on PATH; the score and music style tests run only where numpy is installed.
"""

import base64
import contextlib
import email.message
import http.server
import importlib.util
import io
import json
import os
import re
import subprocess
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.parse
import urllib.request
import wave
from pathlib import Path
from typing import IO, ClassVar
from unittest import mock

ENGINE = Path(__file__).resolve().parents[1] / 'engine'
sys.path.insert(0, str(ENGINE))
sys.path.insert(0, str(ENGINE / 'sfx'))

import align  # noqa: E402
import formats  # noqa: E402
import voice  # noqa: E402
import mix  # noqa: E402
from index import LibrarySound  # noqa: E402
from schema import AlignResult, CaptionWord, HeardWord  # noqa: E402


class AlignTest(unittest.TestCase):
    def test_numbers_match_spoken_words(self) -> None:
        text = 'The club hits 23 times.'
        heard: list[HeardWord] = [{'w': w, 'start': i * 0.3, 'end': i * 0.3 + 0.25} for i, w in
                 enumerate(['the', 'club', 'hits', 'twenty', 'three', 'times'])]
        words, matched, total, extra = align.align(text, heard)
        self.assertEqual((matched, total, extra), (5, 5, []))
        n23 = words[3]
        self.assertEqual(n23['w'], '23')
        self.assertAlmostEqual(n23['start'], 0.9)
        self.assertAlmostEqual(n23['end'], 1.45)  # spans "twenty" and "three"

    def test_missed_word_is_interpolated_between_neighbours(self) -> None:
        text = 'a saddle spring'
        heard: list[HeardWord] = [{'w': 'a', 'start': 0.0, 'end': 0.1}, {'w': 'spring', 'start': 1.0, 'end': 1.4}]
        words, matched, _, _ = align.align(text, heard)
        self.assertEqual(matched, 2)
        self.assertGreaterEqual(words[1]['start'], 0.1)
        self.assertLessEqual(words[1]['end'], 1.0)

    def test_offsets_point_into_the_text(self) -> None:
        text = "You'd think that"
        heard: list[HeardWord] = [{'w': w, 'start': 0, 'end': 0} for w in ["you'd", 'think', 'that']]
        words, _, _, _ = align.align(text, heard)
        for w in words:
            self.assertEqual(text[w['offset']:w['offset'] + len(w['w'])], w['w'])

    def test_words_added_after_the_script_are_reported(self) -> None:
        text = 'stay away from'
        heard: list[HeardWord] = [{'w': w, 'start': i * 0.3, 'end': i * 0.3 + 0.25} for i, w in enumerate(['stay', 'away', 'from', 'mantises.'])]
        _, matched, _, extra = align.align(text, heard)
        self.assertEqual(matched, 3)
        self.assertEqual([e['w'] for e in extra], ['mantises.'])

    def test_misheard_last_word_is_not_cut_as_extra(self) -> None:
        # "Kokoro" heard as "cocoa row": the last script word was not matched, so nothing after it counts as added.
        heard: list[HeardWord] = [{'w': w, 'start': i * 0.3, 'end': i * 0.3 + 0.25} for i, w in enumerate(['say', 'hi', 'to', 'cocoa', 'row'])]
        _, _, _, extra = align.align('say hi to Kokoro', heard)
        self.assertEqual(extra, [])

    def test_cut_lands_on_the_quietest_frame_before_the_extra_word(self) -> None:
        levels = [-15.0] * 100
        levels[47] = -45.0  # the gap between "from" and the added word
        self.assertAlmostEqual(align.cut_before(levels, 0.5), 0.47)


class ShortCaptionTest(unittest.TestCase):
    def words(self, text: str) -> list[CaptionWord]:
        return [{'w': w, 'start': i, 'end': i + 0.5} for i, w in enumerate(text.split())]

    def test_chunks_are_one_to_three_words_and_break_after_punctuation(self) -> None:
        chunks = voice.short_chunks(self.words('So it cheats. There is a spring inside its arm.'))
        texts = [' '.join(w['w'] for w in c) for c in chunks]
        self.assertIn('So it cheats.', texts)
        self.assertTrue(all(1 <= len(c) <= 3 for c in chunks))

    def test_no_single_word_left_after_three(self) -> None:
        chunks = voice.short_chunks(self.words('one two three four'))
        self.assertEqual([len(c) for c in chunks], [2, 2])


class SfxPlacementTest(unittest.TestCase):
    POPS: ClassVar[list[LibrarySound]] = [
        {'group': 'synth/pop', 'file': f'synth/pop_0{i}.wav', 'anchor': 0.0, 'rms100_db': -20.0, 'peak_db': -1.0,
         'duration': 0.12} for i in range(3)
    ]
    INDEX: ClassVar[list[LibrarySound]] = POPS + [
        {'group': 'synth/click', 'file': 'synth/click.wav', 'anchor': 0.0, 'rms100_db': -40.0, 'peak_db': -1.0,
         'duration': 0.01},
        {'group': 'synth/whoosh', 'file': 'synth/whoosh.wav', 'anchor': 0.5, 'rms100_db': -20.0, 'peak_db': -3.0,
         'duration': 0.9},
        {'group': 'synth/bed', 'file': 'synth/bed.wav', 'anchor': 0.0, 'rms100_db': -20.0, 'peak_db': -3.0,
         'duration': 8.0},
    ]
    PALETTE: ClassVar[dict[str, mix.PaletteSpec]] = {
        'pop': {'layers': ['synth/pop'], 'pitch_jitter': 0}, 'click': {'layers': ['synth/click']},
        'whoosh': {'layers': ['synth/whoosh'], 'pitch_jitter': 0},
        'bed': {'layers': ['synth/bed'], 'loop': True, 'level': 'bed'}}

    def place(self, events: list[mix.SfxEvent],
              words: tuple[mix.SpeechSpan, ...] | list[mix.SpeechSpan] = ()) -> tuple[list[mix.PlacedSound], list[str]]:
        return mix.place(events, self.PALETTE, self.INDEX, list(words), 30.0)

    def test_round_robin_never_repeats_a_file_back_to_back(self) -> None:
        placed, _ = self.place([{'name': 'pop', 'time': t} for t in (1, 2, 3, 4)])
        files = [p['file'] for p in placed]
        self.assertTrue(all(a != b for a, b in zip(files, files[1:])))

    def test_anchor_lands_on_the_cue(self) -> None:
        placed, _ = self.place([{'name': 'whoosh', 'time': 5.0}])
        self.assertAlmostEqual(placed[0]['start'], 4.5, places=2)

    def test_quieter_under_speech(self) -> None:
        alone, _ = self.place([{'name': 'pop', 'time': 5.0, 'level': 'normal'}])
        spoken, _ = self.place([{'name': 'pop', 'time': 5.0, 'level': 'normal'}], [{'start': 4.9, 'end': 5.6}])
        self.assertTrue(spoken[0]['under_speech'])
        self.assertAlmostEqual(alone[0]['gain_db'] - spoken[0]['gain_db'], 3.0, delta=0.11)

    def test_short_clicks_are_capped_by_their_peak(self) -> None:
        placed, _ = self.place([{'name': 'click', 'time': 1.0, 'level': 'accent'}])
        self.assertLessEqual(placed[0]['gain_db'] + self.INDEX[3]['peak_db'], mix.PEAK_CEILING_DB + 1e-6)

    def test_beds_loop_to_until_and_unknown_names_warn(self) -> None:
        placed, warnings = self.place([{'name': 'bed', 'time': 0, 'until': 20}, {'name': 'nope', 'time': 1}])
        self.assertEqual(placed[0]['until'], 20)
        self.assertTrue(any('nope' in w for w in warnings))


def write_project(folder: Path, script: str) -> Path:
    folder.mkdir(parents=True, exist_ok=True)
    (folder / 'script.py').write_text(script)
    (folder / 'scenes.js').write_text('')
    return folder


def run_voice(project: Path, env: dict[str, str] | None = None, *flags: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run([sys.executable, str(ENGINE / 'voice.py'), str(project), *flags], capture_output=True,
                          text=True, env={**os.environ, 'CHANNEL_FILE': '', **(env or {})})


class UploadCaptionTest(unittest.TestCase):
    def test_upload_captions_keep_the_written_form(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            project = write_project(Path(tmp) / 'p', "NAME = 'p'\nSPOKEN = {'Resume': 'rezoom'}\n"
                                    "SCENES = [{'id': 's', 'lines': [('l1', 'Press Resume to go on.')]}]\n")
            res = run_voice(project, None, '--no-voice')
            self.assertEqual(res.returncode, 0, res.stderr)
            srt = (project / 'build' / 'captions-upload.srt').read_text()
            self.assertIn('Press Resume to go on.', srt)
            self.assertNotIn('rezoom', srt)

    def test_a_long_sentence_splits_at_commas_into_cues_of_six_seconds_or_less(self) -> None:
        text = ('In June, nineteen twelve, in Villisca, a small railroad town in Iowa, eight people were killed in '
                'one house, in one night.')
        words: list[voice.Word] = []
        for i, w in enumerate(text.split()):
            words.append({'line': 'l1', 'w': w, 'start': round(1.2 + i * 0.45, 3), 'end': round(1.2 + i * 0.45 + 0.35, 3)})
        parts = voice.split_cue(words, 42)
        self.assertGreater(len(parts), 1)
        for part in parts:
            self.assertLessEqual(part[-1]['end'] - part[0]['start'], voice.MAX_CUE_SECONDS)
            self.assertGreater(len(part), 1)
        self.assertEqual([w for part in parts for w in part], words)
        self.assertTrue(all(part[-1]['w'].endswith((',', '.')) for part in parts))
        with tempfile.TemporaryDirectory() as tmp:
            srt = Path(tmp) / 'up.srt'
            line: voice.TimelineLine = {'id': 'l1', 'scene': 's', 'text': text, 'start': 1.2, 'end': words[-1]['end']}
            voice.write_upload_srt(srt, [line], words, 30.0)
            starts = re.findall(r'(\d\d):(\d\d):(\d\d),(\d{3}) -->', srt.read_text())
            cue_starts = [int(m) * 60 + int(s) + int(ms) / 1000 for _, m, s, ms in starts]
            self.assertEqual(cue_starts, [part[0]['start'] for part in parts])

    def test_without_a_comma_the_break_does_not_split_a_phrase(self) -> None:
        text = 'Toward eight she felt conscious of a terrible stillness around the Moore home and the yard and the barn.'
        words: list[voice.Word] = [{'line': 'l', 'w': w, 'start': round(i * 0.4, 2), 'end': round(i * 0.4 + 0.3, 2)}
                                   for i, w in enumerate(text.split())]
        parts = voice.split_cue(words, 42)
        for part, after in zip(parts, parts[1:]):
            self.assertFalse(voice.phrases.opens_phrase(part[-1]['w'], after[0]['w']), part[-1]['w'])
        tight: list[voice.Word] = [{'line': 'l', 'w': w, 'start': round(i * 0.3, 2), 'end': round(i * 0.3 + 0.2, 2)}
                                   for i, w in enumerate("Toward eight o'clock, she felt conscious of a terrible "
                                                         "stillness around the Moore home.".split())]
        tight_parts = voice.split_cue(tight, 42)
        for part, after in zip(tight_parts, tight_parts[1:]):
            self.assertFalse(voice.phrases.opens_phrase(part[-1]['w'], after[0]['w']), part[-1]['w'])
        self.assertTrue(' '.join(w['w'] for w in tight_parts[-1]).endswith('around the Moore home.'))

    def test_captions_keep_never_breaks_inside_a_kept_phrase(self) -> None:
        # Dyatlov draft 7: "an expedition has found a small | slab avalanche less than three | kilometres"
        text = 'But since then, an expedition has found a small slab avalanche less than three kilometres from the tent site.'
        words: list[voice.Word] = [{'line': 'l', 'w': w, 'start': round(i * 0.3, 2), 'end': round(i * 0.3 + 0.25, 2)}
                                   for i, w in enumerate(text.split())]
        try:
            voice.phrases.keep_together(['a small slab avalanche'])
            cues = [' '.join(w['w'] for w in part) for part in voice.split_cue(words, 42)]
            for cue in cues:
                self.assertFalse(cue.endswith(('small', 'slab')), cues)
            wrapped = voice.phrases.wrap_two_lines('an expedition has found a small slab avalanche nearby', 42)
            self.assertNotIn('small\n', wrapped)
            self.assertNotIn('slab\n', wrapped)
            self.assertIn('slab\u00a0avalanche', voice.phrases.glue('a small slab avalanche'))
        finally:
            voice.phrases.keep_together([])
        self.assertNotIn('\u00a0', voice.phrases.glue('small slab avalanche'))
        self.assertTrue(voice.phrases.splits_number('twenty-five', 'to'))  # Dyatlov: "twenty-five | to thirty below"

    def test_breaks_are_chosen_together_no_short_tail_and_no_name_split_from_its_age(self) -> None:
        # Villisca rework, preview 2: greedy breaks left "the night." alone and split "Katherine, | ten"
        def timed(text: str, step: float) -> list[voice.Word]:
            return [{'line': 'l', 'w': w, 'start': round(i * step, 2), 'end': round(i * step + step * 0.8, 2)}
                    for i, w in enumerate(text.split())]
        night = timed('They were there because, as their older sister testified, Joe had telephoned about six that '
                      'Sunday evening to ask if the girls could stay the night.', 0.33)
        parts = voice.split_cue(night, 42)
        self.assertTrue(all(len(p) > 2 for p in parts), [' '.join(w['w'] for w in p) for p in parts])
        self.assertEqual([w for p in parts for w in p], night)
        kids = timed('At the top were Joe Moore, forty-three, who sold farm machinery, and his wife, Sarah, thirty-nine, '
                     'and below them their four children: Herman, eleven, Katherine, ten, Boyd, seven, and Paul, five.',
                     0.45)
        for part, after in zip(voice.split_cue(kids, 42), voice.split_cue(kids, 42)[1:]):
            self.assertNotIn(after[0]['w'].strip(',.'), ('ten', 'eleven', 'seven', 'five', 'forty-three', 'thirty-nine'))


class LineEdgeTest(unittest.TestCase):
    """A line's cut starts at the pause before its first word, not at the short closure inside that word."""

    def test_the_closure_inside_a_word_is_not_the_pause_before_it(self) -> None:
        # 10 ms frames: speech to 1.0 s, a pause to 1.6 s, "Doc" to 1.72 s, a 60 ms closure, "tors" from 1.78 s
        levels = [-20.0] * 100 + [-65.0] * 60 + [-18.0] * 12 + [-60.0] * 6 + [-19.0] * 40
        late_start = 1.9  # the aligner put the word's start inside "tors"
        edge = voice.line_edge(levels, -50.0, late_start, -1, 1.2)
        self.assertLess(edge, 1.62)
        self.assertGreater(edge, 1.4)

    def test_without_a_long_pause_a_short_quiet_still_counts(self) -> None:
        levels = [-20.0] * 100 + [-65.0] * 5 + [-20.0] * 50
        self.assertAlmostEqual(voice.line_edge(levels, -50.0, 1.3, -1, 0.5), 1.04, places=2)


class SnapEdgesTest(unittest.TestCase):
    def test_a_late_first_word_moves_back_to_the_sound(self) -> None:
        spoken = 'Doctors and'
        chars = {i: (0.5, 0.6) for i in range(len(spoken))}  # every character put at 0.5 s: no length for "Doctors"
        levels = [-70.0] * 10 + [-20.0] * 60 + [-70.0] * 10  # the clip (lo 0) sounds from 0.1 to 0.7 s
        voice.snap_edges(chars, spoken, levels, -50.0, 0.0, 0.8)
        self.assertAlmostEqual(chars[0][0], 0.1)
        self.assertAlmostEqual(chars[len(spoken) - 1][1], 0.7)

    def test_a_breath_before_the_line_is_not_its_first_word(self) -> None:
        spoken = 'On Wednesday'
        chars = {i: (0.2, 1.3) if i < 2 else (1.3, 1.6) for i in range(len(spoken))}  # aligned on the breath
        levels = [-70.0] * 10 + [-45.0] * 100 + [-20.0] * 60  # a breath 0.1 to 1.1 s at 5 dB over the floor, then speech
        voice.snap_edges(chars, spoken, levels, -50.0, 0.0, 1.7)
        self.assertAlmostEqual(chars[0][0], 1.1)

    def test_times_close_to_the_sound_stay(self) -> None:
        spoken = 'Every bed.'
        chars = {i: (0.15 + 0.05 * i, 0.2 + 0.05 * i) for i in range(len(spoken))}
        levels = [-70.0] * 10 + [-20.0] * 60 + [-70.0] * 10
        before = dict(chars)
        voice.snap_edges(chars, spoken, levels, -50.0, 0.0, 0.8)
        self.assertEqual(chars, before)


class ScrapTest(unittest.TestCase):
    """A burst of the neighbouring line left at a clip's edge is cut away, and never taken for the first word."""
    # 10 ms frames, floor -50: Villisca 6:16 (MEDAA-436), a 0.1 s burst, a second of breath, then "At five ..."
    LEVELS = [-70.0] * 10 + [-20.0] * 10 + [-60.0] * 100 + [-18.0] * 80 + [-70.0] * 10

    def test_a_scrap_before_the_first_word_is_cut_away(self) -> None:
        lo, hi = voice.drop_scraps(self.LEVELS, -50.0, 0.0, 2.1, 'At five nineteen', 1.2, 2.0)
        self.assertGreaterEqual(lo, 0.2)
        self.assertLess(lo, 1.2)
        self.assertEqual(hi, 2.1)

    def test_the_aligner_s_word_on_the_scrap_does_not_keep_it(self) -> None:
        lo, _ = voice.drop_scraps(self.LEVELS, -50.0, 0.0, 2.1, 'At five nineteen', 0.1, 2.0)  # "At" put on it
        self.assertGreaterEqual(lo, 0.2)

    def test_a_short_word_before_a_pause_stays(self) -> None:
        lo, _ = voice.drop_scraps(self.LEVELS, -50.0, 0.0, 2.1, 'So, five nineteen', 0.1, 2.0)
        self.assertEqual(lo, 0.0)

    def test_a_breath_is_not_a_scrap(self) -> None:
        levels = [-70.0] * 10 + [-36.0] * 10 + [-60.0] * 100 + [-18.0] * 80  # the burst only 14 dB over the floor
        self.assertEqual(voice.drop_scraps(levels, -50.0, 0.0, 2.0, 'On Wednesday', 1.2, 2.0), (0.0, 2.0))

    def test_the_first_word_snap_skips_the_scrap(self) -> None:
        spoken = 'At five'
        chars = {i: (0.1, 1.3) if i < 2 else (1.3, 1.9) for i in range(len(spoken))}  # "At" aligned on the scrap
        voice.snap_edges(chars, spoken, self.LEVELS, -50.0, 0.0, 2.1)
        self.assertAlmostEqual(chars[0][0], 1.2)


class InitialsCueTest(unittest.TestCase):
    def test_an_initial_does_not_end_a_cue(self) -> None:
        text = 'F. F. Jones, for state senator.'
        words: list[voice.Word] = [{'line': 'l', 'w': w, 'start': i * 0.4, 'end': i * 0.4 + 0.3}
                                   for i, w in enumerate(text.split())]
        line: voice.TimelineLine = {'id': 'l', 'scene': 's', 'text': text, 'start': 0.0, 'end': 2.3}
        with tempfile.TemporaryDirectory() as tmp:
            srt = Path(tmp) / 'up.srt'
            voice.write_upload_srt(srt, [line], words, 10.0)
            self.assertEqual(srt.read_text().count('-->'), 1)
            self.assertIn('F. F. Jones, for state senator.', srt.read_text())


class BriefCueTest(unittest.TestCase):
    def test_a_brief_sentence_joins_the_next(self) -> None:
        text = 'It was locked. So she telephoned his brother, who let himself in.'
        words: list[voice.Word] = []
        t = 0.0
        for w in text.split():
            words.append({'line': 'l', 'w': w, 'start': round(t, 2), 'end': round(t + 0.2, 2)})
            t += 0.25 + (0.5 if w.endswith('.') else 0)
        line: voice.TimelineLine = {'id': 'l', 'scene': 's', 'text': text, 'start': 0.0, 'end': t}
        with tempfile.TemporaryDirectory() as tmp:
            srt = Path(tmp) / 'up.srt'
            voice.write_upload_srt(srt, [line], words, 20.0)
            self.assertEqual(srt.read_text().count('-->'), 1)


class FastCueTest(unittest.TestCase):
    def test_a_fast_cue_stays_on_into_the_pause_after_it(self) -> None:
        # two sentences read fast (0.035 s a character, about 27 characters a second) with a 1.2 s pause between them
        text = 'They worked with researchers at Harvard. Then they wrote it up for a journal.'
        words: list[voice.Word] = []
        t = 0.0
        for w in text.split():
            words.append({'line': 'l', 'w': w, 'start': round(t, 2), 'end': round(t + len(w) * 0.035, 2)})
            t += len(w) * 0.035 + 0.02 + (1.2 if w.endswith('.') else 0)
        line: voice.TimelineLine = {'id': 'l', 'scene': 's', 'text': text, 'start': 0.0, 'end': t}
        with tempfile.TemporaryDirectory() as tmp:
            srt = Path(tmp) / 'up.srt'
            voice.write_upload_srt(srt, [line], words, 20.0)
            cues = [b.split('\n') for b in srt.read_text().strip().split('\n\n')]
        def secs(s: str) -> float:
            h, m, rest = s.split(':')
            return int(h) * 3600 + int(m) * 60 + float(rest.replace(',', '.'))
        first = cues[0]
        a, b = (secs(x) for x in first[1].split(' --> '))
        self.assertEqual(first[2], 'They worked with researchers at Harvard.')
        self.assertLessEqual(len(first[2]) / (b - a), voice.MAX_CUE_CPS + 0.05)  # had its reading time
        self.assertLessEqual(b, secs(cues[1][1].split(' --> ')[0]) - 0.05)  # and still ends before the next


class SpeakerVoicesTest(unittest.TestCase):
    """VOICES: a line's 'speaker' is read in its own Gemini voice; NARRATION 'context' reads each narrator take with
    the narrator's neighbouring lines, which are cut away again."""
    SCRIPT = ("NAME = 'p'\n"
              "NARRATION = {'engine': 'gemini', 'voice': 'Algenib', 'context': True}\n"
              "VOICES = {'clerk': {'voice': 'Charon', 'style': 'A clerk.', 'filter': 'highpass=f=200'}}\n"
              "SCENES = [{'id': 'a', 'lines': [('n1', 'The jury came back.'), ('n2', 'It read this.')]},\n"
              "          {'id': 'b', 'lines': [('k1', 'Persons unknown.', {'speaker': 'clerk'}),\n"
              "                                ('n3', 'That is where it stops.')]}]\n")

    def fake_take(self, text: str, cache: Path, tts: object, cfg: voice.ExternalSettings | None, *rest: object
                  ) -> tuple[voice.TakeMeta, Path]:
        self.requests.append((text, cfg))
        wav = cache / f'take{len(self.requests)}.wav'
        per = 0.06  # seconds a character
        subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'lavfi', '-i', f'sine=f=220:d={len(text) * per + 0.2}',
                        '-ar', '48000', '-ac', '1', str(wav)], check=True)
        starts = [0.1 + i * per for i in range(len(text))]
        meta: voice.TakeMeta = {'text': text, 'alignment': {
            'characters': list(text), 'character_start_times_seconds': starts,
            'character_end_times_seconds': [s + per for s in starts]}}
        return meta, wav

    def test_speaker_lines_get_their_voice_and_narrator_takes_carry_context(self) -> None:
        self.requests: list[tuple[str, voice.ExternalSettings | None]] = []
        with tempfile.TemporaryDirectory() as tmp:
            project = write_project(Path(tmp) / 'p', self.SCRIPT)
            with (mock.patch.object(voice, 'request_take', self.fake_take), mock.patch.object(voice, 'BACKEND', 'tts'),
                  mock.patch.object(sys, 'argv', ['voice.py', str(project)]), contextlib.redirect_stdout(io.StringIO())):
                voice.main()
            texts = [t for t, _ in self.requests]
            self.assertEqual(texts, ['The jury came back. It read this. That is where it stops.',
                                     'Persons unknown.',
                                     'It read this. That is where it stops.'])
            cfgs = [c for _, c in self.requests]
            assert cfgs[0] is not None and cfgs[1] is not None and cfgs[1]['engine'] == 'gemini'
            self.assertEqual(cfgs[0]['voice'], 'Algenib')
            self.assertEqual(cfgs[1]['voice'], 'Charon')
            self.assertEqual(cfgs[1].get('filter'), 'highpass=f=200')
            self.assertEqual(cfgs[0].get('level'), voice.TAKE_LEVEL)
            self.assertEqual(cfgs[1].get('level'), voice.TAKE_LEVEL)
            timeline = json.loads((project / 'build' / 'timeline.json').read_text())
            self.assertEqual([w['w'] for w in timeline['words']],
                             'The jury came back. It read this. Persons unknown. That is where it stops.'.split())
            self.assertEqual([ln['id'] for ln in timeline['lines']], ['n1', 'n2', 'k1', 'n3'])

    def test_an_unknown_speaker_stops_the_build(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            project = write_project(Path(tmp) / 'p', self.SCRIPT.replace("'speaker': 'clerk'", "'speaker': 'judge'"))
            res = run_voice(project, None, '--no-voice')
            self.assertNotEqual(res.returncode, 0)
            self.assertIn("'judge' is not in VOICES", res.stderr)


def scene(scene_id: str, *lines: tuple[str, float], lead: float = 0.04, tail: float = 0.04) -> voice.Scene:
    """A script scene; each line is (id, pause after it)."""
    return voice.Scene(id=scene_id, visual='v', chapter=None, lines=[voice.ScriptLine(i, i, p) for i, p in lines],
                       hold=3.0, lead=lead, tail=tail)


# Every clip: 0.1 s of breath, words until 1.5 s, then 0.15 s of room tone.
SPAN = voice.ClipSpan(first=0.1, last=1.5, seconds=1.65)


def word_gaps(placement: voice.Placement, *pairs: tuple[str, str]) -> list[float]:
    """Silence between the last word of line a and the first word of line b, for each pair."""
    return [round(placement.lines[b] + SPAN.first - (placement.lines[a] + SPAN.last), 3) for a, b in pairs]


class BeatPauseTest(unittest.TestCase):
    SCENES = [scene('b1', ('hook', 0.0), ('l1b', 0.06)), scene('b2', ('l2', 0.0)),
              scene('b3', ('l3', 0.0), lead=0.6, tail=0.3)]
    SPANS = {k: SPAN for k in ('hook', 'l1b', 'l2', 'l3')}

    def test_short_beats_get_at_least_the_beat_pause_on_the_word_times(self) -> None:
        placed = voice.lay_out(self.SCENES, self.SPANS, voice.Pauses(beat=0.5, hook=None))
        # b1 to b2 had 0.15 + 0.04 + 0.04 + 0.1 = 0.33 s; b2 to b3 already had 0.15 + 0.04 + 0.6 + 0.1 = 0.89 s
        self.assertEqual(word_gaps(placed, ('l1b', 'l2'), ('l2', 'l3')), [0.5, 0.89])
        # the extra silence goes on the end of the earlier scene, so the next scene keeps its lead before its words
        b1_end, b2_start = placed.scenes[0][1], placed.scenes[1][0]
        self.assertEqual(b1_end, b2_start)
        self.assertAlmostEqual(placed.lines['l2'] - b2_start, 0.04)

    def test_the_hook_line_gets_its_pause_inside_its_scene(self) -> None:
        placed = voice.lay_out(self.SCENES, self.SPANS, voice.Pauses(beat=None, hook=0.3))
        self.assertEqual(word_gaps(placed, ('hook', 'l1b'), ('l1b', 'l2')), [0.3, 0.33])

    def test_off_keeps_the_script_timing(self) -> None:
        plain = voice.lay_out(self.SCENES, self.SPANS, voice.Pauses(beat=None, hook=None))
        self.assertEqual(word_gaps(plain, ('hook', 'l1b'), ('l1b', 'l2'), ('l2', 'l3')), [0.25, 0.33, 0.89])
        self.assertAlmostEqual(plain.duration, 0.04 + 1.65 + 1.65 + 0.04 + 0.04 + 1.65 + 0.04 + 0.6 + 1.65 + 0.3)

    def test_a_scene_without_lines_counts_toward_the_gap(self) -> None:
        scenes = [scene('b1', ('hook', 0.0)), voice.Scene('card', 'card', None, [], 0.2, 0.0, 0.0),
                  scene('b2', ('l2', 0.0))]
        placed = voice.lay_out(scenes, {'hook': SPAN, 'l2': SPAN}, voice.Pauses(beat=0.6, hook=None))
        self.assertEqual(word_gaps(placed, ('hook', 'l2')), [0.6])
        self.assertAlmostEqual(placed.scenes[1][1] - placed.scenes[1][0], 0.2 + 0.6 - 0.53)

    def test_the_pauses_come_from_the_format_and_the_script_overrides_them(self) -> None:
        def settings(text: str, fmt: str) -> voice.Pauses:
            with tempfile.TemporaryDirectory() as tmp:
                path = Path(tmp) / 'script.py'
                path.write_text(text)
                mod = voice.load_module(path)
                return voice.pause_settings(mod, formats.profile(fmt))
        short, long = formats.profile('short').pauses, formats.profile('long').pauses
        self.assertEqual(settings('', 'short'), short)
        self.assertEqual(settings('', 'long'), long)
        # the caption style no longer decides the pauses
        self.assertEqual(settings("CAPTIONS = {'style': 'short'}\n", 'long'), long)
        self.assertEqual(settings('BEAT_PAUSE = 0\nHOOK_PAUSE = 0.25\n', 'short'), voice.Pauses(None, 0.25))
        self.assertEqual(settings('BEAT_PAUSE = 0.45\n', 'long'), voice.Pauses(0.45, long.hook))
        with self.assertRaises(SystemExit):
            settings('BEAT_PAUSE = -1\n', 'short')

    def test_the_build_records_the_pauses_and_writes_the_facts(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            project = write_project(Path(tmp) / 'p', (
                "NAME = 'p'\nCAPTIONS = {'style': 'short'}\nBEAT_PAUSE = 1.2\n"
                "SCENES = [{'id': 'b1', 'lead': 0, 'tail': 0, 'lines': [('l1', 'A mantis shrimp.')]},\n"
                "          {'id': 'b2', 'lead': 0, 'tail': 0, 'lines': [('l2', 'It punches.')]}]\n"))
            res = run_voice(project, None, '--no-voice')
            self.assertEqual(res.returncode, 0, res.stderr)
            timeline = json.loads((project / 'build' / 'timeline.json').read_text())
            self.assertEqual((timeline['beat_pause'], timeline['hook_pause']), (1.2, 0.3))
            last_b1 = [w for w in timeline['words'] if w['line'] == 'l1'][-1]
            first_b2 = [w for w in timeline['words'] if w['line'] == 'l2'][0]
            self.assertAlmostEqual(first_b2['start'] - last_b1['end'], 1.2, places=2)
            self.assertEqual(timeline['cues']['l2'], first_b2['start'])
            facts = dict(line.split(': ', 1) for line in
                         (project / 'build' / 'short-facts.txt').read_text().splitlines())
            self.assertEqual(set(facts), {'length_s', 'narrated_by', 'narration_engine', 'voice', 'engine_commit',
                                          'beat_pause', 'format'})
            self.assertEqual((facts['length_s'], facts['beat_pause'], facts['voice'], facts['narration_engine']),
                             (f"{timeline['duration']:.2f}", '1.2', 'none', 'none'))


class FakeTtsService(http.server.BaseHTTPRequestHandler):
    """The TTS service's two routes: POST /v1/speech answers with word times and a URL, GET that URL gives the WAV."""
    wav: ClassVar[bytes] = b''
    requests: ClassVar[list[dict[str, object]]] = []

    def do_POST(self) -> None:
        body: dict[str, object] = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        type(self).requests.append(body)
        text = body['text']
        assert isinstance(text, str)
        words: list[dict[str, object]] = []
        at = 0.1
        for m in re.finditer(r'\S+', text):
            words.append({'w': m.group(), 'offset': m.start(), 'start': at, 'end': at + 0.3})
            at += 0.35
        self.answer(json.dumps({'url': '/take.wav', 'words': words, 'engine': body.get('engine'),
                                'voice': body.get('voice'), 'instruct': body.get('instruct'), 'duration': at,
                                'word_times': 'aligned', 'warnings': [], 'cached_chunks': 0,
                                'total_chunks': 1}).encode(), 'application/json')

    def do_GET(self) -> None:
        self.answer(type(self).wav, 'audio/wav')

    def answer(self, data: bytes, kind: str) -> None:
        self.send_response(200)
        self.send_header('Content-Type', kind)
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, format: str, *args: object) -> None:
        pass


FAKE_SAY = '''#!/bin/sh
# A stand-in for flywheel-say: logs its arguments and writes a 2.4 s tone.
echo "$@" >> "$FAKE_SAY_LOG"
while [ $# -gt 0 ]; do [ "$1" = --out ] && out="$2"; shift; done
exec ffmpeg -v error -y -f lavfi -i sine=f=220:d=2.4 -ar 24000 -ac 1 "$out"
'''


def even_alignment(wav: Path, text_file: Path) -> AlignResult:
    """A stand-in for the recognizer: the take's words spread evenly over its length."""
    text = text_file.read_text()
    seconds = float(subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0',
                                    str(wav)], capture_output=True, text=True, check=True).stdout)
    found = list(re.finditer(r'\S+', text))
    step = seconds / max(len(found), 1)
    return {'words': [{'w': m.group(), 'offset': m.start(), 'start': i * step, 'end': (i + 0.9) * step}
                      for i, m in enumerate(found)], 'extra': [], 'cut_after': None}


class NarrationRulesTest(unittest.TestCase):
    """Which engine reads the narration: Gemini when GEMINI_API_KEY is set, else the local voice (flywheel-say); the local
    voice when Gemini cannot narrate; any other engine only when the script names it, with no gate."""
    SCRIPT = ("NAME = 'p'\n"
              "NARRATION = {'engine': 'gemini', 'voice': 'Achird'}\n"
              "SCENES = [{'id': 's', 'lines': [('l1', 'This mantis shrimp punched a shell.')]}]\n")
    PLAIN_SCRIPT = SCRIPT.replace("NARRATION = {'engine': 'gemini', 'voice': 'Achird'}\n", '')
    QWEN_SCRIPT = SCRIPT.replace("'engine': 'gemini', 'voice': 'Achird'", "'engine': 'qwen', 'voice': 'Vivian'")

    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        wav = Path(self.tmp.name) / 'take.wav'
        subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=f=220:d=2.4', '-ar', '48000', '-ac',
                        '1', str(wav)], check=True)
        FakeTtsService.wav = wav.read_bytes()
        FakeTtsService.requests = []
        self.server = http.server.HTTPServer(('127.0.0.1', 0), FakeTtsService)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.say = Path(self.tmp.name) / 'flywheel-say'
        self.say.write_text(FAKE_SAY)
        self.say.chmod(0o755)
        self.say_log = Path(self.tmp.name) / 'say.log'
        self.env = {'GEMINI_API_KEY': '', 'VERTEX_API_KEY': '', 'TTS_URL': f'http://127.0.0.1:{self.server.server_port}',
                    'NARRATION_BACKEND': '', 'NARRATION_TTS_VOICE': '', 'CHANNEL_FILE': '',
                    'FLYWHEEL_SAY': str(self.say), 'FAKE_SAY_LOG': str(self.say_log)}

    def tearDown(self) -> None:
        self.server.shutdown()
        self.server.server_close()
        self.tmp.cleanup()

    def build_in_process(self, project: Path, google: 'FakeGoogle', *flags: str, gemini_key: bool = True,
                         say: bool = True) -> str:
        """voice.main() with Gemini answered by `google`, the fake flywheel-say (or none), the even alignment and no waits
        between retries; returns what it printed."""
        env = {**self.env, 'GEMINI_API_KEY': 'gemini-test-key' if gemini_key else '', 'VERTEX_API_KEY': 'vertex-test-key'}
        if not say:
            env['FLYWHEEL_SAY'] = ''
        out = io.StringIO()
        with (mock.patch.dict(os.environ, env), mock.patch.object(voice, 'TTS_URL', env['TTS_URL']),
              mock.patch.object(voice, 'BACKEND', ''), mock.patch.object(voice, 'GEMINI_RETRY_DELAYS', (0.0, 0.0)),
              mock.patch.object(voice, 'align_take', even_alignment),
              mock.patch.object(voice.shutil, 'which', lambda name: None),
              mock.patch('urllib.request.urlopen', google.urlopen),
              mock.patch.object(sys, 'argv', ['voice.py', str(project), *flags]), contextlib.redirect_stdout(out)):
            voice.main()
        return out.getvalue()

    def facts(self, project: Path) -> dict[str, str]:
        return dict(line.split(': ', 1) for line in (project / 'build' / 'short-facts.txt').read_text().splitlines())

    def said(self) -> list[str]:
        return self.say_log.read_text().splitlines() if self.say_log.exists() else []

    def test_with_a_gemini_key_a_script_without_narration_settings_is_narrated_by_gemini(self) -> None:
        project = write_project(Path(self.tmp.name) / 'p', self.PLAIN_SCRIPT)
        google = FakeGoogle(api=[(200, api_audio(2.0))], vertex=[])
        self.build_in_process(project, google)
        self.assertEqual(google.hosts(), [API_HOST])
        self.assertIn('Achird', json.dumps(google.body(0)))
        self.assertEqual((FakeTtsService.requests, self.said()), ([], []))
        self.assertEqual(json.loads((project / 'build' / 'timeline.json').read_text())['narrated_by'],
                         'gemini Achird gemini-3.8-flash-tts (Gemini API)')
        self.assertEqual((self.facts(project)['narration_engine'], self.facts(project)['voice']), ('gemini', 'Achird'))

    def test_without_a_gemini_key_the_local_voice_reads_the_narration(self) -> None:
        project = write_project(Path(self.tmp.name) / 'p', self.PLAIN_SCRIPT)
        google = FakeGoogle(api=[], vertex=[])
        self.build_in_process(project, google, gemini_key=False)
        self.assertEqual(google.hosts(), [])
        self.assertEqual(len(self.said()), 1)
        self.assertIn('--voice af_heart --speed 1', self.said()[0])
        self.assertIn('This mantis shrimp punched a shell.', self.said()[0])
        facts = self.facts(project)
        self.assertEqual((facts['narration_engine'], facts['voice'], facts['narrated_by']),
                         ('local', 'af_heart', 'local af_heart'))
        self.assertNotIn('narration_fallback', facts)
        # the take is cached: a second build reads nothing aloud
        self.build_in_process(project, google, gemini_key=False)
        self.assertEqual(len(self.said()), 1)

    def test_the_default_engine_follows_the_gemini_key(self) -> None:
        with mock.patch.object(voice, 'BACKEND', ''):
            with mock.patch.dict(os.environ, {'GEMINI_API_KEY': 'k'}):
                for narration in ({}, {'voice': 'Algenib'}):
                    cfg = voice.external_voice(narration)
                    assert cfg is not None
                    self.assertEqual(cfg['engine'], 'gemini')
                cfg = voice.external_voice({})
                assert cfg is not None and cfg['engine'] == 'gemini'
                self.assertEqual(cfg['voice'], 'Achird')
            with mock.patch.dict(os.environ, {'GEMINI_API_KEY': ''}):
                # a Gemini voice in NARRATION does not reach the local voice; local_voice does
                self.assertEqual(voice.external_voice({'voice': 'Algenib'}),
                                 {'engine': 'local', 'voice': 'af_heart', 'speed': 1.0})
                self.assertEqual(voice.external_voice({'local_voice': 'bm_george'}),
                                 {'engine': 'local', 'voice': 'bm_george', 'speed': 1.0})
                self.assertEqual(voice.external_voice({'engine': 'local', 'voice': 'am_adam', 'speed': 1.1}),
                                 {'engine': 'local', 'voice': 'am_adam', 'speed': 1.1})
                cfg = voice.external_voice({'engine': 'gemini'})
                assert cfg is not None and cfg['engine'] == 'gemini'

    def test_a_gemini_hold_is_narrated_by_the_local_voice(self) -> None:
        project = write_project(Path(self.tmp.name) / 'p', self.SCRIPT)
        quota = (429, google_error(429, 'RESOURCE_EXHAUSTED'))
        google = FakeGoogle(api=[(429, QUOTA_ERROR)], vertex=[quota, quota, quota])
        out = self.build_in_process(project, google)
        self.assertIn('the local voice reads the narration', out)
        self.assertEqual(google.hosts(), [API_HOST, VERTEX_HOST, VERTEX_HOST, VERTEX_HOST])  # 2 retries after the try
        self.assertEqual(len(self.said()), 1)
        self.assertEqual(FakeTtsService.requests, [])
        narrated_by = 'local af_heart (Gemini could not narrate: Gemini TTS quota exhausted)'
        self.assertEqual(json.loads((project / 'build' / 'timeline.json').read_text())['narrated_by'], narrated_by)
        facts = self.facts(project)
        self.assertEqual(facts['narrated_by'], narrated_by)
        self.assertEqual(facts['narration_fallback'], 'Gemini TTS quota exhausted')
        self.assertEqual((facts['narration_engine'], facts['voice']), ('local', 'af_heart'))

    def test_a_gemini_hold_without_the_local_voice_stops_the_build(self) -> None:
        project = write_project(Path(self.tmp.name) / 'p', self.SCRIPT)
        quota = (429, google_error(429, 'RESOURCE_EXHAUSTED'))
        google = FakeGoogle(api=[(429, QUOTA_ERROR)], vertex=[quota, quota, quota])
        with self.assertRaises(voice.GeminiHeld) as caught:
            self.build_in_process(project, google, say=False)
        self.assertEqual(caught.exception.kind, 'quota')
        self.assertTrue(str(caught.exception).startswith('Gemini TTS quota exhausted: Gemini could not narrate'))
        self.assertFalse((project / 'build' / 'timeline.json').exists())

    def test_an_old_fallback_setting_is_ignored(self) -> None:
        project = write_project(Path(self.tmp.name) / 'p', self.SCRIPT.replace(
            "'voice': 'Achird'}", "'voice': 'Achird', 'fallback': {'engine': 'qwen', 'voice': 'Vivian'}}"))
        res = run_voice(project, {**self.env, 'FLYWHEEL_SAY': ''}, '--no-voice')
        self.assertEqual(res.returncode, 0, res.stderr + res.stdout)
        self.assertIn("NARRATION['fallback'] is ignored", res.stdout)
        self.assertEqual(FakeTtsService.requests, [])

    def test_qwen_narrates_when_the_script_names_it(self) -> None:
        project = write_project(Path(self.tmp.name) / 'p', self.QWEN_SCRIPT)
        res = run_voice(project, self.env)
        self.assertEqual(res.returncode, 0, res.stderr + res.stdout)
        self.assertEqual([(r['engine'], r['voice']) for r in FakeTtsService.requests], [('qwen', 'Vivian')])
        self.assertEqual((self.facts(project)['narration_engine'], self.facts(project)['voice']), ('qwen', 'Vivian'))
        self.assertEqual(self.said(), [])

    def test_the_qwen_voice_defaults_to_aiden(self) -> None:
        with mock.patch.dict(os.environ, {'NARRATION_TTS_VOICE': ''}):
            self.assertEqual(voice.tts_voice({'engine': 'qwen'})['voice'], 'Aiden')

    def test_the_build_lists_only_the_takes_it_used(self) -> None:
        project = write_project(Path(self.tmp.name) / 'p', self.QWEN_SCRIPT)
        self.assertEqual(run_voice(project, self.env).returncode, 0)
        # A different length, so Python's bytecode cache (keyed on mtime seconds and size) cannot serve the old script
        (project / 'script.py').write_text(self.QWEN_SCRIPT.replace('punched a shell', 'cracked open a shell'))
        res = run_voice(project, self.env)
        self.assertEqual(res.returncode, 0, res.stderr + res.stdout)
        cached = {p.name.split('.', 1)[0] for p in (project / 'build' / 'voice').glob('*.json')}
        listed = json.loads((project / 'build' / 'takes.json').read_text())['takes']
        self.assertEqual(len(cached), 2)
        self.assertEqual(len(listed), 1)
        meta = json.loads((project / 'build' / 'voice' / f'{listed[0]}.json').read_text())
        self.assertIn('cracked', meta['text'])
        self.assertEqual(run_voice(project, self.env, '--no-voice').returncode, 0)
        self.assertFalse((project / 'build' / 'takes.json').exists())


API_HOST = 'generativelanguage.googleapis.com'
VERTEX_HOST = 'aiplatform.googleapis.com'
STYLE = 'Upbeat, friendly science explainer.'
GEMINI: voice.GeminiSettings = {'engine': 'gemini', 'model': 'gemini-3.8-flash-tts', 'voice': 'Achird', 'style': STYLE}
QUOTA_ERROR: dict[str, object] = {'error': {'code': 429, 'status': 'RESOURCE_EXHAUSTED', 'message': (
    'Quota exceeded for metric: generativelanguage.googleapis.com/generate_requests_per_model_per_day, limit: 100, '
    'model: gemini-3.8-flash-tts')}}


def google_error(code: int, status: str) -> dict[str, object]:
    return {'error': {'code': code, 'status': status, 'message': f'{status} from the test'}}


def sine_wav(seconds: float, rate: int) -> bytes:
    return subprocess.run(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', f'sine=f=220:d={seconds}', '-ar', str(rate),
                           '-ac', '1', '-f', 'wav', '-'], check=True, capture_output=True).stdout


def api_audio(seconds: float = 1.0) -> dict[str, object]:
    """A Gemini API (Interactions) answer: raw 16-bit PCM at 24 kHz."""
    pcm = b'\x00\x10' * int(24000 * seconds)
    return {'steps': [{'type': 'model_output', 'content': [
        {'type': 'audio', 'mime_type': 'audio/L16;codec=pcm;rate=24000', 'data': base64.b64encode(pcm).decode()}]}]}


def vertex_audio(seconds: float = 1.5, usage: bool = True) -> dict[str, object]:
    """A Vertex AI generateContent answer: a WAV file at 24 kHz, with the billed tokens (25 audio tokens a second)."""
    answer: dict[str, object] = {'candidates': [{'content': {'role': 'model', 'parts': [
        {'inlineData': {'mimeType': 'audio/wav', 'data': base64.b64encode(sine_wav(seconds, 24000)).decode()}}]}}],
        'modelVersion': 'gemini-3.8-flash-tts'}
    if usage:
        answer['usageMetadata'] = {'promptTokenCount': 12, 'candidatesTokenCount': int(seconds * 25)}
    return answer


class FakeGoogle:
    """Stands in for urllib.request.urlopen: answers Gemini API and Vertex AI requests from queued (status, JSON)
    replies, records each request, and passes anything else (the fake TTS service) to the real urlopen."""

    def __init__(self, api: list[tuple[int, dict[str, object]]],
                 vertex: list[tuple[int, dict[str, object]]]) -> None:
        self.replies = {API_HOST: api, VERTEX_HOST: vertex}
        self.requests: list[urllib.request.Request] = []
        self.real = urllib.request.urlopen

    def urlopen(self, req: urllib.request.Request | str, timeout: float = 60) -> IO[bytes]:
        host = urllib.parse.urlsplit(req.full_url if isinstance(req, urllib.request.Request) else req).hostname
        if host not in self.replies:
            resp: IO[bytes] = self.real(req, timeout=timeout)
            return resp
        assert isinstance(req, urllib.request.Request)
        self.requests.append(req)
        if not self.replies[host]:
            raise AssertionError(f'unexpected request to {host}')
        code, body = self.replies[host].pop(0)
        data = json.dumps(body).encode()
        if code != 200:
            raise urllib.error.HTTPError(req.full_url, code, 'error', email.message.Message(), io.BytesIO(data))
        return io.BytesIO(data)

    def hosts(self) -> list[str | None]:
        return [urllib.parse.urlsplit(r.full_url).hostname for r in self.requests]

    def body(self, i: int) -> dict[str, object]:
        data = self.requests[i].data
        assert isinstance(data, bytes)
        out: dict[str, object] = json.loads(data)
        return out


class GeminiErrorClassificationTest(unittest.TestCase):
    def test_quota_and_rate_limits(self) -> None:
        self.assertEqual(voice.classify_http_error(429, json.dumps(QUOTA_ERROR)), 'quota')
        self.assertEqual(voice.classify_http_error(429, 'Too Many Requests'), 'quota')
        self.assertEqual(voice.classify_http_error(400, json.dumps(google_error(400, 'RESOURCE_EXHAUSTED'))), 'quota')

    def test_a_request_the_model_rejects(self) -> None:
        self.assertEqual(voice.classify_http_error(400, json.dumps(google_error(400, 'INVALID_ARGUMENT'))), 'rejected')

    def test_free_tier_or_service_unavailable(self) -> None:
        # The Gemini API answers 400 FAILED_PRECONDITION where its free tier is not offered.
        for code, status in ((400, 'FAILED_PRECONDITION'), (403, 'PERMISSION_DENIED'), (404, 'NOT_FOUND'),
                             (500, 'INTERNAL'), (503, 'UNAVAILABLE')):
            self.assertEqual(voice.classify_http_error(code, json.dumps(google_error(code, status))), 'unavailable',
                             status)
        self.assertEqual(voice.classify_http_error(502, '<html>Bad Gateway</html>'), 'unavailable')


class GeminiPathTest(unittest.TestCase):
    """The order of a Gemini take: the free Gemini API, then the same model, voice and style through Vertex AI."""

    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = Path(self.tmp.name)
        self.usage_log = self.dir / 'state' / 'google-usage.jsonl'
        env = mock.patch.dict(os.environ, {'GEMINI_API_KEY': 'gemini-test-key', 'VERTEX_API_KEY': 'vertex-test-key',
                                           'VERTEX_PROJECT': 'test-project', 'VERTEX_LOCATION': '',
                                           'GOOGLE_USAGE_LOG': str(self.usage_log)})
        env.start()
        self.addCleanup(env.stop)
        no_waits = mock.patch.object(voice, 'GEMINI_RETRY_DELAYS', ())  # the retry tests below set their own
        no_waits.start()
        self.addCleanup(no_waits.stop)
        self.addCleanup(self.tmp.cleanup)

    def take(self, google: FakeGoogle, tts: 'voice.GeminiTts', text: str = 'A mantis shrimp punch.',
             name: str = 'take.wav') -> 'voice.GeminiPath':
        with mock.patch('urllib.request.urlopen', google.urlopen):
            return tts.take(text, GEMINI, self.dir / name)

    def test_quota_error_sends_the_same_model_voice_and_style_to_vertex(self) -> None:
        google = FakeGoogle(api=[(429, QUOTA_ERROR)], vertex=[(200, vertex_audio(1.5))])
        self.assertEqual(self.take(google, voice.GeminiTts()), 'vertex')
        self.assertEqual(google.hosts(), [API_HOST, VERTEX_HOST])
        req = google.requests[1]
        self.assertEqual(req.full_url, 'https://aiplatform.googleapis.com/v1/projects/test-project/locations/global/'
                                        'publishers/google/models/gemini-3.8-flash-tts:generateContent')
        self.assertEqual(req.get_header('X-goog-api-key'), 'vertex-test-key')
        body = google.body(1)
        self.assertEqual(body['contents'], [{'role': 'user', 'parts': [
            {'text': 'A mantis shrimp punch.', 'speechMetadata': {'style': STYLE}}]}])
        self.assertEqual(body['generationConfig'], {'responseModalities': ['AUDIO'],
                                                    'speechConfig': {'voiceConfig': {'voice': 'Achird'}}})
        self.assertAlmostEqual(wav_seconds(self.dir / 'take.wav'), 1.5, delta=0.05)

    def logged(self) -> list[dict[str, object]]:
        if not self.usage_log.exists():
            return []
        return [json.loads(x) for x in self.usage_log.read_text().splitlines()]

    def test_a_vertex_take_logs_the_billed_tokens(self) -> None:
        google = FakeGoogle(api=[(429, QUOTA_ERROR)], vertex=[(200, vertex_audio(2.0)), (200, vertex_audio(1.0))])
        tts = voice.GeminiTts()
        self.take(google, tts, 'Take one.', 'one.wav')
        self.take(google, tts, 'Take two.', 'two.wav')
        log = self.logged()
        self.assertEqual([(e['model'], e['textTokens'], e['audioTokens'], e['project'], e['take']) for e in log],
                         [('gemini-3.8-flash-tts', 12, 50, 'test-project', 'one'),
                          ('gemini-3.8-flash-tts', 12, 25, 'test-project', 'two')])
        self.assertTrue(str(log[0]['at']).endswith('+00:00'))

    def test_free_api_takes_and_failed_vertex_requests_log_nothing(self) -> None:
        self.take(FakeGoogle(api=[(200, api_audio(1.0))], vertex=[]), voice.GeminiTts())
        with self.assertRaises(voice.NarrationUnavailable):
            self.take(FakeGoogle(api=[(429, QUOTA_ERROR)], vertex=[(500, google_error(500, 'INTERNAL'))]),
                      voice.GeminiTts(), 'Another.', 'b.wav')
        self.assertEqual(self.logged(), [])

    def test_an_answer_without_token_counts_still_narrates_and_warns(self) -> None:
        google = FakeGoogle(api=[(429, QUOTA_ERROR)], vertex=[(200, vertex_audio(1.0, usage=False))])
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            self.assertEqual(self.take(google, voice.GeminiTts()), 'vertex')
        self.assertIn('without token counts', out.getvalue())
        self.assertEqual(self.logged(), [])

    def test_an_unwritable_log_does_not_stop_the_take(self) -> None:
        self.usage_log.parent.parent.mkdir(parents=True, exist_ok=True)
        self.usage_log.parent.write_text('a file where the directory should be')
        google = FakeGoogle(api=[(429, QUOTA_ERROR)], vertex=[(200, vertex_audio(1.0))])
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            self.assertEqual(self.take(google, voice.GeminiTts()), 'vertex')
        self.assertIn('could not log Vertex AI usage', out.getvalue())

    def test_the_free_api_narrates_when_it_answers(self) -> None:
        google = FakeGoogle(api=[(200, api_audio(1.0))], vertex=[])
        self.assertEqual(self.take(google, voice.GeminiTts()), 'gemini-api')
        self.assertEqual(google.hosts(), [API_HOST])
        self.assertEqual(google.requests[0].get_header('X-goog-api-key'), 'gemini-test-key')
        self.assertAlmostEqual(wav_seconds(self.dir / 'take.wav'), 1.0, delta=0.05)

    def test_after_a_quota_error_the_build_skips_the_free_api(self) -> None:
        google = FakeGoogle(api=[(429, QUOTA_ERROR)], vertex=[(200, vertex_audio()), (200, vertex_audio())])
        tts = voice.GeminiTts()
        self.take(google, tts, 'Take one.', 'one.wav')
        self.assertEqual(self.take(google, tts, 'Take two.', 'two.wav'), 'vertex')
        self.assertEqual(google.hosts(), [API_HOST, VERTEX_HOST, VERTEX_HOST])

    def test_no_gemini_api_key_uses_vertex(self) -> None:
        google = FakeGoogle(api=[], vertex=[(200, vertex_audio())])
        with mock.patch.dict(os.environ, {'GEMINI_API_KEY': ''}):
            self.assertEqual(self.take(google, voice.GeminiTts()), 'vertex')
        self.assertEqual(google.hosts(), [VERTEX_HOST])

    def test_free_tier_unavailable_uses_vertex(self) -> None:
        google = FakeGoogle(api=[(400, google_error(400, 'FAILED_PRECONDITION'))], vertex=[(200, vertex_audio())])
        self.assertEqual(self.take(google, voice.GeminiTts()), 'vertex')

    def test_without_a_project_vertex_is_called_without_one(self) -> None:
        google = FakeGoogle(api=[(429, QUOTA_ERROR)], vertex=[(200, vertex_audio())])
        with mock.patch.dict(os.environ, {'VERTEX_PROJECT': ''}):
            self.take(google, voice.GeminiTts())
        self.assertEqual(google.requests[1].full_url, 'https://aiplatform.googleapis.com/v1/publishers/google/models/'
                                                      'gemini-3.8-flash-tts:generateContent')

    def test_an_invalid_request_is_not_sent_to_vertex(self) -> None:
        google = FakeGoogle(api=[(400, google_error(400, 'INVALID_ARGUMENT'))], vertex=[])
        with self.assertRaises(voice.GeminiFailure) as caught:
            self.take(google, voice.GeminiTts())
        self.assertEqual(caught.exception.kind, 'rejected')
        self.assertEqual(google.hosts(), [API_HOST])

    def test_a_vertex_failure_reports_both_errors(self) -> None:
        google = FakeGoogle(api=[(429, QUOTA_ERROR)], vertex=[(503, google_error(503, 'UNAVAILABLE'))])
        with self.assertRaises(voice.NarrationUnavailable) as caught:
            self.take(google, voice.GeminiTts())
        self.assertIn('HTTP 429', str(caught.exception))
        self.assertIn('HTTP 503', str(caught.exception))

    def test_no_vertex_key_fails_without_a_request(self) -> None:
        google = FakeGoogle(api=[(429, QUOTA_ERROR)], vertex=[])
        with mock.patch.dict(os.environ, {'VERTEX_API_KEY': ''}), self.assertRaises(voice.NarrationUnavailable) as caught:
            self.take(google, voice.GeminiTts())
        self.assertIn('VERTEX_API_KEY', str(caught.exception))
        self.assertEqual(google.hosts(), [API_HOST])

    def test_a_quota_failure_on_both_paths_is_tried_again_after_a_wait(self) -> None:
        waits: list[float] = []
        google = FakeGoogle(api=[(429, QUOTA_ERROR)], vertex=[(429, google_error(429, 'RESOURCE_EXHAUSTED')),
                                                               (200, vertex_audio())])
        self.assertEqual(self.take(google, voice.GeminiTts((5.0, 10.0), waits.append)), 'vertex')
        self.assertEqual(waits, [5.0])
        self.assertEqual(google.hosts(), [API_HOST, VERTEX_HOST, VERTEX_HOST])

    def test_after_the_retries_the_narration_is_held_with_the_cause(self) -> None:
        waits: list[float] = []
        quota = (429, google_error(429, 'RESOURCE_EXHAUSTED'))
        google = FakeGoogle(api=[(429, QUOTA_ERROR)], vertex=[quota, quota, quota])
        with self.assertRaises(voice.GeminiHeld) as caught:
            self.take(google, voice.GeminiTts((5.0, 10.0), waits.append))
        self.assertEqual(waits, [5.0, 10.0])
        self.assertEqual(caught.exception.kind, 'quota')
        self.assertTrue(str(caught.exception).startswith('Gemini TTS quota exhausted: Gemini could not narrate'))

    def test_a_billing_problem_is_held_as_credits(self) -> None:
        billing = {'error': {'code': 403, 'status': 'PERMISSION_DENIED',
                             'message': 'This API method requires billing to be enabled.'}}
        self.assertEqual(voice.classify_http_error(403, json.dumps(billing)), 'credits')
        google = FakeGoogle(api=[(429, QUOTA_ERROR)], vertex=[(403, billing)])
        with self.assertRaises(voice.GeminiHeld) as caught:
            self.take(google, voice.GeminiTts())
        self.assertEqual(caught.exception.kind, 'credits')

    def test_without_a_vertex_key_the_hold_comes_at_once(self) -> None:
        waits: list[float] = []
        with mock.patch.dict(os.environ, {'VERTEX_API_KEY': ''}), self.assertRaises(voice.GeminiHeld):
            self.take(FakeGoogle(api=[(429, QUOTA_ERROR)], vertex=[]), voice.GeminiTts((5.0,), waits.append))
        self.assertEqual(waits, [])

    def test_the_take_cache_is_shared_by_both_paths(self) -> None:
        text = 'A mantis shrimp punch.'
        google = FakeGoogle(api=[(429, QUOTA_ERROR)], vertex=[(200, vertex_audio())])
        with mock.patch('urllib.request.urlopen', google.urlopen):
            first = voice.gemini_raw_take(text, GEMINI, self.dir, voice.GeminiTts())
            # The free tier is back the next day: the Vertex take is reused, with no request at all.
            again = voice.gemini_raw_take(text, GEMINI, self.dir, voice.GeminiTts())
        self.assertEqual(first, again)
        self.assertEqual(again[1], 'vertex')
        self.assertEqual(google.hosts(), [API_HOST, VERTEX_HOST])

    def test_the_timeline_names_the_path(self) -> None:
        self.assertEqual(voice.describe_voice(GEMINI, ['vertex']), 'gemini Achird gemini-3.8-flash-tts (Vertex AI)')
        self.assertEqual(voice.describe_voice(GEMINI, ['gemini-api', 'vertex', 'vertex']),
                         'gemini Achird gemini-3.8-flash-tts (Gemini API, Vertex AI)')


def wav_seconds(path: Path) -> float:
    return float(subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0',
                                 str(path)], check=True, capture_output=True, text=True).stdout)


class SfxOffTest(unittest.TestCase):
    def test_turning_effects_off_removes_an_earlier_effects_track(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            project = write_project(Path(tmp) / 'p', "NAME = 'p'\nSFX = {'off': True}\nSCENES = []\n")
            build = project / 'build' / 'landscape'
            build.mkdir(parents=True)
            (build / 'sfx.json').write_text(json.dumps([{'name': 'pop', 'time': 1.0}]))
            (build / 'sfx.wav').write_bytes(b'old effects')
            res = subprocess.run([sys.executable, str(ENGINE / 'sfx' / 'mix.py'), str(project)], capture_output=True,
                                 text=True)
            self.assertEqual(res.returncode, 0, res.stderr)
            self.assertFalse((build / 'sfx.wav').exists())


HAVE_NUMPY = importlib.util.find_spec('numpy') is not None
if HAVE_NUMPY:
    import numpy as np
    import score
    import styles
    from finish import loudness


@unittest.skipIf(not HAVE_NUMPY, 'numpy is not installed')
class ScoreTest(unittest.TestCase):
    def test_a_stop_that_runs_past_the_end_is_clipped(self) -> None:
        out = score.compose(10.0, 112, 1, [], [(9.5, 2.0)], [])
        self.assertEqual(len(out), int(10.0 * score.SR))
        self.assertEqual(float(abs(out[-100:]).max()), 0.0)


def write_wav(path: Path, audio: 'np.ndarray') -> None:
    with wave.open(str(path), 'wb') as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(score.SR)
        w.writeframes((np.clip(audio, -1, 1) * 32767).astype('<i2').tobytes())


def write_music_project(folder: Path, music: str, duration: float) -> Path:
    project = folder / 'p'
    (project / 'build').mkdir(parents=True)
    (project / 'script.py').write_text(f'MUSIC = {music}\n')
    (project / 'build' / 'timeline.json').write_text(json.dumps({
        'duration': duration, 'fps': 30, 'narrated_by': 'none', 'scenes': [
            {'id': 'open', 'visual': 'open', 'start': 0.0, 'end': 5.0},
            {'id': 'reveal', 'visual': 'reveal', 'start': 5.0, 'end': duration}],
        'lines': [], 'words': [], 'cues': {'clue': 3.0}, 'captions': {}, 'title': 't',
        'envelope': {'fps': 30, 'values': []}}))
    return project


@unittest.skipIf(not HAVE_NUMPY, 'numpy is not installed')
class MusicStylesTest(unittest.TestCase):
    SECONDS = 12.0
    rendered: ClassVar[dict[tuple[str, int, bool], 'np.ndarray']] = {}

    def render(self, name: str, seed: int = 5, sting: bool = True, fresh: bool = False) -> 'np.ndarray':
        """A 12 s looping render with a sting at 6 s, kept for the other tests unless fresh."""
        key = (name, seed, sting)
        if fresh or key not in self.rendered:
            st = styles.STYLES[name]
            bpm = styles.fitted_bpm(self.SECONDS, st.bpm, st.beats_per_bar)
            out = styles.render(name, self.SECONDS, bpm, seed, [], [6.0] if sting else [], True)
            if fresh:
                return out
            self.rendered[key] = out
        return self.rendered[key]

    def test_each_style_is_the_timeline_length_and_never_silent_or_clipped(self) -> None:
        for name in styles.STYLES:
            with self.subTest(name):
                out = self.render(name)
                self.assertEqual(out.shape, (int(self.SECONDS * score.SR), 2))
                self.assertAlmostEqual(float(np.abs(out).max()), 0.8, places=3)
                windows = out[: len(out) // score.SR * score.SR].mean(axis=1).reshape(-1, score.SR)
                quietest = float(20 * np.log10(np.sqrt((windows ** 2).mean(axis=1)).min()))
                self.assertGreater(quietest, -45.0, 'a second of near silence')

    def test_loudness_is_in_the_range_the_mix_expects(self) -> None:
        # finish.py normalizes the bed (loudnorm to -20 or -29 LUFS) and ducks it, so the raw file only has to sit
        # where the calm bed and the mallet score do (-13 to -18 LUFS for 45 s), with headroom under 0 dBTP.
        with tempfile.TemporaryDirectory() as tmp:
            for name in styles.STYLES:
                with self.subTest(name):
                    path = Path(tmp) / f'{name}.wav'
                    write_wav(path, self.render(name))
                    lufs, peak = loudness(path)
                    assert lufs is not None and peak is not None
                    self.assertTrue(-24.0 <= lufs <= -12.0, f'{lufs} LUFS')
                    self.assertLessEqual(peak, -1.0)

    def test_little_energy_where_the_voice_has_its_consonants(self) -> None:
        # 2 to 5 kHz carries the narrator's consonants; a bed that fills it competes with the voice.
        for name in styles.STYLES:
            with self.subTest(name):
                mono = self.render(name).mean(axis=1)
                power = np.abs(np.fft.rfft(mono)) ** 2
                f = np.fft.rfftfreq(len(mono), 1 / score.SR)
                share = float(power[(f >= 2000) & (f < 5000)].sum() / power.sum())
                self.assertLess(share, 0.02)

    def test_the_same_seed_gives_the_same_music_and_another_seed_does_not(self) -> None:
        for name in styles.STYLES:
            with self.subTest(name):
                self.assertTrue(np.array_equal(self.render(name, 5), self.render(name, 5, fresh=True)))
                self.assertFalse(np.array_equal(self.render(name, 5), self.render(name, 6)))

    def test_a_sting_lifts_the_level_on_its_cue(self) -> None:
        for name in styles.STYLES:
            with self.subTest(name):
                # both are peak-normalized, so compare the second after the cue with a second well before it
                # (drone and pulse rise into the hit for up to 1.2 s)
                def lift(a: 'np.ndarray') -> float:
                    at = int(6.0 * score.SR)
                    after = float(np.sqrt((a[at:at + score.SR] ** 2).mean()))
                    before = float(np.sqrt((a[at - 3 * score.SR:at - 2 * score.SR] ** 2).mean()))
                    return after / before
                self.assertGreater(lift(self.render(name)), lift(self.render(name, sting=False)) * 1.2)

    def test_music_py_builds_a_style_fitted_to_whole_bars(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            project = write_music_project(Path(tmp), "{'style': 'musicbox', 'bpm': 90, 'stings': ['reveal'], "
                                                     "'stops': [['clue', 0.5]]}", 10.0)
            res = subprocess.run([sys.executable, str(ENGINE / 'music.py'), str(project)], capture_output=True, text=True)
            self.assertEqual(res.returncode, 0, res.stderr)
            with wave.open(str(project / 'build' / 'music.wav')) as w:
                self.assertEqual((w.getnchannels(), w.getframerate(), w.getnframes()), (2, 48000, 480000))
            beats = json.loads((project / 'build' / 'beats.json').read_text())
            bar = 3 * 60 / beats['bpm']  # the music box is in 3/4
            self.assertAlmostEqual(10.0 / bar, round(10.0 / bar), places=3)
            self.assertAlmostEqual(beats['bars'][1], round(bar, 3), places=3)

    def test_an_unknown_style_is_an_error_that_lists_the_styles(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            project = write_music_project(Path(tmp), "{'style': 'jazz'}", 10.0)
            res = subprocess.run([sys.executable, str(ENGINE / 'music.py'), str(project)], capture_output=True, text=True)
            self.assertNotEqual(res.returncode, 0)
            self.assertIn("'jazz' is not one of calm, mallet, drone, musicbox, pulse, keys, pluck", res.stderr)
            self.assertFalse((project / 'build' / 'music.wav').exists())

    def test_long_videos_fade_and_shorts_loop(self) -> None:
        st = styles.STYLES['keys']
        faded = styles.render('keys', 30.0, st.bpm, 5, [], [], False)
        self.assertLess(float(np.abs(faded[:480]).max()), 0.001)
        self.assertLess(float(np.abs(faded[-480:]).max()), 0.001)
        looped = styles.render('keys', 30.0, styles.fitted_bpm(30.0, st.bpm, 4), 5, [], [], True)
        self.assertGreater(float(np.abs(looped[-480:]).max()), 0.01)  # it runs into the start instead


if __name__ == '__main__':
    unittest.main()


class StopUntilCueTest(unittest.TestCase):
    """MUSIC['stops'] can bring the music back on a second cue instead of after a number of seconds."""

    def test_stop_comes_back_just_before_the_second_cue(self):
        import score
        timeline = {'cues': {'triple': 22.0, 'trick': 23.0}, 'scenes': []}
        stops = [score.read_stop(['triple', 'trick'], 'stop'), score.read_stop(['triple', 0.5], 'stop')]
        (t0, d), (t1, d1) = score.stop_times(timeline, stops)  # type: ignore[arg-type]
        self.assertEqual((t0, t1, d1), (22.0, 22.0, 0.5))
        self.assertAlmostEqual(t0 + 0.12 + d, 23.0 - 0.12)

    def test_a_stop_that_ends_before_it_starts_is_an_error(self):
        import score
        with self.assertRaises(SystemExit):
            score.stop_times({'cues': {'a': 5.0, 'b': 5.1}, 'scenes': []}, [('a', 'b')])  # type: ignore[arg-type]


class CaptionTimingTest(unittest.TestCase):
    """One timing pass and one set of phrase rules for word captions and sentence captions alike."""

    def test_short_gaps_are_bridged_and_long_ones_hold_briefly(self) -> None:
        spans = voice.caption_spans([(0.0, 1.0), (1.4, 2.0), (3.0, 4.0)], 10.0, loop=False)
        self.assertEqual(spans, [(0.0, 1.4), (1.4, 2.25), (3.0, 4.25)])

    def test_a_bridge_never_makes_a_caption_too_long_or_overlap(self) -> None:
        spans = voice.caption_spans([(0.0, 6.6), (7.0, 8.0)], 10.0, loop=False)
        self.assertEqual(spans[0], (0.0, 6.85))  # held, not bridged to 7.0 (7 s on screen fails qc captions)
        spans = voice.caption_spans([(0.0, 2.0), (2.1, 3.0)], 10.0, loop=False)
        self.assertLessEqual(spans[0][1], spans[1][0])

    def test_a_looping_video_has_no_caption_gap_at_the_seam(self) -> None:
        spans = voice.caption_spans([(0.2, 1.0), (1.2, 2.0)], 5.0, loop=True)
        self.assertEqual((spans[0][0], spans[-1][1]), (0.0, 5.0))
        self.assertEqual(voice.caption_spans([(0.2, 1.0)], 5.0, loop=False), [(0.2, 1.25)])

    def test_a_chunk_plan_is_a_list_or_a_piped_line(self) -> None:
        self.assertEqual(voice.chunk_plan('Why are | honeycomb cells', 'x'), ['Why are', 'honeycomb cells'])
        self.assertEqual(voice.chunk_plan(['Why are', 'honeycomb cells'], 'x'), ['Why are', 'honeycomb cells'])

    def test_word_captions_do_not_end_on_a_phrase_opener_or_leave_a_lead_in_alone(self) -> None:
        def chunks(text: str) -> list[str]:
            words: list[CaptionWord] = [{'w': w, 'start': i * 0.3, 'end': i * 0.3 + 0.2}
                                        for i, w in enumerate(text.split())]
            return [' '.join(w['w'] for w in c) for c in voice.short_chunks(words)]
        self.assertEqual(chunks('You turn a handle slowly.')[0], 'You turn')
        self.assertEqual(chunks('Now, packed tight, each tube touches six others.')[0], 'Now, packed tight,')

    def test_sentence_captions_break_at_a_phrase_boundary(self) -> None:
        text = ('The cables of the Millennium Bridge in London swayed sideways under the feet of a crowd of about two '
                'thousand people')
        for chunk, after in zip(voice.caption_chunks(text, 60), voice.caption_chunks(text, 60)[1:]):
            self.assertFalse(voice.phrases.opens_phrase(chunk.split()[-1], after.split()[0]), chunk)

    def test_a_number_stays_with_its_unit_and_its_range(self) -> None:
        # MEDAA-428: "nineteen hundred | years old", "up to two | or three tenths", "fourteen hundred | and fifty"
        ph = voice.phrases
        for left, right in [('hundred', 'years'), ('two', 'or'), ('hundred', 'and'), ('fifty', 'to'), ('ten', 'degrees')]:
            self.assertTrue(ph.splits_number(left, right), (left, right))
        self.assertFalse(ph.splits_number('two,', 'and'))
        self.assertFalse(ph.splits_number('years', 'old'))
        self.assertIn('hundred\u00a0years', ph.glue('Its dome is nearly nineteen hundred years old,'))
        self.assertIn('two\u00a0or\u00a0three', ph.glue('cracks up to two or three tenths of a millimeter wide'))
        cut = ph.best_text_break('Ordinary concrete can seal cracks up to two or three tenths of a millimeter wide,', 44)
        self.assertNotIn(('Ordinary concrete can seal cracks up to two or three tenths of a millimeter wide,'[:cut]
                          .split()[-1]), ('two', 'hundred'))
        self.assertGreaterEqual(ph.break_cost('up', 'to'), ph.GLUE_COST)
        self.assertTrue(any('splits a number' in m for _, m in ph.problems([['cracks up to two'], ['or three tenths']])))


class OnsetAndSlowCaptionTest(unittest.TestCase):
    def test_a_word_after_a_pause_starts_where_its_voice_starts(self) -> None:
        text = 'Done. Electricity'
        levels = [-20.0] * 50 + [-80.0] * 40 + [-20.0] * 60  # speech, 0.4 s of quiet, speech from 0.9 s
        starts = [0.0] * 5 + [0.5] * 12
        ends = [0.5] * 5 + [1.5] * 12
        out = voice.refine_onsets(text, list(starts), ends, levels, -50.0)
        self.assertAlmostEqual(out[6], 0.88)  # "Electricity" moved from 0.5 s to its voice
        self.assertEqual(out[0], 0.0)  # the first word has no pause before it

    def test_a_breath_after_a_comma_is_not_the_next_words_start(self) -> None:
        # MEDAA-428: "pozzolan, and": a breath at -45 dB in the pause, the voice of "and" from 1.0 s; the aligner
        # put "and" from 0.5 s, its first letters in the breath
        text = 'Done, and'
        levels = [-20.0] * 50 + [-80.0] * 10 + [-45.0] * 20 + [-80.0] * 20 + [-20.0] * 40
        starts = [0.0] * 6 + [0.5, 0.55, 0.6]
        ends = [0.5] * 6 + [0.55, 0.6, 1.3]
        plain = voice.refine_onsets(text, list(starts), list(ends), levels, -55.0)
        self.assertAlmostEqual(plain[6], 0.55)  # at the breath, held to the first letter's end
        ends2 = list(ends)
        out = voice.refine_onsets(text, list(starts), ends2, levels, -55.0, breath=True)
        self.assertAlmostEqual(out[6], 0.98)  # at the voice
        self.assertGreaterEqual(ends2[6], 0.98)
        self.assertEqual(voice.refine_onsets(text, list(starts), list(ends), levels, -55.0, breath=True, skip={6})[6], 0.5)

    def test_a_caption_on_screen_too_long_is_split_at_a_phrase_break(self) -> None:
        caption = 'Then in twenty nineteen, a similar accident in Santos, Brazil, killed four people.'
        rec = voice.LineRecord(id='l', scene='s', caption=caption, spoken=caption, cues={},
                               cmap=[(i, i) for i in range(len(caption) + 1)], pause=0.0)
        ct = {i: (i * 0.1, i * 0.1 + 0.1) for i in range(len(caption))}
        parts = voice.split_slow_chunks([(caption, 0.0)], rec, 0.0, ct, len(caption) * 0.1)
        self.assertEqual(len(parts), 2)
        self.assertEqual(' '.join(p for p, _ in parts), caption)
        self.assertGreater(parts[1][1], parts[0][1])


    # A Chicago 1987 Short (MEDAA-519): word starts of line n3d as narrated, and its chunks before the fix
    N3D = [('It', 84.02), ('ends', 84.1), ('with', 84.32), ('something', 84.56), ('too', 84.86), ('crude', 85.28),
           ('to', 85.74), ('put', 86.07), ('on', 86.18), ('screen,', 86.32), ('and', 87.4), ('then', 87.5),
           ('the', 87.64), ('signal', 87.8), ('simply', 88.09), ('stops', 88.56), ('on', 88.98), ('its', 89.28),
           ('own.', 89.4)]

    def merged(self, words: list[tuple[str, float]], chunks: list[str], line_end: float,
               max_len: int = 36) -> list[str]:
        cw: list[CaptionWord] = [{'w': w, 'start': s, 'end': s + 0.1} for w, s in words]
        caps = formats.profile('short').captions
        out = voice.merge_fast_chunks([(c, 0.0) for c in chunks], cw, line_end, max_len, caps.min_seconds, caps.max_cps)
        self.assertEqual(' '.join(c for c, _ in out), ' '.join(w for w, _ in words))
        starts = {round(s, 3) for _, s in words}
        self.assertTrue(all(round(s, 3) in starts for _, s in out))  # each chunk starts on its first word
        return [c for c, _ in out]

    def test_reading_limits_come_from_the_format(self) -> None:
        for name in formats.NAMES:
            caps = formats.profile(name).captions
            self.assertEqual((caps.min_seconds, caps.max_cps), (0.83, 20))  # qc captions' limits

    def test_a_chunk_too_fast_or_too_brief_joins_the_one_next_to_it(self) -> None:
        old = ['It ends with something too crude', 'to put on screen,', 'and then the signal',
               'simply stops on its own.']  # "and then the signal" was on screen 0.69 s, at 28 characters a second
        out = self.merged(self.N3D, old, 89.51)
        self.assertNotIn('and then the signal', out)
        self.assertIn('It ends with something too crude', out)  # chunks that read well stay as they were
        self.assertTrue(all(len(c) <= 36 for c in out), out)

    def test_a_lone_word_joins_its_neighbour_when_it_fits(self) -> None:
        words = [('Then', 0.0), ('it', 0.3), ('stops.', 0.5), ('Gone,', 1.4), ('for', 2.4), ('good.', 2.6)]
        self.assertEqual(self.merged(words, ['Then it stops.', 'Gone,', 'for good.'], 3.0),
                         ['Then it stops.', 'Gone, for good.'])

    def test_a_chunk_that_cannot_merge_within_the_length_limit_stays(self) -> None:
        words = [('On', 0.0), ('the', 0.1), ('night', 0.2), ('of', 0.4), ('November', 0.6), ('twenty-second,', 1.13),
                 ('nineteen', 2.4), ('eighty-seven,', 3.0)]
        chunks = ['On the night of November', 'twenty-second,', 'nineteen eighty-seven,']
        self.assertEqual(self.merged(words, chunks, 4.0), chunks)  # each join is over 36 characters or splits the date
        self.assertEqual(self.merged(words, chunks, 4.0, max_len=48),
                         ['On the night of November twenty-second,', 'nineteen eighty-seven,'])

class ChannelVoiceTest(unittest.TestCase):
    """One narration per channel, for its Shorts and long form alike; a script overrides it for one video. The team's
    channel is channel.json next to the projects; the example channels are never a default."""

    def setUp(self) -> None:
        self.env = mock.patch.dict(os.environ, {'GEMINI_API_KEY': 'k', 'CHANNEL_FILE': ''})
        self.env.start()
        voice.channels._project = None

    def tearDown(self) -> None:
        self.env.stop()
        voice.channels._project = None

    def channel_cfg(self, text: str) -> voice.ExternalSettings | None:
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'script.py'
            path.write_text(text)
            mod = voice.load_module(path)
            return voice.external_voice(voice.narration_settings(mod), voice.channels.of_script(mod))

    def test_the_channel_sets_the_voice_and_style(self) -> None:
        cfg = self.channel_cfg("CHANNEL = 'signal-archive'\n")
        assert cfg is not None and cfg['engine'] == 'gemini'
        mysteries = voice.channels.channels()['mysteries']
        self.assertEqual((cfg['voice'], cfg['style']), (mysteries.voice, mysteries.style))
        with mock.patch.dict(os.environ, {'GEMINI_API_KEY': ''}):
            self.assertEqual(self.channel_cfg("CHANNEL = 'mysteries'\n"),
                             {'engine': 'local', 'voice': 'bm_george', 'speed': 0.95})

    def test_the_score_names_the_channel_and_narration_overrides_it(self) -> None:
        cfg = self.channel_cfg("SCORE = {'channel': 'mysteries'}\nNARRATION = {'voice': 'Charon'}\n")
        assert cfg is not None and cfg['engine'] == 'gemini'
        self.assertEqual(cfg['voice'], 'Charon')
        self.assertEqual(cfg['style'], voice.channels.channels()['mysteries'].style)

    def test_an_unknown_channel_is_an_error(self) -> None:
        with self.assertRaises(SystemExit):
            self.channel_cfg("CHANNEL = 'cooking'\n")

    def test_without_a_channel_file_the_default_is_neutral(self) -> None:
        c = voice.channels.of_script(voice.load_module(write_project(
            Path(tempfile.mkdtemp()) / 'p', "NAME = 'p'\n") / 'script.py'))
        self.assertEqual((c.slug, c.name, c.handle, c.local_voice, c.moods), ('default', '', '', 'af_heart', frozenset()))

    def test_the_team_channel_file_next_to_the_projects_is_the_default(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            (Path(tmp) / 'channel.json').write_text(json.dumps({
                'name': 'Garden Notes', 'handle': '@GardenNotes',
                'narration': {'engine': 'local', 'local': {'voice': 'bf_emma', 'speed': 1.05}},
                'music': {'moods': ['calm'], 'feel': 'calm'}}))
            project = write_project(Path(tmp) / 'video-1', "NAME = 'p'\nSCENES = [{'id': 's', 'lines': [('l1', 'One line.')]}]\n")
            voice.channels.use(project)
            c = voice.channels.of_script(voice.load_module(project / 'script.py'))
            self.assertEqual((c.slug, c.name, c.handle, c.engine), ('garden-notes', 'Garden Notes', '@GardenNotes', 'local'))
            self.assertEqual(voice.channels.slug('@gardennotes'), 'garden-notes')
            # the channel names the local engine, so the Gemini key does not matter
            self.assertEqual(voice.external_voice({}, c), {'engine': 'local', 'voice': 'bf_emma', 'speed': 1.05})
            res = run_voice(project, None, '--no-voice')
            self.assertEqual(res.returncode, 0, res.stderr)
            timeline = json.loads((project / 'build' / 'timeline.json').read_text())
            self.assertEqual((timeline['channel'], timeline['channel_name'], timeline['channel_handle']),
                             ('garden-notes', 'Garden Notes', '@GardenNotes'))

    def test_channel_file_names_the_file(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'mine.json'
            path.write_text(json.dumps({'name': 'Mine', 'handle': '@Mine'}))
            with mock.patch.dict(os.environ, {'CHANNEL_FILE': str(path)}):
                self.assertEqual(voice.channels.default().name, 'Mine')
            with mock.patch.dict(os.environ, {'CHANNEL_FILE': str(Path(tmp) / 'missing.json')}):
                with self.assertRaises(SystemExit):
                    voice.channels.default()

    def test_the_renamed_channel_answers_to_its_new_and_old_names(self) -> None:
        # MEDAA-537: Signal Archive is Sample Mysteries (@SampleMysteries); old scripts still build.
        mysteries = voice.channels.channels()['mysteries']
        self.assertEqual((mysteries.name, mysteries.handle), ('Sample Mysteries', '@SampleMysteries'))
        self.assertEqual(voice.channels.channels()['example-explainers'].handle, '@ExampleExplainersHQ')
        for name in ('mysteries', 'Sample Mysteries', 'sample-mysteries', 'samplemysteries', '@SampleMysteries',
                     'signal-archive', 'signalarchive', 'Signal Archive'):
            self.assertEqual(voice.channels.slug(name), 'mysteries', name)

    def test_the_timeline_names_the_channel(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            for script, slug in (("CHANNEL = 'signal-archive'\n", 'mysteries'), ('', 'default')):
                project = write_project(Path(tmp) / slug, "NAME = 'p'\n" + script
                                        + "SCENES = [{'id': 's', 'lines': [('l1', 'One line.')]}]\n")
                res = run_voice(project, None, '--no-voice')
                self.assertEqual(res.returncode, 0, res.stderr)
                self.assertEqual(json.loads((project / 'build' / 'timeline.json').read_text()).get('channel'), slug)


class NarrationSeamTest(unittest.TestCase):
    """The room tone runs on between lines, so a join is not heard as the voice's background switching off."""

    @staticmethod
    def noise(seconds: float, amp: int, seed: int = 1) -> bytes:
        import array
        import random
        rnd = random.Random(seed)
        return array.array('h', (rnd.randint(-amp, amp) for _ in range(int(seconds * voice.RATE)))).tobytes()

    def test_a_take_with_background_gives_a_tone_and_a_clean_take_none(self) -> None:
        pcm = self.noise(1.0, 3000) + self.noise(1.0, 30) + self.noise(1.0, 3000)
        levels, floor = voice.frame_levels(pcm)
        self.assertGreater(len(voice.room_tone(pcm, levels, floor)), 0.5 * 2 * voice.RATE)
        clean = self.noise(1.0, 3000) + b'\x00\x00' * voice.RATE
        levels, floor = voice.frame_levels(clean)
        self.assertEqual(voice.room_tone(clean, levels, floor), b'')

    def test_a_take_is_raised_only_as_far_as_its_peak_allows(self) -> None:
        import array
        peak = int(32768 * 10 ** (-3 / 20))  # a sample at -3 dBFS
        pcm = array.array('h', [0, peak, -peak // 2, 0]).tobytes()
        self.assertAlmostEqual(voice.headroom(pcm), 2.0, places=2)

    def test_digital_silence_inside_a_clip_is_filled_with_room_tone(self) -> None:
        import array
        tone = self.noise(0.5, 30, 2)
        pcm = self.noise(0.5, 3000) + b'\x00\x00' * int(0.05 * voice.RATE) + self.noise(0.5, 3000, 3)
        out = array.array('h', voice.fill_silence(pcm, tone))
        gap = out[int(0.51 * voice.RATE):int(0.54 * voice.RATE)]
        self.assertGreater(max(abs(v) for v in gap), 10)
        self.assertLessEqual(max(abs(v) for v in gap), 31)
        self.assertEqual(out[:int(0.5 * voice.RATE)], array.array('h', pcm[:int(0.5 * voice.RATE) * 2]))

    def test_a_filtered_takes_near_silence_is_filled_too(self) -> None:
        import array
        import random
        rnd = random.Random(5)
        tone = self.noise(0.5, 30, 2)
        residue = array.array('h', [rnd.randint(-5, 5) for _ in range(int(0.05 * voice.RATE))]).tobytes()
        pcm = self.noise(0.5, 3000) + residue + self.noise(0.5, 3000, 3)
        out = array.array('h', voice.fill_silence(pcm, tone))
        gap = out[int(0.51 * voice.RATE):int(0.54 * voice.RATE)]
        self.assertGreater(max(abs(v) for v in gap), 10)
        self.assertEqual(out[:int(0.5 * voice.RATE)], array.array('h', pcm[:int(0.5 * voice.RATE) * 2]))

    def test_a_take_without_tone_borrows_the_nearest_and_no_tone_at_all_gets_a_floor(self) -> None:
        tone = self.noise(0.5, 30, 2)
        clips = {'a': voice.Clip(pcm=b'\x00\x00' * 4800, seconds=0.1, chars={}, tone=tone, take=0),
                 'b': voice.Clip(pcm=b'\x00\x00' * 4800, seconds=0.1, chars={}, tone=b'', take=2)}
        voice.fill_tones(clips)
        self.assertEqual(clips['b'].tone, tone)
        self.assertNotEqual(clips['b'].pcm, b'\x00\x00' * 4800)
        clean = {'a': voice.Clip(pcm=b'\x00\x00' * 4800, seconds=0.1, chars={}, tone=b'', take=0)}
        voice.fill_tones(clean)
        self.assertGreater(len(clean['a'].tone), 0)
        self.assertNotEqual(clean['a'].pcm, b'\x00\x00' * 4800)

    def test_the_gap_between_two_lines_is_filled_with_room_tone(self) -> None:
        import array
        tone = self.noise(0.5, 30, 2)
        clip = voice.Clip(pcm=self.noise(1.0, 3000), seconds=1.0, chars={}, tone=tone, take=0)
        out = array.array('h', voice.lay_audio([(0.0, clip), (2.0, clip)], 3.5))
        gap = out[int(1.2 * voice.RATE):int(1.8 * voice.RATE)]
        self.assertGreater(max(abs(v) for v in gap), 10)  # not digital silence
        self.assertLessEqual(max(abs(v) for v in gap), 31)
        self.assertEqual(len(out), int(3.5 * voice.RATE))

    def test_a_clip_that_starts_inside_the_previous_one_is_heard_at_its_own_time(self) -> None:
        # curved-dams l4 (MEDAA-531): a negative lead put a clip with a long breath head inside the previous clip's
        # quiet tail, and the voice was appended after it, 0.5 s later than the timeline said
        import array
        rate = voice.RATE
        quiet = self.noise(0.6, 20)

        def clip(word_at: float) -> voice.Clip:  # quiet, a 0.4 s word, quiet
            pcm = quiet[:2 * int(word_at * rate)] + self.noise(0.4, 8000) + quiet
            return voice.Clip(pcm=pcm, seconds=len(pcm) // 2 / rate, chars={0: (word_at, word_at + 0.4)}, take=0)
        a, b = clip(0.1), clip(0.5)  # a's word ends at 0.5 s; b starts at 0.6 s, inside a, its word at 1.1 s
        out = array.array('h', voice.lay_audio([(0.0, a), (0.6, b)], 3.0))
        loud = [k / 100 for k in range(300) if max(abs(v) for v in out[k * rate // 100:(k + 1) * rate // 100]) > 4000]
        self.assertAlmostEqual(min(x for x in loud if x > 0.7), 1.1, delta=0.02)
        self.assertAlmostEqual(max(x for x in loud if x < 0.7), 0.49, delta=0.02)
        self.assertEqual(len(out), int(3.0 * rate))
