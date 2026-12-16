#!/bin/bash
# Build the same npm release artifact on the host/CI, then install it for the image platform.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
context=$(mktemp -d)
trap 'rm -rf "$context"' EXIT
if [[ -n "${FLYWHEEL_APP_TARBALL:-}" ]]; then
  cp "$FLYWHEEL_APP_TARBALL" "$context/release.tgz"
else
  (cd "$root" && pnpm build)
  (cd "$root/packages/cli" && npm pack --silent --pack-destination "$context" >/dev/null)
  mv "$context"/*.tgz "$context/release.tgz"
fi
tar -xOf "$context/release.tgz" package/package.json | node -e '
  const fs = require("node:fs");
  const manifest = JSON.parse(fs.readFileSync(0));
  const spec = manifest.flywheel.memoryPackage;
  if (!/^hindsight-api==[a-zA-Z0-9.+-]+$/.test(spec)) throw Error("Expected a pinned memory release");
  const pins = manifest.memoryDependencyPins?.[spec] ?? [];
  fs.writeFileSync(process.argv[1], pins.join("\n"));
  process.stdout.write(spec);
' "$context/memory-constraints" > "$context/memory-package"
cp -R "$root/docker/app" "$root/docker/browser" "$context/"
if [[ $# == 0 ]]; then set -- -t flywheel:local; fi
docker build "$@" -f "$context/app/Dockerfile" "$context"
