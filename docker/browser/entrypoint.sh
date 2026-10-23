#!/bin/sh
# Starts the relay as the container's main process. HOS_RELAY_TOKEN must be in the environment; the relay refuses
# to start without it and never prints it.
set -eu

# HOS_BROWSER_MODE=full (Task 7) starts a virtual display and a window-managed Chromium before the relay, so the
# desktop can be watched as well as the page. Nothing here yet; the bare image is page view only.
# if [ "${HOS_BROWSER_MODE:-page}" = "full" ]; then
#   Xvfb :99 -screen 0 1280x720x24 &
#   export DISPLAY=:99
# fi

exec node /app/relay.mjs
