"""Title, description, hashtags and chapters from a project's upload text (long form) or packaging.md (a Short).

The files are written by the editors as Markdown, and their layout has varied: the title under a "Title" heading, or
after a bold "Working title" label, or only in the first heading; the description in a fenced block after a
"Description" label or heading; hashtags in a "Hashtags" section, on the description's last line, or both. The reader
accepts each of those and takes what is there; what is missing comes back as None or empty.
"""

from __future__ import annotations

import re
from dataclasses import dataclass


@dataclass(frozen=True)
class TextChapter:
    t: float
    name: str


@dataclass(frozen=True)
class ParsedText:
    title: str | None
    description: str | None
    hashtags: tuple[str, ...]
    tags: tuple[str, ...]  # YouTube's comma-separated search tags, when the text lists them
    chapters: tuple[TextChapter, ...]


HEADING = re.compile(r'^\s{0,3}#{1,6}\s+(?P<text>.+?)\s*#*\s*$')
BOLD_LABEL = re.compile(r'^\s*\*\*(?P<label>[^*]+?)\*\*\s*(?P<rest>.*)$')
FENCE = re.compile(r'^\s*(`{3,}|~{3,})')
HASHTAG = re.compile(r'(?<![\w#&/])#[A-Za-z][A-Za-z0-9_]*')
CHAPTER_LINE = re.compile(r'^\s*(?:[-*]\s+)?(?:(\d{1,2}):)?(\d{1,2}):(\d{2})\s+[-\u2013\u2014:]?\s*(?P<name>\S.*?)\s*$')


def _label_of(line: str) -> tuple[str, str] | None:
    """(label, text after it) when the line starts a labelled part: a Markdown heading, a bold label, or 'Label:'."""
    h = HEADING.match(line)
    if h:
        return h.group('text').strip('*` '), ''
    b = BOLD_LABEL.match(line)
    if b:
        return b.group('label').strip(' :'), b.group('rest').lstrip(': ').strip()
    plain = re.match(r'^(?P<label>[A-Za-z][A-Za-z ]{0,20}):\s*(?P<rest>.*)$', line)
    if plain:
        return plain.group('label'), plain.group('rest').strip()
    return None


def _is_label(line: str, word: str) -> bool:
    found = _label_of(line)
    return found is not None and found[0].lower().startswith(word)


def _clean(text: str) -> str:
    return text.strip().strip('*_`"“” ').strip()


def _skip_parentheses(text: str) -> str:
    """text without a leading balanced '(...)' (the note some editors put between the label and the colon)."""
    text = text.lstrip()
    if not text.startswith('('):
        return text
    depth = 0
    for i, ch in enumerate(text):
        depth += ch == '('
        depth -= ch == ')'
        if depth == 0:
            return text[i + 1:]
    return text


def _section(lines: list[str], start: int) -> list[str]:
    """The lines after lines[start] up to the next heading or bold label (fenced blocks are kept whole)."""
    out: list[str] = []
    fenced = False
    for line in lines[start + 1:]:
        if FENCE.match(line):
            fenced = not fenced
        elif not fenced and (HEADING.match(line) or BOLD_LABEL.match(line)):
            break
        out.append(line)
    return out


def _first_fence(lines: list[str]) -> str | None:
    """The text of the first fenced block among lines, or None."""
    body: list[str] = []
    marker = ''
    for line in lines:
        m = FENCE.match(line)
        if m and not marker:
            marker = m.group(1)
        elif m and line.strip().startswith(marker[0] * len(marker)):
            return '\n'.join(body).strip()
        elif marker:
            body.append(line)
    return '\n'.join(body).strip() if marker else None


def _heading_title(lines: list[str]) -> str | None:
    """The first top-level heading, without a leading 'Upload text:' or 'Packaging:' and without the project slug it may end with."""
    for line in lines:
        h = HEADING.match(line)
        if h and line.lstrip().startswith('# '):
            title = re.sub(r'^(upload text|packaging)\s*[:\-\u2013\u2014]\s*', '', h.group('text'), flags=re.I)
            title = re.sub(r'\s+\([a-z0-9]+(-[a-z0-9]+)+\)$', '', title)
            return _clean(title) or None
    return None


def find_title(lines: list[str]) -> str | None:
    for i, line in enumerate(lines):
        found = _label_of(line)
        if found is None or re.sub(r'\s*\(.*$', '', found[0]).strip().lower() not in ('title', 'working title'):
            continue
        rest = found[1]
        if BOLD_LABEL.match(line):
            rest = _skip_parentheses(rest).lstrip(': ').strip()
        if rest:
            return _clean(rest)
        # a heading or a label on its own line: the title is the first plain line after it
        for body in _section(lines, i) if HEADING.match(line) else lines[i + 1:]:
            if body.strip() and not body.lstrip().startswith(('-', '*', '>', '`')):
                return _clean(body)
    return _heading_title(lines)


def find_description(lines: list[str]) -> str | None:
    for i, line in enumerate(lines):
        if not _is_label(line, 'description'):
            continue
        inline = _label_of(line)
        body = _section(lines, i)
        fenced = _first_fence(body)
        if fenced is not None:
            return fenced
        text = '\n'.join(([inline[1]] if inline and inline[1] else []) + body).strip()
        if text:
            return text
    return _first_fence(lines)


def find_tags(lines: list[str]) -> tuple[str, ...]:
    for i, line in enumerate(lines):
        found = _label_of(line)
        if found is not None and found[0].lower() == 'tags':
            text = found[1] or ' '.join(s.strip() for s in _section(lines, i) if s.strip())
            return tuple(t.strip() for t in text.split(',') if t.strip())
    return ()


def find_hashtags(lines: list[str], description: str | None) -> tuple[str, ...]:
    for i, line in enumerate(lines):
        found = _label_of(line)
        if found is not None and found[0].lower() == 'hashtags':
            text = ' '.join([found[1], *_section(lines, i)])
            tags = HASHTAG.findall(text)
            if tags:
                return tuple(dict.fromkeys(tags))
    if description:
        last = [ln for ln in description.splitlines() if ln.strip()][-1:]
        if last and HASHTAG.findall(last[0]) and not HASHTAG.sub('', last[0]).strip():
            return tuple(dict.fromkeys(HASHTAG.findall(last[0])))
        return tuple(dict.fromkeys(HASHTAG.findall(description)))
    return ()


def find_chapters(text: str) -> tuple[TextChapter, ...]:
    found: list[TextChapter] = []
    for line in text.splitlines():
        m = CHAPTER_LINE.match(line)
        if m and int(m.group(2)) < 60:
            hours = int(m.group(1) or 0)
            found.append(TextChapter(float(hours * 3600 + int(m.group(2)) * 60 + int(m.group(3))), m.group('name')))
    return tuple(found)


def parse_text(text: str) -> ParsedText:
    lines = text.splitlines()
    description = find_description(lines)
    return ParsedText(title=find_title(lines), description=description, hashtags=find_hashtags(lines, description),
                      tags=find_tags(lines), chapters=find_chapters(description if description is not None else text))
