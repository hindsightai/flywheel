"""Cold-viewer check: what a viewer who knows nothing about a video makes of it.

Sends only the finished video to Gemini, as one request, with a prompt that puts the model in
the place of someone who scrolled onto it, and reads back a one-sentence summary, the first
moment the viewer got lost or bored, whether they would keep watching and rewatch, and 1 to 5
scores for clarity, hook, and pacing. `qc coldview` is the command; this module holds the
request, the reply parsing, and the verdict. Standard library only, so the tests run anywhere.

The key comes from GEMINI_API_KEY (the Media Network runner has it bound). A video too large to
send inline is first shrunk with ffmpeg; it is still one request.
"""

from __future__ import annotations

import base64
import json
import re
import subprocess
import tempfile
import urllib.error
import urllib.request
from collections.abc import Callable, Mapping
from dataclasses import asdict, dataclass
from pathlib import Path

MODEL = "gemini-3.8-flash"
URL = "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
# Inline data must keep the whole request under 20 MB, and base64 adds a third.
INLINE_LIMIT = 14 * 1024 * 1024
TIMEOUT_SECONDS = 600  # a busy model took over two minutes on a 72 s Short
SCORES = ("clarity", "hook", "pacing")
PASS_CLARITY = 4

QUESTIONS = """\
Answer as that viewer, honestly, about this video alone:
- summary: one sentence on what the video was about, as you understood it.
- lost_at: the first moment (MM:SS) you got lost, confused, or bored enough to think about leaving; null if that never happened.
- lost_reason: what was on screen and being said at that moment, and why it lost you; empty when lost_at is null.
- payoff_at: the moment (MM:SS) the video delivers what its opening promised; null if it never does.
- keep_watching: would you have kept watching to the end?
- rewatch: would you watch it again or let it loop?
- clarity, hook, pacing: 1 (poor) to 5 (excellent) for how easy it was to follow, how strongly the first two seconds made you stay, and whether it moved at the right speed.
Reply with the JSON object only."""


_TEXT: dict[str, object] = {"type": "STRING"}
_STAMP: dict[str, object] = {"type": "STRING", "nullable": True, "description": "MM:SS, or null"}
_FLAG: dict[str, object] = {"type": "BOOLEAN"}
_SCORE: dict[str, object] = {"type": "INTEGER", "description": "1 to 5"}
FIELDS: dict[str, dict[str, object]] = {
    "summary": _TEXT, "lost_at": _STAMP, "lost_reason": _TEXT, "payoff_at": _STAMP, "keep_watching": _FLAG,
    "rewatch": _FLAG, "clarity": _SCORE, "hook": _SCORE, "pacing": _SCORE,
}
SCHEMA: dict[str, object] = {"type": "OBJECT", "properties": FIELDS, "required": list(FIELDS),
                             "propertyOrdering": list(FIELDS)}


class ColdviewError(Exception):
    pass


class RateLimited(ColdviewError):
    pass


@dataclass(frozen=True)
class HttpResponse:
    status: int
    body: bytes


# (url, JSON payload, headers) -> response. The tests pass a fake; the real one is urllib_http.
Http = Callable[[str, bytes, dict[str, str]], HttpResponse]
# (source, target, duration in seconds): write a smaller copy of source to target.
Transcode = Callable[[Path, Path, float], None]


def seconds(stamp: str) -> float:
    """`MM:SS` or `H:MM:SS` (fractions allowed) as seconds."""
    if not re.fullmatch(r"\d+(:\d{1,2}){1,2}(\.\d+)?", stamp.strip()):
        raise ColdviewError(f"timestamp {stamp!r} is not MM:SS")
    total = 0.0
    for part in stamp.strip().split(":"):
        total = total * 60 + float(part)
    return total


@dataclass(frozen=True)
class ColdView:
    summary: str
    lost_at: str | None
    lost_reason: str
    payoff_at: str | None
    keep_watching: bool
    rewatch: bool
    clarity: int
    hook: int
    pacing: int

    def lost_before_payoff(self) -> bool:
        if self.lost_at is None:
            return False
        return self.payoff_at is None or seconds(self.lost_at) < seconds(self.payoff_at)

    def problems(self) -> list[str]:
        """What makes the video fail the check: clarity under 4, or a viewer lost before the payoff."""
        found = []
        if self.clarity < PASS_CLARITY:
            found.append(f"clarity {self.clarity} is under {PASS_CLARITY}")
        if self.lost_before_payoff():
            payoff = f"before the payoff at {self.payoff_at}" if self.payoff_at else "and found no payoff"
            found.append(f"viewer lost at {self.lost_at}, {payoff}: {self.lost_reason}")
        return found

    def to_json(self) -> dict[str, object]:
        return asdict(self)


def _field(data: Mapping[str, object], name: str) -> object:
    if name not in data:
        raise ColdviewError(f"Gemini's reply has no {name}")
    return data[name]


def _text(data: Mapping[str, object], name: str) -> str:
    value = _field(data, name)
    if not isinstance(value, str):
        raise ColdviewError(f"Gemini's {name} is not text: {value!r}")
    return value.strip()


def _stamp(data: Mapping[str, object], name: str) -> str | None:
    value = _field(data, name)
    if value is None or (isinstance(value, str) and value.strip().lower() in ("", "null", "none")):
        return None
    if not isinstance(value, str):
        raise ColdviewError(f"Gemini's {name} is not a timestamp: {value!r}")
    seconds(value)
    return value.strip()


def _flag(data: Mapping[str, object], name: str) -> bool:
    value = _field(data, name)
    if not isinstance(value, bool):
        raise ColdviewError(f"Gemini's {name} is not true or false: {value!r}")
    return value


def _score(data: Mapping[str, object], name: str) -> int:
    value = _field(data, name)
    if isinstance(value, bool) or not isinstance(value, int) or not 1 <= value <= 5:
        raise ColdviewError(f"Gemini's {name} score is not 1 to 5: {value!r}")
    return value


def parse_reply(body: bytes) -> ColdView:
    try:
        reply = json.loads(body)
    except json.JSONDecodeError as err:
        raise ColdviewError(f"Gemini's reply is not JSON: {body[:200]!r}") from err
    if not isinstance(reply, dict):
        raise ColdviewError("Gemini's reply is not a JSON object")
    feedback = reply.get("promptFeedback")
    if isinstance(feedback, dict) and feedback.get("blockReason"):
        raise ColdviewError(f"Gemini blocked the request: {feedback['blockReason']}")
    candidates = reply.get("candidates")
    if not isinstance(candidates, list) or not candidates or not isinstance(candidates[0], dict):
        raise ColdviewError(f"Gemini returned no answer: {body[:300]!r}")
    content = candidates[0].get("content")
    parts = content.get("parts") if isinstance(content, dict) else None
    if not isinstance(parts, list):
        raise ColdviewError(f"Gemini returned no answer (finish reason {candidates[0].get('finishReason')})")
    text = "".join(str(p["text"]) for p in parts if isinstance(p, dict) and "text" in p and not p.get("thought"))
    try:
        data = json.loads(text)
    except json.JSONDecodeError as err:
        raise ColdviewError(f"Gemini's answer is not the JSON object asked for: {text[:300]!r}") from err
    if not isinstance(data, dict):
        raise ColdviewError("Gemini's answer is not a JSON object")
    fields = {str(k): v for k, v in data.items()}
    return ColdView(
        summary=_text(fields, "summary"), lost_at=_stamp(fields, "lost_at"),
        lost_reason=_text(fields, "lost_reason"), payoff_at=_stamp(fields, "payoff_at"),
        keep_watching=_flag(fields, "keep_watching"), rewatch=_flag(fields, "rewatch"),
        clarity=_score(fields, "clarity"), hook=_score(fields, "hook"), pacing=_score(fields, "pacing"))


def prompt_for(opening: str) -> str:
    """The cold prompt: how the viewer met the video (the format's coldview_prompt, video-engine/engine/formats.json),
    then the questions every video gets."""
    return opening + "\n\n" + QUESTIONS


def request_body(video_bytes: bytes, opening: str) -> bytes:
    """The finished video and the cold prompt, nothing else: no title, script, or brief."""
    return json.dumps({
        "contents": [{"role": "user", "parts": [
            {"inline_data": {"mime_type": "video/mp4", "data": base64.b64encode(video_bytes).decode()}},
            {"text": prompt_for(opening)},
        ]}],
        "generationConfig": {"response_mime_type": "application/json", "response_schema": SCHEMA},
    }).encode()


def error_detail(body: bytes) -> str:
    try:
        reply = json.loads(body)
    except json.JSONDecodeError:
        return body[:300].decode(errors="replace")
    error = reply.get("error") if isinstance(reply, dict) else None
    if isinstance(error, dict):
        return str(error.get("message") or error.get("status") or error)[:300]
    return body[:300].decode(errors="replace")


def cold_view(video: Path, *, api_key: str, duration: float, opening: str, http: Http | None = None,
              transcode: Transcode | None = None, model: str = MODEL,
              inline_limit: int = INLINE_LIMIT) -> ColdView:
    """One request to Gemini for one video. A 429 raises RateLimited; nothing is retried."""
    send = http or urllib_http
    shrink = transcode or ffmpeg_transcode
    with tempfile.TemporaryDirectory() as tmp:
        source = video
        if video.stat().st_size > inline_limit:
            source = Path(tmp) / "coldview.mp4"
            shrink(video, source, duration)
            if source.stat().st_size > inline_limit:
                raise ColdviewError(f"{video} is still {source.stat().st_size / 1e6:.1f} MB after shrinking; "
                                    f"the limit for one request is {inline_limit / 1e6:.0f} MB")
        payload = request_body(source.read_bytes(), opening)
    response = send(URL.format(model=model), payload,
                    {"x-goog-api-key": api_key, "Content-Type": "application/json"})
    if response.status == 429:
        raise RateLimited(f"Gemini rate limit (HTTP 429) for {model}: the free-tier quota is used up "
                          f"({error_detail(response.body).rstrip('. ')}). Do not retry in a loop; run it again later, and say in "
                          "the review that the cold-viewer check is missing.")
    if response.status in (500, 503):
        raise ColdviewError(f"Gemini is overloaded (HTTP {response.status}): {error_detail(response.body).rstrip('. ')}; nothing "
                            "was checked. Run it again in a few minutes; it is not a problem with the video.")
    if response.status != 200:
        raise ColdviewError(f"Gemini refused the request (HTTP {response.status}): {error_detail(response.body)}")
    return parse_reply(response.body)


def urllib_http(url: str, payload: bytes, headers: dict[str, str]) -> HttpResponse:
    request = urllib.request.Request(url, data=payload, headers=headers, method="POST")
    try:
        with urllib.request.urlopen(request, timeout=TIMEOUT_SECONDS) as resp:
            return HttpResponse(resp.status, resp.read())
    except urllib.error.HTTPError as err:
        return HttpResponse(err.code, err.read())
    except (urllib.error.URLError, TimeoutError) as err:
        raise ColdviewError(f"could not reach Gemini: {err}") from err


def ffmpeg_transcode(source: Path, target: Path, duration: float) -> None:
    """A copy at most 720 px wide whose bitrate fits INLINE_LIMIT for this duration."""
    total_kbps = INLINE_LIMIT * 8 * 0.9 / max(duration, 1.0) / 1000
    video_kbps = max(100, int(total_kbps - 64))
    proc = subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", str(source), "-vf", "scale='min(720,iw)':-2",
                           "-c:v", "libx264", "-preset", "veryfast", "-b:v", f"{video_kbps}k", "-maxrate",
                           f"{video_kbps}k", "-bufsize", f"{2 * video_kbps}k", "-c:a", "aac", "-b:a", "64k",
                           str(target)], capture_output=True, text=True)
    if proc.returncode != 0:
        raise ColdviewError(f"ffmpeg could not shrink {source}: {proc.stderr.strip()[-400:]}")


def api_key_from(env: Mapping[str, str]) -> str:
    key = env.get("GEMINI_API_KEY", "").strip()
    if not key:
        raise ColdviewError("GEMINI_API_KEY is not set (the Media Network runner binds it; on the Mac, source .env)")
    return key
