import { rmSync } from "node:fs";
import type { Command } from "commander";
import pc from "picocolors";
import { currentPaths } from "../home";
import { readPid } from "./start";

export async function runStop(options: { instance?: string | undefined }): Promise<boolean> {
  const paths = currentPaths(options.instance);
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

export function registerStopCommand(program: Command): void {
  program.command("stop").description("Stop a foreground instance started with `start`").action(async () => {
    await runStop({ instance: program.opts<{ instance?: string }>().instance });
  });
}
