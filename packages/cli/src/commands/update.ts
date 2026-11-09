import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as p from "@clack/prompts";
import { Option, type Command } from "commander";
import pc from "picocolors";
import { browserImage, pullBrowserImage, relayToken, runBrowserContainer, seccompProfile } from "../browser-container";
import { readConfig, writeConfig, type InstanceConfig } from "../config";
import { realExec, type Exec } from "../exec";
import { currentPaths, type InstancePaths } from "../home";
import { assertBackupSpace, pruneBackups, restoreBackup, takeBackup, type BackupDeps, type UpgradeBackup } from "../instance-backup";
import { activateManagedCli, npmInstallIn, pruneManagedCli, readManifest, stageManagedCli } from "../managed-install";
import { readPid } from "../pid";
import { checkChannel, download, notesOf, type Channel } from "../registry";
import { detectServiceManager, type ServiceManager } from "../service-manager";
import { apiUrlOf, assertOneInstance, drainAndWait, endDrain, realClock, startDrain, waitForDatabasesDown, waitHealthy, type Clock, type Fetch } from "../upgrade-steps";
import { compareVersions, MEMORY, memoryReleaseOf, PACKAGE_NAME, VERSION, type MemoryRelease } from "../version";

/** What `update` and `rollback` need of a service manager. */
export type ServiceControl = Pick<ServiceManager, "name" | "status" | "start" | "stop">;

export interface UpdateDeps {
  paths?: InstancePaths | undefined;
  exec?: Exec | undefined;
  say?: ((line: string) => void) | undefined;
  /** The home that holds `~/.pg0` and the service definitions. */
  userHome?: string | undefined;
  fetch?: Fetch | undefined;
  clock?: Clock | undefined;
  confirm?: ((question: string) => Promise<boolean>) | undefined;
  /** Null when this machine has no service manager. Found from the platform when not given. */
  manager?: ServiceControl | null | undefined;
  /** Whether an instance in this home has a service. Found from the platform when not given. */
  serviceInstalled?: ((instanceId: string) => Promise<boolean>) | undefined;
  /** Whether `start` runs this instance in a terminal. */
  supervisorRunning?: (() => boolean) | undefined;
  installDependencies?: ((dir: string) => void) | undefined;
  freeBytes?: ((dir: string) => number) | undefined;
  copy?: ((from: string, to: string) => void) | undefined;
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

export interface UpdateOptions {
  instance?: string | undefined;
  check: boolean;
  channel?: Channel | undefined;
  /** Do not ask before the update. */
  yes?: boolean | undefined;
  /** False: stop without waiting for running work. */
  wait?: boolean | undefined;
  waitMinutes?: number | undefined;
  /** Take no backup. An external database needs it, because this command cannot copy one. */
  skipBackup?: boolean | undefined;
}

export interface UpdateResult {
  installed: string | null;
  latest: string | null;
  current: string;
  /** True when the new version failed and the old one runs again on the backup. */
  restored?: boolean | undefined;
}

/** The version in a package spec or an image name: `hindsight-api==1.0.0` and `…/hindsight:1.0.0` are both `1.0.0`. */
function memoryVersion(value: string): string {
  return value.match(/(?:==|:)([^=:/]+)$/)?.[1] ?? value;
}

/**
 * The config for the new release's memory service. A value that equals the old release's own value moves to the new
 * release's value. A value the person set by hand stays. A config with no image follows the release, so it moves.
 */
export function moveMemoryService(config: InstanceConfig, from: MemoryRelease, to: MemoryRelease | null): { config: InstanceConfig; lines: string[] } {
  if (!to) return { config, lines: [] };
  const lines: string[] = [];
  const say = (line: string) => void (lines.includes(line) || lines.push(line));
  const move = (now: string | undefined, old: string, next: string): string | undefined => {
    if (old === next) return now;
    if (now === undefined || now === old) {
      say(`The memory service moves from ${memoryVersion(old)} to ${memoryVersion(next)}.`);
      return next;
    }
    if (now !== next) say(`You set the memory service to ${now} by hand, so it stays. This release uses ${next}.`);
    return now;
  };
  const pkg = move(config.hindsight.package, from.memoryPackage, to.memoryPackage)!;
  const image = move(config.hindsight.image, from.memoryImage, to.memoryImage);
  return { config: { ...config, hindsight: { ...config.hindsight, package: pkg, ...(image === undefined ? {} : { image }) } }, lines };
}

/** The person's yes. Without a terminal there is no one to ask, so the answer is no. */
export async function askInTerminal(question: string): Promise<boolean> {
  if (!process.stdin.isTTY) return false;
  const answer = await p.confirm({ message: question, initialValue: true });
  return !p.isCancel(answer) && answer === true;
}

/** What `update` and `rollback` both need to move a service from one version to another. */
export interface UpgradeContext {
  paths: InstancePaths;
  config: InstanceConfig;
  exec: Exec;
  say: (line: string) => void;
  userHome: string;
  fetch: Fetch;
  clock: Clock;
  backup: BackupDeps;
}

export function upgradeContext(paths: InstancePaths, config: InstanceConfig, deps: UpdateDeps): UpgradeContext {
  const exec = deps.exec ?? realExec;
  const userHome = deps.userHome ?? process.env.HOME ?? "";
  return {
    paths,
    config,
    exec,
    say: deps.say ?? ((line: string) => console.log(line)),
    userHome,
    fetch: deps.fetch ?? ((url, init) => fetch(url, init)),
    clock: deps.clock ?? realClock,
    backup: { userHome, exec, freeBytes: deps.freeBytes, copy: deps.copy },
  };
}

export async function managerFor(paths: InstancePaths, deps: UpdateDeps, exec: Exec): Promise<ServiceControl | null> {
  if (deps.manager !== undefined) return deps.manager;
  return detectServiceManager({ instanceId: paths.instanceId, userHome: deps.userHome ?? process.env.HOME ?? "", cli: paths.managedCli, hosHome: paths.home, logDir: paths.logs, exec });
}

/** Whether an instance has a service: the platform's own service manager answers, unless a test does. */
export function serviceInstalledFor(paths: InstancePaths, deps: UpdateDeps, exec: Exec): (instanceId: string) => Promise<boolean> {
  return (
    deps.serviceInstalled ??
    (async (instanceId) => {
      const manager = await detectServiceManager({ instanceId, userHome: deps.userHome ?? process.env.HOME ?? "", cli: paths.managedCli, hosHome: paths.home, logDir: paths.logs, exec });
      return manager ? (await manager.status()).installed : false;
    })
  );
}

const HEALTH_LIMIT_MS = 5 * 60_000;
const DATABASES_LIMIT_MS = 2 * 60_000;

/** The log a failed start writes its reason to. */
export const serverLog = (paths: InstancePaths) => join(paths.logs, "server.log");

/**
 * Finds the newest version on the channel and installs it. The order is spec 4.6. The download and the install of
 * its dependencies finish first, so a failure there changes nothing. Then new work waits, running work finishes,
 * the service stops, and both databases are backed up. Then the shim moves and the service starts. When the new
 * version is not healthy, the backup comes back and the old version starts again.
 */
export async function runUpdate(options: UpdateOptions, deps: UpdateDeps = {}): Promise<UpdateResult> {
  const exec = deps.exec ?? realExec;
  const say = deps.say ?? ((line: string) => console.log(line));
  const paths: InstancePaths = deps.paths ?? currentPaths(options.instance);
  const manifest = readManifest(paths);
  const current = manifest?.version ?? VERSION;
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
  if (!config) throw new Error(`There is no ${paths.config}. Run \`hindsight-os onboard\` first.`);
  if (config.database.mode === "external" && !options.skipBackup) {
    throw new Error("Your database is external, so update cannot back it up. Back it up yourself, then run the update again with --skip-backup.");
  }
  await assertOneInstance(paths.home, serviceInstalledFor(paths, deps, exec));

  say(`Hindsight OS ${latest} is available. You have ${current}.`);
  const notes = await notesOf(exec, latest);
  if (notes && notes.length > 0) {
    say("What changes:");
    for (const note of notes) say(`  ${note}`);
  }
  if (!options.yes && !(await (deps.confirm ?? askInTerminal)(`Install ${latest} now?`))) {
    say("Nothing changed. To install without the question, run the update with --yes.");
    return { installed: null, latest, current };
  }

  const staging = mkdtempSync(join(tmpdir(), "hos-update-"));
  let nextMemory: MemoryRelease | null = null;
  try {
    say(`Downloading ${latest}`);
    const tarball = await download(exec, latest, staging);
    if ((await exec("tar", ["-xzf", tarball], { cwd: staging, timeoutMs: 120_000 })).code !== 0) throw new Error("Could not unpack the download");
    stageManagedCli(paths, { version: latest, packageRoot: join(staging, "package"), installDependencies: deps.installDependencies ?? npmInstallIn });
    nextMemory = memoryReleaseOf(JSON.parse(readFileSync(join(staging, "package", "package.json"), "utf8")));
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
  // The browser image downloads now too, so a failed pull stops nothing.
  const nextBrowser = config.browser ? browserImage(latest) : null;
  if (nextBrowser) {
    say(`Downloading ${nextBrowser}`);
    await pullBrowserImage(exec, nextBrowser);
  }
  // The new value goes into config.json with the shim swap. The backup is taken before it, so a restore brings the
  // old value back.
  const memory = moveMemoryService(config, MEMORY, nextMemory);
  for (const line of memory.lines) say(line);
  const configForTo = nextBrowser ? { ...memory.config, browser: { image: nextBrowser } } : memory.config;
  const ctx = upgradeContext(paths, config, deps);
  const moveBrowser = nextBrowser ? () => replaceBrowser(ctx, latest, configForTo) : undefined;

  const manager = await managerFor(paths, deps, exec);
  const status = manager ? await manager.status() : null;
  if (!manager || !status?.installed) {
    // `start` runs this instance in a terminal, or nothing runs it. Only its own process can stop it.
    const running = (deps.supervisorRunning ?? (() => readPid(paths) !== null))();
    if (running) {
      say("No backup was taken, because the database runs. To get a backup, stop Hindsight OS before the update.");
    } else if (!options.skipBackup) {
      await takeBackup(paths, config, current, { ...ctx.backup, announce: (dir) => say(`Backing up your data to ${dir}`) });
    }
    writeConfig(paths, configForTo);
    activateManagedCli(paths, latest);
    await moveBrowser?.();
    say(`Installed ${latest}. To run it, ${running ? "stop Hindsight OS and start it again" : "start Hindsight OS"}: ${pc.cyan("hindsight-os start")}.`);
    return { installed: latest, latest, current };
  }

  const outcome = await swapVersion(ctx, manager, {
    from: current,
    to: latest,
    active: status.active,
    wait: options.wait !== false,
    waitMs: (options.waitMinutes ?? 30) * 60_000,
    backup: !options.skipBackup,
    previousOfFrom: manifest?.previous ?? null,
    configForTo,
    afterHealthy: moveBrowser,
  });
  return { installed: outcome === "running" ? latest : null, latest, current, ...(outcome === "restored" ? { restored: true } : {}) };
}

/**
 * Moves a service from one installed version to another, for `update` and `rollback`. It drains and waits, stops,
 * waits for both databases, and backs up. A rollback then restores `restoreTo`. Then it points the shim at `to`,
 * starts, and checks health. A failure before the shim moves starts `from` again. When `to` is not healthy, the
 * backup comes back and `from` starts again.
 */
export async function swapVersion(
  ctx: UpgradeContext,
  manager: ServiceControl,
  o: {
    from: string;
    to: string;
    /** Whether the service runs now. A stopped service has no work to wait for. */
    active: boolean;
    wait: boolean;
    waitMs: number;
    backup: boolean;
    /** The `previous` of the manifest before the swap, so a failed swap leaves the manifest as it was. */
    previousOfFrom: string | null;
    /** The `previous` to record for `to`. Not given: `from`. */
    previousOfTo?: string | null | undefined;
    restoreTo?: UpgradeBackup | undefined;
    /** The config.json for `to`. It is written with the shim swap, and the old one comes back on a failure. */
    configForTo?: InstanceConfig | undefined;
    /** Runs when `to` is healthy, before new work starts again. */
    afterHealthy?: (() => Promise<void>) | undefined;
  },
): Promise<"running" | "restored"> {
  const { paths, config, say, clock } = ctx;
  const apiUrl = apiUrlOf(config);
  // The space is known before anything stops.
  if (o.backup) await assertBackupSpace(paths, config, ctx.backup);
  let drained = false;
  let stopped = false;
  let backup: UpgradeBackup | null = null;
  try {
    if (o.active) {
      if (o.wait) {
        await drainAndWait({
          apiUrl,
          fetch: ctx.fetch,
          limitMs: o.waitMs,
          onCount: (runs) => say(`Waiting for ${runs} agent ${runs === 1 ? "run" : "runs"} to finish. New work waits until the update is done.`),
          ...clock,
        });
      } else {
        await startDrain(apiUrl, ctx.fetch);
        say("Running work stops now. The agents start it again after the update.");
      }
      drained = true;
    }
    say("Stopping Hindsight OS");
    stopped = true;
    await manager.stop();
    await waitForDatabasesDown(paths, config, { userHome: ctx.userHome, exec: ctx.exec, limitMs: DATABASES_LIMIT_MS, ...clock });
    if (o.backup) backup = await takeBackup(paths, config, o.from, { ...ctx.backup, announce: (dir) => say(`Backing up your data to ${dir}`) });
    if (o.restoreTo) await restoreBackup(paths, config, o.restoreTo, ctx.backup);
  } catch (err) {
    // The shim did not move, so the version that ran before starts again. A service that never stopped is left alone.
    if (stopped && o.active) await manager.start().catch(() => undefined);
    if (drained) await endDrainWhenUp(ctx);
    throw err;
  }

  if (o.configForTo) writeConfig(paths, o.configForTo);
  activateManagedCli(paths, o.to, o.previousOfTo === undefined ? {} : { previous: o.previousOfTo });
  say(`Starting ${o.to}`);
  await manager.start();
  const health = await waitHealthy(config, { fetch: ctx.fetch, limitMs: HEALTH_LIMIT_MS, ...clock });
  if (health.ok) {
    // A failure here leaves `to` running, and new work must start again.
    await o.afterHealthy?.().catch((err: unknown) => say(err instanceof Error ? err.message : String(err)));
    await endDrainWhenUp(ctx);
    pruneManagedCli(paths, 3);
    pruneBackups(paths, 3);
    say(`Hindsight OS ${o.to} is running. Your agents start work again now.`);
    return "running";
  }

  say(`${o.to} did not start: ${health.reason}`);
  say(backup ? `Restoring your data from the backup, and starting ${o.from}` : `There is no backup to restore. Starting ${o.from} on the data as it is now`);
  await manager.stop();
  await waitForDatabasesDown(paths, config, { userHome: ctx.userHome, exec: ctx.exec, limitMs: DATABASES_LIMIT_MS, ...clock });
  if (backup) await restoreBackup(paths, config, backup, ctx.backup);
  else if (o.configForTo) writeConfig(paths, config);
  activateManagedCli(paths, o.from, { previous: o.previousOfFrom });
  await manager.start();
  const again = await waitHealthy(config, { fetch: ctx.fetch, limitMs: HEALTH_LIMIT_MS, ...clock });
  // The restored database holds the drain, because the backup was taken during it. The old version admits no work
  // until it ends.
  await endDrainWhenUp(ctx);
  if (!again.ok) throw new Error(`${o.from} did not start either: ${again.reason}. The log is at ${serverLog(paths)}.`);
  say(`Hindsight OS ${o.from} is running again. ${backup ? "Nothing was lost. " : ""}The log is at ${serverLog(paths)}.`);
  return "restored";
}

/**
 * Replaces the browser container with the new release's image. The token stays, so the server's `.env` stays right.
 * When the new container does not start, the old image starts again, and `config.json` names it.
 */
export async function replaceBrowser(ctx: UpgradeContext, version: string, config: InstanceConfig): Promise<void> {
  const { paths, exec, say } = ctx;
  const from = ctx.config.browser?.image;
  const to = config.browser?.image;
  if (!from || !to || from === to) return;
  const token = relayToken(paths);
  if (!token) {
    say(`The browser stays on ${from}, because ${paths.envFile} has no HOS_BROWSER_RELAY_TOKEN. Run ${pc.cyan("hindsight-os browser start")} to start it again.`);
    writeConfig(paths, { ...config, browser: { image: from } });
    return;
  }
  say(`Starting the browser from ${to}`);
  try {
    await runBrowserContainer(exec, config, to, { token, seccomp: seccompProfile(join(paths.home, "lib", version, "dist")) });
  } catch (err) {
    say(`${err instanceof Error ? err.message : String(err)}. The browser from ${from} starts again.`);
    await runBrowserContainer(exec, config, from, { token, seccomp: seccompProfile() }).catch((again: unknown) => say(`${again instanceof Error ? again.message : String(again)}. Run ${pc.cyan("hindsight-os browser start")} to start the browser.`));
    writeConfig(paths, { ...config, browser: { image: from } });
  }
}

/** Ends the drain. When the server does not answer, the drain stays, and the person hears how to end it. */
async function endDrainWhenUp(ctx: UpgradeContext): Promise<void> {
  try {
    await endDrain(apiUrlOf(ctx.config), ctx.fetch);
  } catch {
    ctx.say("New work still waits. When Hindsight OS runs again, end the pause on the instance settings page.");
  }
}

export function registerUpdateCommand(program: Command): void {
  program
    .command("update")
    .description("Install the newest version: finish running work, back up your data, and restart on the new version")
    .option("--check", "only say whether there is a new version", false)
    .addOption(new Option("--channel <channel>", "follow this channel from now on").choices(["latest", "next"]))
    .option("-y, --yes", "do not ask before the update", false)
    .option("--no-wait", "stop without waiting for running work")
    .option("--wait-minutes <minutes>", "how long to wait for running work", (v) => Number.parseInt(v, 10), 30)
    .option("--skip-backup", "take no backup (an external database needs this)", false)
    .action(async (opts: { check: boolean; channel?: Channel; yes: boolean; wait: boolean; waitMinutes: number; skipBackup: boolean }) => {
      const result = await runUpdate({ instance: program.opts<{ instance?: string }>().instance, check: opts.check, channel: opts.channel, yes: opts.yes, wait: opts.wait, waitMinutes: opts.waitMinutes, skipBackup: opts.skipBackup });
      if (result.restored) process.exitCode = 1;
    });
}
