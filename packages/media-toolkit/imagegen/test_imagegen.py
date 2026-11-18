"""Tests for imagegen. The Codex CLI and the Gemini API are replaced by fakes at their boundary.

    python3 tools/imagegen/test_imagegen.py
"""

from __future__ import annotations

import base64
import contextlib
import io
import json
import os
import struct
import sys
import tempfile
import unittest
import urllib.error
import zlib
from pathlib import Path
from typing import Iterator
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
import imagegen  # noqa: E402


def tiny_png(width: int = 3, height: int = 2) -> bytes:
    def chunk(kind: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)
    raw = b"".join(b"\x00" + b"\xff\x00\x00" * width for _ in range(height))
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b""))


def chunks(data: bytes) -> list[tuple[bytes, bytes]]:
    out, i = [], 8
    while i < len(data):
        (length,) = struct.unpack(">I", data[i:i + 4])
        kind, body = data[i + 4:i + 8], data[i + 8:i + 8 + length]
        (crc,) = struct.unpack(">I", data[i + 8 + length:i + 12 + length])
        assert crc == zlib.crc32(kind + body) & 0xFFFFFFFF, f"bad CRC in {kind!r}"
        out.append((kind, body))
        i += 12 + length
    return out


FAKE_CODEX = """#!/usr/bin/env python3
import json, os, sys, pathlib
prompt = sys.stdin.read()
pathlib.Path(os.environ["FAKE_LOG"]).write_text(json.dumps({"argv": sys.argv[1:], "prompt": prompt,
    "hindsight": os.environ.get("HINDSIGHT_DISABLED"), "home": os.environ.get("CODEX_HOME")}))
print(json.dumps({"type": "thread.started", "thread_id": "t-1"}))
if os.environ.get("FAKE_MODE") == "refuse":
    print(json.dumps({"type": "item.completed", "item": {"type": "agent_message", "text": "I can't make that."}}))
    sys.exit(0)
folder = pathlib.Path(os.environ["CODEX_HOME"]) / "generated_images" / "t-1"
folder.mkdir(parents=True)
(folder / "exec-1.png").write_bytes(bytes.fromhex(os.environ["FAKE_PNG"]))
print(json.dumps({"type": "item.completed", "item": {"type": "agent_message", "text": "done"}}))
"""


class ImagegenTest(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = Path(tempfile.mkdtemp())
        self.home = self.tmp / "codex-home"
        self.home.mkdir()
        bindir = self.tmp / "bin"
        bindir.mkdir()
        codex = bindir / "codex"
        codex.write_text(FAKE_CODEX)
        codex.chmod(0o755)
        self.env = mock.patch.dict(os.environ, {
            "PATH": f"{bindir}{os.pathsep}{os.environ['PATH']}", "IMAGEGEN_CODEX_HOME": str(self.home),
            "FAKE_LOG": str(self.tmp / "codex-call.json"), "FAKE_PNG": tiny_png().hex(), "GEMINI_API_KEY": "k-test"})
        self.env.start()

    def tearDown(self) -> None:
        self.env.stop()

    def run_cli(self, *argv: str) -> tuple[int, str, str]:
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = imagegen.main(list(argv))
        return code, out.getvalue(), err.getvalue()

    def test_luna_without_login_explains_the_device_login(self) -> None:
        code, _, err = self.run_cli("luna", "--out", str(self.tmp / "a.png"), "a leaf")
        self.assertEqual(code, 2)
        self.assertIn("codex login --device-auth", err)
        self.assertFalse((self.tmp / "a.png").exists())

    def test_luna_writes_image_record_and_cleans_up(self) -> None:
        (self.home / "auth.json").write_text("{}")
        ref = self.tmp / "ref.png"
        ref.write_bytes(tiny_png())
        out = self.tmp / "out" / "leaf.png"
        code, stdout, _ = self.run_cli("luna", "--aspect", "16:9", "--ref", str(ref), "--out", str(out), "a leaf")
        self.assertEqual(code, 0, stdout)
        record = json.loads(Path(f"{out}.json").read_text())
        self.assertEqual((record["backend"], record["model"], record["prompt"]), ("luna", "gpt-6-luna", "a leaf"))
        self.assertEqual((record["width"], record["height"], record["aspect"]), (3, 2, "16:9"))
        self.assertEqual(record["references"][0]["path"], str(ref))
        data = out.read_bytes()
        kinds = [k for k, _ in chunks(data)]
        self.assertEqual(kinds[-2:], [b"iTXt", b"IEND"])
        self.assertIn(b'"prompt": "a leaf"', dict(chunks(data))[b"iTXt"])
        self.assertEqual(record["sha256"], __import__("hashlib").sha256(data).hexdigest())
        self.assertFalse((self.home / "generated_images" / "t-1").exists())
        call = json.loads((self.tmp / "codex-call.json").read_text())
        self.assertEqual(call["hindsight"], "true")
        self.assertEqual(call["home"], str(self.home))
        for flag in ("--ephemeral", "--ignore-user-config", "hooks", "read-only", "gpt-6-luna", str(ref)):
            self.assertIn(flag, call["argv"])
        self.assertIn("Aspect ratio: 16:9", call["prompt"])

    def test_luna_verbatim_tells_codex_to_pass_the_prompt_unchanged(self) -> None:
        (self.home / "auth.json").write_text("{}")
        prompts = {}
        for flag in ([], ["--verbatim"]):
            code, stdout, _ = self.run_cli("luna", *flag, "--out", str(self.tmp / f"v{len(flag)}.png"), "a 64x64 sprite")
            self.assertEqual(code, 0, stdout)
            prompts[bool(flag)] = json.loads((self.tmp / "codex-call.json").read_text())["prompt"]
        self.assertIn("word for word", prompts[True])
        self.assertNotIn("word for word", prompts[False])
        self.assertTrue(prompts[True].endswith("Image:\na 64x64 sprite"))

    def test_luna_refusal_is_a_generation_error_with_the_reason(self) -> None:
        (self.home / "auth.json").write_text("{}")
        with mock.patch.dict(os.environ, {"FAKE_MODE": "refuse"}):
            code, _, err = self.run_cli("luna", "--out", str(self.tmp / "b.png"), "something")
        self.assertEqual(code, 1)
        self.assertIn("I can't make that.", err)

    @contextlib.contextmanager
    def gemini_reply(self, reply: object = None, error: urllib.error.HTTPError | None = None) -> Iterator[mock.Mock]:
        def fake(request: object, timeout: float) -> object:
            if error is not None:
                raise error
            response = mock.MagicMock()
            response.__enter__.return_value.read.return_value = json.dumps(reply).encode()
            return response
        with mock.patch.object(imagegen.urllib.request, "urlopen", side_effect=fake) as patched:
            yield patched

    def test_gemini_saves_the_inline_image(self) -> None:
        reply = {"candidates": [{"content": {"parts": [{"inlineData": {
            "mimeType": "image/png", "data": base64.b64encode(tiny_png(4, 4)).decode()}}]}, "finishReason": "STOP"}],
            "modelVersion": "gemini-3.1-flash-image"}
        out = self.tmp / "g.png"
        with self.gemini_reply(reply) as patched:
            code, _, err = self.run_cli("gemini", "--aspect", "1:1", "--out", str(out), "a leaf")
        self.assertEqual(code, 0, err)
        request = patched.call_args.args[0]
        self.assertEqual(request.get_header("X-goog-api-key"), "k-test")
        body = json.loads(request.data)
        self.assertEqual(body["generationConfig"]["imageConfig"], {"imageSize": "1K", "aspectRatio": "1:1"})
        self.assertEqual(json.loads(Path(f"{out}.json").read_text())["width"], 4)

    def test_gemini_without_billing_says_so(self) -> None:
        message = json.dumps({"error": {"message": "Quota exceeded for metric: "
                                                   "generate_content_free_tier_input_token_count, limit: 0"}})
        error = urllib.error.HTTPError("u", 429, "Too Many Requests", {}, io.BytesIO(message.encode()))  # type: ignore[arg-type]
        with self.gemini_reply(error=error):
            code, _, err = self.run_cli("gemini", "--out", str(self.tmp / "g.png"), "a leaf")
        self.assertEqual(code, 2)
        self.assertIn("billing", err)

    def test_gemini_reply_without_image_is_a_failure(self) -> None:
        reply = {"candidates": [{"content": {"parts": [{"text": "No."}]}, "finishReason": "SAFETY"}]}
        with self.gemini_reply(reply):
            code, _, err = self.run_cli("gemini", "--out", str(self.tmp / "g.png"), "a leaf")
        self.assertEqual(code, 1)
        self.assertIn("SAFETY", err)

    def test_gemini_key_missing(self) -> None:
        with mock.patch.dict(os.environ, {"GEMINI_API_KEY": "", "KEEPASS_DB": ""}):
            code, _, err = self.run_cli("gemini", "--out", str(self.tmp / "g.png"), "a leaf")
        self.assertEqual(code, 2)
        self.assertIn("GEMINI_API_KEY is not set", err)

    def test_luna_without_codex_says_codex_is_not_installed(self) -> None:
        with mock.patch.object(imagegen.shutil, "which", lambda name: None):
            code, _, err = self.run_cli("luna", "--out", str(self.tmp / "a.png"), "a leaf")
            self.assertEqual(code, 2)
            self.assertIn("Codex is not installed on this machine", err)
            code, out, _ = self.run_cli("status")
        self.assertEqual(code, 2)
        self.assertIn("luna: not ready, Codex is not installed", out)


if __name__ == "__main__":
    unittest.main()
