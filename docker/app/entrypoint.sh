#!/bin/bash
set -euo pipefail
umask 077
mkdir -p "$HOS_HOME"
# One supervisor may own a volume. Keep its lock until all children have stopped.
exec 9>"$HOS_HOME/.container-lock"
flock -n 9 || { echo "Another container owns this instance volume." >&2; exit 1; }
instance_id=${HOS_INSTANCE:-default}
[[ "$instance_id" =~ ^[a-z0-9]([a-z0-9-]{0,38}[a-z0-9])?$ ]] || { echo "Invalid HOS_INSTANCE." >&2; exit 1; }
instance="$HOS_HOME/$instance_id"
mkdir -p "$instance/run"
# Chromium's profile lock symlinks name its old container hostname and PID. Exclusive
# volume ownership means that process cannot still be using any profile on this volume.
if [[ -d "$HOS_BROWSER_DATA_DIR/profiles" ]]; then
  find "$HOS_BROWSER_DATA_DIR/profiles" -mindepth 2 -maxdepth 2 -type l \
    \( -name SingletonLock -o -name SingletonSocket -o -name SingletonCookie \) -delete
fi
# PID files from an earlier container refer to a different process namespace.
rm -f "$instance/run/supervisor.pid" "$instance/run/state.json"
if [[ ! -s "$instance/relay-token" ]]; then
  node -e "process.stdout.write(require('crypto').randomBytes(32).toString('base64url'))" > "$instance/relay-token.tmp"
  mv "$instance/relay-token.tmp" "$instance/relay-token"
fi
export HOS_BROWSER_RELAY_TOKEN
HOS_BROWSER_RELAY_TOKEN=$(cat "$instance/relay-token")
pids=()
stop() {
  trap - TERM INT EXIT
  # Stop the application first, letting it release its browser and stop Postgres.
  if [[ -n "${app_pid:-}" ]]; then kill -TERM "$app_pid" 2>/dev/null || true; wait "$app_pid" || true; fi
  for pid in "${pids[@]}"; do kill -TERM "$pid" 2>/dev/null || true; done
  wait || true
}
trap 'exit 0' TERM INT
trap stop EXIT
# Only pass the browser what it needs; the agent and memory credentials belong to the application.
env -i HOME="$HOME" PATH="$PATH" LANG=C.UTF-8 HOS_RELAY_TOKEN="$HOS_BROWSER_RELAY_TOKEN" \
  HOS_RELAY_HOST=127.0.0.1 HOS_BROWSER_MODE=full HOS_BROWSER_DATA_DIR="$HOS_BROWSER_DATA_DIR" \
  HOS_CHROMIUM_PATH="$HOS_CHROMIUM_PATH" /opt/hos/browser.sh 9>&- &
pids+=("$!")
if [[ ! -s "$instance/secrets.key" || ! -s "$instance/config.json" || ! -f "$instance/.container-initialized" ]]; then
  hindsight-os onboard --yes --no-media --no-service --no-browser --no-start --public-url "${HOS_PUBLIC_URL:-http://localhost:8080}" > "$instance/onboard.log" 2>&1 || { echo "Onboarding failed. See $instance/onboard.log." >&2; exit 1; }
  touch "$instance/.container-initialized"
fi
# The supervisor reopens ports from the instance config; an imported volume can use different ones.
read -r HOS_SERVER_PORT HOS_WEB_PORT < <(node -e 'const config = require(process.argv[1]); console.log(config.server.port, config.web.port)' "$instance/config.json")
export HOS_SERVER_PORT HOS_WEB_PORT
echo "Open the instance using the link from: docker exec <container> hindsight-os access-token"
caddy run --config /opt/hos/Caddyfile --adapter caddyfile 9>&- &
pids+=("$!")
hindsight-os start --foreground 9>&- &
app_pid=$!
wait -n "${pids[@]}" "$app_pid" || exit $?
# An essential child exited outside of container shutdown.
exit 1
