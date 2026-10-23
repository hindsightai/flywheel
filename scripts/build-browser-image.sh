#!/bin/sh
# Builds the hindsight-browser image from docker/browser. Run from anywhere; the tag follows HOS_BROWSER_IMAGE so
# the same name reaches compose and the control plane's configuration.
#
#   scripts/build-browser-image.sh        the bare image (page view), HOS_BROWSER_IMAGE or hindsight-browser:dev
#   scripts/build-browser-image.sh full   the full image (D8), HOS_BROWSER_IMAGE_FULL or hindsight-browser:full-dev
set -eu
cd "$(dirname "$0")/.."
case "${1:-bare}" in
  bare) exec docker build --target bare -t "${HOS_BROWSER_IMAGE:-hindsight-browser:dev}" docker/browser ;;
  full) exec docker build --target full -t "${HOS_BROWSER_IMAGE_FULL:-hindsight-browser:full-dev}" docker/browser ;;
  *) echo "usage: $0 [bare|full]" >&2; exit 2 ;;
esac
