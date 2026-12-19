#!/bin/sh
# Starts the relay as the container's main process. FLYWHEEL_RELAY_TOKEN must be in the environment; the relay refuses
# to start without it and never prints it.
set -eu

# FLYWHEEL_BROWSER_MODE=full (D8): a virtual display and a window manager before the relay, so Chromium draws a real
# window the relay can stream whole and drive with xdotool. Only the full image has Xvfb; the bare image never
# comes through here with the mode set, and if it did, the missing binary is the error.
if [ "${FLYWHEEL_BROWSER_MODE:-page}" = "full" ]; then
  size="${FLYWHEEL_DISPLAY_SIZE:-1600x1000}"
  display="${DISPLAY:-:99}"
  # After `docker kill`, a crash or a power cut, Xvfb's lock and socket stay in the container's /tmp, and
  # `docker start` keeps them. Xvfb then refuses the display, and the container restarts forever. This script is
  # the container's first process and starts the only Xvfb, so no live server can own these files.
  number="${display#:}"
  number="${number%%.*}"
  rm -f "/tmp/.X${number}-lock" "/tmp/.X11-unix/X${number}"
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

  # The display, as a web page.
  #
  # x11vnc serves the screen and takes the person's input; websockify puts noVNC's own page in front of it. Both
  # listen on the loopback inside this container and nowhere else: the relay is the only thing that reaches them,
  # and the control plane is the only thing that reaches the relay. What the person opens is a link in the app.
  x11vnc -display "$display" -rfbport "${FLYWHEEL_VNC_PORT:-5900}" -localhost -nopw -forever -shared -noxdamage -quiet &
  websockify --web=/usr/share/novnc "127.0.0.1:${FLYWHEEL_VNC_WEB_PORT:-6080}" "127.0.0.1:${FLYWHEEL_VNC_PORT:-5900}" >/dev/null 2>&1 &
fi

exec node /app/relay.mjs
