import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Command } from "commander";
import pc from "picocolors";
import { realExec, type Exec } from "../exec";
import { currentPaths, type InstancePaths } from "../home";
import { installManagedCli, readManifest } from "../managed-install";
import { checkChannel, download } from "../registry";
import { detectServiceManager } from "../service-manager";
import { PACKAGE_NAME, VERSION } from "../version";

export interface UpdateDeps {
  paths?: InstancePaths | undefined;
  exec?: Exec | undefined;
  say?: ((line: string) => void) | undefined;
}

/** npm found no package. Most often `~/.npmrc` has no line that sends the scope to GitHub Packages. */
function sayNoAccess(say: (line: string) => void): void {
  const scope = PACKAGE_NAME.split("/")[0];
  say(`npm cannot find ${PACKAGE_NAME}. The package is on GitHub Packages.`);
  say("Add these two lines to ~/.npmrc. The token must have the read:packages scope.");
  say(`  ${scope}:registry=https://npm.pkg.github.com`);
  say("  //npm.pkg.github.com/:_authToken=<your token>");
  say("Section 4 of deploy/gce/README.md has the steps.");
}

export interface UpdateResult {
  installed: string | null;
  latest: string | null;
  current: string;
}

/**
 * Fetches the published tarball into a temporary directory, copies it into `<home>/lib/<version>`, installs its
 * runtime dependencies there, and points the shim at it. The swap is a rename, so a
 * running service never sees a half-written directory; it is restarted afterwards when there is one.
 */
export async function runUpdate(options: { instance?: string | undefined; check: boolean }, deps: UpdateDeps = {}): Promise<UpdateResult> {
  const exec = deps.exec ?? realExec;
  const say = deps.say ?? ((line: string) => console.log(line));
  const paths: InstancePaths = deps.paths ?? currentPaths(options.instance);
  const current = readManifest(paths)?.version ?? VERSION;
  const check = await checkChannel(exec, "latest");
  const latest = check.version;
  if (latest === null) {
    if (check.problem === "no-access") sayNoAccess(say);
    else say("Could not reach npm to check for a new version. Try again when you are online.");
    return { installed: null, latest: null, current };
  }
  if (latest === current) {
    say(`hindsight-os ${current} is the newest there is.`);
    return { installed: null, latest, current };
  }
  if (options.check) {
    say(`hindsight-os ${latest} is available; you have ${current}. Install it with ${pc.cyan("hindsight-os update")}.`);
    return { installed: null, latest, current };
  }
  const staging = mkdtempSync(join(tmpdir(), "hos-update-"));
  try {
    say(`Downloading hindsight-os ${latest}`);
    const tarball = await download(exec, latest, staging);
    const extracted = join(staging, "package");
    if ((await exec("tar", ["-xzf", tarball], { cwd: staging, timeoutMs: 120_000 })).code !== 0) throw new Error("Could not unpack the download");
    installManagedCli(paths, { version: latest, packageRoot: extracted });
    say(`Installed hindsight-os ${latest}`);
    const manager = await detectServiceManager({ instanceId: paths.instanceId, userHome: process.env.HOME ?? "", cli: paths.managedCli, hosHome: paths.home, logDir: paths.logs, exec });
    if (manager && (await manager.status()).installed) {
      await manager.restart();
      say("Restarted the background service on the new version.");
    } else {
      say(`Start it again to run the new version: ${pc.cyan("hindsight-os start")}.`);
    }
    return { installed: latest, latest, current };
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

export function registerUpdateCommand(program: Command): void {
  program
    .command("update")
    .description("Install the newest version and restart the background service")
    .option("--check", "only say whether there is a new version", false)
    .action(async (opts: { check: boolean }) => {
      await runUpdate({ instance: program.opts<{ instance?: string }>().instance, check: opts.check });
    });
}
