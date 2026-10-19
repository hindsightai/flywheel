import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Command } from "commander";
import pc from "picocolors";
import { realExec, type Exec } from "../exec";
import { currentPaths, type InstancePaths } from "../home";
import { installManagedCli, readManifest } from "../managed-install";
import { detectServiceManager } from "../service-manager";
import { VERSION } from "../version";

export interface UpdateDeps {
  paths?: InstancePaths | undefined;
  exec?: Exec | undefined;
  say?: ((line: string) => void) | undefined;
}

/** The newest published version, or null when npm cannot be reached (offline, no npm on PATH). */
export async function latestVersion(exec: Exec): Promise<string | null> {
  const r = await exec("npm", ["view", "hindsight-os", "version"], { timeoutMs: 30_000 });
  const v = r.stdout.trim();
  return r.code === 0 && /^\d+\.\d+\.\d+/.test(v) ? v : null;
}

export interface UpdateResult {
  installed: string | null;
  latest: string | null;
  current: string;
}

/**
 * Fetches the published tarball into a temporary directory, installs its runtime dependencies there (the embedded
 * Postgres binary), copies it into `<home>/lib/<version>` and points the shim at it. The swap is a rename, so a
 * running service never sees a half-written directory; it is restarted afterwards when there is one.
 */
export async function runUpdate(options: { instance?: string | undefined; check: boolean }, deps: UpdateDeps = {}): Promise<UpdateResult> {
  const exec = deps.exec ?? realExec;
  const say = deps.say ?? ((line: string) => console.log(line));
  const paths: InstancePaths = deps.paths ?? currentPaths(options.instance);
  const current = readManifest(paths)?.version ?? VERSION;
  const latest = await latestVersion(exec);
  if (!latest) {
    say("Could not reach npm to check for a new version. Try again when you are online.");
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
    const packed = await exec("npm", ["pack", `hindsight-os@${latest}`], { cwd: staging, timeoutMs: 300_000 });
    if (packed.code !== 0) throw new Error(`npm could not download hindsight-os@${latest}: ${packed.stderr.trim().split("\n").pop() ?? "unknown error"}`);
    const tarball = readdirSync(staging).find((f) => f.endsWith(".tgz"));
    if (!tarball) throw new Error("npm downloaded nothing");
    const extracted = join(staging, "package");
    if ((await exec("tar", ["-xzf", tarball], { cwd: staging, timeoutMs: 120_000 })).code !== 0) throw new Error("Could not unpack the download");
    const installed = await exec("npm", ["install", "--omit=dev", "--no-audit", "--no-fund"], { cwd: extracted, timeoutMs: 600_000 });
    if (installed.code !== 0) throw new Error(`Could not install the new version's dependencies: ${installed.stderr.trim().split("\n").pop() ?? "unknown error"}`);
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
