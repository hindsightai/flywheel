import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Option, type Command } from "commander";
import pc from "picocolors";
import { realExec, type Exec } from "../exec";
import { currentPaths, type InstancePaths } from "../home";
import { installManagedCli, readManifest } from "../managed-install";
import { readConfig, writeConfig } from "../config";
import { checkChannel, download, type Channel } from "../registry";
import { detectServiceManager } from "../service-manager";
import { compareVersions, PACKAGE_NAME, VERSION } from "../version";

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
export async function runUpdate(options: { instance?: string | undefined; check: boolean; channel?: Channel | undefined }, deps: UpdateDeps = {}): Promise<UpdateResult> {
  const exec = deps.exec ?? realExec;
  const say = deps.say ?? ((line: string) => console.log(line));
  const paths: InstancePaths = deps.paths ?? currentPaths(options.instance);
  const current = readManifest(paths)?.version ?? VERSION;
  const config = readConfig(paths);
  // A channel on the command line is the person's choice from now on. Later updates with no flag follow it.
  if (options.channel && config && config.release?.channel !== options.channel) writeConfig(paths, { ...config, release: { channel: options.channel } });
  const channel: Channel = options.channel ?? config?.release?.channel ?? "latest";
  const check = await checkChannel(exec, channel);
  const latest = check.version;
  if (latest === null) {
    if (check.problem === "no-access") sayNoAccess(say);
    else say("Could not reach npm to check for a new version. Try again when you are online.");
    return { installed: null, latest: null, current };
  }
  if (compareVersions(latest, current) <= 0) {
    say(`Hindsight OS ${current} is the newest version on the ${channel} channel.`);
    if (compareVersions(latest, current) < 0) say(`The ${channel} channel has ${latest}, which is older. To go back to the version before this one, run ${pc.cyan("hindsight-os rollback")}.`);
    return { installed: null, latest, current };
  }
  if (options.check) {
    say(`Hindsight OS ${latest} is available. You have ${current}. Install it with ${pc.cyan("hindsight-os update")}.`);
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
    .addOption(new Option("--channel <channel>", "follow this channel from now on").choices(["latest", "next"]))
    .action(async (opts: { check: boolean; channel?: Channel }) => {
      await runUpdate({ instance: program.opts<{ instance?: string }>().instance, check: opts.check, channel: opts.channel });
    });
}
