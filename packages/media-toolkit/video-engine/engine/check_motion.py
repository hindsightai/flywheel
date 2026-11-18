"""Picture checks for a finished video: visual change per half second, still stretches, blank frames, and contact
sheets at phone size.

Usage: python3 engine/check_motion.py <video.mp4> [--sheets DIR] [--timeline build/timeline.json] [--json out.json]
       (needs numpy and pillow: uv run --no-project --with numpy --with pillow python engine/check_motion.py ...)

Measures, with the same definitions as research/channel-study/halfsec.py so results compare with the channel study:
  half-second change  frames 0.5 s apart, grey, 90x160; a step "changes" when more than 1 percent of pixels move by
                      more than 8 percent of full scale, and "changes a lot" above 15 percent of pixels.
  still stretches     at 10 fps, runs of 0.5 s or more where under 0.1 percent of pixels change (an actor waiting).
  blank frames        frames whose grey level spread (standard deviation) is under 4 percent: an empty or flat frame.
Sheets: 0.5 s apart, 216 px wide tiles (a phone held at arm's length), 6 x 5 per sheet, each with its time and, with
--timeline, the words being spoken.

Prints a summary and exits 1 when fewer than 90 percent of half-seconds change, or any blank frame or still stretch of
1 s or more is found.
"""

import argparse
import json
import subprocess
import sys
from pathlib import Path

import numpy as np
import numpy.typing as npt
from PIL import Image, ImageDraw, ImageFont

from schema import Timeline, read_timeline


def frames(video: str, fps: int, w: int, h: int, gray: bool = True) -> npt.NDArray[np.uint8]:
    fmt = 'gray' if gray else 'rgb24'
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', str(video), '-vf', f'fps={fps},scale={w}:{h}:flags=area',
                          '-f', 'rawvideo', '-pix_fmt', fmt, '-'], capture_output=True, check=True).stdout
    ch = 1 if gray else 3
    n = len(raw) // (w * h * ch)
    a = np.frombuffer(raw[:n * w * h * ch], dtype=np.uint8).reshape(n, h, w, ch) if not gray else \
        np.frombuffer(raw[:n * w * h], dtype=np.uint8).reshape(n, h, w)
    return a


def halfsec(video: str) -> npt.NDArray[np.float64]:
    a = frames(video, 2, 90, 160).astype(np.float32) / 255
    px = np.array([(np.abs(a[i] - a[i - 1]) > 0.08).mean() for i in range(1, len(a))])
    return px


def stills(video: str, min_run: float = 0.5) -> tuple[list[tuple[float, float]], list[float]]:
    a = frames(video, 10, 108, 192).astype(np.float32) / 255
    moving = np.array([(np.abs(a[i] - a[i - 1]) > 0.03).mean() > 0.001 for i in range(1, len(a))])
    runs: list[tuple[float, float]] = []
    start: int | None = None
    for i, m in enumerate(list(moving) + [True]):
        if not m and start is None:
            start = i
        elif m and start is not None:
            if (i - start) / 10 >= min_run:
                runs.append((round(start / 10, 1), round(i / 10, 1)))
            start = None
    blank = [round(i / 10, 1) for i, f in enumerate(a) if f.std() < 0.04]
    return runs, blank


def words_at(timeline: Timeline, t0: float, t1: float) -> str:
    return ' '.join(w['w'] for w in timeline['words'] if w['start'] < t1 and w['end'] > t0)


def sheets(video: str, out_dir: Path, timeline: Timeline | None = None, cols: int = 6, rows: int = 5, tw: int = 216,
           th: int = 384) -> list[Path]:
    a = frames(video, 2, tw, th, gray=False)
    out_dir.mkdir(parents=True, exist_ok=True)
    font: ImageFont.FreeTypeFont | ImageFont.ImageFont
    try:
        font = ImageFont.truetype(str(Path(__file__).parent / 'fonts' / 'Fredoka.ttf'), 18)
    except OSError:
        font = ImageFont.load_default()
    per = cols * rows
    paths: list[Path] = []
    for s in range(0, len(a), per):
        sheet = Image.new('RGB', (cols * tw, rows * (th + 46)), (24, 22, 30))
        d = ImageDraw.Draw(sheet)
        for k, f in enumerate(a[s:s + per]):
            i = s + k
            x, y = (k % cols) * tw, (k // cols) * (th + 46)
            sheet.paste(Image.fromarray(f), (x, y))
            t = i * 0.5
            label = f'{t:5.1f}s'
            if timeline:
                label += '  ' + words_at(timeline, t - 0.25, t + 0.25)[:22]
            d.text((x + 6, y + th + 6), label, fill=(240, 240, 240), font=font)
        p = out_dir / f'sheet-{s // per + 1}.jpg'
        sheet.save(p, quality=88)
        paths.append(p)
    return paths


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument('video')
    ap.add_argument('--sheets')
    ap.add_argument('--timeline')
    ap.add_argument('--json')
    a = ap.parse_args()
    video: str = a.video
    px = halfsec(video)
    any_change = float((px > 0.01).mean() * 100)
    big = float((px > 0.15).mean() * 100)
    runs, blank = stills(video)
    longest_big_gap, last = 0.0, 0.0
    for i, v in enumerate(px):
        if v > 0.15:
            longest_big_gap = max(longest_big_gap, (i + 1) * 0.5 - last)
            last = (i + 1) * 0.5
    longest_big_gap = max(longest_big_gap, len(px) * 0.5 - last)
    report = {'halfsec_steps': int(len(px)), 'any_change_pct': round(any_change, 1), 'big_change_pct': round(big, 1),
              'longest_gap_between_big_changes_s': round(longest_big_gap, 1),
              'unchanged_halfsecs': [round((i + 1) * 0.5, 1) for i, v in enumerate(px) if v <= 0.01],
              'still_runs': runs, 'blank_frames': blank}
    print(f"half-seconds with visible change: {report['any_change_pct']}% ({len(px)} steps); big change: "
          f"{report['big_change_pct']}%; longest gap between big changes: {report['longest_gap_between_big_changes_s']} s")
    print(f"unchanged half-seconds at: {report['unchanged_halfsecs'] or 'none'}")
    print(f"still stretches (0.5 s or more): {runs or 'none'}; blank frames: {len(blank)}")
    if a.sheets:
        tl = read_timeline(Path(a.timeline)) if a.timeline else None
        for p in sheets(video, Path(a.sheets), tl):
            print(f'sheet: {p}')
    if a.json:
        Path(a.json).write_text(json.dumps(report, indent=1))
    bad = any_change < 90 or blank or any(e - s >= 1.0 for s, e in runs)
    sys.exit(1 if bad else 0)


if __name__ == '__main__':
    main()
