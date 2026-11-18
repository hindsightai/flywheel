"""A finished project folder, read for export: the final video, the build's timeline and the upload text."""

from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path

import engine_path  # noqa: F401
import formats
from errors import ProjectError
from formats import Profile
from schema import SchemaError, Timeline, load_aspects, read_timeline

# out/ also holds drafts and caption-free renders; neither is the video to post
NOT_FINAL_SUFFIXES = ('-draft', '-no-captions')
TEXT_FILES_LONG = ('upload-text.md', 'packaging.md')
TEXT_FILES_SHORT = ('packaging.md', 'upload-text.md')


@dataclass(frozen=True)
class Project:
    root: Path
    name: str  # the video's name without the frame-shape suffix
    video: Path
    timeline: Timeline
    profile: Profile
    text: Path
    thumbnail: Path | None  # recipe/thumbnail.jpg, when the editors made one


def read_project_timeline(root: Path) -> Timeline:
    path = root / 'build' / 'timeline.json'
    if not path.is_file():
        raise ProjectError(f'{root} has no build/timeline.json; give the project folder of a finished build')
    try:
        return read_timeline(path)
    except SchemaError as e:
        raise ProjectError(f'{path} is not a build timeline: {e}') from e
    except (json.JSONDecodeError, OSError) as e:
        raise ProjectError(f'cannot read {path}: {e}') from e


def find_video(root: Path, profile: Profile, given: Path | None) -> Path:
    """The final video of the project: --video, else the one file in out/ with the main frame shape's suffix."""
    if given is not None:
        path = given if given.is_absolute() or given.exists() else root / 'out' / given
        if not path.is_file():
            raise ProjectError(f'no such video: {given}')
        return path
    out = root / 'out'
    if not out.is_dir():
        raise ProjectError(f'{root} has no out/ folder; build the video first (or pass --video FILE)')
    aspects = load_aspects()
    suffix = aspects[profile.aspects[0]]['suffix']
    other_suffixes = tuple(a['suffix'] for a in aspects.values() if a['suffix'] and a['suffix'] != suffix)
    candidates = [p for p in sorted(out.glob('*.mp4')) if not p.stem.endswith(NOT_FINAL_SUFFIXES)
                  and (p.stem.endswith(suffix) if suffix else not p.stem.endswith(other_suffixes))]
    if not candidates:
        raise ProjectError(f'no final {profile.aspects[0]} video in {out} (drafts and -no-captions files do not count); '
                           'build it, or pass --video FILE')
    if len(candidates) > 1:
        raise ProjectError(f"{out} has several final videos ({', '.join(p.name for p in candidates)}); name one with --video")
    return candidates[0]


def find_text(root: Path, profile: Profile) -> Path:
    """recipe/upload-text.md for long form, recipe/packaging.md for a Short; the other one when only that exists."""
    names = TEXT_FILES_LONG if profile.chapters else TEXT_FILES_SHORT
    for folder in (root / 'recipe', root):
        for name in names:
            if (folder / name).is_file():
                return folder / name
    raise ProjectError(f'{root} has no recipe/{names[0]} (the title, description and hashtags); the editor saves it there')


def load_project(root: Path, video: Path | None = None) -> Project:
    if not root.is_dir():
        raise ProjectError(f'no such project folder: {root}')
    timeline = read_project_timeline(root)
    profile = formats.from_timeline(timeline).profile
    path = find_video(root, profile, video)
    suffixes = tuple(a['suffix'] for a in load_aspects().values() if a['suffix'])
    name = next((path.stem[:-len(s)] for s in suffixes if path.stem.endswith(s)), path.stem)
    thumb = root / 'recipe' / 'thumbnail.jpg'
    return Project(root=root, name=name, video=path, timeline=timeline, profile=profile, text=find_text(root, profile),
                   thumbnail=thumb if thumb.is_file() else None)
