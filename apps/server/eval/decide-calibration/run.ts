/**
 * Task A3: the calibration of the decision model.
 *
 * The runner reads labeled sets, calls `decide` for each case with `record: false`, and prints a table for each
 * decision. Each row gives the accuracy of the answers at or above a confidence, and the share that goes to the person.
 * The last line of each table gives the lowest step where the accuracy is at least 0.95.
 *
 * `HOS_DECIDE_BACKEND` names the backend. `model`, the default, sends each case to the decision model. The hosted model
 * needs the Hindsight Cloud key, in `HOS_HINDSIGHT_API_KEY` or `HOS_DECIDE_API_KEY`. `harness` runs each case on the
 * agent CLI of this machine, as the server does when no decision model is configured. `HOS_DECIDE_HARNESS` names the
 * CLI, `claude_local` or `codex_local`. With none, the runner takes the CLI that the server recommends for agents.
 * CI does not run it. See README.md.
 *
 *   pnpm --filter @hindsight-os/server eval:decide [file.jsonl ...]
 *   HOS_DECIDE_BACKEND=harness pnpm --filter @hindsight-os/server eval:decide [file.jsonl ...]
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Database } from "@hindsight-os/db";
import { calibrationTable, lowestPassingStep, parseLabeledSet, TARGET_ACCURACY, type CalibratedDecision, type LabeledCase, type ScoredAnswer } from "../../src/eval/decide-format";
import { resolveClaudeBinary } from "../../src/adapters/claude-local/args";
import { resolveOnPath } from "../../src/adapters/process";
import { createAdapterRegistry } from "../../src/adapters/registry";
import type { Logger } from "../../src/log";
import { createDecideService, HOSTED_DECIDE_URL, type Thresholds } from "../../src/services/decide";
import { createHarnessDecider, DECIDING_HARNESSES, instanceHarness, type DecidingHarness, type HarnessChoice } from "../../src/services/decide-harness";

const here = dirname(fileURLToPath(import.meta.url));
/** The real cases. Git ignores this folder. */
export const PRIVATE_DIR = join(here, "..", "replay-feedback", "fixtures", "private", "decide");

/** The files to read: the arguments, or each `.jsonl` file of the private folder. */
function filesOf(args: string[]): string[] {
  if (args.length > 0) return args;
  if (!existsSync(PRIVATE_DIR)) return [];
  return readdirSync(PRIVATE_DIR)
    .filter((name) => name.endsWith(".jsonl"))
    .sort()
    .map((name) => join(PRIVATE_DIR, name));
}

/** A calibration writes no row. A call to the database is a fault of the runner, so it throws. */
const noDatabase = new Proxy({} as Database, {
  get() {
    throw new Error("The calibration writes no decision row. Call decide with record: false.");
  },
});

const log: Logger = { debug() {}, info() {}, warn: (msg, meta) => console.error(msg, meta ?? {}), error: (msg, meta) => console.error(msg, meta ?? {}) };

/** The CLI of a harness run: the one `HOS_DECIDE_HARNESS` names, else the one the server recommends. */
async function harnessChoice(named: string | undefined): Promise<HarnessChoice | null> {
  const registry = createAdapterRegistry({ includeFake: false });
  if (named === undefined || named === "") return instanceHarness(registry)();
  if (!(DECIDING_HARNESSES as readonly string[]).includes(named)) return null;
  const kind = named as DecidingHarness;
  const command = kind === "claude_local" ? resolveClaudeBinary({}) : resolveOnPath("codex");
  return command ? { kind, command, model: registry.get(kind)?.defaultModel ?? null } : null;
}

const pct = (value: number | null) => (value === null ? "  -  " : `${(value * 100).toFixed(1).padStart(5)}%`);

async function main(): Promise<number> {
  const files = filesOf(process.argv.slice(2));
  if (files.length === 0) {
    console.error(`No labeled set. Give a file, or put .jsonl files in ${PRIVATE_DIR}.`);
    return 2;
  }
  const backend = process.env.HOS_DECIDE_BACKEND || "model";
  if (backend !== "model" && backend !== "harness") {
    console.error(`HOS_DECIDE_BACKEND is "${backend}". Give "model" or "harness".`);
    return 2;
  }
  let harness: HarnessChoice | null = null;
  if (backend === "harness") {
    harness = await harnessChoice(process.env.HOS_DECIDE_HARNESS);
    if (!harness) {
      console.error(`No harness CLI that can decide was found. Set HOS_DECIDE_HARNESS to one of ${DECIDING_HARNESSES.join(", ")}, and install and sign in to it.`);
      return 2;
    }
  }
  // A harness run never calls the decision model: the hosted URL with no key is the model that is not configured.
  const decideUrl = backend === "harness" ? HOSTED_DECIDE_URL : (process.env.HOS_DECIDE_URL ?? HOSTED_DECIDE_URL).replace(/\/+$/, "");
  // The hosted model takes the Hindsight Cloud key. A local model gets no key.
  const decideApiKey =
    backend === "harness" ? undefined : decideUrl === HOSTED_DECIDE_URL ? process.env.HOS_DECIDE_API_KEY || process.env.HOS_HINDSIGHT_API_KEY || undefined : process.env.HOS_DECIDE_API_KEY || undefined;
  if (backend === "model" && decideUrl === HOSTED_DECIDE_URL && decideApiKey === undefined) {
    console.error("The hosted decision model needs the Hindsight Cloud key in HOS_HINDSIGHT_API_KEY or HOS_DECIDE_API_KEY. Or set HOS_DECIDE_URL to a local model.");
    return 2;
  }

  const cases: LabeledCase[] = [];
  for (const file of files) {
    try {
      cases.push(...parseLabeledSet(readFileSync(file, "utf8")));
    } catch (err) {
      console.error(`${file}: ${err instanceof Error ? err.message : String(err)}`);
      return 2;
    }
  }

  // Each decision is open here, so the outcome never hides an answer. The table reads the confidence.
  const open: Thresholds = { decisions: { d1: { threshold: 0 }, d2: { threshold: 0 }, d3: { threshold: 0, noulMeans: "yes" }, d4: { threshold: 0 }, d5: { threshold: 0, noulMeans: "yes" } } };
  // The harness gets the keys of this shell, through the allowlist that an agent run uses. It has no organization.
  const chosen = harness;
  const service = createDecideService({
    db: noDatabase,
    log,
    config: { decideUrl, decideApiKey, decideMode: "real", decideThresholdsFile: undefined },
    thresholds: open,
    ...(chosen ? { harness: createHarnessDecider({ log, harness: async () => chosen, env: async () => ({}) }) } : {}),
  });

  const byDecision = new Map<CalibratedDecision, ScoredAnswer[]>();
  let unreachable = 0;
  for (const c of cases) {
    const result = await service.decide({ companyId: "calibration", decision: c.decision, state: c.state, instructions: c.instructions, options: c.options, record: false });
    if (result.outcome === "unreachable") unreachable++;
    const scored = byDecision.get(c.decision) ?? [];
    scored.push({ confidence: result.confidence, correct: result.answer === c.label });
    byDecision.set(c.decision, scored);
  }

  const against = harness ? `the harness ${harness.kind}${harness.model ? ` with the model ${harness.model}` : ""}` : decideUrl;
  console.log(`Run on ${new Date().toISOString().slice(0, 10)} against ${against}: ${cases.length} cases, ${unreachable} unreachable.`);
  // A harness that says it is unsure gives no confidence. The table counts it as an answer for the person.
  for (const [decision, answers] of [...byDecision.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const rows = calibrationTable(answers);
    console.log(`\n${decision}: ${answers.length} cases`);
    console.log("  step   decided  accuracy  to the person");
    for (const row of rows) console.log(`  ${row.step.toFixed(2)}   ${String(row.decided).padStart(7)}  ${pct(row.accuracy)}    ${pct(row.askedShare)}`);
    const step = lowestPassingStep(rows);
    console.log(step === null ? `  No step reaches ${TARGET_ACCURACY * 100}% accuracy. Keep the threshold closed.` : `  The lowest step with at least ${TARGET_ACCURACY * 100}% accuracy: ${step.toFixed(2)}.`);
  }
  return 0;
}

process.exitCode = await main();
