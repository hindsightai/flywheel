import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ORGANIZATION_GUARDRAILS, STANDARD_GUARDRAILS } from "@hindsight-os/shared";
import { batchEnds, MIGRATIONS_DIR } from "./migrate";

/** The act kinds that 0066 added and 0067 writes for each existing function. */
const FUNCTION_ACTS = ["approve_preview", "merge_pull_request", "close_pull_request", "accept_plan", "cancel_task", "change_testing", "choose_repository", "retire_agent"];

/** Each ('act', 'text') pair of the VALUES lists in 0067, with SQL quotes undone. */
async function pairsOf0067(): Promise<Array<{ act: string; text: string }>> {
  const file = await readFile(join(MIGRATIONS_DIR, "0067_guardrails_for_old_stops.sql"), "utf8");
  const code = file
    .split("\n")
    .filter((line) => !line.trim().startsWith("--"))
    .join("\n");
  const lists = [...code.matchAll(/CROSS JOIN \(VALUES([\s\S]*?)\) AS g/g)].map((m) => m[1]!);
  expect(lists).toHaveLength(2);
  return lists.flatMap((list) => [...list.matchAll(/\(\s*'([a-z_]+)',\s*'((?:[^']|'')*)'\s*\)/g)].map((m) => ({ act: m[1]!, text: m[2]!.replace(/''/g, "'") })));
}

describe("0067 existing functions keep every stop", () => {
  it("writes each new act with the text and setting of its guardrail", async () => {
    const pairs = await pairsOf0067();
    const guardrails = [...STANDARD_GUARDRAILS, ...ORGANIZATION_GUARDRAILS];
    expect(pairs.map((p) => p.act).sort()).toEqual([...FUNCTION_ACTS, "create_function"].sort());
    for (const pair of pairs) {
      const guardrail = guardrails.find((g) => g.act === pair.act);
      expect(guardrail, pair.act).toBeDefined();
      expect(pair.text).toBe(guardrail!.text);
      // 0067 writes no setting. A guardrail with a setting needs a setting column in the insert.
      expect(guardrail!.setting, pair.act).toBeUndefined();
    }
  });

  it("writes create_function as an organization row and the other acts per function", () => {
    expect(ORGANIZATION_GUARDRAILS.map((g) => g.act)).toEqual(["create_function"]);
    for (const act of FUNCTION_ACTS) expect(STANDARD_GUARDRAILS.some((g) => g.act === act), act).toBe(true);
  });
});

describe("batchEnds", () => {
  it("ends a batch after each file that adds an enum label", () => {
    const files = [{ sql: ["CREATE TABLE a ()"] }, { sql: [`ALTER TYPE "s"."k" ADD VALUE 'b';`] }, { sql: ["INSERT INTO a VALUES ('b')"] }];
    expect(batchEnds(files)).toEqual([2, 3]);
  });

  it("makes one batch when no file adds a label, and none extra when the last file adds one", () => {
    expect(batchEnds([{ sql: ["CREATE TABLE a ()"] }])).toEqual([1]);
    expect(batchEnds([{ sql: ["CREATE TABLE a ()"] }, { sql: ["alter type k add value 'x'"] }])).toEqual([2]);
  });
});
