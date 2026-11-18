"""Small synthetic projects and videos for export's tests, made with ffmpeg."""

from __future__ import annotations

import json
import subprocess
from pathlib import Path

import engine_path  # noqa: F401
from schema import AdBreak, Timeline, TimelineLine, TimelineScene, Word

LONG_TEXT = """# Upload text: Why bridges sway

**Working title** (title options belong to stage 2, [MEDAA-264](/MEDAA/issues/MEDAA-264)): Why Bridges Sway

**Description**

```
Bridges sway when a crowd walks in step. Here is why, and what engineers do about it.

Chapters
0:00 A sign on a bridge
0:45 Why rhythm matters
1:30 The fix
2:15 So, can marching break a bridge?

Sources
Arup, "The Millennium Bridge": https://example.org/arup

@ExampleExplainersHQ
```

**Tags:** bridge resonance, mechanical resonance, Example Explainers
"""

SHORT_TEXT = """# Packaging: Why are honeycomb cells hexagons? (honeycomb-hexagons)

Short: why honeycomb cells are hexagons.

## Title

Why are honeycomb cells hexagons?

Alternates (same rules):
- Do bees really do honeycomb geometry?

## Description

```text
Honeycomb cells are hexagons, but how they get that way is still argued.

Sources: Pirk et al. 2004; Nazzi 2016

#Honeycomb #Biology #ExampleExplainers
```

## Hashtags

#Honeycomb #Biology #ExampleExplainers
"""


def ff(*args: str) -> None:
    subprocess.run(['ffmpeg', '-v', 'error', '-y', *args], check=True)


def make_video(path: Path, seconds: float, size: str = '1280x720', vcodec: str = 'libx264', profile: str = 'high',
               acodec: str = 'aac', audio_rate: str = '192k', channels: int = 2) -> Path:
    """A video of flat colour and a tone, 5 frames a second so it encodes fast. (The preset is not ultrafast, which
    leaves x264 without the tools of the High profile.) The tone is encoded for 20 seconds and looped without
    re-encoding, which is much faster than encoding it all."""
    vopts = ['-c:v', vcodec, *(['-profile:v', profile, '-preset', 'veryfast'] if vcodec == 'libx264' else []), '-pix_fmt', 'yuv420p']
    tone = path.with_suffix('.tone.m4a')
    ff('-f', 'lavfi', '-i', 'sine=f=300:d=20:sample_rate=48000', '-ac', str(channels), '-c:a', acodec, '-b:a', audio_rate, str(tone))
    ff('-f', 'lavfi', '-i', f'color=c=blue:s={size}:r=5:d={seconds}', '-stream_loop', str(int(seconds // 20) + 1), '-i', str(tone),
       *vopts, '-c:a', 'copy', '-t', str(seconds), str(path))
    tone.unlink()
    return path


def make_timeline(seconds: float, fmt: str = 'long', scene_s: float = 30.0, chapter_every: int = 3,
                  recorded_breaks: list[AdBreak] | None = None) -> Timeline:
    """Narrated scenes scene_s long, a chapter every chapter_every scenes, four sentences a scene."""
    scenes: list[TimelineScene] = []
    lines: list[TimelineLine] = []
    words: list[Word] = []
    for i in range(int(seconds // scene_s)):
        start = i * scene_s
        chapter = f'Chapter {i // chapter_every + 1}' if fmt == 'long' and i % chapter_every == 0 else None
        scenes.append({'id': f's{i}', 'visual': 'v', 'chapter': chapter, 'start': start, 'end': start + scene_s})
        for j in range(4):
            ls = start + 1.0 + j * 7.0
            lid = f's{i}.{j}'
            lines.append({'id': lid, 'scene': f's{i}', 'text': f'Sentence {j} of scene {i}.', 'start': ls, 'end': ls + 5.5})
            words += [{'line': lid, 'w': f'w{k}', 'start': ls + k * 1.8, 'end': ls + k * 1.8 + 1.7} for k in range(3)]
    timeline: Timeline = {'duration': seconds, 'fps': 30, 'format': fmt, 'narrated_by': 't', 'scenes': scenes, 'lines': lines,
                          'words': words, 'cues': {}, 'captions': {}, 'title': 'Timeline title',
                          'envelope': {'fps': 30, 'values': []}}
    if recorded_breaks is not None:
        timeline['ad_breaks'] = recorded_breaks
    return timeline


def make_project(root: Path, video: Path, timeline: Timeline, text: str | None, text_name: str = 'upload-text.md',
                 name: str = 'demo', suffix: str = '') -> Path:
    """A finished project: out/<name><suffix>.mp4, build/timeline.json and recipe/<text_name>."""
    (root / 'out').mkdir(parents=True)
    (root / 'build').mkdir()
    (root / 'recipe').mkdir()
    (root / 'out' / f'{name}{suffix}.mp4').write_bytes(video.read_bytes())
    (root / 'build' / 'timeline.json').write_text(json.dumps(timeline))
    if text is not None:
        (root / 'recipe' / text_name).write_text(text)
    return root
