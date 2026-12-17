#!/usr/bin/env python3
"""Close-inspection tools for reviewing visual and video work.

    qc render art.svg                          PNGs at 1x and 3x (art@1x.png, art@3x.png)
    qc render avatar.svg --width 98,48 --circle   the sizes a platform shows, cropped to a circle
    qc zoom art.svg                            the 3x render cut into tiles you can read one by one
    qc zoom art.svg --region 120,300,200,160   one region (1x coordinates) at 3x
    qc grid draft.png --step 50                a labelled coordinate grid over an image
    qc lint art.svg                            vector hygiene: gaps at joins, overshoots, guides, stray rasters
    qc contrast "#52664F" "#F7F6EF"            WCAG contrast ratio
    qc sheet video.mp4 --count 12              contact sheet with timestamps
    qc frames video.mp4 --cue b_enter --timeline build/timeline.json   every frame around a cue
    qc loudness video.mp4                      integrated loudness, range, true peak against its format's targets
    qc pace build/timeline.json                narration pace, beat breaks and pauses from the engine's timeline
    qc layout build/layout.json --aspect 9:16  text that collides, sits in the caption band or margins, or is cropped
    qc holds video.mp4 --timeline build/timeline.json   one picture on screen too long, camera moves included
    qc realmedia video.mp4 --timeline build/timeline.json   real photos and footage in every chapter, claim-risk time
    qc seams build/timeline.json               narration joins heard as cuts: drop-outs, silence, hard edges, scraps, take jumps
    qc joins video.mp4 --timeline build/timeline.json   picture cuts that land on the next word instead of in the pause
    qc transcribe video.mp4 --expect build/timeline.json   speech to text, compared with the script
    qc captions video.mp4 --srt out/video.srt  caption timing and text against what is said
    qc coldview final.mp4                      what a viewer who knows nothing makes of it (Gemini)

Output files go next to the input unless --out names a folder. Claude agents look at PNGs with
the Read tool; Codex agents with the view_image tool. The 3x render of a large canvas is too big to
judge in one image, so use `qc zoom` tiles.
"""

from __future__ import annotations

import os
import sys
from pathlib import Path

# The media install puts this tool's packages in their own venv (QC_VENV); re-run under it when it exists.
QC_VENV = Path(os.environ.get("QC_VENV", "/opt/qc-venv"))
if __name__ == "__main__" and (QC_VENV / "bin" / "python3").exists() \
        and Path(sys.prefix).resolve() != QC_VENV.resolve() and not os.environ.get("QC_REEXEC"):
    os.environ["QC_REEXEC"] = "1"
    os.execv(str(QC_VENV / "bin" / "python3"), [str(QC_VENV / "bin" / "python3"), __file__, *sys.argv[1:]])

import argparse  # noqa: E402
import difflib  # noqa: E402
import json  # noqa: E402
import math  # noqa: E402
import re  # noqa: E402
import shutil  # noqa: E402
import subprocess  # noqa: E402
import tempfile  # noqa: E402
from dataclasses import dataclass  # noqa: E402
from typing import TYPE_CHECKING, Optional, Sequence  # noqa: E402

# numpy and pillow load inside the commands that need them, so the timing and layout checks run on a plain python3
# (the video engine's build calls `qc layout` on machines without the qc venv).
if TYPE_CHECKING:
    from PIL import Image, ImageFont

HERE = Path(__file__).resolve().parent
TOOLS = HERE.parent
sys.path.insert(0, str(HERE))
# The video formats (short, long) and their limits live with the engine (video-engine/engine/formats.json), so the
# checks and the engine agree on them.
import engine_path  # noqa: E402,F401
import formats  # noqa: E402
ASR_MODEL = Path(os.environ.get("QC_ASR_MODEL", "/opt/qc-models/faster-whisper-small.en"))
TILE = 1200  # px per zoom tile: large enough to see context, small enough to view without downscaling


class QcError(Exception):
    pass


def out_dir(args: argparse.Namespace, source: Path) -> Path:
    folder = Path(args.out) if getattr(args, "out", None) else source.parent
    folder.mkdir(parents=True, exist_ok=True)
    return folder


def font(size: int) -> ImageFont.ImageFont | ImageFont.FreeTypeFont:
    from PIL import ImageFont
    return ImageFont.load_default(size=size)


def run(command: Sequence[str]) -> subprocess.CompletedProcess[str]:
    proc = subprocess.run(list(command), capture_output=True, text=True)
    if proc.returncode != 0:
        raise QcError(f"{command[0]} failed: {proc.stderr.strip()[-800:]}")
    return proc


def floats(text: str, count: int, name: str) -> list[float]:
    try:
        values = [float(v) for v in text.split(",")]
    except ValueError:
        raise QcError(f"{name} must be {count} numbers separated by commas") from None
    if len(values) != count:
        raise QcError(f"{name} must be {count} numbers separated by commas")
    return values


# ---------------------------------------------------------------- still images


def render_svg(svg: Path, png: Path, *, zoom: Optional[float] = None, width: Optional[int] = None,
               background: Optional[str] = None) -> Path:
    if not shutil.which("rsvg-convert"):
        raise QcError("rsvg-convert is missing (Debian package librsvg2-bin)")
    command = ["rsvg-convert", "--format", "png", "--output", str(png)]
    if zoom is not None:
        command += ["--zoom", str(zoom)]
    if width is not None:
        command += ["--width", str(width), "--keep-aspect-ratio"]
    if background:
        command += ["--background-color", background]
    run(command + [str(svg)])
    return png


def load(source: Path, scale: float) -> Image.Image:
    """An SVG rendered at `scale`, or a raster image resized by `scale` (nearest neighbour, so pixels stay visible)."""
    from PIL import Image
    if source.suffix.lower() == ".svg":
        with tempfile.TemporaryDirectory() as tmp:
            png = render_svg(source, Path(tmp) / "r.png", zoom=scale)
            return Image.open(png).convert("RGBA")
    image = Image.open(source).convert("RGBA")
    if scale != 1:
        image = image.resize((round(image.width * scale), round(image.height * scale)), Image.Resampling.NEAREST)
    return image


def cmd_render(args: argparse.Namespace) -> int:
    from PIL import Image, ImageDraw
    source = Path(args.file)
    folder = out_dir(args, source)
    made: list[Path] = []
    if args.width:
        for w in [int(v) for v in args.width.split(",")]:
            png = render_svg(source, folder / f"{source.stem}@{w}px.png", width=w, background=args.background)
            if args.circle:
                image = Image.open(png).convert("RGBA")
                mask = Image.new("L", image.size, 0)
                ImageDraw.Draw(mask).ellipse((0, 0, image.width - 1, image.height - 1), fill=255)
                backdrop = Image.new("RGBA", image.size, args.backdrop)
                backdrop.paste(image, (0, 0), mask)
                backdrop.save(png)
            made.append(png)
    else:
        for s in [float(v) for v in args.scale.split(",")]:
            made.append(render_svg(source, folder / f"{source.stem}@{s:g}x.png", zoom=s, background=args.background))
    for png in made:
        with Image.open(png) as image:
            print(f"{png} {image.width}x{image.height}")
    return 0


def cmd_zoom(args: argparse.Namespace) -> int:
    from PIL import Image
    source = Path(args.file)
    folder = out_dir(args, source)
    scale = args.scale
    image = load(source, scale)
    if args.background:
        flat = Image.new("RGBA", image.size, args.background)
        flat.alpha_composite(image)
        image = flat
    if args.region:
        x, y, w, h = floats(args.region, 4, "--region")
        box = (max(0, round(x * scale)), max(0, round(y * scale)),
               min(image.width, round((x + w) * scale)), min(image.height, round((y + h) * scale)))
        if box[2] <= box[0] or box[3] <= box[1]:
            raise QcError(f"region {args.region} is outside the image")
        png = folder / f"{source.stem}@{scale:g}x-{x:g}-{y:g}-{w:g}x{h:g}.png"
        image.crop(box).save(png)
        print(f"{png} {box[2] - box[0]}x{box[3] - box[1]} (1x region {x:g},{y:g},{w:g},{h:g})")
        return 0
    tile = args.tile
    step = max(1, int(tile * 0.9))  # 10 percent overlap so nothing sits only on a seam
    cols = max(1, math.ceil(max(image.width - tile, 0) / step) + 1)
    rows = max(1, math.ceil(max(image.height - tile, 0) / step) + 1)
    for r in range(rows):
        for c in range(cols):
            x0 = min(c * step, max(image.width - tile, 0))
            y0 = min(r * step, max(image.height - tile, 0))
            box = (x0, y0, min(x0 + tile, image.width), min(y0 + tile, image.height))
            png = folder / f"{source.stem}@{scale:g}x-r{r + 1}c{c + 1}.png"
            image.crop(box).save(png)
            print(f"{png} (1x region {box[0] / scale:.0f},{box[1] / scale:.0f},"
                  f"{(box[2] - box[0]) / scale:.0f},{(box[3] - box[1]) / scale:.0f})")
    print(f"{rows * cols} tiles at {scale:g}x; look at every one before you call the image clean")
    return 0


def cmd_grid(args: argparse.Namespace) -> int:
    from PIL import Image, ImageDraw
    source = Path(args.file)
    folder = out_dir(args, source)
    scale = args.scale
    image = load(source, scale)
    flat = Image.new("RGBA", image.size, "white")
    flat.alpha_composite(image)
    overlay = Image.new("RGBA", flat.size, (0, 0, 0, 0))
    draw = ImageDraw.Draw(overlay)
    label = font(max(10, int(12 * min(scale, 2))))
    step = args.step
    for i, v in enumerate(range(0, int(flat.width / scale) + 1, step)):
        x = v * scale
        strong = i % 5 == 0
        draw.line([(x, 0), (x, flat.height)], fill=(255, 0, 128, 150 if strong else 70), width=1)
        if strong:
            draw.text((x + 2, 2), str(v), fill=(200, 0, 100, 255), font=label)
    for i, v in enumerate(range(0, int(flat.height / scale) + 1, step)):
        y = v * scale
        strong = i % 5 == 0
        draw.line([(0, y), (flat.width, y)], fill=(255, 0, 128, 150 if strong else 70), width=1)
        if strong:
            draw.text((2, y + 2), str(v), fill=(200, 0, 100, 255), font=label)
    flat.alpha_composite(overlay)
    png = folder / f"{source.stem}-grid{step}.png"
    flat.convert("RGB").save(png)
    print(f"{png} {flat.width}x{flat.height}; labels are 1x coordinates every {step * 5}, lines every {step}")
    return 0


def cmd_lint(args: argparse.Namespace) -> int:
    import svglint
    findings = svglint.lint(Path(args.file))
    if args.json:
        print(json.dumps([{"kind": f.kind, "message": f.message, "region": f.region} for f in findings], indent=1))
    else:
        for f in findings:
            print(f.line())
        print(f"{len(findings)} findings in {args.file}" + ("; look at each region with `qc zoom --region`"
                                                            if findings else ""))
    return 1 if findings else 0


def luminance(hex_color: str) -> float:
    value = hex_color.strip().lstrip("#")
    if len(value) == 3:
        value = "".join(ch * 2 for ch in value)
    if not re.fullmatch(r"[0-9a-fA-F]{6}", value):
        raise QcError(f"{hex_color} is not a #rrggbb colour")
    channels = [int(value[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    lin = [c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in channels]
    return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2]


def contrast_ratio(a: str, b: str) -> float:
    la, lb = sorted((luminance(a), luminance(b)), reverse=True)
    return (la + 0.05) / (lb + 0.05)


def cmd_contrast(args: argparse.Namespace) -> int:
    from PIL import Image
    colors = list(args.colors)
    if args.image:
        image = Image.open(args.image).convert("RGB")
        colors = []
        for point in args.colors:
            x, y = (int(v) for v in floats(point, 2, "a pixel position"))
            r, g, b = image.getpixel((x, y))  # type: ignore[misc]
            colors.append(f"#{r:02x}{g:02x}{b:02x}")
    if len(colors) != 2:
        raise QcError("give two colours, or --image with two x,y positions")
    ratio = contrast_ratio(colors[0], colors[1])
    verdicts = [("body text", 4.5), ("large text (24 px, or 18.7 px bold)", 3.0), ("icons and graphics", 3.0)]
    print(f"{colors[0]} on {colors[1]}: {ratio:.2f}:1")
    for name, need in verdicts:
        print(f"  {name}: {'pass' if ratio >= need else 'FAIL'} (needs {need}:1)")
    return 0 if ratio >= 3.0 else 1


# ---------------------------------------------------------------- video


def probe_media(media: Path) -> tuple[float, float, int, int]:
    """probe() for a video or a sound file: a sound file has frame rate 0 and size 0 x 0."""
    proc = run(["ffprobe", "-v", "error", "-show_entries", "stream=codec_type,r_frame_rate,width,height:"
                "format=duration", "-of", "json", str(media)])
    data = json.loads(proc.stdout)
    video = next((s for s in data.get("streams") or [] if s.get("codec_type") == "video"), {})
    num, den = (video.get("r_frame_rate") or "0/1").split("/")
    return (float(data["format"]["duration"]), float(num) / float(den or 1), int(video.get("width", 0)),
            int(video.get("height", 0)))


def probe(video: Path) -> tuple[float, float, int, int]:
    proc = run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
                "stream=r_frame_rate,width,height:format=duration", "-of", "json", str(video)])
    data = json.loads(proc.stdout)
    stream = (data.get("streams") or [{}])[0]
    num, den = (stream.get("r_frame_rate") or "30/1").split("/")
    return (float(data["format"]["duration"]), float(num) / float(den or 1), int(stream.get("width", 0)),
            int(stream.get("height", 0)))


def frames_at(video: Path, start: float, duration: float, width: int, folder: Path) -> list[tuple[float, Path]]:
    """Every frame from start for duration seconds, with its presentation time."""
    start = max(start, 0.0)
    proc = subprocess.run(["ffmpeg", "-v", "info", "-nostats", "-ss", f"{start:.3f}", "-i",
                           str(video), "-t", f"{duration:.3f}", "-vf", f"scale={width}:-2,showinfo", "-fps_mode",
                           "passthrough", str(folder / "f%05d.png")], capture_output=True, text=True)
    if proc.returncode != 0:
        raise QcError(f"ffmpeg failed: {proc.stderr.strip()[-600:]}")
    # Accurate seek resets timestamps to 0 at the seek point.
    times = [start + float(m) for m in re.findall(r"pts_time:\s*(-?[0-9.]+)", proc.stderr)]
    files = sorted(folder.glob("f*.png"))
    # showinfo can report a frame past the -t limit that is never written; it is always the last one.
    if len(times) < len(files):
        raise QcError(f"ffmpeg wrote {len(files)} frames but reported {len(times)} timestamps")
    return list(zip(times[:len(files)], files, strict=True))


def frame_at(video: Path, t: float, width: int, png: Path) -> Path:
    run(["ffmpeg", "-v", "error", "-y", "-ss", f"{t:.3f}", "-i", str(video), "-frames:v", "1", "-vf",
         f"scale={width}:-2", str(png)])
    return png


def sheet(cells: list[tuple[str, Path]], cols: int, out: Path, title: str) -> Path:
    from PIL import Image, ImageDraw
    images = [(text, Image.open(p).convert("RGB")) for text, p in cells]
    if not images:
        raise QcError("no frames to put on the sheet")
    w = max(i.width for _, i in images)
    h = max(i.height for _, i in images)
    label_h, pad, head = 26, 6, 34
    rows = math.ceil(len(images) / cols)
    canvas = Image.new("RGB", (cols * (w + pad) + pad, head + rows * (h + label_h + pad) + pad), (24, 24, 24))
    draw = ImageDraw.Draw(canvas)
    draw.text((pad, 8), title, fill=(230, 230, 230), font=font(18))
    for k, (text, image) in enumerate(images):
        x = pad + (k % cols) * (w + pad)
        y = head + (k // cols) * (h + label_h + pad)
        canvas.paste(image, (x, y + label_h))
        draw.text((x + 2, y + 3), text, fill=(255, 210, 90), font=font(17))
    canvas.save(out)
    return out


def cue_times(timeline: Optional[str], names: Sequence[str]) -> list[tuple[str, float]]:
    if not names:
        return []
    if not timeline:
        raise QcError("--cue needs --timeline build/timeline.json")
    cues = json.loads(Path(timeline).read_text()).get("cues", {})
    missing = [n for n in names if n not in cues]
    if missing:
        raise QcError(f"cues not in {timeline}: {', '.join(missing)}")
    return [(n, float(cues[n])) for n in names]


def cmd_sheet(args: argparse.Namespace) -> int:
    video = Path(args.file)
    duration, _, _, _ = probe(video)
    if args.times:
        times = [float(v) for v in args.times.split(",")]
    elif args.every:
        times = [round(t * args.every, 3) for t in range(int(duration / args.every) + 1)]
    else:
        n = args.count
        times = [round(duration * (k + 0.5) / n, 3) for k in range(n)]
    times += [t for _, t in cue_times(args.timeline, args.cue)]
    times = sorted(t for t in set(times) if t < duration)
    folder = out_dir(args, video)
    with tempfile.TemporaryDirectory() as tmp:
        cells = [(f"{t:.2f} s", frame_at(video, t, args.width, Path(tmp) / f"{k:04d}.png"))
                 for k, t in enumerate(times)]
        out = sheet(cells, args.cols, folder / f"{video.stem}-sheet.png", f"{video.name}: {len(times)} frames")
    print(f"{out} ({len(times)} frames)")
    return 0


def cmd_frames(args: argparse.Namespace) -> int:
    video = Path(args.file)
    _, fps, _, _ = probe(video)
    centres = [(f"{t:g}s", t) for t in (float(v) for v in args.at)] + cue_times(args.timeline, args.cue)
    if not centres:
        raise QcError("give --at SECONDS or --cue NAME")
    folder = out_dir(args, video)
    for name, t in centres:
        with tempfile.TemporaryDirectory() as tmp:
            got = frames_at(video, t - args.span, 2 * args.span + 0.5 / fps, args.width, Path(tmp))
            cells = [(f"{pts:.3f} s  #{round(pts * fps)}" + ("  <" if abs(pts - t) < 0.5 / fps else ""), p)
                     for pts, p in got]
            safe = re.sub(r"[^A-Za-z0-9_.-]", "_", name)
            out = sheet(cells, args.cols, folder / f"{video.stem}-frames-{safe}.png",
                        f"{video.name}: every frame {t - args.span:.2f} to {t + args.span:.2f} s around {name} "
                        f"({t:.3f} s, marked <)")
        print(f"{out} ({len(cells)} frames)")
    return 0


@dataclass
class Loudness:
    integrated: float
    lra: float
    true_peak: float


def measure(media: Path) -> Loudness:
    proc = subprocess.run(["ffmpeg", "-nostats", "-i", str(media), "-filter_complex", "ebur128=peak=true", "-f",
                           "null", "-"], capture_output=True, text=True)
    summary = proc.stderr[proc.stderr.rfind("Summary:"):]
    if proc.returncode != 0 or not summary:
        raise QcError(f"ffmpeg could not measure {media}: {proc.stderr.strip()[-400:]}")

    def value(pattern: str) -> float:
        m = re.search(pattern, summary)
        if not m:
            raise QcError(f"no {pattern} in the ebur128 summary")
        return float(m.group(1))
    return Loudness(value(r"I:\s+(-?[0-9.]+|-inf) LUFS"), value(r"LRA:\s+(-?[0-9.]+) LU"),
                    value(r"True peak:\s+Peak:\s+(-?[0-9.]+|-inf) dBFS"))


@dataclass(frozen=True)
class LoudnessTarget:
    name: str  # the format and where it came from, and any flag that overrode it
    lufs: float  # integrated target, plus or minus LUFS_TOLERANCE
    max_peak: float  # highest allowed true peak in dBTP


LUFS_TOLERANCE = 1.0
# --preset is the older name of --format
PRESET_FORMATS: dict[str, formats.FormatName] = {"shorts": "short", "long": "long"}


def loudness_target(choice: formats.Choice, target: Optional[float], max_peak: Optional[float]) -> LoudnessTarget:
    """The format's loudness target and true-peak limit (the engine's finish.py mixes to the same numbers), with an
    explicit --target or --max-peak in place of its values."""
    base = choice.profile.loudness
    overrides = [flag for flag, value in (("--target", target), ("--max-peak", max_peak)) if value is not None]
    name = f"{choice.profile.name} format (from {choice.source})"
    if overrides:
        name += ", " + " and ".join(overrides) + " given"
    return LoudnessTarget(name, base.lufs if target is None else target,
                          base.true_peak if max_peak is None else max_peak)


def loudness_verdict(level: Loudness, goal: LoudnessTarget) -> tuple[bool, bool]:
    """(integrated loudness within the tolerance of the target, true peak at or below the limit)."""
    return abs(level.integrated - goal.lufs) <= LUFS_TOLERANCE, level.true_peak <= goal.max_peak


def loudness_line(name: str, level: Loudness, goal: LoudnessTarget) -> str:
    ok_level, ok_peak = loudness_verdict(level, goal)
    return (f"{name}: integrated {level.integrated:.1f} LUFS (target {goal.lufs:g} +-{LUFS_TOLERANCE:g}: "
            f"{'ok' if ok_level else 'OFF TARGET'}), loudness range {level.lra:.1f} LU, true peak "
            f"{level.true_peak:.1f} dBTP (at most {goal.max_peak:g} dBTP: "
            f"{'ok' if ok_peak else f'OVER {goal.max_peak:g} dBTP'}); targets: {goal.name}")


def cmd_loudness(args: argparse.Namespace) -> int:
    media = Path(args.file)
    if args.preset and not args.format:
        args.format = PRESET_FORMATS[args.preset]
    if args.format:
        choice = video_format(args, media, 0, 0, 0.0)
    else:
        duration, _, width, height = probe_media(media)
        choice = video_format(args, media, width, height, duration)
    goal = loudness_target(choice, args.target, args.max_peak)
    level = measure(media)
    print(loudness_line(args.file, level, goal))
    return 0 if all(loudness_verdict(level, goal)) else 1


# ---------------------------------------------------------------- narration timing and text layout


def read_json_file(path: Path) -> object:
    try:
        data: object = json.loads(path.read_text())
    except OSError as err:
        raise QcError(f"cannot read {path}: {err.strerror}") from err
    except ValueError as err:
        raise QcError(f"{path} is not JSON: {err}") from err
    return data


def cmd_pace(args: argparse.Namespace) -> int:
    import pace
    try:
        timeline = pace.read_timeline(read_json_file(Path(args.file)))
        report = pace.check(timeline, args.pacing, args.max_wps)
    except pace.PaceError as err:
        raise QcError(f"{args.file}: {err}") from err
    for line in pace.report_lines(report):
        print(line)
    return 1 if report.failed else 0


def cmd_layout(args: argparse.Namespace) -> int:
    import layout
    try:
        layouts = layout.read_layouts(read_json_file(Path(args.file)))
    except layout.LayoutError as err:
        raise QcError(f"{args.file}: {err}") from err
    if args.aspect:
        layouts = [lay for lay in layouts if lay.aspect == args.aspect]
        if not layouts:
            raise QcError(f"{args.file} has no aspect {args.aspect}")
    if not layouts:
        raise QcError(f"{args.file} has no aspects")
    problems = 0
    for lay in layouts:
        found = layout.check(lay)
        for problem in found:
            print(layout.describe(problem, lay.fps))
        margins = layout.platform_margins(lay.aspect, lay.width, lay.height)
        band = (f"caption band y {lay.caption_band.y:.0f} to {lay.caption_band.bottom:.0f}" if lay.caption_band
                else "no captions")
        edges = ", ".join(f"{edge} {px:.0f}" for edge, px in margins.items()) or "none"
        print(f"{lay.aspect} {lay.width}x{lay.height}: {len(found)} problems in {len(lay.frames)} frames with text "
              f"({band}; platform margins px: {edges})")
        problems += len(found)
    return 1 if problems else 0


def video_format(args: argparse.Namespace, video: Path, width: int, height: int, duration: float) -> formats.Choice:
    """The format a check holds a finished video to: --format, else the one its build recorded in timeline.json
    (--timeline, else <project>/build/timeline.json beside <project>/out/), else inferred from the video."""
    try:
        if getattr(args, "format", None):
            return formats.Choice(formats.profile(formats.read_format_name(args.format, "--format")), "--format")
        timeline = getattr(args, "timeline", None)
        return formats.for_video(video, Path(timeline) if timeline else None, width, height, duration)
    except formats.FormatError as err:
        raise QcError(str(err)) from err


def cmd_seams(args: argparse.Namespace) -> int:
    import seams
    try:
        report = seams.run(Path(args.file))
    except seams.SeamsError as err:
        raise QcError(str(err)) from err
    for line in seams.report_lines(report):
        print(line)
    return 1 if report.failed else 0


def cmd_joins(args: argparse.Namespace) -> int:
    import joins
    video = Path(args.file)
    if not video.exists():
        raise QcError(f"no such file: {video}")
    try:
        timeline = read_json_file(Path(args.timeline))
        words = joins.read_words(timeline)
        _, _, width, height = probe(video)
        aspect = f"{width // math.gcd(width, height)}:{height // math.gcd(width, height)}" if width and height else None
        report = joins.judge(joins.find_cuts(video), words, args.lead, joins.footage_spans(timeline, aspect))
    except joins.JoinsError as err:
        raise QcError(str(err)) from err
    for line in joins.report_lines(report):
        print(line)
    return 1 if report.failed else 0


def cmd_holds(args: argparse.Namespace) -> int:
    import holds
    video = Path(args.file)
    if not video.exists():
        raise QcError(f"no such file: {video}")
    chapters: list[tuple[str, float, float]] = []
    try:
        frames = holds.read_frames(video, args.step)
        # the build's caption band takes no part in matching (burned-in captions look alike from shot to shot)
        layout = (Path(args.timeline).parent if args.timeline else video.parent.parent / "build") / "layout.json"
        band = holds.caption_band(read_json_file(layout), frames.width, frames.height) if layout.exists() else None
        if band:
            holds.mask_band(frames, *band)
        if args.timeline:
            chapters = holds.chapters_from_timeline(read_json_file(Path(args.timeline)))
        if args.chapters:
            chapters = holds.chapters_from_text(Path(args.chapters).read_text(), frames.duration)
        found = holds.holds(frames, args.step, args.bridge)
    except holds.HoldsError as err:
        raise QcError(str(err)) from err
    except OSError as err:
        raise QcError(f"cannot read {err.filename}: {err.strerror}") from err
    if args.max is not None:
        limit, kind = args.max, "set by --max"
    else:
        choice = video_format(args, video, frames.width, frames.height, frames.duration)
        limit, kind = choice.profile.hold_max_s, f"the {choice.profile.name} format's limit, from {choice.source}"
    stills: dict[int, Path] = {}
    folder = out_dir(args, video)
    for k, h in enumerate(found):
        if h.on_screen <= limit:
            continue
        # four frames spread over the time it is on screen: what the viewer kept seeing
        shown = h.frames()
        times = [float(frames.times[shown[round(q * (len(shown) - 1))]]) for q in (0.05, 0.35, 0.65, 0.95)]
        png = folder / f"{video.stem}-hold-{int(h.start // 60)}m{h.start % 60:04.1f}s.png"
        with tempfile.TemporaryDirectory() as tmp:
            cells = [(f"{t:.1f} s", frame_at(video, t, 320, Path(tmp) / f"{i}.png")) for i, t in enumerate(times)]
            stills[k] = sheet(cells, min(4, len(cells)), png,
                              f"{video.name}: the same picture {h.on_screen:.1f} s, {h.start:.1f}-{h.end:.1f} s")
    print(f"{video.name}: {frames.duration:.1f} s, limit {limit:g} s on screen ({kind}), "
          f"frames every {args.step:g} s, cutaways under {args.bridge:g} s bridged")
    for line in holds.report_lines(found, limit, chapters, stills):
        print(line)
    return 1 if any(h.on_screen > limit for h in found) else 0


def cmd_realmedia(args: argparse.Namespace) -> int:
    import realmedia
    video = Path(args.file)
    if not video.exists():
        raise QcError(f"no such file: {video}")
    tl_path = Path(args.timeline) if args.timeline else video.resolve().parent.parent / "build" / "timeline.json"
    if not tl_path.exists():
        raise QcError(f"no timeline: {tl_path} (give --timeline <project>/build/timeline.json)")
    timeline = read_json_file(tl_path)
    if not isinstance(timeline, dict):
        raise QcError(f"{tl_path} is not a video-engine timeline")
    duration, _, width, height = probe(video)
    tl_duration = float(timeline.get("duration") or 0)
    if tl_duration and abs(tl_duration - duration) > 1.0:
        print(f"note: {video.name} is {duration:.1f} s and its timeline {tl_duration:.1f} s; is it this video's timeline?")
    choice = video_format(args, video, width, height, duration)
    d = choice.profile.real_media
    limits = realmedia.Limits(
        d.min_items_per_chapter if args.min_items is None else args.min_items,
        d.max_gap_s if args.max_gap is None else (None if args.max_gap <= 0 else args.max_gap),
        d.claim_share_max if args.claim_share is None else args.claim_share,
        d.claim_clip_max_s if args.claim_clip_max is None else args.claim_clip_max)
    aspect = realmedia.pick_aspect(timeline, args.aspect, choice.profile.aspects[0])
    try:
        report = realmedia.analyse(timeline, duration, limits, aspect)
    except realmedia.RealMediaError as err:
        raise QcError(str(err)) from err
    print(f"{video.name}: {duration:.1f} s, the {choice.profile.name} format's limits (from {choice.source})"
          + (", changed by flags" if any(v is not None for v in (args.min_items, args.max_gap, args.claim_share,
                                                                  args.claim_clip_max)) else ""))
    for line in realmedia.report_lines(report):
        print(line)
    return 1 if report.failed else 0


# ---------------------------------------------------------------- speech


ONES = ("zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen "
        "seventeen eighteen nineteen").split()
TENS = "_ _ twenty thirty forty fifty sixty seventy eighty ninety".split()


def spoken_number(n: int) -> list[str]:
    if n < 20:
        return [ONES[n]]
    if n < 100:
        return [TENS[n // 10]] + ([ONES[n % 10]] if n % 10 else [])
    if n < 1000:
        return [ONES[n // 100], "hundred"] + (spoken_number(n % 100) if n % 100 else [])
    if n < 1_000_000:
        return spoken_number(n // 1000) + ["thousand"] + (spoken_number(n % 1000) if n % 1000 else [])
    return [str(n)]


def tokens(text: str) -> list[str]:
    """Lowercase words with numbers spelled out, so "500" and "five hundred" compare equal."""
    text = text.lower().replace("’", "'").replace("%", " percent").replace("&", " and ")
    text = re.sub(r"\{([^|}]*)\|[^}]*\}", r"\1", text)  # tts respellings {written|spoken}
    text = re.sub(r"\[\[[^\]]*\]\]", " ", text)  # video-engine cues
    out: list[str] = []
    for word in re.findall(r"[a-z0-9']+(?:[.,][0-9]+)?", text.replace("-", " ")):
        digits = word.replace(",", "")
        if digits.isdigit():
            n = int(digits)
            out += [ONES[int(d)] for d in digits] if len(digits) > 6 else spoken_number(n)
        else:
            out.append(word.strip("'"))
    return [w for w in out if w]


@dataclass
class Word:
    text: str
    start: float
    end: float


def transcribe(media: Path, model_dir: Path) -> list[Word]:
    if not model_dir.exists():
        raise QcError(f"speech model {model_dir} is missing (set QC_ASR_MODEL)")
    import numpy as np
    from faster_whisper import WhisperModel
    threads = int(os.environ.get("HEAVY_THREADS", "0")) or min(4, os.cpu_count() or 1)
    model = WhisperModel(str(model_dir), device="cpu", compute_type="int8", cpu_threads=threads)
    # Decode with ffmpeg rather than faster-whisper's PyAV path, which breaks across PyAV releases.
    pcm = subprocess.run(["ffmpeg", "-v", "error", "-i", str(media), "-vn", "-ac", "1", "-ar", "16000", "-f", "f32le",
                          "-"], capture_output=True)
    if pcm.returncode != 0:
        raise QcError(f"ffmpeg could not read the audio of {media}: {pcm.stderr.decode(errors='replace')[-400:]}")
    audio = np.frombuffer(pcm.stdout, dtype=np.float32)
    # The voice activity filter keeps Whisper from inventing words over music or silence.
    segments, _ = model.transcribe(audio, language="en", word_timestamps=True, beam_size=5,
                                   condition_on_previous_text=False, vad_filter=True)
    return [Word(w.word.strip(), round(w.start, 3), round(w.end, 3)) for s in segments for w in (s.words or [])]


def under_heavy_slot(argv: Sequence[str]) -> Optional[int]:
    """Re-run this command inside a cpu-heavy slot from the job coordinator; None when already inside one."""
    heavy = TOOLS / "heavy" / "heavy.py"
    if os.environ.get("HEAVY_SLOT") or os.environ.get("QC_IN_HEAVY") or not heavy.exists():
        return None
    command = [sys.executable, str(heavy), "run", "--optional", "--slot", "cpu-heavy", "--label",
               "qc transcribe", "--", sys.executable, str(HERE / "qc.py"), *argv]
    # --optional runs the command without a slot off the server, so mark the child to stop it re-queueing.
    return subprocess.call(command, env=dict(os.environ, QC_IN_HEAVY="1"))


def expected_text(path: Path) -> str:
    """Script text from a plain text file, an .srt, or a video-engine timeline.json."""
    raw = path.read_text()
    if path.suffix == ".json":
        data = json.loads(raw)
        return " ".join(str(line["text"]) for line in data.get("lines", []))
    if path.suffix == ".srt":
        return " ".join(cue.text for cue in parse_srt(raw))
    return raw


def load_words(path: Path) -> list[Word]:
    return [Word(str(w["text"]), float(w["start"]), float(w["end"])) for w in json.loads(path.read_text())["words"]]


STRETCHED_WORD = 0.25  # seconds: a heard word longer than this may include the pause before it
ONSET_DROP_DB = 8.0  # the voice onset: the first 10 ms frame within this many dB of the word's loudest frame


def onset_in_levels(levels: Sequence[float], fps: int, start: float, end: float) -> float:
    """The time the voice starts in [start, end): the first frame of levels (dB, fps a second) whose 50 ms median is
    within ONSET_DROP_DB of the loudest such median there. The recognizer often starts the first word of a phrase where the pause before it
    starts (MEDAA-428: "But" heard from 609.81 s, spoken at 610.70 s), which made on-time captions look late."""
    a, b = max(0, int(start * fps)), min(len(levels), int(end * fps))
    if b - a < 2:
        return start
    # held for 50 ms, so a click or the tail of the word before doesn't count as the onset
    held = [sorted(levels[i:min(b, i + 5)])[len(levels[i:min(b, i + 5)]) // 2] for i in range(a, b)]
    peak = max(held)
    k = a + next(i for i, v in enumerate(held) if v >= peak - ONSET_DROP_DB)
    return min(max(start, k / fps), end - 0.05)


def voice_onsets(media: Path, words: list[Word], fps: int = 100) -> tuple[list[Word], int]:
    """The words with each stretched word's start moved to where its voice starts in the media's sound, and how many
    moved. The words are unchanged when the sound can't be read."""
    import numpy as np
    rate = 16000
    try:
        raw = subprocess.run(["ffmpeg", "-v", "error", "-i", str(media), "-map", "0:a:0", "-ac", "1", "-ar", str(rate),
                              "-f", "s16le", "-"], capture_output=True, check=True).stdout
    except (OSError, subprocess.CalledProcessError):
        return words, 0
    pcm = np.frombuffer(raw, np.int16).astype(np.float64)
    hop = rate // fps
    n = len(pcm) // hop
    if not n:
        return words, 0
    frames = pcm[:n * hop].reshape(n, hop)
    levels = (10 * np.log10(np.mean(frames ** 2, axis=1) + 1e-9)).tolist()
    out: list[Word] = []
    moved = 0
    for w in words:
        if w.end - w.start > STRETCHED_WORD:
            start = onset_in_levels(levels, fps, w.start, w.end)
            if start > w.start + 0.01:
                moved += 1
                w = Word(w.text, start, w.end)
        out.append(w)
    return out, moved


def heard_tokens(words: list[Word]) -> tuple[list[str], list[int]]:
    """Tokens of the transcript and, for each token, the index of the word it came from."""
    toks: list[str] = []
    owner: list[int] = []
    for i, w in enumerate(words):
        for t in tokens(w.text):
            toks.append(t)
            owner.append(i)
    return toks, owner


def compare(expected: list[str], heard: list[str]) -> tuple[float, list[tuple[str, int, int, int, int]]]:
    matcher = difflib.SequenceMatcher(a=expected, b=heard, autojunk=False)
    errors = 0
    diffs: list[tuple[str, int, int, int, int]] = []
    for op, a0, a1, b0, b1 in matcher.get_opcodes():
        if op != "equal":
            errors += max(a1 - a0, b1 - b0)
            diffs.append((op, a0, a1, b0, b1))
    return errors / max(len(expected), 1), diffs


def cmd_transcribe(args: argparse.Namespace, argv: Sequence[str]) -> int:
    media = Path(args.file)
    out = Path(args.out) if args.out else media.with_suffix(".transcript.json")
    if args.reuse and out.exists():
        words = load_words(out)
    else:
        code = under_heavy_slot(argv)
        if code is not None:
            return code
        words = transcribe(media, Path(args.model))
        out.write_text(json.dumps({"media": str(media), "model": Path(args.model).name,
                                   "words": [w.__dict__ for w in words]}, indent=1) + "\n")
    text = " ".join(w.text for w in words)
    print(f"{out}: {len(words)} words")
    if not args.expect:
        print(text)
        return 0
    expected = tokens(expected_text(Path(args.expect)))
    heard, owner = heard_tokens(words)
    rate, diffs = compare(expected, heard)
    print(f"word error rate {rate:.1%} against {args.expect} ({len(expected)} words)")
    for _, a0, a1, b0, b1 in diffs:
        at = words[owner[min(b0, len(owner) - 1)]].start if owner else 0.0
        said = " ".join(heard[b0:b1]) or "(nothing)"
        meant = " ".join(expected[a0:a1]) or "(nothing)"
        print(f"  {at:7.2f} s  script: {meant}  |  heard: {said}")
    return 0 if rate <= args.max_wer else 1


# ---------------------------------------------------------------- captions


@dataclass
class Cue:
    index: int
    start: float
    end: float
    text: str


def srt_time(stamp: str) -> float:
    h, m, s = stamp.replace(",", ".").split(":")
    return int(h) * 3600 + int(m) * 60 + float(s)


def parse_srt(raw: str) -> list[Cue]:
    cues: list[Cue] = []
    for block in re.split(r"\n\s*\n", raw.strip().replace("\r\n", "\n")):
        lines = block.strip().splitlines()
        timing = next((i for i, line in enumerate(lines) if "-->" in line), None)
        if timing is None:
            continue
        a, b = (part.strip().split()[0] for part in lines[timing].split("-->"))
        cues.append(Cue(len(cues) + 1, srt_time(a), srt_time(b), "\n".join(lines[timing + 1:]).strip()))
    return cues


def caption_report(cues: list[Cue], words: list[Word], max_chars: int, late: float, early: float) -> list[str]:
    """Problems with each caption: timing against the spoken words, reading speed, length, and text."""
    problems: list[str] = []
    cap_tokens: list[str] = []
    cap_owner: list[int] = []
    for k, cue in enumerate(cues):
        for t in tokens(cue.text):
            cap_tokens.append(t)
            cap_owner.append(k)
    heard, owner = heard_tokens(words)
    matcher = difflib.SequenceMatcher(a=cap_tokens, b=heard, autojunk=False)
    matched: dict[int, list[int]] = {}
    for block in matcher.get_matching_blocks():
        for j in range(block.size):
            matched.setdefault(cap_owner[block.a + j], []).append(owner[block.b + j])
    for op, a0, a1, b0, b1 in matcher.get_opcodes():
        if op != "equal" and a1 > a0:
            cue = cues[cap_owner[a0]]
            said = " ".join(heard[b0:b1]) or "(nothing)"
            problems.append(f"#{cue.index} {cue.start:.2f} s text: caption says \"{' '.join(cap_tokens[a0:a1])}\", "
                            f"audio has \"{said}\"")
    for k, cue in enumerate(cues):
        length = cue.end - cue.start
        chars = len(cue.text.replace("\n", ""))
        where = f"#{cue.index} {cue.start:.2f} s"
        if length < 0.83:
            problems.append(f"{where} on screen {length:.2f} s, under 0.83 s")
        if length > 7:
            problems.append(f"{where} on screen {length:.2f} s, over 7 s")
        if length > 0 and chars / length > 20:
            problems.append(f"{where} reading speed {chars / length:.0f} characters a second, over 20")
        for line in cue.text.splitlines():
            if max_chars and len(line) > max_chars:
                problems.append(f"{where} line of {len(line)} characters, over {max_chars}: \"{line}\"")
        if k + 1 < len(cues) and cues[k + 1].start < cue.end - 0.001:
            problems.append(f"{where} overlaps the next caption by {cue.end - cues[k + 1].start:.2f} s")
        spoken = matched.get(k)
        if not spoken:
            continue
        first, last = words[spoken[0]], words[spoken[-1]]
        if cue.start - first.start > late:
            problems.append(f"{where} appears {cue.start - first.start:.2f} s after \"{first.text}\" is said")
        if first.start - cue.start > early:
            problems.append(f"{where} appears {first.start - cue.start:.2f} s before \"{first.text}\" is said")
        if last.end - cue.end > late:
            problems.append(f"{where} leaves {last.end - cue.end:.2f} s before \"{last.text}\" is finished")
    return problems


def phrase_report(cues: Sequence["Cue"]) -> list[str]:
    """Phrase breaks in captions, by the rules the engine builds them with (video-engine/engine/phrases.py): a word
    left alone inside a sentence, a caption or caption line that ends on a word opening the next phrase, a line break
    inside a number or after a modifier. A one-word caption that is a whole sentence ("Yes.") is fine."""
    import phrases
    return [f"#{k + 1} {cues[k].start:.2f} s {what}"
            for k, what in phrases.problems([cue.text.strip().split("\n") for cue in cues])]


def cmd_captions(args: argparse.Namespace, argv: Sequence[str]) -> int:
    media = Path(args.file)
    transcript = Path(args.transcript) if args.transcript else media.with_suffix(".transcript.json")
    if not transcript.exists():
        code = under_heavy_slot(["transcribe", str(media), "--out", str(transcript)])
        if code is None:
            words = transcribe(media, Path(args.model))
            transcript.write_text(json.dumps({"media": str(media), "model": Path(args.model).name,
                                              "words": [w.__dict__ for w in words]}, indent=1) + "\n")
        elif code != 0:
            return code
    words, moved = voice_onsets(media, load_words(transcript))
    cues = parse_srt(Path(args.srt).read_text())
    problems = caption_report(cues, words, args.max_chars, args.late, args.early) + phrase_report(cues)
    for p in problems:
        print(p)
    if moved:
        print(f"note: {moved} long heard words timed from where their voice starts (the recognizer started them in "
              "the pause before)")
    print(f"{len(cues)} captions, {len(problems)} problems (transcript {transcript})")
    return 1 if problems else 0


# ---------------------------------------------------------------- cold viewer


def sha256(path: Path) -> str:
    import hashlib
    digest = hashlib.sha256()
    with path.open("rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def cmd_coldview(args: argparse.Namespace) -> int:
    import datetime

    import coldview
    video = Path(args.file)
    if not video.is_file():
        raise QcError(f"{video} is not a file")
    record_path = out_dir(args, video) / f"{video.stem}.coldview.json"
    digest = sha256(video)
    record: Optional[dict[str, object]] = None
    if record_path.exists() and not args.force:
        saved = json.loads(record_path.read_text())
        if isinstance(saved, dict) and saved.get("sha256") == digest:
            record = saved
            print(f"{record_path}: result for this exact file already saved (one request per video; --force asks "
                  "again)")
    if record is None:
        duration, _, width, height = probe(video)
        choice = video_format(args, video, width, height, duration)
        try:
            view = coldview.cold_view(video, api_key=coldview.api_key_from(os.environ), duration=duration,
                                      opening=choice.profile.coldview_prompt, model=args.model)
        except coldview.ColdviewError as err:
            raise QcError(str(err)) from err
        record = {"video": str(video), "sha256": digest, "model": args.model, "duration": round(duration, 2),
                  "checked_at": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds"),
                  "format": choice.profile.name, "prompt": choice.profile.coldview_prompt, "result": view.to_json(),
                  "problems": view.problems()}
        record_path.write_text(json.dumps(record, indent=1) + "\n")
    result = record["result"]
    problems = record["problems"]
    if not isinstance(result, dict) or not isinstance(problems, list):
        raise QcError(f"{record_path} is not a coldview record; delete it and run again")
    yes = {True: "yes", False: "no"}
    print(f"{video.name}: clarity {result['clarity']}, hook {result['hook']}, pacing {result['pacing']}; "
          f"would keep watching: {yes.get(result['keep_watching'], '?')}, would rewatch: "
          f"{yes.get(result['rewatch'], '?')}")
    print(f"  about: {result['summary']}")
    if result.get("lost_at"):
        print(f"  first lost or bored at {result['lost_at']}: {result['lost_reason']}")
    print(f"  payoff at: {result.get('payoff_at') or 'none found'}")
    for problem in problems:
        print(f"  CHANGES: {problem}")
    print(f"{record_path}: {'needs changes' if problems else 'pass'}")
    return 1 if problems else 0


# ---------------------------------------------------------------- main


def main(argv: Optional[Sequence[str]] = None) -> int:
    import pace
    argv = list(sys.argv[1:] if argv is None else argv)
    parser = argparse.ArgumentParser(prog="qc", description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="command", required=True)

    p = sub.add_parser("render", help="SVG to PNG at several scales or widths")
    p.add_argument("file")
    p.add_argument("--scale", default="1,3", help="zoom factors (default 1,3)")
    p.add_argument("--width", help="output widths in px instead of scales, e.g. 98,48")
    p.add_argument("--circle", action="store_true", help="with --width: crop to a circle, as a profile picture shows")
    p.add_argument("--backdrop", default="#ffffff", help="colour behind the circle crop (default white)")
    p.add_argument("--background", help="fill transparent areas with this colour")
    p.add_argument("--out", help="output folder (default: next to the file)")

    p = sub.add_parser("zoom", help="3x tiles of a whole image, or one region")
    p.add_argument("file", help="SVG or PNG")
    p.add_argument("--scale", type=float, default=3.0)
    p.add_argument("--region", help="x,y,w,h in 1x coordinates (SVG user units)")
    p.add_argument("--tile", type=int, default=TILE, help=f"tile size in px (default {TILE})")
    p.add_argument("--background", help="fill transparent areas with this colour")
    p.add_argument("--out")

    p = sub.add_parser("grid", help="coordinate grid over an image (for tracing a draft or naming a spot)")
    p.add_argument("file", help="SVG or PNG")
    p.add_argument("--step", type=int, default=50, help="grid step in 1x units (default 50)")
    p.add_argument("--scale", type=float, default=1.0)
    p.add_argument("--out")

    p = sub.add_parser("lint", help="vector hygiene checks for an SVG")
    p.add_argument("file")
    p.add_argument("--json", action="store_true")

    p = sub.add_parser("contrast", help="WCAG contrast of two colours")
    p.add_argument("colors", nargs=2, help="two #rrggbb colours, or two x,y positions with --image")
    p.add_argument("--image", help="sample the two colours from this PNG")

    p = sub.add_parser("sheet", help="contact sheet of video frames")
    p.add_argument("file")
    p.add_argument("--times", help="seconds, comma separated")
    p.add_argument("--every", type=float, help="one frame every N seconds")
    p.add_argument("--count", type=int, default=12, help="evenly spaced frames (default 12)")
    p.add_argument("--cue", action="append", default=[], help="also a frame at this cue (needs --timeline)")
    p.add_argument("--timeline", help="video-engine build/timeline.json")
    p.add_argument("--cols", type=int, default=4)
    p.add_argument("--width", type=int, default=480, help="frame width in px (default 480)")
    p.add_argument("--out")

    p = sub.add_parser("frames", help="every frame around a time or cue")
    p.add_argument("file")
    p.add_argument("--at", action="append", default=[], help="centre time in seconds (repeatable)")
    p.add_argument("--cue", action="append", default=[], help="centre on this cue (needs --timeline)")
    p.add_argument("--timeline")
    p.add_argument("--span", type=float, default=0.3, help="seconds each side (default 0.3)")
    p.add_argument("--cols", type=int, default=6)
    p.add_argument("--width", type=int, default=320)
    p.add_argument("--out")

    p = sub.add_parser("loudness", help="integrated loudness, range, and true peak")
    p.add_argument("file", help="a finished video, or a mix such as <project>/build/mix.wav")
    p.add_argument("--format", choices=formats.NAMES, help="check against this format's targets (default: the format "
                   "in the build's timeline.json; video-engine/engine/formats.json holds the targets)")
    p.add_argument("--timeline", help="video-engine build/timeline.json (default: <project>/build/timeline.json for "
                                      "<project>/out/<video> or <project>/build/mix.wav)")
    p.add_argument("--preset", choices=sorted(PRESET_FORMATS), help="the older name of --format: shorts is short")
    p.add_argument("--target", type=float, help="integrated target in LUFS, in place of the preset's")
    p.add_argument("--max-peak", type=float, help="highest true peak in dBTP, in place of the preset's")

    p = sub.add_parser("pace", help="narration pace, beat breaks and pauses from a video-engine timeline.json")
    p.add_argument("file", help="<project>/build/timeline.json")
    p.add_argument("--pacing", choices=sorted(pace.PLANNED_WPS),
                   help="the planned pacing: fail above its words a second plus 10 percent (calm 2.2, brisk 2.6)")
    p.add_argument("--max-wps", type=float,
                   help="fail above this many words a second (default 2.6, or the --pacing limit)")

    p = sub.add_parser("layout", help="text boxes that collide, sit in the caption band or platform margins, or are "
                                      "cropped (from the video engine's build/layout.json)")
    p.add_argument("file", help="<project>/build/layout.json")
    p.add_argument("--aspect", help="check only this aspect, for example 9:16 (default: every aspect in the file)")

    p = sub.add_parser("seams", help="narration joins heard as cuts (drop-outs, silence, hard edges, scraps, take jumps)")
    p.add_argument("file", help="<project>/build/timeline.json (reads build/narration.wav beside it)")

    p = sub.add_parser("joins", help="picture changes (cuts, crossfades, wipes, fade-ins) in the pause after a sentence that land on the next word")
    p.add_argument("file", help="the video")
    p.add_argument("--timeline", required=True, help="<project>/build/timeline.json (the word times)")
    p.add_argument("--lead", type=float, default=0.25,
                   help="fail a join when the new picture arrives less than this many seconds before the next word")

    p = sub.add_parser("holds", help="stretches where one picture fills the screen too long, camera moves included")
    p.add_argument("file", help="the finished video (MP4)")
    p.add_argument("--format", choices=formats.NAMES, help="hold the video to this format's limit (default: the "
                   "format in its build's timeline.json)")
    p.add_argument("--max", type=float, help="most seconds one picture may be on screen (default: the format's "
                                             "hold_max_s in video-engine/engine/formats.json)")
    p.add_argument("--timeline", help="video-engine build/timeline.json: its format and the longest hold of each "
                                      "chapter (default: <project>/build/timeline.json for <project>/out/<video>)")
    p.add_argument("--chapters", help="text with YouTube chapter lines ('2:05 Exhibit 2'), such as the upload text")
    p.add_argument("--bridge", type=float, default=8.0,
                   help="a cutaway shorter than this many seconds does not end a hold (default 8)")
    p.add_argument("--step", type=float, default=0.5, help="seconds between the frames compared (default 0.5)")
    p.add_argument("--out", help="folder for the stills of each hold (default: next to the video)")

    p = sub.add_parser("realmedia", help="real photos and footage in every chapter, and claim-risk time, from the "
                       "engine's record in timeline.json")
    p.add_argument("file", help="the finished video (MP4)")
    p.add_argument("--timeline", help="video-engine build/timeline.json (default: <project>/build/timeline.json for "
                                      "<project>/out/<video>)")
    p.add_argument("--format", choices=formats.NAMES, help="hold the video to this format's limits (default: the "
                   "format in its build's timeline.json)")
    p.add_argument("--aspect", help="the aspect whose record to read (default: the format's main upload)")
    p.add_argument("--min-items", type=int, help="real items each chapter needs (long form default 2)")
    p.add_argument("--max-gap", type=float, help="longest stretch with no real media, seconds; 0 turns it off "
                                                 "(long form default 45)")
    p.add_argument("--claim-share", type=float, help="share of the running time claim-risk media may fill (default 1/3)")
    p.add_argument("--claim-clip-max", type=float, help="longest a claim-risk clip may be on screen, seconds "
                                                        "(default 30 long form, 15 Short)")

    for name in ("transcribe", "captions"):
        p = sub.add_parser(name, help="speech to text, compared with the script" if name == "transcribe"
                           else "caption timing and text against the audio")
        p.add_argument("file", help="video or audio")
        p.add_argument("--model", default=str(ASR_MODEL), help="faster-whisper model folder")
        if name == "transcribe":
            p.add_argument("--expect", help="script: .txt, .srt, or video-engine timeline.json")
            p.add_argument("--out", help="transcript JSON (default <file>.transcript.json)")
            p.add_argument("--reuse", action="store_true", help="use an existing transcript JSON")
            p.add_argument("--max-wer", type=float, default=0.05, help="fail above this word error rate")
        else:
            p.add_argument("--srt", required=True)
            p.add_argument("--transcript", help="transcript JSON from qc transcribe (made if missing)")
            p.add_argument("--max-chars", type=int, default=0,
                           help="longest caption line; 42 for burned-in captions (default: no limit)")
            p.add_argument("--late", type=float, default=0.2, help="seconds a caption may trail its words")
            p.add_argument("--early", type=float, default=0.5, help="seconds a caption may lead its words")

    p = sub.add_parser("coldview", help="what a viewer who knows nothing about the video makes of it (Gemini)")
    p.add_argument("file", help="the finished video (MP4)")
    p.add_argument("--model", default="gemini-3.8-flash", help="Gemini model (default gemini-3.8-flash)")
    p.add_argument("--force", action="store_true", help="ask again even if this file has a saved result")
    p.add_argument("--format", choices=formats.NAMES, help="the viewer meets it as this format (default: the format in "
                   "its build's timeline.json)")
    p.add_argument("--timeline", help="video-engine build/timeline.json (default: <project>/build/timeline.json for "
                                      "<project>/out/<video>)")
    p.add_argument("--out", help="folder for <video>.coldview.json (default: next to the video)")

    args = parser.parse_args(argv)
    commands = {"render": cmd_render, "zoom": cmd_zoom, "grid": cmd_grid, "lint": cmd_lint,
                "contrast": cmd_contrast, "sheet": cmd_sheet, "frames": cmd_frames, "loudness": cmd_loudness,
                "pace": cmd_pace, "layout": cmd_layout, "holds": cmd_holds, "realmedia": cmd_realmedia, "seams": cmd_seams, "joins": cmd_joins, "coldview": cmd_coldview}
    try:
        if args.command == "transcribe":
            return cmd_transcribe(args, argv)
        if args.command == "captions":
            return cmd_captions(args, argv)
        return int(commands[args.command](args))
    except QcError as err:
        print(f"qc {args.command}: {err}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.path.insert(0, str(HERE))
    sys.exit(main())
