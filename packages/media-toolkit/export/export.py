#!/usr/bin/env python3
"""Lay a finished video out for posting on many platforms in one pass.

    export <project-dir> --out DIR [--platforms spotify,facebook-reel,facebook-video,youtube,instagram,tiktok]
           [--video FILE]

<project-dir> is a finished build: out/NAME.mp4, build/timeline.json and recipe/upload-text.md (long form) or
packaging.md (a Short). For each platform it writes DIR/<platform>/NAME-<platform>.mp4, a bit-for-bit copy of the
video (no re-encode), with title.txt and description.txt, and DIR/export.json: the source's sha256, ffprobe facts,
title, description, hashtags, chapters, thumbnail, ad breaks and each platform's files. The Spotify folder also gets
ad-breaks.txt and README.txt. A 1280x720 thumbnail is cut from a chapter start unless recipe/thumbnail.jpg exists.

Every platform's requirements are checked with ffprobe first, and nothing is written when a platform you named does not
fit (the message says why). Without --platforms, the platforms the video fits are exported and the others are listed
as skipped. Nothing is uploaded, and no AI disclosure is added anywhere.

Exit status 0 on success, 2 when the input cannot be used. Standard library only (ffmpeg and ffprobe).
"""

from __future__ import annotations

import argparse
import json
import shutil
import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import engine_path  # noqa: E402,F401
import ad_breaks  # noqa: E402
from errors import ExportError, GateError, ProbeError, ProjectError, TextError  # noqa: E402
from manifest import ChapterEntry, Manifest, PlatformEntry, VideoFacts  # noqa: E402
from media import MediaFacts, probe, sha256  # noqa: E402
from platforms import PLATFORMS, Platform, Verdict, check, read_platform  # noqa: E402
from project import Project, load_project  # noqa: E402
from schema import AdBreak  # noqa: E402
from text import ParsedText, TextChapter, parse_text  # noqa: E402

THUMBNAIL = 'thumbnail.jpg'
THUMBNAIL_SIZE = '1280:720'
TIMELINE_DRIFT_S = 2.0  # the video and its timeline should agree on the length to this much


def stamp(t: float) -> str:
    """mm:ss, or h:mm:ss from an hour on."""
    whole = round(t)
    h, rest = divmod(whole, 3600)
    m, s = divmod(rest, 60)
    return f'{h}:{m:02d}:{s:02d}' if h else f'{m:02d}:{s:02d}'


def video_facts(facts: MediaFacts) -> VideoFacts:
    v = facts.videos[0]
    a = facts.audios[0] if facts.audios else None
    return {'container': facts.container, 'duration_s': round(facts.duration_s, 3), 'bit_rate': facts.bit_rate,
            'aspect': facts.aspect, 'video_codec': v.codec, 'video_profile': v.profile, 'width': v.width, 'height': v.height,
            'fps': round(v.fps, 3), 'audio_codec': a.codec if a else None, 'audio_profile': a.profile if a else None,
            'audio_channels': a.channels if a else None, 'audio_sample_rate': a.sample_rate if a else None,
            'audio_bit_rate': a.bit_rate if a else None, 'video_streams': len(facts.videos), 'audio_streams': len(facts.audios)}


@dataclass(frozen=True)
class Chapters:
    entries: list[ChapterEntry]
    source: str  # "upload text", "timeline" or "none"
    note: str | None = None  # why the text's chapters were not used


def usable_text_chapters(found: tuple[TextChapter, ...], duration: float) -> str | None:
    """Why the chapters in the text cannot be used, or None when they can."""
    if len(found) < 2:
        return f'the text lists {len(found)} chapter line(s)'
    if found[0].t != 0:
        return 'the first chapter in the text does not start at 0:00'
    if any(b.t <= a.t for a, b in zip(found, found[1:])):
        return 'the chapter times in the text do not increase'
    if found[-1].t >= duration:
        return f'a chapter in the text starts at {stamp(found[-1].t)}, past the end of the video ({stamp(duration)})'
    return None


def pick_chapters(project: Project, parsed: ParsedText, duration: float) -> Chapters:
    """Chapters from the upload text (the ones the viewer will see on YouTube), else from the timeline's chapter titles."""
    if not project.profile.chapters:
        return Chapters([], 'none')
    problem = usable_text_chapters(parsed.chapters, duration)
    if problem is None:
        return Chapters([{'t': c.t, 'name': c.name} for c in parsed.chapters], 'upload text')
    starts = ad_breaks.chapter_starts(project.timeline['scenes'])
    entries: list[ChapterEntry] = [{'t': t, 'name': name} for name, t in sorted(starts.items(), key=lambda kv: kv[1])]
    return Chapters(entries, 'timeline' if entries else 'none', f'chapters taken from the timeline: {problem}')


def pick_ad_breaks(project: Project, duration: float) -> tuple[list[AdBreak], str, list[str]]:
    """The recorded ad breaks, else worked out from the timeline (builds from before they were recorded)."""
    notes: list[str] = []
    if not project.profile.ad_breaks:
        return [], 'none for this format', notes
    recorded = project.timeline.get('ad_breaks')
    found = recorded if recorded is not None else ad_breaks.pick_from_timeline(project.timeline)
    source = 'timeline' if recorded is not None else 'worked out from the timeline (not recorded by the build)'
    inside = [b for b in found if b['t'] < duration - ad_breaks.LAST_BREAK_BEFORE_END_S / 2]
    if len(inside) != len(found):
        notes.append(f'{len(found) - len(inside)} ad break(s) in the timeline fall past the end of the video and were dropped')
    return inside, source, notes


def gate(project: Project, facts: MediaFacts, found: list[AdBreak], wanted: list[Platform] | None
         ) -> tuple[dict[Platform, Verdict], dict[str, list[str]]]:
    """(the platforms that pass with their warnings, the platforms that failed with their reasons). Platforms named by
    the caller that fail raise GateError; without a list, failing platforms are skipped."""
    verdicts = {p: check(p, facts, project.profile.ad_breaks, len(found)) for p in (wanted or PLATFORMS)}
    failed: dict[str, list[str]] = {p: v.failures for p, v in verdicts.items() if not v.ok}
    passed = {p: v for p, v in verdicts.items() if v.ok}
    if failed and (wanted is not None or not passed):
        raise GateError(failed)
    return passed, failed


def copy_exact(source: Path, dest: Path, digest: str) -> None:
    shutil.copyfile(source, dest)
    if sha256(dest) != digest:
        dest.unlink()
        raise ExportError(f'the copy {dest} does not match {source}; is the disk full?')


def make_thumbnail(video: Path, at: float, dest: Path) -> None:
    res = subprocess.run(['ffmpeg', '-v', 'error', '-y', '-ss', f'{at:.3f}', '-i', str(video), '-frames:v', '1', '-vf',
                          f'scale={THUMBNAIL_SIZE}', '-q:v', '2', str(dest)], capture_output=True, text=True)
    if res.returncode != 0 or not dest.is_file():
        raise ProbeError(f'ffmpeg could not cut a thumbnail from {video} at {at:.1f} s: {res.stderr.strip()}')


def thumbnail_time(project: Project, duration: float) -> float:
    """A second into the second chapter (the first when there is only one), else 30 percent of the way in."""
    starts = sorted(ad_breaks.chapter_starts(project.timeline['scenes']).values())
    if not starts:
        return duration * 0.3
    chapter = starts[1] if len(starts) > 1 else starts[0]
    return min(chapter + 1.0, max(duration - 1.0, 0.0))


def write_thumbnail(project: Project, facts: MediaFacts, out: Path) -> tuple[str | None, str | None]:
    """(path relative to out, where it came from). The editors' recipe/thumbnail.jpg wins; otherwise a frame is cut,
    from a 16:9 video only (a vertical frame has no landscape thumbnail)."""
    dest = out / THUMBNAIL
    if project.thumbnail is not None:
        shutil.copyfile(project.thumbnail, dest)
        return THUMBNAIL, 'recipe/thumbnail.jpg'
    if facts.aspect != '16:9':
        return None, None
    at = thumbnail_time(project, facts.duration_s)
    make_thumbnail(project.video, at, dest)
    return THUMBNAIL, f'frame at {at:.1f} s'


SPOTIFY_README = """Spotify for Creators: {name}

1. Start a new episode and upload the video file {video}.
2. Episode title: paste title.txt.
3. Episode description: paste description.txt.
4. Ad breaks: where Spotify asks for ad placements, enter each time in ad-breaks.txt (minutes:seconds, one per line).
   Each time is a scene change that falls in a pause in the narration, so an ad does not cut into a sentence.
5. Cover or thumbnail: use ../{thumbnail} if it is there.

The times were worked out from the build's timeline. The video file is the unchanged final render.
"""


def write_platform(platform: Platform, name: str, out: Path, project: Project, digest: str, title: str, description: str,
                   found: list[AdBreak], warnings: list[str], thumbnail: str | None) -> PlatformEntry:
    folder = out / platform
    folder.mkdir(parents=True, exist_ok=True)
    video = folder / f'{name}-{platform}.mp4'
    copy_exact(project.video, video, digest)
    (folder / 'title.txt').write_text(title + '\n')
    (folder / 'description.txt').write_text(description.rstrip() + '\n')
    if platform == 'spotify':
        (folder / 'ad-breaks.txt').write_text(''.join(f"{stamp(b['t'])}  {b['reason']}\n" for b in found))
        (folder / 'README.txt').write_text(SPOTIFY_README.format(name=name, video=video.name, thumbnail=thumbnail or THUMBNAIL))
    files = sorted(str(p.relative_to(out)) for p in folder.iterdir())
    return {'folder': platform, 'video': str(video.relative_to(out)), 'sha256': digest, 'files': files, 'warnings': warnings}


def export(project_dir: Path, out: Path, wanted: list[Platform] | None = None, video: Path | None = None) -> Manifest:
    """Check the video against the platforms, then write the folders and export.json under out."""
    project = load_project(project_dir, video)
    if out.exists() and not out.is_dir():
        raise ProjectError(f'{out} is a file; --out names a folder')
    parsed = parse_text(project.text.read_text(errors='replace'))
    if parsed.title is None and parsed.description is None:
        raise TextError(f'{project.text} has no title and no description; write them as the channel playbook says '
                        '(a "Title" heading or "Working title" line, and a "Description" with the text in a code block)')
    facts = probe(project.video)
    if not facts.videos:
        raise ProbeError(f'{project.video} has no video stream')
    notes: list[str] = []
    if abs(project.timeline['duration'] - facts.duration_s) > TIMELINE_DRIFT_S:
        notes.append(f"the timeline says {project.timeline['duration']:.1f} s but the video runs {facts.duration_s:.1f} s; "
                     'was the video built from a different version?')
    found, found_from, ad_notes = pick_ad_breaks(project, facts.duration_s)
    notes += ad_notes
    passed, skipped = gate(project, facts, found, wanted)
    chapters = pick_chapters(project, parsed, facts.duration_s)
    if chapters.note:
        notes.append(chapters.note)
    title = parsed.title or project.timeline['title'] or project.name
    if parsed.title is None:
        notes.append(f'{project.text.name} has no title; used {title!r}')
    description = parsed.description or ''
    if parsed.description is None:
        notes.append(f'{project.text.name} has no description')

    out.mkdir(parents=True, exist_ok=True)
    digest = sha256(project.video)
    thumbnail, thumbnail_from = write_thumbnail(project, facts, out)
    entries: dict[str, PlatformEntry] = {}
    for platform, verdict in passed.items():
        entries[platform] = write_platform(platform, project.name, out, project, digest, title, description, found,
                                           verdict.warnings, thumbnail)
    manifest: Manifest = {
        'name': project.name, 'format': project.profile.name,
        'source': {'file': str(project.video), 'sha256': digest, 'bytes': facts.size_bytes}, 'facts': video_facts(facts),
        'title': title, 'description': description, 'hashtags': list(parsed.hashtags), 'tags': list(parsed.tags),
        'chapters': chapters.entries, 'chapters_from': chapters.source, 'thumbnail': thumbnail,
        'thumbnail_from': thumbnail_from, 'ad_breaks': found, 'ad_breaks_from': found_from,
        'text_file': str(project.text), 'platforms': dict(entries), 'skipped': skipped, 'warnings': notes,
    }
    (out / 'export.json').write_text(json.dumps(manifest, indent=1) + '\n')
    return manifest


def parse_platforms(raw: str) -> list[Platform]:
    names = [n.strip() for n in raw.split(',') if n.strip()]
    if not names:
        raise ProjectError(f"--platforms names no platform; use {', '.join(PLATFORMS)}")
    try:
        return list(dict.fromkeys(read_platform(n) for n in names))
    except ValueError as e:
        raise ProjectError(str(e)) from e


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog='export', description=(__doc__ or '').split('\n\n')[0])
    ap.add_argument('project', help='the finished project folder')
    ap.add_argument('--out', required=True, help='the folder to write the platform folders and export.json to')
    ap.add_argument('--platforms', help=f"comma-separated: {', '.join(PLATFORMS)} (default: every platform the video fits)")
    ap.add_argument('--video', help='the final video, when out/ holds more than one (a path, or a name in out/)')
    args = ap.parse_args(argv)
    try:
        wanted = parse_platforms(args.platforms) if args.platforms else None
        manifest = export(Path(args.project), Path(args.out), wanted, Path(args.video) if args.video else None)
    except ExportError as e:
        print(f'export: {e}', file=sys.stderr)
        return 2
    print(f"export: {manifest['name']} ({manifest['format']}, {manifest['facts']['aspect']}, {stamp(manifest['facts']['duration_s'])})")
    for platform, entry in manifest['platforms'].items():
        print(f"  {platform}: {Path(args.out) / entry['video']}")
        for w in entry['warnings']:
            print(f'    warning: {w}')
    for platform, reasons in manifest['skipped'].items():
        print(f"  {platform}: skipped, {'; '.join(reasons)}")
    for w in manifest.get('warnings', []):
        print(f'warning: {w}')
    if manifest['ad_breaks']:
        print('ad breaks: ' + ', '.join(stamp(b['t']) for b in manifest['ad_breaks']))
    print(f"wrote {Path(args.out) / 'export.json'}")
    return 0


if __name__ == '__main__':
    sys.exit(main())
