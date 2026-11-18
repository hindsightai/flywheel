"""Where a caption may break: the one set of phrase rules for every caption the engine writes (word captions,
sentence captions, two-line wrapping, upload cues) and for the check that reads them back (qc captions).

A break should not split a phrase: not after a word that opens the phrase that follows it ("a | handle", "the |
Antikythera mechanism"), not inside a number ("two | hundred"), not after a modifier ("pretty | sure"), not inside a
name ("New | York"). A break after a sentence end or a comma is the cheapest. Standard library only.
"""

import re
from collections.abc import Sequence

# Words that open the phrase after them: a caption or a caption line should not end on one.
PHRASE_OPENERS = frozenset('''
a an the this that these those its it's their his her our your my no some each every
and or but nor so as if than when while which who whose where until because
of to in into on onto at by for from with without about around over under after before
is are was were had can could will would should very
'''.split())
# A verb right after one of those words means it closed its clause instead ("Nothing we know of | is this complex").
CLAUSE_VERBS = frozenset('is are was were be been has have had can could will would does do did may might must'.split())
NUMBER_WORDS = frozenset('''one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen
sixteen seventeen eighteen nineteen twenty thirty forty fifty sixty seventy eighty ninety hundred thousand million
billion'''.split())
MODIFIERS = frozenset('just very pretty really quite too more most less least almost nearly only even'.split())
CLOSING = re.compile(r'[.,!?;:]["”’)]?$')
SENTENCE_END = re.compile(r'[.!?]["”’)]?$')


def bare(word: str) -> str:
    return re.sub(r"[^a-z'’]", '', word.lower()).replace('’', "'")


def opens_phrase(word: str, nxt: str = '') -> bool:
    """True for a word with no closing punctuation that opens the phrase after it (nxt, the next word, when known)."""
    if CLOSING.search(word) or bare(word) not in PHRASE_OPENERS:
        return False
    return bare(nxt) not in CLAUSE_VERBS


# What a spoken number runs on into: its unit ("nineteen hundred | years"), or the rest of a range or a compound
# number ("two | or three", "fourteen hundred | and fifty", "fifty | to a hundred"). Roman concrete review, MEDAA-428.
NUMBER_UNITS = frozenset('''year years month months week weeks day days hour hours minute minutes second seconds
degree degrees percent per cent times tenths tenth hundredths millimeter millimeters millimetre millimetres
centimeter centimeters meter meters metre metres kilometer kilometers mile miles foot feet inch inches ton tons
tonne tonnes pound pounds kilogram kilograms gram grams liter liters litre litres people soldiers men workers
bc bce ad ce'''.split())
NUMBER_JOINERS = frozenset('and or to'.split())


def splits_number(left: str, right: str) -> bool:
    """A break inside a spoken number, between a number and its unit, or inside a range of numbers."""
    if bare(left.split('-')[-1]) not in NUMBER_WORDS or CLOSING.search(left):  # "twenty-five | to thirty" too
        return False
    r = bare(right).split('-')[0]
    return r in NUMBER_WORDS or r in NUMBER_UNITS or r in NUMBER_JOINERS


# Word pairs a video's script keeps together (script.py CAPTIONS['keep'], set by engine/voice.py): phrases these rules
# can't see, such as an adjective and its noun or a compound noun ("a small slab | avalanche", "the next | summer").
KEEP: set[tuple[str, str]] = set()


def keep_together(keep: Sequence[str]) -> None:
    """Make every phrase in keep (written as the script writes it) unbreakable for the captions of this build."""
    KEEP.clear()
    for phrase in keep:
        ws = [bare(w) for w in phrase.split()]
        KEEP.update(zip(ws, ws[1:]))


def break_cost(left: str, right: str) -> float:
    """How bad a break between the words left and right is: high inside a phrase, a number or a name, low after a
    sentence end or a comma."""
    cost = 0.0
    if opens_phrase(left, right):
        cost += 300
    if (bare(left), bare(right)) in KEEP and not CLOSING.search(left):
        cost += 300
    if splits_number(left, right):
        cost += 200
    if bare(left) in MODIFIERS and not CLOSING.search(left):
        cost += 120
    if bare(left) in ('up', 'down') and bare(right) == 'to' and not CLOSING.search(left):
        cost += 120  # "up | to two or three tenths": the quantity opens on "up to"
    if left[:1].isupper() and right[:1].isupper() and not CLOSING.search(left) and bare(left) not in PHRASE_OPENERS:
        cost += 150  # a name such as New York or Elisha Otis
    if SENTENCE_END.search(left):
        cost -= 25
    elif CLOSING.search(left):
        cost -= 15
    return cost


def best_text_break(s: str, max_len: int, min_part: int = 12) -> int:
    """The character index to cut s at so the first part fits max_len characters: the break with the lowest
    break_cost, then the most even parts when the rest fits on its own, never leaving a part under min_part
    characters when another break exists (MEDAA-323: "...long before the | bottom." left a word alone)."""
    words = s.split(' ')
    best: tuple[float, int] | None = None
    for k in range(1, len(words)):
        a, b = ' '.join(words[:k]), ' '.join(words[k:])
        if len(a) > max_len and best is not None:
            break
        balance = abs(len(a) - len(b)) / 2 if len(b) <= max_len else (max_len - len(a)) / 2
        cost = balance + break_cost(words[k - 1], words[k]) + (200 if min(len(a), len(b)) < min_part else 0)
        if best is None or cost < best[0]:
            best = (cost, len(a))
    return best[1] if best else len(s)


GLUE_COST = 120  # a break that costs this much or more (a phrase opener, a number, a modifier, a name) is glued


def glue(text: str) -> str:
    """The caption text with a no-break space wherever a line break would split a phrase, a number or a name, for a
    caption pill that the browser wraps itself (stage.css balances the lines): "nearly nineteen\u00a0hundred\u00a0years
    old" can only wrap before "nineteen" or after "years"."""
    words = text.split(' ')
    if len(words) < 2:
        return text
    out = words[0]
    for left, right in zip(words, words[1:]):
        out += ('\u00a0' if break_cost(left, right) >= GLUE_COST else ' ') + right
    return out


def wrap_two_lines(text: str, width: int = 42) -> str:
    """A caption on at most two lines of about width characters, broken at its best phrase break."""
    if len(text) <= width or ' ' not in text:
        return text
    cut = best_text_break(text, width, min_part=1)
    return text[:cut] + '\n' + text[cut + 1:]


def problems(cues: Sequence[Sequence[str]]) -> list[tuple[int, str]]:
    """Phrase breaks in captions, as (cue index, what is wrong), for cues given as their lines of text: a cue of one
    word inside a sentence, a cue or a line that ends on a word that opens the next phrase, a line break inside a
    number or after a modifier."""
    out: list[tuple[int, str]] = []
    texts = [' '.join(lines).split() for lines in cues]
    for k, (lines, words) in enumerate(zip(cues, texts)):
        if not words:
            continue
        text = ' '.join(words)
        prev_ends = k == 0 or not texts[k - 1] or bool(SENTENCE_END.search(texts[k - 1][-1]))
        if len(words) == 1 and not (prev_ends and SENTENCE_END.search(words[0])):
            out.append((k, f'one word left alone: "{text}"'))
        nxt = texts[k + 1][0] if k + 1 < len(texts) and texts[k + 1] else ''
        if nxt and opens_phrase(words[-1], nxt):
            out.append((k, f'splits a phrase after "{words[-1]}": "{text}" / "{" ".join(texts[k + 1])}"'))
        if nxt and splits_number(words[-1], nxt):
            out.append((k, f'splits a number after "{words[-1]}": "{text}" / "{" ".join(texts[k + 1])}"'))
        for a, b in zip(lines, lines[1:]):
            if not a.split() or not b.split():
                continue
            last, first = a.split()[-1], b.split()[0]
            if opens_phrase(last, first):
                out.append((k, f'line ends on "{last}", which opens the next phrase: "{a} / {b}"'))
            if splits_number(last, first):
                out.append((k, f'line break inside a number: "{a} / {b}"'))
            if bare(last) in MODIFIERS and not CLOSING.search(last):
                out.append((k, f'line break after a modifier: "{a} / {b}"'))
    return out
