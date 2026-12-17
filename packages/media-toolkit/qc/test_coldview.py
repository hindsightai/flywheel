"""Tests for qc coldview with a fake HTTP layer and a fake transcoder. No network, no ffmpeg.

    python3 qc/test_coldview.py
"""

from __future__ import annotations

import base64
import json
import sys
import tempfile
import unittest
from collections.abc import Mapping
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import coldview  # noqa: E402

import engine_path  # noqa: E402,F401
import formats  # noqa: E402

SHORT = formats.profile("short").coldview_prompt

GOOD = {"summary": "Why a mantis shrimp punch boils water.", "lost_at": None, "lost_reason": "",
        "payoff_at": "00:41", "keep_watching": True, "rewatch": False, "clarity": 4, "hook": 5, "pacing": 4}


def gemini_reply(result: Mapping[str, object]) -> bytes:
    return json.dumps({"candidates": [{"content": {"parts": [{"text": json.dumps(result)}]}}]}).encode()


class FakeHttp:
    def __init__(self, status: int, body: bytes) -> None:
        self.status = status
        self.body = body
        self.requests: list[tuple[str, dict[str, object], dict[str, str]]] = []

    def __call__(self, url: str, payload: bytes, headers: dict[str, str]) -> coldview.HttpResponse:
        self.requests.append((url, obj(json.loads(payload)), headers))
        return coldview.HttpResponse(self.status, self.body)


def obj(value: object) -> dict[str, object]:
    assert isinstance(value, dict)
    return {str(k): v for k, v in value.items()}


def parts(payload: dict[str, object]) -> list[dict[str, object]]:
    contents = payload["contents"]
    assert isinstance(contents, list)
    found = obj(contents[0])["parts"]
    assert isinstance(found, list)
    return [obj(p) for p in found]


def no_transcode(source: Path, target: Path, duration: float) -> None:
    raise AssertionError("a small video must be sent as it is")


class ColdviewTest(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.video = Path(self.tmp.name) / "short.mp4"
        self.video.write_bytes(b"\x00\x00\x00\x18ftypmp42 fake video")

    def tearDown(self) -> None:
        self.tmp.cleanup()

    def view(self, http: FakeHttp) -> coldview.ColdView:
        return coldview.cold_view(self.video, api_key="k-test", duration=58.0, opening=SHORT, http=http,
                                  transcode=no_transcode)

    def test_sends_only_the_video_and_the_cold_prompt_in_one_request(self) -> None:
        http = FakeHttp(200, gemini_reply(GOOD))
        self.view(http)
        self.assertEqual(len(http.requests), 1)
        url, payload, headers = http.requests[0]
        self.assertIn("/models/gemini-3.8-flash:generateContent", url)
        self.assertEqual(headers["x-goog-api-key"], "k-test")
        self.assertNotIn("k-test", url)
        sent = parts(payload)
        inline = obj(sent[0]["inline_data"])
        self.assertEqual(inline["mime_type"], "video/mp4")
        self.assertEqual(base64.b64decode(str(inline["data"])), self.video.read_bytes())
        self.assertIn("You scrolled onto this Short with no idea what it is about", str(sent[1]["text"]))
        self.assertEqual(len(sent), 2)
        self.assertEqual(obj(payload["generationConfig"])["response_mime_type"], "application/json")

    def test_a_clear_video_passes(self) -> None:
        result = self.view(FakeHttp(200, gemini_reply(GOOD)))
        self.assertEqual(result.problems(), [])

    def test_low_clarity_needs_changes(self) -> None:
        result = self.view(FakeHttp(200, gemini_reply({**GOOD, "clarity": 3})))
        self.assertEqual(result.problems(), ["clarity 3 is under 4"])

    def test_lost_before_the_payoff_needs_changes_with_the_timestamp(self) -> None:
        reply = {**GOOD, "lost_at": "00:12", "lost_reason": "the arm diagram has no label"}
        problems = self.view(FakeHttp(200, gemini_reply(reply))).problems()
        self.assertEqual(len(problems), 1)
        self.assertIn("00:12", problems[0])
        self.assertIn("before the payoff at 00:41", problems[0])

    def test_lost_after_the_payoff_is_only_a_note(self) -> None:
        reply = {**GOOD, "lost_at": "00:50", "lost_reason": "the outro drags"}
        self.assertEqual(self.view(FakeHttp(200, gemini_reply(reply))).problems(), [])

    def test_lost_with_no_payoff_needs_changes(self) -> None:
        reply = {**GOOD, "lost_at": "00:20", "lost_reason": "never says why", "payoff_at": None}
        self.assertEqual(len(self.view(FakeHttp(200, gemini_reply(reply))).problems()), 1)

    def test_rate_limit_is_a_clear_error(self) -> None:
        http = FakeHttp(429, b'{"error": {"status": "RESOURCE_EXHAUSTED"}}')
        with self.assertRaisesRegex(coldview.RateLimited, "429"):
            self.view(http)
        self.assertEqual(len(http.requests), 1)

    def test_an_overloaded_model_says_to_run_again_later(self) -> None:
        http = FakeHttp(503, b'{"error": {"message": "high demand"}}')
        with self.assertRaisesRegex(coldview.ColdviewError, "HTTP 503.*nothing was checked.*again"):
            self.view(http)
        self.assertEqual(len(http.requests), 1)

    def test_other_http_errors_name_the_status(self) -> None:
        with self.assertRaisesRegex(coldview.ColdviewError, "HTTP 400"):
            self.view(FakeHttp(400, b'{"error": {"message": "bad video"}}'))

    def test_a_reply_missing_a_score_is_refused(self) -> None:
        reply = {k: v for k, v in GOOD.items() if k != "hook"}
        with self.assertRaisesRegex(coldview.ColdviewError, "hook"):
            self.view(FakeHttp(200, gemini_reply(reply)))

    def test_a_score_out_of_range_is_refused(self) -> None:
        with self.assertRaisesRegex(coldview.ColdviewError, "pacing"):
            self.view(FakeHttp(200, gemini_reply({**GOOD, "pacing": 7})))

    def test_a_blocked_prompt_is_an_error(self) -> None:
        body = json.dumps({"promptFeedback": {"blockReason": "SAFETY"}}).encode()
        with self.assertRaisesRegex(coldview.ColdviewError, "SAFETY"):
            self.view(FakeHttp(200, body))

    def test_a_large_video_is_shrunk_before_sending(self) -> None:
        shrunk: list[Path] = []

        def transcode(source: Path, target: Path, duration: float) -> None:
            target.write_bytes(b"small copy")
            shrunk.append(target)

        http = FakeHttp(200, gemini_reply(GOOD))
        coldview.cold_view(self.video, api_key="k", duration=58.0, opening=SHORT, http=http, transcode=transcode,
                           inline_limit=16)
        inline = obj(parts(http.requests[0][1])[0]["inline_data"])
        self.assertEqual(base64.b64decode(str(inline["data"])), b"small copy")
        self.assertEqual(len(shrunk), 1)

    def test_each_format_gets_its_own_opening_and_the_same_questions(self) -> None:
        for fmt in formats.NAMES:
            http = FakeHttp(200, gemini_reply(GOOD))
            opening = formats.profile(fmt).coldview_prompt
            coldview.cold_view(self.video, api_key="k", duration=420.0, opening=opening, http=http,
                               transcode=no_transcode)
            text = str(parts(http.requests[0][1])[1]["text"])
            self.assertTrue(text.startswith(opening))
            self.assertIn(coldview.QUESTIONS, text)

    def test_missing_key_is_an_error(self) -> None:
        with self.assertRaisesRegex(coldview.ColdviewError, "GEMINI_API_KEY"):
            coldview.api_key_from({})


if __name__ == "__main__":
    unittest.main()


class FormatFromTheBuildTest(unittest.TestCase):
    """qc coldview, like every qc check that differs by format, reads the format the build recorded."""

    def test_the_opening_is_the_format_in_the_timeline_not_a_guess_from_the_length(self) -> None:
        import os
        import subprocess
        from unittest import mock

        import qc
        seen: list[str] = []

        def fake(video: Path, *, api_key: str, duration: float, opening: str, **_: object) -> coldview.ColdView:
            seen.append(opening)
            return coldview.parse_reply(gemini_reply(GOOD))

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "build").mkdir()
            (root / "out").mkdir()
            (root / "build" / "timeline.json").write_text(json.dumps({"format": "long", "duration": 2}))
            video = root / "out" / "v.mp4"
            subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "color=black:s=108x192:d=2", "-pix_fmt",
                            "yuv420p", str(video)], check=True)
            with mock.patch.object(coldview, "cold_view", fake), mock.patch.dict(os.environ, {"GEMINI_API_KEY": "k"}):
                qc.main(["coldview", str(video)])
        # a 2 s vertical video, recorded as long form, gets the long-form opening
        self.assertEqual(seen, [formats.profile("long").coldview_prompt])
