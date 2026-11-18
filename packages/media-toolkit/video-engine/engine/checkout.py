"""Which engine built a video: its commit and branch, and whether it runs from a copy inside a project folder.

Every build should run the team's shared engine (the media tools on PATH), so each fix reaches every video. A copy of
the engine inside a project folder holds fixes that reach no other video, and fixes to the shared engine do not
reach it.

    python3 engine/checkout.py --warn <project-dir>    build.sh: a loud warning on stderr when this engine is a copy
                                                       inside a project folder

The commit is the git commit of the folder that holds the engine. A copy outside git (the media install copies the
toolkit) reads it from a COMMIT file in the toolkit folder, when there is one. The warning does not stop the build:
an editor can finish a video from a copy. Standard library only.
"""

from __future__ import annotations

import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path

ENGINE = Path(__file__).resolve().parent
ENGINE_ROOT = ENGINE.parent  # video-engine/
TOOLKIT = ENGINE_ROOT.parent  # the folder with video-engine/, qc/, bin/


@dataclass(frozen=True)
class Checkout:
    commit: str | None  # short commit, None when it is not known
    branch: str
    changed: bool  # uncommitted changes in video-engine/
    reason: str  # why the commit is not known, when commit is None

    def describe(self) -> str:
        """The engine_commit build fact: '3d1b023 (main)', with ', local changes' when the engine was edited."""
        if self.commit is None:
            return f'unknown ({self.reason})'
        return f"{self.commit} ({self.branch}{', local changes' if self.changed else ''})"


def git(*args: str) -> str | None:
    try:
        res = subprocess.run(['git', '-C', str(ENGINE), *args], capture_output=True, text=True, timeout=10)
    except (OSError, subprocess.TimeoutExpired):
        return None
    return res.stdout.strip() if res.returncode == 0 else None


def find() -> Checkout:
    top = git('rev-parse', '--show-toplevel')
    if top is None:
        stamp = TOOLKIT / 'COMMIT'
        if stamp.is_file() and stamp.read_text().strip():
            return Checkout(stamp.read_text().strip(), 'installed', False, '')
        return Checkout(None, '', False, f'{ENGINE_ROOT} is not in git and has no COMMIT file')
    commit = git('rev-parse', '--short', 'HEAD')
    if commit is None:
        return Checkout(None, '', False, f'{top} has no commit')
    branch = git('rev-parse', '--abbrev-ref', 'HEAD') or 'unknown'
    changed = bool(git('status', '--porcelain', '--', str(ENGINE_ROOT)))
    return Checkout(commit, 'detached' if branch == 'HEAD' else branch, changed, '')


def project_copy(project: Path | None) -> Path | None:
    """The project folder this engine is a copy inside, or None. A copy sits inside the project being built, or
    inside any folder with a script.py and a scenes.js."""
    if project is not None and ENGINE_ROOT.is_relative_to(project.resolve()):
        return project.resolve()
    for folder in ENGINE_ROOT.parents:
        if (folder / 'script.py').is_file() and (folder / 'scenes.js').is_file():
            return folder
    return None


def warning(project: Path | None) -> str | None:
    inside = project_copy(project)
    if inside is None:
        return None
    bar = '!' * 100
    return (f'{bar}\nWARNING: this engine is a copy inside a project folder ({inside}).\n'
            'Fixes made here reach no other video, and fixes to the shared engine do not reach this build. Build '
            'with the shared\nengine (video-engine/build.sh of the media tools on PATH), and make engine fixes there.\n'
            f'This build records engine_commit: {find().describe()}\n{bar}')


def main(argv: list[str]) -> int:
    if not argv or argv[0] != '--warn' or len(argv) > 2:
        print('usage: python3 engine/checkout.py --warn [<project-dir>]', file=sys.stderr)
        return 2
    message = warning(Path(argv[1]) if len(argv) == 2 else None)
    if message:
        print(message, file=sys.stderr)
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
