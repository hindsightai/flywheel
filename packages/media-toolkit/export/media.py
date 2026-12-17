"""What ffprobe says about a video, as typed facts, and the file hash."""

from __future__ import annotations

import hashlib
import json
import subprocess
from dataclasses import dataclass
from pathlib import Path

import engine_path  # noqa: F401
from errors import ProbeError
from formats import aspect_of
from schema import SchemaError, expect_dict, expect_list, expect_str


@dataclass(frozen=True)
class VideoStream:
    codec: str
    profile: str | None
    width: int
    height: int
    fps: float
    pix_fmt: str | None
    bit_rate: int | None


@dataclass(frozen=True)
class AudioStream:
    codec: str
    profile: str | None
    channels: int
    sample_rate: int
    bit_rate: int | None


@dataclass(frozen=True)
class MediaFacts:
    container: str  # ffprobe's format_name, for example "mov,mp4,m4a,3gp,3g2,mj2"
    duration_s: float
    size_bytes: int
    bit_rate: int | None  # of the whole file
    videos: tuple[VideoStream, ...]
    audios: tuple[AudioStream, ...]
    others: int  # streams that are neither (subtitles, data)

    @property
    def aspect(self) -> str:
        """16:9, 9:16 or 1:1 (aspects.json), else other."""
        if not self.videos:
            return 'other'
        return aspect_of(self.videos[0].width, self.videos[0].height) or 'other'


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open('rb') as f:
        for chunk in iter(lambda: f.read(1 << 20), b''):
            digest.update(chunk)
    return digest.hexdigest()


def _int(value: object) -> int | None:
    """ffprobe writes numbers as strings, and "N/A" when it does not know."""
    try:
        return int(float(str(value)))
    except ValueError:
        return None


def _seconds(value: object) -> float | None:
    try:
        return float(str(value))
    except ValueError:
        return None


def _rate(value: object) -> float:
    text = str(value)
    num, _, den = text.partition('/')
    try:
        return float(num) / float(den or 1)
    except (ValueError, ZeroDivisionError):
        return 0.0


def _opt_str(d: dict[str, object], key: str) -> str | None:
    value = d.get(key)
    return value if isinstance(value, str) else None


def read_facts(raw: object, what: str) -> MediaFacts:
    d = expect_dict(raw, what)
    fmt = expect_dict(d.get('format'), f'{what}[format]')
    videos: list[VideoStream] = []
    audios: list[AudioStream] = []
    others = 0
    for i, item in enumerate(expect_list(d.get('streams', []), f'{what}[streams]')):
        s = expect_dict(item, f'{what}[streams][{i}]')
        kind = s.get('codec_type')
        if kind == 'video' and not (isinstance(s.get('disposition'), dict) and expect_dict(s['disposition'], 'disposition').get('attached_pic') == 1):
            videos.append(VideoStream(expect_str(s.get('codec_name'), 'codec_name'), _opt_str(s, 'profile'),
                                      _int(s.get('width')) or 0, _int(s.get('height')) or 0, _rate(s.get('avg_frame_rate')),
                                      _opt_str(s, 'pix_fmt'), _int(s.get('bit_rate'))))
        elif kind == 'audio':
            audios.append(AudioStream(expect_str(s.get('codec_name'), 'codec_name'), _opt_str(s, 'profile'),
                                      _int(s.get('channels')) or 0, _int(s.get('sample_rate')) or 0, _int(s.get('bit_rate'))))
        else:
            others += 1
    duration = _seconds(fmt.get('duration'))
    if duration is None:
        raise ProbeError(f'{what} has no duration')
    return MediaFacts(container=expect_str(fmt.get('format_name'), 'format_name'), duration_s=duration,
                      size_bytes=_int(fmt.get('size')) or 0, bit_rate=_int(fmt.get('bit_rate')),
                      videos=tuple(videos), audios=tuple(audios), others=others)


def probe(path: Path) -> MediaFacts:
    try:
        res = subprocess.run(['ffprobe', '-v', 'error', '-show_format', '-show_streams', '-of', 'json', str(path)],
                             capture_output=True, text=True)
    except FileNotFoundError as e:
        raise ProbeError('ffprobe is not installed') from e
    if res.returncode != 0:
        raise ProbeError(f'ffprobe cannot read {path}: {res.stderr.strip() or res.returncode}')
    try:
        return read_facts(json.loads(res.stdout), str(path))
    except (SchemaError, ValueError) as e:
        raise ProbeError(f'ffprobe gave nothing usable for {path}: {e}') from e
