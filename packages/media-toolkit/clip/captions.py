"""The captions and the title of a clip, as one ASS subtitle file that ffmpeg's libass filter burns in.

Captions follow the engine's Shorts captions: the same chunking (voice.short_chunks: 1 to 3 words, at most the format's
characters, never ending on a word that opens the next phrase), the same on-screen timing (voice.caption_spans), the same
type (Fredoka from the engine's fonts, white with a dark outline, the spoken word in the accent colour) and the same
place (about 70 percent down the frame, above the bottom margin the platforms cover). The title sits at the top of the
frame, below the top margin, for the whole clip. Standard library only besides the engine's own modules.
"""

from __future__ import annotations

import math
import re
from dataclasses import dataclass
from pathlib import Path

import engine_path  # noqa: F401
import formats
import phrases
import voice
from errors import MomentError
from moments import MAX_TITLE_CHARS
from schema import CaptionWord, load_aspects
from transcript import Word

ASPECT = load_aspects()['9:16']
WIDTH, HEIGHT = ASPECT['width'], ASPECT['height']
MARGIN_TOP = int(ASPECT['safe_margins']['top'])  # the platforms' controls cover this much of the top
MARGIN_BOTTOM = int(ASPECT['safe_margins']['bottom'])
# The engine's Fredoka is a variable font that ffmpeg's libass does not use (it falls back to another face), so clip
# carries the Bold instance of it (fonttools instancer: wght=700 wdth=100), under the same licence.
FONTS = Path(__file__).resolve().parent / 'fonts'

CAPTION_CENTRE_Y = 1340  # stage.css: the Shorts caption sits 380 px below the middle of a 1920 px frame
CAPTION_SIZE = 86
CAPTION_OUTLINE = 9
TITLE_SIZE = 70
TITLE_LINE_HEIGHT = 88
TITLE_TOP = MARGIN_TOP + 20
TITLE_CHARS_PER_LINE = 24
TITLE_MAX_LINES = 3
CAPTION_HALF_HEIGHT = 80  # about half the height of the outlined caption line
PAUSE_BREAK = 0.6  # a pause this long ends a caption, so a caption does not hang over silence (the engine's bridge)

WHITE = '&H00FFFFFF'
ACCENT = '&H001DB2FF'  # the engine's #ffb21d, in ASS's blue-green-red order
OUTLINE = '&H00241A1A'  # the engine's #1a1424
SHADOW = '&H90241A1A'
TITLE_BOX = '&H70241A1A'


@dataclass(frozen=True)
class Event:
    start: float
    end: float
    text: str  # ASS text with override tags


def title_bottom(lines: int) -> int:
    return TITLE_TOP + lines * TITLE_LINE_HEIGHT


def wrap_title(title: str) -> list[str]:
    """The title on at most TITLE_MAX_LINES balanced lines, broken at phrase boundaries (phrases.best_text_break)."""
    text = re.sub(r'\s+', ' ', title).strip()
    if not text:
        raise MomentError('the title is empty')
    if len(text) > MAX_TITLE_CHARS:
        raise MomentError(f'the title is {len(text)} characters; the most that fits is {MAX_TITLE_CHARS}')
    count = min(TITLE_MAX_LINES, math.ceil(len(text) / TITLE_CHARS_PER_LINE))
    lines: list[str] = []
    rest = text
    for left in range(count, 1, -1):
        if len(rest) <= TITLE_CHARS_PER_LINE:
            break
        cut = phrases.best_text_break(rest, math.ceil(len(rest) / left) + 3, min_part=4)
        lines.append(rest[:cut])
        rest = rest[cut:].lstrip()
    lines.append(rest)
    longest = max(len(line) for line in lines)
    if longest > TITLE_CHARS_PER_LINE + 6:
        raise MomentError(f'the title does not fit on {TITLE_MAX_LINES} lines (a line of {longest} characters, one word too '
                          f'long to wrap); shorten it')
    return lines


def escape(text: str) -> str:
    """Text for an ASS dialogue line: no override braces or backslashes from the speech."""
    return text.replace('\\', '').replace('{', '(').replace('}', ')')


def centis(seconds: float) -> str:
    cs = round(seconds * 100)
    return f'{cs // 360000}:{cs // 6000 % 60:02d}:{cs // 100 % 60:02d}.{cs % 100:02d}'


def caption_chunks(words: tuple[Word, ...]) -> list[list[Word]]:
    """The words in caption chunks: the engine's rules, applied to each run of speech between pauses."""
    profile = formats.profile('short').captions
    runs: list[list[Word]] = []
    for w in words:
        if runs and w.start - runs[-1][-1].end < PAUSE_BREAK:
            runs[-1].append(w)
        else:
            runs.append([w])
    by_key = {(w.start, w.end, w.text): w for w in words}
    chunks: list[list[Word]] = []
    for run in runs:
        caption_words: list[CaptionWord] = [{'w': w.text, 'start': w.start, 'end': w.end} for w in run]
        for chunk in voice.short_chunks(caption_words, profile.max_words, profile.max_chars):
            chunks.append([by_key[(c['start'], c['end'], c['w'])] for c in chunk])
    return chunks


def caption_events(words: tuple[Word, ...], duration: float) -> list[Event]:
    """One event per spoken word: its chunk, with the word that is being said in the accent colour. The first word of a
    chunk appears when the chunk's on-screen time starts; each later word's event starts at that word's start."""
    chunks = caption_chunks(words)
    spans = voice.caption_spans([(c[0].start, c[-1].end) for c in chunks], duration, loop=False)
    events: list[Event] = []
    for chunk, (on, off) in zip(chunks, spans):
        for k, word in enumerate(chunk):
            start = on if k == 0 else word.start
            end = chunk[k + 1].start if k + 1 < len(chunk) else off
            if end <= start:
                continue
            text = ' '.join(f'{{\\c{ACCENT}&}}{escape(w.text)}{{\\c{WHITE}&}}' if i == k else escape(w.text)
                            for i, w in enumerate(chunk))
            events.append(Event(start, end, text))
    return events


def build_ass(title: str, words: tuple[Word, ...], duration: float) -> str:
    lines = wrap_title(title)
    head = f'''[Script Info]
ScriptType: v4.00+
PlayResX: {WIDTH}
PlayResY: {HEIGHT}
WrapStyle: 2
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Caption,Fredoka,{CAPTION_SIZE},{WHITE},{WHITE},{OUTLINE},{SHADOW},-1,0,0,0,100,100,0,0,1,{CAPTION_OUTLINE},4,5,60,60,0,1
Style: Title,Fredoka,{TITLE_SIZE},{WHITE},{WHITE},{TITLE_BOX},{TITLE_BOX},-1,0,0,0,100,100,0,0,3,14,0,8,60,60,0,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
'''
    rows = [f'Dialogue: 0,{centis(0)},{centis(duration)},Title,,0,0,0,,'
            f'{{\\an8\\pos({WIDTH // 2},{TITLE_TOP})}}{"\\N".join(escape(line) for line in lines)}']
    rows += [f'Dialogue: 1,{centis(e.start)},{centis(e.end)},Caption,,0,0,0,,'
             f'{{\\an5\\pos({WIDTH // 2},{CAPTION_CENTRE_Y})}}{e.text}' for e in caption_events(words, duration)]
    return head + '\n'.join(rows) + '\n'


def write_ass(path: Path, title: str, words: tuple[Word, ...], duration: float) -> None:
    path.write_text(build_ass(title, words, duration))
