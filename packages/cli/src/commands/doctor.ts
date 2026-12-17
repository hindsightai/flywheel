import type { Command } from "commander";
import pc from "picocolors";
import postgres from "postgres";
import { createAdapterRegistry } from "../../../../apps/server/src/adapters/registry";
import { findChromium } from "../../../../apps/server/src/services/chromium";
import { createHarnessService, realHarnessProbeDeps } from "../../../../apps/server/src/services/harnesses";
import { printBanner } from "../banner";
import { CHECK_IDS, runChecks, type CheckContext, type CheckResult } from "../checks";
import { realExec } from "../exec";
import { healthy } from "../hindsight";
import { currentPaths, type InstancePaths } from "../home";
import { isPortFree } from "../ports";
import { detectServiceManager } from "../service-manager";
import { VERSION } from "../version";

/** One connection, three seconds, one `select 1`: enough to know whether the database is there. */
export async function pgReady(url: string): Promise<boolean> {
  const sql = postgres(url, { max: 1, connect_timeout: 3, idle_timeout: 1, onnotice: () => {} });
  try {
    await sql`select 1`;
    return true;
  } catch {
    return false;
  } finally {
    await sql.end({ timeout: 2 }).catch(() => undefined);
  }
}

/**
 * The machine as it is. Harness detection is the same module the server answers `/instance/harnesses` with, run in
 * this process, so `doctor` works before anything has been started and never disagrees with the wizard.
 */
export function realCheckContext(paths: InstancePaths, env: NodeJS.ProcessEnv = process.env): CheckContext {
  const harnesses = createHarnessService({ registry: createAdapterRegistry({ includeFake: false }), probes: realHarnessProbeDeps() });
  return {
    paths,
    env,
    nodeVersion: process.version,
    exec: realExec,
    isPortFree: (port) => isPortFree(port),
    healthy: (url) => healthy(url),
    harnesses: () => harnesses.list(),
    serviceStatus: async () => {
      const manager = await detectServiceManager({ instanceId: paths.instanceId, userHome: env.HOME ?? "", cli: paths.managedCli, flywheelHome: paths.home, logDir: paths.logs });
      return manager ? await manager.status() : null;
    },
    pgReady,
    findChromium,
  };
}

const ICONS = { pass: pc.green("✓"), warn: pc.yellow("!"), fail: pc.red("✗") } as const;

export function formatCheck(result: CheckResult): string[] {
  const lines = [`${ICONS[result.status]} ${result.name}: ${result.message}`];
  if (result.fix) lines.push(pc.dim(`  ${result.fix}`));
  return lines;
}

export function summarize(results: readonly CheckResult[]): string {
  const count = (status: CheckResult["status"]) => results.filter((r) => r.status === status).length;
  return `${count("pass")} passed, ${count("warn")} ${count("warn") === 1 ? "warning" : "warnings"}, ${count("fail")} failed`;
}

export interface DoctorOptions {
  instance?: string | undefined;
  json: boolean;
  only?: readonly string[] | undefined;
}

/** Returns the exit code: 1 when anything failed, so a script can gate on it. */
export async function runDoctor(options: DoctorOptions, deps: { context?: CheckContext | undefined; say?: ((line: string) => void) | undefined } = {}): Promise<number> {
  const paths = currentPaths(options.instance);
  const say = deps.say ?? ((line: string) => console.log(line));
  if (!options.json) {
    printBanner(VERSION, say);
    say(pc.dim(`home ${paths.home} · instance ${paths.instanceId}`));
    // Every coding agent is asked directly whether it is signed in, which takes a few seconds. Saying so beats a pause.
    if (process.stdout.isTTY) say(pc.dim("Checking…"));
  }
  const results = await runChecks(deps.context ?? realCheckContext(paths), { only: options.only });
  if (options.json) {
    say(JSON.stringify(results, null, 2));
  } else {
    say("");
    for (const result of results) for (const line of formatCheck(result)) say(line);
    say("");
    say(summarize(results));
  }
  return results.some((r) => r.status === "fail") ? 1 : 0;
}

export function registerDoctorCommand(program: Command): void {
  program
    .command("doctor")
    .description("Check this computer and this instance, and say what to do about anything that is wrong")
    .option("--json", "print the checks as JSON", false)
    .argument("[names...]", `the checks to run, as with --only (media-tools runs only when it is named)`)
    .option("--only <names>", `run a subset: ${CHECK_IDS.join(", ")} (comma-separated)`)
    .action(async (names: string[], opts: { json: boolean; only?: string }) => {
      const listed = [...(opts.only?.split(",") ?? []), ...names].map((s) => s.trim()).filter(Boolean);
      const only = listed.length > 0 ? listed : undefined;
      const code = await runDoctor({ instance: program.opts<{ instance?: string }>().instance, json: opts.json, only });
      process.exitCode = code;
    });
}
