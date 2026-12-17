"""Tests for written scores (engine/compose.py), the SoundFont player (engine/sf2.py), the mood guard and diversity
check (engine/score_facts.py), and the music build's fallback and short-video fixes (engine/music.py).

Run: python3 -m unittest discover -s video-engine/tests
Needs numpy. Sampled sounds play from a tiny SoundFont the tests write (a looped 440 Hz sine under every preset the
sound table uses), so no real SoundFont is needed.
"""

import importlib.util
import json
import os
import struct
import subprocess
import sys
import tempfile
import unittest
import wave
from pathlib import Path
from typing import ClassVar
from unittest import mock

ENGINE = Path(__file__).resolve().parents[1] / 'engine'
EXAMPLES = Path(__file__).resolve().parents[1] / 'examples' / 'scores'
sys.path.insert(0, str(ENGINE))

HAVE_NUMPY = importlib.util.find_spec('numpy') is not None
if HAVE_NUMPY:
    import numpy as np

    import compose
    import score_facts
    import sf2
    import sounds
    from schema import SchemaError, Timeline, TimelineScene, Word

SR = 48000


# ---------- fixtures ---------------------------------------------------------------------------------------------

def write_test_font(path: Path, presets: list[tuple[int, int]]) -> None:
    """A SoundFont 2 file: one looped 440 Hz sine (44 kHz, root key 69) as one instrument, under every preset."""
    rate, period = 44000, 100  # 440 Hz is exactly 100 samples at 44 kHz, so the loop is seamless
    tone = (np.sin(2 * np.pi * np.arange(20 * period) / period) * 16000).astype('<i2')
    smpl = tone.tobytes() + b'\0' * 92  # the spec's 46 zero samples after each sample

    def chunk(cid: bytes, data: bytes) -> bytes:
        return cid + struct.pack('<I', len(data)) + data + (b'\0' if len(data) % 2 else b'')

    def lst(kind: bytes, *chunks: bytes) -> bytes:
        return chunk(b'LIST', kind + b''.join(chunks))

    def name(s: str) -> bytes:
        return s.encode().ljust(20, b'\0')

    n = len(presets)
    phdr = b''.join(name(f'p{b}-{p}') + struct.pack('<HHHIII', p, b, i, 0, 0, 0) for i, (b, p) in enumerate(presets))
    phdr += name('EOP') + struct.pack('<HHHIII', 0, 0, n, 0, 0, 0)
    pbag = b''.join(struct.pack('<HH', i, 0) for i in range(n + 1))
    pgen = struct.pack('<Hh', 41, 0) * n + struct.pack('<Hh', 0, 0)
    inst = name('sine') + struct.pack('<H', 0) + name('EOI') + struct.pack('<H', 1)
    ibag = struct.pack('<HH', 0, 0) + struct.pack('<HH', 3, 0)
    # loop on; a 0.1 s release (-3986 timecents); then the sample
    igen = struct.pack('<Hh', 54, 1) + struct.pack('<Hh', 38, -3986) + struct.pack('<Hh', 53, 0) + struct.pack('<Hh', 0, 0)
    shdr = name('sine') + struct.pack('<IIIIIBbHH', 0, len(tone), 10 * period, 20 * period, rate, 69, 0, 0, 1)
    shdr += name('EOS') + struct.pack('<IIIIIBbHH', 0, 0, 0, 0, 0, 0, 0, 0, 0)
    mod_end = b'\0' * 10
    body = b'sfbk' + lst(b'INFO', chunk(b'ifil', struct.pack('<HH', 2, 1)), chunk(b'INAM', b'test\0')) + \
        lst(b'sdta', chunk(b'smpl', smpl)) + \
        lst(b'pdta', chunk(b'phdr', phdr), chunk(b'pbag', pbag), chunk(b'pmod', mod_end), chunk(b'pgen', pgen),
            chunk(b'inst', inst), chunk(b'ibag', ibag), chunk(b'imod', mod_end), chunk(b'igen', igen),
            chunk(b'shdr', shdr))
    path.write_bytes(b'RIFF' + struct.pack('<I', len(body)) + body)


def timeline(duration: float, scenes: list[tuple[str, str | None, float]], cues: dict[str, float] | None = None,
             words: list[tuple[float, float]] | None = None, fmt: str = 'short') -> 'Timeline':
    """A timeline.json dict of a video in format fmt: scenes as (id, chapter, start), spoken words as (start, end)."""
    sc: list[TimelineScene] = [
        {'id': i, 'visual': i, 'chapter': ch, 'start': t, 'end': scenes[k + 1][2] if k + 1 < len(scenes) else duration}
        for k, (i, ch, t) in enumerate(scenes)]
    ws: list[Word] = [{'line': 'l1', 'w': 'word', 'start': a, 'end': b} for a, b in (words or [])]
    return {'duration': duration, 'fps': 30, 'format': fmt, 'narrated_by': 'test', 'scenes': sc, 'lines': [], 'words': ws,
            'cues': dict(cues or {}), 'captions': {}, 'title': 't', 'envelope': {'fps': 30, 'values': []}}


def base_score(**over: object) -> dict[str, object]:
    d: dict[str, object] = {
        'channel': 'example-explainers', 'mood': 'playful', 'key': 'G major', 'bpm': 120, 'meter': 4, 'seed': 3,
        'room': 'dry', 'instruments': {'keys': {'sound': 'synth epiano'}, 'pad': {'sound': 'drone pad'}},
        'sections': [{'chords': 'I IV V I', 'parts': {'keys': '1 . 5 . 8 . 5 .'}}]}
    d.update(over)
    return d


def rms_db(x: 'np.ndarray') -> float:
    return float(20 * np.log10(np.sqrt(np.mean(np.asarray(x, dtype=np.float64) ** 2)) + 1e-12))


class FontCase(unittest.TestCase):
    """Points the engine at a test SoundFont for the duration of each test class."""
    tmp: ClassVar[tempfile.TemporaryDirectory[str]]

    @classmethod
    def setUpClass(cls) -> None:
        cls.tmp = tempfile.TemporaryDirectory()
        font = Path(cls.tmp.name) / 'test.sf2'
        write_test_font(font, sorted({(s.source.bank, s.source.program) for s in sounds.SAMPLED
                                      if isinstance(s.source, sounds.Sampled)}))
        cls.enterClassContext(mock.patch.dict(os.environ, {'MUSIC_SOUNDFONT': str(font),
                                                           'MUSIC_HISTORY': str(Path(cls.tmp.name) / 'history.jsonl')}))
        sounds.soundfont.cache_clear()
        sounds._sampled_note.cache_clear()

    @classmethod
    def tearDownClass(cls) -> None:
        sounds.soundfont.cache_clear()
        sounds._sampled_note.cache_clear()
        cls.tmp.cleanup()


# ---------- the SoundFont player ---------------------------------------------------------------------------------

@unittest.skipIf(not HAVE_NUMPY, 'numpy is not installed')
class SoundFontPlayerTest(FontCase):
    def font(self) -> 'sf2.SoundFont':
        return sf2.SoundFont(Path(os.environ['MUSIC_SOUNDFONT']))

    def pitch(self, x: 'np.ndarray') -> float:
        mono = x.mean(axis=1)[: SR // 2]
        spec = np.abs(np.fft.rfft(mono * np.hanning(len(mono))))
        return float(np.fft.rfftfreq(len(mono), 1 / SR)[np.argmax(spec)])

    def test_a_note_is_the_sample_pitched_from_its_root_key(self) -> None:
        f = self.font()
        self.assertAlmostEqual(self.pitch(f.note(f.preset(0, 0), 69, 100, 1.0)), 440, delta=3)
        self.assertAlmostEqual(self.pitch(f.note(f.preset(0, 0), 81, 100, 1.0)), 880, delta=3)
        self.assertAlmostEqual(self.pitch(f.note(f.preset(0, 0), 57, 100, 1.0)), 220, delta=3)

    def test_the_loop_holds_the_note_and_the_release_ends_it(self) -> None:
        f = self.font()
        x = f.note(f.preset(0, 0), 69, 100, 2.0)  # the sample is 0.045 s long; the loop holds it for 2 s
        self.assertGreater(len(x), 2.0 * SR)
        self.assertLess(len(x), 2.0 * SR + 0.2 * SR)  # a 0.1 s release to -80 dB, then nothing
        self.assertAlmostEqual(rms_db(x[int(1.5 * SR):int(1.9 * SR)]), rms_db(x[int(0.2 * SR):int(0.6 * SR)]), delta=0.5)

    def test_softer_velocity_is_quieter_by_the_default_curve(self) -> None:
        f = self.font()
        loud, soft = f.note(f.preset(0, 0), 69, 127, 0.5), f.note(f.preset(0, 0), 69, 64, 0.5)
        # 960 cB concave from velocity: (64/127) squared is about -12 dB (and the cutoff modulator opens at 64)
        self.assertAlmostEqual(rms_db(loud[:SR // 4]) - rms_db(soft[:SR // 4]), 11.9, delta=1.5)

    def test_a_file_that_is_not_a_soundfont_is_refused(self) -> None:
        bad = Path(self.tmp.name) / 'bad.sf2'
        bad.write_bytes(b'RIFF\0\0\0\0WAVEfmt ')
        with self.assertRaises(sf2.SoundFontError):
            sf2.SoundFont(bad)
        with self.assertRaises(sf2.SoundFontError):
            self.font().preset(3, 99)


# ---------- the score format -------------------------------------------------------------------------------------

@unittest.skipIf(not HAVE_NUMPY, 'numpy is not installed')
class ScoreFormatTest(unittest.TestCase):
    def test_chords_in_roman_numerals_and_names(self) -> None:
        key = compose.parse_key('D minor', 'k')
        self.assertEqual(compose.parse_chord('i', key, 'c'), compose.Chord(2, (0, 3, 7), 'i', 0))
        bvi = compose.parse_chord('VI', key, 'c')
        self.assertIsNotNone(bvi)
        assert bvi is not None
        self.assertEqual((bvi.root, bvi.shape), (10, (0, 4, 7)))  # Bb major in D minor
        v7 = compose.parse_chord('V7', key, 'c')
        assert v7 is not None
        self.assertEqual((v7.root, v7.shape), (9, (0, 4, 7, 10)))
        fsm7 = compose.parse_chord('F#m7', key, 'c')
        assert fsm7 is not None
        self.assertEqual((fsm7.root, fsm7.shape), (6, (0, 3, 7, 10)))
        self.assertIsNone(compose.parse_chord('NC', key, 'c'))
        with self.assertRaises(SchemaError):
            compose.parse_chord('Hmaj', key, 'c')

    def test_steps_resolve_to_chord_tones_scale_degrees_and_notes(self) -> None:
        key = compose.parse_key('C major', 'k')
        chord = compose.parse_chord('V7', key, 'c')  # G B D F
        bar = compose.parse_bars("1 3 5 7 8 s2 E5 1' 5, *", False, 'p')[0]
        got = [compose.resolve(st.pitches[0], chord, key, 4) for st in bar]
        self.assertEqual(got, [[67], [71], [74], [77], [79], [62], [76], [79], [62], [67, 71, 74, 77]])

    def test_ties_hold_a_note_and_rests_are_silent(self) -> None:
        bar = compose.parse_bars('1 - - . 5 . . .', False, 'p')[0]
        self.assertEqual(bar[0].ties, 2)
        self.assertTrue(bar[3].rest and bar[3].ties == 0)
        with self.assertRaises(SchemaError):
            compose.parse_bars('. - 1 .', False, 'p')

    def test_a_score_names_what_it_lacks_or_gets_wrong(self) -> None:
        cases: list[tuple[dict[str, object], str]] = [
            ({'sections': [{'chords': 'I', 'parts': {'piano': '1'}}]}, "'piano' is not one of"),
            ({'instruments': {'x': {'sound': 'kazoo'}}}, "no sound 'kazoo'"),
            ({'mood': 'spooky'}, "'spooky' is not a mood"),
            ({'key': 'G sharpish'}, 'must be a key'),
            ({'sections': [{'chords': 'I', 'parts': {'keys': '1 q 5'}}]}, "'q' is not a step"),
            ({'hits': [{'at': 'x', 'type': 'boom'}]}, 'must be one of stab'),
            ({'hits': [{'at': 'x', 'type': 'stab'}]}, 'a stab needs a'),
            ({'tempo': 90}, "unknown keys ['tempo']"),
        ]
        for over, message in cases:
            with self.subTest(message), self.assertRaises(SchemaError) as e:
                compose.read_score(base_score(**over))
            self.assertIn(message, str(e.exception))
        d = base_score()
        del d['key']
        with self.assertRaises(SchemaError):
            compose.read_score(d)


# ---------- rendering --------------------------------------------------------------------------------------------

@unittest.skipIf(not HAVE_NUMPY, 'numpy is not installed')
class RenderTest(FontCase):
    def test_the_same_seed_gives_the_same_audio_and_another_seed_does_not(self) -> None:
        tl = timeline(8.0, [('a', None, 0.0)])
        a = compose.render(compose.read_score(base_score()), tl).audio
        b = compose.render(compose.read_score(base_score()), tl).audio
        c = compose.render(compose.read_score(base_score(seed=4)), tl).audio
        self.assertTrue(np.array_equal(a, b))
        self.assertFalse(np.array_equal(a, c))  # the humanized timing and velocity move with the seed

    def test_the_audio_is_exactly_the_timeline_long_looping_or_not(self) -> None:
        for duration, loop, fmt in ((7.31, True, 'long'), (7.31, False, 'short'), (200.0, None, 'long'),
                                    (1.2, None, 'short'), (200.0, None, 'short')):
            with self.subTest(duration=duration, loop=loop, fmt=fmt):
                r = compose.render(compose.read_score(base_score(loop=loop)),
                                   timeline(duration, [('a', None, 0.0)], fmt=fmt))
                self.assertEqual(r.audio.shape, (int(duration * SR), 2))
                # without SCORE['loop'] the format decides, whatever the length
                self.assertEqual(r.loop, loop if loop is not None else fmt == 'short')
                self.assertLessEqual(float(np.abs(r.audio).max()), 0.8 + 1e-9)

    def test_the_music_ducks_under_the_narration_and_comes_back_in_the_gaps(self) -> None:
        # one note held for the whole video on the test font's looped sine, so its level is steady
        held = {'instruments': {'tone': {'sound': 'organ'}}, 'duck': 6,
                'sections': [{'chords': 'I', 'parts': {'tone': {'pattern': '1 . . .' + ' | . . . .' * 5, 'length': 24}}}]}
        speech = [(4.0 + i * 0.3, 4.25 + i * 0.3) for i in range(14)]  # 4.0 to 8.15 s, joined into one span
        tl = timeline(12.0, [('a', None, 0.0)], words=speech)
        out = compose.render(compose.read_score(base_score(**held)), tl).audio
        under, gap = rms_db(out[int(5.0 * SR):int(7.5 * SR)]), rms_db(out[int(9.5 * SR):int(11.0 * SR)])
        before = rms_db(out[int(1.5 * SR):int(3.5 * SR)])
        self.assertAlmostEqual(gap - under, 6.0, delta=1.5)
        self.assertAlmostEqual(before - under, 6.0, delta=1.5)
        flat = compose.render(compose.read_score(base_score(**{**held, 'duck': 0})), tl).audio
        self.assertAlmostEqual(rms_db(flat[int(5.0 * SR):int(7.5 * SR)]), rms_db(flat[int(9.5 * SR):int(11.0 * SR)]),
                               delta=1.0)

    def test_a_gaps_part_plays_only_between_lines(self) -> None:
        sc = compose.read_score(base_score(instruments={'tune': {'sound': 'synth glock', 'voice': 'gaps'}},
                                           sections=[{'chords': 'I', 'parts': {'tune': '1 1 1 1 1 1 1 1'}}]))
        tl = timeline(8.0, [('a', None, 0.0)], words=[(2.0, 5.0)])
        out = compose.render(sc, tl).audio
        # only the tails of notes struck before 1.9 s ring into the speech; nothing new starts in it
        self.assertLess(rms_db(out[int(3.2 * SR):int(4.8 * SR)]), rms_db(out[int(5.6 * SR):int(7.5 * SR)]) - 20)

    def test_a_short_shorter_than_its_fades_renders(self) -> None:
        r = compose.render(compose.read_score(base_score(loop=False)), timeline(2.0, [('hold', None, 0.0)]))
        self.assertEqual(len(r.audio), 2 * SR)


# ---------- beat sync --------------------------------------------------------------------------------------------

@unittest.skipIf(not HAVE_NUMPY, 'numpy is not installed')
class BeatSyncTest(FontCase):
    TL = None

    def tl(self) -> 'Timeline':
        return timeline(30.0, [('intro', 'One', 0.0), ('middle', 'One', 9.7), ('end', 'Two', 21.13)],
                        cues={'snap': 14.42, 'turn': 25.0})

    def test_each_section_starts_on_its_scene_with_its_tempo_fitted_to_whole_bars(self) -> None:
        sc = compose.read_score(base_score(sections=[
            {'at': 'intro', 'chords': 'I', 'parts': {'keys': '1 . . .'}},
            {'at': 'middle', 'chords': 'IV', 'bpm': 100, 'parts': {'keys': '1 . . .'}},
            {'at': 'end', 'chords': 'V', 'parts': {'keys': '1 . . .'}}]))
        tl = self.tl()
        placed = compose.place_sections(sc, tl, loop=True)
        self.assertEqual([round(p.start, 3) for p in placed], [0.0, 9.7, 21.13])
        # whole bars where 8 % of tempo allows, so the next section starts on a downbeat; else whole beats
        self.assertEqual([p.fit for p in placed], ['bars', 'bars', 'beats'])
        for p in placed:
            count = (p.end - p.start) * p.bpm / (240 if p.fit == 'bars' else 60)
            self.assertAlmostEqual(count, round(count), places=6)
            self.assertLess(abs(p.bpm / (p.section.bpm or 120) - 1), compose.FIT_LIMIT + 1e-9)
        events = [e for p in placed for e in compose.section_events(sc, p, np.random.default_rng(0))]
        firsts = [min(e.time for e in events if e.time >= p.start - 1e-6) for p in placed]
        self.assertEqual([round(t, 6) for t in firsts], [0.0, 9.7, 21.13])  # the first note is exact, not jittered
        grid = compose.beat_grid(placed, 4)
        bars_ = grid['bars']
        assert isinstance(bars_, list)
        for t in (0.0, 9.7, 21.13):
            self.assertIn(t, bars_)

    def test_hits_land_on_their_cues(self) -> None:
        silent = {'instruments': {'keys': {'sound': 'synth epiano'}}, 'sections': [{'chords': 'I', 'parts': {}}]}
        tl = self.tl()
        for kind, extra in (('impact', {}), ('stab', {'sound': 'synth glock'})):
            with self.subTest(kind):
                sc = compose.read_score(base_score(**silent, hits=[{'at': 'snap', 'type': kind, **extra}]))
                out = compose.render(sc, tl).audio.mean(axis=1)
                onset = int(np.argmax(np.abs(out) > 0.02 * np.abs(out).max()))
                self.assertAlmostEqual(onset / SR, 14.42, delta=0.005)
        sc = compose.read_score(base_score(**silent, hits=[{'at': 'snap', 'type': 'riser', 'seconds': 2.0}]))
        out = compose.render(sc, tl).audio.mean(axis=1)
        env = np.sqrt(np.convolve(out ** 2, np.ones(480) / 480, mode='same'))
        self.assertAlmostEqual(np.argmax(env) / SR, 14.42, delta=0.15)  # loudest in its last moments, at the cue
        peak = float(np.abs(out).max())
        self.assertLess(float(np.abs(out[int(15.0 * SR):]).max()), 0.05 * peak)  # over at it, but for its reverb
        self.assertGreater(float(np.abs(out[int(12.0 * SR):int(12.6 * SR)]).max()), 0.0)  # it began 2 s before

    def test_a_drop_silences_the_music_but_not_a_hit_on_its_cue(self) -> None:
        sc = compose.read_score(base_score(
            sections=[{'chords': 'I', 'parts': {'pad': {'pattern': '1 - - -', 'length': 4}}}],
            hits=[{'at': 'turn', 'type': 'drop', 'beats': 4},
                  {'at': 'turn', 'type': 'stab', 'sound': 'synth woodblock'}]))
        out = compose.render(sc, self.tl()).audio.mean(axis=1)
        before = rms_db(out[int(23.0 * SR):int(24.8 * SR)])
        stab = rms_db(out[int(25.0 * SR):int(25.1 * SR)])
        after_stab = rms_db(out[int(26.4 * SR):int(26.9 * SR)])  # the woodblock has died; 2 s of drop at 120 BPM
        self.assertGreater(stab, after_stab + 10)
        self.assertLess(after_stab, before - 30)
        self.assertGreater(rms_db(out[int(27.5 * SR):int(29.0 * SR)]), before - 3)  # the music comes back

    def test_every_chapter_anchor_expands_to_each_chapter_change(self) -> None:
        self.assertEqual(compose.anchor_times(self.tl(), 'chapters', 'h'), [21.13])
        self.assertEqual(compose.anchor_times(self.tl(), 'scenes', 'h'), [9.7, 21.13])
        self.assertEqual(compose.anchor_time(self.tl(), 'Two', 'h'), 21.13)
        with self.assertRaises(SchemaError):
            compose.anchor_time(self.tl(), 'nowhere', 'h')


# ---------- the mood guard and the diversity check ---------------------------------------------------------------

@unittest.skipIf(not HAVE_NUMPY, 'numpy is not installed')
class MoodGuardTest(unittest.TestCase):
    def warnings(self, **over: object) -> list[str]:
        out: list[str] = score_facts.mood_warnings(compose.read_score(base_score(**over)))
        return out

    def test_a_playful_major_score_fits_example_explainers(self) -> None:
        self.assertEqual(self.warnings(), [])

    def test_an_eerie_score_does_not_fit_example_explainers(self) -> None:
        w = self.warnings(mood='eerie')
        self.assertEqual(len(w), 1)
        self.assertIn("'eerie' does not fit Example Explainers", w[0])

    def test_dark_sounds_sections_and_keys_are_flagged_for_example_explainers(self) -> None:
        self.assertTrue(any("'metal' (bowed metal)" in w for w in self.warnings(
            instruments={'metal': {'sound': 'bowed metal'}}, sections=[{'chords': 'I', 'parts': {}}])))
        self.assertTrue(any("section 'night' has mood 'dread'" in w for w in self.warnings(
            sections=[{'name': 'night', 'mood': 'dread', 'chords': 'I', 'parts': {}}])))
        self.assertTrue(any('reads dark' in w for w in self.warnings(key='E phrygian')))
        self.assertTrue(any('reads dark' in w for w in self.warnings(key='A minor', bpm=66)))
        self.assertEqual(self.warnings(key='A dorian', bpm=96), [])

    def test_sample_mysteries_wants_eerie_not_bright(self) -> None:
        self.assertEqual(self.warnings(channel='signal-archive', mood='eerie', key='C# phrygian', bpm=60,
                                       instruments={'pad': {'sound': 'drone pad'}},
                                       sections=[{'chords': 'i', 'parts': {'pad': '1 - - -'}}]), [])
        w = self.warnings(channel='signal-archive', mood='playful', key='C major', bpm=126)
        self.assertTrue(any("'playful' does not fit Sample Mysteries" in x for x in w))
        self.assertEqual(self.warnings(channel='sample-mysteries', mood='playful', key='C major', bpm=126), w)
        self.assertTrue(any('reads bright' in x for x in w))

    def test_an_unknown_channel_is_named(self) -> None:
        self.assertIn("SCORE['channel'] 'cooking' is not the team's channel", self.warnings(channel='cooking')[0])

    def test_a_channel_without_a_mood_list_is_not_checked(self) -> None:
        self.assertEqual(self.warnings(channel='default', mood='eerie'), [])


@unittest.skipIf(not HAVE_NUMPY, 'numpy is not installed')
class DiversityTest(unittest.TestCase):
    def fp(self, **over: object) -> 'score_facts.Fingerprint':
        return score_facts.fingerprint(compose.read_score(base_score(**{'motif': 's1 s3 s5 s3 | s4 s2 s7, s1', **over})))

    def test_the_fingerprint_records_key_tempo_sounds_motif_and_progression(self) -> None:
        f = self.fp()
        self.assertEqual((f['key'], f['bpm'], f['meter'], f['mood']), ('G major', 120, 4, 'playful'))
        self.assertEqual(f['sounds'], ['drone pad', 'synth epiano'])
        self.assertEqual(f['motif'], [4, 3, -3, 1, -3, -3, 1])
        self.assertEqual(f['progression'], ['0', '5', '7', '0'])

    def test_a_score_like_a_recent_video_warns_and_a_different_one_does_not(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            hist = Path(tmp) / 'h.jsonl'
            score_facts.record('example-explainers', 'gears-short', self.fp(), hist)
            score_facts.record('mysteries', 'ghost-short', self.fp(), hist)  # another channel's never counts
            near = score_facts.diversity_warnings('example-explainers', 'new-short', self.fp(bpm=124), hist)
            self.assertEqual(len(near), 1)
            self.assertIn("'gears-short'", near[0])
            far = self.fp(key='Eb lydian', bpm=88, motif="s5 s1' s7 s5 | s3 - s2 .",
                          instruments={'k': {'sound': 'marimba'}, 'b': {'sound': 'tuba'}},
                          sections=[{'chords': 'vi ii V I', 'parts': {}}])
            self.assertEqual(score_facts.diversity_warnings('example-explainers', 'new-short', far, hist), [])
            # a rebuild of the same video is not compared with itself
            self.assertEqual(score_facts.diversity_warnings('example-explainers', 'gears-short', self.fp(), hist), [])

    def test_only_the_channels_latest_videos_count_and_bad_lines_are_reported(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            hist = Path(tmp) / 'h.jsonl'
            score_facts.record('example-explainers', 'old', self.fp(), hist)
            for i in range(score_facts.RECENT):
                score_facts.record('example-explainers', f'v{i}', self.fp(key='Eb lydian', bpm=80 + 7 * i, motif='s1 s2'), hist)
            with hist.open('a') as f:
                f.write('{not json\n')
            w = score_facts.diversity_warnings('example-explainers', 'new', self.fp(), hist)
            self.assertEqual(w, [f'1 unreadable lines in the score history {hist}'])


# ---------- music.py: the build entry point ----------------------------------------------------------------------

@unittest.skipIf(not HAVE_NUMPY, 'numpy is not installed')
class MusicBuildTest(FontCase):
    def project(self, folder: Path, script: str, tl: 'Timeline') -> Path:
        p = folder / 'p'
        (p / 'build').mkdir(parents=True)
        (p / 'script.py').write_text(script)
        (p / 'build' / 'timeline.json').write_text(json.dumps(tl))
        return p

    def run_music(self, project: Path) -> 'subprocess.CompletedProcess[str]':
        return subprocess.run([sys.executable, str(ENGINE / 'music.py'), str(project)], capture_output=True, text=True,
                              env={**os.environ})

    def test_a_score_builds_music_beats_and_facts_and_joins_the_history(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            sc = base_score(sections=[{'at': 'a', 'chords': 'I V', 'parts': {'keys': '1 . 5 .'}},
                                      {'at': 'b', 'chords': 'IV', 'parts': {'keys': '1 3 5 8'}}],
                            hits=[{'at': 'b', 'type': 'impact'}])
            p = self.project(Path(tmp), f"NAME = 'demo-short'\nSCORE = {sc!r}\n",
                             timeline(10.0, [('a', None, 0.0), ('b', None, 5.3)]))
            res = self.run_music(p)
            self.assertEqual(res.returncode, 0, res.stderr)
            with wave.open(str(p / 'build/music.wav')) as w:
                self.assertEqual((w.getnchannels(), w.getframerate(), w.getnframes()), (2, SR, 10 * SR))
            beats = json.loads((p / 'build/beats.json').read_text())
            self.assertIn(5.3, beats['bars'])
            self.assertEqual([s['start'] for s in beats['sections']], [0.0, 5.3])
            facts = json.loads((p / 'build/music.json').read_text())
            self.assertEqual((facts['kind'], facts['channel'], facts['fingerprint']['key']),
                             ('score', 'example-explainers', 'G major'))
            entries, bad = score_facts.read_history(Path(os.environ['MUSIC_HISTORY']))
            self.assertEqual((entries[-1]['name'], bad), ('demo-short', 0))

    def test_the_calm_bed_follows_the_chapters_of_a_video_told_in_chapters(self) -> None:
        scenes = [('a', 'One', 0.0), ('b', 'Two', 9.0), ('c', 'Three', 18.0)]
        with tempfile.TemporaryDirectory() as tmp:
            p = self.project(Path(tmp), 'MUSIC = {}\n', timeline(27.0, scenes, fmt='long'))
            res = self.run_music(p)
            self.assertEqual(res.returncode, 0, res.stderr)
            self.assertIn('following 3 chapters', res.stdout)
        with tempfile.TemporaryDirectory() as tmp:  # a script can turn it off
            p = self.project(Path(tmp), "MUSIC = {'follow': 'none'}\n", timeline(27.0, scenes, fmt='long'))
            self.assertNotIn('following', self.run_music(p).stdout)

    def test_retro_is_a_library_style(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            p = self.project(Path(tmp), "MUSIC = {'style': 'retro', 'seed': 2}\n", timeline(6.0, [('a', None, 0.0)]))
            res = self.run_music(p)
            self.assertEqual(res.returncode, 0, res.stderr)
            self.assertIn('music: retro', res.stdout)

    def test_without_a_score_the_library_fallback_warns(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            p = self.project(Path(tmp), "MUSIC = {'style': 'keys', 'seed': 2}\n", timeline(6.0, [('a', None, 0.0)]))
            res = self.run_music(p)
            self.assertEqual(res.returncode, 0, res.stderr)
            self.assertIn("no SCORE, so the music is the library style 'keys', a fallback", res.stderr)
            self.assertEqual(json.loads((p / 'build/music.json').read_text())['kind'], 'library')

    def test_the_calm_bed_builds_for_a_video_shorter_than_its_fade_out(self) -> None:
        # the calm bed's 7 s fade-out broke on a 2 s hold (a 4 s bed): "could not broadcast"
        with tempfile.TemporaryDirectory() as tmp:
            p = self.project(Path(tmp), 'MUSIC = {}\n', timeline(2.0, [('hold', None, 0.0)], fmt='long'))
            res = self.run_music(p)
            self.assertEqual(res.returncode, 0, res.stderr)
            with wave.open(str(p / 'build/music.wav')) as w:
                self.assertEqual(w.getnframes(), int(4.0 * SR))

    def test_the_calm_bed_loops_when_the_format_does(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            p = self.project(Path(tmp), 'MUSIC = {}\n', timeline(13.0, [('hold', None, 0.0)], fmt='short'))
            res = self.run_music(p)
            self.assertEqual(res.returncode, 0, res.stderr)
            self.assertIn('looping', res.stdout)
            with wave.open(str(p / 'build/music.wav')) as w:
                self.assertEqual(w.getnframes(), int(13.0 * SR))  # exactly the video, no tail to fade

    def test_check_reports_the_plan_and_exits_1_on_a_warning(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            p = self.project(Path(tmp), f"NAME = 'x'\nSCORE = {base_score(mood='dread')!r}\n",
                             timeline(6.0, [('a', None, 0.0)]))
            res = subprocess.run([sys.executable, str(ENGINE / 'compose.py'), str(p), '--check'], capture_output=True,
                                 text=True, env={**os.environ})
            self.assertEqual(res.returncode, 1)
            self.assertIn('fitted to whole', res.stdout)
            self.assertIn("'dread' does not fit Example Explainers", res.stderr)
            self.assertFalse((p / 'build/music.wav').exists())


# ---------- the examples -----------------------------------------------------------------------------------------

EXAMPLE_TIMELINES = {
    'example-explainers-short': timeline(45.0, [('hook', None, 0.0), ('inside', None, 6.2), ('test', None, 21.0),
                                          ('payoff', None, 33.4)], cues={'snap': 34.1}),
    'example-explainers-explainer': timeline(240.0, [('s1', 'The problem', 0.0), ('s2', 'How it works', 52.0),
                                               ('s3', 'The test', 131.5), ('s4', 'Why it matters', 190.2)],
                                       cues={'reveal': 70.3, 'click': 160.0}),
    'sample-mysteries-short': timeline(75.0, [('cold', None, 0.0), ('case', None, 12.4), ('clue', None, 38.0),
                                           ('twist', None, 58.6)], cues={'found': 20.0, 'gone': 55.1}),
} if HAVE_NUMPY else {}


@unittest.skipIf(not HAVE_NUMPY, 'numpy is not installed')
class ExamplesTest(FontCase):
    def test_each_example_reads_fits_its_channel_and_renders(self) -> None:
        names = sorted(p.stem for p in EXAMPLES.glob('*.py'))
        self.assertEqual(names, sorted(EXAMPLE_TIMELINES))
        fps = []
        for name in names:
            with self.subTest(name):
                ns: dict[str, object] = {}
                exec(compile((EXAMPLES / f'{name}.py').read_text(), name, 'exec'), ns)
                sc = compose.read_score(ns['SCORE'])
                self.assertEqual(score_facts.mood_warnings(sc), [])
                r = compose.render(sc, EXAMPLE_TIMELINES[name])
                self.assertEqual(len(r.audio), int(EXAMPLE_TIMELINES[name]['duration'] * SR))
                self.assertGreater(rms_db(r.audio), -40)
                fps.append(score_facts.fingerprint(sc))
        for i, a in enumerate(fps):  # the examples are far enough apart that copying one is not copying another
            for b in fps[i + 1:]:
                self.assertLess(score_facts.similarity(a, b)[0], score_facts.TOO_CLOSE)


if __name__ == '__main__':
    unittest.main()
