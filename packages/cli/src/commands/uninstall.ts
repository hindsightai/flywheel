import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import * as p from "@clack/prompts";
import type { Command } from "commander";
import pc from "picocolors";
import { readConfig } from "../config";
import { realExec, type Exec } from "../exec";
import { currentPaths, type InstancePaths } from "../home";
import { detectServiceManager } from "../service-manager";
import { runStop } from "./stop";

export interface UninstallDeps {
  paths?: InstancePaths | undefined;
  /** Where the service definition lives; the tests point it at a throwaway home so no real LaunchAgent is touched. */
  userHome?: string | undefined;
  exec?: Exec | undefined;
  say?: ((line: string) => void) | undefined;
  stop?: (() => Promise<unknown>) | undefined;
}

/**
 * Leaves nothing registered to start at login and nothing in `<home>/bin` or `<home>/lib`. The instance's own
 * directory — its database, its logs, its configuration — stays unless `--purge` says otherwise, because losing a
 * company to a mistyped command is not a thing this should be able to do.
 */
export async function runUninstall(options: { instance?: string | undefined; purge: boolean }, deps: UninstallDeps = {}): Promise<void> {
  const paths = deps.paths ?? currentPaths(options.instance);
  const say = deps.say ?? ((line: string) => console.log(line));
  const exec = deps.exec ?? realExec;
  const config = readConfig(paths);

  const manager = await detectServiceManager({ instanceId: paths.instanceId, userHome: deps.userHome ?? process.env.HOME ?? "", cli: paths.managedCli, hosHome: paths.home, logDir: paths.logs, exec });
  if (manager) {
    await manager.uninstall();
    say(`Removed the background service (${manager.name}); nothing starts at login any more.`);
  }
  await (deps.stop ?? (() => runStop({ instance: paths.instanceId })))().catch(() => undefined);
  rmSync(paths.bin, { recursive: true, force: true });
  rmSync(join(paths.home, "lib"), { recursive: true, force: true });
  say("Removed the installed program.");

  if (!options.purge) {
    say(`Your company is still here, in ${pc.dim(paths.root)}. ${pc.cyan("hindsight-os uninstall --purge")} removes that too.`);
    return;
  }
  // The memory service's own cluster lives outside the instance directory (pg0 keeps it under ~/.pg0).
  if (config && config.hindsight.mode === "managed") {
    const dropped = await exec("uvx", ["--from", "pg0-embedded", "pg0", "drop", "--name", config.hindsight.pg0Instance], { timeoutMs: 120_000 });
    say(dropped.code === 0 ? "Removed the memory service's data." : `Could not remove the memory service's data (${config.hindsight.pg0Instance}); it is under ~/.pg0 if you want it gone.`);
  }
  rmSync(paths.root, { recursive: true, force: true });
  say(`Removed ${paths.root}.`);
  say(pc.dim("Two download caches are left alone because other programs share them: ~/.cache/uv and ~/.cache/huggingface."));
  if (existsSync(paths.home) && paths.home.endsWith(".hindsight-os")) say(pc.dim(`${paths.home} stays; other instances may live there.`));
}

export function registerUninstallCommand(program: Command): void {
  program
    .command("uninstall")
    .description("Remove the background service and the installed program (your company's data stays unless you ask)")
    .option("--purge", "also delete this instance: its database, its logs, and its configuration", false)
    .option("-y, --yes", "do not ask before deleting data", false)
    .action(async (opts: { purge: boolean; yes: boolean }) => {
      const instance = program.opts<{ instance?: string }>().instance;
      if (opts.purge && !opts.yes && process.stdin.isTTY) {
        const paths = currentPaths(instance);
        const answer = await p.confirm({ message: `Delete everything in ${paths.root}, including this company's database? This cannot be undone.`, initialValue: false });
        if (p.isCancel(answer) || !answer) {
          console.log("Nothing was deleted.");
          return;
        }
      }
      await runUninstall({ instance, purge: opts.purge });
    });
}
