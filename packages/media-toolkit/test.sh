#!/bin/sh
# Run every tool's own tests: the video engine, qc, pixel-art, clip, export, project-backup and imagegen.
#
#   ./test.sh                 all of them
#   ./test.sh qc clip         only these
#
# Each tool prints its pass count and every skipped test with the reason. A test skips when a dependency is not on
# this machine (node with Playwright and its Chromium, numpy, Pillow, svgelements, the faster-whisper model). The
# media install (`hindsight-os media install`) has all of them; set QC_VENV and NODE_PATH to use its venv and its
# Playwright. Exit status 0 when every test that ran passed.
set -eu
here="$(cd "$(dirname "$0")" && pwd)"
if [ $# -eq 0 ]; then set -- --all; fi
exec python3 "$here/bin/tools-test" "$@"
