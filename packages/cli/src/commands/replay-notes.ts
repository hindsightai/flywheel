import type { Command } from "commander";
import pc from "picocolors";
import { readConfig } from "../config";
import { currentPaths, type InstancePaths } from "../home";
import { apiUrlOf, type Fetch } from "../upgrade-steps";

/**
 * Plan Part L, Task L4: `hindsight-os replay-notes --function <id> [--dry-run]`.
 *
 * The person runs it on an existing team. It reads the person's notes in the function in time order. Each note with
 * no outcome goes through the distiller, the rules and the sweep on the server. A dry run prints the rules it would
 * make and writes nothing. The command calls the local API on the loopback address, as `update` does.
 */

export interface ReplayNotesDeps {
  paths?: InstancePaths | undefined;
  fetch?: Fetch | undefined;
  say?: ((line: string) => void) | undefined;
}

export interface ReplayNotesOptions {
  instance?: string | undefined;
  functionId: string;
  dryRun: boolean;
}

export interface ReplayNotesRun {
  /** The notes the server sent to the distiller. */
  notes: number;
  /** Set when the command must exit non-zero. */
  exitCode?: number | undefined;
}

interface ReplayItem {
  sourceId: string;
  at: string;
  note: string;
  outcome: "new" | "repeat" | "replaces" | "none" | "failed";
  rule: string | null;
  stage: string | null;
  role: string | null;
  check: string | null;
}

/** How a line names the outcome of one note. The dry run says what it would do. */
const OUTCOME_WORDS: Record<ReplayItem["outcome"], { done: string; dry: string }> = {
  new: { done: "New rule", dry: "Would make a new rule" },
  repeat: { done: "Repeats a rule", dry: "Would count a repeat" },
  replaces: { done: "Replaces a rule", dry: "Would replace a rule" },
  none: { done: "No rule", dry: "No rule" },
  failed: { done: "Failed, the distiller gave no answer", dry: "Failed, the distiller gave no answer" },
};

/** The first 80 characters of a note, on one line. */
const short = (text: string) => {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > 80 ? `${line.slice(0, 79)}…` : line;
};

async function call(fetch: Fetch, apiUrl: string, method: string, path: string, body?: unknown): Promise<{ status: number; body: unknown }> {
  let res: Response;
  try {
    // No timeout: a replay waits for one distiller call for each note.
    res = await fetch(`${apiUrl}${path}`, { method, ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { "content-type": "application/json" } }) });
  } catch (err) {
    throw new Error(`Could not reach Hindsight OS at ${apiUrl}: ${err instanceof Error ? err.message : String(err)}. Start it with ${pc.cyan("hindsight-os start")}.`);
  }
  return { status: res.status, body: await res.json().catch(() => null) };
}

/** The organization that holds the function. Null when no organization has a function with this id. */
async function organizationOf(fetch: Fetch, apiUrl: string, functionId: string): Promise<string | null> {
  const listed = await call(fetch, apiUrl, "GET", "/api/v1/companies");
  if (listed.status !== 200) throw new Error(`Hindsight OS at ${apiUrl} answered ${listed.status} to GET /api/v1/companies`);
  for (const { id } of (listed.body as { items: { id: string }[] }).items) {
    const found = await call(fetch, apiUrl, "GET", `/api/v1/companies/${id}/business-functions/${functionId}`);
    if (found.status === 200) return id;
  }
  return null;
}

/** Counts the notes, says the count, then replays them. A dry run writes nothing. */
export async function runReplayNotes(options: ReplayNotesOptions, given: ReplayNotesDeps = {}): Promise<ReplayNotesRun> {
  const say = given.say ?? ((line: string) => console.log(line));
  const fetch = given.fetch ?? ((url, init) => globalThis.fetch(url, init));
  const paths = given.paths ?? currentPaths(options.instance);
  const config = readConfig(paths);
  if (!config) throw new Error(`This instance is not set up. Run ${pc.cyan("hindsight-os onboard")} first.`);
  const apiUrl = apiUrlOf(config);
  const companyId = await organizationOf(fetch, apiUrl, options.functionId);
  if (!companyId) {
    say(`No organization has a business function with the id ${options.functionId}.`);
    return { notes: 0, exitCode: 1 };
  }
  const path = `/api/v1/companies/${companyId}/business-functions/${options.functionId}/replay-notes`;
  const counted = await call(fetch, apiUrl, "GET", path);
  if (counted.status !== 200) throw new Error(`Hindsight OS at ${apiUrl} answered ${counted.status} to GET ${path}`);
  const notes = (counted.body as { notes: number }).notes;
  if (notes === 0) {
    say("Each note of the person in this function has an outcome. Nothing to replay.");
    return { notes: 0 };
  }
  say(`${notes} notes of the person have no outcome. Each note calls the distiller once, one note after the other.`);
  if (!options.dryRun) say("Each new rule also calls the distiller once for each skill of the team.");
  say(options.dryRun ? "This is a dry run. It writes nothing." : "The replay writes the rules now.");
  const replayed = await call(fetch, apiUrl, "POST", path, { dryRun: options.dryRun });
  if (replayed.status !== 200) throw new Error(`Hindsight OS at ${apiUrl} answered ${replayed.status} to POST ${path}`);
  const result = replayed.body as { notes: number; items: ReplayItem[] };
  for (const item of result.items) {
    const words = OUTCOME_WORDS[item.outcome];
    say(`${item.at.slice(0, 10)}  ${short(item.note)}`);
    const scope = [item.stage ? `stage ${item.stage}` : "", item.role ? `role ${item.role}` : ""].filter(Boolean).join(", ");
    say(`  ${options.dryRun ? words.dry : words.done}${item.rule ? `: ${item.rule}` : "."}${scope ? ` (${scope})` : ""}`);
    if (item.check) say(`  Check: ${item.check}`);
  }
  const made = result.items.filter((item) => item.outcome === "new" || item.outcome === "replaces").length;
  const repeats = result.items.filter((item) => item.outcome === "repeat").length;
  const failed = result.items.filter((item) => item.outcome === "failed").length;
  say(`Notes: ${result.notes}. ${options.dryRun ? "Rules it would make" : "Rules made"}: ${made}. Repeats: ${repeats}. Failed: ${failed}.`);
  if (failed > 0 && !options.dryRun) say("A failed note keeps its claim for 10 minutes. Run the command again after that to replay it.");
  return { notes: result.notes, exitCode: failed > 0 ? 1 : undefined };
}

export function registerReplayNotesCommand(program: Command): void {
  program
    .command("replay-notes")
    .description("Turn the person's old notes in one business function into rules, oldest first")
    .requiredOption("--function <id>", "the id of the business function")
    .option("--dry-run", "print the rules it would make, and write nothing", false)
    .action(async (opts: { function: string; dryRun: boolean }) => {
      const result = await runReplayNotes({ instance: program.opts<{ instance?: string }>().instance, functionId: opts.function, dryRun: opts.dryRun });
      if (result.exitCode) process.exitCode = result.exitCode;
    });
}
