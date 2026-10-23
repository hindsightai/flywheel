#!/bin/sh
# Builds the hindsight-browser image from docker/browser. Run from anywhere; the tag follows HOS_BROWSER_IMAGE so
# the same name reaches compose and the control plane's configuration.
set -eu
cd "$(dirname "$0")/.."
exec docker build -t "${HOS_BROWSER_IMAGE:-hindsight-browser:dev}" docker/browser
