"""One engine for Shorts and long form: the tests that stop the two formats drifting apart again.

- Both formats build the same project through the same stages (build.sh logs each stage).
- No code outside engine/formats.py and formats.json tells a Short from a long-form video: no comparison with
  'short' or 'long', no 180 s limit, no portrait test standing in for the format.
- Every music style, and every look of the canvas kit, works in both formats and both frame shapes.

Run: python3 -m unittest discover -s video-engine/tests
The build and kit tests need ffmpeg, Node 22 and the Playwright Chromium; the style test needs numpy.
"""

import importlib.util
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
REPO = ROOT.parent
ENGINE = ROOT / 'engine'
sys.path.insert(0, str(ENGINE))

import formats  # noqa: E402

# Playwright in the engine's node_modules or on NODE_PATH (the media install), with its Chromium.
HAS_BROWSER = (bool(shutil.which('node')) and bool(shutil.which('ffmpeg'))
               and subprocess.run(['node', '-e', "require.resolve('playwright')"], cwd=ROOT,
                                  capture_output=True).returncode == 0)
HAVE_NUMPY = importlib.util.find_spec('numpy') is not None

# The code that may not branch on the format: the engine and the checks.
CODE = [ROOT / 'build.sh', *sorted(ENGINE.rglob('*.py')), *sorted(ENGINE.rglob('*.js')), *sorted((REPO / 'qc').glob('*.py'))]
EXEMPT = {ENGINE / 'formats.py'}
FORMAT_BRANCH = [
    (re.compile(r'''['"](short|long)['"]'''), "a 'short' or 'long' literal"),
    (re.compile(r'[<>]=?\s*180(\.0)?\b|\b180(\.0)?\s*[<>]=?'), 'a comparison with 180 s'),
    (re.compile(r'\b(H|h|height)\s*[<>]=?\s*(W|w|width)\b|\b(W|w|width)\s*[<>]=?\s*(H|h|height)\b'),
     'a portrait test'),
]
# Lines that match a pattern without telling the formats apart, each with the reason.
ALLOWED = {
    ('cast.js', "hairStyle 'short' | 'long'"): 'a hair style',
    ('cast.js', "st.hairStyle ?? 'short'"): 'a hair style',
    ('cast.js', "hs === 'long'"): 'a hair style',
    ('synth.py', "'fly-in', 'short'"): 'a sound tag',
    ('qc.py', 'PRESET_FORMATS'): "the older --preset names, mapped to the format names",
    ('holds.py', 'if width >= height:'): 'scales the analysed frame by its longer side',
}


class NoFormatBranchingTest(unittest.TestCase):
    def test_only_the_format_profile_tells_the_formats_apart(self) -> None:
        found = []
        for path in CODE:
            if path in EXEMPT or 'node_modules' in path.parts or path.name.startswith('test_'):
                continue
            for n, line in enumerate(path.read_text(errors='replace').splitlines(), 1):
                for pattern, what in FORMAT_BRANCH:
                    if pattern.search(line) and not any(path.name == f and s in line for f, s in ALLOWED):
                        found.append(f'{path.relative_to(REPO)}:{n}: {what}: {line.strip()}')
        self.assertEqual(found, [], 'branch on the format through engine/formats.py (its profile), not here:\n'
                         + '\n'.join(found))

    def test_the_test_catches_a_branch(self) -> None:
        line = "    if duration <= 180 or style == 'short':"
        self.assertTrue(any(p.search(line) for p, _ in FORMAT_BRANCH))
        self.assertTrue(any(p.search('const PORTRAIT = H > W;') for p, _ in FORMAT_BRANCH))


def tiny_project(root: Path) -> Path:
    (root / 'script.py').write_text(
        "NAME = 'tiny'\nSCENES = [{'id': 'a', 'hold': 1.5}, {'id': 'b', 'lines': [('l1', 'One short line here.')]}]\n")
    (root / 'scenes.js').write_text(
        "scene('a', root => { const c = el('div', { text: 'A' }, root); return t => rise(c, ramp(t, 0.2)); });\n"
        "scene('b', root => { const c = el('div', { text: 'B' }, root); return t => rise(c, ramp(t, cue('l1'))); });\n")
    return root


@unittest.skipUnless(HAS_BROWSER and HAVE_NUMPY, 'needs ffmpeg, node, playwright and numpy')
class SameStagesTest(unittest.TestCase):
    def build(self, fmt: str) -> list[str]:
        with tempfile.TemporaryDirectory() as tmp:
            p = tiny_project(Path(tmp))
            aspect = formats.profile(formats.read_format_name(fmt, 'test')).aspects[0]
            res = subprocess.run([str(ROOT / 'build.sh'), str(p), '--no-voice', '--format', fmt, '--aspect', aspect,
                                  '--workers', '1'], capture_output=True, text=True, timeout=600,
                                 env={**os.environ, 'PATH': os.environ.get('PATH', '')})
            self.assertEqual(res.returncode, 0, res.stdout[-2000:] + res.stderr[-2000:])
            timeline = json.loads((p / 'build' / 'timeline.json').read_text())
            self.assertEqual(timeline['format'], fmt)
            # the stage names without the frame shape and file name each format renders
            return [re.sub(r' (\d+:\d+|tiny\S*)$', '', line) for line in res.stdout.splitlines()
                    if line.startswith('stage: ')]

    def test_both_formats_go_through_the_same_stages(self) -> None:
        short, long = self.build('short'), self.build('long')
        self.assertGreater(len(short), 5)
        self.assertEqual(short, long)


@unittest.skipUnless(HAVE_NUMPY, 'needs numpy')
class StylesInBothFormatsTest(unittest.TestCase):
    def test_every_music_style_builds_for_both_formats(self) -> None:
        import styles
        for name in ['calm', 'mallet', *styles.STYLES]:
            for fmt in formats.NAMES:
                with self.subTest(style=name, fmt=fmt), tempfile.TemporaryDirectory() as tmp:
                    p = Path(tmp)
                    (p / 'build').mkdir()
                    (p / 'script.py').write_text(f"MUSIC = {{'style': {name!r}, 'seed': 1}}\n")
                    (p / 'build' / 'timeline.json').write_text(json.dumps({
                        'duration': 12.0, 'fps': 30, 'format': fmt, 'narrated_by': 't', 'cues': {}, 'captions': {},
                        'title': '', 'lines': [], 'words': [], 'envelope': {'fps': 30, 'values': []},
                        'scenes': [{'id': 'a', 'visual': 'a', 'chapter': 'One', 'start': 0.0, 'end': 6.0},
                                   {'id': 'b', 'visual': 'b', 'chapter': 'Two', 'start': 6.0, 'end': 12.0}]}))
                    res = subprocess.run([sys.executable, str(ENGINE / 'music.py'), str(p)], capture_output=True,
                                         text=True, timeout=300)
                    self.assertEqual(res.returncode, 0, res.stderr)
                    self.assertTrue((p / 'build' / 'music.wav').exists())


@unittest.skipUnless(HAS_BROWSER, 'needs ffmpeg, node and playwright')
class KitInBothShapesTest(unittest.TestCase):
    def test_every_kit_look_draws_in_both_frame_shapes(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp) / 'kit-tour'
            shutil.copytree(ROOT / 'examples' / 'kit-tour', p)
            subprocess.run([sys.executable, str(ENGINE / 'voice.py'), str(p), '--no-voice'], check=True,
                           capture_output=True, timeout=120)
            timeline = json.loads((p / 'build' / 'timeline.json').read_text())
            middles = ','.join(f"{(s['start'] + s['end']) / 2:.1f}" for s in timeline['scenes'])
            for fmt in formats.NAMES:
                aspect = formats.profile(fmt).aspects[0]
                with self.subTest(aspect=aspect):
                    res = subprocess.run(['node', str(ENGINE / 'render.js'), str(p), '--aspect', aspect, '--stills',
                                          middles], capture_output=True, text=True, cwd=ROOT, timeout=300)
                    self.assertEqual(res.returncode, 0, res.stderr)
                    self.assertNotIn('page error', res.stderr)


if __name__ == '__main__':
    unittest.main()
