"""Tests for qc: the SVG hygiene checks and the speech and caption comparisons.

    /opt/qc-venv/bin/python3 qc/test_qc.py      (or any Python with svgelements, pillow, numpy)
"""

from __future__ import annotations

import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import qc  # noqa: E402
import svglint  # noqa: E402

LEAF = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 600">
<rect width="600" height="600" fill="#F7F6EF"/>
<path d="M300 60C420 160 440 360 300 540C160 360 180 160 300 60Z" fill="#52664F"/>
<path d="M300 520V100" stroke="#F7F6EF" stroke-width="8" stroke-linecap="round" fill="none"/>
{veins}
</svg>"""


def lint(svg: str) -> list[svglint.Finding]:
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / "art.svg"
        path.write_text(svg)
        return svglint.lint(path)


def kinds(findings: list[svglint.Finding]) -> list[str]:
    return sorted(f.kind for f in findings)


def vein(d: str) -> str:
    return f'<path d="{d}" stroke="#F7F6EF" stroke-width="8" stroke-linecap="round" fill="none"/>'


class SvgLintTest(unittest.TestCase):
    def test_veins_that_end_on_the_midrib_are_clean(self) -> None:
        veins = vein("M300 300L380 240") + vein("M300 300L220 240")
        self.assertEqual(lint(LEAF.format(veins=veins)), [])

    def test_veins_that_stop_short_of_the_midrib_are_gaps(self) -> None:
        veins = vein("M316 300L380 240") + vein("M284 300L220 240")
        findings = lint(LEAF.format(veins=veins))
        self.assertEqual(kinds(findings), ["gap", "gap"])
        x, y, w, h = findings[0].region
        self.assertTrue(x < 316 < x + w and y < 300 < y + h, findings[0].region)

    def test_a_vein_drawn_through_the_midrib_is_an_overrun(self) -> None:
        findings = lint(LEAF.format(veins=vein("M285 310L380 240")))
        self.assertEqual(kinds(findings), ["overrun"])

    def test_a_midrib_that_pokes_out_of_the_leaf_is_an_overshoot(self) -> None:
        svg = LEAF.format(veins="").replace("M300 520V100", "M300 520V50")
        self.assertEqual(kinds(lint(svg)), ["overshoot"])

    def test_a_wide_deliberate_gap_is_not_flagged(self) -> None:
        self.assertEqual(lint(LEAF.format(veins=vein("M340 300L380 270"))), [])

    def test_guides_notes_and_rasters_are_found(self) -> None:
        extra = ('<!-- safe-area guide: remove before export -->'
                 '<rect x="10" y="10" width="580" height="200" fill="none" stroke="#FF8A32" stroke-dasharray="8 6"/>'
                 '<text x="20" y="580" font-family="sans-serif">DASHED BOX = 1546 × 423 SAFE AREA</text>'
                 '<image href="draft.png" x="0" y="0" width="600" height="600"/>'
                 '<path d="M10 10H40" stroke="#000" stroke-width="2" opacity="0"/>')
        found = kinds(lint(LEAF.format(veins=extra)))
        self.assertEqual(found.count("guide"), 3, found)
        self.assertIn("raster", found)
        self.assertIn("hidden", found)


class SpeechTest(unittest.TestCase):
    def test_numbers_compare_as_words(self) -> None:
        self.assertEqual(qc.tokens("It ground 500 pounds, 22% of {Resume|rezoom} [[cue]]it."),
                         ["it", "ground", "five", "hundred", "pounds", "twenty", "two", "percent", "of", "resume",
                          "it"])

    def test_word_error_rate_counts_each_change(self) -> None:
        rate, diffs = qc.compare("the wheel turns a shaft".split(), "the wheel turned a shaft today".split())
        self.assertAlmostEqual(rate, 2 / 5)
        self.assertEqual(len(diffs), 2)

    def test_a_stretched_word_is_timed_from_where_its_voice_starts(self) -> None:
        # MEDAA-428: music at 58 dB in the pause, the voice at 72 dB from 0.9 s; the recognizer starts the word at 0.0 s
        levels = [58.0] * 90 + [72.0] * 30
        self.assertAlmostEqual(qc.onset_in_levels(levels, 100, 0.0, 1.2), 0.9, delta=0.03)
        self.assertAlmostEqual(qc.onset_in_levels([70.0] * 50, 100, 0.1, 0.5), 0.1)  # voice from the start: unchanged
        click = [58.0] * 10 + [75.0] + [58.0] * 79 + [72.0] * 30  # a 10 ms click in the pause is not the onset
        self.assertAlmostEqual(qc.onset_in_levels(click, 100, 0.0, 1.2), 0.9, delta=0.03)

    def test_caption_problems(self) -> None:
        words = [qc.Word(w, s, s + 0.3) for w, s in
                 [("Water", 0.0), ("falls", 0.4), ("down.", 0.8), ("The", 2.0), ("wheel", 2.4), ("turns.", 2.8),
                  ("It", 4.0), ("grinds", 4.4), ("grain.", 4.8)]]
        cues = [qc.Cue(1, 0.0, 1.2, "Water falls down."),           # fine
                qc.Cue(2, 2.5, 2.8, "The wheel turns."),            # late, ends early, too short, too fast
                qc.Cue(3, 4.0, 5.3, "It grinds corn.")]             # wrong word
        problems = qc.caption_report(cues, words, max_chars=0, late=0.2, early=0.5)
        text = "\n".join(problems)
        self.assertNotIn("#1", text)
        self.assertIn("#2 2.50 s appears 0.50 s after \"The\"", text)
        self.assertIn("#2 2.50 s leaves 0.30 s before \"turns.\"", text)
        self.assertIn("#2 2.50 s on screen 0.30 s", text)
        self.assertIn("characters a second", text)
        self.assertIn("#3 4.00 s text: caption says \"corn\", audio has \"grain\"", text)

    def test_srt_parsing(self) -> None:
        cues = qc.parse_srt("1\n00:00:01,500 --> 00:00:03,000\nHello there.\n\n"
                            "2\n00:01:00,000 --> 00:01:02,250\nBye.\n")
        self.assertEqual([(c.start, c.end, c.text) for c in cues], [(1.5, 3.0, "Hello there."), (60.0, 62.25, "Bye.")])


class ContrastTest(unittest.TestCase):
    def test_black_on_white_is_21(self) -> None:
        self.assertAlmostEqual(qc.contrast_ratio("#000", "#ffffff"), 21.0, places=2)

    def test_brand_pair(self) -> None:
        self.assertAlmostEqual(qc.contrast_ratio("#52664F", "#F7F6EF"), 5.75, places=2)


if __name__ == "__main__":
    unittest.main()


class PhraseReportTest(unittest.TestCase):
    def cues(self, texts):
        return qc.parse_srt("".join(f"{i + 1}\n00:00:{i:02d},000 --> 00:00:{i:02d},900\n{t}\n\n" for i, t in enumerate(texts)))

    def test_flags_orphan_word_and_split_phrase(self):
        r = qc.phrase_report(self.cues(["If nothing", "changed,", "the pressure in", "its head would", "roughly triple."]))
        self.assertEqual(len(r), 3)
        self.assertIn('one word left alone: "changed,"', r[0])
        self.assertIn('after "in"', r[1])
        self.assertIn('after "would"', r[2])

    def test_whole_sentence_word_and_clean_breaks_pass(self):
        self.assertEqual(qc.phrase_report(self.cues(["It works.", "Yes.", "If nothing changed,", "the pressure rises."])), [])
