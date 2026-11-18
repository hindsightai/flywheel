#!/usr/bin/env python3
"""Turn moments of a long creator video into finished vertical Shorts.

    clip fetch <url-or-file> --out DIR       the source video and its transcript (DIR/transcript.txt is for reading)
    clip make DIR --moments moments.json     DIR/clip-N.mp4 and clip-N.json for each moment

moments.json is a list; each moment has start, end (seconds, or m:ss) and title (the hook shown at the top), and may
have order (sub-ranges of start..end as [start, end] pairs, in the order to play them), reframe ("fit" or "crop") and
crop_x (0 to 1). See clip/README.md. The tool only writes files in DIR; it never uploads or publishes anything.
Exit status 0 on success, 2 when the input cannot be used (the message says what to change). Standard library only.
"""

from __future__ import annotations

import argparse
import os
import shutil
import sys
from dataclasses import dataclass
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import engine_path  # noqa: E402,F401
from errors import ClipError, MomentError, SourceError  # noqa: E402
from fetch import CHOICES, CaptionsChoice, fetch  # noqa: E402
from moments import MAX_SECONDS, MIN_SECONDS, Plan, make_plan, parse_moments  # noqa: E402
from render import Options, SourceInfo, probe, render_clip  # noqa: E402
from schema import SchemaError, expect_dict, read_json  # noqa: E402
from transcript import Transcript, load_transcript  # noqa: E402

SLOT = 'cpu-light'  # the job coordinator's slot for the encodes; see README


@dataclass(frozen=True)
class Source:
    path: Path
    info: SourceInfo
    transcript: Transcript
    url: str | None


def load_source(folder: Path) -> Source:
    """The source video and transcript clip fetch left in folder."""
    transcript_path = folder / 'transcript.json'
    transcript = load_transcript(transcript_path)
    media = Path(transcript.media)
    if not media.exists():
        media = folder / media.name  # the folder was moved
    if not media.exists():
        raise SourceError(f'the source video {transcript.media} is gone; run clip fetch again')
    raw = expect_dict(read_json(transcript_path), 'transcript.json').get('url')
    return Source(media, probe(media), transcript, raw if isinstance(raw, str) else None)


def plan_moments(folder: Path, moments_file: Path, min_s: float, max_s: float, only: set[int]) -> tuple[Source, list[Plan]]:
    if not moments_file.exists():
        raise MomentError(f'no moments file at {moments_file}')
    try:
        raw = read_json(moments_file)
    except ValueError as e:
        raise MomentError(f'{moments_file} is not valid JSON: {e}') from e
    moments = parse_moments(raw)
    unknown = only - {m.number for m in moments}
    if unknown:
        raise MomentError(f'--only {sorted(unknown)}: moments.json has moments 1 to {len(moments)}')
    source = load_source(folder)
    words = source.transcript.words
    plans = [make_plan(m, words, source.info.seconds, min_s, max_s) for m in moments if not only or m.number in only]
    return source, plans


def run_under_heavy(argv: list[str], slot: str) -> None:
    """Re-run this command inside a job-coordinator slot on the server, like the engine's build.sh does for its render:
    the encode then waits for a free slot and uses the slot's thread count. Does nothing inside a slot, or when
    there is no coordinator command."""
    heavy = shutil.which('heavy')
    if os.environ.get('HEAVY_TICKET') or not heavy:
        return
    os.execv(heavy, [heavy, 'run', '--optional', '--slot', slot, '--label', 'clip make', '--', sys.executable,
                     str(Path(__file__).resolve()), *argv])


def cmd_fetch(args: argparse.Namespace) -> int:
    out = Path(args.out)
    fetched = fetch(args.source, out, args.captions, args.max_height, Path(args.cookies) if args.cookies else None)
    print(f'source: {fetched.media} ({fetched.seconds:.0f} s)')
    print(f'transcript: {fetched.words} words from {fetched.origin}')
    print(f'read {out / "transcript.txt"}; then write moments.json and run: clip make {out} --moments moments.json')
    return 0


def cmd_make(args: argparse.Namespace, argv: list[str]) -> int:
    folder = Path(args.dir)
    only = {int(n) for n in args.only.split(',')} if args.only else set()
    moments_file = Path(args.moments) if args.moments else folder / 'moments.json'
    source, plans = plan_moments(folder, moments_file, args.min_s, args.max_s, only)
    for p in plans:
        print(f'clip-{p.moment.number}: {p.duration:.1f} s, {len(p.words)} words, "{p.moment.title}"')
    if args.check:
        return 0
    background = Path(args.background) if args.background else None
    if background and not background.exists():
        raise SourceError(f'the background clip {background} does not exist')
    run_under_heavy(argv, args.slot)
    for plan in plans:
        m = plan.moment
        options = Options(reframe=m.reframe or args.reframe, crop_x=0.5 if m.crop_x is None else m.crop_x,
                          background=background)
        record = render_clip(plan, source.path, source.url, folder, options)
        loudness = f'{record.lufs} LUFS, {record.true_peak} dBTP' if record.lufs is not None else 'loudness not measured'
        print(f'wrote {folder / record.file}: {record.duration:.1f} s, {loudness}, '
              f'{record.wall_seconds:.0f} s wall, {record.cpu_seconds:.0f} s CPU')
    return 0


def parser() -> argparse.ArgumentParser:
    ap = argparse.ArgumentParser(prog='clip', description=__doc__.split('\n\n')[0])
    sub = ap.add_subparsers(dest='command', required=True)
    f = sub.add_parser('fetch', help='download or open the source video and write its transcript')
    f.add_argument('source', help='a video URL (yt-dlp) or a video file')
    f.add_argument('--out', required=True, help='the working folder for this source')
    f.add_argument('--captions', choices=CHOICES, default='auto',
                   help="where the word times come from: 'auto' uses the source's captions when they have word times "
                        "and speech recognition otherwise; 'source' accepts captions with cue times only; 'whisper' always recognizes")
    f.add_argument('--max-height', type=int, default=1080, help='the tallest video to download, in pixels (default 1080)')
    f.add_argument('--cookies', help="a cookies.txt for sites that ask for a sign-in")
    m = sub.add_parser('make', help='make a Short for each moment in moments.json')
    m.add_argument('dir', help='the folder clip fetch wrote')
    m.add_argument('--moments', help='the moments file (default DIR/moments.json)')
    m.add_argument('--reframe', choices=['fit', 'crop'], default='fit',
                   help="'fit' (default) puts the whole frame over a blurred copy, so nobody is cut off; 'crop' fills the "
                        "vertical frame around the middle of the picture (a moment's crop_x says where the subject is)")
    m.add_argument('--background', help='a clip (gameplay, say) that loops under the speaker in the lower half')
    m.add_argument('--min-s', type=float, default=MIN_SECONDS, help=f'the shortest clip in seconds (default {MIN_SECONDS:g})')
    m.add_argument('--max-s', type=float, default=MAX_SECONDS, help=f'the longest clip in seconds (default {MAX_SECONDS:g})')
    m.add_argument('--only', help='make only these moments, e.g. 2,3')
    m.add_argument('--check', action='store_true', help='check the moments and print the clips they would make; write nothing')
    m.add_argument('--slot', default=SLOT, help=f'the heavy slot for the encode (default {SLOT})')
    return ap


def main(argv: list[str]) -> int:
    args = parser().parse_args(argv)
    try:
        if args.command == 'fetch':
            return cmd_fetch(args)
        return cmd_make(args, argv)
    except (ClipError, SchemaError) as e:
        print(f'clip: {e}', file=sys.stderr)
        return 2


if __name__ == '__main__':
    # ffmpeg reads the keyboard; a caller that pipes a script into the shell would lose the rest of it to ffmpeg
    os.dup2(os.open(os.devnull, os.O_RDONLY), 0)
    sys.exit(main(sys.argv[1:]))
