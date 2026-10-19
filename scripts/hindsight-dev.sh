#!/usr/bin/env bash
# Runs the Hindsight API from the sibling source checkout against the compose Postgres.
set -euo pipefail

# Stay in this repository's root. Hindsight's entry point loads the nearest .env above its working directory and lets
# it override the environment (hindsight_api/config.py, load_dotenv_for_entrypoint), so running inside the checkout
# would pick up the checkout's own .env, which may name another database. Here the only .env it can find is ours.
cd "$(dirname "$0")/.."
if [ -f .env ]; then
  set -a; . ./.env; set +a
fi

SRC="${HOS_HINDSIGHT_SOURCE_DIR:-../hindsight/hindsight-api-slim}"
DB="${HOS_HINDSIGHT_DATABASE_URL:-postgresql://hos:hos@localhost:${HOS_PG_PORT:-5440}/hindsight}"
PORT="${HOS_HINDSIGHT_PORT:-8888}"

if [ ! -f "$SRC/pyproject.toml" ]; then
  echo "Hindsight source not found at $SRC. Clone it next to this repository (git clone git@github.com:vectorize-io/hindsight.git ../hindsight) or set HOS_HINDSIGHT_SOURCE_DIR in .env." >&2
  exit 1
fi
if ! command -v uv >/dev/null; then
  echo "uv is required: https://docs.astral.sh/uv/getting-started/installation/" >&2
  exit 1
fi

# When the checkout already has a synced environment (the workspace .venv at its root, or a project-local one), run
# in it as is: another Hindsight on this machine may be running from that very .venv, and `uv run` would otherwise
# re-sync it on every start.
SYNC_FLAG=""
if [ -d "$SRC/../.venv" ] || [ -d "$SRC/.venv" ]; then
  SYNC_FLAG="--no-sync"
fi

echo "Starting Hindsight from $SRC on port $PORT against $DB"
# shellcheck disable=SC2086  # SYNC_FLAG is empty or a single flag
exec env HINDSIGHT_API_DATABASE_URL="$DB" HINDSIGHT_API_PORT="$PORT" uv run --project "$SRC" $SYNC_FLAG hindsight-api --port "$PORT"
