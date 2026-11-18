"""Renders one planned moment to a vertical Short: cut, reframe, captions, title, loudness, encode.

The loudness target, the true-peak limit, the voice compressor, the AAC bitrate and the x264 settings are the video
engine's own (finish.py, formats.json), imported rather than copied. Shorts encode on the CPU, as the engine does
(formats.json: arc_final_encode is false for them).
"""

from __future__ import annotations

import json
import re
import resource
import shutil
import subprocess
import time
from dataclasses import asdict, dataclass
from pathlib import Path

import engine_path  # noqa: F401
import finish
import formats
from captions import FONTS, HEIGHT, WIDTH, write_ass
from errors import SourceError
from moments import Part, Plan, Reframe
from schema import expect_dict, expect_list, expect_number, expect_str

FPS = 30  # the engine renders every video at 30 fps (voice.py timeline 'fps', render.js)
PART_FADE = 0.02  # seconds of fade at each cut, so a join between two ranges does not click
LOUDNESS_TOLERANCE = 0.25  # LU: a clip further from the target than this is levelled once more
SPEAKER_Y, SPEAKER_H = 560, 608  # with a background clip: the speaker's 16:9 frame, below the title ...
BACKGROUND_Y = SPEAKER_Y + SPEAKER_H  # ... and the background clip under it, to the bottom of the frame
BACKGROUND_FILL = '0x14101c'
BLUR_SIZE = (270, 480)  # the fit background is blurred at this size and scaled up, which is cheap and smooth


@dataclass(frozen=True)
class SourceInfo:
    seconds: float
    width: int
    height: int
    has_audio: bool


@dataclass(frozen=True)
class Options:
    reframe: Reframe = 'fit'
    crop_x: float = 0.5
    background: Path | None = None
    burn: bool = True  # False skips the captions and the title; for tests on an ffmpeg without libass


@dataclass(frozen=True)
class ClipRecord:
    """clip-N.json"""
    file: str
    source: str
    url: str | None
    range: dict[str, float]
    parts: list[dict[str, float]]
    title: str
    duration: float
    words: int
    reframe: str
    background: str | None
    lufs: float | None
    true_peak: float | None
    encode: str
    wall_seconds: float
    cpu_seconds: float


def ffmpeg(args: list[str]) -> None:
    res = subprocess.run(['ffmpeg', '-v', 'error', '-y', *args], capture_output=True, text=True)
    if res.returncode != 0:
        raise SourceError(f'ffmpeg failed ({res.returncode}): {res.stderr.strip()[-600:]}')


def has_libass() -> bool:
    out = subprocess.run(['ffmpeg', '-hide_banner', '-filters'], capture_output=True, text=True).stdout
    return re.search(r'^\s*\S+\s+ass\s', out, re.M) is not None


def probe(path: Path) -> SourceInfo:
    if not path.exists():
        raise SourceError(f'the source video {path} does not exist')
    res = subprocess.run(['ffprobe', '-v', 'error', '-show_streams', '-show_format', '-of', 'json', str(path)],
                         capture_output=True, text=True)
    if res.returncode != 0:
        raise SourceError(f'ffprobe cannot read {path}: {res.stderr.strip()[-300:]}')
    d = expect_dict(json.loads(res.stdout), 'ffprobe output')
    streams = [expect_dict(s, 'stream') for s in expect_list(d.get('streams', []), 'streams')]
    video = next((s for s in streams if s.get('codec_type') == 'video'), None)
    if video is None:
        raise SourceError(f'{path} has no video stream')
    seconds = float(expect_str(expect_dict(d.get('format'), 'format').get('duration'), 'duration'))
    return SourceInfo(seconds, int(expect_number(video.get('width'), 'width')), int(expect_number(video.get('height'), 'height')),
                      any(s.get('codec_type') == 'audio' for s in streams))


def filter_path(path: Path | str) -> str:
    """A path as a filtergraph option value."""
    return "'" + str(path).replace('\\', '\\\\').replace("'", "'\\''") + "'"


def cut_inputs(parts: tuple[Part, ...], source: Path) -> list[str]:
    """One fast-seeking input per cut of the source."""
    out: list[str] = []
    for p in parts:
        out += ['-ss', f'{p.source.start:.3f}', '-t', f'{p.source.length:.3f}', '-i', str(source)]
    return out


def audio_filter(n: int, lengths: list[float]) -> str:
    chains = []
    for i in range(n):
        fades = (f',afade=t=in:d={PART_FADE},afade=t=out:st={max(lengths[i] - PART_FADE, 0):.3f}:d={PART_FADE}'
                 if n > 1 else '')
        chains.append(f'[{i}:a:0]aresample=48000,aformat=channel_layouts=stereo{fades}[a{i}]')
    joined = (''.join(f'[a{i}]' for i in range(n)) + f'concat=n={n}:v=0:a=1,' if n > 1 else f'[a0]')
    return ';'.join(chains) + ';' + joined + finish.VOICE_COMPRESSOR + '[out]'


def level_audio(plan: Plan, source: Path, work: Path) -> Path:
    """The clip's audio at the Shorts loudness target: the cuts joined and compressed like the engine's voice bus, then
    brought to the target by finish.master. Levelled once more when the result is off by LOUDNESS_TOLERANCE."""
    target = formats.profile('short').loudness
    raw, mix, probe_file = work / 'raw.wav', work / 'mix.wav', work / 'probe.m4a'
    n = len(plan.parts)
    ffmpeg([*cut_inputs(plan.parts, source), '-filter_complex', audio_filter(n, [p.source.length for p in plan.parts]),
            '-map', '[out]', '-vn', '-ar', '48000', '-c:a', 'pcm_f32le', str(raw)])
    finish.master(raw, mix, probe_file, target.lufs, target.true_peak, plan.duration)
    lufs, _ = finish.loudness(mix)
    if lufs is not None and abs(lufs - target.lufs) > LOUDNESS_TOLERANCE:
        finish.master(raw, mix, probe_file, target.lufs, target.true_peak, plan.duration,
                      trim_db=max(-6.0, min(6.0, target.lufs - lufs)))
    return mix


def video_graph(n: int, options: Options, ass: Path | None) -> str:
    """The filtergraph from the n cut inputs (and the background clip, input n) to [out]: 1080x1920 at FPS."""
    chains = [f'[{i}:v:0]fps={FPS},setsar=1[c{i}]' for i in range(n)]
    chains.append((''.join(f'[c{i}]' for i in range(n)) + f'concat=n={n}:v=1:a=0[v]') if n > 1 else '[c0]null[v]')
    w, h = WIDTH, HEIGHT
    if options.background is not None:
        chains += [f'[v]scale={w}:{SPEAKER_H}:force_original_aspect_ratio=decrease:force_divisible_by=2[sp]',
                   f'[sp]pad={w}:{h}:(ow-iw)/2:{SPEAKER_Y}:color={BACKGROUND_FILL}[canvas]',
                   f'[{n}:v:0]fps={FPS},scale={w}:{h - BACKGROUND_Y}:force_original_aspect_ratio=increase,'
                   f'crop={w}:{h - BACKGROUND_Y},setsar=1[bg]',
                   f'[canvas][bg]overlay=0:{BACKGROUND_Y}[laid]']
    elif options.reframe == 'crop':
        # the window is centred on crop_x of the picture's width, kept inside the picture
        chains.append(f"[v]scale={w}:{h}:force_original_aspect_ratio=increase,"
                      f"crop={w}:{h}:'clip(iw*{options.crop_x:.3f}-{w // 2},0,iw-{w})':(ih-{h})/2[laid]")
    else:
        bw, bh = BLUR_SIZE
        chains += ['[v]split=2[bgsrc][fgsrc]',
                   f'[bgsrc]scale={bw}:{bh}:force_original_aspect_ratio=increase,crop={bw}:{bh},boxblur=8:2,'
                   f'scale={w}:{h}:flags=bilinear,eq=brightness=-0.15[blur]',
                   f'[fgsrc]scale={w}:{h}:force_original_aspect_ratio=decrease:force_divisible_by=2[front]',
                   '[blur][front]overlay=(W-w)/2:(H-h)/2[laid]']
    burn = f'ass=filename={filter_path(ass)}:fontsdir={filter_path(FONTS)},' if ass else ''
    chains.append(f'[laid]{burn}format=yuv420p[out]')
    return ';'.join(chains)


def encode(plan: Plan, source: Path, mix: Path, ass: Path | None, options: Options, target: Path) -> str:
    n = len(plan.parts)
    inputs = cut_inputs(plan.parts, source)
    if options.background is not None:
        inputs += ['-stream_loop', '-1', '-i', str(options.background)]
    inputs += ['-i', str(mix)]
    audio_index = n + (1 if options.background is not None else 0)
    global_threads, encoder_threads = finish.thread_args()
    enc = finish.FINAL_ENCODE
    ffmpeg([*global_threads, *inputs, '-filter_complex', video_graph(n, options, ass), '-map', '[out]',
            '-map', f'{audio_index}:a', '-c:v', 'libx264', '-preset', enc.preset, '-tune', enc.tune, '-crf', str(enc.crf),
            *encoder_threads, '-r', str(FPS), '-c:a', 'aac', '-b:a', finish.AAC_BITRATE, '-movflags', '+faststart',
            '-t', f'{plan.duration:.3f}', str(target)])
    return finish.x264_summary()


def cpu_seconds() -> float:
    used = resource.getrusage(resource.RUSAGE_CHILDREN)
    return used.ru_utime + used.ru_stime


def render_clip(plan: Plan, source: Path, url: str | None, out_dir: Path, options: Options) -> ClipRecord:
    """Write out_dir/clip-N.mp4 and clip-N.json for a plan."""
    number = plan.moment.number
    target = out_dir / f'clip-{number}.mp4'
    work = out_dir / f'.work-{number}'
    work.mkdir(parents=True, exist_ok=True)
    started, cpu_before = time.monotonic(), cpu_seconds()
    try:
        mix = level_audio(plan, source, work)
        ass = work / 'captions.ass' if options.burn else None
        if ass:
            write_ass(ass, plan.moment.title, plan.words, plan.duration)
        summary = encode(plan, source, mix, ass, options, target)
    finally:
        shutil.rmtree(work, ignore_errors=True)
    lufs, peak = finish.loudness(target)
    record = ClipRecord(
        file=target.name, source=str(source), url=url,
        range={'start': min(p.source.start for p in plan.parts), 'end': max(p.source.end for p in plan.parts)},
        parts=[{'start': p.source.start, 'end': p.source.end} for p in plan.parts], title=plan.moment.title,
        duration=round(plan.duration, 3), words=len(plan.words), reframe='stack' if options.background else options.reframe,
        background=str(options.background) if options.background else None, lufs=lufs, true_peak=peak, encode=summary,
        wall_seconds=round(time.monotonic() - started, 1), cpu_seconds=round(cpu_seconds() - cpu_before, 1))
    (out_dir / f'clip-{number}.json').write_text(json.dumps(asdict(record), indent=1) + '\n')
    return record

