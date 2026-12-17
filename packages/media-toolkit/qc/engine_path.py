"""Puts the video engine's folder on sys.path, so the checks read the same formats.json and aspects.json as the
engine (video-engine/engine). Import it before `formats` or `schema`."""

import sys
from pathlib import Path

ENGINE = Path(__file__).resolve().parent.parent / 'video-engine' / 'engine'
if str(ENGINE) not in sys.path:
    sys.path.append(str(ENGINE))
