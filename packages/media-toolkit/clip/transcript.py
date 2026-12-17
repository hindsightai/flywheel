"""The transcript of a source video: words with start and end times.

Two producers write it. A source's own captions (WebVTT from yt-dlp) give word times when the VTT carries inline
timestamps, as YouTube's automatic captions do. Otherwise the engine's speech recognizer (`qc transcribe`) does. Both end
up in transcript.json in the shape qc writes ({"media", "model", "words": [{"text", "start", "end"}]}), so a transcript
made by `qc transcribe` is also a valid clip transcript. Standard library only.
"""

from __future__ import annotations

import html
import json
import re
from dataclasses import dataclass
from pathlib import Path

import engine_path  # noqa: F401
from errors import SourceError
from schema import SchemaError, expect_dict, expect_list, expect_number, expect_str, field

SENTENCE_END = re.compile(r'[.!?]["”’)]?$')
SENTENCE_GAP = 0.8  # seconds of silence that end a sentence whose text has no punctuation
SENTENCE_MAX_WORDS = 30  # a sentence without punctuation or pauses is cut here so each line stays short
CUE_ONLY_WORD_SECONDS = 0.6  # the longest a word in a cue without inline timestamps is given when the cue is slow
INLINE_STAMP = re.compile(r'<(\d+:)?(\d+):(\d+)\.(\d+)>')
VTT_TIMING = re.compile(r'((?:\d+:)?\d+:\d+\.\d+)\s*-->\s*((?:\d+:)?\d+:\d+\.\d+)')
SOUND_TAG = re.compile(r'\[[^\]]*\]|\([^)]*\)|♪[^♪]*♪|>>+')


@dataclass(frozen=True)
class Word:
    text: str
    start: float
    end: float


@dataclass(frozen=True)
class Transcript:
    media: str
    source: str  # what made it, e.g. "source captions" or the recognizer's model name
    words: tuple[Word, ...]


@dataclass(frozen=True)
class Sentence:
    start: float
    end: float
    text: str


@dataclass(frozen=True)
class VttParse:
    words: tuple[Word, ...]
    word_level: bool  # True when the times came from inline timestamps; False when they were spread over each cue


def vtt_seconds(stamp: str) -> float:
    parts = stamp.split(':')
    seconds = 0.0
    for p in parts:
        seconds = seconds * 60 + float(p)
    return seconds


def clean_text(text: str) -> str:
    return re.sub(r'\s+', ' ', html.unescape(SOUND_TAG.sub(' ', text))).strip()


def tagged_words(line: str, cue_start: float, cue_end: float) -> list[Word]:
    """The words of one VTT text line that has inline timestamps (`one<00:01.5><c> two</c>`): the text before the first
    stamp starts at the cue's start, each later piece at its stamp. A word ends where the next begins."""
    pieces: list[tuple[float, str]] = []
    last = cue_start
    cursor = 0
    for m in INLINE_STAMP.finditer(line):
        pieces.append((last, line[cursor:m.start()]))
        hours = int((m.group(1) or '0:').rstrip(':'))
        last = hours * 3600 + int(m.group(2)) * 60 + int(m.group(3)) + float('0.' + m.group(4))
        cursor = m.end()
    pieces.append((last, line[cursor:]))
    words: list[tuple[float, str]] = []
    for at, raw in pieces:
        tokens = clean_text(re.sub(r'</?c[^>]*>', '', raw)).split()
        words += [(at, t) for t in tokens]
    out: list[Word] = []
    for i, (at, token) in enumerate(words):
        nxt = words[i + 1][0] if i + 1 < len(words) else min(cue_end, at + CUE_ONLY_WORD_SECONDS)
        out.append(Word(token, round(at, 3), round(max(nxt, at + 0.05), 3)))
    return out


def parse_vtt(text: str) -> VttParse:
    """Words from a WebVTT file. YouTube's automatic captions repeat each line in the next cue without timestamps, so
    only the lines with inline timestamps are read. Captions without any are spread evenly over each cue (an estimate,
    reported as word_level False)."""
    cues: list[tuple[float, float, list[str]]] = []
    for block in re.split(r'\n{2,}', text.replace('\r\n', '\n')):
        lines = block.strip('\n').split('\n')
        for k, line in enumerate(lines):
            m = VTT_TIMING.search(line)
            if m:
                cues.append((vtt_seconds(m.group(1)), vtt_seconds(m.group(2)), lines[k + 1:]))
                break
    words: list[Word] = []
    for start, end, lines in cues:
        for line in lines:
            if INLINE_STAMP.search(line):
                words += tagged_words(line, start, end)
    if words:
        return VttParse(tuple(Word(capitalize_pronoun(w.text), w.start, w.end) for w in dedupe_sorted(words)), True)
    # cue-level captions: each distinct cue text is spread over the cue by its letters
    spread: list[Word] = []
    previous = ''
    for start, end, lines in cues:
        body = clean_text(re.sub(r'<[^>]*>', '', ' '.join(lines)))
        if not body or body == previous:
            continue
        previous = body
        tokens = body.split()
        weights = [max(len(t), 1) for t in tokens]
        total = sum(weights)
        at = start
        for token, weight in zip(tokens, weights):
            length = (end - start) * weight / total
            spread.append(Word(token, round(at, 3), round(at + length, 3)))
            at += length
    return VttParse(tuple(dedupe_sorted(spread)), False)


PRONOUN_I = re.compile(r"^i(?=$|['’](?:m|ll|ve|d)\b)")


def capitalize_pronoun(word: str) -> str:
    """Automatic captions are all lower case; "i" and "i'm" are the one mistake a viewer sees at once."""
    return PRONOUN_I.sub('I', word)


def dedupe_sorted(words: list[Word]) -> list[Word]:
    """Words in time order with no word repeated at the same moment, and no word ending after the next begins."""
    out: list[Word] = []
    for w in sorted(words, key=lambda w: (w.start, w.end)):
        if out and out[-1].text == w.text and abs(out[-1].start - w.start) < 0.05:
            continue
        out.append(w)
    return [Word(w.text, w.start, min(w.end, out[i + 1].start) if i + 1 < len(out) else w.end)
            for i, w in enumerate(out)]


def read_word(value: object, what: str) -> Word:
    d = expect_dict(value, what)
    return Word(field(d, 'text', expect_str, what), float(field(d, 'start', expect_number, what)),
                float(field(d, 'end', expect_number, what)))


def load_transcript(path: Path) -> Transcript:
    """transcript.json from clip fetch, or the output of `qc transcribe`."""
    if not path.exists():
        raise SourceError(f'no transcript at {path}; run clip fetch first')
    try:
        d = expect_dict(json.loads(path.read_text()), path.name)
        words = tuple(read_word(w, f'{path.name} words[{i}]')
                      for i, w in enumerate(expect_list(d.get('words'), f'{path.name} words')))
    except (json.JSONDecodeError, SchemaError) as e:
        raise SourceError(f'{path} is not a transcript: {e}') from e
    media = d.get('media')
    source = d.get('source') or d.get('model')
    return Transcript(media if isinstance(media, str) else '', source if isinstance(source, str) else 'unknown', words)


def write_transcript(path: Path, transcript: Transcript, **extra: str | float) -> None:
    payload = {'media': transcript.media, 'source': transcript.source, **extra,
               'words': [{'text': w.text, 'start': w.start, 'end': w.end} for w in transcript.words]}
    path.write_text(json.dumps(payload, indent=1) + '\n')


def sentences(words: tuple[Word, ...]) -> list[Sentence]:
    """The words grouped into sentences: at sentence-ending punctuation, at a pause of SENTENCE_GAP, or after
    SENTENCE_MAX_WORDS words."""
    out: list[Sentence] = []
    current: list[Word] = []
    for i, w in enumerate(words):
        current.append(w)
        nxt = words[i + 1] if i + 1 < len(words) else None
        if (nxt is None or SENTENCE_END.search(w.text) or nxt.start - w.end >= SENTENCE_GAP
                or len(current) >= SENTENCE_MAX_WORDS):
            out.append(Sentence(current[0].start, current[-1].end, ' '.join(x.text for x in current)))
            current = []
    return out


def render_text(transcript: Transcript, title: str = '') -> str:
    """transcript.txt: a header, then one line per sentence as `[start seconds] text`. A sentence ends where the next
    one starts, so a moment can run from one stamp to a later one."""
    head = [f'# {title}'] if title else []
    head.append('# [seconds] sentence; a moment ends at the stamp of the sentence after its last one')
    lines = [f'[{s.start:.1f}] {s.text}' for s in sentences(transcript.words)]
    return '\n'.join([*head, *lines]) + '\n'
