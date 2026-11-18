"""Vector hygiene checks for one SVG file: the defects a reviewer misses at 1x.

Each finding has a kind, a message, and the region (x, y, w, h in SVG user units) to inspect with
`qc zoom --region`. Findings are prompts to look, not verdicts: a deliberate gap or a stem that leaves
the leaf is fine once a person has looked at it at 3x.
"""

from __future__ import annotations

import math
import re
import shutil
import subprocess
from dataclasses import dataclass
from pathlib import Path
from typing import Iterator, Optional

import numpy as np
import svgelements as se

# Names and words that mark construction aids rather than artwork.
GUIDE_NAME = re.compile(r"guide|safe[-_ ]?area|safe[-_ ]?zone|bleed|crop|keyline|helper|debug|construction|"
                        r"placeholder|todo|artboard|margin", re.I)
GUIDE_TEXT = re.compile(r"safe area|safe zone|guide|remove|todo|placeholder|lorem ipsum|dashed box|for export|"
                        r"\b\d{2,4}\s*[x×]\s*\d{2,4}\b", re.I)
GUIDE_COMMENT = re.compile(r"\b(remove|delete|guide|todo|fixme|temporary|temp)\b", re.I)
GUIDE_COLORS = {"#ff00ff", "#00ffff", "#0000ff"}
SAMPLE_STEP = 1.0  # user units between sampled points on a curve


@dataclass(frozen=True)
class Finding:
    kind: str
    message: str
    region: tuple[float, float, float, float]

    def line(self) -> str:
        x, y, w, h = self.region
        return f"{self.kind}: {self.message} [region {x:.0f},{y:.0f},{w:.0f},{h:.0f}]"


@dataclass
class Stroke:
    """One subpath of one element, flattened to points."""
    element: int
    label: str
    points: np.ndarray  # (n, 2)
    closed: bool
    stroke_width: float  # 0 when not stroked
    filled: bool


def region_around(x: float, y: float, pad: float) -> tuple[float, float, float, float]:
    return (x - pad, y - pad, 2 * pad, 2 * pad)


def label_of(e: se.SVGElement, index: int) -> str:
    ident = e.values.get("id")
    tag = type(e).__name__.lower()
    return f"{tag}#{ident}" if ident else f"{tag} {index}"


def color_hex(color: Optional[se.Color]) -> Optional[str]:
    if color is None or color.value is None or color.alpha == 0:
        return None
    return color.hex[:7].lower()


def flatten(subpath: se.Path) -> tuple[np.ndarray, bool]:
    points: list[tuple[float, float]] = []
    closed = False
    for seg in subpath:
        if isinstance(seg, se.Move):
            points.append((seg.end.x, seg.end.y))
            continue
        if isinstance(seg, se.Close):
            closed = True
            if seg.end is not None:
                points.append((seg.end.x, seg.end.y))
            continue
        length = seg.length(error=1e-3) if not isinstance(seg, se.Line) else abs(seg.end - seg.start)
        steps = max(1, int(math.ceil(length / SAMPLE_STEP)))
        for i in range(1, steps + 1):
            p = seg.point(i / steps)
            points.append((p.x, p.y))
    arr = np.array(points, dtype=float) if points else np.zeros((0, 2))
    if not closed and len(arr) > 2 and np.hypot(*(arr[0] - arr[-1])) < 1e-6:
        closed = True
    return arr, closed


def inside(poly: np.ndarray, pts: np.ndarray) -> np.ndarray:
    """Even-odd point-in-polygon for many points."""
    x, y = pts[:, 0][:, None], pts[:, 1][:, None]
    x1, y1 = poly[:, 0][None, :], poly[:, 1][None, :]
    x2, y2 = np.roll(poly[:, 0], -1)[None, :], np.roll(poly[:, 1], -1)[None, :]
    with np.errstate(divide="ignore", invalid="ignore"):
        crosses = ((y1 > y) != (y2 > y)) & (x < (x2 - x1) * (y - y1) / (y2 - y1) + x1)
    return np.asarray(crosses.sum(axis=1) % 2 == 1)


def nearest(points: np.ndarray, p: np.ndarray) -> float:
    if len(points) == 0:
        return math.inf
    return float(np.min(np.hypot(points[:, 0] - p[0], points[:, 1] - p[1])))


def is_hidden(e: se.SVGElement) -> bool:
    v = e.values
    if str(v.get("display", "")).strip() == "none" or str(v.get("visibility", "")).strip() in ("hidden", "collapse"):
        return True
    try:
        return float(v.get("opacity", 1)) == 0
    except ValueError:
        return False


def elements(svg: se.SVG) -> Iterator[se.SVGElement]:
    for e in svg.elements():
        if isinstance(e, (se.Shape, se.Text, se.Image)):
            yield e


GENERIC_FAMILIES = {"sans-serif", "serif", "monospace", "cursive", "fantasy", "system-ui"}


def font_substitute(family: str) -> Optional[str]:
    """The face fontconfig renders for a CSS font-family list, when it is not one the list names."""
    names = [n.strip().strip("'\"") for n in family.split(",")]
    real = [n for n in names if n and n.lower() not in GENERIC_FAMILIES]
    if not real or not shutil.which("fc-match"):
        return None
    got = subprocess.run(["fc-match", "-f", "%{family[0]}", real[0]], capture_output=True, text=True).stdout.strip()
    return None if not got or got.lower() in {n.lower() for n in real} else got


def lint(path: Path) -> list[Finding]:
    text = path.read_text(errors="replace")
    svg = se.SVG.parse(str(path), reify=True)
    vb = svg.viewbox
    canvas = (vb.x, vb.y, vb.width, vb.height) if vb is not None else (0.0, 0.0, float(svg.width), float(svg.height))
    cx, cy, cw, ch = canvas
    findings: list[Finding] = []
    whole = canvas

    for comment in re.findall(r"<!--(.*?)-->", text, re.S):
        if GUIDE_COMMENT.search(comment):
            findings.append(Finding("guide", f"comment mentions a guide or export step: \"{comment.strip()[:80]}\"; "
                                             "check the element after it is not a guide left in the file", whole))

    strokes: list[Stroke] = []
    widths: dict[float, int] = {}
    seen_d: dict[str, str] = {}
    fonts: set[str] = set()
    for index, e in enumerate(elements(svg)):
        label = label_of(e, index)
        names = " ".join(str(e.values.get(k, "")) for k in ("id", "class", "inkscape:label", "data-name"))
        if isinstance(e, se.Image):
            box = (float(e.x or 0), float(e.y or 0), float(e.width or 0), float(e.height or 0))
            findings.append(Finding("raster", f"{label} embeds a raster or linked image; a traced draft or "
                                              "reference must not ship inside the vector file", box))
            continue
        if isinstance(e, se.Text):
            content = (e.text or "").strip()
            family = str(e.values.get("font-family") or e.font_family or "")
            if family:
                fonts.add(family)
            at = (e.x or 0.0, e.y or 0.0)
            if GUIDE_TEXT.search(content) or GUIDE_NAME.search(names):
                findings.append(Finding("guide", f"text \"{content[:60]}\" reads like a guide or note; delete it "
                                                 "unless viewers are meant to read it",
                                        (at[0] - 10, at[1] - 40, 600, 60)))
            if is_hidden(e):
                findings.append(Finding("hidden", f"hidden text \"{content[:40]}\" left in the file",
                                        (at[0] - 10, at[1] - 40, 600, 60)))
            continue
        shape = se.Path(e)
        if len(shape) == 0:
            continue
        box = shape.bbox()
        if box is None:
            continue
        x0, y0, x1, y1 = box
        region = (x0, y0, max(x1 - x0, 1.0), max(y1 - y0, 1.0))
        stroke_color, fill_color = color_hex(e.stroke), color_hex(e.fill)
        width = float(e.implicit_stroke_width or 0) if stroke_color else 0.0
        if is_hidden(e) or (stroke_color is None and fill_color is None):
            findings.append(Finding("hidden", f"{label} is invisible (hidden, opacity 0, or no fill and no stroke)",
                                    region))
            continue
        dashed = str(e.values.get("stroke-dasharray", "none")).strip() not in ("none", "")
        if GUIDE_NAME.search(names) or (stroke_color in GUIDE_COLORS) or (dashed and fill_color is None
                                                                          and isinstance(e, se.Rect)):
            why = "named like a guide" if GUIDE_NAME.search(names) else (
                "a guide colour" if stroke_color in GUIDE_COLORS else "a dashed, unfilled rectangle")
            findings.append(Finding("guide", f"{label} looks like a guide ({why})", region))
        if x1 < cx or y1 < cy or x0 > cx + cw or y0 > cy + ch:
            findings.append(Finding("off-canvas", f"{label} lies entirely outside the canvas", region))
        d = shape.d()
        if d in seen_d:
            findings.append(Finding("duplicate", f"{label} repeats the geometry of {seen_d[d]} (stacked copy)", region))
        else:
            seen_d[d] = label
        if width:
            key = round(width, 2)
            widths[key] = widths.get(key, 0) + 1
        for sub in shape.as_subpaths():
            pts, closed = flatten(se.Path(sub))
            if len(pts) < 2:
                continue
            strokes.append(Stroke(index, label, pts, closed, width, fill_color is not None))

    findings += joins(strokes, math.hypot(cw, ch))
    if len(widths) > 4:
        listed = ", ".join(f"{w:g} ({n})" for w, n in sorted(widths.items()))
        findings.append(Finding("strokes", f"{len(widths)} different stroke widths: {listed}; a set of 2 or 3 "
                                           "reads as one drawing", whole))
    for family in sorted(fonts):
        substitute = font_substitute(family)
        if substitute:
            findings.append(Finding("font", f"font-family {family} is not installed; text renders in {substitute}. "
                                            "Name an installed face or convert the text to outlines", whole))
    return findings


def joins(strokes: list[Stroke], diagonal: float) -> list[Finding]:
    """Open stroke ends that stop just short of another stroke, and stroke ends that poke just out of a filled
    shape they otherwise sit inside. Ends of one element against one other element are reported together."""
    groups: dict[tuple[str, str, str], list[tuple[float, np.ndarray, float]]] = {}
    fills = [s for s in strokes if s.filled and s.closed and len(s.points) > 2]
    lines = [s for s in strokes if s.stroke_width > 0]
    for s in lines:
        if s.closed:
            continue
        w = s.stroke_width
        for p in (s.points[0], s.points[-1]):
            if covered(s, p, fills):
                continue
            # Near miss: the visible ends of two strokes do not meet, and the gap is small enough to read as an
            # attempt to join (veins that stop short of the midrib, a corner left open).
            best, best_label = math.inf, ""
            for other in lines:
                if other is s:
                    continue
                gap = nearest(other.points, p) - w / 2 - other.stroke_width / 2
                if gap < best:
                    best, best_label = gap, other.label
            # A gap wider than about 3 percent of the canvas diagonal reads as deliberate spacing.
            # Overrun: the stroke crosses another stroke near its end and leaves a short stub past it (a vein
            # drawn through the midrib instead of ending on it). The stub's end is not also a gap.
            stub = overrun(s, p, lines)
            if stub is not None:
                groups.setdefault(("overrun", s.label, stub[1]), []).append((stub[0], p, w))
            elif 0.35 < best <= max(min(2.5 * w, 0.03 * diagonal), 4.0):
                groups.setdefault(("gap", s.label, best_label), []).append((best, p, w))
            # Overshoot: the stroke runs inside a filled shape but its end pokes out past the edge.
            for f in fills:
                if f.element == s.element:
                    continue
                if inside(f.points, s.points).mean() < 0.8 or inside(f.points, p[None, :])[0]:
                    continue
                past = nearest(f.points, p)
                if 0.5 < past <= max(4 * w, 8.0):
                    groups.setdefault(("overshoot", s.label, f.label), []).append((past, p, w))
                    break
    out = []
    for (kind, label, target), hits in groups.items():
        sizes = [h[0] for h in hits]
        pts = np.array([h[1] for h in hits])
        pad = max(6 * hits[0][2], 24)
        x0, y0 = pts.min(axis=0) - pad
        x1, y1 = pts.max(axis=0) + pad
        low, high = min(sizes), max(sizes)
        span = f"{low:.1f}" if high - low < 0.05 else f"{low:.1f} to {high:.1f}"
        ends, verb = ("a stroke end", "s") if len(hits) == 1 else (f"{len(hits)} stroke ends", "")
        where = " ".join(f"({p[0]:.0f},{p[1]:.0f})" for p in pts[:8])
        if kind == "gap":
            message = (f"{ends} of {label} stop{verb} {span} units short of {target} (stroke {hits[0][2]:g}) "
                       f"at {where}; "
                       "join or move clearly apart")
        elif kind == "overrun":
            message = (f"{ends} of {label} cross{'es' if verb else ''} {target} and stick{verb} out {span} units "
                       f"past it at {where}; end on it or clearly beyond it")
        else:
            message = (f"{ends} of {label} poke{verb} {span} units out of {target} at {where}; end on the edge or "
                       "clearly beyond it")
        out.append(Finding(kind, message, (float(x0), float(y0), float(x1 - x0), float(y1 - y0))))
    return out


def covered(s: Stroke, end: np.ndarray, fills: list[Stroke]) -> bool:
    """True when a filled shape drawn on top hides the stroke end, cap included (a pin disk over a joint)."""
    for f in fills:
        if f.element > s.element and inside(f.points, end[None, :])[0] \
                and nearest(f.points, end) >= s.stroke_width / 2:
            return True
    return False


def overrun(s: Stroke, end: np.ndarray, lines: list[Stroke]) -> Optional[tuple[float, str]]:
    """Length of the stub between a stroke end and the far edge of a stroke it crosses just before ending."""
    w = s.stroke_width
    pts = s.points if np.array_equal(end, s.points[0]) else s.points[::-1]
    reach = max(4 * w, 8.0)
    steps = np.hypot(*np.diff(pts, axis=0).T)
    walked = np.concatenate([[0.0], np.cumsum(steps)])
    near_end = pts[walked <= reach]
    for other in lines:
        if other is s or len(other.points) == 0:
            continue
        band = other.stroke_width / 2 + 0.5
        d = np.min(np.hypot(near_end[:, None, 0] - other.points[None, :, 0],
                            near_end[:, None, 1] - other.points[None, :, 1]), axis=1)
        if d[0] <= band:
            continue  # the end itself sits on the other stroke
        hit = np.nonzero(d <= band)[0]
        if len(hit) == 0:
            continue
        k = int(hit[0])
        # Only a crossing counts: the stroke must also continue past the other one on the far side.
        beyond = pts[(walked > walked[k]) & (walked <= walked[k] + other.stroke_width + 2 * w)]
        if len(beyond) == 0:
            continue
        far = np.min(np.hypot(beyond[:, None, 0] - other.points[None, :, 0],
                              beyond[:, None, 1] - other.points[None, :, 1]), axis=1)
        if np.max(far) <= band:
            continue
        stub = float(walked[k]) + w / 2
        if stub > 0.5:
            return stub, other.label
    return None


def dedupe(findings: list[Finding]) -> list[Finding]:
    seen: set[tuple[str, int, int]] = set()
    out = []
    for f in findings:
        key = (f.kind, int(f.region[0] // 4), int(f.region[1] // 4))
        if key not in seen:
            seen.add(key)
            out.append(f)
    return out
