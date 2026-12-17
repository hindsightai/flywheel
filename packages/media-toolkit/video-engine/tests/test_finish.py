"""Tests for engine/finish.py: every narrated video, Short or long form, goes through the same three-bus mix, at its
format's loudness target and true-peak limit.

Run: python3 -m unittest discover -s video-engine/tests
Needs ffmpeg on PATH.
"""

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
ENGINE = ROOT / 'engine'
sys.path.insert(0, str(ENGINE))

import formats  # noqa: E402

HAS_FFMPEG = bool(shutil.which('ffmpeg'))
SECONDS = 8.0


def ff(*args: str) -> None:
    subprocess.run(['ffmpeg', '-v', 'error', '-y', *args], check=True)


def project(root: Path, fmt: str, mix: str = '') -> Path:
    """A built project up to finish.py: narration, music, a black picture and an empty caption overlay."""
    build = root / 'build'
    tag = 'vertical' if fmt == 'short' else 'landscape'
    size = '1080x1920' if fmt == 'short' else '1920x1080'
    (build / tag).mkdir(parents=True)
    (root / 'script.py').write_text(f"NAME = 'v'\nFORMAT = {fmt!r}\n{mix}")
    # speech-like narration: a tone that comes and goes, with a loud peak; music: a steady chord
    ff('-f', 'lavfi', '-i', f'sine=f=220:d={SECONDS}', '-af',
       "volume='if(lt(mod(t,1),0.6),1,0.05)':eval=frame", '-ar', '48000', '-ac', '1', str(build / 'narration.wav'))
    ff('-f', 'lavfi', '-i', f'sine=f=330:d={SECONDS + 2}', '-ar', '48000', '-ac', '2', str(build / 'music.wav'))
    ff('-f', 'lavfi', '-i', f'color=black:s={size}:r=30:d={SECONDS}', '-c:v', 'libx264', '-preset', 'ultrafast',
       '-pix_fmt', 'yuv420p', str(build / tag / 'picture.mp4'))
    ff('-f', 'lavfi', '-i', f'color=black@0:s={size}:r=30:d={SECONDS},format=argb', '-c:v', 'qtrle',
       str(build / tag / 'captions.mov'))
    (build / 'timeline.json').write_text(json.dumps({
        'duration': SECONDS, 'fps': 30, 'format': fmt, 'voice': True, 'narrated_by': 'test', 'scenes': [],
        'lines': [], 'words': [], 'cues': {}, 'captions': {}, 'title': '', 'envelope': {'fps': 30, 'values': []}}))
    (build / 'captions-landscape.srt').write_text('')
    (build / 'captions-vertical.srt').write_text('')
    return root


def finish(p: Path, fmt: str, env: dict[str, str] | None = None, draft: bool = False) -> str:
    aspect = formats.profile('short' if fmt == 'short' else 'long').aspects[0]
    run_env = dict(os.environ if env is None else env)
    # These tests run on the server's runner too, which has the Arc and the coordinator: only ArcEncodeTest's fake
    # device may lead finish.py to them.
    run_env.setdefault('VIDEO_ENGINE_ARC_DEVICE', '/nonexistent/renderD128')
    res = subprocess.run([sys.executable, str(ENGINE / 'finish.py'), str(p), '--aspect', aspect,
                          *(['--draft'] if draft else [])],
                         capture_output=True, text=True, timeout=300, env=run_env)
    if res.returncode != 0:
        raise AssertionError(res.stderr)
    return res.stdout


@unittest.skipUnless(HAS_FFMPEG, 'needs ffmpeg')
class OneMixTest(unittest.TestCase):
    def test_both_formats_use_the_three_bus_mix_at_their_own_target(self) -> None:
        for fmt in formats.NAMES:
            with self.subTest(fmt=fmt), tempfile.TemporaryDirectory() as tmp:
                p = project(Path(tmp), fmt)
                out = finish(p, fmt)
                target = formats.profile(fmt).loudness
                tag = 'vertical' if fmt == 'short' else 'landscape'
                self.assertTrue((p / 'build' / tag / 'stems' / 'voice.wav').exists(), 'no three-bus stems')
                enc = re.search(r'encoded: (-?[\d.]+) LUFS integrated, (-?[\d.]+) dBTP', out)
                self.assertIsNotNone(enc, out)
                assert enc is not None
                self.assertAlmostEqual(float(enc.group(1)), target.lufs, delta=1.0)
                self.assertLessEqual(float(enc.group(2)), target.true_peak + 0.1)

    def test_mix_in_the_script_overrides_the_format_target(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            p = project(Path(tmp), 'long', "MIX = {'target_lufs': -19.0}\n")
            enc = re.search(r'encoded: (-?[\d.]+) LUFS', finish(p, 'long'))
            assert enc is not None
            self.assertAlmostEqual(float(enc.group(1)), -19.0, delta=1.0)


@unittest.skipUnless(HAS_FFMPEG, 'needs ffmpeg')
class AdBreakSummaryTest(unittest.TestCase):
    """The finish summary names the ad breaks a long build recorded in its timeline; a Short has none."""

    def with_breaks(self, p: Path, found: list[dict[str, object]]) -> None:
        timeline = json.loads((p / 'build' / 'timeline.json').read_text())
        timeline['ad_breaks'] = found
        (p / 'build' / 'timeline.json').write_text(json.dumps(timeline))

    def test_a_long_build_prints_its_breaks_and_notes_them_in_the_facts(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            p = project(Path(tmp), 'long')
            self.with_breaks(p, [{'t': 251.0, 'kind': 'chapter', 'pause_s': 1.2, 'chapter': 'The fix',
                                  'reason': "chapter start 'The fix', 1.2 s pause"}])
            out = finish(p, 'long')
            self.assertIn("4:11  chapter start 'The fix', 1.2 s pause", out)
            self.assertIn('ad_breaks: 4:11\n', (p / 'build' / 'short-facts.txt').read_text())

    def test_a_short_prints_no_ad_breaks(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            p = project(Path(tmp), 'short')
            self.assertNotIn('ad breaks', finish(p, 'short'))
            self.assertNotIn('ad_breaks', (p / 'build' / 'short-facts.txt').read_text() if (p / 'build' / 'short-facts.txt').exists() else '')


def x264_settings(video: Path) -> str:
    """The option string x264 writes into the stream."""
    data = video.read_bytes()
    found = re.search(rb'x264 - core .*? - .*? options: ([^\x00]*)', data)
    if not found:
        raise AssertionError(f'no x264 settings in {video}')
    return found.group(1).decode()


@unittest.skipUnless(HAS_FFMPEG, 'needs ffmpeg')
class FinalEncodeTest(unittest.TestCase):
    """The finished video is x264 medium (subme 7; slow is subme 8) and, inside a coordinator slot, uses the slot's
    HEAVY_THREADS."""

    def test_medium_preset_on_the_slot_threads(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            p = project(Path(tmp), 'long')
            finish(p, 'long', env={**os.environ, 'HEAVY_THREADS': '3'})
            opts = x264_settings(p / 'out' / 'v.mp4')
            self.assertIn(' subme=7 ', f' {opts} ')
            self.assertIn(' threads=3 ', f' {opts} ')

    def test_outside_a_slot_x264_picks_its_own_threads(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            p = project(Path(tmp), 'long')
            finish(p, 'long', env={k: v for k, v in os.environ.items() if k != 'HEAVY_THREADS'})
            threads = re.search(r' threads=(\d+) ', f' {x264_settings(p / "out" / "v.mp4")} ')
            assert threads is not None
            # x264 picks about 1.5 threads per core by itself. A CI runner with 2 cores gets 3.
            self.assertGreaterEqual(int(threads.group(1)), os.cpu_count() or 1)


def probe(video: Path, entries: str) -> str:
    return subprocess.run(['ffprobe', '-v', 'error', '-show_entries', entries, '-of', 'default=nw=1:nk=1', str(video)],
                          capture_output=True, text=True).stdout.strip()


@unittest.skipUnless(HAS_FFMPEG, 'needs ffmpeg')
class DraftFinishTest(unittest.TestCase):
    """A draft finishes to <name>-draft.mp4 at half size with the draft comment, never to the final's name; the final
    deletes it and says whether it was made from what the draft was made from."""

    def draft_project(self, root: Path) -> Path:
        p = project(root, 'long')
        ff('-f', 'lavfi', '-i', f'color=black:s=960x540:r=30:d={SECONDS}', '-c:v', 'libx264', '-preset', 'ultrafast',
           '-pix_fmt', 'yuv420p', str(p / 'build' / 'landscape' / 'picture-draft.mp4'))
        return p

    def test_a_draft_is_marked_and_never_written_as_the_final(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            p = self.draft_project(Path(tmp))
            finish(p, 'long', draft=True)
            draft = p / 'out' / 'v-draft.mp4'
            self.assertEqual(sorted(f.name for f in (p / 'out').iterdir()), ['v-draft.mp4'])
            self.assertEqual(probe(draft, 'stream=width,height').split(), ['960', '540'])
            self.assertEqual(probe(draft, 'format_tags=comment'), 'video-engine draft: not for upload')

    def test_the_final_removes_the_draft_and_compares_its_sources(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            p = self.draft_project(Path(tmp))
            finish(p, 'long', draft=True)
            out = finish(p, 'long')
            self.assertFalse((p / 'out' / 'v-draft.mp4').exists())
            self.assertEqual(probe(p / 'out' / 'v.mp4', 'format_tags=comment'), '')
            self.assertIn('made from the same script, scenes, narration, music and timeline as the last draft', out)
            (p / 'scenes.js').write_text('// changed after the review\n')
            out = finish(p, 'long')
            self.assertIn('warning: the final differs from the last draft in scenes.js', out)


# A stand-in for `heavy run --slot arc ... -- ffmpeg ...`: logs its arguments, then answers as FAKE_HEAVY_MODE says.
#   not-granted  the coordinator did not grant the slot in time (heavy's exit 75)
#   run          runs the command as given (the fake device is a plain file, so QSV fails to start)
#   emulate      runs the command with x264 in place of QSV, as a granted, working Arc would encode
FAKE_HEAVY = '''#!/usr/bin/env python3
import json, os, subprocess, sys
args = sys.argv[1:]
with open(os.environ['FAKE_HEAVY_LOG'], 'a') as f:
    f.write(json.dumps(args) + '\\n')
cmd = args[args.index('--') + 1:]
mode = os.environ['FAKE_HEAVY_MODE']
if mode == 'not-granted':
    print('heavy: arc not granted within 30s: FileFlows processing 1 file(s)', file=sys.stderr)
    sys.exit(75)
if mode == 'emulate':
    out, skip = [], False
    for a in cmd:
        if skip:
            skip = False
        elif a in ('-init_hw_device', '-filter_hw_device', '-global_quality'):
            skip = True
        else:
            out.append({'h264_qsv': 'libx264', 'veryslow': 'ultrafast'}.get(a, a))
    cmd = out
sys.exit(subprocess.run(cmd).returncode)
'''


def audio_md5(video: Path) -> str:
    return subprocess.run(['ffmpeg', '-v', 'error', '-i', str(video), '-map', '0:a', '-c', 'copy', '-f', 'md5', '-'],
                          capture_output=True, text=True, check=True).stdout.strip()


def facts(p: Path) -> dict[str, str]:
    lines = (p / 'build' / 'short-facts.txt').read_text().splitlines()
    return dict(ln.split(': ', 1) for ln in lines)


@unittest.skipUnless(HAS_FFMPEG, 'needs ffmpeg')
class ArcEncodeTest(unittest.TestCase):
    """A long-form final asks the coordinator for the Arc with a short wait and encodes there when granted; when
    the slot is not granted or the Arc encode fails it encodes with x264 medium as before. Shorts, drafts and runners
    without the Arc never ask. The build's short facts say which encoder made the final."""

    def setUp(self) -> None:
        self.tmp = Path(tempfile.mkdtemp())
        bin_dir = self.tmp / 'bin'
        bin_dir.mkdir()
        (bin_dir / 'heavy').write_text(FAKE_HEAVY)
        (bin_dir / 'heavy').chmod(0o755)
        self.device = self.tmp / 'renderD128'
        self.device.write_text('')
        self.log = self.tmp / 'heavy.log'
        self.env = {**os.environ, 'PATH': f"{bin_dir}{os.pathsep}{os.environ['PATH']}",
                    'VIDEO_ENGINE_ARC_DEVICE': str(self.device), 'FAKE_HEAVY_LOG': str(self.log)}

    def tearDown(self) -> None:
        shutil.rmtree(self.tmp, ignore_errors=True)

    def calls(self) -> list[list[str]]:
        return [json.loads(ln) for ln in self.log.read_text().splitlines()] if self.log.exists() else []

    def build(self, fmt: str = 'long') -> Path:
        p = project(self.tmp / 'p', fmt)
        (p / 'build' / 'short-facts.txt').write_text('length_s: 8.00\nformat: long\n')
        return p

    def test_granted_encodes_on_the_arc_and_says_so(self) -> None:
        p = self.build()
        out = finish(p, 'long', env={**self.env, 'FAKE_HEAVY_MODE': 'emulate'})
        [call] = self.calls()
        self.assertEqual(call[:5], ['run', '--slot', 'arc', '--wait-max', '30'])
        cmd = call[call.index('--') + 1:]
        self.assertEqual(cmd[cmd.index('-c:v') + 1], 'h264_qsv')
        self.assertEqual(cmd[cmd.index('-global_quality') + 1], '18')
        self.assertIn(f'qsv=hw,child_device={self.device}', cmd)
        self.assertTrue(cmd[cmd.index('-filter_complex') + 1].endswith('format=nv12[v]'))
        # the audio comes from its own AAC encode, copied in: AAC encoded in the same run as h264_qsv came out
        # different on the server (true peak -0.1 instead of -2.1 dBTP)
        inputs = [cmd[i + 1] for i, a in enumerate(cmd) if a == '-i']
        self.assertTrue(inputs[2].endswith('final-audio.m4a'))
        self.assertEqual(cmd[cmd.index('-c:a') + 1], 'copy')
        self.assertFalse((p / 'build' / 'landscape' / 'final-audio.m4a').exists())
        self.assertIn('final encode: Arc h264_qsv veryslow global_quality 18', out)
        self.assertEqual(facts(p)['final_encode_landscape'], 'Arc h264_qsv veryslow global_quality 18')
        self.assertEqual(facts(p)['length_s'], '8.00')  # the other facts stay
        self.assertEqual(probe(p / 'out' / 'v.mp4', 'stream=codec_type').split(), ['video', 'audio'])
        self.assertRegex(out, r'encoded: -?[\d.]+ LUFS integrated')

    def test_the_arc_final_has_the_same_audio_as_the_cpu_final(self) -> None:
        p = self.build()
        finish(p, 'long', env={**self.env, 'FAKE_HEAVY_MODE': 'emulate'})
        arc = audio_md5(p / 'out' / 'v.mp4')
        finish(p, 'long', env={**self.env, 'FAKE_HEAVY_MODE': 'not-granted'})
        self.assertEqual(arc, audio_md5(p / 'out' / 'v.mp4'))

    def test_not_granted_in_time_encodes_with_x264(self) -> None:
        p = self.build()
        out = finish(p, 'long', env={**self.env, 'FAKE_HEAVY_MODE': 'not-granted'})
        self.assertEqual(len(self.calls()), 1)
        self.assertIn(' subme=7 ', f" {x264_settings(p / 'out' / 'v.mp4')} ")
        expected = 'x264 medium crf 19 (CPU); Arc not used: arc not granted within 30s: FileFlows processing 1 file(s)'
        self.assertEqual(facts(p)['final_encode_landscape'], expected)
        self.assertIn(f'final encode: {expected}', out)

    def test_a_failed_arc_encode_falls_back_to_x264(self) -> None:
        p = self.build()
        finish(p, 'long', env={**self.env, 'FAKE_HEAVY_MODE': 'run'})  # QSV cannot start on a plain file
        self.assertIn(' subme=7 ', f" {x264_settings(p / 'out' / 'v.mp4')} ")
        self.assertTrue(facts(p)['final_encode_landscape'].startswith(
            'x264 medium crf 19 (CPU); Arc not used: the Arc encode failed (exit '))

    def test_shorts_drafts_and_runners_without_the_arc_never_ask(self) -> None:
        cases = {'short': ('short', {}, False), 'draft': ('long', {}, True),
                 'no device': ('long', {'VIDEO_ENGINE_ARC_DEVICE': str(self.tmp / 'missing')}, False)}
        for case, (fmt, extra, draft) in cases.items():
            with self.subTest(case):
                shutil.rmtree(self.tmp / 'p', ignore_errors=True)
                p = self.build(fmt)
                if draft:
                    ff('-f', 'lavfi', '-i', f'color=black:s=960x540:r=30:d={SECONDS}', '-c:v', 'libx264', '-preset',
                       'ultrafast', '-pix_fmt', 'yuv420p', str(p / 'build' / 'landscape' / 'picture-draft.mp4'))
                finish(p, fmt, env={**self.env, **extra, 'FAKE_HEAVY_MODE': 'emulate'}, draft=draft)
                self.assertEqual(self.calls(), [])
                if not draft:
                    tag = 'vertical' if fmt == 'short' else 'landscape'
                    self.assertEqual(facts(p)[f'final_encode_{tag}'], 'x264 medium crf 19 (CPU)')


def band_level(wav: Path, start: float, length: float, freq: int) -> float:
    """Mean volume (dB) of a narrow band around freq in part of a file."""
    err = subprocess.run(['ffmpeg', '-v', 'info', '-ss', str(start), '-t', str(length), '-i', str(wav), '-af',
                          f'bandpass=f={freq}:width_type=h:w=40,bandpass=f={freq}:width_type=h:w=40,volumedetect',
                          '-f', 'null', '-'], capture_output=True, text=True).stderr
    m = re.search(r'mean_volume: (-?[\d.]+|-inf) dB', err)
    return -200.0 if not m or m.group(1) == '-inf' else float(m.group(1))


def lufs(wav: Path, start: float, length: float) -> float:
    """Integrated loudness (LUFS) of part of a file."""
    err = subprocess.run(['ffmpeg', '-nostats', '-ss', str(start), '-t', str(length), '-i', str(wav), '-af', 'ebur128',
                          '-f', 'null', '-'], capture_output=True, text=True).stderr
    m = re.findall(r'I:\s+(-?[\d.]+) LUFS', err)
    return float(m[-1]) if m else -200.0


@unittest.skipUnless(HAS_FFMPEG, 'needs ffmpeg')
class NaturalSoundTest(unittest.TestCase):
    """A clip played with footage(..., {sound: True}) keeps its sound on its on-screen spans, under the voice; a
    clip without it stays muted (MEDAA-429)."""

    def test_natural_sound_plays_only_where_asked_and_on_screen(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            p = project(Path(tmp), 'long')
            (p / 'footage').mkdir()
            for name, freq in (('kept', 1500), ('muted', 3000)):
                ff('-f', 'lavfi', '-i', f'color=gray:s=64x36:r=30:d=6', '-f', 'lavfi', '-i', f'sine=f={freq}:d=6',
                   '-shortest', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', str(p / 'footage' / f'{name}.mp4'))
            tl = json.loads((p / 'build' / 'timeline.json').read_text())
            base = {'aspect': '16:9', 'kind': 'footage', 'owner': 'free', 'source': 'test', 'scene': 's', 'chapter': None,
                    'in': 0.0, 'out': 6.0, 'src_start': 1.0, 'src_end': 4.0, 'start': 2.0, 'end': 5.0}
            tl['real_media'] = [{**base, 'id': 0, 'file': 'footage/kept.mp4', 'sound': True, 'gain': 0},
                                {**base, 'id': 1, 'file': 'footage/muted.mp4', 'sound': False}]
            (p / 'build' / 'timeline.json').write_text(json.dumps(tl))
            out = finish(p, 'long')
            self.assertIn('natural sound: 1 clip spans', out)
            mix = p / 'build' / 'mix.wav'
            on, off = band_level(mix, 2.5, 2.0, 1500), band_level(mix, 6.0, 1.5, 1500)
            self.assertGreater(on - off, 20, f'kept clip: {on:.1f} dB on screen, {off:.1f} dB after')
            self.assertLess(band_level(mix, 2.5, 2.0, 3000), on - 20, 'the muted clip was heard')


    def test_a_speech_clip_is_heard_at_the_voice_level_not_under_it(self) -> None:
        # a clip of a person talking (speech: True) sits at the narration's level; natural sound sits in the bed
        # under it (MEDAA-411: interview clips heard alone came out 11 dB under the narrator)
        with tempfile.TemporaryDirectory() as tmp:
            p = project(Path(tmp), 'long')
            (p / 'footage').mkdir()
            for name, freq in (('talk', 1500), ('crowd', 3000)):
                ff('-f', 'lavfi', '-i', 'color=gray:s=64x36:r=30:d=6', '-f', 'lavfi', '-i', f'sine=f={freq}:d=6',
                   '-shortest', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', str(p / 'footage' / f'{name}.mp4'))
            # the narration is silent from 2 to 5 s, where the clips play on their own
            ff('-f', 'lavfi', '-i', f'sine=f=220:d={SECONDS}', '-af',
               "volume='if(between(t,2,5),0,if(lt(mod(t,1),0.6),1,0.05))':eval=frame", '-ar', '48000', '-ac', '1',
               str(p / 'build' / 'narration.wav'))
            tl = json.loads((p / 'build' / 'timeline.json').read_text())
            base = {'aspect': '16:9', 'kind': 'footage', 'owner': 'free', 'source': 'test', 'scene': 's', 'chapter': None,
                    'in': 0.0, 'out': 6.0, 'src_start': 1.0, 'src_end': 4.0, 'start': 2.0, 'end': 5.0, 'gain': 0}
            tl['real_media'] = [{**base, 'id': 0, 'file': 'footage/talk.mp4', 'sound': True, 'speech': True},
                                {**base, 'id': 1, 'file': 'footage/crowd.mp4', 'sound': True}]
            (p / 'build' / 'timeline.json').write_text(json.dumps(tl))
            out = finish(p, 'long')
            self.assertIn('speech sound: 1 clip spans', out)
            self.assertIn('natural sound: 1 clip spans', out)
            mix = p / 'build' / 'mix.wav'
            talk, voice = lufs(mix, 2.3, 2.4), lufs(mix, 5.5, 2.5)
            self.assertLess(abs(talk - voice), 3, f'speech clip {talk:.1f} LUFS against the voice {voice:.1f} LUFS')
            talk_band, crowd = band_level(mix, 2.5, 2.0, 1500), band_level(mix, 2.5, 2.0, 3000)
            self.assertLess(crowd, talk_band - 8, f'natural sound {crowd:.1f} dB is not under the speech {talk_band:.1f} dB')


if __name__ == '__main__':
    unittest.main()
