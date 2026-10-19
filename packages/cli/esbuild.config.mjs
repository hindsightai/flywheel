// Three bundles: the CLI (dist/index.js), the API server (dist/server.js), and the agents' stdio MCP server
// (dist/agent-mcp.js, from packages/agent-mcp; the adapters spawn it through HOS_AGENT_MCP_BIN). The Next.js
// standalone build and the SQL migrations are copied next to them so `npx hindsight-os` needs nothing from the
// workspace. Run after `pnpm --filter @hindsight-os/web build` (Task 2 wires both into `pnpm build`).
import { build } from "esbuild";
import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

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
// The CEO charter, the first task's brief, and the greeting: markdown the server reads at boot, so the bundle must
// carry it. `start.ts` points the bundled server at this directory with HOS_ONBOARDING_ASSETS_DIR.
cpSync(join(root, "apps/server/src/onboarding/assets"), join(dist, "onboarding-assets"), { recursive: true });

// The same override apps/web/next.config.ts reads, so a build into an alternate dist directory is still bundled;
// the standalone server looks for its static assets under that same directory name.
const nextDistName = process.env.HOS_NEXT_DIST_DIR ?? ".next";
const nextDist = join(root, "apps/web", nextDistName);
const standalone = join(nextDist, "standalone");
if (existsSync(standalone)) {
  cpSync(standalone, join(dist, "web"), { recursive: true });
  cpSync(join(nextDist, "static"), join(dist, "web/apps/web", nextDistName, "static"), { recursive: true });
  if (existsSync(join(root, "apps/web/public"))) cpSync(join(root, "apps/web/public"), join(dist, "web/apps/web/public"), { recursive: true });
} else {
  console.warn(`${standalone} is missing: run \`pnpm --filter @hindsight-os/web build\` first. The CLI bundle will refuse to start the web app.`);
}
