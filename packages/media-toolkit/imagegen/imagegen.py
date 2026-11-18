#!/usr/bin/env python3
"""Generate a raster image with GPT Luna (through the Codex CLI) or Gemini.

    imagegen luna "A flat green leaf on off-white, no text" --out leaf.png
    imagegen gemini --aspect 16:9 --out frame.png < prompt.txt
    imagegen luna --ref sketch.png --out redraw.png "Redraw this as ..."
    imagegen status

Each image is written with a sidecar `<out>.json` (backend, model, prompt, reference
files with their SHA-256, size, time taken) and the same record in a PNG text chunk.

Backends:
  luna    gpt-6-luna's image tool, run through `codex exec`. Needs the Codex CLI and a Codex
          sign-in in CODEX_HOME (default ~/.codex). Included in the ChatGPT plan.
  gemini  Gemini image models over the Gemini API (default gemini-3.1-flash-image).
          The key comes from GEMINI_API_KEY, or from a KeePass vault entry
          "Google AI Studio - Gemini API". Billed per image to that Google account.

Exit codes: 0 ok, 1 generation failed, 2 backend not set up. Standard library only.
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import json
import os
import shutil
import struct
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
import zlib
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Optional, Sequence

LUNA_MODEL = "gpt-6-luna"
GEMINI_MODEL = "gemini-3.1-flash-image"
GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
VAULT_ENTRY = "Google AI Studio - Gemini API"
ASPECTS = ("1:1", "2:3", "3:2", "3:4", "4:3", "4:5", "5:4", "9:16", "16:9", "21:9")
DEFAULT_TIMEOUT = 600
LUNA_INSTRUCTIONS = """Use your image generation tool exactly once to make the image described below.
Do not run commands, read or write files, or ask questions. When the image is made, reply with only: done.
If you cannot make it, reply with one sentence saying why."""
# --verbatim: the text after "Image:" goes to the image tool word for word. When the Codex agent wrote its own image
# prompt from a description, pixel-art requests drifted into detailed high-resolution illustrations about half the
# time (the Heart Sun game's art pipeline), so tools that template their prompt ask for it unchanged.
LUNA_VERBATIM = """Use your image generation tool exactly once. Pass it the text after "Image:" as its prompt, word for word:
do not rewrite, shorten or extend it. Do not crop, downscale, recolor or post-process the result.
Do not run commands, read or write files, or ask questions. When the image is made, reply with only: done.
If you cannot make it, reply with one sentence saying why."""


class SetupError(Exception):
    """The backend is not configured on this machine (exit code 2)."""


class GenerationError(Exception):
    """The backend ran but produced no image (exit code 1)."""


@dataclass
class Reference:
    path: str
    sha256: str


@dataclass
class Record:
    backend: str
    model: str
    prompt: str
    aspect: Optional[str]
    references: list[Reference]
    output: str
    width: int
    height: int
    sha256: str
    seconds: float
    created: str
    details: dict[str, object] = field(default_factory=dict)


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def png_size(data: bytes) -> tuple[int, int]:
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return struct.unpack(">II", data[16:24])
    return 0, 0


def with_text_chunk(data: bytes, key: str, text: str) -> bytes:
    """Insert a PNG iTXt chunk before IEND; other formats are returned unchanged."""
    if data[:8] != b"\x89PNG\r\n\x1a\n" or not data.endswith(b"IEND\xaeB`\x82"):
        return data
    payload = key.encode("latin-1") + b"\x00\x00\x00\x00\x00" + text.encode("utf-8")
    chunk = struct.pack(">I", len(payload)) + b"iTXt" + payload
    chunk += struct.pack(">I", zlib.crc32(b"iTXt" + payload) & 0xFFFFFFFF)
    iend = len(data) - 12
    return data[:iend] + chunk + data[iend:]


def size_hint(aspect: Optional[str]) -> str:
    return f"\nAspect ratio: {aspect}." if aspect else ""


# ---------------------------------------------------------------- luna


def codex_home() -> Path:
    """The Codex sign-in imagegen uses: IMAGEGEN_CODEX_HOME, else the run's CODEX_HOME when it holds a sign-in
    (an agent that runs on Codex), else ~/.codex (this machine's own sign-in)."""
    explicit = os.environ.get("IMAGEGEN_CODEX_HOME")
    if explicit:
        return Path(explicit)
    run_home = os.environ.get("CODEX_HOME")
    if run_home and (Path(run_home) / "auth.json").exists():
        return Path(run_home)
    return Path.home() / ".codex"


def luna(prompt: str, refs: Sequence[Path], aspect: Optional[str],
         timeout: int, verbatim: bool = False) -> tuple[bytes, str, dict[str, object]]:
    codex = shutil.which("codex")
    if not codex:
        raise SetupError("imagegen luna: Codex is not installed on this machine (the `codex` CLI is not on PATH), so "
                         "luna cannot draw. Use `imagegen gemini` (it needs GEMINI_API_KEY), or draw the asset as SVG.")
    home = codex_home()
    if not (home / "auth.json").exists():
        raise SetupError(
            f"imagegen luna: Codex is not signed in on this machine (no auth.json in {home}), so luna cannot draw.\n"
            "Codex signs in once with `codex login --device-auth` (imagegen/README.md). Until then use "
            "`imagegen gemini` (it needs GEMINI_API_KEY), or draw the asset as SVG.")
    env = dict(os.environ, CODEX_HOME=str(home), HINDSIGHT_DISABLED="true")
    with tempfile.TemporaryDirectory(prefix="imagegen-") as work:
        command = [codex, "exec", "--json", "--skip-git-repo-check", "--ephemeral", "--ignore-user-config",
                   "--disable", "hooks", "--sandbox", "read-only", "--model", LUNA_MODEL, "--cd", work]
        for ref in refs:
            command += ["--image", str(ref)]
        command.append("-")
        text = f"{LUNA_VERBATIM if verbatim else LUNA_INSTRUCTIONS}\n\nImage:\n{prompt}{size_hint(aspect)}"
        try:
            proc = subprocess.run(command, input=text, capture_output=True, text=True, env=env, timeout=timeout)
        except subprocess.TimeoutExpired:
            raise GenerationError(f"imagegen luna: no image after {timeout} s") from None
    thread, messages = "", []
    for line in proc.stdout.splitlines():
        try:
            event = json.loads(line)
        except json.JSONDecodeError:
            continue
        if event.get("type") == "thread.started":
            thread = str(event.get("thread_id", ""))
        item = event.get("item") or {}
        if event.get("type") == "item.completed" and item.get("type") == "agent_message":
            messages.append(str(item.get("text", "")))
        if event.get("type") in ("error", "turn.failed"):
            messages.append(json.dumps(event.get("error") or event.get("message") or event))
    folder = home / "generated_images" / thread if thread else None
    images = sorted(folder.glob("*.png"), key=lambda p: p.stat().st_mtime) if folder and folder.is_dir() else []
    if not images:
        said = " ".join(messages[-2:]).strip() or proc.stderr.strip()[-600:] or f"codex exited {proc.returncode}"
        if any(word in said.lower() for word in ("login", "401", "unauthorized", "authentication")):
            raise SetupError(f"imagegen luna: the Codex sign-in in {home} does not work ({said}). Codex signs in "
                             "again with `codex login --device-auth`. Until then use `imagegen gemini`, or draw the "
                             "asset as SVG.")
        raise GenerationError(f"imagegen luna: no image was made. Codex said: {said}")
    data = images[-1].read_bytes()
    shutil.rmtree(folder, ignore_errors=True)  # the copy at --out is the record; keep the Codex folder small
    return data, LUNA_MODEL, {"codex_thread": thread, "images_made": len(images)}


# ---------------------------------------------------------------- gemini


def gemini_key() -> str:
    key = os.environ.get("GEMINI_API_KEY", "").strip()
    if key:
        return key
    entry = os.environ.get("IMAGEGEN_GEMINI_VAULT_ENTRY", VAULT_ENTRY)
    vault = shutil.which("vault")
    if vault and os.environ.get("KEEPASS_DB"):
        proc = subprocess.run([vault, "get-password", entry], capture_output=True, text=True)
        if proc.returncode == 0 and proc.stdout.strip():
            return proc.stdout.strip()
    raise SetupError("imagegen gemini: GEMINI_API_KEY is not set, so gemini cannot draw. Use `imagegen luna` when "
                     "Codex is signed in, or draw the asset as SVG.")


def gemini(prompt: str, refs: Sequence[Path], aspect: Optional[str], model: str, size: str,
           timeout: int) -> tuple[bytes, str, dict[str, object]]:
    parts: list[dict[str, object]] = [{"text": prompt}]
    for ref in refs:
        mime = "image/jpeg" if ref.suffix.lower() in (".jpg", ".jpeg") else "image/png"
        parts.append({"inlineData": {"mimeType": mime, "data": base64.b64encode(ref.read_bytes()).decode()}})
    config: dict[str, object] = {"responseModalities": ["IMAGE"]}
    image_config: dict[str, str] = {"imageSize": size}
    if aspect:
        image_config["aspectRatio"] = aspect
    config["imageConfig"] = image_config
    body = json.dumps({"contents": [{"parts": parts}], "generationConfig": config}).encode()
    request = urllib.request.Request(GEMINI_URL.format(model=model), data=body, headers={
        "x-goog-api-key": gemini_key(), "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            reply = json.loads(response.read())
    except urllib.error.HTTPError as err:
        try:
            message = str(json.loads(err.read()).get("error", {}).get("message", err.reason))
        except (json.JSONDecodeError, AttributeError):
            message = str(err.reason)
        first = message.splitlines()[0][:300]
        if err.code == 429 and "free_tier" in message:
            raise SetupError("imagegen gemini: the Google AI Studio account has no paid quota for image models "
                             f"(billing is off, free tier allows 0 images). Google said: {first}") from None
        if err.code in (401, 403):
            raise SetupError(f"imagegen gemini: the API key was refused (HTTP {err.code}): {first}") from None
        raise GenerationError(f"imagegen gemini: HTTP {err.code}: {first}") from None
    except (urllib.error.URLError, OSError) as err:
        raise GenerationError(f"imagegen gemini: Gemini API unreachable: {err}") from None
    notes: list[str] = []
    for candidate in reply.get("candidates", []):
        for part in (candidate.get("content") or {}).get("parts", []):
            inline = part.get("inlineData")
            if inline and str(inline.get("mimeType", "")).startswith("image/"):
                return base64.b64decode(inline["data"]), model, {
                    "model_version": reply.get("modelVersion"), "usage": reply.get("usageMetadata"),
                    "mime_type": inline.get("mimeType")}
            if "text" in part:
                notes.append(str(part["text"]))
        if candidate.get("finishReason") not in (None, "STOP"):
            notes.append(f"finishReason {candidate.get('finishReason')}")
    feedback = reply.get("promptFeedback")
    if feedback:
        notes.append(json.dumps(feedback))
    raise GenerationError(f"imagegen gemini: no image in the reply. {' '.join(notes)[:600]}")


# ---------------------------------------------------------------- commands


def read_prompt(args: argparse.Namespace) -> str:
    prompt = " ".join(args.prompt).strip() if args.prompt else ""
    if not prompt and not sys.stdin.isatty():
        prompt = sys.stdin.read().strip()
    if not prompt:
        raise SystemExit("imagegen: give the prompt as an argument or on stdin")
    return prompt


def output_path(out: Path, data: bytes) -> Path:
    if data[:3] == b"\xff\xd8\xff" and out.suffix.lower() == ".png":
        return out.with_suffix(".jpg")
    return out


def generate(args: argparse.Namespace) -> int:
    prompt = read_prompt(args)
    refs = [Path(r) for r in args.ref]
    for ref in refs:
        if not ref.is_file():
            raise SystemExit(f"imagegen: reference {ref} does not exist")
    started = time.monotonic()
    try:
        if args.backend == "luna":
            data, model, details = luna(prompt, refs, args.aspect, args.timeout, args.verbatim)
        else:
            data, model, details = gemini(prompt, refs, args.aspect, args.model or GEMINI_MODEL, args.size,
                                          args.timeout)
    except SetupError as err:
        print(err, file=sys.stderr)
        return 2
    except GenerationError as err:
        print(err, file=sys.stderr)
        return 1
    out = output_path(Path(args.out), data)
    out.parent.mkdir(parents=True, exist_ok=True)
    width, height = png_size(data)
    record = Record(backend=args.backend, model=model, prompt=prompt, aspect=args.aspect,
                    references=[Reference(str(r), sha256(r)) for r in refs], output=out.name, width=width,
                    height=height, sha256="", seconds=round(time.monotonic() - started, 1),
                    created=time.strftime("%Y-%m-%dT%H:%M:%S%z"), details=details)
    meta = {k: v for k, v in asdict(record).items() if k != "sha256"}
    data = with_text_chunk(data, "imagegen", json.dumps(meta))
    out.write_bytes(data)
    record.sha256 = hashlib.sha256(data).hexdigest()
    Path(f"{out}.json").write_text(json.dumps(asdict(record), indent=1) + "\n")
    print(f"{out} ({width}x{height}, {args.backend} {model}, {record.seconds} s); record in {out}.json")
    return 0


def status(_: argparse.Namespace) -> int:
    ready = True
    home = codex_home()
    if not shutil.which("codex"):
        print("luna: not ready, Codex is not installed (the codex CLI is not on PATH)")
        ready = False
    elif (home / "auth.json").exists():
        print(f"luna: Codex is signed in ({home})")
    else:
        print(f"luna: not ready, Codex is not signed in (no auth.json in {home}; see imagegen/README.md)")
        ready = False
    try:
        gemini_key()
        print("gemini: key found (billing is checked only when an image is requested)")
    except SetupError as err:
        print(f"gemini: not ready, {err}")
        ready = False
    return 0 if ready else 2


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = argparse.ArgumentParser(prog="imagegen", description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="command", required=True)
    for backend in ("luna", "gemini"):
        p = sub.add_parser(backend, help=f"generate with {backend}")
        p.add_argument("prompt", nargs="*", help="the prompt (or on stdin)")
        p.add_argument("--out", required=True, help="output file (.png)")
        p.add_argument("--ref", action="append", default=[], help="reference image to follow or edit (repeatable)")
        p.add_argument("--aspect", choices=ASPECTS, help="aspect ratio")
        p.add_argument("--timeout", type=int, default=DEFAULT_TIMEOUT, help="seconds (default 600)")
        if backend == "luna":
            p.add_argument("--verbatim", action="store_true",
                           help="pass the prompt to the image tool word for word (for templated prompts)")
        if backend == "gemini":
            p.add_argument("--model", help=f"Gemini image model (default {GEMINI_MODEL}; gemini-3-pro-image is "
                                           "slower and costs more, for detailed layouts and text)")
            p.add_argument("--size", choices=("1K", "2K", "4K"), default="1K", help="output size (default 1K)")
        p.set_defaults(func=generate, backend=backend)
    s = sub.add_parser("status", help="which backends are ready")
    s.set_defaults(func=status)
    args = parser.parse_args(argv)
    return int(args.func(args))


if __name__ == "__main__":
    sys.exit(main())
