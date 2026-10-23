# hindsight-browser: Debian's Chromium behind the relay in relay.mjs, run unprivileged.
#
# One image for every placement (a Kubernetes pod, a compose service beside the control plane). It runs as uid
# 10001 so Chromium keeps its own sandbox instead of needing --no-sandbox; /data holds profiles and throwaway
# session directories and is the only thing worth a volume.
FROM node:22-bookworm-slim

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

ENV HOS_RELAY_PORT=9222 \
    HOS_CHROMIUM_PATH=/usr/bin/chromium \
    HOS_BROWSER_DATA_DIR=/data \
    HOME=/home/browser

VOLUME /data
EXPOSE 9222

USER browser
WORKDIR /home/browser

# The slim image has no curl; Node is already here. /healthz needs no token.
HEALTHCHECK --interval=10s --timeout=3s --start-period=5s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.HOS_RELAY_PORT||9222)+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"

ENTRYPOINT ["/entrypoint.sh"]
