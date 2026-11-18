"""Puts the video engine's folder on sys.path, so clip imports the engine's own modules (formats, finish, voice,
phrases, schema). Import it before them."""

import sys
from pathlib import Path

ENGINE = Path(__file__).resolve().parent.parent / 'video-engine' / 'engine'
if str(ENGINE) not in sys.path:
    sys.path.append(str(ENGINE))
