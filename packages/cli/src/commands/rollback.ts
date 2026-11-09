import type { Command } from "commander";
import pc from "picocolors";
import { readConfig, writeConfig } from "../config";
import { realExec } from "../exec";
import { currentPaths, type InstancePaths } from "../home";
import { listBackups, restoreBackup, takeBackup } from "../instance-backup";
import { activateManagedCli, readManifest } from "../managed-install";
import { readPid } from "../pid";
import { assertOneInstance } from "../upgrade-steps";
import { compareVersions, VERSION } from "../version";
import { askInTerminal, cannotAsk, managerFor, positiveMinutes, replaceBrowser, serviceInstalledFor, swapVersion, upgradeContext, type UpdateDeps } from "./update";

export interface RollbackOptions {
  instance?: string | undefined;
  /** Do not ask before the rollback. */
  yes?: boolean | undefined;
  /** False: stop without waiting for running work. */
  wait?: boolean | undefined;
  waitMinutes?: number | undefined;
  /** Go back although the external database cannot go back with it. */
  keepDatabase?: boolean | undefined;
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

/**
 * Goes back to the version that `update` replaced, with the backup that `update` took from it. The data returns to
 * that backup, so work done since then is lost. The current data is backed up first, so a failed rollback restores
 * it. The manifest then has no previous version, so a second rollback does not go forward again.
 */
export async function runRollback(options: RollbackOptions, deps: UpdateDeps = {}): Promise<RollbackResult> {
  const exec = deps.exec ?? realExec;
  const say = deps.say ?? ((line: string) => console.log(line));
  const paths: InstancePaths = deps.paths ?? currentPaths(options.instance);
  const manifest = readManifest(paths);
  const current = manifest?.version ?? VERSION;
  const previous = manifest?.previous;
  if (!previous) {
    say(`There is no version to go back to. Hindsight OS ${current} is the only version that update installed here.`);
    return { rolledBack: false };
  }
  if (compareVersions(previous, current) > 0) {
    say(`The version before this one is ${previous}, which is newer than ${current}. To install it, run ${pc.cyan("hindsight-os update")}.`);
    return { rolledBack: false };
  }
  const backup = listBackups(paths).find((b) => b.version === previous);
  if (!backup) {
    say(`There is no backup from ${previous} in ${paths.root}, so rollback cannot return your data to it. Nothing changed.`);
    return { rolledBack: false };
  }
  const config = readConfig(paths);
  if (!config) throw new Error(`There is no ${paths.config}. Run \`hindsight-os onboard\` first.`);
  if (config.database.mode === "external" && !options.keepDatabase) {
    throw new Error(`Your database is external, so rollback cannot restore it. To go back to ${previous} with the database as it is now, run the rollback with --keep-database.`);
  }
  await assertOneInstance(paths.home, serviceInstalledFor(paths, deps, exec));

  const question = `Go back to ${previous}? Your data returns to the backup of ${formatTakenAt(backup.takenAt)}. Work since then is lost.`;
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
    if ((deps.supervisorRunning ?? (() => readPid(paths) !== null))()) throw new Error("Hindsight OS runs in a terminal. Stop it, then run the rollback again.");
    // The current data is kept first, as `swapVersion` keeps it.
    await takeBackup(paths, config, current, { ...ctx.backup, announce: (dir) => say(`Backing up your data to ${dir}`) });
    await restoreBackup(paths, config, backup, ctx.backup);
    const back = readConfig(paths);
    if (back && config.release) writeConfig(paths, { ...back, release: config.release });
    activateManagedCli(paths, previous, { previous: null });
    const restored = readConfig(paths);
    // The version is in place, so a browser failure only gets a line.
    if (restored) await replaceBrowser(ctx, previous, restored).catch((err: unknown) => say(err instanceof Error ? err.message : String(err)));
    say(`Hindsight OS ${previous} is installed, with your data from ${formatTakenAt(backup.takenAt)}. To run it: ${pc.cyan("hindsight-os start")}.`);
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

export function registerRollbackCommand(program: Command): void {
  program
    .command("rollback")
    .description("Go back to the version before the last update, and to the backup of your data that update took")
    .option("-y, --yes", "do not ask before the rollback", false)
    .option("--no-wait", "stop without waiting for running work")
    .option("--wait-minutes <minutes>", "how long to wait for running work", positiveMinutes, 30)
    .option("--keep-database", "go back although an external database keeps its current schema", false)
    .action(async (opts: { yes: boolean; wait: boolean; waitMinutes: number; keepDatabase: boolean }) => {
      const result = await runRollback({ instance: program.opts<{ instance?: string }>().instance, yes: opts.yes, wait: opts.wait, waitMinutes: opts.waitMinutes, keepDatabase: opts.keepDatabase });
      if (result.exitCode) process.exitCode = result.exitCode;
    });
}
