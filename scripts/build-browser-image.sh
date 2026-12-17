#!/bin/sh
# Builds the flywheel-browser image from docker/browser. Run from anywhere; the tag follows FLYWHEEL_BROWSER_IMAGE so
# the same name reaches compose and the control plane's configuration.
#
#   scripts/build-browser-image.sh        the bare image (page view), FLYWHEEL_BROWSER_IMAGE or flywheel-browser:dev
#   scripts/build-browser-image.sh full   the full image (D8), FLYWHEEL_BROWSER_IMAGE_FULL or flywheel-browser:full-dev
set -eu
cd "$(dirname "$0")/.."
case "${1:-bare}" in
  bare) exec docker build --target bare -t "${FLYWHEEL_BROWSER_IMAGE:-flywheel-browser:dev}" docker/browser ;;
  full) exec docker build --target full -t "${FLYWHEEL_BROWSER_IMAGE_FULL:-flywheel-browser:full-dev}" docker/browser ;;
  *) echo "usage: $0 [bare|full]" >&2; exit 2 ;;
esac
