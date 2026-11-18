"""Where the sound-effect library lives. Audio stays out of git.

The library folder holds synth/ (made by synth.py), downloads/kenney/<pack>/*.ogg (CC0 packs, see SOURCES.md there)
and index.json (made by index.py). $SFX_LIBRARY names it. Without it the engine uses /opt/sfx-library (where the
media runner mounts the server's /DATA/AppData/sfx-library read-only), then research/sfx in a repo checkout (the dev
Mac's prototype library).
"""
import os
from pathlib import Path

RUNNER_LIBRARY = Path('/opt/sfx-library')


def library_root() -> Path:
    env = os.environ.get('SFX_LIBRARY')
    if env:
        return Path(env).expanduser().resolve()
    if (RUNNER_LIBRARY / 'index.json').exists():
        return RUNNER_LIBRARY
    here = Path(__file__).resolve().parents
    if len(here) > 4 and (here[4] / 'research' / 'sfx' / 'index.json').exists():
        return here[4] / 'research' / 'sfx'
    raise SystemExit('no sound-effect library: set SFX_LIBRARY to a folder with index.json (README, Sound-effect '
                     'library), or turn effects off with SFX = {"off": True} in script.py')
