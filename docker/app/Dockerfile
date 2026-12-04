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
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates tini procps git libatomic1 \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /opt/hos
COPY release.tgz /tmp/release.tgz
RUN npm install --omit=dev --no-audit --no-fund /tmp/release.tgz \
    && rm /tmp/release.tgz && npm cache clean --force \
    && mkdir -p /data && chown node:node /data
ENV NODE_ENV=production HOME=/data HOS_HOME=/data/.hindsight-os \
    PATH=/opt/hos/node_modules/.bin:${PATH} \
    HOS_MIGRATIONS_DIR=/opt/hos/node_modules/@vectorize-io/hindsight-os/dist/migrations \
    HOS_AGENT_MCP_BIN=/opt/hos/node_modules/@vectorize-io/hindsight-os/dist/agent-mcp.js
COPY --from=harnesses /opt/harness /opt/harness
ENV PATH=/opt/harness/node_modules/.bin:${PATH}
USER node
ENTRYPOINT ["/usr/bin/tini","--"]
CMD ["hindsight-os","start","--foreground"]

FROM runtime AS all
USER root
RUN apt-get update && apt-get install -y --no-install-recommends \
    caddy chromium chromium-sandbox xvfb openbox xdotool ffmpeg x11-utils x11vnc novnc websockify \
    fonts-liberation fonts-noto-core fonts-noto-color-emoji librsvg2-bin xz-utils curl util-linux \
    && rm -rf /var/lib/apt/lists/* \
    && mkdir -p /tmp/.X11-unix && chmod 1777 /tmp/.X11-unix
COPY --from=memory /usr/local /usr/local
RUN ldconfig
COPY --from=memory /opt/memory-release /opt/hos/memory-release
ENV HOS_BUNDLED_MEMORY=/usr/local/bin/hindsight-api
COPY browser/relay.mjs /app/relay.mjs
COPY --chmod=755 browser/entrypoint.sh /opt/hos/browser.sh
COPY --chmod=755 app/entrypoint.sh /opt/hos/start.sh
COPY app/Caddyfile app/health.mjs /opt/hos/
ENV HOS_BROWSER_RELAY_URL=http://127.0.0.1:9222 HOS_RELAY_HOST=127.0.0.1 \
    HOS_CHROMIUM_PATH=/usr/bin/chromium HOS_BROWSER_DATA_DIR=/data/browser HOS_BROWSER_MODE=full \
    HOS_SERVER_PORT=4800 HOS_WEB_PORT=3200
USER node
EXPOSE 8080
VOLUME ["/data"]
HEALTHCHECK --interval=15s --timeout=8s --start-period=25m CMD ["node","/opt/hos/health.mjs"]
CMD ["/opt/hos/start.sh"]
