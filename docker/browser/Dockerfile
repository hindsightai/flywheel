# flywheel-browser: Debian's Chromium behind the relay in relay.mjs, run unprivileged.
#
# One image for every placement (a Kubernetes pod, a compose service beside the control plane). It runs as uid
# 10001 so Chromium keeps its own sandbox instead of needing --no-sandbox; /data holds profiles and throwaway
# session directories and is the only thing worth a volume.
#
# Two targets (D8): `bare` is this stage as it is, the page view only, what every install pulls; `full` adds a
# virtual display and what it takes to stream and drive it, for the cloud's "Full browser" view. The bare
# stage comes last so a plain `docker build` of this directory is the bare image; scripts/build-browser-image.sh
# names the target.
FROM node:22-bookworm-slim AS base

# chromium pulls in its own runtime libraries; chromium-sandbox is the setuid helper Chromium falls back to where
# the runtime's seccomp profile forbids unprivileged user namespaces (Docker's default does). The fonts are what
# makes a page look like a page in a screencast; ca-certificates is what lets it load over TLS at all.
RUN apt-get update \
  && apt-get install -y --no-install-recommends \
    chromium chromium-sandbox \
    fonts-liberation fonts-noto-color-emoji fonts-noto-core \
    ca-certificates \
  && rm -rf /var/lib/apt/lists/*

RUN groupadd --gid 10001 browser \
  && useradd --uid 10001 --gid browser --create-home --home-dir /home/browser --shell /usr/sbin/nologin browser \
  && mkdir -p /data /app \
  && chown browser:browser /data

COPY --chown=root:root relay.mjs /app/relay.mjs
COPY --chown=root:root --chmod=755 entrypoint.sh /entrypoint.sh

ENV FLYWHEEL_RELAY_PORT=9222 \
    FLYWHEEL_CHROMIUM_PATH=/usr/bin/chromium \
    FLYWHEEL_BROWSER_DATA_DIR=/data \
    HOME=/home/browser

VOLUME /data
EXPOSE 9222

USER browser
WORKDIR /home/browser

# The slim image has no curl; Node is already here. /healthz needs no token.
HEALTHCHECK --interval=10s --timeout=3s --start-period=5s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.FLYWHEEL_RELAY_PORT||9222)+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"

ENTRYPOINT ["/entrypoint.sh"]

# The full image: Xvfb for a display Chromium can draw a real window on, openbox to give that window a frame and
# focus, ffmpeg to grab the display as JPEG frames, xdotool to replay the person's mouse and keyboard on it, and
# xdpyinfo (x11-utils) for the entrypoint to wait on the display. Chromium is the one base already has: the
# DevTools pipe, the page view and the agent's tools are unchanged; the relay only adds two routes in this mode.
#
# x11vnc and noVNC are how a person uses that browser themselves. noVNC is a web page: it is opened in a tab and
# the browser on the display is simply there, with the person's own mouse and keyboard going straight to it.
# Nothing is forwarded by hand and no client is installed; the control plane serves the page from its own origin.
FROM base AS full
USER root
RUN apt-get update \
  && apt-get install -y --no-install-recommends \
    xvfb openbox xdotool ffmpeg x11-utils x11vnc novnc websockify \
  && rm -rf /var/lib/apt/lists/* \
  # Xvfb as uid 10001 makes its socket here and cannot make the directory itself.
  && mkdir -p /tmp/.X11-unix && chmod 1777 /tmp/.X11-unix
ENV FLYWHEEL_BROWSER_MODE=full \
    FLYWHEEL_DISPLAY_SIZE=1600x1000
USER browser

# Last, so `docker build docker/browser` with no --target is the bare image, unchanged in size and behaviour.
FROM base AS bare
