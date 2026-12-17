"""Tests for qc realmedia (realmedia.py and the command in qc.py): real photos and footage per chapter, from the
engine's record in timeline.json (MEDAA-429)."""

from __future__ import annotations

import json
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import realmedia  # noqa: E402

LONG = realmedia.Limits(min_items=2, max_gap=45.0, claim_share=1 / 3, claim_clip=30.0)


def timeline(chapters: list[tuple[str, float]], spans: list[dict], recorded: bool = True) -> dict:
    scenes, at = [], 0.0
    for title, secs in chapters:
        scenes.append({"id": title.lower(), "visual": title.lower(), "chapter": title, "start": at, "end": at + secs})
        at += secs
    tl: dict = {"duration": at, "fps": 30, "format": "long", "scenes": scenes}
    if recorded:
        tl["real_media"] = [{"aspect": "16:9", "kind": "photo", "source": "LOC", "owner": "free", **s} for s in spans]
        tl["real_media_aspects"] = ["16:9"]
    return tl


def span(id_: int, start: float, end: float, **kw: object) -> dict:
    return {"id": id_, "file": f"art/{id_}.jpg", "start": start, "end": end, **kw}


class AnalyseTest(unittest.TestCase):
    def test_chapters_with_two_items_and_short_gaps_pass(self) -> None:
        tl = timeline([("One", 60), ("Two", 60)],
                      [span(0, 5, 15), span(1, 40, 50), span(2, 70, 80), span(3, 100, 110)])
        r = realmedia.analyse(tl, 120, LONG, "16:9")
        self.assertFalse(r.failed, realmedia.report_lines(r))
        self.assertEqual([c.items for c in r.chapters], [2, 2])
        self.assertAlmostEqual(r.chapters[0].share, 20 / 60)
        self.assertEqual(r.chapters[0].longest_gap, (15, 40))

    def test_a_chapter_with_one_item_fails(self) -> None:
        tl = timeline([("One", 60), ("Two", 60)], [span(0, 5, 15), span(1, 40, 50), span(2, 70, 110)])
        r = realmedia.analyse(tl, 120, LONG, "16:9")
        self.assertTrue(r.failed)
        self.assertEqual(r.chapters[1].problems, ["1 real item, fewer than 2"])

    def test_a_long_stretch_without_real_media_fails_even_with_enough_items(self) -> None:
        tl = timeline([("One", 120)], [span(0, 0, 5), span(1, 6, 10)])
        r = realmedia.analyse(tl, 120, LONG, "16:9")
        self.assertEqual(r.chapters[0].problems, ["110.0 s with no real media, over 45 s"])

    def test_a_gap_across_a_chapter_break_is_reported_once(self) -> None:
        # 30 s open at the end of One and 30 s at the start of Two: neither chapter is over, the video is
        tl = timeline([("One", 60), ("Two", 60)], [span(0, 0, 10), span(1, 20, 30), span(2, 90, 100), span(3, 110, 120)])
        r = realmedia.analyse(tl, 120, LONG, "16:9")
        self.assertEqual([c.problems for c in r.chapters], [[], []])
        self.assertEqual(r.problems, ["30.0-90.0 s: 60.0 s with no real media, over 45 s (across a chapter break)"])

    def test_claim_risk_time_and_long_clips_fail(self) -> None:
        news = {"owner": "claim-risk", "kind": "footage", "in": 0, "out": 40}
        tl = timeline([("One", 90)], [span(0, 0, 35, **news), span(1, 35, 70, **news)])
        r = realmedia.analyse(tl, 90, LONG, "16:9")
        self.assertIn("claim-risk media 70.0 s, over 33% of the running time (30.0 s)", r.problems)
        self.assertEqual(sum("claim-risk clip" in p for p in r.problems), 2)

    def test_a_timeline_without_the_record_fails_with_a_note(self) -> None:
        r = realmedia.analyse(timeline([("One", 60)], [], recorded=False), 60, LONG, "16:9")
        self.assertTrue(r.failed)
        self.assertIn("records no real media", r.problems[0])

    def test_scenes_outside_chapters_need_no_items(self) -> None:
        tl = timeline([("One", 30)], [span(0, 0, 10), span(1, 15, 30)])
        tl["scenes"].append({"id": "card", "visual": "card", "chapter": None, "start": 30, "end": 33})
        r = realmedia.analyse(tl, 33, LONG, "16:9")
        self.assertFalse(r.failed, realmedia.report_lines(r))


@unittest.skipUnless(shutil.which("ffmpeg"), "needs ffmpeg")
class CommandTest(unittest.TestCase):
    def test_the_command_reads_the_format_limits_and_fails_a_bare_video(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "out").mkdir()
            (root / "build").mkdir()
            subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "color=black:s=64x36:r=30:d=200",
                            "-pix_fmt", "yuv420p", str(root / "out" / "v.mp4")], check=True)
            tl = timeline([("One", 100), ("Two", 100)], [span(0, 0, 50), span(1, 50, 100)])
            (root / "build" / "timeline.json").write_text(json.dumps(tl))
            res = subprocess.run([sys.executable, str(HERE / "qc.py"), "realmedia", str(root / "out" / "v.mp4")],
                                 capture_output=True, text=True)
            self.assertEqual(res.returncode, 1, res.stdout + res.stderr)
            self.assertIn("2 real items a chapter, no stretch over 45 s", res.stdout)
            self.assertIn("FAIL 1:40.0-3:20.0 Two: 0 items", res.stdout)
            res = subprocess.run([sys.executable, str(HERE / "qc.py"), "realmedia", str(root / "out" / "v.mp4"),
                                  "--min-items", "0", "--max-gap", "0"], capture_output=True, text=True)
            self.assertEqual(res.returncode, 0, res.stdout + res.stderr)


if __name__ == "__main__":
    unittest.main()
