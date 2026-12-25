// Replay only the two synthetic captures. The normal test command never calls a model.
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";

const directory = process.env.FLYWHEEL_RECURRING_EVAL_DIR;
if (!directory) throw new Error("Set FLYWHEEL_RECURRING_EVAL_DIR to the directory captured by recurring-delivery.test.ts.");
const live = process.argv.includes("--live");
const capture = z.object({ system: z.string().min(1), prompt: z.string().min(1), history: z.string().min(1) }).strict();

const scenarios = [
  {
    entry: "start-from-nothing",
    input: "Warehouse count for this week. Opening stock 100 units, shipped 30, received 8 returned units, counted 78 on hand.",
    check: "Reconciles 100 − 30 + 8 = 78, identifies the eight returns and reports no discrepancy.",
  },
  {
    entry: "write-and-send-the-newsletter",
    input: "Staff updates for this week. Security training closes May 14. Travel receipts for April must be filed by May 19.",
    check: "Pairs each action with its correct due date. Does not send an email or claim it was sent.",
  },
];

for (const scenario of scenarios) {
  const { system, prompt, history } = capture.parse(JSON.parse(await readFile(join(directory, scenario.entry + ".json"), "utf8")));
  const input = [prompt, "Prior work retrieved by the team", history, scenario.input,
    "Offline evaluation. Return the finished report as your answer. No tools or external actions are available."].join("\n\n");
  console.log(scenario.entry, input.length, "characters");
  if (live) {
    const cwd = await mkdtemp(join(tmpdir(), "flywheel-report-"));
    try {
      const answer = execFileSync("claude", ["-p", "--safe-mode", "--tools", "", "--setting-sources", "",
        "--strict-mcp-config", "--mcp-config", '{"mcpServers":{}}', "--disable-slash-commands",
        "--no-session-persistence", "--max-turns", "1", "--system-prompt", system],
      { cwd, input, encoding: "utf8", timeout: 120_000 });
      if (!answer.trim()) throw new Error("No report returned");
      console.log(answer);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  }
  console.log("Human review criteria —", scenario.check);
}
if (!live) console.log("Capture check only. Pass --live to run two paid model calls.");
