"""Tiny synthetic media for clip's tests, made with ffmpeg."""

import json
import subprocess
from pathlib import Path

from transcript import Word


def ff(*args: str) -> None:
    subprocess.run(['ffmpeg', '-v', 'error', '-y', *args], check=True)


def make_source(path: Path, seconds: float = 30, picture: str = 'testsrc2', loud_after: float | None = None,
                size: str = '640x360') -> Path:
    """A video with speech-like sound (a tone that comes and goes). The sound is 12 dB louder after loud_after seconds
    when that is given, so a test can tell which part of the source a clip came from. picture: 'testsrc2', 'black', or
    'bars' (black with white bars at the left and right edges)."""
    if picture == 'testsrc2':
        video = f'testsrc2=s={size}:r=25:d={seconds}'
    else:
        video = f'color=c=black:s={size}:r=25:d={seconds}'
        if picture == 'bars':
            w, h = (int(v) for v in size.split('x'))
            video += (f',drawbox=x=0:y=0:w={w // 16}:h={h}:color=white:t=fill,'
                      f'drawbox=x={w - w // 16}:y=0:w={w // 16}:h={h}:color=white:t=fill')
    level = f"if(lt(t,{loud_after}),0.02,0.08)" if loud_after is not None else '0.05'
    ff('-f', 'lavfi', '-i', video, '-f', 'lavfi', '-i', f'sine=f=300:d={seconds}:sample_rate=48000', '-af',
       f"tremolo=f=4:d=0.7,volume='{level}':eval=frame", '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
       '-c:a', 'aac', '-shortest', str(path))
    return path


def make_words(seconds: float, step: float = 0.5) -> tuple[Word, ...]:
    """A word every step seconds, 0.4 of them long, a sentence end every eight words."""
    count = int(seconds / step) - 1
    return tuple(Word(f'word{i}.' if i % 8 == 7 else f'word{i}', round(i * step, 3), round(i * step + 0.4, 3))
                 for i in range(count))


def stream_info(path: Path) -> dict[str, object]:
    out = subprocess.run(['ffprobe', '-v', 'error', '-show_streams', '-show_format', '-of', 'json', str(path)],
                         capture_output=True, text=True, check=True).stdout
    info: dict[str, object] = json.loads(out)
    return info


def gray_pixels(path: Path, at: float, x: int, y: int, w: int, h: int) -> bytes:
    """The luma of a w x h region of the frame at time `at`."""
    return subprocess.run(['ffmpeg', '-v', 'error', '-ss', f'{at:.3f}', '-i', str(path), '-frames:v', '1', '-vf',
                           f'crop={w}:{h}:{x}:{y},format=gray', '-f', 'rawvideo', '-'],
                          capture_output=True, check=True).stdout


def mean_volume(path: Path, start: float, length: float) -> float:
    """Mean volume (dB) of a stretch of the file's audio."""
    err = subprocess.run(['ffmpeg', '-nostats', '-ss', f'{start:.3f}', '-t', f'{length:.3f}', '-i', str(path), '-vn',
                          '-af', 'volumedetect', '-f', 'null', '-'], capture_output=True, text=True).stderr
    line = next(ln for ln in err.splitlines() if 'mean_volume' in ln)
    return float(line.split('mean_volume:')[1].split('dB')[0])
