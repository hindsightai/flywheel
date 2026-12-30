# scripts/build-app-image.sh supplies a clean context holding the release tarball.
FROM python:3.12-slim-bookworm AS memory
COPY --from=ghcr.io/astral-sh/uv:0.9.3 /uv /usr/local/bin/uv
COPY memory-package /opt/memory-release
COPY memory-constraints /opt/memory-constraints
RUN uv pip install --constraint /opt/memory-constraints --system --no-cache --torch-backend cpu "$(cat /opt/memory-release)" \
    && rm /usr/local/bin/uv

FROM node:22-bookworm-slim AS harnesses
RUN npm install --prefix /opt/harness --no-fund --no-audit @openai/codex@0.172.0 @anthropic-ai/claude-code@2.1.218

FROM node:22-bookworm-slim AS runtime
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates tini procps git openssh-client libatomic1 libssl3 libgssapi-krb5-2 tzdata libreadline8 bubblewrap util-linux ffmpeg poppler-utils python3 \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /opt/flywheel
COPY release.tgz /tmp/release.tgz
RUN npm install --omit=dev --no-audit --no-fund /tmp/release.tgz \
    && rm /tmp/release.tgz && npm cache clean --force \
    && mkdir -p /data && chown node:node /data
ENV NODE_ENV=production HOME=/data FLYWHEEL_HOME=/data/.flywheel \
    PATH=/opt/flywheel/node_modules/.bin:${PATH} \
    FLYWHEEL_MIGRATIONS_DIR=/opt/flywheel/node_modules/@hindsightai/flywheel/dist/migrations \
    FLYWHEEL_AGENT_MCP_BIN=/opt/flywheel/node_modules/@hindsightai/flywheel/dist/agent-mcp.js
COPY --from=harnesses /opt/harness /opt/harness
ENV PATH=/opt/harness/node_modules/.bin:${PATH}
# Only the release workflow opts into image discovery. Local/custom builds have no published manifest.
ARG FLYWHEEL_RELEASE_IMAGE
RUN if [ "$FLYWHEEL_RELEASE_IMAGE" = "1" ]; then \
      node -e 'const version = require("./node_modules/@hindsightai/flywheel/package.json").version; console.log(JSON.stringify({version, variant:"runtime"}))' > harness-release.json; \
    fi
USER node
ENTRYPOINT ["/usr/bin/tini","--"]
CMD ["flywheel","start","--foreground"]

FROM runtime AS all
USER root
RUN if [ -f harness-release.json ]; then \
      node -e 'const id = require("./harness-release.json"); id.variant = "all"; require("node:fs").writeFileSync("harness-release.json", JSON.stringify(id))'; \
    fi
RUN apt-get update && apt-get install -y --no-install-recommends \
    caddy chromium chromium-sandbox xvfb openbox xdotool x11-utils x11vnc novnc websockify \
    fonts-liberation fonts-noto-core fonts-noto-color-emoji librsvg2-bin xz-utils curl util-linux \
    && rm -rf /var/lib/apt/lists/* \
    && mkdir -p /tmp/.X11-unix && chmod 1777 /tmp/.X11-unix
COPY --from=memory /usr/local /usr/local
RUN ldconfig
COPY --from=memory /opt/memory-release /opt/flywheel/memory-release
ENV FLYWHEEL_BUNDLED_MEMORY=/usr/local/bin/hindsight-api
COPY browser/relay.mjs /app/relay.mjs
COPY --chmod=755 browser/entrypoint.sh /opt/flywheel/browser.sh
COPY --chmod=755 app/entrypoint.sh /opt/flywheel/start.sh
COPY app/Caddyfile app/health.mjs /opt/flywheel/
ENV FLYWHEEL_BROWSER_RELAY_URL=http://127.0.0.1:9222 FLYWHEEL_RELAY_HOST=127.0.0.1 \
    FLYWHEEL_CHROMIUM_PATH=/usr/bin/chromium FLYWHEEL_BROWSER_DATA_DIR=/data/browser FLYWHEEL_BROWSER_MODE=full \
    FLYWHEEL_SERVER_PORT=4800 FLYWHEEL_WEB_PORT=3200
USER node
EXPOSE 8080
VOLUME ["/data"]
HEALTHCHECK --interval=15s --timeout=8s --start-period=25m CMD ["node","/opt/flywheel/health.mjs"]
CMD ["/opt/flywheel/start.sh"]
