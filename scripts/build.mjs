// The root build: every workspace package that has a build script, then the CLI package.
// The CLI copies the web app's standalone output into its bundle, so the CLI builds last.
//
// Node runs pnpm here. The package filter travels as one argument, so no shell parses it.
// On Windows, pnpm runs package scripts with cmd.exe. cmd.exe passes single quotes through
// as ordinary characters. The old script quoted the filter with single quotes. The filter
// matched nothing. The build skipped every package but the CLI and still succeeded (issue 35).
//
// pnpm exits with success when a filter selects nothing. This script lists the packages each
// filter selects first. It fails when a filter selects nothing useful. A broken build cannot
// pass silently.

import { spawnSync } from "node:child_process";
import { realpathSync } from "node:fs";

const CLI_PACKAGE = "@hindsightai/flywheel";

/** Start pnpm with the arguments exactly as given. Under pnpm, npm_execpath names pnpm's own
 *  entry script. Node starts it without a shell and without the pnpm.cmd shim. */
function pnpm(args, { capture = false } = {}) {
  const execPath = process.env.npm_execpath;
  return spawnSync(execPath ? process.execPath : "pnpm", execPath ? [execPath, ...args] : args, {
    stdio: capture ? ["ignore", "pipe", "pipe"] : "inherit",
    // Without npm_execpath there is no entry script to start. On Windows the pnpm shim is a
    // .cmd file, which Node can only start through a shell. The filter holds no characters
    // that cmd.exe changes, so the unquoted arguments arrive as written.
    shell: !execPath && process.platform === "win32",
  });
}

function listJson(args) {
  const result = pnpm(args, { capture: true });
  if (result.status !== 0) fail(`pnpm could not list the workspace packages: ${result.error?.message ?? `exit ${result.status}`}`);
  try {
    const parsed = JSON.parse(result.stdout);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function fail(message) {
  console.error(message);
  process.exit(1);
}

const filter = `!${CLI_PACKAGE}`;
const matched = listJson(["-r", "--filter", filter, "list", "--depth", "-1", "--json"]);
// The recursive list includes the workspace root, which has no build script. A filter that
// selects only the root would build nothing and still exit with success.
const buildable = matched.filter((entry) => realpathSync(entry.path) !== realpathSync(process.cwd()));
if (buildable.length === 0) {
  fail(`The build filter ${filter} selected no workspace package other than the root, so pnpm build would produce nothing. Check the filter in scripts/build.mjs against the package names in the workspace.`);
}
const cliPackages = listJson(["-r", "--filter", CLI_PACKAGE, "list", "--depth", "-1", "--json"]);
if (cliPackages.length === 0) {
  fail(`The workspace has no package named ${CLI_PACKAGE}, so the CLI build would be skipped silently. Check the name in scripts/build.mjs against the package names in the workspace.`);
}

for (const args of [
  ["-r", "--if-present", "--filter", filter, "run", "build"],
  ["--filter", CLI_PACKAGE, "run", "build"],
]) {
  const result = pnpm(args);
  if (result.status !== 0) process.exit(result.status ?? 1);
}