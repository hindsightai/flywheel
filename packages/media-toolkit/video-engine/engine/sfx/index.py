"""Build and search the JSON index of the sound-effect library.

Usage: uv run --no-project --with numpy python -I engine/sfx/index.py [build] [<library>]
       python3 -I engine/sfx/index.py search <words...> [--category NAME] [--max-duration S]
The library defaults to $SFX_LIBRARY (engine/sfx/library.py). Ported from research/sfx/scripts/build_index.py and
search.py.

Scans <sfx-root>/downloads/kenney/<pack>/*.ogg and <sfx-root>/synth/*.wav and writes <sfx-root>/index.json.
Each entry: id, file (relative to <sfx-root>), group (variants of one sound share it, for round robin), tags,
categories, duration, peak_db, rms100_db (RMS of the loudest 100 ms window, used to set mix level), anchor (seconds
into the file that should land on the cue), license, source, author.
Downloaded files are only decoded by ffmpeg to raw samples; nothing in the download folders is executed.
"""

import json
import re
import subprocess
import sys
from pathlib import Path
from typing import TYPE_CHECKING, TypedDict

if TYPE_CHECKING:  # numpy is imported only where audio is measured, so a search needs no numpy
    import numpy as np
    import numpy.typing as npt

# Run with python -I, which leaves the script's folder off sys.path: add it (library.py) and engine/ (schema.py).
sys.path.insert(0, str(Path(__file__).parent))
sys.path.insert(0, str(Path(__file__).parents[1]))
from library import library_root  # noqa: E402
from schema import (expect_dict, expect_number, expect_str, field, list_of, read_json,  # noqa: E402
                    str_list)


class SynthMeta(TypedDict):
    """One entry of synth/synth.json, written by synth.py."""
    file: str
    group: str
    tags: list[str]
    anchor: float
    description: str


class LibrarySound(TypedDict):
    """The index.json fields that place a sound in a mix (engine/sfx/mix.py)."""
    file: str
    group: str
    duration: float
    peak_db: float
    rms100_db: float
    anchor: float


class IndexEntry(LibrarySound):
    """One file of the library in index.json."""
    id: str
    tags: list[str]
    categories: list[str]
    license: str
    source: str
    author: str
    description: str


SR = 48000

KENNEY = {
    'impact-sounds': 'https://kenney.nl/assets/impact-sounds',
    'interface-sounds': 'https://kenney.nl/assets/interface-sounds',
    'rpg-audio': 'https://kenney.nl/assets/rpg-audio',
}

# Extra tags for filename words, so a search for the effect a scene needs finds the file.
SYNONYMS = {
    'impact': ['hit', 'thud'], 'punch': ['hit', 'fight', 'impact'], 'soft': ['thud', 'muffled'],
    'metal': ['clang', 'mechanical'], 'glass': ['clink'], 'plate': ['metal', 'clang'], 'tin': ['metal', 'can'],
    'bell': ['ding', 'ring'], 'wood': ['knock'], 'plank': ['wood', 'knock'], 'mining': ['pickaxe', 'rock'],
    'footstep': ['step', 'walk'], 'click': ['ui', 'button'], 'select': ['ui', 'button', 'blip'],
    'confirmation': ['ui', 'success', 'positive'], 'error': ['ui', 'fail', 'buzz', 'negative'],
    'maximize': ['rise', 'expand'], 'minimize': ['fall', 'shrink'], 'switch': ['ui', 'click', 'mechanical'], 'toggle': ['ui', 'click', 'switch'],
    'tick': ['ui', 'click', 'counter'], 'scroll': ['ui', 'list'], 'glitch': ['digital', 'error'],
    'pluck': ['string'], 'bong': ['ding'], 'question': ['curious'], 'scratch': ['scrape'], 'door': ['mechanical', 'foley'], 'creak': ['wood', 'foley'],
    'coins': ['money', 'foley'], 'book': ['paper', 'page', 'foley'], 'flip': ['page', 'paper'],
    'cloth': ['foley', 'fabric', 'rustle'], 'knife': ['blade', 'slice'], 'chop': ['wood', 'impact', 'cut'],
    'latch': ['mechanical', 'click'], 'pot': ['metal', 'clang', 'kitchen'], 'leather': ['foley'],
    'belt': ['foley'], 'handle': ['foley'],
}

# The categories the channel asked for, matched against tags.
CATEGORIES = {
    'underwater': {'underwater', 'ocean'}, 'bubbles': {'bubble', 'bubbles'}, 'whoosh': {'whoosh', 'swish', 'swoosh'},
    'pop': {'pop'}, 'click': {'click', 'tick', 'switch', 'toggle', 'latch'},
    'impact': {'impact', 'hit', 'thud', 'punch', 'snap'}, 'mechanical': {'mechanical', 'metal', 'door'},
    'nature': {'nature', 'water', 'wind', 'rain'}, 'crowd': {'crowd', 'cheer', 'applause'},
    'ui': {'ui', 'button', 'blip'}, 'foley': {'foley', 'footstep', 'cloth', 'paper'},
    'reveal': {'chime', 'ding', 'reveal', 'bell'}, 'ambience': {'ambience', 'bed', 'loop'},
}


def words(stem: str) -> list[str]:
    """'impactPunch_heavy_003' -> ['impact', 'punch', 'heavy']."""
    stem = re.sub(r'([a-z])([A-Z])', r'\1 \2', stem)
    return [w.lower() for w in re.split(r'[\s_\-]+', re.sub(r'\d+', ' ', stem)) if w]


def decode(path: Path) -> 'npt.NDArray[np.float32]':
    """Mono float32 samples at 48 kHz, via ffmpeg (handles ogg and wav alike)."""
    import numpy as np
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', str(path), '-ac', '1', '-ar', str(SR), '-f', 'f32le', '-'],
                         capture_output=True, check=True).stdout
    return np.frombuffer(raw, dtype='<f4')


def measure(x: 'npt.NDArray[np.float32]') -> tuple[float, float, float, float]:
    import numpy as np
    peak = float(np.max(np.abs(x))) + 1e-12
    win = int(0.1 * SR)
    # Pad short files to one window: a 10 ms click is heard as quieter than its own 10 ms RMS suggests.
    xp = np.pad(x.astype(np.float64), (0, max(0, win - len(x))))
    sq = np.convolve(xp ** 2, np.ones(win) / win, mode='valid')
    rms = float(np.sqrt(np.max(sq))) + 1e-12
    # Onset: first 5 ms block within 30 dB of the peak. Peak time: centre of the loudest 20 ms.
    blk = int(0.005 * SR)
    env = np.sqrt(np.convolve(x.astype(np.float64) ** 2, np.ones(blk) / blk, mode='same'))
    onset = float(np.argmax(env > peak * 10 ** (-30 / 20)) / SR)
    env20 = np.convolve(x.astype(np.float64) ** 2, np.ones(4 * blk), mode='same')
    peak_t = float(np.argmax(env20) / SR)
    # np.float64 values: round() on them is numpy's rounding, which index.json has always used
    peak_db: np.float64 = 20 * np.log10(peak)
    rms_db: np.float64 = 20 * np.log10(rms)
    return peak_db, rms_db, onset, peak_t


def categories(tags: list[str]) -> list[str]:
    return sorted(c for c, keys in CATEGORIES.items() if keys & set(tags))


def entry(root: Path, path: Path, group: str, tags: list[str], anchor_hint: float | None, license_: str, source: str,
          author: str, description: str = '') -> IndexEntry:
    x = decode(path)
    peak_db, rms_db, onset, peak_t = measure(x)
    whoosh_like = bool({'whoosh', 'swish'} & set(tags))
    anchor = anchor_hint if anchor_hint is not None else (peak_t if whoosh_like else onset)
    rel = path.relative_to(root).as_posix()
    return {'id': rel.rsplit('.', 1)[0].replace('/', ':'), 'file': rel, 'group': group, 'tags': sorted(set(tags)),
            'categories': categories(tags), 'duration': round(len(x) / SR, 3), 'peak_db': round(peak_db, 1),
            'rms100_db': round(rms_db, 1), 'anchor': round(anchor, 3), 'license': license_, 'source': source,
            'author': author, 'description': description}


def score(entry: IndexEntry, query: list[str]) -> int:
    tags = set(entry['tags']) | set(entry['group'].replace('/', ' ').replace('_', ' ').split())
    return sum(2 if q in tags else 1 if any(t.startswith(q) for t in tags) else 0 for q in query)


def search(index: list[IndexEntry], query: list[str], category: str | None = None, max_duration: float | None = None,
           limit: int = 8) -> list[tuple[str, list[IndexEntry]]]:
    groups: dict[str, list[tuple[int, IndexEntry]]] = {}
    for e in index:
        if category and category not in e['categories'] or max_duration and e['duration'] > max_duration:
            continue
        s = score(e, query)
        if s:
            groups.setdefault(e['group'], []).append((s, e))
    ranked = sorted(groups.items(), key=lambda kv: (-max(s for s, _ in kv[1]), kv[0]))
    return [(g, [e for _, e in items]) for g, items in ranked[:limit]]


def read_synth_meta(value: object, what: str) -> SynthMeta:
    d = expect_dict(value, what)
    return {'file': field(d, 'file', expect_str, what), 'group': field(d, 'group', expect_str, what),
            'tags': str_list(d.get('tags'), f"{what}['tags']"), 'anchor': field(d, 'anchor', expect_number, what),
            'description': field(d, 'description', expect_str, what)}


def read_library_sound(value: object, what: str) -> LibrarySound:
    d = expect_dict(value, what)
    return {'file': field(d, 'file', expect_str, what), 'group': field(d, 'group', expect_str, what),
            'duration': field(d, 'duration', expect_number, what), 'peak_db': field(d, 'peak_db', expect_number, what),
            'rms100_db': field(d, 'rms100_db', expect_number, what), 'anchor': field(d, 'anchor', expect_number, what)}


def read_index_entry(value: object, what: str) -> IndexEntry:
    d = expect_dict(value, what)
    sound = read_library_sound(d, what)
    return {'id': field(d, 'id', expect_str, what), 'file': sound['file'], 'group': sound['group'],
            'tags': str_list(d.get('tags'), f"{what}['tags']"),
            'categories': str_list(d.get('categories'), f"{what}['categories']"), 'duration': sound['duration'],
            'peak_db': sound['peak_db'], 'rms100_db': sound['rms100_db'], 'anchor': sound['anchor'],
            'license': field(d, 'license', expect_str, what), 'source': field(d, 'source', expect_str, what),
            'author': field(d, 'author', expect_str, what), 'description': field(d, 'description', expect_str, what)}


def read_index(path: Path) -> list[IndexEntry]:
    """<sfx-root>/index.json, checked."""
    return list_of(read_json(path), read_index_entry, str(path))


def main() -> None:
    args = sys.argv[1:]
    if args and args[0] == 'search':
        import argparse
        ap = argparse.ArgumentParser(prog='index.py search')
        ap.add_argument('words', nargs='+')
        ap.add_argument('--category')
        ap.add_argument('--max-duration', type=float)
        ap.add_argument('--limit', type=int, default=8)
        a = ap.parse_args(args[1:])
        query: list[str] = [w.lower() for w in a.words]
        index = read_index(library_root() / 'index.json')
        for group, items in search(index, query, a.category, a.max_duration, a.limit):
            e = items[0]
            print(f"{group:48s} {len(items)} variants  {e['duration']:5.2f} s  rms {e['rms100_db']:6.1f} dB  {e['license']}")
        return
    if args and args[0] == 'build':
        args = args[1:]
    root = Path(args[0]).resolve() if args else library_root()
    out: list[IndexEntry] = []
    for pack, url in KENNEY.items():
        for f in sorted((root / 'downloads/kenney' / pack).glob('*.ogg')):
            ws = words(f.stem)
            tags = ws + [s for w in ws for s in SYNONYMS.get(w, [])] + ['kenney']
            if pack == 'interface-sounds':      # every file in this pack is an interface sound
                tags.append('ui')
            group = f'kenney/{pack}/' + '_'.join(ws)
            out.append(entry(root, f, group, tags, None, 'CC0-1.0', url, 'Kenney (kenney.nl)'))
    synth_meta = list_of(read_json(root / 'synth/synth.json'), read_synth_meta, str(root / 'synth/synth.json'))
    for m in synth_meta:
        f = root / 'synth' / m['file']
        anchor = m['anchor'] if m['anchor'] > 0 else None
        out.append(entry(root, f, 'synth/' + m['group'], m['tags'] + ['synth'], anchor, 'own work (synthesized)',
                         'research/sfx/scripts/synth_sfx.py', 'Agent-Business', m['description']))
    (root / 'index.json').write_text(json.dumps(out, indent=1))
    groups = len({e['group'] for e in out})
    print(f'indexed {len(out)} files in {groups} groups -> {root / "index.json"}')


if __name__ == '__main__':
    main()
