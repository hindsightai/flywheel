"""Tests for the canvas kit, rendered in headless Chromium (tests/kit_probe.js runs each probe in tests/probes/).

Run: python3 -m unittest discover -s video-engine/tests
Needs Node 22 and the Playwright Chromium from `npm ci && npx playwright install chromium`. Set KIT_PROBE_OUT to a
folder to keep the rendered frames for a look.
"""

import json
import os
import shutil
import subprocess
import unittest
from dataclasses import dataclass
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PROBES = Path(__file__).resolve().parent / 'probes'
# Playwright in the engine's node_modules or on NODE_PATH (the media install), with its Chromium.
HAS_BROWSER = (bool(shutil.which('node'))
               and subprocess.run(['node', '-e', "require.resolve('playwright')"], cwd=ROOT,
                                  capture_output=True).returncode == 0)


class ProbeShapeError(Exception):
    """A probe returned JSON without the fields a test reads."""


@dataclass(frozen=True)
class Reading:
    """One JSON object from a probe, read with typed accessors."""

    data: dict[str, object]

    @staticmethod
    def of(value: object) -> 'Reading':
        if not isinstance(value, dict):
            raise ProbeShapeError(f'expected an object, got {value!r}')
        return Reading({str(k): v for k, v in value.items()})

    def num(self, key: str) -> float:
        v = self.data[key]
        if isinstance(v, bool) or not isinstance(v, (int, float)):
            raise ProbeShapeError(f'{key} is not a number: {v!r}')
        return float(v)

    def flag(self, key: str) -> bool:
        v = self.data[key]
        if not isinstance(v, bool):
            raise ProbeShapeError(f'{key} is not a boolean: {v!r}')
        return v

    def text(self, key: str) -> str:
        v = self.data[key]
        if not isinstance(v, str):
            raise ProbeShapeError(f'{key} is not a string: {v!r}')
        return v

    def nums(self, key: str) -> list[float]:
        v = self.data[key]
        if not isinstance(v, list) or not all(isinstance(x, (int, float)) and not isinstance(x, bool) for x in v):
            raise ProbeShapeError(f'{key} is not a list of numbers: {v!r}')
        return [float(x) for x in v]

    def part(self, key: str) -> 'Reading':
        return Reading.of(self.data[key])

    def parts(self, key: str) -> list['Reading']:
        v = self.data[key]
        if not isinstance(v, list):
            raise ProbeShapeError(f'{key} is not a list: {v!r}')
        return [Reading.of(x) for x in v]


def run_probe(name: str) -> object:
    out = os.environ.get('KIT_PROBE_OUT')
    cmd = ['node', str(ROOT / 'tests' / 'kit_probe.js'), str(PROBES / f'{name}.js')]
    if out:
        cmd += ['--out', str(Path(out) / name)]
    res = subprocess.run(cmd, capture_output=True, text=True, cwd=ROOT, timeout=180)
    if res.returncode != 0:
        raise AssertionError(f'probe {name} failed:\n{res.stderr}')
    result: object = json.loads(res.stdout)
    return result


@unittest.skipUnless(HAS_BROWSER, 'needs node and playwright')
class RivetScannerTest(unittest.TestCase):
    arm: list[Reading]
    aim: list[Reading]

    @classmethod
    def setUpClass(cls) -> None:
        cases = Reading({'cases': run_probe('rivet_scanner')}).parts('cases')
        cls.arm = [c for c in cases if c.text('kind') == 'arm']
        cls.aim = [c for c in cases if c.text('kind') == 'aim']

    def test_beam_leaves_the_hand_along_the_forearm_away_from_the_body(self) -> None:
        self.assertEqual(len(self.arm), 12)
        for c in self.arm:
            with self.subTest(flip=c.num('flip'), armR=c.num('armR')):
                self.assertGreater(c.num('pixels'), 2000, 'no beam drawn')
                # the beam's centre lies on the forearm's line, beyond the hand
                self.assertGreater(c.num('cos'), 0.97)
                self.assertGreater(c.num('reach'), 62 + 60)
                # no part of the beam lies between the shoulder and the hand
                self.assertGreater(c.num('nearest'), 62)

    def test_aimed_beam_reaches_its_target_under_flip_lean_and_squash(self) -> None:
        self.assertEqual(len(self.aim), 12)
        for c in self.aim:
            with self.subTest(flip=c.num('flip'), target=c.nums('target')):
                self.assertTrue(c.flag('covered'), 'the beam does not cover the target')
                self.assertGreater(c.num('cos'), 0.97)


@unittest.skipUnless(HAS_BROWSER, 'needs node and playwright')
class LookHelpersTest(unittest.TestCase):
    r: Reading

    @classmethod
    def setUpClass(cls) -> None:
        cls.r = Reading.of(run_probe('looks'))

    def test_closed_stroke_on_a_plain_polygon_draws_no_chord(self) -> None:
        c = self.r.part('closedStroke')
        self.assertLess(c.num('lastEdge'), 60)
        self.assertGreater(c.num('centre'), 250)
        self.assertGreater(c.num('offDiagonal'), 250)

    def test_pixel_frames_hold_only_palette_colours_in_whole_cells(self) -> None:
        p = self.r.part('pixel')
        self.assertEqual(p.num('offPalette'), 0)
        self.assertEqual(p.num('mixedCells'), 0)
        self.assertEqual(p.num('ditherShare'), 0.5)

    def test_rubber_hose_limb_keeps_its_length_and_the_bounce_loops_on_twos(self) -> None:
        h = self.r.part('hose')
        for length in h.nums('lens'):
            self.assertAlmostEqual(length, 160, delta=1.6)
        self.assertTrue(h.flag('loops'))
        self.assertTrue(h.flag('held'))
        self.assertTrue(h.flag('airStretch'))
        self.assertTrue(h.flag('groundSquash'))

    def test_isometric_box_follows_the_cube_rule_on_a_two_to_one_grid(self) -> None:
        i = self.r.part('iso')
        self.assertGreater(i.num('top'), i.num('left'))
        self.assertGreater(i.num('left'), i.num('right'))
        self.assertAlmostEqual(i.num('slope'), 0.5)
        self.assertEqual(i.num('vertical'), 0)

    def test_low_poly_sorts_near_over_far_and_shades_toward_the_sun(self) -> None:
        p = self.r.part('poly')
        self.assertTrue(p.flag('overlapRed'))
        self.assertGreater(p.num('lit'), p.num('dark') + 20)

    def test_morph_runs_from_one_outline_to_the_other(self) -> None:
        m = self.r.part('morph')
        self.assertEqual(m.nums('counts'), [120, 120, 120])
        self.assertTrue(m.flag('onA'))
        self.assertTrue(m.flag('onB'))

    def test_figure_hand_anchor_is_where_the_hand_is_drawn(self) -> None:
        cases = self.r.parts('figure')
        self.assertEqual(len(cases), 6)
        for c in cases:
            with self.subTest(flip=c.num('flip'), arm=c.nums('arm')):
                self.assertEqual(c.nums('hand'), [255, 204, 153])


@unittest.skipUnless(HAS_BROWSER, 'needs node and playwright')
class LayoutLogTest(unittest.TestCase):
    r: Reading
    items: dict[str, Reading]

    @classmethod
    def setUpClass(cls) -> None:
        cls.r = Reading.of(run_probe('layout_log'))
        cls.items = {i.text('text'): i for i in cls.r.parts('items')}

    def test_one_item_per_word_label_and_text_and_none_for_hidden_or_offscreen_text(self) -> None:
        self.assertEqual(sorted(self.items), ['HIT', 'big', 'latch', 'spring', 'two words'])
        self.assertEqual(len(self.r.parts('items')), 5)
        self.assertEqual(self.r.num('after'), 0)

    def test_kinds_come_from_the_kit_helper(self) -> None:
        self.assertEqual({k: i.text('kind') for k, i in self.items.items()},
                         {'HIT': 'other', 'big': 'other', 'latch': 'label', 'spring': 'other', 'two words': 'title'})

    def test_a_stroke_and_fill_box_is_the_glyphs_plus_half_the_stroke_on_the_page(self) -> None:
        left, right, ascent, descent = self.r.nums('hit')
        x, y, w, h = self.items['HIT'].nums('box')
        # drawn at (100, 300) on a canvas placed at (50, 20), stroked 6 px wide
        self.assertAlmostEqual(x, 50 + 100 - left - 3, delta=0.2)
        self.assertAlmostEqual(y, 20 + 300 - ascent - 3, delta=0.2)
        self.assertAlmostEqual(w, left + right + 6, delta=0.2)
        self.assertAlmostEqual(h, ascent + descent + 6, delta=0.2)

    def test_boxes_follow_the_context_transform(self) -> None:
        left, right, ascent, descent = self.r.nums('big')
        x, y, w, h = self.items['big'].nums('box')
        self.assertAlmostEqual(x, 50 + 400 - 2 * left, delta=0.2)
        self.assertAlmostEqual(y, 20 + 400 - 2 * ascent, delta=0.2)
        self.assertAlmostEqual(w, 2 * (left + right), delta=0.2)
        self.assertAlmostEqual(h, 2 * (ascent + descent), delta=0.2)

    def test_hand_lettered_words_are_one_box_around_their_letters(self) -> None:
        x, y, w, h = self.items['spring'].nums('box')
        # centred on (200, 100) of the canvas, 60 px type
        self.assertAlmostEqual(x + w / 2, 250, delta=12)
        self.assertAlmostEqual(y + h / 2, 120, delta=12)
        self.assertGreater(w, 120)
        self.assertLess(h, 90)


@unittest.skipUnless(HAS_BROWSER, 'needs node and playwright')
class TracedPixelArtTest(unittest.TestCase):
    """Pixel.define / Pixel.place, the engine side of the pixel-art tool (pixel-art/ in this repo)."""

    r: Reading

    @classmethod
    def setUpClass(cls) -> None:
        cls.r = Reading.of(run_probe('pixel_art'))

    def test_each_cell_is_a_solid_block_of_its_colour_at_cell_times_scale(self) -> None:
        self.assertEqual(self.r.num('blocks'), 6)
        self.assertEqual(self.r.num('plainWrong'), 0)
        box = self.r.part('box')
        self.assertEqual((box.num('x'), box.num('y'), box.num('w'), box.num('h')), (5, 8, 24, 16))

    def test_flip_mirrors_the_cells(self) -> None:
        self.assertEqual(self.r.num('flipWrong'), 0)

    def test_an_unknown_name_says_how_to_make_the_art(self) -> None:
        self.assertIn('pixel-art', self.r.text('missing'))
        self.assertIn('probe-art', self.r.text('missing'))


if __name__ == '__main__':
    unittest.main()

@unittest.skipUnless(HAS_BROWSER, 'needs node and playwright')
class WhipPanTest(unittest.TestCase):
    def test_pan_mode_never_shows_the_bare_background_and_switches_at_the_middle(self) -> None:
        data = Reading({'r': run_probe('whip_pan')}).part('r')
        pan = data.parts('pan')
        for c in pan:
            with self.subTest(p=c.num('p')):
                self.assertLess(c.num('bare'), 0.01)
        self.assertEqual([c.text('side') for c in pan], ['a'] * 10 + ['b'] * 11)
        # the default mode is the one that leaves the middle frames bare
        self.assertGreater(max(c.num('bare') for c in data.parts('plain')), 0.05)
