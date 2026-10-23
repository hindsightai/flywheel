#!/bin/sh
# Starts the relay as the container's main process. HOS_RELAY_TOKEN must be in the environment; the relay refuses
# to start without it and never prints it.
set -eu

# HOS_BROWSER_MODE=full (D8): a virtual display and a window manager before the relay, so Chromium draws a real
# window the relay can stream whole and drive with xdotool. Only the full image has Xvfb; the bare image never
# comes through here with the mode set, and if it did, the missing binary is the error.
if [ "${HOS_BROWSER_MODE:-page}" = "full" ]; then
  size="${HOS_DISPLAY_SIZE:-1600x1000}"
  display="${DISPLAY:-:99}"
  # No TCP listener: the display is reachable only by the processes in this container, over its socket.
  Xvfb "$display" -screen 0 "${size}x24" -nolisten tcp &
  export DISPLAY="$display"
  # The relay's first ffmpeg and Chromium both need the display to be answering, which takes a moment.
  i=0
  until xdpyinfo >/dev/null 2>&1; do
    i=$((i + 1))
    if [ "$i" -ge 100 ]; then
      echo "Xvfb did not come up on $display" >&2
      exit 1
    fi
    sleep 0.1
  done
  # No session, no menu, no autostart: openbox only frames and focuses the one window.
  openbox --sm-disable &
fi

exec node /app/relay.mjs
