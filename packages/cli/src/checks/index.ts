import { readPid } from "../pid";
import { accessCheck } from "./access";
import { browserCheck } from "./browser";
import { configCheck } from "./config";
import { harnessesCheck } from "./harnesses";
import { hindsightCheck } from "./hindsight";
import { mediaCheck } from "./media";
import { mediaToolsCheck } from "./media-tools";
import { nodeCheck } from "./node";
import { portsCheck } from "./ports";
import { postgresCheck } from "./postgres";
import { secretsCheck } from "./secrets";
import { serviceCheck } from "./service";
import type { Check, CheckContext, CheckResult, CheckState } from "./types";

export type { Check, CheckContext, CheckResult, CheckState } from "./types";

/** The order `doctor` prints them in: the machine, then this instance, then what runs the agents, then what runs it. */
/** A check marked `named` runs only when it is named, because it takes minutes. */
export const CHECKS: readonly { id: string; run: Check; named?: boolean }[] = [
  { id: "node", run: nodeCheck },
  { id: "config", run: configCheck },
  { id: "secrets", run: secretsCheck },
  { id: "access", run: accessCheck },
  { id: "postgres", run: postgresCheck },
  { id: "hindsight", run: hindsightCheck },
  { id: "harnesses", run: harnessesCheck },
  { id: "browser", run: browserCheck },
  { id: "media", run: mediaCheck },
  { id: "media-tools", run: mediaToolsCheck, named: true },
  { id: "service", run: serviceCheck },
  { id: "ports", run: portsCheck },
];

export const CHECK_IDS: readonly string[] = CHECKS.map((c) => c.id);

/** Answers once and remembers, so a run never probes the same thing twice. */
function once<T>(load: () => Promise<T>): () => Promise<T> {
  let pending: Promise<T> | null = null;
  return () => (pending ??= load());
}

export interface RunChecksOptions {
  /** A subset by id (`CHECK_IDS`); everything when omitted. */
  only?: readonly string[] | undefined;
}

/**
 * Runs the checks in order and returns one result per finding. `config` always runs, even when it was not asked for:
 * a check that cannot run without a configuration is answered by the line that says there is none.
 */
export async function runChecks(ctx: CheckContext, options: RunChecksOptions = {}): Promise<CheckResult[]> {
  const only = options.only;
  if (only) {
    const unknown = only.filter((id) => !CHECK_IDS.includes(id));
    if (unknown.length > 0) throw new Error(`There is no check called ${unknown.join(", ")}. Choose from: ${CHECK_IDS.join(", ")}.`);
  }
  const service = once(() => ctx.serviceStatus());
  const state: CheckState = {
    config: null,
    configError: null,
    service,
    harnesses: once(() => ctx.harnesses()),
    running: once(async () => readPid(ctx.paths) !== null || (await service())?.active === true),
  };
  const out: CheckResult[] = [];
  for (const check of CHECKS) {
    const selected = only ? only.includes(check.id) : check.named !== true;
    if (!selected && check.id !== "config") continue;
    const results = await check.run(ctx, state);
    // The configuration line is kept when it is not a pass even if it was not asked for: it is why the rest is silent.
    if (selected || results.some((r) => r.status !== "pass")) out.push(...results);
  }
  return out;
}
