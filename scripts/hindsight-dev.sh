#!/usr/bin/env bash
# Runs the Hindsight API from the sibling source checkout against compose Postgres.
set -euo pipefail

if [ -f .env ]; then
  set -a; . ./.env; set +a
fi

SRC="${HOS_HINDSIGHT_SOURCE_DIR:-../hindsight/hindsight-api-slim}"
DB="${HOS_HINDSIGHT_DATABASE_URL:-postgresql://hos:hos@localhost:5440/hindsight}"
PORT="${HOS_HINDSIGHT_PORT:-8888}"

if [ ! -f "$SRC/pyproject.toml" ]; then
  echo "Hindsight source not found at $SRC. Set HOS_HINDSIGHT_SOURCE_DIR in .env." >&2
  exit 1
fi
if ! command -v uv >/dev/null; then
  echo "uv is required: https://docs.astral.sh/uv/getting-started/installation/" >&2
  exit 1
fi

echo "Starting Hindsight from $SRC on port $PORT against $DB"
cd "$SRC"
HINDSIGHT_API_DATABASE_URL="$DB" HINDSIGHT_API_PORT="$PORT" uv run hindsight-api --port "$PORT"
