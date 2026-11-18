"""clip fetch: get the source video and its transcript with word timings.

A URL is downloaded with yt-dlp (the `yt-dlp` command, else `uv run --with yt-dlp`). A file path is used where it is.
The words come from the source's own captions when they carry word times (YouTube's automatic captions do), else from
the engine's speech recognizer (`qc transcribe`, faster-whisper), which is slower but always has word times.
"""

from __future__ import annotations

import json
import re
import shutil
import subprocess
import sys
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Literal

from errors import FetchError, SourceError
from render import probe
from schema import expect_dict
from transcript import Transcript, load_transcript, parse_vtt, render_text, write_transcript

type CaptionsChoice = Literal['auto', 'source', 'whisper']
CHOICES: tuple[CaptionsChoice, ...] = ('auto', 'source', 'whisper')
LONG_SOURCE_SECONDS = 1200.0
QC = Path(__file__).resolve().parent.parent / 'qc' / 'qc.py'
type Transcriber = Callable[[Path, Path], None]  # (media, transcript.json to write)


@dataclass(frozen=True)
class Fetched:
    media: Path
    transcript: Transcript
    words: int
    seconds: float
    origin: str  # what made the transcript, for the report


def yt_dlp_command() -> list[str]:
    found = shutil.which('yt-dlp')
    if found:
        return [found]
    if shutil.which('uv'):
        return ['uv', 'run', '--quiet', '--no-project', '--with', 'yt-dlp[default]', 'yt-dlp']
    raise FetchError('yt-dlp is not installed and uv is not available to fetch it; download the video yourself and pass the file')


def download(url: str, out: Path, max_height: int, cookies: Path | None) -> tuple[Path, str]:
    """Download url into out as source.<ext> with its subtitles (source.<lang>.vtt). Returns the video and its title."""
    for old in out.glob('source.*'):
        old.unlink()
    height = f'[height<={max_height}]'
    cmd = [*yt_dlp_command(), '--no-playlist', '--no-progress', '--newline',
           '-f', f'bv*[vcodec^=avc1]{height}+ba[ext=m4a]/b[ext=mp4]{height}/bv*{height}+ba/b{height}/b',
           '--merge-output-format', 'mp4', '--write-subs', '--write-auto-subs', '--sub-langs', 'en-orig,en', '--ignore-errors',
           '--sub-format', 'vtt', '--write-info-json', '-o', str(out / 'source.%(ext)s')]
    if shutil.which('node'):
        cmd += ['--js-runtimes', 'node']
    if cookies:
        cmd += ['--cookies', str(cookies)]
    res = subprocess.run([*cmd, url], capture_output=True, text=True)
    # a subtitle that fails to download (HTTP 429) makes yt-dlp exit 1 after it saved the video, so the video decides
    videos = [p for p in sorted(out.glob('source.*')) if p.suffix not in {'.vtt', '.json', '.part'}]
    if not videos:
        raise FetchError(f'yt-dlp could not download {url} (exit {res.returncode}): {res.stderr.strip()[-500:]}')
    title = ''
    info = out / 'source.info.json'
    if info.exists():
        raw = expect_dict(json.loads(info.read_text()), 'source.info.json').get('title')
        title = raw if isinstance(raw, str) else ''
        info.unlink()
    return videos[0], title


def source_captions(out: Path, accept_cue_level: bool) -> Transcript | None:
    """The best transcript in the subtitle files yt-dlp wrote: one with word times, else (when accepted) the first."""
    fallback: Transcript | None = None
    for path in sorted(out.glob('source*.vtt')):
        parsed = parse_vtt(path.read_text(errors='replace'))
        if not parsed.words:
            continue
        found = Transcript('', 'source captions' if parsed.word_level else 'source captions (cue times only)', parsed.words)
        if parsed.word_level:
            return found
        fallback = fallback or found
    return fallback if accept_cue_level else None


def qc_transcribe(media: Path, target: Path) -> None:
    """Run `qc transcribe` (faster-whisper) on media, in a job-coordinator slot on the server: cpu-light for a video
    that takes minutes to recognize, cpu-heavy for one that takes much longer (LONG_SOURCE_SECONDS)."""
    cmd = [sys.executable, str(QC), 'transcribe', str(media), '--out', str(target)]
    heavy = shutil.which('heavy')
    if heavy:
        slot = 'cpu-heavy' if probe(media).seconds > LONG_SOURCE_SECONDS else 'cpu-light'
        cmd = [heavy, 'run', '--optional', '--slot', slot, '--label', 'clip transcribe', '--', *cmd]
    res = subprocess.run(cmd, capture_output=True, text=True)
    if res.returncode != 0 or not target.exists():
        raise FetchError(f'qc transcribe failed (exit {res.returncode}): {(res.stderr or res.stdout).strip()[-500:]}')


def fetch(source: str, out: Path, captions: CaptionsChoice = 'auto', max_height: int = 1080,
          cookies: Path | None = None, transcribe: Transcriber = qc_transcribe) -> Fetched:
    out.mkdir(parents=True, exist_ok=True)
    local = Path(source).expanduser()
    url: str | None = None
    title = ''
    if local.exists():
        media = local.resolve()
        title = media.stem
    elif re.match(r'https?://', source):
        url = source
        media, title = download(source, out, max_height, cookies)
    else:
        raise SourceError(f'{source} is not a file that exists or an http(s) URL')
    info = probe(media)
    if not info.has_audio:
        raise SourceError(f'{media} has no audio, so there is nothing to caption')
    found = None if captions == 'whisper' else source_captions(out, accept_cue_level=captions == 'source')
    if captions == 'source' and found is None:
        raise FetchError(f'--captions source: {source} has no usable captions')
    target = out / 'transcript.json'
    if found is None:
        temp = out / '.recognized.json'
        transcribe(media, temp)
        recognized = load_transcript(temp)
        temp.unlink(missing_ok=True)
        found = recognized
    transcript = Transcript(str(media), found.source, found.words)
    extra: dict[str, str | float] = {'title': title, 'duration': round(info.seconds, 3)}
    if url:
        extra['url'] = url
    write_transcript(target, transcript, **extra)
    for vtt in out.glob('source*.vtt'):
        vtt.unlink()
    (out / 'transcript.txt').write_text(render_text(transcript, title))
    return Fetched(media, transcript, len(transcript.words), info.seconds, transcript.source)
