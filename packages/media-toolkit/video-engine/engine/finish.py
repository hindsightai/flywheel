"""Mix narration and music, then write the finished videos.

Usage: python3 engine/finish.py <project-dir> [--aspect 16:9|9:16|1:1] [--draft]

Reads build/narration.wav, build/music.wav, build/timeline.json, and build/<aspect>/picture.mp4 and captions.mov.
Writes out/<NAME><suffix>.mp4 (with captions) and out/<NAME><suffix>.srt, where the
suffix is empty for 16:9 and "-vertical" or "-square" for the others.

--draft finishes render.js --draft's half-scale picture (build/<aspect>/picture-draft.mp4) into
out/<NAME><suffix>-draft.mp4 for a review round: half resolution, DRAFT on every frame, and the MP4 comment
DRAFT_COMMENT, so it cannot pass for the final. It records what the draft was made from in build/<aspect>/draft-source.json.
The final finish deletes the draft MP4 and says whether the final was made from the same script, scenes, narration and
music as the last draft, so a change after the reviewed draft is caught.

Every narrated video has the same three-bus mix: voice (gently compressed, -16 LUFS), music (ducked under the voice)
and the sound effects the scenes declared with sfx() (engine/sfx/mix.py), with the natural sound of any footage
that keeps it (footage(..., {sound: True}), ducked like the music). The music and effects together are set
MIX['bed_under_voice'] LU under the voice (default 15), then the whole mix is brought to the format's loudness target
(engine/formats.json) with an oversampled limiter holding the delivered encode's true peak at the format's limit.
script.py MIX['target_lufs'] and MIX['true_peak'] override the two. Stems go to build/<aspect>/stems/. Prints the
loudness and true peak of the mix and of the encode.

A project built with --no-voice has no narration, so its music plays alone at -20 LUFS, without sound effects.

The final encode: x264 medium on the CPU, or, for a format with arc_final_encode (engine/formats.json) on the server,
h264_qsv on the Intel Arc when the job coordinator grants its one arc slot within ARC_WAIT_SECONDS. Plex and FileFlows
share the Arc and come first, so the slot is often busy; then, or when the Arc encode fails, the encode runs on the CPU
as usual. The encoder used goes into build/short-facts.txt as final_encode_<aspect tag> and into the build output.
The Arc is the render node VIDEO_ENGINE_ARC_DEVICE (default /dev/dri/renderD128); the runner passes in only the Arc.
"""

import argparse
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path
from types import ModuleType
from typing import TypedDict

import ad_breaks
import formats
from schema import (Timeline, expect_dict, expect_list, expect_str, load_aspects, load_module, read_json, read_timeline,
                    to_float)

ASPECTS = load_aspects()


class MixSettings(TypedDict, total=False):
    """script.py MIX, checked."""
    bed_under_voice: float
    target_lufs: float
    true_peak: float


def mix_settings(script: ModuleType) -> MixSettings:
    d = expect_dict(getattr(script, 'MIX', {}), 'MIX')
    cfg: MixSettings = {}
    if 'bed_under_voice' in d:
        cfg['bed_under_voice'] = to_float(d['bed_under_voice'], "MIX['bed_under_voice']")
    if 'target_lufs' in d:
        cfg['target_lufs'] = to_float(d['target_lufs'], "MIX['target_lufs']")
    if 'true_peak' in d:
        cfg['true_peak'] = to_float(d['true_peak'], "MIX['true_peak']")
    return cfg


def run(argv: list[str]) -> None:
    subprocess.run(['ffmpeg', '-v', 'error', '-y', *argv], check=True)


def loudness(path: Path) -> tuple[float | None, float | None]:
    """Integrated loudness (LUFS) and true peak (dBTP) of an audio file, from ffmpeg's ebur128 summary."""
    err = subprocess.run(['ffmpeg', '-nostats', '-i', str(path), '-af', 'ebur128=peak=true', '-f', 'null', '-'],
                         capture_output=True, text=True).stderr
    summary = err[err.rfind('Summary:'):]
    lufs = re.search(r'I:\s+(-?[\d.]+) LUFS', summary)
    peak = re.search(r'Peak:\s+(-?[\d.]+) dBFS', summary)
    return (float(lufs.group(1)) if lufs else None), (float(peak.group(1)) if peak else None)


AAC_BITRATE = '192k'
# the gentle compressor the voice bus gets, so soft words keep up
VOICE_COMPRESSOR = 'acompressor=threshold=-24dB:ratio=2.5:attack=8:release=160:makeup=2'
DRAFT_COMMENT = 'video-engine draft: not for upload'


@dataclass(frozen=True)
class X264:
    preset: str
    tune: str
    crf: int


# The encode of the finished video (with captions). medium replaced slow on 2026-10-14: on one Short and one long-form
# video VMAF moved from 95.68 to 95.44 and from 97.68 to 97.65, the files grew 2% and 6%, and the encode took about
# 35-40% less time. YouTube encodes every upload again.
FINAL_ENCODE = X264(preset='medium', tune='animation', crf=19)


@dataclass(frozen=True)
class QSV:
    codec: str
    preset: str
    global_quality: int


# The final encode on the Intel Arc (formats with arc_final_encode). On a 503 s long-form video on the server, 2026-10-14,
# against the encoder's input: x264 medium VMAF 97.35, 210 MB, 267 s and 2,268 CPU-seconds; the Arc at global_quality
# 20 took 131 s and 590 CPU-seconds but scored 96.93 at 211 MB; at 18 it scored 97.33 at 268 MB, and 16 scored 97.57 at
# 330 MB. The Arc's own time is short: the CPU decodes the picture and draws the captions. On a grainy Short the Arc
# lost 0.7 to 1.6 VMAF after a YouTube-like re-encode with files 1.5 to 2.5 times larger, so Shorts stay on x264.
ARC_ENCODE = QSV(codec='h264_qsv', preset='veryslow', global_quality=18)
ARC_DEVICE = '/dev/dri/renderD128'
ARC_WAIT_SECONDS = 30  # how long the final encode waits for the arc slot before it encodes on the CPU
NOT_GRANTED = 75  # heavy run --wait-max: the slot was not granted in time


@dataclass(frozen=True)
class EncodeResult:
    on_arc: bool
    summary: str  # what build/short-facts.txt and the build output say about the encode


def x264_summary() -> str:
    return f'x264 {FINAL_ENCODE.preset} crf {FINAL_ENCODE.crf} (CPU)'


def arc_summary() -> str:
    return f'Arc {ARC_ENCODE.codec} {ARC_ENCODE.preset} global_quality {ARC_ENCODE.global_quality}'


def arc_device() -> Path:
    return Path(os.environ.get('VIDEO_ENGINE_ARC_DEVICE') or ARC_DEVICE)


def arc_unavailable(profile: formats.Profile, draft: bool) -> str | None:
    """Why this encode does not ask for the Arc, or None when it may."""
    if draft:
        return 'a draft'
    if not profile.arc_final_encode:
        return f'{profile.name} videos encode on the CPU'
    device = arc_device()
    if not device.exists() or not os.access(device, os.R_OK | os.W_OK):
        return f'no Arc at {device}'
    if not shutil.which('heavy'):
        return 'no job coordinator (heavy) to queue for the Arc'
    return None


def encode_on_arc(name: str, inputs: list[str], overlay: str, global_threads: list[str], output: list[str],
                  target: Path) -> str | None:
    """Encode on the Arc inside the coordinator's arc slot. None when it worked, else why not: the slot was not
    granted within ARC_WAIT_SECONDS, the coordinator refused, or ffmpeg failed (QSV did not start, or the encode
    broke). A failed attempt leaves no output behind."""
    heavy = shutil.which('heavy') or 'heavy'
    cmd = [heavy, 'run', '--slot', 'arc', '--wait-max', str(ARC_WAIT_SECONDS), '--label', f'final encode {name}', '--',
           # child_device names the render node; 'qsv=hw:<path>' ignored the path and opened whatever QSV found
           'ffmpeg', '-v', 'error', '-y', *global_threads, '-init_hw_device', f'qsv=hw,child_device={arc_device()}',
           '-filter_hw_device', 'hw', *inputs, '-filter_complex', overlay, '-map', '[v]', '-c:v', ARC_ENCODE.codec,
           '-preset', ARC_ENCODE.preset, '-global_quality', str(ARC_ENCODE.global_quality), *output]
    # libva prints info lines on stderr whatever ffmpeg's -v says
    res = subprocess.run(cmd, stderr=subprocess.PIPE, text=True, env={**os.environ, 'LIBVA_MESSAGING_LEVEL': '1'})
    if res.stderr:
        print(res.stderr, end='', file=sys.stderr, flush=True)
    if res.returncode == 0 and target.exists():
        return None
    target.unlink(missing_ok=True)
    lines = [ln.strip() for ln in res.stderr.splitlines() if ln.strip()]
    last = lines[-1].removeprefix('heavy: ') if lines else ''
    if res.returncode == NOT_GRANTED:
        return last or f'the arc slot was not granted within {ARC_WAIT_SECONDS} s'
    return f"the Arc encode failed (exit {res.returncode}{': ' + last[:200] if last else ''})"


def record_fact(path: Path, key: str, value: str) -> None:
    """Set one 'key: value' line in build/short-facts.txt, keeping the others."""
    kept = [ln for ln in path.read_text().splitlines() if not ln.startswith(f'{key}:')] if path.exists() else []
    path.write_text(''.join(f'{ln}\n' for ln in [*kept, f'{key}: {value}']))


def thread_args() -> tuple[list[str], list[str]]:
    """(global options, encoder options) that keep the final encode to the coordinator slot's HEAVY_THREADS. Left to
    itself ffmpeg starts about 1.5 x264 threads per visible CPU (24 on the server) plus a filter thread per CPU, so one
    encode added about 24 to the host load and held the coordinator's load gate shut. Outside a slot: ffmpeg's
    defaults."""
    raw = os.environ.get('HEAVY_THREADS', '')
    if not raw.isdigit() or int(raw) < 1:
        return [], []
    return ['-filter_complex_threads', raw], ['-threads', raw]


def integrated(path: Path) -> float:
    """Integrated loudness (LUFS) of an audio file that the mix needs to compute a gain."""
    lufs, _ = loudness(path)
    if lufs is None:
        raise SystemExit(f'could not measure the loudness of {path}')
    return lufs


def db_to_lin(db: float) -> float:
    lin: float = 10 ** (db / 20)
    return lin


NATURAL_LUFS = -20.0  # each clip's natural sound is levelled to the music's level before the bed is set under the voice
SPEECH_LUFS = -16.0  # a clip of a person talking (footage speech: true) is levelled to the voice stem's loudness
NATURAL_FADE = 0.15


def natural_sound(project: Path, root: Path, build: Path, aspect_name: str, duration: float,
                  speech: bool = False) -> Path | None:
    """The natural sound of the clips a scene played with footage(..., {sound: True}) (engine/media.js), on the spans
    each is on screen (timeline.json real_media for this aspect), each levelled to NATURAL_LUFS, its gain added and
    faded in and out over NATURAL_FADE s. None when no clip keeps its sound. The bed it joins is ducked under the
    voice like the music. A clip's music must never be kept: the editor turns sound on only for natural sound.
    With speech=True, the clips played with {speech: True} instead (a person talking), levelled to SPEECH_LUFS: the
    voice's level, because they are heard on their own like the narrator, not under it."""
    raw = expect_dict(read_json(root / 'timeline.json'), 'timeline.json')
    spans = [expect_dict(e, 'real_media span') for e in expect_list(raw.get('real_media', []), 'real_media')]
    keep = [e for e in spans if e.get('aspect') == aspect_name and e.get('kind') == 'footage' and e.get('sound')
            and bool(e.get('speech')) == speech]
    if not keep:
        return None
    level, kind = (SPEECH_LUFS, 'speech') if speech else (NATURAL_LUFS, 'natural')
    stems = build / 'stems'
    stems.mkdir(exist_ok=True)
    parts: list[Path] = []
    for k, e in enumerate(keep):
        start, end = to_float(e['start'], 'start'), to_float(e['end'], 'end')
        src = to_float(e['src_start'], 'src_start')
        length = min(end - start, to_float(e['out'], 'out') - src)
        if length <= 0.05:
            continue
        fade = min(NATURAL_FADE, length / 3)
        part = stems / f'{kind}-{k:03d}.wav'
        run(['-ss', f'{src:.3f}', '-t', f'{length:.3f}', '-i', str(project / expect_str(e['file'], 'file')), '-vn', '-af',
             'aresample=48000,aformat=channel_layouts=stereo,apad=pad_dur=0.5,'
             f'loudnorm=I={level}:TP=-4:LRA=11,aresample=48000,atrim=0:{length:.3f},'
             f"volume={to_float(e.get('gain', 0), 'gain'):.2f}dB,afade=t=in:d={fade:.3f},"
             f'afade=t=out:st={length - fade:.3f}:d={fade:.3f},adelay={round(start * 1000)}:all=1',
             '-ar', '48000', str(part)])
        parts.append(part)
    if not parts:
        return None
    out = stems / f'{kind}.wav'
    ins = [a for p in parts for a in ('-i', str(p))]
    labels = ''.join(f'[{i}:a]' for i in range(len(parts)))
    run([*ins, '-filter_complex', f'{labels}amix=inputs={len(parts)}:normalize=0:duration=longest,'
         f'apad=whole_dur={duration:.3f},atrim=end_sample={round(duration * 48000)}[out]', '-map', '[out]', '-ar', '48000', str(out)])
    print(f'{kind} sound: {len(parts)} clip spans -> {out}')
    return out


def master(raw: Path, mix: Path, probe: Path, target_lufs: float, tp: float, duration: float,
           trim_db: float = 0.0) -> None:
    """Bring a mix to its loudness target and write it to mix (24-bit WAV, exactly duration long). The true-peak target
    applies to the delivered AAC, which overshoots limited peaks by up to about 2 dB. So each pass encodes a test AAC
    (probe), measures it, and tightens the limiter ceiling by the excess until the encode holds. trim_db moves the gain
    off the measured one, for a caller that measured the result and wants it closer."""
    gain = target_lufs - integrated(raw) + trim_db
    ceiling = tp - 1.0
    for _ in range(5):
        run(['-i', str(raw), '-af', f'volume={gain:.2f}dB,aresample=192000,'
             f'alimiter=limit={db_to_lin(ceiling):.4f}:attack=4:release=80:level=0:asc=1,aresample=48000,'
             f'apad=whole_dur={duration:.3f},atrim=end_sample={round(duration * 48000)},'  # exactly the video's length, so no frame is cut
             f'afade=t=in:d=0.01,afade=t=out:st={duration - 0.015:.3f}:d=0.015',
             '-ar', '48000', '-c:a', 'pcm_s24le', str(mix)])
        run(['-i', str(mix), '-c:a', 'aac', '-b:a', AAC_BITRATE, str(probe)])
        _, p_enc = loudness(probe)
        if p_enc is None:
            raise SystemExit(f'could not measure the true peak of {probe}')
        if p_enc <= tp - 0.1:
            break
        ceiling -= (p_enc - tp) + 0.2


def mix_buses(root: Path, build: Path, mix_cfg: MixSettings, sfx_wav: Path | None, duration: float,
              target: formats.Loudness, natural_wav: Path | None = None, speech_wav: Path | None = None) -> Path:
    """The three-bus mix, at MIX's loudness where the script sets it, else the format's. Returns the path of the
    finished mix."""
    stems = build / 'stems'
    stems.mkdir(exist_ok=True)
    voice, music, sfx, bed = stems / 'voice.wav', stems / 'music.wav', stems / 'sfx.wav', stems / 'bed.wav'
    d = f'{duration:.3f}'
    # Trim by sample count: after loudnorm and resampling, ffmpeg 9's time-based atrim cut about 95 ms early.
    ns = round(duration * 48000)
    # voice: levelled with a gentle compressor so soft words keep up, then -16 LUFS
    run(['-i', str(root / 'narration.wav'), '-af',
         f'aresample=48000,pan=stereo|c0=c0|c1=c0,{VOICE_COMPRESSOR},'
         # loudnorm drops about 100 ms at the end of its input, so feed it half a second of padding to drop instead
         f'apad=pad_dur=0.5,loudnorm=I=-16:TP=-2:LRA=7,aresample=48000,atrim=end_sample={ns}', '-ar', '48000', str(voice)])
    if speech_wav and speech_wav.exists():
        # clips of people talking join the voice bus at its level, so the music and effects duck under them too
        narr = stems / 'narration-only.wav'
        voice.replace(narr)
        run(['-i', str(narr), '-i', str(speech_wav), '-filter_complex',
             f'[1:a]aresample=48000,aformat=channel_layouts=stereo[s];[0:a][s]amix=inputs=2:normalize=0:duration=first,'
             f'atrim=end_sample={ns}[out]', '-map', '[out]', '-ar', '48000', str(voice)])
    # music: ducked under the voice (about 6 dB while speaking)
    run(['-i', str(root / 'music.wav'), '-i', str(voice), '-filter_complex',
         f'[0:a]aresample=48000,apad=pad_dur=0.5,loudnorm=I=-20:TP=-4:LRA=9,aresample=48000,atrim=end_sample={ns}[m];'
         # the compressor stops with its shorter input, so pad back to the full length (a short stem left the last
         # 90 ms of the mix silent, which is heard as a gap when a Short loops)
         f'[m][1:a]sidechaincompress=threshold=0.03:ratio=3:attack=60:release=700,apad=whole_dur={d},atrim=end_sample={ns}[out]',
         '-map', '[out]', '-ar', '48000', str(music)])
    bed_parts = [music]
    if sfx_wav and sfx_wav.exists():
        run(['-i', str(sfx_wav), '-af', f'aresample=48000,apad=whole_dur={d},atrim=end_sample={ns}', '-ar', '48000', str(sfx)])
        bed_parts.append(sfx)
    if natural_wav and natural_wav.exists():
        # ducked under the voice like the music
        nat = stems / 'natural-ducked.wav'
        run(['-i', str(natural_wav), '-i', str(voice), '-filter_complex',
             f'[0:a]aresample=48000[n];[n][1:a]sidechaincompress=threshold=0.03:ratio=3:attack=60:release=700,'
             f'apad=whole_dur={d},atrim=end_sample={ns}[out]', '-map', '[out]', '-ar', '48000', str(nat)])
        bed_parts.append(nat)
    if len(bed_parts) > 1:
        ins = [a for p in bed_parts for a in ('-i', str(p))]
        labels = ''.join(f'[{i}:a]' for i in range(len(bed_parts)))
        run([*ins, '-filter_complex',
             f'{labels}amix=inputs={len(bed_parts)}:normalize=0:duration=longest,apad=whole_dur={d},atrim=end_sample={ns}[out]',
             '-map', '[out]', str(bed)])
    else:
        bed = music
    v_lufs = integrated(voice)
    b_lufs = integrated(bed)
    under = float(mix_cfg.get('bed_under_voice', 15.0))
    g_bed = (v_lufs - under) - b_lufs
    raw = stems / 'sum.wav'
    run(['-i', str(voice), '-i', str(bed), '-filter_complex',
         f'[1:a]volume={g_bed:.2f}dB[b];[0:a][b]amix=inputs=2:normalize=0:duration=first[out]', '-map', '[out]',
         '-c:a', 'pcm_f32le', str(raw)])
    target_lufs, tp = mix_cfg.get('target_lufs', target.lufs), mix_cfg.get('true_peak', target.true_peak)
    mix = root / 'mix.wav'
    master(raw, mix, stems / 'probe.m4a', target_lufs, tp, duration)
    i_mix, p_mix = loudness(mix)
    m_lufs = integrated(music)
    s_lufs = loudness(sfx)[0] if sfx in bed_parts else None
    rel = f'music {v_lufs - (m_lufs + g_bed):.1f} LU under the voice' + (f', effects {v_lufs - (s_lufs + g_bed):.1f} LU under' if s_lufs is not None else '')
    print(f'mix: voice {v_lufs:.1f} LUFS, music+sfx set {under:.0f} LU under it (gain {g_bed:+.1f} dB; {rel}), '
          f'final {i_mix} LUFS integrated, {p_mix} dBTP true peak')
    return mix


def source_fingerprint(project: Path, root: Path) -> dict[str, str]:
    """sha256 of what decides the picture and sound: script.py, scenes.js and scenes/*.js, the narration and music,
    and the timeline (without the real-media spans each render rewrites)."""
    files = [project / 'script.py', project / 'scenes.js', *sorted((project / 'scenes').glob('*.js')),
             root / 'narration.wav', root / 'music.wav']
    out = {str(f.relative_to(project)): hashlib.sha256(f.read_bytes()).hexdigest() for f in files if f.is_file()}
    timeline = {k: v for k, v in json.loads((root / 'timeline.json').read_text()).items() if not k.startswith('real_media')}
    out['build/timeline.json'] = hashlib.sha256(json.dumps(timeline, sort_keys=True).encode()).hexdigest()
    return out


def compare_with_draft(record: Path, now: dict[str, str]) -> str:
    """A line saying whether the final was made from what the last draft was made from."""
    then = expect_dict(read_json(record), str(record))
    changed = sorted(k for k in set(then) | set(now) if then.get(k) != now.get(k))
    if not changed:
        return 'final: made from the same script, scenes, narration, music and timeline as the last draft'
    return f"warning: the final differs from the last draft in {', '.join(changed)}; review the change before publishing"


def report_ad_breaks(root: Path, timeline: Timeline, profile: formats.Profile) -> None:
    """Print where an ad may break a format that has ad breaks (voice.py recorded them in the timeline) and note them
    in build/short-facts.txt. A timeline from before they were recorded gets them worked out here, not written back."""
    if not profile.ad_breaks:
        return
    found = timeline.get('ad_breaks')
    if found is None:
        found = ad_breaks.pick_from_timeline(timeline)
    if not found:
        print('ad breaks: none (no pause between sentences inside the limits)')
        record_fact(root / 'short-facts.txt', 'ad_breaks', 'none')
        return
    print('ad breaks:')
    for b in found:
        print(f"  {ad_breaks.clock(b['t']):>7}  {b['reason']}")
    record_fact(root / 'short-facts.txt', 'ad_breaks', ', '.join(ad_breaks.clock(b['t']) for b in found))


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument('project')
    ap.add_argument('--aspect', default='16:9', choices=sorted(ASPECTS))
    ap.add_argument('--draft', action='store_true', help="finish render.js --draft's half-scale picture for review")
    a = ap.parse_args()
    draft: bool = a.draft
    aspect_name: str = a.aspect
    aspect = ASPECTS[aspect_name]
    project = Path(a.project).resolve()
    script = load_module(project / 'script.py')
    name = expect_str(getattr(script, 'NAME'), 'NAME') + aspect['suffix']
    root = project / 'build'
    build, out = root / aspect['tag'], project / 'out'
    out.mkdir(exist_ok=True)
    timeline = read_timeline(root / 'timeline.json')
    voiced = timeline.get('voice', True)
    profile = formats.from_timeline(timeline).profile
    loudness_target = profile.loudness
    mix_cfg = mix_settings(script)
    sfx_json = build / 'sfx.json'
    # sfx.json is render.js's list of sfx() cues; mix.py checks the cues themselves
    has_sfx = sfx_json.exists() and bool(expect_list(read_json(sfx_json), str(sfx_json)))
    # A --no-voice draft plays the music alone, so it skips the effects (and needs no library).
    if has_sfx and voiced:
        subprocess.run([sys.executable, str(Path(__file__).parent / 'sfx' / 'mix.py'), str(project), '--aspect',
                        aspect_name], check=True)

    mix = root / 'mix.wav'
    if voiced:
        natural = natural_sound(project, root, build, aspect_name, timeline['duration'])
        speech = natural_sound(project, root, build, aspect_name, timeline['duration'], speech=True)
        mix = mix_buses(root, build, mix_cfg, build / 'sfx.wav' if has_sfx else None, timeline['duration'],
                        loudness_target, natural, speech)
    else:
        run(['-i', str(root / 'music.wav'), '-af', 'aresample=48000,loudnorm=I=-20:TP=-2:LRA=7',
             '-ar', '48000', str(mix)])
        lufs, peak = loudness(mix)
        print(f'mix: {lufs} LUFS integrated, {peak} dBTP peak')

    picture = build / ('picture-draft.mp4' if draft else 'picture.mp4')
    with_caps = out / f'{name}-draft.mp4' if draft else out / f'{name}.mp4'
    # a draft's captions, rendered at full size like the final's, are halved to its picture
    half = f"scale={aspect['width'] // 2}:{aspect['height'] // 2}"
    overlay = (f'[1:v]{half}[c];[0:v][c]overlay=0:0:format=auto:shortest=1,format=yuv420p[v]' if draft
               else '[0:v][1:v]overlay=0:0:format=auto:shortest=1,format=yuv420p[v]')
    global_threads, encoder_threads = thread_args()
    duration = f"{timeline['duration']:.3f}"
    video_in = ['-i', str(picture), '-i', str(build / 'captions.mov')]
    tail = [*(['-metadata', f'comment={DRAFT_COMMENT}'] if draft else []), '-movflags', '+faststart', '-t', duration,
            str(with_caps)]
    why_not = arc_unavailable(profile, draft)
    if why_not is None:
        # The audio is encoded on its own and copied in: AAC encoded in the same ffmpeg run as h264_qsv came out
        # different (on the server a long-form final's true peak rose from -2.1 to -0.1 dBTP), while this file is
        # bit for bit the audio of the CPU encode.
        audio = build / 'final-audio.m4a'
        run(['-i', str(mix), '-t', duration, '-c:a', 'aac', '-b:a', AAC_BITRATE, str(audio)])
        # the Arc's encoder takes NV12 frames
        failed = encode_on_arc(name, [*video_in, '-i', str(audio)], overlay.replace('format=yuv420p[v]', 'format=nv12[v]'),
                               global_threads, ['-map', '2:a', '-c:a', 'copy', *tail], with_caps)
        audio.unlink()
        result = (EncodeResult(True, arc_summary()) if failed is None
                  else EncodeResult(False, f'{x264_summary()}; Arc not used: {failed}'))
    else:
        result = EncodeResult(False, x264_summary())
    if not result.on_arc:
        run([*global_threads, *video_in, '-i', str(mix), '-filter_complex', overlay, '-map', '[v]', '-c:v', 'libx264',
             '-preset', FINAL_ENCODE.preset, '-tune', FINAL_ENCODE.tune, '-crf', str(FINAL_ENCODE.crf),
             *encoder_threads, '-map', '2:a', '-c:a', 'aac', '-b:a', AAC_BITRATE, *tail])
    record = build / 'draft-source.json'
    if draft:
        record.write_text(json.dumps(source_fingerprint(project, root), indent=1))
        print(f'wrote {with_caps}')
        return
    stale_draft = out / f'{name}-draft.mp4'
    if stale_draft.exists():
        stale_draft.unlink()
        print(f'removed the draft {stale_draft.name}')
    if record.exists():
        print(compare_with_draft(record, source_fingerprint(project, root)))
    # The upload captions (one sentence per cue, two lines at most) when voice.py wrote them; else the display chunks.
    upload = root / 'captions-upload.srt'
    shutil.copy(upload if upload.exists() else root / f"captions-{aspect['tag']}.srt", out / f'{name}.srt')
    if (root / 'captions-short.srt').exists():
        shutil.copy(root / 'captions-short.srt', out / f'{name}-short-captions.srt')
    record_fact(root / 'short-facts.txt', f"final_encode_{aspect['tag']}", result.summary)
    print(f'final encode: {result.summary}')
    if voiced:
        tp = mix_cfg.get('true_peak', loudness_target.true_peak)
        i_enc, p_enc = loudness(with_caps)
        note = '' if p_enc is None or p_enc <= tp + 1e-6 else f' (over the {tp} dBTP target)'
        print(f'encoded: {i_enc} LUFS integrated, {p_enc} dBTP true peak{note}')
    report_ad_breaks(root, timeline, profile)
    print(f'wrote {with_caps}')


if __name__ == '__main__':
    main()
