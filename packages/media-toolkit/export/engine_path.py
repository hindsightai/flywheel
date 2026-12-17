"""Puts the video engine's folder on sys.path, so export imports the engine's own modules (formats, schema,
ad_breaks). Import it before them."""

import sys
from pathlib import Path

ENGINE = Path(__file__).resolve().parent.parent / 'video-engine' / 'engine'
if str(ENGINE) not in sys.path:
    sys.path.append(str(ENGINE))
