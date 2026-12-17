"""Tests for engine/render.js: how the picture chunks are encoded and how frames are captured.

Run: python3 -m unittest discover -s video-engine/tests
Needs Node 22, the Playwright Chromium from `npm ci && npx playwright install chromium`, and ffmpeg.
"""

import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path

# A render on a small CI runner with 2 cores took more than 180 s. The limit only stops a hung Chromium.
RENDER_TIMEOUT_S = 900

ROOT = Path(__file__).resolve().parents[1]
# These test renders are a second or two each, so on a runner they run at once instead of queueing for a cpu-heavy slot
# (HeavySlotTest below checks the queueing itself).
os.environ.setdefault('RENDER_IN_HEAVY', '1')
# Playwright in the engine's node_modules or on NODE_PATH (the media install), with its Chromium.
HAS_BROWSER = (bool(shutil.which('node')) and bool(shutil.which('ffmpeg'))
               and subprocess.run(['node', '-e', "require.resolve('playwright')"], cwd=ROOT,
                                  capture_output=True).returncode == 0)


def render_second(project: Path, start: int, *flags: str) -> bytes:
    """Render one second of the project's 9:16 picture on one worker and return the mp4."""
    res = subprocess.run(['node', str(ROOT / 'engine' / 'render.js'), str(project), '--aspect', '9:16', '--from', str(start),
                          '--to', str(start + 1), '--workers', '1', *flags], capture_output=True, text=True, cwd=ROOT, timeout=RENDER_TIMEOUT_S)
    if res.returncode != 0:
        raise AssertionError(f'render.js failed:\n{res.stderr}')
    if '--capture' not in flags and 'DevTools capture unavailable' in res.stderr:
        raise AssertionError(f'the default render fell back to page.screenshot:\n{res.stderr}')
    return (project / 'build' / 'vertical' / 'picture-part.mp4').read_bytes()


@unittest.skipUnless(HAS_BROWSER, 'needs node, playwright and ffmpeg')
class PictureChunkTest(unittest.TestCase):
    project: Path
    tmp: tempfile.TemporaryDirectory[str]

    @classmethod
    def setUpClass(cls) -> None:
        cls.tmp = tempfile.TemporaryDirectory()
        cls.project = Path(cls.tmp.name)
        for name in ('script.py', 'scenes.js'):
            shutil.copy(ROOT / 'examples' / 'hello' / name, cls.project / name)
        subprocess.run([sys.executable, str(ROOT / 'engine' / 'voice.py'), str(cls.project), '--no-voice'], check=True,
                       capture_output=True, timeout=120)

    @classmethod
    def tearDownClass(cls) -> None:
        cls.tmp.cleanup()

    def test_chunks_are_encoded_on_one_thread(self) -> None:
        # x264 records its settings in the stream
        found = re.search(rb' threads=(\d+) ', render_second(self.project, 0))
        self.assertIsNotNone(found, 'no x264 settings in the chunk')
        self.assertEqual(found.group(1) if found else b'', b'1')

    def test_chunks_are_a_fast_low_crf_intermediate(self) -> None:
        settings = render_second(self.project, 0)
        self.assertIn(b' subme=4 ', settings)  # faster (medium is subme=7)
        self.assertIn(b' crf=13.0 ', settings)

    def test_fast_capture_gives_the_same_picture_as_playwright_screenshots(self) -> None:
        self.assertEqual(render_second(self.project, 6), render_second(self.project, 6, '--capture', 'playwright'))


@unittest.skipUnless(HAS_BROWSER, 'needs node, playwright and ffmpeg')
class DeadBrowserTest(unittest.TestCase):
    """A page that stops answering fails its chunk with the frame named, instead of hanging the render (MEDAA-427)."""

    def test_a_frozen_page_fails_the_chunk_instead_of_hanging(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            project = Path(tmp)
            shutil.copy(ROOT / 'examples' / 'hello' / 'script.py', project / 'script.py')
            scenes = (ROOT / 'examples' / 'hello' / 'scenes.js').read_text()
            # from frame 10 on, renderAt never returns (a renderer that is gone answers no call either)
            scenes += ("\nwindow.addEventListener('load', () => { const r = window.renderAt; "
                       "window.renderAt = t => { if (t >= 10 / 30) { for (;;) {} } return r(t); }; });\n")
            (project / 'scenes.js').write_text(scenes)
            subprocess.run([sys.executable, str(ROOT / 'engine' / 'voice.py'), str(project), '--no-voice'], check=True,
                           capture_output=True, timeout=120)
            res = subprocess.run(['node', str(ROOT / 'engine' / 'render.js'), str(project), '--aspect', '9:16', '--from',
                                  '0', '--to', '1', '--workers', '1'], capture_output=True, text=True, cwd=ROOT,
                                 timeout=120, env={**os.environ, 'RENDER_FRAME_STALL_S': '2'})
            self.assertNotEqual(res.returncode, 0)
            self.assertIn('frame 10 stalled for 2 s (at frame 10)', res.stderr)
            self.assertEqual(res.stderr.count('rendering it again'), 2)


@unittest.skipUnless(HAS_BROWSER, 'needs node, playwright and ffmpeg')
@unittest.skipUnless(sys.platform == 'linux', "the 400 MB limit is for Linux: macOS ps counts more of node's memory "
                                             '(the unchanged engine measured 429 MB here)')
class ChunkMemoryTest(unittest.TestCase):
    """A chunk's node process does not keep the frames it has captured: each 9:16 PNG is about 4 MB, so a leak shows
    as memory that grows with the frame count (it reached 2.8 GB at 600 frames and killed whole Shorts)."""

    def test_node_memory_stays_flat_over_210_frames(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            project = Path(tmp)
            shutil.copy(ROOT / 'examples' / 'hello' / 'script.py', project / 'script.py')
            # noise over the whole frame, so each PNG is full size (the hello scenes alone compress to about 150 KB)
            noise = ("\nwindow.addEventListener('load', () => { const r = window.renderAt; const c = document.createElement('canvas'); "
                     "c.width = 1080; c.height = 1920; c.style.cssText = 'position:fixed;left:0;top:0;opacity:0.5'; "
                     "document.body.appendChild(c); const g = c.getContext('2d'); const im = g.createImageData(1080, 1920); "
                     "const px = new Uint32Array(im.data.buffer); let x = 7; window.renderAt = t => { r(t); "
                     "for (let i = 0; i < px.length; i++) { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; px[i] = x | 0xff000000; } "
                     "g.putImageData(im, 0, 0); }; });\n")
            (project / 'scenes.js').write_text((ROOT / 'examples' / 'hello' / 'scenes.js').read_text() + noise)
            subprocess.run([sys.executable, str(ROOT / 'engine' / 'voice.py'), str(project), '--no-voice'], check=True,
                           capture_output=True, timeout=120)
            proc = subprocess.Popen(['node', str(ROOT / 'engine' / 'render.js'), str(project), '--aspect', '9:16',
                                     '--from', '0', '--to', '7', '--workers', '1'], cwd=ROOT,
                                    stdout=subprocess.DEVNULL, stderr=(project / 'render.log').open('w'))
            peak_kb = 0
            while proc.poll() is None:  # node's own resident memory, not Chromium's or ffmpeg's
                rss = subprocess.run(['ps', '-o', 'rss=', '-p', str(proc.pid)], capture_output=True, text=True).stdout
                peak_kb = max(peak_kb, int(rss.strip() or 0))
                time.sleep(0.2)
            self.assertEqual(proc.returncode, 0, (project / 'render.log').read_text())
        # 210 frames held about 1.3 GB with the leak; node itself needs about 150 MB
        self.assertLess(peak_kb // 1024, 400, f'node peaked at {peak_kb // 1024} MB over 210 frames')


@unittest.skipUnless(HAS_BROWSER, 'needs node, playwright and ffmpeg')
class HeavySlotTest(unittest.TestCase):
    """On the server a picture render run directly (a lane or part) queues for a cpu-heavy slot through `heavy`, and
    uses no more workers than the slot's HEAVY_THREADS; stills do not queue."""

    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.project = Path(self.tmp.name) / 'p'
        self.project.mkdir()
        for name in ('script.py', 'scenes.js'):
            shutil.copy(ROOT / 'examples' / 'hello' / name, self.project / name)
        subprocess.run([sys.executable, str(ROOT / 'engine' / 'voice.py'), str(self.project), '--no-voice'], check=True,
                       capture_output=True, timeout=120)
        # a stand-in for tools/heavy: logs how it was called and runs the command inside a "slot" of one thread
        bin_dir = Path(self.tmp.name) / 'bin'
        bin_dir.mkdir()
        self.calls = Path(self.tmp.name) / 'heavy-calls.txt'
        (bin_dir / 'heavy').write_text(f'#!/bin/sh\necho "$@" >> {self.calls}\nwhile [ "$1" != "--" ]; do shift; done; shift\n'
                                       'HEAVY_SLOT=cpu-heavy HEAVY_THREADS=1 exec "$@"\n')
        (bin_dir / 'heavy').chmod(0o755)
        self.env = {k: v for k, v in os.environ.items() if k not in ('RENDER_IN_HEAVY', 'HEAVY_SLOT', 'HEAVY_THREADS')}
        self.env['PATH'] = f"{bin_dir}{os.pathsep}{self.env.get('PATH', '')}"

    def tearDown(self) -> None:
        self.tmp.cleanup()

    def render(self, *flags: str) -> subprocess.CompletedProcess[str]:
        return subprocess.run(['node', str(ROOT / 'engine' / 'render.js'), str(self.project), '--aspect', '9:16', *flags],
                              capture_output=True, text=True, cwd=ROOT, timeout=RENDER_TIMEOUT_S, env=self.env)

    def test_a_direct_picture_render_queues_and_keeps_to_the_slot_threads(self) -> None:
        res = self.render('--from', '0', '--to', '1', '--workers', '4')
        self.assertEqual(res.returncode, 0, res.stderr)
        calls = self.calls.read_text()
        self.assertIn('run --optional --slot cpu-heavy --label render.js p 9:16 0-1 s --', calls)
        self.assertTrue((self.project / 'build' / 'vertical' / 'picture-part.mp4').exists())
        self.assertIn('picture: 30 frames on 1 worker in', res.stdout)  # HEAVY_THREADS=1, not the 4 asked for

    def test_drafts_and_kept_parts_queue_ahead_of_finals(self) -> None:
        """--priority 1 (higher runs first, default 0) lets small renders pass the finals waiting for the slot."""
        for flags in (('--draft',), ('--from', '0', '--to', '1', '--part')):
            with self.subTest(flags=flags):
                self.calls.unlink(missing_ok=True)
                res = self.render(*flags)
                self.assertEqual(res.returncode, 0, res.stderr)
                self.assertIn('--slot cpu-heavy --priority 1 --label', self.calls.read_text())

    def test_a_final_picture_render_keeps_the_default_priority(self) -> None:
        res = self.render('--from', '0', '--to', '1')
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertNotIn('--priority', self.calls.read_text())

    def test_stills_do_not_queue(self) -> None:
        res = self.render('--stills', '1')
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertFalse(self.calls.exists())


@unittest.skipUnless(HAS_BROWSER, 'needs node, playwright and ffmpeg')
class DraftTest(unittest.TestCase):
    """--draft renders the whole picture at half scale, labelled DRAFT, to its own file; the full picture is untouched."""

    def test_draft_picture_is_half_scale_and_labelled(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            project = Path(tmp)
            for name in ('script.py', 'scenes.js'):
                shutil.copy(ROOT / 'examples' / 'hello' / name, project / name)
            subprocess.run([sys.executable, str(ROOT / 'engine' / 'voice.py'), str(project), '--no-voice'], check=True,
                           capture_output=True, timeout=120)
            res = subprocess.run(['node', str(ROOT / 'engine' / 'render.js'), str(project), '--aspect', '9:16', '--draft',
                                  '--workers', '2'], capture_output=True, text=True, cwd=ROOT, timeout=300)
            self.assertEqual(res.returncode, 0, res.stderr)
            self.assertIn('picture (draft, half scale):', res.stdout)
            out = project / 'build' / 'vertical' / 'picture-draft.mp4'
            size = subprocess.run(['ffprobe', '-v', 'error', '-select_streams', 'v:0', '-show_entries',
                                   'stream=width,height', '-of', 'csv=p=0', str(out)], capture_output=True, text=True).stdout
            self.assertEqual(size.strip(), '540,960')
            self.assertFalse((project / 'build' / 'vertical' / 'picture.mp4').exists())
            # the DRAFT label: a red box near the top left corner of the first frame
            rgb = subprocess.run(['ffmpeg', '-v', 'error', '-i', str(out), '-frames:v', '1', '-vf', 'crop=4:4:30:24',
                                  '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], capture_output=True).stdout
            r, g, b = rgb[0], rgb[1], rgb[2]
            self.assertTrue(r > 120 and g < 70 and b < 70, f'no red DRAFT label at the top left: {(r, g, b)}')

    def test_draft_is_the_whole_picture_only(self) -> None:
        res = subprocess.run(['node', str(ROOT / 'engine' / 'render.js'), str(ROOT / 'examples' / 'hello'), '--draft',
                              '--from', '0', '--to', '1'], capture_output=True, text=True, cwd=ROOT, timeout=60)
        self.assertEqual(res.returncode, 2)
        self.assertIn('--draft renders the whole picture only', res.stderr)


@unittest.skipUnless(HAS_BROWSER, 'needs node, playwright and ffmpeg')
class JoinPartsTest(unittest.TestCase):
    """Parts rendered one at a time (--part) join into the picture with their text boxes (--join-parts)."""

    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.project = Path(self.tmp.name)
        for name in ('script.py', 'scenes.js'):
            shutil.copy(ROOT / 'examples' / 'hello' / name, self.project / name)
        subprocess.run([sys.executable, str(ROOT / 'engine' / 'voice.py'), str(self.project), '--no-voice'], check=True,
                       capture_output=True, timeout=120)
        import json
        self.total = -(-int(json.loads((self.project / 'build' / 'timeline.json').read_text())['duration'] * 1000) * 30 // 1000)
        self.parts = self.project / 'build' / 'landscape' / 'parts'
        self.parts.mkdir(parents=True)

    def tearDown(self) -> None:
        self.tmp.cleanup()

    def fake_part(self, a: int, b: int, text: str) -> None:
        import json
        name = f'p{a:06d}-{b:06d}'
        subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=black:s=64x36:d=0.2:r=30', '-pix_fmt',
                        'yuv420p', str(self.parts / f'{name}.mp4')], check=True)
        frames = [{'frame': a, 't': a / 30, 'items': [{'text': text, 'kind': 'label', 'box': [10, 10, 100, 30]}]}]
        (self.parts / f'{name}.json').write_text(json.dumps({'from': a, 'to': b, 'frames': frames}))

    def join(self) -> subprocess.CompletedProcess[str]:
        return subprocess.run(['node', str(ROOT / 'engine' / 'render.js'), str(self.project), '--join-parts'],
                              capture_output=True, text=True, cwd=ROOT, timeout=120)

    def test_parts_that_cover_the_timeline_join_with_their_text(self) -> None:
        import json
        self.fake_part(0, 100, 'first')
        self.fake_part(100, self.total, 'second')
        res = self.join()
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertTrue((self.project / 'build' / 'landscape' / 'picture.mp4').exists())
        layout = json.loads((self.project / 'build' / 'layout.json').read_text())['aspects']['16:9']
        self.assertEqual([it['text'] for fr in layout['frames'] for it in fr['items']], ['first', 'second'])

    def test_parts_split_between_frames_meet_at_one_frame(self) -> None:
        # 0.05 s is frame 1.5: the part before it and the part after it both take frame 2 as the boundary
        for a, b in (('0', '0.05'), ('0.05', '0.1')):
            res = subprocess.run(['node', str(ROOT / 'engine' / 'render.js'), str(self.project), '--from', a, '--to', b,
                                  '--part', '--workers', '1'], capture_output=True, text=True, cwd=ROOT, timeout=RENDER_TIMEOUT_S)
            self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(sorted(p.name for p in self.parts.glob('*.json')), ['p000000-000002.json', 'p000002-000003.json'])

    def test_a_gap_between_parts_stops_the_join(self) -> None:
        self.fake_part(0, 100, 'first')
        self.fake_part(120, self.total, 'second')
        res = self.join()
        self.assertNotEqual(res.returncode, 0)
        self.assertIn('frames 100 to 120 are missing', res.stderr)


@unittest.skipUnless(HAS_BROWSER, 'needs node, playwright and ffmpeg')
class ImageLoaderTest(unittest.TestCase):
    """image() loads a raster from the project folder, and the first frame waits for it."""

    def project(self, root: Path, art: str) -> Path:
        (root / 'art').mkdir()
        subprocess.run(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'color=red:s=64x64', '-frames:v', '1',
                        str(root / 'art' / 'red.png')], check=True)
        (root / 'script.py').write_text("NAME = 'img'\nFORMAT = 'short'\nSCENES = [{'id': 'pic', 'hold': 1.0}]\n")
        (root / 'scenes.js').write_text(
            "scene('pic', root => { const im = image('" + art + "'); const c = el('canvas', {}, root);"
            " c.width = W; c.height = H; const ctx = c.getContext('2d');"
            " return () => ctx.drawImage(im, 0, 0, W, H); });\n")
        subprocess.run([sys.executable, str(ROOT / 'engine' / 'voice.py'), str(root), '--no-voice'], check=True,
                       capture_output=True, timeout=120)
        return root

    def still(self, project: Path) -> subprocess.CompletedProcess[str]:
        return subprocess.run(['node', str(ROOT / 'engine' / 'render.js'), str(project), '--aspect', '9:16',
                               '--stills', '0.5'], capture_output=True, text=True, cwd=ROOT, timeout=RENDER_TIMEOUT_S)

    def test_a_project_image_is_drawn_on_the_first_frame(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            p = self.project(Path(tmp), 'art/red.png')
            res = self.still(p)
            self.assertEqual(res.returncode, 0, res.stderr)
            png = next((p / 'build' / 'vertical' / 'stills').glob('*.png'))
            pixel = subprocess.run(['ffmpeg', '-v', 'error', '-i', str(png), '-vf', 'crop=1:1:540:960', '-f', 'rawvideo',
                                    '-pix_fmt', 'rgb24', '-'], capture_output=True, check=True).stdout
            self.assertGreater(pixel[0], 200)
            self.assertLess(pixel[1], 60)

    def test_an_ink_canvas_layer_fills_the_whole_frame(self) -> None:
        """A scene root sits 44 px down the stage; Ink.canvasLayer lifts its canvas so the top and bottom rows are drawn."""
        with tempfile.TemporaryDirectory() as tmp:
            p = self.project(Path(tmp), 'art/red.png')
            (p / 'scenes.js').write_text(
                "scene('pic', root => { const ctx = Ink.canvasLayer(root, W, H);"
                " return () => { ctx.fillStyle = '#ff0000'; ctx.fillRect(0, 0, W, H); }; });\n")
            res = self.still(p)
            self.assertEqual(res.returncode, 0, res.stderr)
            png = next((p / 'build' / 'vertical' / 'stills').glob('*.png'))
            for y in (2, 1917):
                pixel = subprocess.run(['ffmpeg', '-v', 'error', '-i', str(png), '-vf', f'crop=1:1:540:{y}', '-f',
                                        'rawvideo', '-pix_fmt', 'rgb24', '-'], capture_output=True, check=True).stdout
                self.assertGreater(pixel[0], 200, f'row {y}')
                self.assertLess(pixel[1], 60, f'row {y}')

    def test_a_missing_image_stops_the_render(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            res = self.still(self.project(Path(tmp), 'art/missing.png'))
            self.assertIn('image failed to load: art/missing.png', res.stderr)


@unittest.skipUnless(HAS_BROWSER, 'needs node, playwright and ffmpeg')
class ChannelOnScreenTest(unittest.TestCase):
    """channelName() and channelHandle() (kit/channel.js) give scenes the channel's name and @handle from
    engine/channels.json, also for a script that names the channel by its old name (MEDAA-537)."""

    def still(self, root: Path, channel: str, name: str, handle: str) -> subprocess.CompletedProcess[str]:
        (root / 'script.py').write_text(f"NAME = 'ch'\nFORMAT = 'short'\nCHANNEL = {channel!r}\n"
                                        "SCENES = [{'id': 'end', 'hold': 1.0}]\n")
        (root / 'scenes.js').write_text(
            "scene('end', root => { const got = channelName() + ' ' + channelHandle();"
            f" if (got !== {name + ' ' + handle!r}) throw new Error('channel on screen: ' + got);"
            " return () => {}; });\n")
        subprocess.run([sys.executable, str(ROOT / 'engine' / 'voice.py'), str(root), '--no-voice'], check=True,
                       capture_output=True, timeout=120)
        return subprocess.run(['node', str(ROOT / 'engine' / 'render.js'), str(root), '--aspect', '9:16',
                               '--stills', '0.5'], capture_output=True, text=True, cwd=ROOT, timeout=RENDER_TIMEOUT_S)

    def test_scenes_read_the_name_and_handle_of_the_scripts_channel(self) -> None:
        for channel, name, handle in (('signal-archive', 'Sample Mysteries', '@SampleMysteries'),
                                      ('mysteries', 'Sample Mysteries', '@SampleMysteries'),
                                      ('example-explainers', 'Example Explainers', '@ExampleExplainersHQ')):
            with self.subTest(channel=channel), tempfile.TemporaryDirectory() as tmp:
                res = self.still(Path(tmp), channel, name, handle)
                self.assertEqual(res.returncode, 0, res.stderr)

    def test_a_wrong_name_fails_the_render(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            res = self.still(Path(tmp), 'mysteries', 'Signal Archive', '@SignalArchivist')
            self.assertNotEqual(res.returncode, 0)
            self.assertIn('channel on screen: Sample Mysteries @SampleMysteries', res.stderr)


@unittest.skipUnless(HAS_BROWSER, 'needs node, playwright and ffmpeg')
class RealMediaTest(unittest.TestCase):
    """photo() and footage() (engine/media.js): a clip shows the exact source frame on every rendered frame, and the
    timeline records each photo and clip span with its source and owner class (MEDAA-429)."""

    @classmethod
    def setUpClass(cls) -> None:
        import json
        cls.tmp = tempfile.TemporaryDirectory()
        root = cls.project = Path(cls.tmp.name)
        (root / 'footage').mkdir()
        (root / 'art').mkdir()
        # 4 s at 30 fps; frame N is grey level 3 * N
        subprocess.run(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', "nullsrc=s=96x64:r=30:d=4,geq=lum='3*N':cb=128:cr=128",
                        '-c:v', 'libx264', '-crf', '0', '-pix_fmt', 'yuv420p', str(root / 'footage' / 'ramp.mp4')], check=True)
        subprocess.run(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'color=red:s=64x64', '-frames:v', '1',
                        str(root / 'art' / 'red.png')], check=True)
        (root / 'script.py').write_text("NAME = 'media'\nFORMAT = 'short'\nSCENES = [{'id': 'pic', 'hold': 1.0},"
                                        " {'id': 'clip', 'hold': 1.0}, {'id': 'none', 'hold': 1.0}]\n")
        (root / 'scenes.js').write_text(
            "function canvas(root) { const c = el('canvas', {}, root); c.width = W; c.height = H; return c.getContext('2d'); }\n"
            "scene('pic', root => { const ctx = canvas(root); const p = photo('art/red.png', { source: 'Test archive', owner: 'free' });"
            " const unused = photo('art/red.png', { source: 'Never shown', owner: 'claim-risk' });"
            " return () => { ctx.clearRect(0, 0, W, H); p.draw(ctx, 0, 0, W, H, { tag: 'br' }); }; });\n"
            "scene('clip', (root, span) => { const ctx = canvas(root);"
            " const c = footage('footage/ramp.mp4', { in: 1.0, out: 2.0, source: 'Test news', owner: 'claim-risk', sound: true });"
            " return t => { ctx.clearRect(0, 0, W, H); c.draw(ctx, t, 0, 0, W, H); }; });\n"
            "scene('none', root => () => {});\n")
        subprocess.run([sys.executable, str(ROOT / 'engine' / 'voice.py'), str(root), '--no-voice'], check=True,
                       capture_output=True, timeout=120)
        res = subprocess.run(['node', str(ROOT / 'engine' / 'render.js'), str(root), '--aspect', '9:16', '--workers', '2'],
                             capture_output=True, text=True, cwd=ROOT, timeout=300)
        if res.returncode != 0:
            raise AssertionError(f'render.js failed:\n{res.stderr}')
        cls.timeline = json.loads((root / 'build' / 'timeline.json').read_text())

    @classmethod
    def tearDownClass(cls) -> None:
        cls.tmp.cleanup()

    def grey(self, frame: int) -> int:
        out = subprocess.run(['ffmpeg', '-v', 'error', '-i', str(self.project / 'build' / 'vertical' / 'picture.mp4'), '-vf',
                              f'select=eq(n\\,{frame}),format=gray,crop=2:2:540:960', '-fps_mode', 'passthrough', '-frames:v', '1', '-f', 'rawvideo',
                              '-pix_fmt', 'gray', '-'], capture_output=True, check=True).stdout
        return out[0]

    def test_every_frame_shows_its_source_frame(self) -> None:
        start = round(next(s for s in self.timeline['scenes'] if s['id'] == 'clip')['start'] * 30)
        for k in (0, 1, 2, 7, 15, 29):
            # rendered frame start + k shows source frame 30 + k (in = 1.0 s), grey 3 * (30 + k), in full range
            want = 3 * (30 + k)
            self.assertAlmostEqual(self.grey(start + k), round((want - 16) * 255 / 219), delta=4, msg=f'frame {k}')

    def test_the_timeline_records_each_span_with_its_owner(self) -> None:
        spans = self.timeline['real_media']
        self.assertEqual(self.timeline['real_media_aspects'], ['9:16'])
        self.assertEqual([(s['kind'], s['scene'], s['owner'], s['source']) for s in spans],
                         [('photo', 'pic', 'free', 'Test archive'), ('footage', 'clip', 'claim-risk', 'Test news')])
        pic, clip = spans
        self.assertAlmostEqual(pic['end'] - pic['start'], 1.0, delta=0.05)
        self.assertEqual((clip['in'], clip['out'], clip['src_start'], clip['sound']), (1.0, 2.0, 1.0, True))
        self.assertAlmostEqual(clip['src_end'], 2.0, delta=0.05)

    def test_record_media_writes_the_same_record_without_a_picture(self) -> None:
        """--record-media runs every frame and writes the real-media record a full render writes, capturing nothing
        (MEDAA-389: a rendered long form whose scenes registered their real photos afterwards)."""
        import json
        tl_file = self.project / 'build' / 'timeline.json'
        tl = json.loads(tl_file.read_text())
        rendered = tl.pop('real_media')
        tl.pop('real_media_aspects')
        tl_file.write_text(json.dumps(tl))
        picture = self.project / 'build' / 'vertical' / 'picture.mp4'
        before = picture.stat().st_mtime_ns
        res = subprocess.run(['node', str(ROOT / 'engine' / 'render.js'), str(self.project), '--aspect', '9:16', '--record-media'],
                             capture_output=True, text=True, cwd=ROOT, timeout=300)
        self.assertEqual(res.returncode, 0, res.stderr)
        tl = json.loads(tl_file.read_text())
        self.assertEqual(tl['real_media'], rendered)
        self.assertEqual(tl['real_media_aspects'], ['9:16'])
        self.assertEqual(picture.stat().st_mtime_ns, before)
        self.assertIn('nothing captured', res.stdout)

    def test_the_source_tag_is_logged_for_the_layout_check(self) -> None:
        import json
        layout = json.loads((self.project / 'build' / 'layout.json').read_text())['aspects']['9:16']
        self.assertIn('Test archive', {it['text'] for fr in layout['frames'] for it in fr['items']})
