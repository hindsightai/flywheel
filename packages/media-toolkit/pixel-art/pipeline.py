"""The trace, cleanup and filter steps of the pixel-art tool, ported from the Heart Sun game's art-trace tools
(`tools/art-trace/trace.ts` and `draft.ts` in that repo).

An image model draws pixel art on a grid it never keeps exactly: cells vary by a pixel or two, edges carry
anti-aliasing and the colours carry noise. These steps turn such a drawing into clean pixel art on an exact grid:

1. `detect_grid`: find the drawing's own cell grid by locking onto its real colour edges.
2. `sample_cells`: one colour per cell, the most common colour of the cell's inner half; report mixed cells.
3. `clean_sprite` (sprites only): key out the magenta background, drop specks, fill pinholes.
4. `build_palette` and `snap`: reduce the cells to a small palette in OKLab (or snap to a given palette).
5. `regrid`: move the traced cells onto the target grid of the chosen detail level; each target cell takes the
   most common colour under it, ties going to the darker colour.
6. `despeckle`: a lone cell that is only a slight shade off all four neighbours takes their colour.
7. `outline` (sprites only): dark cells on the silhouette edge become the darkest palette colour.
8. `render`: enlarge each cell to a whole number of pixels with nearest-neighbour.

numpy and Pillow only (the media install's venv, QC_VENV).
"""

from __future__ import annotations

import base64
import json
import math
from dataclasses import dataclass, field
from typing import Optional, Sequence

import numpy as np
from numpy.typing import NDArray

U8 = NDArray[np.uint8]
F32 = NDArray[np.float32]
I32 = NDArray[np.int32]

# Sharp colour steps smaller than this (sum of channel differences) are noise, not edges (trace.ts EDGE_STEP).
EDGE_STEP = 36
# A cell is mixed when under this share of its solid pixels sit near its chosen colour.
MIXED_NEAR = 0.6
# Above this share of mixed cells the grid is probably off (the game's review threshold).
MIXED_WARN = 0.08
# OKLab lightness under which an edge cell counts as outline ink (trace.ts).
INK_L = 0.26
# A lone cell this close (OKLab distance) to the colour of all four neighbours is noise, not detail.
SPECK_DIST = 0.09
TRANSPARENT = -1
# The cell sizes searched, in drawing pixels. Codex draws pixel art at about 4 to 12 px a cell on its canvas.
MIN_CELL = 3.0
MAX_CELL = 48.0


class PixelArtError(Exception):
    """A step could not run on its input (no grid found, an empty figure, a bad palette)."""


# ---------------------------------------------------------------- colour


def _linear(c: NDArray[np.float32]) -> NDArray[np.float32]:
    s = c / 255.0
    out: NDArray[np.float32] = np.where(s <= 0.04045, s / 12.92, ((s + 0.055) / 1.055) ** 2.4).astype(np.float32)
    return out


def oklab(rgb: NDArray[np.generic]) -> F32:
    """OKLab of sRGB colours, any shape ending in 3."""
    lin = _linear(np.asarray(rgb, dtype=np.float32))
    r, g, b = lin[..., 0], lin[..., 1], lin[..., 2]
    l_ = np.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
    m_ = np.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
    s_ = np.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
    out = np.stack([
        0.2104542553 * l_ + 0.793617785 * m_ - 0.0040720468 * s_,
        1.9779984951 * l_ - 2.428592205 * m_ + 0.4505937099 * s_,
        0.0259040371 * l_ + 0.7827717662 * m_ - 0.808675766 * s_,
    ], axis=-1)
    return out.astype(np.float32)


def hex_rgb(h: str) -> tuple[int, int, int]:
    s = h.strip().lstrip("#")
    if len(s) == 3:
        s = "".join(ch * 2 for ch in s)
    if len(s) != 6:
        raise PixelArtError(f"not a hex colour: {h!r}")
    return int(s[0:2], 16), int(s[2:4], 16), int(s[4:6], 16)


def rgb_hex(c: Sequence[int]) -> str:
    return "#{:02x}{:02x}{:02x}".format(int(c[0]), int(c[1]), int(c[2]))


# ---------------------------------------------------------------- grid detection


@dataclass(frozen=True)
class Grid:
    """Cell boundaries in image pixels along each axis, and how they were found."""

    xs: tuple[float, ...]
    ys: tuple[float, ...]
    cell: float
    fitted: bool
    on_edges: int  # boundaries that sit on a real colour edge

    @property
    def cols(self) -> int:
        return len(self.xs) - 1

    @property
    def rows(self) -> int:
        return len(self.ys) - 1

    def spread(self) -> str:
        def one(cuts: tuple[float, ...]) -> str:
            spans = sorted(b - a for a, b in zip(cuts[1:-2], cuts[2:-1]))
            if not spans:
                return "n/a"
            mean = sum(spans) / len(spans)
            sd = math.sqrt(sum((s - mean) ** 2 for s in spans) / len(spans))
            return f"{spans[0]:.1f}-{spans[-1]:.1f} px (median {spans[len(spans) // 2]:.1f}, sd {sd:.2f})"
        return f"widths {one(self.xs)}, heights {one(self.ys)}"


def edge_counts(img: U8) -> tuple[NDArray[np.float64], NDArray[np.float64]]:
    """For each column line and row line, how many pixels across it step sharply in colour."""
    a = img.astype(np.int16)
    dx = np.abs(np.diff(a, axis=1)).sum(axis=2) > EDGE_STEP  # (H, W-1): step between x-1 and x
    dy = np.abs(np.diff(a, axis=0)).sum(axis=2) > EDGE_STEP  # (H-1, W)
    col = np.zeros(img.shape[1], dtype=np.float64)
    row = np.zeros(img.shape[0], dtype=np.float64)
    col[1:] = dx.sum(axis=0)
    row[1:] = dy.sum(axis=1)
    return col, row


def edge_peaks(counts: NDArray[np.float64], min_cell: float) -> list[int]:
    """Candidate grid lines: local maxima of the edge count, strong enough to be half a cell of real edge and three
    times the count on the quiet lines inside cells (a 30th-percentile line), so colour noise makes no lines."""
    r = max(2, int(min_cell // 3))
    thr = max(min_cell * 0.5, 3.0 * float(np.percentile(counts, 30)))
    n = len(counts)
    out: list[int] = []
    for i in range(1, n):
        c = counts[i]
        if c < thr:
            continue
        lo, hi = max(0, i - r), min(n, i + r + 1)
        window = counts[lo:hi]
        if window.max() > c:
            continue
        # ties go to the first line of a plateau
        if np.any(counts[lo:i] == c):
            continue
        out.append(i)
    return out


def fit_cell_size(gaps: Sequence[float], min_cell: float, max_cell: float) -> float:
    """The cell size that explains the gaps between edges as whole numbers of cells. Half the true size explains
    them as well, so the largest size scoring within 10% of the best wins; least squares then refines it."""
    g = np.asarray(gaps, dtype=np.float64)
    if g.size == 0:
        raise PixelArtError("no colour edges found; is the image pixel art? Give --cell to set the cell size")
    sizes = np.arange(min_cell, max_cell + 1e-9, 0.1)
    ratio = g[None, :] / sizes[:, None]
    n = np.round(ratio)
    score = np.where(n < 1, -1.0, np.exp(-(((ratio - n) / 0.12) ** 2))).sum(axis=1)
    top = score.max()
    s = float(sizes[score >= 0.9 * top].max())
    for _ in range(3):
        k = np.round(g / s)
        ok = (k >= 1) & (np.abs(g / s - k) < 0.3)
        if ok.any():
            s = float((g[ok] * k[ok]).sum() / (k[ok] ** 2).sum())
    return s


def axis_cuts(counts: NDArray[np.float64], peaks: list[int], s: float) -> tuple[list[float], int]:
    """Boundaries along one axis: every real edge is one, gaps between edges split into whole cells, and the canvas
    beyond the outermost edges is stepped out at the fitted size."""
    n = len(counts)
    merged: list[int] = []
    for p in peaks:  # two edges closer than half a cell are one anti-aliased edge: keep the stronger
        if merged and p - merged[-1] < s * 0.5:
            if counts[p] > counts[merged[-1]]:
                merged[-1] = p
        else:
            merged.append(p)
    if not merged:
        merged = [int(round(s))]
    cuts: list[float] = []
    t = merged[0] - s
    while t > s * 0.3:
        cuts.insert(0, t)
        t -= s
    cuts.insert(0, 0.0)
    for i, b in enumerate(merged):
        if i > 0:
            a = merged[i - 1]
            k = max(1, round((b - a) / s))
            cuts.extend(a + (b - a) * m / k for m in range(1, k))
        cuts.append(float(b))
    t = merged[-1] + s
    while t < n - s * 0.3:
        cuts.append(t)
        t += s
    cuts.append(float(n))
    return cuts, len(merged)


def detect_grid(img: U8, *, cell: Optional[float] = None, min_cell: float = MIN_CELL,
                max_cell: float = MAX_CELL) -> Grid:
    """The drawing's cell grid. With `cell` the size is given and only the boundaries are locked to edges."""
    col, row = edge_counts(img)
    px, py = edge_peaks(col, min_cell), edge_peaks(row, min_cell)
    gaps = [b - a for a, b in zip(px, px[1:])] + [b - a for a, b in zip(py, py[1:])]
    size = cell if cell else fit_cell_size(gaps, min_cell, max_cell)
    xs, ex = axis_cuts(col, px, size)
    ys, ey = axis_cuts(row, py, size)
    return Grid(tuple(xs), tuple(ys), size, cell is None, ex + ey)


# ---------------------------------------------------------------- sampling


@dataclass
class Cells:
    """One colour per cell (rgb, or None where the cell is background) and the trace report."""

    rgb: NDArray[np.int32]  # (rows, cols, 3)
    solid: NDArray[np.bool_]  # (rows, cols)
    mixed: int
    report: list[str] = field(default_factory=list)

    @property
    def mixed_share(self) -> float:
        return self.mixed / max(1, int(self.solid.sum()))


def background_mask(img: U8) -> tuple[NDArray[np.bool_], tuple[int, int, int]]:
    """Pixels that are the backdrop (the most common border colour) or a fringe blend of it into the near-black
    outline. Matching the segment between the two, not the hue alone, keeps violets and pinks that share magenta's
    hue (trace.ts)."""
    h, w = img.shape[:2]
    border = np.concatenate([img[[0, 1, h - 2, h - 1], ::3].reshape(-1, 3), img[::3, [0, 1, w - 2, w - 1]].reshape(-1, 3)])
    keys = (border.astype(np.int32) >> 4)
    packed = keys[:, 0] * 256 + keys[:, 1] * 16 + keys[:, 2]
    vals, counts = np.unique(packed, return_counts=True)
    top = int(vals[np.argmax(counts)])
    bg = (top // 256 * 16 + 8, (top // 16) % 16 * 16 + 8, top % 16 * 16 + 8)
    bg_lab = oklab(np.array(bg, dtype=np.float32))
    lab = oklab(img)
    near = ((lab - bg_lab) ** 2).sum(axis=2) < 0.1 ** 2
    ink = np.array([11, 9, 22], dtype=np.float32)
    seg = np.array(bg, dtype=np.float32) - ink
    rel = img.astype(np.float32) - ink
    t = (rel @ seg) / float(seg @ seg)
    off = np.linalg.norm(rel - t[..., None] * seg, axis=2)
    fringe = (t >= 0.35) & (t <= 1.1) & (off < 28)
    return near | fringe, bg


SAMPLES = 4  # sample points per axis inside each cell's inner half


def _inner_points(cuts: tuple[float, ...], limit: int) -> NDArray[np.int64]:
    """(cells, SAMPLES) pixel positions spread over the inner half of each cell along one axis."""
    a = np.asarray(cuts[:-1], dtype=np.float64)[:, None]
    b = np.asarray(cuts[1:], dtype=np.float64)[:, None]
    f = 0.25 + 0.5 * (np.arange(SAMPLES) + 0.5) / SAMPLES
    pos: NDArray[np.int64] = np.clip(np.floor(a + (b - a) * f[None, :]), 0, limit - 1).astype(np.int64)
    return pos


def sample_cells(img: U8, grid: Grid, *, keyed: Optional[NDArray[np.bool_]] = None) -> Cells:
    """Each cell's most common colour over sample points in its inner half (5 bits a channel), averaged within that
    bucket. With `keyed`, a cell whose samples are half or more background is empty."""
    h, w = img.shape[:2]
    rows, cols = grid.rows, grid.cols
    py, px = _inner_points(grid.ys, h), _inner_points(grid.xs, w)
    # (rows, cols, n) sample coordinates, n = SAMPLES * SAMPLES
    yy = np.broadcast_to(py[:, None, :, None], (rows, cols, SAMPLES, SAMPLES)).reshape(rows, cols, -1)
    xx = np.broadcast_to(px[None, :, None, :], (rows, cols, SAMPLES, SAMPLES)).reshape(rows, cols, -1)
    s_rgb = img[yy, xx].astype(np.int32)  # (rows, cols, n, 3)
    q = s_rgb >> 3
    keys = q[..., 0] * 1024 + q[..., 1] * 32 + q[..., 2]
    fg = np.ones(keys.shape, dtype=bool) if keyed is None else ~keyed[yy, xx]
    keys = np.where(fg, keys, -1)
    # the mode of each cell's keys: count equal pairs, background samples never win
    eq = keys[..., :, None] == keys[..., None, :]
    votes = np.where(fg, eq.sum(axis=-1), 0)
    top = np.take_along_axis(keys, np.argmax(votes, axis=-1)[..., None], axis=-1)
    pick = (keys == top) & fg
    rgb = np.round((s_rgb * pick[..., None]).sum(axis=2) / np.maximum(1, pick.sum(axis=2))[..., None]).astype(np.int32)
    n_fg = fg.sum(axis=2)
    solid = n_fg * 2 > keys.shape[2]
    lab = oklab(s_rgb.astype(np.float32))
    c_lab = oklab(rgb.astype(np.float32))
    near = ((((lab - c_lab[:, :, None, :]) ** 2).sum(axis=3) < 0.05 ** 2) & fg).sum(axis=2)
    mixed = int((solid & (near < n_fg * MIXED_NEAR)).sum())
    cells = Cells(rgb, solid, mixed)
    share = cells.mixed_share
    cells.report.append(f"mixed cells {mixed} of {int(solid.sum())} ({share * 100:.1f}%)"
                        + ("  <-- the grid may be off: check the cell widths, retrace with --cell" if share > MIXED_WARN else ""))
    return cells


def clean_sprite(cells: Cells, *, keep_specks: bool = False) -> list[str]:
    """Drops islands of one or two cells apart from the main figure and fills transparent cells walled in on all
    four sides with their most common neighbour (trace.ts cleanup). Changes `cells` in place."""
    rows, cols = cells.solid.shape
    comp = np.full((rows, cols), -1, dtype=np.int32)
    sizes: list[int] = []
    for j in range(rows):
        for i in range(cols):
            if not cells.solid[j, i] or comp[j, i] >= 0:
                continue
            cid = len(sizes)
            stack = [(j, i)]
            comp[j, i] = cid
            n = 0
            while stack:
                b, a = stack.pop()
                n += 1
                for db in (-1, 0, 1):
                    for da in (-1, 0, 1):
                        y, x = b + db, a + da
                        if 0 <= y < rows and 0 <= x < cols and cells.solid[y, x] and comp[y, x] < 0:
                            comp[y, x] = cid
                            stack.append((y, x))
            sizes.append(n)
    if not sizes:
        raise PixelArtError("the figure is empty: every cell keyed out as background")
    main = int(np.argmax(sizes))
    dropped = 0
    if not keep_specks:
        small = np.array([s <= 2 for s in sizes]) & (np.arange(len(sizes)) != main)
        drop = (comp >= 0) & small[np.maximum(comp, 0)]
        dropped = int(drop.sum())
        cells.solid[drop] = False
    filled = 0
    s = cells.solid
    for j in range(1, rows - 1):
        for i in range(1, cols - 1):
            if s[j, i] or not (s[j - 1, i] and s[j + 1, i] and s[j, i - 1] and s[j, i + 1]):
                continue
            nb = [tuple(cells.rgb[y, x]) for y, x in ((j - 1, i), (j + 1, i), (j, i - 1), (j, i + 1))]
            best = max(set(nb), key=nb.count)
            cells.rgb[j, i] = best
            s[j, i] = True
            filled += 1
    return [f"cleanup: {dropped} island cells dropped, {filled} pinholes filled, {len(sizes) - 1} separate islands seen"]


# ---------------------------------------------------------------- palette


@dataclass(frozen=True)
class Palette:
    colors: tuple[tuple[int, int, int], ...]

    def hex(self) -> list[str]:
        return [rgb_hex(c) for c in self.colors]

    def lab(self) -> F32:
        return oklab(np.array(self.colors, dtype=np.float32))

    def lightness_order(self) -> NDArray[np.int64]:
        """Palette indices ranked darkest first."""
        return np.argsort(self.lab()[:, 0], kind="stable")

    @staticmethod
    def parse(value: object) -> "Palette":
        """A list of hex colours, or an object with a "palette" list (a previous output's record)."""
        items = value.get("palette") if isinstance(value, dict) else value
        if not isinstance(items, list) or not items or not all(isinstance(x, str) for x in items):
            raise PixelArtError("a palette is a JSON list of hex colours, or a record with a \"palette\" list")
        return Palette(tuple(hex_rgb(x) for x in items))


def build_palette(cells: Cells, n: int) -> Palette:
    """`n` colours for the traced cells: k-means in OKLab weighted by how many cells use each colour, started from
    the most used colour and then the colours farthest from the chosen ones. Each palette entry is the most used
    real colour of its cluster, so the palette holds colours the drawing has rather than averages."""
    cols = cells.rgb[cells.solid]
    if cols.size == 0:
        raise PixelArtError("no solid cells to build a palette from")
    packed = cols[:, 0] * 65536 + cols[:, 1] * 256 + cols[:, 2]
    vals, weight = np.unique(packed, return_counts=True)
    rgb = np.stack([vals // 65536, (vals // 256) % 256, vals % 256], axis=1)
    lab = oklab(rgb.astype(np.float32)).astype(np.float64)
    w = weight.astype(np.float64)
    n = min(n, len(vals))
    centers = [lab[int(np.argmax(w))]]
    d2 = ((lab - centers[0]) ** 2).sum(axis=1)
    while len(centers) < n:
        nxt = int(np.argmax(d2 * np.sqrt(w)))
        centers.append(lab[nxt])
        d2 = np.minimum(d2, ((lab - lab[nxt]) ** 2).sum(axis=1))
    c = np.array(centers)
    for _ in range(25):
        assign = np.argmin(((lab[:, None, :] - c[None, :, :]) ** 2).sum(axis=2), axis=1)
        moved = c.copy()
        for k in range(n):
            m = assign == k
            if m.any():
                moved[k] = (lab[m] * w[m, None]).sum(axis=0) / w[m].sum()
        if np.allclose(moved, c, atol=1e-5):
            break
        c = moved
    assign = np.argmin(((lab[:, None, :] - c[None, :, :]) ** 2).sum(axis=2), axis=1)
    out: list[tuple[int, int, int]] = []
    for k in range(n):
        m = np.flatnonzero(assign == k)
        if m.size:
            best = m[np.argmax(w[m])]
            out.append((int(rgb[best, 0]), int(rgb[best, 1]), int(rgb[best, 2])))
    return Palette(tuple(dict.fromkeys(out)))


def snap(cells: Cells, palette: Palette) -> I32:
    """Palette index per cell (TRANSPARENT where empty), nearest in OKLab."""
    lab = oklab(cells.rgb.astype(np.float32))
    pal = palette.lab()
    d = ((lab[:, :, None, :] - pal[None, None, :, :]) ** 2).sum(axis=3)
    idx = np.argmin(d, axis=2).astype(np.int32)
    idx[~cells.solid] = TRANSPARENT
    return idx


# ---------------------------------------------------------------- filters


def _components(mask: NDArray[np.bool_]) -> tuple[I32, NDArray[np.int64]]:
    """8-connected components of a mask: a label per cell (-1 outside) and each label's size."""
    rows, cols = mask.shape
    label = np.full((rows, cols), -1, dtype=np.int32)
    sizes: list[int] = []
    for j, i in zip(*np.nonzero(mask)):
        if label[j, i] >= 0:
            continue
        lid = len(sizes)
        stack = [(int(j), int(i))]
        label[j, i] = lid
        n = 0
        while stack:
            b, a = stack.pop()
            n += 1
            for db in (-1, 0, 1):
                for da in (-1, 0, 1):
                    y, x = b + db, a + da
                    if 0 <= y < rows and 0 <= x < cols and mask[y, x] and label[y, x] < 0:
                        label[y, x] = lid
                        stack.append((y, x))
        sizes.append(n)
    return label, np.array(sizes, dtype=np.int64)


# Outline-dark runs at least this many cells long are lines to keep when shrinking; shorter ones are texture.
LINE_CELLS = 3


def regrid(idx: I32, cols: int, rows: int, palette: Palette, samples: int = 4,
           xs: Optional[Sequence[float]] = None, ys: Optional[Sequence[float]] = None) -> I32:
    """Moves a cell grid onto a `cols` x `rows` grid. Each target cell samples `samples` x `samples` points of the
    source and keeps the most common index; ties go to the darker colour, and an opaque colour beats transparency,
    as the game's 2x2 halving did. Shrinking merges cells this way; growing repeats them.

    `xs` and `ys` are the source cells' boundaries in drawing pixels (Grid.xs, Grid.ys); the target grid is laid over
    the same span of the drawing and sampled by position. A drawing's cells are a pixel or so uneven and the tracer
    may split a long flat run into one cell more or less than the artist drew; sampling by position keeps every
    shape where it was drawn. Without them the source cells count as equal.

    When shrinking, a one-cell outline covers only part of each merged cell and a vote breaks it into dots. So the
    outline-dark cells (OKLab lightness under INK_L) that belong to a run of LINE_CELLS or more are then projected:
    the target cell under each one's centre takes its colour. A continuous line stays continuous and one target cell
    wide; lone dark specks of texture are left to the vote."""
    sh, sw = idx.shape
    cx = np.asarray(xs if xs is not None else np.arange(sw + 1), dtype=np.float64)
    cy = np.asarray(ys if ys is not None else np.arange(sh + 1), dtype=np.float64)
    if len(cx) != sw + 1 or len(cy) != sh + 1:
        raise PixelArtError("regrid: the boundaries do not match the cells")

    def cell_at(cuts: NDArray[np.float64], n_target: int) -> NDArray[np.int64]:
        pos = cuts[0] + (np.arange(n_target * samples) + 0.5) * (cuts[-1] - cuts[0]) / (n_target * samples)
        found: NDArray[np.int64] = np.clip(np.searchsorted(cuts, pos, side="right") - 1, 0, len(cuts) - 2)
        return found

    pts = idx[cell_at(cy, rows)][:, cell_at(cx, cols)]
    pts = pts.reshape(rows, samples, cols, samples).transpose(0, 2, 1, 3).reshape(rows * cols, samples * samples)
    n = len(palette.colors)
    slot = np.where(pts == TRANSPARENT, n, pts)  # transparency counts as one more colour
    counts = np.zeros((rows * cols, n + 1), dtype=np.int64)
    np.add.at(counts, (np.repeat(np.arange(rows * cols), samples * samples), slot.ravel()), 1)
    # Rank colours darkest first and transparency last, so a tie picks the darker colour and then any colour.
    rank = np.empty(n + 1, dtype=np.int64)
    rank[palette.lightness_order()] = np.arange(n)
    rank[n] = n
    score = counts * (n + 2) + (n + 1 - rank)[None, :]
    best = np.argmax(score, axis=1)
    out = np.where(best == n, TRANSPARENT, best).astype(np.int32).reshape(rows, cols)
    if sw > cols * 1.25 or sh > rows * 1.25:  # shrinking
        dark_ref = palette.lab()[:, 0] < INK_L
        dark = (idx != TRANSPARENT) & dark_ref[np.maximum(idx, 0)]
        label, sizes = _components(dark)
        if sizes.size == 0:
            return out
        line = dark & (label >= 0) & (sizes[np.maximum(label, 0)] >= LINE_CELLS)
        sy, sx = np.nonzero(line)
        mid_y, mid_x = (cy[sy] + cy[sy + 1]) / 2, (cx[sx] + cx[sx + 1]) / 2
        ty = np.clip(((mid_y - cy[0]) * rows / (cy[-1] - cy[0])).astype(np.int64), 0, rows - 1)
        tx = np.clip(((mid_x - cx[0]) * cols / (cx[-1] - cx[0])).astype(np.int64), 0, cols - 1)
        votes = np.zeros((rows * cols, n), dtype=np.int64)
        np.add.at(votes, (ty * cols + tx, idx[sy, sx]), 1)
        hit = votes.sum(axis=1) > 0
        flat = out.reshape(-1)
        flat[hit] = np.argmax(votes[hit], axis=1)
    return out


def despeckle(idx: I32, palette: Palette, max_dist: float = SPECK_DIST) -> int:
    """A cell whose four neighbours share one colour, when it is only a slight shade off that colour, takes it.
    Bright or dark single cells (an eye glint, a pupil) are far from their neighbours and stay. In place; returns
    the number of cells changed."""
    pal = palette.lab()
    h, w = idx.shape
    if h < 3 or w < 3:
        return 0
    c = idx[1:-1, 1:-1]
    up, down, left, right = idx[:-2, 1:-1], idx[2:, 1:-1], idx[1:-1, :-2], idx[1:-1, 2:]
    same = (up == down) & (up == left) & (up == right) & (up != c) & (up != TRANSPARENT) & (c != TRANSPARENT)
    safe_c, safe_n = np.where(same, c, 0), np.where(same, up, 0)
    dist = np.sqrt(((pal[safe_c] - pal[safe_n]) ** 2).sum(axis=2))
    change = same & (dist < max_dist)
    c[change] = up[change]
    return int(change.sum())


def outline(idx: I32, palette: Palette) -> int:
    """Dark cells on the silhouette's edge (next to transparency or the canvas edge) become the darkest palette
    colour, so the figure keeps one unbroken ink line (trace.ts forces them to ink.1). In place; returns the count."""
    pal = palette.lab()
    ink = int(palette.lightness_order()[0])
    solid = idx != TRANSPARENT
    pad = np.pad(solid, 1, constant_values=False)
    edge = solid & ~(pad[:-2, 1:-1] & pad[2:, 1:-1] & pad[1:-1, :-2] & pad[1:-1, 2:])
    dark = np.zeros_like(solid)
    dark[solid] = pal[idx[solid], 0] < INK_L
    change = edge & dark & (idx != ink)
    idx[change] = ink
    return int(change.sum())


def figure_box(idx: I32) -> tuple[slice, slice]:
    """The rows and columns that hold the figure (every non-transparent cell)."""
    solid = idx != TRANSPARENT
    if not solid.any():
        raise PixelArtError("the figure is empty")
    ys, xs = np.flatnonzero(solid.any(axis=1)), np.flatnonzero(solid.any(axis=0))
    return slice(int(ys[0]), int(ys[-1]) + 1), slice(int(xs[0]), int(xs[-1]) + 1)


# ---------------------------------------------------------------- output


def to_rgba(idx: I32, palette: Palette) -> U8:
    """One pixel per cell, RGBA, transparent where empty."""
    pal = np.array(palette.colors + ((0, 0, 0),), dtype=np.uint8)
    slot = np.where(idx == TRANSPARENT, len(palette.colors), idx)
    rgb = pal[slot]
    alpha = np.where(idx == TRANSPARENT, 0, 255).astype(np.uint8)[..., None]
    out: U8 = np.concatenate([rgb, alpha], axis=2)
    return out


def enlarge(rgba: U8, scale: int) -> U8:
    """Nearest-neighbour enlargement by a whole number."""
    out: U8 = np.repeat(np.repeat(rgba, scale, axis=0), scale, axis=1)
    return out


def engine_script(name: str, idx: I32, palette: Palette, cell: int) -> str:
    """A scene script for the video engine: `Pixel.define(name, ...)` with the cells as base64 palette indices
    (255 for transparent). Read synchronously in the page, so it never taints a canvas or waits on a load."""
    if not name.replace("-", "_").isidentifier():
        raise PixelArtError(f"art name {name!r}: use letters, digits, - and _")
    data = np.where(idx == TRANSPARENT, 255, idx).astype(np.uint8)
    payload = {"cols": int(idx.shape[1]), "rows": int(idx.shape[0]), "cell": cell, "palette": palette.hex(),
               "data": base64.b64encode(data.tobytes()).decode("ascii")}
    return ("// Written by `pixel-art`; regenerate it rather than editing. Draw it with Pixel.place(ctx, "
            f"'{name}', x, y) or read Pixel.art('{name}').\n'use strict';\nPixel.define({json.dumps(name)}, "
            f"{json.dumps(payload)});\n")
