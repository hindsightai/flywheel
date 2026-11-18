#!/usr/bin/env python3
"""Scan a finished cut for single-frame flicker.

The failure this catches: a segment whose first frame shows the bare background
plate because the trimmed clip's timestamps started after the plate's, so the
overlay had nothing to draw yet. On screen it is a one-frame flash at a cut,
easy to miss when scrubbing and very obvious to a viewer.

It reports any frame whose average luma differs from BOTH neighbours in the same
direction by more than the threshold, which is what a one-frame flash looks like
and what a normal cut or fade does not.

    python3 engine/check_flicker.py out/video.mp4 [--threshold 1.2]

Exit code 1 if any outlier is found, so it can gate a build.
"""

import argparse
import re
import subprocess
import sys


def luma_series(path: str) -> tuple[list[float], list[float]]:
    p = subprocess.run(
        ['ffmpeg', '-v', 'error', '-i', path, '-vf',
         'signalstats,metadata=print:key=lavfi.signalstats.YAVG:file=-',
         '-f', 'null', '-'],
        capture_output=True, text=True)
    times: list[float] = []
    vals: list[float] = []
    t: float | None = None
    for line in p.stdout.splitlines():
        m = re.search(r'pts_time:([0-9.]+)', line)
        if m:
            t = float(m.group(1))
        m = re.search(r'YAVG=([0-9.]+)', line)
        if m and t is not None:
            times.append(t)
            vals.append(float(m.group(1)))
    return times, vals


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument('video')
    ap.add_argument('--threshold', type=float, default=1.2,
                    help='luma delta from both neighbours that counts as a flash')
    a = ap.parse_args()
    threshold: float = a.threshold

    times, vals = luma_series(a.video)
    if not vals:
        print('no frames read; is this a video?')
        return 2

    bad: list[tuple[float, float, float, float]] = []
    for i in range(1, len(vals) - 1):
        d1, d2 = vals[i] - vals[i - 1], vals[i] - vals[i + 1]
        if abs(d1) > threshold and abs(d2) > threshold and d1 * d2 > 0:
            bad.append((times[i], vals[i - 1], vals[i], vals[i + 1]))

    print(f'{len(vals)} frames scanned, {len(bad)} single-frame outliers')
    for t, a0, a1, a2 in bad[:40]:
        print(f'  t={t:.2f}s   {a0:.2f} -> {a1:.2f} -> {a2:.2f}')
    if bad:
        print('\nA constant outlier value across several cuts usually means the bare '
              'plate is showing. Add setpts=PTS-STARTPTS to the trimmed clip.')
    return 1 if bad else 0


if __name__ == '__main__':
    sys.exit(main())
