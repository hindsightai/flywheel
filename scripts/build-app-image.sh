#!/bin/bash
# Build the same npm release artifact on the host/CI, then install it for the image platform.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
context=$(mktemp -d)
trap 'rm -rf "$context"' EXIT
if [[ -n "${HOS_APP_TARBALL:-}" ]]; then
  cp "$HOS_APP_TARBALL" "$context/release.tgz"
else
  (cd "$root" && pnpm build)
  (cd "$root/packages/cli" && npm pack --silent --pack-destination "$context" >/dev/null)
  mv "$context"/*.tgz "$context/release.tgz"
fi
tar -xOf "$context/release.tgz" package/package.json | node -e '
  const fs = require("node:fs");
  const spec = JSON.parse(fs.readFileSync(0)).hindsightOs.memoryPackage;
  if (!/^hindsight-api==[a-zA-Z0-9.+-]+$/.test(spec)) throw Error("Expected a pinned memory release");
  process.stdout.write(spec);
' > "$context/memory-package"
cp -R "$root/docker/app" "$root/docker/browser" "$context/"
if [[ $# == 0 ]]; then set -- -t hindsight-os:local; fi
docker build "$@" -f "$context/app/Dockerfile" "$context"
