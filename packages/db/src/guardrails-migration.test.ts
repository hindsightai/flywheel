import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ORGANIZATION_GUARDRAILS, STANDARD_GUARDRAILS } from "@hindsight-os/shared";
import { batchEnds, MIGRATIONS_DIR } from "./migrate";

/** The act kinds that 0066 added, and that 0067 and 0070 write for each existing function. */
const FUNCTION_ACTS = ["approve_preview", "merge_pull_request", "close_pull_request", "accept_plan", "cancel_task", "change_testing", "choose_repository", "retire_agent"];

/** The code of a migration, with its comment lines removed. */
async function codeOf(file: string): Promise<string> {
  return (await readFile(join(MIGRATIONS_DIR, file), "utf8"))
    .split("\n")
    .filter((line) => !line.trim().startsWith("--"))
    .join("\n");
}

/** A SQL string literal with its quotes undone. */
const unquote = (text: string) => text.replace(/''/g, "'");

/** Each ('act', 'text') pair of the VALUES lists in one migration, with SQL quotes undone. */
async function pairsOf(file: string): Promise<Array<{ act: string; text: string }>> {
  const lists = [...(await codeOf(file)).matchAll(/CROSS JOIN \(VALUES([\s\S]*?)\) AS g/g)].map((m) => m[1]!);
  expect(lists).toHaveLength(2);
  return lists.flatMap((list) => [...list.matchAll(/\(\s*'([a-z_]+)',\s*'((?:[^']|'')*)'\s*\)/g)].map((m) => ({ act: m[1]!, text: unquote(m[2]!) })));
}

/** Each text change of 0070, as the old text and the new text. */
async function textChangesOf0070(): Promise<Array<{ from: string; to: string }>> {
  const code = await codeOf("0070_guardrails_for_every_function.sql");
  return [...code.matchAll(/SET "text" = '((?:[^']|'')*)'\s*WHERE "source" = 'guardrail' AND "text" = '((?:[^']|'')*)'/g)].map((m) => ({ to: unquote(m[1]!), from: unquote(m[2]!) }));
}

describe("0067 and 0070 existing functions keep every stop", () => {
  const guardrails = [...STANDARD_GUARDRAILS, ...ORGANIZATION_GUARDRAILS];

  it("0070 writes each new act with the text and setting of its guardrail", async () => {
    const pairs = await pairsOf("0070_guardrails_for_every_function.sql");
    expect(pairs.map((p) => p.act).sort()).toEqual([...FUNCTION_ACTS, "create_function"].sort());
    for (const pair of pairs) {
      const guardrail = guardrails.find((g) => g.act === pair.act);
      expect(guardrail, pair.act).toBeDefined();
      expect(pair.text).toBe(guardrail!.text);
      // 0070 writes no setting. A guardrail with a setting needs a setting column in the insert.
      expect(guardrail!.setting, pair.act).toBeUndefined();
    }
  });

  it("0067 and then the text changes of 0070 give the current text of each guardrail", async () => {
    const pairs = await pairsOf("0067_guardrails_for_old_stops.sql");
    const changes = await textChangesOf0070();
    expect(changes.length).toBeGreaterThan(0);
    expect(pairs.map((p) => p.act).sort()).toEqual([...FUNCTION_ACTS, "create_function"].sort());
    for (const pair of pairs) {
      const text = changes.find((change) => change.from === pair.text)?.to ?? pair.text;
      expect(text, pair.act).toBe(guardrails.find((g) => g.act === pair.act)!.text);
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
