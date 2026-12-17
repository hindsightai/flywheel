import { rmSync } from "node:fs";
import type { Command } from "commander";
import pc from "picocolors";
import { currentPaths, type InstancePaths } from "../home";
import { readPid } from "../pid";
import { installedService, startService, type ControlDeps } from "./instance-control";

/** Stops the supervisor that `start` runs in a terminal. */
export async function runStop(options: { instance?: string | undefined }, paths: InstancePaths = currentPaths(options.instance)): Promise<boolean> {
  const pid = readPid(paths);
  if (!pid) {
    rmSync(paths.pidFile, { force: true });
    console.log(pc.dim(`Instance ${paths.instanceId} is not running.`));
    return false;
  }
  process.kill(pid, "SIGTERM");
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    try {
      process.kill(pid, 0);
    } catch {
      console.log(`Stopped instance ${paths.instanceId}.`);
      return true;
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Supervisor ${pid} did not exit within 30s; kill it by hand and remove ${paths.pidFile}.`);
}

/**
 * With a service installed, the service stops. A SIGTERM to the supervisor of the service is not a stop: the service
 * manager starts it again. A copy in a terminal stops too, when one runs beside the service.
 */
export async function runStopAll(paths: InstancePaths, deps: ControlDeps = {}): Promise<void> {
  const say = deps.say ?? ((line: string) => console.log(line));
  const service = await installedService(paths, deps);
  let stopped = false;
  if (service && (await service.status()).active) {
    await service.stop();
    say(`Stopped ${service.name}.`);
    stopped = true;
  }
  if (readPid(paths)) stopped = (await runStop({ instance: paths.instanceId }, paths)) || stopped;
  if (!stopped) say(pc.dim(`Instance ${paths.instanceId} is not running.`));
}

export function registerStopCommand(program: Command): void {
  program.command("stop").description("Stop this instance: its service when one is installed, and a copy that `start` runs in a terminal").action(async () => {
    await runStopAll(currentPaths(program.opts<{ instance?: string }>().instance));
  });
}

export function registerRestartCommand(program: Command): void {
  program
    .command("restart")
    .description("Stop this instance and start it again: through its service when one is installed, else in this terminal")
    .action(async () => {
      const instance = program.opts<{ instance?: string }>().instance;
      const paths = currentPaths(instance);
      await runStopAll(paths);
      const service = await installedService(paths);
      if (service) {
        await startService(paths, service);
        return;
      }
      // `start` pulls in embedded-postgres, and loading it adds an exit hook. Only a restart in a terminal needs it.
      const { runStart } = await import("./start");
      await runStart({ instance });
    });
}
