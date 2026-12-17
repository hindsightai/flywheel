import { existsSync } from "node:fs";
import { spawn } from "node:child_process";
import { join } from "node:path";
import type { Command } from "commander";
import pc from "picocolors";
import { readConfig } from "../config";
import { currentPaths, type InstancePaths } from "../home";
import { installManagedCli, packageRoot, readManifest } from "../managed-install";
import { detectServiceManager, SystemdManager, type ServiceManager, type ServiceStatus } from "../service-manager";
import { VERSION } from "../version";

async function manager(paths: InstancePaths): Promise<ServiceManager> {
  const m = await detectServiceManager({ instanceId: paths.instanceId, userHome: process.env.HOME ?? "", cli: paths.managedCli, flywheelHome: paths.home, logDir: paths.logs });
  if (!m) throw new Error(`This platform has no background service manager Flywheel can use. Run ${pc.cyan("flywheel start")} in a terminal instead.`);
  return m;
}

async function reachable(url: string): Promise<boolean> {
  try {
    // The web app answers 401 to a request with no access token, and that is a web app that is running.
    return (await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(1500) })).status < 500;
  } catch {
    return false;
  }
}

/** The managed copy the unit runs: never an npx cache path, which is deleted under it. */
export function ensureManagedCli(paths: InstancePaths, say: (line: string) => void): void {
  if (existsSync(paths.managedCli) && readManifest(paths)?.version === VERSION) return;
  const manifest = installManagedCli(paths, { version: VERSION, packageRoot: packageRoot() });
  say(`Installed flywheel ${manifest.version} at ${pc.dim(paths.managedCli)}`);
}

export async function serviceStatus(paths: InstancePaths): Promise<ServiceStatus & { web: boolean; api: boolean }> {
  const status = await (await manager(paths)).status();
  const config = readConfig(paths);
  return {
    ...status,
    web: config ? await reachable(`http://127.0.0.1:${config.web.port}/`) : false,
    api: config ? await reachable(`http://127.0.0.1:${config.server.port}/api/v1/health`) : false,
  };
}

export function registerServiceCommand(program: Command): void {
  const paths = () => currentPaths(program.opts<{ instance?: string }>().instance);
  const service = program.command("service").description("The background service that keeps this instance running and starts it at login");

  service
    .command("install")
    .description("Install the service and start it")
    .option("--enable-linger", "on Linux, keep the service running when you are not logged in", false)
    .action(async (opts: { enableLinger: boolean }) => {
      const p = paths();
      ensureManagedCli(p, (line) => console.log(line));
      const m = await manager(p);
      await m.install({ startNow: true, startOnLogin: true });
      if (opts.enableLinger && m instanceof SystemdManager) await m.enableLinger();
      console.log(`Running in the background from now on, and after every login (${m.name}).`);
    });

  service
    .command("uninstall")
    .description("Stop the service and leave nothing to start at login")
    .action(async () => {
      const m = await manager(paths());
      await m.uninstall();
      console.log(`Removed ${m.name}. Your company and its data are untouched; ${pc.cyan("flywheel start")} still runs it in a terminal.`);
    });

  for (const [name, description] of [
    ["start", "Start the service now"],
    ["stop", "Stop the service now"],
    ["restart", "Restart the service now"],
  ] as const) {
    service
      .command(name)
      .description(description)
      .action(async () => {
        const m = await manager(paths());
        await m[name]();
        console.log(`${name === "stop" ? "Stopped" : name === "start" ? "Started" : "Restarted"} ${m.name}.`);
      });
  }

  service
    .command("status")
    .description("Whether the service is installed, running, and answering")
    .option("--json", "print the raw status", false)
    .action(async (opts: { json: boolean }) => {
      const status = await serviceStatus(paths());
      if (opts.json) {
        console.log(JSON.stringify(status, null, 2));
        return;
      }
      console.log(`${status.name}: ${status.installed ? "installed" : "not installed"}, ${status.active ? `running (pid ${status.pid ?? "?"})` : "not running"}`);
      console.log(`  definition  ${status.definitionPath}`);
      console.log(`  web         ${status.web ? "answering" : "not answering"}`);
      console.log(`  api         ${status.api ? "answering" : "not answering"}`);
    });

  service
    .command("logs")
    .description("What the supervisor has been doing")
    .option("-f, --follow", "keep printing new lines", false)
    .option("-n, --lines <count>", "how many lines to start with", "50")
    .action(async (opts: { follow: boolean; lines: string }) => {
      const file = join(paths().logs, "supervisor.log");
      const args = [`-n`, String(Number(opts.lines) || 50), ...(opts.follow ? ["-f"] : []), file];
      await new Promise<void>((resolve) => spawn("tail", args, { stdio: "inherit" }).once("exit", () => resolve()));
    });
}
