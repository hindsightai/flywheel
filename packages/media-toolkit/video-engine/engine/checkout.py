"""Which engine built a video: the media-network-tools checkout, its branch and commit, or a copy that is not one.

Every build should run from a git checkout of media-network-tools (the runner's shared clone, or a worktree from
tools-edit), so each fix reaches every video and every build records the commit it ran. Engine copies outside git
held features that never reached main and recorded `engine_commit: unknown`.

    python3 engine/checkout.py --warn     build.sh: a loud warning on stderr when this engine is not a checkout

The warning does not stop the build yet: editors finish in-flight projects from their copies. Standard library only.
"""

from __future__ import annotations

import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path

ENGINE = Path(__file__).resolve().parent
REPO_NAME = 'media-network-tools'


@dataclass(frozen=True)
class Checkout:
    commit: str | None  # short commit, None outside a checkout of media-network-tools
    branch: str
    changed: bool  # uncommitted changes in video-engine/
    reason: str  # why it is not a checkout, when commit is None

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
        return Checkout(None, '', False, f'{ENGINE.parent} is not a git checkout')
    origin = git('remote', 'get-url', 'origin') or ''
    if REPO_NAME not in origin and Path(top).name != REPO_NAME:
        return Checkout(None, '', False, f'{top} is a git checkout of {origin or "an unknown repository"}, '
                                         f'not {REPO_NAME}')
    commit = git('rev-parse', '--short', 'HEAD')
    if commit is None:
        return Checkout(None, '', False, f'{top} has no commit')
    branch = git('rev-parse', '--abbrev-ref', 'HEAD') or 'unknown'
    changed = bool(git('status', '--porcelain', '--', str(ENGINE.parent)))
    return Checkout(commit, 'detached' if branch == 'HEAD' else branch, changed, '')


def warning(c: Checkout) -> str | None:
    if c.commit is not None:
        return None
    bar = '!' * 100
    return (f'{bar}\nWARNING: this engine is not a git checkout of {REPO_NAME}: {c.reason}.\n'
            f'Fixes made here reach no other video, and fixes on main do not reach this build. Build from the shared '
            f'checkout\n(/home/node/business-tools/video-engine/build.sh), or change the engine in a worktree from '
            f'tools-edit and push it.\nThis build records engine_commit: {c.describe()}\n{bar}')


def main(argv: list[str]) -> int:
    if argv != ['--warn']:
        print('usage: python3 engine/checkout.py --warn', file=sys.stderr)
        return 2
    message = warning(find())
    if message:
        print(message, file=sys.stderr)
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
