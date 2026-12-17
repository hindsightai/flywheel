import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Command } from "commander";
import pc from "picocolors";
import { browserImage } from "../browser-container";
import { readConfig, writeConfig, type InstanceConfig } from "../config";
import { realExec } from "../exec";
import { currentPaths, type InstancePaths } from "../home";
import { listBackups, restoreBackup, takeBackup } from "../instance-backup";
import { activateManagedCli, readManifest } from "../managed-install";
import { readPid } from "../pid";
import { assertOneInstance } from "../upgrade-steps";
import { browserRepositoryOf, compareVersions, memoryReleaseOf, VERSION, type MemoryRelease } from "../version";
import { askInTerminal, cannotAsk, managerFor, memoryVersion, positiveMinutes, replaceBrowser, restartCommandOption, serviceInstalledFor, swapVersion, upgradeContext, withRestartCommand, type UpdateDeps } from "./update";

export interface RollbackOptions {
  instance?: string | undefined;
  /** Do not ask before the rollback. */
  yes?: boolean | undefined;
  /** False: stop without waiting for running work. */
  wait?: boolean | undefined;
  waitMinutes?: number | undefined;
  /** Go back although the external database cannot go back with it. */
  keepDatabase?: boolean | undefined;
  /** Go back with the data as it is now. Refused when a release after the previous version contracted the schema. */
  keepData?: boolean | undefined;
  /** The shell command that starts Flywheel, for a machine with no service manager. */
  restartCommand?: string | undefined;
}

export interface RollbackResult {
  rolledBack: boolean;
  /** True when the previous version failed and the current one runs again. */
  restored?: boolean | undefined;
  /** Set when the command must exit non-zero. */
  exitCode?: number | undefined;
}

/** A backup's time as a person reads it: `2026-11-12 10:04 UTC`. */
export function formatTakenAt(iso: string): string {
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;
}

/** The package.json of an installed version, or null when it cannot be read. */
function installedPackage(paths: InstancePaths, version: string): unknown {
  try {
    return JSON.parse(readFileSync(join(paths.home, "lib", version, "package.json"), "utf8")) as unknown;
  } catch {
    return null;
  }
}

/** A version as the release script makes it. `compareVersions` throws on anything else. */
const RELEASE_VERSION = /^\d+\.\d+\.\d+(-next\.\d+)?$/;

/**
 * The newest release, up to and including `version`, whose migrations contract the schema. A version older than it
 * cannot read the database. The release script writes it as `flywheel.contractSince`. `since` is null when no
 * release ever did. `unknown` says why there is no answer: the package.json cannot be read, or the value is not a
 * version. Then `--keep-data` refuses, and the rollback with the backup still runs.
 */
export function contractSince(paths: InstancePaths, version: string): { since: string | null } | { unknown: string } {
  const file = join(paths.home, "lib", version, "package.json");
  const manifest = installedPackage(paths, version) as { flywheel?: { contractSince?: unknown } } | null;
  if (!manifest) return { unknown: `${file} cannot be read` };
  const since = manifest.flywheel?.contractSince;
  if (since === undefined) return { since: null };
  if (typeof since !== "string" || !RELEASE_VERSION.test(since)) return { unknown: `flywheel.contractSince in ${file} is not a version` };
  return { since };
}

function configOf(paths: InstancePaths): InstanceConfig {
  const config = readConfig(paths);
  if (!config) throw new Error(`There is no ${paths.config}. Run \`flywheel onboard\` first.`);
  return config;
}

/**
 * The config.json for the previous version on the data as it is now. The browser image of the current release moves
 * to the image of the previous one. A browser image set by hand stays. The memory service stays, because it wrote
 * the data. Each memory value that is the current release's own is marked, so a later update moves it as a release
 * value. `release` is the current release's memory service, or null when its package.json cannot say.
 */
function configKeepingData(config: InstanceConfig, currentImage: string, previousImage: string, release: MemoryRelease | null): InstanceConfig {
  const browser = config.browser?.image === currentImage ? { browser: { image: previousImage } } : {};
  const memory = config.hindsight;
  // Only a memory service on this computer runs a package or an image of a release.
  if (memory.mode !== "managed") return { ...config, ...browser };
  const { package: pkg, image } = memory;
  const kept = {
    ...(memory.keptFromRelease ?? {}),
    ...(release && pkg === release.memoryPackage ? { package: pkg } : {}),
    ...(release && image !== undefined && image === release.memoryImage ? { image } : {}),
  };
  const hindsight = Object.keys(kept).length > 0 ? { ...memory, keptFromRelease: kept } : memory;
  return { ...config, ...browser, hindsight };
}

/**
 * Goes back to the version that `update` replaced, with the backup that `update` took from it. The data returns to
 * that backup, so work done since then is lost. The current data is backed up first, so a failed rollback restores
 * it. The manifest then has no previous version, so a second rollback does not go forward again.
 *
 * With `keepData`, the data stays as it is now, and nothing is backed up or restored. Migration rule E1 keeps each
 * schema usable by the version before it. A release that breaks the rule records itself as `contractSince`, and
 * `keepData` refuses to go back to any version older than it. So a skipped release counts too.
 */
export async function runRollback(options: RollbackOptions, given: UpdateDeps = {}): Promise<RollbackResult> {
  const exec = given.exec ?? realExec;
  const say = given.say ?? ((line: string) => console.log(line));
  const paths: InstancePaths = given.paths ?? currentPaths(options.instance);
  const deps = withRestartCommand(paths, options.restartCommand, given);
  const manifest = readManifest(paths);
  const current = manifest?.version ?? VERSION;
  const previous = manifest?.previous;
  if (!previous) {
    say(`There is no version to go back to. Flywheel ${current} is the only version that update installed here.`);
    return { rolledBack: false };
  }
  if (compareVersions(previous, current) > 0) {
    say(`The version before this one is ${previous}, which is newer than ${current}. To install it, run ${pc.cyan("flywheel update")}.`);
    return { rolledBack: false };
  }
  const backup = listBackups(paths).find((b) => b.version === previous);
  // True: the previous version can use the data as it is now.
  const schema = contractSince(paths, current);
  const blocker = "since" in schema && schema.since && compareVersions(schema.since, previous) > 0 ? schema.since : null;
  const keepable = "since" in schema && blocker === null;
  if (options.keepData) {
    if ("unknown" in schema) {
      say(`Rollback cannot tell whether ${previous} can use the database of ${current}, because ${schema.unknown}. Nothing changed.`);
      if (backup) say(`To go back, run the rollback without --keep-data. Your data then returns to the backup of ${formatTakenAt(backup.takenAt)}.`);
      return { rolledBack: false, exitCode: 1 };
    }
    if (blocker) {
      say(`${blocker} changed the schema in a way ${previous} cannot read, so rollback cannot keep your data.`);
      say(backup ? `To go back, run the rollback without --keep-data. Your data then returns to the backup of ${formatTakenAt(backup.takenAt)}.` : `There is no backup from ${previous} either, so rollback cannot go back to it. Nothing changed.`);
      return { rolledBack: false, exitCode: 1 };
    }
    return keepDataRollback(options, deps, { paths, config: configOf(paths), current, previous, backupTakenAt: backup?.takenAt ?? null });
  }
  if (!backup) {
    say(`There is no backup from ${previous} in ${paths.root}, so rollback cannot return your data to it. Nothing changed.`);
    if (keepable) say(`To go back to ${previous} with your data as it is now, run the rollback with --keep-data.`);
    return { rolledBack: false };
  }
  const config = configOf(paths);
  if (config.database.mode === "external" && !options.keepDatabase) {
    const keepAll = keepable ? ` To keep the memory data and config.json as they are now too, run the rollback with --keep-data.` : "";
    throw new Error(`Your database is external, so rollback cannot restore it. To go back to ${previous} with the database as it is now, run the rollback with --keep-database.${keepAll}`);
  }
  await assertOneInstance(paths.home, serviceInstalledFor(paths, deps, exec));

  const keepLine = keepable ? " To keep your data as it is now, run the rollback with --keep-data." : "";
  const question = `Go back to ${previous}? Your data returns to the backup of ${formatTakenAt(backup.takenAt)}. Work since then is lost.${keepLine}`;
  if (cannotAsk(options.yes, deps, say, "roll back")) return { rolledBack: false, exitCode: 1 };
  if (!options.yes && !(await (deps.confirm ?? askInTerminal)(question))) {
    say("Nothing changed. To go back without the question, run the rollback with --yes.");
    return { rolledBack: false };
  }

  if (config.database.mode === "external") say(`Your external database is not restored. It keeps the schema of ${current}.`);
  const ctx = upgradeContext(paths, config, deps);
  const manager = await managerFor(paths, deps, exec);
  const status = manager ? await manager.status() : null;
  if (!manager || !status?.installed) {
    if ((deps.supervisorRunning ?? (() => readPid(paths) !== null))()) throw new Error("Flywheel runs in a terminal. Stop it, then run the rollback again.");
    // The current data is kept first, as `swapVersion` keeps it.
    await takeBackup(paths, config, current, { ...ctx.backup, announce: (dir) => say(`Backing up your data to ${dir}`) });
    await restoreBackup(paths, config, backup, ctx.backup);
    const back = readConfig(paths);
    if (back && config.release) writeConfig(paths, { ...back, release: config.release });
    activateManagedCli(paths, previous, { previous: null });
    const restored = readConfig(paths);
    // The version is in place, so a browser failure only gets a line.
    if (restored) await replaceBrowser(ctx, previous, restored).catch((err: unknown) => say(err instanceof Error ? err.message : String(err)));
    say(`Flywheel ${previous} is installed, with your data from ${formatTakenAt(backup.takenAt)}. To run it: ${pc.cyan("flywheel start")}.`);
    return { rolledBack: true };
  }

  const outcome = await swapVersion(ctx, manager, {
    from: current,
    to: previous,
    active: status.active,
    wait: options.wait !== false,
    waitMs: (options.waitMinutes ?? 30) * 60_000,
    backup: true,
    previousOfFrom: previous,
    previousOfTo: null,
    restoreTo: backup,
    command: "rollback",
    // The restored config.json names the browser image of the previous version. docker run pulls it again when it is
    // missing.
    afterHealthy: async () => {
      const restored = readConfig(paths);
      if (restored) await replaceBrowser(ctx, previous, restored);
    },
  });
  return outcome === "running" ? { rolledBack: true } : { rolledBack: false, restored: true, exitCode: 1 };
}

/**
 * Goes back to the previous version on the data as it is now. It drains, stops, swaps the version, starts and checks
 * health, as a restoring rollback does. Nothing is copied, so an external database needs no `--keep-database`. When the
 * previous version fails, the current one starts again on the same data.
 */
async function keepDataRollback(options: RollbackOptions, deps: UpdateDeps, o: { paths: InstancePaths; config: InstanceConfig; current: string; previous: string; backupTakenAt: string | null }): Promise<RollbackResult> {
  const { paths, config, current, previous } = o;
  const exec = deps.exec ?? realExec;
  const say = deps.say ?? ((line: string) => console.log(line));
  await assertOneInstance(paths.home, serviceInstalledFor(paths, deps, exec));

  const other = o.backupTakenAt ? `To return to the backup of ${formatTakenAt(o.backupTakenAt)} instead, run the rollback without --keep-data.` : `There is no backup from ${previous} to return to.`;
  const question = `Go back to ${previous} and keep your data as it is now? ${other}`;
  if (cannotAsk(options.yes, deps, say, "roll back")) return { rolledBack: false, exitCode: 1 };
  if (!options.yes && !(await (deps.confirm ?? askInTerminal)(question))) {
    say("Nothing changed. To go back without the question, run the rollback with --yes.");
    return { rolledBack: false };
  }

  const currentPackage = installedPackage(paths, current);
  const previousPackage = installedPackage(paths, previous);
  const configForTo = configKeepingData(config, browserImage(current, browserRepositoryOf(currentPackage)), browserImage(previous, browserRepositoryOf(previousPackage)), memoryReleaseOf(currentPackage));
  const previousMemory = memoryReleaseOf(previousPackage);
  const memory = config.hindsight;
  if (memory.mode === "managed" && previousMemory && previousMemory.memoryPackage !== memory.package) {
    const later = configForTo.hindsight.mode === "managed" && configForTo.hindsight.keptFromRelease ? " The next update moves it with the release." : "";
    say(`The memory service stays on ${memoryVersion(memory.package)}, because it keeps the data it wrote since the update.${later}`);
  }
  const ctx = upgradeContext(paths, config, deps);
  const manager = await managerFor(paths, deps, exec);
  const status = manager ? await manager.status() : null;
  if (!manager || !status?.installed) {
    if ((deps.supervisorRunning ?? (() => readPid(paths) !== null))()) throw new Error("Flywheel runs in a terminal. Stop it, then run the rollback again.");
    writeConfig(paths, configForTo);
    activateManagedCli(paths, previous, { previous: null });
    // The version is in place, so a browser failure only gets a line.
    await replaceBrowser(ctx, previous, configForTo).catch((err: unknown) => say(err instanceof Error ? err.message : String(err)));
    say(`Flywheel ${previous} is installed, and your data stays as it is now. To run it: ${pc.cyan("flywheel start")}.`);
    return { rolledBack: true };
  }

  const outcome = await swapVersion(ctx, manager, {
    from: current,
    to: previous,
    active: status.active,
    wait: options.wait !== false,
    waitMs: (options.waitMinutes ?? 30) * 60_000,
    // The data does not change, so there is nothing to back up or restore.
    backup: false,
    previousOfFrom: previous,
    previousOfTo: null,
    configForTo,
    afterHealthy: () => replaceBrowser(ctx, previous, configForTo),
    command: "rollback",
  });
  return outcome === "running" ? { rolledBack: true } : { rolledBack: false, restored: true, exitCode: 1 };
}

export function registerRollbackCommand(program: Command): void {
  program
    .command("rollback")
    .description("Go back to the version before the last update, and to the backup of your data that update took")
    .option("-y, --yes", "do not ask before the rollback", false)
    .option("--no-wait", "stop without waiting for running work")
    .option("--wait-minutes <minutes>", "how long to wait for running work", positiveMinutes, 30)
    .option("--keep-database", "go back although an external database keeps its current schema", false)
    .option("--keep-data", "go back and keep the data written since the update, when the previous version can use it", false)
    .addOption(restartCommandOption())
    .action(async (opts: { yes: boolean; wait: boolean; waitMinutes: number; keepDatabase: boolean; keepData: boolean; restartCommand?: string }) => {
      const result = await runRollback({ instance: program.opts<{ instance?: string }>().instance, yes: opts.yes, wait: opts.wait, waitMinutes: opts.waitMinutes, keepDatabase: opts.keepDatabase, keepData: opts.keepData, restartCommand: opts.restartCommand });
      if (result.exitCode) process.exitCode = result.exitCode;
    });
}
