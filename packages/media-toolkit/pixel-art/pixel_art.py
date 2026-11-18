#!/usr/bin/env python3
"""HD pixel art for videos: Codex draws, the tracer cleans it onto an exact grid.

    pixel-art draw "a giraffe drinking at a waterhole, side view" --out shots/drink.png
    pixel-art draw "the giraffe's heart, cut away" --detail medium --out shots/heart.png
    pixel-art draw "a giraffe, side view, standing" --kind sprite --height 1400 --out cast/giraffe.png
    pixel-art trace shots/drink-codex.png --detail low --out shots/drink-low.png   # retrace, no new drawing
    pixel-art draw ... --engine <project> --name drink      # also writes <project>/scenes/00-art-drink.js
    pixel-art draw ... --palette shots/drink.json           # reuse another shot's palette
    pixel-art draw ... --print-prompt                       # show the image prompt, draw nothing
    pixel-art levels                                        # the detail levels

The method is the Heart Sun game's reference-and-trace pipeline: Codex (gpt-6-luna, through `imagegen luna`) draws
from a fixed prompt template, passed to the image tool word for word, and the tracer finds the drawing's own cell
grid, takes one colour per cell, reduces the colours to a palette, moves the cells onto the exact grid of the chosen
detail level and enlarges each cell to whole pixels. The default detail level is `hd` (HD pixel art).

Writes <out>.png (the frame at video size, or the sprite at its cell size), <out>-1x.png (one pixel per cell),
<out>.json (detail, grid, palette, the trace report and the prompt) and, for `draw`, <out>-codex.png (the drawing,
so other detail levels can be traced from it). Exit codes: 0 ok, 1 failed, 2 setup or usage error.
"""

from __future__ import annotations

import os
import sys
from pathlib import Path

# numpy and Pillow come from the runner's qc venv; re-run under it when it exists (as qc does).
QC_VENV = Path(os.environ.get("QC_VENV", "/opt/qc-venv"))
if __name__ == "__main__" and (QC_VENV / "bin" / "python3").exists() \
        and Path(sys.prefix).resolve() != QC_VENV.resolve() and not os.environ.get("PIXEL_ART_REEXEC"):
    os.environ["PIXEL_ART_REEXEC"] = "1"
    os.execv(str(QC_VENV / "bin" / "python3"), [str(QC_VENV / "bin" / "python3"), __file__, *sys.argv[1:]])

import argparse  # noqa: E402
import json  # noqa: E402
import shutil  # noqa: E402
import subprocess  # noqa: E402
import time  # noqa: E402
from dataclasses import asdict, dataclass  # noqa: E402
from typing import Optional, Sequence  # noqa: E402

sys.path.insert(0, str(Path(__file__).resolve().parent))
import pipeline as P  # noqa: E402

KINDS = ("scene", "sprite")
ASPECTS = {(1080, 1920): "9:16", (1920, 1080): "16:9", (1080, 1080): "1:1"}
MAGENTA_NOTE = "Background cells are exactly solid magenta #FF00FF."


@dataclass(frozen=True)
class Level:
    """A detail level: the size of one pixel-art cell on the video frame, and how to ask for it."""

    name: str
    cell: int  # video pixels per cell
    colors: int  # palette size for a scene
    sprite_colors: int
    ask: float  # cells to ask Codex for, as a share of the target grid
    words: str  # how the prompt describes the art

    def describe(self, frame: tuple[int, int]) -> str:
        return f"{self.name}: {self.cell} px cells, {frame[0] // self.cell}x{frame[1] // self.cell} on {frame[0]}x{frame[1]}"


# Measured on 9:16 giraffe frames (940x1672 canvas): asked for 240 columns Codex drew 230, for 160 it drew 192, for
# 96 it drew 168 and for 64 it drew 173. It draws finer when asked but never coarser than about 170 across, so `hd`
# asks for a little more than its grid and merges down, and the lower levels are merged down from the drawing by
# `regrid`, the way the game halved its 2x art. The lower levels' wording asks for bigger, simpler shapes.
LEVELS = {lv.name: lv for lv in (
    Level("hd", 5, 48, 32, 1.2, "HD pixel art: fine logical pixels, detailed but clean shading with 3–4 flat tones "
          "per material, crisp readable shapes"),
    Level("medium", 8, 32, 24, 1.2, "pixel art with medium-sized logical pixels, clear shapes and 3 flat tones per "
          "material"),
    Level("low", 12, 20, 16, 1.0, "chunky low-resolution pixel art with big logical pixels, bold simple shapes, "
          "2–3 flat tones per material and few small parts"),
)}
DEFAULT_LEVEL = "hd"
# A drawing up to 3% coarser than the level's grid is moved onto it as it is; coarser keeps its own grid.
REPEAT_SLACK = 0.97
# `draw` draws again (--redraws) when the drawing has under this share of the level's cells.
REDRAW_BELOW = 0.8


class SetupError(Exception):
    """imagegen is missing or not set up (exit code 2)."""


class DrawError(Exception):
    """Codex made no image (exit code 1)."""


# ---------------------------------------------------------------- prompt


@dataclass(frozen=True)
class PromptSpec:
    subject: str
    kind: str
    level: Level
    cols: int
    rows: int
    parts: Optional[str] = None
    refs: int = 0
    match: int = 0
    aspect: str = "9:16"


def image_prompt(s: PromptSpec) -> str:
    """The image prompt, on the template of the game's approved one (tools/art-trace/codex.ts in Heart Sun): the use
    case, how to read each input image, the grid in logical pixels, flat tones and an outline, then the strict format
    paragraph. The game found that naming pixel heights or block sizes made Codex draw illustrations, so the size is
    only ever the logical grid."""
    inputs: list[str] = []
    if s.match:
        inputs.append("The first supplied image is an approved frame from the same video: match its character design, "
                      "colors, palette, outline and pixel scale exactly.")
    if s.refs:
        which = "next" if s.match else "first"
        many = f"The {which} {s.refs} supplied images are" if s.refs > 1 else f"The {which} supplied image is"
        inputs.append(f"{many} the composition and subject reference.")
    if s.kind == "scene":
        shape = {"9:16": "a vertical 9:16 video", "16:9": "a horizontal 16:9 video", "1:1": "a square video"}[s.aspect]
        head = f"Use case: stylized-concept. Asset type: one {s.level.name.upper()} pixel-art frame for {shape}."
        draw = f"Draw {s.subject} as a {s.cols}×{s.rows} logical pixel illustration in {s.level.words}."
        line = ("Use light from the top left, a continuous one-logical-pixel near-black outline around each main "
                "figure, and no stray pixels or dithering noise.")
        canvas = f"the canvas is exactly a {s.cols}-column by {s.rows}-row grid."
        bans = "No antialiasing, gradients, blur, soft glow, text, letters, numbers, labels, border, or watermark."
        tail = f"The final image should look like pixel art directly authored at {s.cols}×{s.rows} pixels and enlarged with nearest-neighbor."
    else:
        head = "Use case: stylized-concept. Asset type: one game-style sprite for a video."
        draw = f"Draw {s.subject} as a {s.cols}×{s.rows} logical pixel sprite in {s.level.words}."
        line = ("Use light from the top left, a continuous one-logical-pixel near-black outline around the entire "
                "silhouette, and no stray pixels or dithering.")
        canvas = f"square canvas is exactly a {s.cols}-column by {s.rows}-row grid."
        bans = (f"{MAGENTA_NOTE} No antialiasing, gradients, blur, soft glow, text, ground shadow, border, scenery, "
                "or extra objects.")
        tail = f"The final image should look like a sprite directly authored at {s.cols}×{s.rows} pixels and enlarged with nearest-neighbor."
    parts = [f"Make {s.parts} clearly separable by shapes and palette."] if s.parts else []
    return " ".join([head, *inputs, draw, *parts, line,
                     f"CRITICAL FORMAT: {canvas} Every visible color cell must be one full uniform square in that grid, "
                     f"all cells identical size, with hard perfectly aligned edges. {bans} {tail}"])


# ---------------------------------------------------------------- drawing


def imagegen_path() -> str:
    found = shutil.which("imagegen")
    if not found:
        raise SetupError("pixel-art: the `imagegen` command is not on PATH (it comes from "
                         "/opt/agent-business/tools/bin on the runner)")
    return found


def draw_image(prompt: str, refs: Sequence[Path], aspect: str, out: Path, tries: int,
               shape: Optional[float] = None) -> Path:
    """One Codex drawing through `imagegen luna --verbatim`, the prompt on stdin. A call that makes no image, or a
    scene drawing far from the frame's shape (`shape`, width over height; Codex sometimes answers a reference image
    with a landscape canvas), is tried again with a backoff, up to `tries` calls."""
    cmd = [imagegen_path(), "luna", "--verbatim", "--aspect", aspect, "--out", str(out)]
    for r in refs:
        cmd += ["--ref", str(r)]
    wait = 30
    said = ""
    for attempt in range(1, tries + 1):
        # imagegen reads stdin only when no prompt argument is given
        proc = subprocess.run(cmd, input=prompt, capture_output=True, text=True)
        if proc.returncode == 2:
            raise SetupError(proc.stderr.strip() or "imagegen luna is not set up")
        made = out if out.exists() else out.with_suffix(".jpg")
        if proc.returncode == 0 and made.exists():
            if shape is None:
                return made
            from PIL import Image
            with Image.open(made) as im:
                got = im.width / im.height
            if abs(got / shape - 1) <= 0.1:
                return made
            said = f"Codex drew a {got:.2f} canvas (width over height) for a {shape:.2f} frame"
        else:
            said = (proc.stderr.strip() or proc.stdout.strip())[-400:]
        if attempt == tries:
            raise DrawError(f"no usable drawing after {tries} tries: {said}")
        print(f"pixel-art: try {attempt}: {said[:200]}; trying again in {wait} s", file=sys.stderr)
        time.sleep(wait)
        wait *= 2
    raise DrawError("no tries")


# ---------------------------------------------------------------- trace


@dataclass
class Result:
    kind: str
    detail: str
    cell: int
    cols: int
    rows: int
    frame: Optional[list[int]]
    palette: list[str]
    native_grid: list[int]
    native_cell_px: float
    source: str
    report: list[str]
    warnings: list[str]
    prompt: Optional[str] = None


def read_rgb(path: Path) -> P.U8:
    from PIL import Image
    import numpy as np
    with Image.open(path) as im:
        arr: P.U8 = np.asarray(im.convert("RGB"), dtype=np.uint8)
    return arr


def write_png(path: Path, rgba: P.U8) -> None:
    from PIL import Image
    path.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(rgba, "RGBA").save(path, optimize=True)


@dataclass(frozen=True)
class TraceOptions:
    kind: str
    level: Level
    frame: tuple[int, int]
    cells: Optional[int] = None  # scene: target columns; sprite: figure height in cells
    height: Optional[int] = None  # sprite: on-screen height in video pixels
    cell_px: Optional[float] = None  # force the drawing's cell size in image pixels
    colors: Optional[int] = None
    palette: Optional[P.Palette] = None
    keep_specks: bool = False


def trace(img: P.U8, o: TraceOptions, source: str) -> tuple[P.I32, P.Palette, Result]:
    """The game's trace with the video steps added: grid, cells, (sprite cleanup), palette, regrid to the detail
    level, despeckle, (sprite outline). Returns the cell indices, the palette and the record."""
    import numpy as np
    report: list[str] = []
    warnings: list[str] = []
    grid = P.detect_grid(img, cell=o.cell_px)
    if grid.fitted and grid.cell < P.MIN_CELL + 0.15:
        warnings.append(f"no pixel grid found (the fitted cell is the smallest searched, {P.MIN_CELL:g} px), so the "
                        "drawing is probably not pixel art: look at the -codex.png and draw again")
    report.append(f"drawing {img.shape[1]}x{img.shape[0]} px: cell {grid.cell:.2f} px "
                  f"{'fitted' if grid.fitted else 'given'}, {grid.cols}x{grid.rows} cells")
    report.append(f"cell {grid.spread()}; boundaries on a real edge {grid.on_edges} of {grid.cols + grid.rows - 2}")
    keyed = None
    if o.kind == "sprite":
        keyed, bg = P.background_mask(img)
        report.append(f"background rgb{bg}")
    cells = P.sample_cells(img, grid, keyed=keyed)
    report += cells.report
    if cells.mixed_share > P.MIXED_WARN:
        warnings.append(f"{cells.mixed_share * 100:.0f}% of cells are mixed, so the grid may be off: look at "
                        "<out>-1x.png and retrace with --cell <px>")
    if o.kind == "sprite":
        report += P.clean_sprite(cells, keep_specks=o.keep_specks)
    n_colors = o.colors or (o.level.colors if o.kind == "scene" else o.level.sprite_colors)
    palette = o.palette or P.build_palette(cells, n_colors)
    idx = P.snap(cells, palette)
    if o.kind == "scene":
        cols = o.cells or o.frame[0] // o.level.cell
        if not o.cells and grid.cols < cols * REPEAT_SLACK:
            # Repeating cells to reach the level's grid makes some drawn pixels one cell wide and others two, which
            # shows as lumpy outlines. Keep the drawing's own grid at the nearest whole-pixel cell instead.
            coarse = -(-o.frame[0] // grid.cols)
            warnings.append(f"Codex drew {grid.cols} cells across, coarser than the {cols} of `{o.level.name}`, so "
                            f"this shot uses {coarse} px cells ({-(-o.frame[0] // coarse)} across) and repeats no "
                            "cell; draw again for finer cells")
            cols = -(-o.frame[0] // coarse)
        cell = max(1, round(o.frame[0] / cols))
        rows = -(-o.frame[1] // cell)  # whole cells down to the frame's bottom edge; the frame PNG is cropped to size
        idx = P.regrid(idx, cols, rows, palette, xs=grid.xs, ys=grid.ys)
        frame: Optional[list[int]] = [o.frame[0], o.frame[1]]
    else:
        rs, cs = P.figure_box(idx)
        fig = idx[rs, cs]
        fig_xs, fig_ys = grid.xs[cs.start:cs.stop + 1], grid.ys[rs.start:rs.stop + 1]
        cell = o.level.cell
        target_h = o.cells or (round(o.height / cell) if o.height else fig.shape[0])
        if not o.cells and fig.shape[0] < target_h * REPEAT_SLACK:
            # as for scenes: keep the drawn cells, larger, rather than repeat them
            cell = -(-(o.height or target_h * cell) // fig.shape[0])
            warnings.append(f"the drawn figure is {fig.shape[0]} cells tall, coarser than the {target_h} asked for, "
                            f"so this sprite uses {cell} px cells and repeats no cell; draw again for finer cells")
            target_h = fig.shape[0]
        # the figure's shape on the drawing sets the width, so uneven cells do not stretch it
        target_w = max(1, round((fig_xs[-1] - fig_xs[0]) / (fig_ys[-1] - fig_ys[0]) * target_h))
        idx = np.pad(P.regrid(fig, target_w, target_h, palette, xs=fig_xs, ys=fig_ys), 1,
                     constant_values=P.TRANSPARENT)
        rows, cols = idx.shape
        frame = None
    speckled = P.despeckle(idx, palette)
    report.append(f"despeckle: {speckled} lone cells joined their neighbours")
    if o.kind == "sprite":
        report.append(f"outline: {P.outline(idx, palette)} dark edge cells set to the darkest colour")
    used = len(set(idx[idx != P.TRANSPARENT].ravel().tolist()))
    report.append(f"out: {cols}x{rows} cells of {cell} px, {used} of {len(palette.colors)} palette colours used")
    result = Result(kind=o.kind, detail=o.level.name, cell=cell, cols=cols, rows=rows, frame=frame,
                    palette=palette.hex(), native_grid=[grid.cols, grid.rows], native_cell_px=round(grid.cell, 2),
                    source=source, report=report, warnings=warnings)
    return idx, palette, result


def write_outputs(out: Path, idx: P.I32, palette: P.Palette, result: Result,
                  engine: Optional[tuple[Path, str]]) -> list[Path]:
    rgba = P.to_rgba(idx, palette)
    stem = out.with_suffix("")
    one = Path(f"{stem}-1x.png")
    write_png(one, rgba)
    big = P.enlarge(rgba, result.cell)
    if result.frame:
        big = big[:result.frame[1], :result.frame[0]]
    write_png(out, big)
    record = Path(f"{stem}.json")
    record.write_text(json.dumps(asdict(result), indent=1) + "\n")
    written = [out, one, record]
    if engine:
        project, name = engine
        script = project / "scenes" / f"00-art-{name}.js"
        script.parent.mkdir(parents=True, exist_ok=True)
        script.write_text(P.engine_script(name, idx, palette, result.cell))
        written.append(script)
    return written


# ---------------------------------------------------------------- commands


def parse_frame(text: str) -> tuple[int, int]:
    try:
        w, h = (int(v) for v in text.lower().split("x"))
    except ValueError:
        raise argparse.ArgumentTypeError(f"--frame is WIDTHxHEIGHT, e.g. 1080x1920, not {text!r}") from None
    if (w, h) not in ASPECTS:
        raise argparse.ArgumentTypeError(f"--frame must be one of {', '.join(f'{a}x{b}' for a, b in ASPECTS)}")
    return w, h


def options(args: argparse.Namespace) -> TraceOptions:
    palette = None
    if args.palette:
        try:
            palette = P.Palette.parse(json.loads(Path(args.palette).read_text()))
        except (OSError, json.JSONDecodeError) as err:
            raise P.PixelArtError(f"--palette {args.palette}: {err}") from None
    if args.kind == "scene" and args.height:
        raise P.PixelArtError("--height is for sprites; a scene fills the frame")
    return TraceOptions(kind=args.kind, level=LEVELS[args.detail], frame=args.frame, cells=args.cells,
                        height=args.height, cell_px=getattr(args, "cell", None), colors=args.colors,
                        palette=palette, keep_specks=args.keep_specks)


def engine_target(args: argparse.Namespace) -> Optional[tuple[Path, str]]:
    if bool(args.engine) != bool(args.name):
        raise P.PixelArtError("--engine and --name go together")
    return (Path(args.engine), args.name) if args.engine else None


def finish(out: Path, idx: P.I32, palette: P.Palette, result: Result, engine: Optional[tuple[Path, str]]) -> int:
    written = write_outputs(out, idx, palette, result, engine)
    for line in result.report:
        print(f"  {line}")
    for w in result.warnings:
        print(f"pixel-art: warning: {w}", file=sys.stderr)
    print(f"pixel-art: {result.detail} {result.kind}, {result.cols}x{result.rows} cells of {result.cell} px -> "
          + ", ".join(str(p) for p in written))
    return 0


def cmd_draw(args: argparse.Namespace) -> int:
    o = options(args)
    engine = engine_target(args)
    level = o.level
    if o.kind == "scene":
        cols = o.cells or o.frame[0] // level.cell
        rows = round(cols * o.frame[1] / o.frame[0])
        aspect = ASPECTS[o.frame]
    else:
        tall = o.cells or (round(o.height / level.cell) if o.height else 120)
        cols = rows = tall
        aspect = "1:1"
    ask = max(8, round(cols * level.ask)), max(8, round(rows * level.ask))
    spec = PromptSpec(subject=args.subject, kind=o.kind, level=level, cols=ask[0], rows=ask[1], parts=args.parts,
                      refs=len(args.ref), match=len(args.match), aspect=aspect)
    prompt = image_prompt(spec)
    if args.print_prompt:
        print(prompt)
        return 0
    out = Path(args.out)
    source = Path(f"{out.with_suffix('')}-codex.png")
    source.parent.mkdir(parents=True, exist_ok=True)
    refs = [Path(p) for p in (*args.match, *args.ref)]
    for r in refs:
        if not r.is_file():
            raise P.PixelArtError(f"reference {r} does not exist")
    # Codex's grid varies a lot between calls for the same prompt (146 to 230 cells across in the giraffe trials), so
    # a drawing well coarser than the level is drawn again and the finer one kept, as the game ran two calls a pose.
    want = cols if o.kind == "scene" else rows
    made, drawn = Path(), 0
    for attempt in range(1 + max(0, args.redraws)):
        target = source if attempt == 0 else Path(f"{out.with_suffix('')}-codex-redraw{attempt}.png")
        path = draw_image(prompt, refs, aspect, target, args.tries,
                          shape=o.frame[0] / o.frame[1] if o.kind == "scene" else None)
        size = drawn_size(read_rgb(path), o.kind)
        if size > drawn:
            made, drawn = path, size
        if drawn >= want * REDRAW_BELOW:
            break
        if attempt < args.redraws:
            print(f"pixel-art: Codex drew {size} cells {'across' if o.kind == 'scene' else 'tall'}, well under the "
                  f"{want} of `{level.name}`; drawing once more", file=sys.stderr)
    if made != source:  # the kept drawing is always <out>-codex.png; the other keeps the redraw's name
        swap = made.with_name(made.name + ".swap")
        made.rename(swap)
        source.rename(made)
        swap.rename(source)
    idx, palette, result = trace(read_rgb(source), o, str(source))
    result.prompt = prompt
    return finish(out, idx, palette, result, engine)


def drawn_size(img: P.U8, kind: str) -> int:
    """How fine a drawing is: cells across for a scene, the figure's height in cells for a sprite."""
    grid = P.detect_grid(img)
    if kind == "scene":
        return grid.cols
    keyed, _ = P.background_mask(img)
    cells = P.sample_cells(img, grid, keyed=keyed)
    rows = cells.solid.any(axis=1).nonzero()[0]
    return int(rows[-1] - rows[0] + 1) if rows.size else 0


def cmd_trace(args: argparse.Namespace) -> int:
    o = options(args)
    src = Path(args.image)
    if not src.is_file():
        raise P.PixelArtError(f"{src} does not exist")
    idx, palette, result = trace(read_rgb(src), o, str(src))
    return finish(Path(args.out), idx, palette, result, engine_target(args))


def cmd_levels(args: argparse.Namespace) -> int:
    for lv in LEVELS.values():
        default = " (default)" if lv.name == DEFAULT_LEVEL else ""
        print(f"{lv.describe(args.frame)}, {lv.colors} colours a scene, {lv.sprite_colors} a sprite{default}")
    return 0


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = argparse.ArgumentParser(prog="pixel-art", description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="command", required=True)

    def common(p: argparse.ArgumentParser) -> None:
        p.add_argument("--out", required=True, help="output PNG (also writes <out>-1x.png and <out>.json)")
        p.add_argument("--detail", choices=list(LEVELS), default=DEFAULT_LEVEL,
                       help="cell size on the frame (default hd, HD pixel art); `pixel-art levels` lists them")
        p.add_argument("--kind", choices=KINDS, default="scene",
                       help="scene: a full frame with its own background (default); sprite: one figure on transparency")
        p.add_argument("--frame", type=parse_frame, default=(1080, 1920), help="video size (default 1080x1920)")
        p.add_argument("--cells", type=int, help="scene: cells across (overrides the level's grid); sprite: cells tall")
        p.add_argument("--height", type=int, help="sprite: height on the frame in video pixels")
        p.add_argument("--colors", type=int, help="palette size (default from the detail level)")
        p.add_argument("--palette", help="snap to this palette: a JSON list of hex colours or another shot's .json")
        p.add_argument("--keep-specks", action="store_true", help="sprite: keep small islands (sparks, drops)")
        p.add_argument("--engine", help="video project folder: also write scenes/00-art-<name>.js for Pixel.place")
        p.add_argument("--name", help="the art's name in the engine (letters, digits, - and _)")

    d = sub.add_parser("draw", help="Codex draws, then the drawing is traced")
    d.add_argument("subject", help="what to draw, with the framing: 'a giraffe drinking, side view, low camera'")
    common(d)
    d.add_argument("--parts", help="parts that must read separately: 'head, neck, front legs, waterhole'")
    d.add_argument("--ref", action="append", default=[], help="composition or subject reference image (repeatable)")
    d.add_argument("--match", action="append", default=[],
                   help="an approved frame of the same video to match in design, colours and pixel scale")
    d.add_argument("--tries", type=int, default=2,
                   help="Codex calls for one drawing before giving up, when a call fails (default 2)")
    d.add_argument("--redraws", type=int, default=1,
                   help="extra drawings when Codex draws well coarser than the level; the finest is kept (default 1)")
    d.add_argument("--print-prompt", action="store_true", help="print the image prompt and stop")
    d.set_defaults(func=cmd_draw)

    t = sub.add_parser("trace", help="trace an existing pixel-art image (a -codex.png from an earlier draw)")
    t.add_argument("image")
    common(t)
    t.add_argument("--cell", type=float, help="the drawing's cell size in image pixels, when detection is off")
    t.set_defaults(func=cmd_trace)

    lv = sub.add_parser("levels", help="list the detail levels")
    lv.add_argument("--frame", type=parse_frame, default=(1080, 1920))
    lv.set_defaults(func=cmd_levels)

    args = parser.parse_args(argv)
    try:
        return int(args.func(args))
    except SetupError as err:
        print(f"pixel-art: {err}", file=sys.stderr)
        return 2
    except (DrawError, P.PixelArtError) as err:
        print(f"pixel-art: {err}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
