"""The channel a video is made for: its name and @handle on screen, its narration voice, and the music moods that fit
it.

The team owns its channel in one file, `channel.json`, in the folder that holds its projects (the parent folder of
each project). CHANNEL_FILE names another file. The file holds one channel:

    {"name": "...", "handle": "@...",
     "narration": {"engine": "local" or "gemini" (optional),
                   "local": {"voice": "af_heart", "speed": 1.0},
                   "gemini": {"voice": "Achird", "style": "How the narrator reads, as speech metadata"}},
     "music": {"moods": ["calm", "curious"], "feel": "how the channel's music sounds"}}

Only "name" and "handle" are required. Without the file a video uses DEFAULT: no name, no handle, the local voice
af_heart, and no mood list. examples/channels.json holds two example channels for the example projects and the tests.
They are never a default.

script.py names a channel with CHANNEL (or SCORE['channel']) only to use an example channel. Without either, the
video is for the team's channel. voice.py writes the slug, the name and the handle to timeline.json, and render.js
gives the scenes the name and @handle (kit/channel.js: channelName(), channelHandle()). NARRATION in script.py
overrides the channel's voice for one video. Standard library only.
"""

from __future__ import annotations

import json
import os
import re
from dataclasses import dataclass
from functools import cache
from pathlib import Path
from types import ModuleType

from schema import SchemaError, expect_dict, expect_number, expect_str, field, str_list

DEFAULT = 'default'
FILE_NAME = 'channel.json'
EXAMPLES = Path(__file__).resolve().parent.parent / 'examples' / 'channels.json'
ENGINES = ('local', 'gemini')
LOCAL_VOICE = 'af_heart'  # a Kokoro voice (flywheel-say --list-voices)
GEMINI_VOICE = 'Achird'
GEMINI_STYLE = ('Calm, clear narrator explaining a topic to a curious listener: warm and conversational, at an '
                'unhurried, natural pace, with a short pause between sentences, at a steady, even volume throughout.')


@dataclass(frozen=True)
class Channel:
    slug: str  # the `channel` value in timeline.json and the build facts
    name: str  # the name on screen and in the upload text; '' for DEFAULT
    handle: str  # the @handle, drawn by the kit's channelHandle(); '' for DEFAULT
    aliases: tuple[str, ...]
    voice: str  # the Gemini voice
    style: str  # the Gemini delivery, read as speech metadata (never aloud)
    local_voice: str  # the Kokoro voice of the local engine (flywheel-say)
    local_speed: float
    engine: str | None  # the narration engine the channel names, or None for the default
    moods: frozenset[str]  # the music moods that fit; empty means the mood guard does not check
    feel: str  # how the channel's music sounds, for the mood guard's warnings


NEUTRAL = Channel(DEFAULT, '', '', (), GEMINI_VOICE, GEMINI_STYLE, LOCAL_VOICE, 1.0, None, frozenset(), '')

_project: Path | None = None


def use(project: Path) -> None:
    """Find the team's channel file next to this project (in its parent folder) from now on."""
    global _project
    _project = project.resolve()


def team_file() -> Path | None:
    """The team's channel file: CHANNEL_FILE, else channel.json in the folder that holds the project, when it exists."""
    named = os.environ.get('CHANNEL_FILE', '').strip()
    if named:
        path = Path(named).expanduser()
        if not path.is_file():
            raise SchemaError(f'CHANNEL_FILE {named} is not a file')
        return path.resolve()
    if _project is not None and (_project.parent / FILE_NAME).is_file():
        return _project.parent / FILE_NAME
    return None


def slugify(name: str) -> str:
    return re.sub(r'[^a-z0-9]+', '-', name.lower()).strip('-') or 'channel'


def read_channel(value: object, what: str, slug: str | None = None) -> Channel:
    c = expect_dict(value, what)
    name = field(c, 'name', expect_str, what)
    handle = field(c, 'handle', expect_str, what)
    n = expect_dict(c.get('narration', {}), f"{what}['narration']")
    engine = n.get('engine')
    if engine is not None and engine not in ENGINES:
        raise SchemaError(f"{what}['narration']['engine'] must be one of {', '.join(ENGINES)}, not {engine!r}")
    local = expect_dict(n.get('local', {}), f"{what}['narration']['local']")
    gemini = expect_dict(n.get('gemini', {}), f"{what}['narration']['gemini']")
    music = expect_dict(c.get('music', {}), f"{what}['music']")
    return Channel(
        slug=slug or expect_str(c.get('slug', slugify(name)), f"{what}['slug']"),
        name=name, handle=handle, aliases=tuple(str_list(c.get('aliases', []), what)),
        voice=expect_str(gemini.get('voice', GEMINI_VOICE), f"{what}['narration']['gemini']['voice']"),
        style=expect_str(gemini.get('style', GEMINI_STYLE), f"{what}['narration']['gemini']['style']"),
        local_voice=expect_str(local.get('voice', LOCAL_VOICE), f"{what}['narration']['local']['voice']"),
        local_speed=expect_number(local.get('speed', 1.0), f"{what}['narration']['local']['speed']"),
        engine=expect_str(engine, f"{what}['narration']['engine']") if engine is not None else None,
        moods=frozenset(str_list(music.get('moods', []), f"{what}['music']['moods']")),
        feel=expect_str(music.get('feel', ''), f"{what}['music']['feel']"))


@cache
def examples() -> dict[str, Channel]:
    """The example channels (examples/channels.json), by slug."""
    d = expect_dict(json.loads(EXAMPLES.read_text()), EXAMPLES.name)
    return {slug: read_channel(value, f'{EXAMPLES.name}[{slug!r}]', slug) for slug, value in d.items()}


@cache
def _team(path: Path) -> Channel:
    return read_channel(json.loads(path.read_text()), str(path))


def team() -> Channel | None:
    """The team's channel, or None when the team has no channel file."""
    path = team_file()
    return _team(path) if path else None


def channels() -> dict[str, Channel]:
    """Every channel a script may name: DEFAULT, the example channels and the team's channel."""
    out = {DEFAULT: NEUTRAL, **examples()}
    own = team()
    if own is not None:
        out[own.slug] = own
    return out


def default() -> Channel:
    """The channel of a script that names none: the team's channel, else DEFAULT."""
    return team() or NEUTRAL


def slug(name: str) -> str:
    """The slug for a channel name, @handle or alias ('sample-mysteries' and the old 'signal-archive' are
    'mysteries'); an unknown name as given."""
    key = name.strip().lower()
    for c in channels().values():
        if key in (c.slug, c.name.lower(), c.handle.lower()) or key in c.aliases:
            return c.slug
    return key


def of_script(script: ModuleType) -> Channel:
    """The channel a script.py names (CHANNEL, else SCORE['channel']), else default()."""
    raw: object = getattr(script, 'CHANNEL', None)
    if raw is None:
        score: object = getattr(script, 'SCORE', None)
        raw = score.get('channel') if isinstance(score, dict) else None
    if raw is None:
        return default()
    key = slug(expect_str(raw, 'CHANNEL'))
    if key not in channels():
        raise SchemaError(f"CHANNEL {raw!r} is not the team's channel ({FILE_NAME}) or an example channel "
                          f"({', '.join(channels())})")
    return channels()[key]
