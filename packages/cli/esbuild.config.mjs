// Three bundles: the CLI (dist/index.js), the API server (dist/server.js), and the agents' stdio MCP server
// (dist/agent-mcp.js, from packages/agent-mcp; the adapters spawn it through HOS_AGENT_MCP_BIN). The Next.js
// standalone build and the SQL migrations are copied next to them so `npx @vectorize-io/hindsight-os` needs nothing from the
// workspace. Run after `pnpm --filter @hindsight-os/web build` (Task 2 wires both into `pnpm build`).
import { spawnSync } from "node:child_process";
import { build } from "esbuild";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { bundleToolkit } from "./src/toolkit-bundle.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..", "..");
const dist = join(here, "dist");
rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });

const common = {
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  sourcemap: true,
  logLevel: "info",
  // embedded-postgres resolves its platform binary package at runtime with require(); it must stay a real dependency.
  external: ["embedded-postgres", "@embedded-postgres/*"],
  banner: { js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);" },
};

await build({ ...common, entryPoints: [join(here, "src/index.ts")], outfile: join(dist, "index.js"), banner: { js: `#!/usr/bin/env node\n${common.banner.js}` } });
await build({ ...common, entryPoints: [join(root, "apps/server/src/index.ts")], outfile: join(dist, "server.js") });
const agentMcp = join(root, "packages/agent-mcp/src/stdio.ts");
if (existsSync(agentMcp)) await build({ ...common, entryPoints: [agentMcp], outfile: join(dist, "agent-mcp.js") });
else console.warn("packages/agent-mcp is missing: dist/agent-mcp.js is not built and agents cannot load their tools.");

cpSync(join(root, "packages/db/migrations"), join(dist, "migrations"), { recursive: true });
// The skills catalog reads these from disk when a person installs a catalog entry, so the package must carry them.
cpSync(join(root, "packages/skills-catalog/skills"), join(dist, "skills"), { recursive: true });
cpSync(join(root, "packages/skills-catalog/solutions"), join(dist, "solutions"), { recursive: true });
cpSync(join(root, "packages/skills-catalog/entries"), join(dist, "entries"), { recursive: true });
// `hindsight-os browser start` passes this profile to `docker run`. Chromium's sandbox needs it.
cpSync(join(root, "docker/browser/seccomp.json"), join(dist, "seccomp.json"));
// `hindsight-os media install` copies the media toolkit into each instance. The package lists its links in
// SYMLINKS.json, because npm's packer drops links, and names the commit it came from in COMMIT.
const toolkitCommit = spawnSync("git", ["-C", root, "rev-parse", "HEAD"], { encoding: "utf8" });
const toolkitLinks = bundleToolkit(join(root, "packages/media-toolkit"), join(dist, "media-toolkit"), toolkitCommit.status === 0 ? toolkitCommit.stdout.trim() : null);
console.log(`dist/media-toolkit: the media toolkit, with ${toolkitLinks} links listed in SYMLINKS.json`);
// The same override apps/web/next.config.ts reads, so a build into an alternate dist directory is still bundled;
// the standalone server looks for its static assets under that same directory name.
const nextDistName = process.env.HOS_NEXT_DIST_DIR ?? ".next";
const nextDist = join(root, "apps/web", nextDistName);
const standalone = join(nextDist, "standalone");
if (existsSync(standalone)) {
  // Everything but the runtime: Next's standalone output also carries a copy of the packages it traced, laid out the
  // way the package manager that built it leaves them — with pnpm, a store of symlinks. npm's packer drops symlinks,
  // so a published tarball would arrive with nothing for the standalone server's `require("next")` to find, and
  // resolving the store into real directories instead triples it to 800 MB. The package depends on the exact
  // Next.js, React, and React DOM the app was built against instead (checked just below), and npm installs those
  // for the platform it is installed on — the same reason embedded-postgres stays a real dependency.
  cpSync(standalone, join(dist, "web"), { recursive: true, filter: (src) => !src.split(sep).includes("node_modules") });
  cpSync(join(nextDist, "static"), join(dist, "web/apps/web", nextDistName, "static"), { recursive: true });
  if (existsSync(join(root, "apps/web/public"))) cpSync(join(root, "apps/web/public"), join(dist, "web/apps/web/public"), { recursive: true });
  // The built app and the runtime it runs on have to be the same version, and nothing else would notice if they
  // drifted: the standalone server would be installed next to a Next.js that never built this output.
  const webRequire = createRequire(join(root, "apps/web/package.json"));
  const pins = JSON.parse(readFileSync(join(here, "package.json"), "utf8")).dependencies ?? {};
  for (const name of ["next", "react", "react-dom"]) {
    const built = JSON.parse(readFileSync(webRequire.resolve(`${name}/package.json`), "utf8")).version;
    if (pins[name] !== built) {
      throw new Error(`packages/cli/package.json must depend on exactly ${name} ${built} — the version apps/web was built against — not ${pins[name] ?? "nothing"}.`);
    }
  }
} else {
  console.warn(`${standalone} is missing: run \`pnpm --filter @hindsight-os/web build\` first. The CLI bundle will refuse to start the web app.`);
}
