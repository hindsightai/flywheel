"""The network's channels and each one's narration (engine/channels.json): one voice and one style per channel, for
its Shorts and its long-form videos alike.

script.py names its channel with CHANNEL = 'example-explainers' (or the channel of its SCORE); without either it is
DEFAULT. voice.py writes the slug to timeline.json's `channel`, and render.js gives the scenes the channel's name and
@handle (kit/channel.js: channelName(), channelHandle()), so a renamed channel shows its new name from the next build.
NARRATION in script.py overrides the channel's voice or style for one video, for example a Short whose brief
names another voice. A new channel adds its entry to channels.json. Standard library only.
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from functools import cache
from pathlib import Path
from types import ModuleType

from schema import SchemaError, expect_dict, expect_str, field, str_list

DEFAULT = 'example-explainers'
PATH = Path(__file__).with_name('channels.json')


@dataclass(frozen=True)
class Channel:
    slug: str  # the registry slug, the `channel` value in short-facts
    name: str  # the name on screen and in the upload text
    handle: str  # the YouTube @handle, drawn by the kit's channelHandle()
    aliases: tuple[str, ...]
    voice: str  # the Gemini voice
    style: str  # the Gemini delivery, read as speech metadata (never aloud)


@cache
def channels() -> dict[str, Channel]:
    d = expect_dict(json.loads(PATH.read_text()), PATH.name)
    out: dict[str, Channel] = {}
    for slug, value in d.items():
        what = f'{PATH.name}[{slug!r}]'
        c = expect_dict(value, what)
        n = field(c, 'narration', expect_dict, what)
        out[slug] = Channel(slug, field(c, 'name', expect_str, what), field(c, 'handle', expect_str, what), tuple(str_list(c.get('aliases', []), what)),
                            field(n, 'voice', expect_str, f"{what}['narration']"),
                            field(n, 'style', expect_str, f"{what}['narration']"))
    return out


def slug(name: str) -> str:
    """The registry slug for a channel name, @handle or alias ('sample-mysteries' and the old 'signal-archive' are
    'mysteries'); an unknown name as given."""
    key = name.strip().lower()
    for c in channels().values():
        if key in (c.slug, c.name.lower(), c.handle.lower()) or key in c.aliases:
            return c.slug
    return key


def of_script(script: ModuleType) -> Channel:
    """The channel a script.py names (CHANNEL, else SCORE['channel']), else DEFAULT."""
    raw: object = getattr(script, 'CHANNEL', None)
    if raw is None:
        score: object = getattr(script, 'SCORE', None)
        raw = score.get('channel') if isinstance(score, dict) else None
    if raw is None:
        return channels()[DEFAULT]
    key = slug(expect_str(raw, 'CHANNEL'))
    if key not in channels():
        raise SchemaError(f"CHANNEL {raw!r} is not a channel in channels.json ({', '.join(channels())})")
    return channels()[key]
