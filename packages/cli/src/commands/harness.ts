import { lookupHarnessRelease, releaseEnvironment, type InstallerCommand } from "../../../../apps/server/src/services/harness-release";
import { commandFor, realExec } from "../exec";
import type { Command } from "commander";
import { DetectedHarnessKind, DetectedHarnessList } from "@hindsightai/shared";
import { readConfig } from "../config";
import { currentPaths } from "../home";
import { apiUrlOf, type Fetch } from "../upgrade-steps";
import { withAccessToken } from "./access-token";

export async function reportHarnesses(api: string, request: Fetch, say: (line: string) => void, companyId?: string) {
  const url = new URL("/api/v1/instance/harnesses", api);
  if (companyId) url.searchParams.set("companyId", companyId);
  const res = await request(url.href, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`Harness status request returned HTTP ${res.status}.`);
  const { items } = DetectedHarnessList.parse(await res.json());
  const installed = items.filter(h => h.path && h.adapter);
  if (!installed.length) say("No installed harness has been reported by an execution worker.");
  for (const h of installed) {
    const r = h.releaseCheck;
    const status = r?.checking ? "checking for updates" : r?.error ? "update check failed" :
      r?.state === "available" ? `update available (${r.availableVersion ?? r.imageVersion ?? "see instructions"})` :
      r?.state === "current" ? "up to date" : r?.state === "waiting_for_image" ? "waiting for a Flywheel image" : "update status unknown";
    say(`${h.runtimeLabel ?? "Local"} · ${h.label} ${h.version ?? "unknown version"} · ${status}`);
    if (r?.state === "available" && r.instructions) say(r.instructions);
    if (companyId && h.modelCheck) {
      const m = h.modelCheck;
      say(m.checking ? "Checking model choices." : m.source === "cli" ? `${h.models.length} models advertised by the harness.` :
        m.source === "cache" ? "Showing previously observed model choices." : "Showing built-in model suggestions.");
    }
  }
}

export function registerHarnessCommand(program: Command) {
  const command = program.command("harness").description("Inspect installed worker harnesses and refresh their model choices");
  function connection() {
    const paths = currentPaths(program.opts().instance);
    const config = readConfig(paths);
    if (!config) throw new Error("Run flywheel onboard to set up this instance first.");
    return { api: apiUrlOf(config), request: withAccessToken(paths, fetch) };
  }
  command.command("status").option("--company <uuid>", "include this organization's model discovery status")
    .action(async opts => {
      const { api, request } = connection();
      await reportHarnesses(api, request, console.log, opts.company);
    });
  command.command("refresh [harness]").description("Queue checks on execution workers, optionally for one harness")
    .action(async (name?: string) => {
      const { api, request } = connection();
      await refreshInstalled(api, request, name);
    });
  command.command("update <harness>").description("Upgrade a local Codex or Claude installation and refresh its model choices")
    .action(async (name: string) => {
      const { api, request } = connection();
      await updateHarness(name, api, request);
    });
}

function harnessKind(name: string) {
  return DetectedHarnessKind.parse(name === "codex" || name === "claude" ? name + "_local" : name);
}

async function refreshInstalled(api: string, request: Fetch, name?: string) {
  const url = new URL("/api/v1/instance/harnesses/check-installed", api);
  if (name) url.searchParams.set("kind", harnessKind(name));
  const res = await request(url.href, { method: "POST", signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`Harness refresh returned HTTP ${res.status}.`);
  const { workers } = await res.json();
  console.log(`Checked ${workers} execution worker(s) for installed harnesses. Run flywheel harness status to see results.`);
}

export async function updateHarness(name: string, api: string, request: Fetch, lookup = lookupHarnessRelease, exec = realExec) {
  const kind = harnessKind(name);
  const packageName = kind === "codex_local" ? "@openai/codex" : kind === "claude_local" ? "@anthropic-ai/claude-code" : null;
  if (!packageName) throw new Error("Choose codex or claude for a local harness upgrade.");
  const res = await request(api + "/api/v1/instance/harnesses", { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`Harness status request returned HTTP ${res.status}.`);
  const { items } = DetectedHarnessList.parse(await res.json());
  const harness = items.find(h => h.kind === kind && h.runtimeId === "local");
  if (!harness?.path || !harness.version) throw new Error("No local installation reported. Update the harness on its execution worker.");
  let command: InstallerCommand | undefined;
  const release = await lookup({ path: harness.path, version: harness.version, packageName, env: releaseEnvironment(packageName),
    onInstaller: value => { command = value; } });
  if (release.state === "current") console.log(`${harness.label} is up to date.`);
  else {
    if (!command || release.state !== "available" || commandFor(command.file, command.args).shell)
      throw new Error(release.instructions ?? "Use the installer that manages this harness on the execution worker.");
    if (harness.releaseCheck?.source !== release.source)
      throw new Error("The worker and terminal report different installation sources. Use the worker’s update instructions.");
    console.log(`Updating ${harness.label} to ${release.availableVersion}.`);
    const result = await exec(command.file, command.args, { timeoutMs: 180_000 });
    if (result.code !== 0) throw new Error(`The harness installer exited with code ${result.code}. Check the installation with flywheel harness status.`);
  }
  await refreshInstalled(api, request, kind);
}
