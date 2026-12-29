#!/bin/bash
set -euo pipefail
umask 077
mkdir -p "$FLYWHEEL_HOME"
# One supervisor may own a volume. Keep its lock until all children have stopped.
exec 9>"$FLYWHEEL_HOME/.container-lock"
flock -n 9 || { echo "Another container owns this instance volume." >&2; exit 1; }
instance_id=${FLYWHEEL_INSTANCE:-default}
[[ "$instance_id" =~ ^[a-z0-9]([a-z0-9-]{0,38}[a-z0-9])?$ ]] || { echo "Invalid FLYWHEEL_INSTANCE." >&2; exit 1; }
instance="$FLYWHEEL_HOME/$instance_id"
mkdir -p "$instance/run"
# Chromium's profile lock symlinks name its old container hostname and PID. Exclusive
# volume ownership means that process cannot still be using any profile on this volume.
if [[ -d "$FLYWHEEL_BROWSER_DATA_DIR/profiles" ]]; then
  find "$FLYWHEEL_BROWSER_DATA_DIR/profiles" -mindepth 2 -maxdepth 2 -type l \
    \( -name SingletonLock -o -name SingletonSocket -o -name SingletonCookie \) -delete
fi
# PID files from an earlier container refer to a different process namespace.
rm -f "$instance/run/supervisor.pid" "$instance/run/state.json"
# After `docker kill` or a crash, each Postgres leaves postmaster.pid on the volume. A process in this container
# can have the PID in that file, and Postgres then refuses to start. The lock above means that no Postgres
# runs on this volume, so the files are left over. The control database is at <instance>/postgres. Embedded
# Hindsight's database is at $HOME/.pg0/instances/<name>/data.
rm -f "$FLYWHEEL_HOME"/*/postgres/postmaster.pid "$HOME"/.pg0/instances/*/data/postmaster.pid
if [[ ! -s "$instance/relay-token" ]]; then
  node -e "process.stdout.write(require('crypto').randomBytes(32).toString('base64url'))" > "$instance/relay-token.tmp"
  mv "$instance/relay-token.tmp" "$instance/relay-token"
fi
export FLYWHEEL_BROWSER_RELAY_TOKEN
FLYWHEEL_BROWSER_RELAY_TOKEN=$(cat "$instance/relay-token")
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
env -i HOME="$HOME" PATH="$PATH" LANG=C.UTF-8 FLYWHEEL_RELAY_TOKEN="$FLYWHEEL_BROWSER_RELAY_TOKEN" \
  FLYWHEEL_RELAY_HOST=127.0.0.1 FLYWHEEL_BROWSER_MODE=full FLYWHEEL_BROWSER_DATA_DIR="$FLYWHEEL_BROWSER_DATA_DIR" \
  FLYWHEEL_CHROMIUM_PATH="$FLYWHEEL_CHROMIUM_PATH" /opt/flywheel/browser.sh 9>&- &
pids+=("$!")
if [[ ! -s "$instance/secrets.key" || ! -s "$instance/config.json" || ! -f "$instance/.container-initialized" ]]; then
  flywheel onboard --yes --no-media --no-service --no-browser --no-start --public-url "${FLYWHEEL_PUBLIC_URL:-http://localhost:8080}" > "$instance/onboard.log" 2>&1 || { echo "Onboarding failed. See $instance/onboard.log." >&2; exit 1; }
  touch "$instance/.container-initialized"
fi
# The supervisor reopens ports from the instance config; an imported volume can use different ones.
read -r FLYWHEEL_SERVER_PORT FLYWHEEL_WEB_PORT < <(node -e 'const config = require(process.argv[1]); console.log(config.server.port, config.web.port)' "$instance/config.json")
export FLYWHEEL_SERVER_PORT FLYWHEEL_WEB_PORT
echo "Open the instance using the link from: docker exec <container> flywheel access-token"
caddy run --config /opt/flywheel/Caddyfile --adapter caddyfile 9>&- &
pids+=("$!")
flywheel start --foreground 9>&- &
app_pid=$!
wait -n "${pids[@]}" "$app_pid" || exit $?
# An essential child exited outside of container shutdown.
exit 1
