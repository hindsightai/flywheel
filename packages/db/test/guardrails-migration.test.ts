import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ORGANIZATION_GUARDRAILS, STANDARD_GUARDRAILS } from "@hindsight-os/shared";
import { batchEnds, MIGRATIONS_DIR } from "../src/migrate";
import { createTestDatabase, type TestDatabase } from "../src/testing";
import { GUARDRAILS_WITH_GITHUB } from "./old-guardrails";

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
  const guardrails = [...GUARDRAILS_WITH_GITHUB, ...ORGANIZATION_GUARDRAILS];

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
    for (const act of FUNCTION_ACTS) expect(GUARDRAILS_WITH_GITHUB.some((g) => g.act === act), act).toBe(true);
  });
});

describe("0073 every existing function gets the change_pacing guardrail", () => {
  const FILE = "0073_change_pacing_guardrail.sql";
  const SYSTEM = "00000000-0000-0000-0000-000000000000";
  let t: TestDatabase;
  beforeAll(async () => {
    t = await createTestDatabase({ suffix: "guardrails" });
  }, 120_000);
  afterAll(async () => {
    await t?.close();
  });

  it("writes the text of the guardrail", async () => {
    const code = await codeOf(FILE);
    const pairs = [...code.matchAll(/\(\s*'([a-z_]+)',\s*'((?:[^']|'')*)'\s*\)/g)].map((m) => ({ act: m[1]!, text: unquote(m[2]!) }));
    expect(pairs).toEqual([{ act: "change_pacing", text: STANDARD_GUARDRAILS.find((g) => g.act === "change_pacing")!.text }]);
    expect(STANDARD_GUARDRAILS.find((g) => g.act === "change_pacing")!.setting).toBeUndefined();
  });

  it("writes the guardrail once for each function, and not again where the person dropped it", async () => {
    await t.reset();
    const sql = await readFile(join(MIGRATIONS_DIR, FILE), "utf8");
    const [org, team, plain, dropped, proposed, bare, person] = Array.from({ length: 7 }, () => crypto.randomUUID());
    await t.sql.begin(async (tx) => {
      // The foreign keys are off, because only the rules matter here.
      await tx.unsafe("set local session_replication_role = replica");
      for (const fn of [plain, dropped, proposed, bare]) await tx.unsafe(`insert into hindsight_os.business_functions (id, company_id, team_id, name, slug) values ('${fn}', '${org}', '${team}', 'Site', 'site-${fn!.slice(0, 8)}')`);
      // The function's first guardrail names its creator. The new row copies it.
      await tx.unsafe(`insert into hindsight_os.rules (id, company_id, business_function_id, text, act, source, status, created_by_kind, created_by_id) values (gen_random_uuid(), '${org}', '${plain}', 'Ask me before you spend money or start a paid plan.', 'spend', 'guardrail', 'active', 'user', '${person}')`);
      await tx.unsafe(`insert into hindsight_os.rules (id, company_id, business_function_id, text, act, source, status, created_by_kind, created_by_id) values (gen_random_uuid(), '${org}', '${dropped}', 'Old text.', 'change_pacing', 'guardrail', 'dropped', 'user', '${person}')`);
      // An agent's proposal the person did not accept is no choice of the person.
      await tx.unsafe(`insert into hindsight_os.rules (id, company_id, business_function_id, text, act, source, status, created_by_kind, created_by_id) values (gen_random_uuid(), '${org}', '${proposed}', 'Hold my pacing.', 'change_pacing', 'proposed', 'dropped', 'agent', '${person}')`);
      for (const statement of sql.split("--> statement-breakpoint")) await tx.unsafe(statement);
      // A second run inserts nothing.
      for (const statement of sql.split("--> statement-breakpoint")) await tx.unsafe(statement);
      const rows = await tx.unsafe<{ business_function_id: string; status: string; source: string; created_by_kind: string; created_by_id: string }[]>(
        `select business_function_id, status, source, created_by_kind, created_by_id from hindsight_os.rules where company_id = '${org}' and act = 'change_pacing' and source = 'guardrail' order by status`,
      );
      expect(rows.filter((r) => r.business_function_id === plain)).toEqual([{ business_function_id: plain, status: "active", source: "guardrail", created_by_kind: "user", created_by_id: person }]);
      expect(rows.filter((r) => r.business_function_id === dropped).map((r) => r.status)).toEqual(["dropped"]);
      expect(rows.filter((r) => r.business_function_id === proposed).map((r) => r.status)).toEqual(["active"]);
      // A function with no rule gets the system actor.
      expect(rows.filter((r) => r.business_function_id === bare)).toEqual([{ business_function_id: bare, status: "active", source: "guardrail", created_by_kind: "system", created_by_id: SYSTEM }]);
      await tx.unsafe(`delete from hindsight_os.rules where company_id = '${org}'`);
      await tx.unsafe(`delete from hindsight_os.business_functions where company_id = '${org}'`);
    });
  });
});

describe("0074 every existing function gets the change_north_star guardrail", () => {
  const FILE = "0074_change_north_star_guardrail.sql";
  const SYSTEM = "00000000-0000-0000-0000-000000000000";
  let t: TestDatabase;
  beforeAll(async () => {
    t = await createTestDatabase({ suffix: "guardrails" });
  }, 120_000);
  afterAll(async () => {
    await t?.close();
  });

  it("writes the text of the guardrail", async () => {
    const code = await codeOf(FILE);
    const pairs = [...code.matchAll(/\(\s*'([a-z_]+)',\s*'((?:[^']|'')*)'\s*\)/g)].map((m) => ({ act: m[1]!, text: unquote(m[2]!) }));
    expect(pairs).toEqual([{ act: "change_north_star", text: STANDARD_GUARDRAILS.find((g) => g.act === "change_north_star")!.text }]);
    expect(STANDARD_GUARDRAILS.find((g) => g.act === "change_north_star")!.setting).toBeUndefined();
  });

  it("writes the guardrail once for each function, and not again where the person dropped it", async () => {
    await t.reset();
    const sql = await readFile(join(MIGRATIONS_DIR, FILE), "utf8");
    const [org, team, plain, dropped, proposed, bare, person] = Array.from({ length: 7 }, () => crypto.randomUUID());
    await t.sql.begin(async (tx) => {
      // The foreign keys are off, because only the rules matter here.
      await tx.unsafe("set local session_replication_role = replica");
      for (const fn of [plain, dropped, proposed, bare]) await tx.unsafe(`insert into hindsight_os.business_functions (id, company_id, team_id, name, slug) values ('${fn}', '${org}', '${team}', 'Site', 'site-${fn!.slice(0, 8)}')`);
      // The function's first guardrail names its creator. The new row copies it.
      await tx.unsafe(`insert into hindsight_os.rules (id, company_id, business_function_id, text, act, source, status, created_by_kind, created_by_id) values (gen_random_uuid(), '${org}', '${plain}', 'Ask me before you spend money or start a paid plan.', 'spend', 'guardrail', 'active', 'user', '${person}')`);
      await tx.unsafe(`insert into hindsight_os.rules (id, company_id, business_function_id, text, act, source, status, created_by_kind, created_by_id) values (gen_random_uuid(), '${org}', '${dropped}', 'Old text.', 'change_north_star', 'guardrail', 'dropped', 'user', '${person}')`);
      // An agent's proposal the person did not accept is no choice of the person.
      await tx.unsafe(`insert into hindsight_os.rules (id, company_id, business_function_id, text, act, source, status, created_by_kind, created_by_id) values (gen_random_uuid(), '${org}', '${proposed}', 'Hold my north star.', 'change_north_star', 'proposed', 'dropped', 'agent', '${person}')`);
      for (const statement of sql.split("--> statement-breakpoint")) await tx.unsafe(statement);
      // A second run inserts nothing.
      for (const statement of sql.split("--> statement-breakpoint")) await tx.unsafe(statement);
      const rows = await tx.unsafe<{ business_function_id: string; status: string; source: string; created_by_kind: string; created_by_id: string }[]>(
        `select business_function_id, status, source, created_by_kind, created_by_id from hindsight_os.rules where company_id = '${org}' and act = 'change_north_star' and source = 'guardrail' order by status`,
      );
      expect(rows.filter((r) => r.business_function_id === plain)).toEqual([{ business_function_id: plain, status: "active", source: "guardrail", created_by_kind: "user", created_by_id: person }]);
      expect(rows.filter((r) => r.business_function_id === dropped).map((r) => r.status)).toEqual(["dropped"]);
      expect(rows.filter((r) => r.business_function_id === proposed).map((r) => r.status)).toEqual(["active"]);
      // A function with no rule gets the system actor.
      expect(rows.filter((r) => r.business_function_id === bare)).toEqual([{ business_function_id: bare, status: "active", source: "guardrail", created_by_kind: "system", created_by_id: SYSTEM }]);
      await tx.unsafe(`delete from hindsight_os.rules where company_id = '${org}'`);
      await tx.unsafe(`delete from hindsight_os.business_functions where company_id = '${org}'`);
    });
  });
});

describe("0075 every existing function gets the set_goal guardrail", () => {
  const FILE = "0075_set_goal_guardrail.sql";
  const SYSTEM = "00000000-0000-0000-0000-000000000000";
  let t: TestDatabase;
  beforeAll(async () => {
    t = await createTestDatabase({ suffix: "guardrails" });
  }, 120_000);
  afterAll(async () => {
    await t?.close();
  });

  it("writes the text of the guardrail", async () => {
    const code = await codeOf(FILE);
    const pairs = [...code.matchAll(/\(\s*'([a-z_]+)',\s*'((?:[^']|'')*)'\s*\)/g)].map((m) => ({ act: m[1]!, text: unquote(m[2]!) }));
    expect(pairs).toEqual([{ act: "set_goal", text: STANDARD_GUARDRAILS.find((g) => g.act === "set_goal")!.text }]);
    expect(STANDARD_GUARDRAILS.find((g) => g.act === "set_goal")!.setting).toBeUndefined();
  });

  it("writes the guardrail once for each function, and not again where the person dropped it", async () => {
    await t.reset();
    const sql = await readFile(join(MIGRATIONS_DIR, FILE), "utf8");
    const [org, team, plain, dropped, proposed, bare, person] = Array.from({ length: 7 }, () => crypto.randomUUID());
    await t.sql.begin(async (tx) => {
      // The foreign keys are off, because only the rules matter here.
      await tx.unsafe("set local session_replication_role = replica");
      for (const fn of [plain, dropped, proposed, bare]) await tx.unsafe(`insert into hindsight_os.business_functions (id, company_id, team_id, name, slug) values ('${fn}', '${org}', '${team}', 'Site', 'site-${fn!.slice(0, 8)}')`);
      // The function's first guardrail names its creator. The new row copies it.
      await tx.unsafe(`insert into hindsight_os.rules (id, company_id, business_function_id, text, act, source, status, created_by_kind, created_by_id) values (gen_random_uuid(), '${org}', '${plain}', 'Ask me before you spend money or start a paid plan.', 'spend', 'guardrail', 'active', 'user', '${person}')`);
      await tx.unsafe(`insert into hindsight_os.rules (id, company_id, business_function_id, text, act, source, status, created_by_kind, created_by_id) values (gen_random_uuid(), '${org}', '${dropped}', 'Old text.', 'set_goal', 'guardrail', 'dropped', 'user', '${person}')`);
      // An agent's proposal the person did not accept is no choice of the person.
      await tx.unsafe(`insert into hindsight_os.rules (id, company_id, business_function_id, text, act, source, status, created_by_kind, created_by_id) values (gen_random_uuid(), '${org}', '${proposed}', 'Hold my goals.', 'set_goal', 'proposed', 'dropped', 'agent', '${person}')`);
      for (const statement of sql.split("--> statement-breakpoint")) await tx.unsafe(statement);
      // A second run inserts nothing.
      for (const statement of sql.split("--> statement-breakpoint")) await tx.unsafe(statement);
      const rows = await tx.unsafe<{ business_function_id: string; status: string; source: string; created_by_kind: string; created_by_id: string }[]>(
        `select business_function_id, status, source, created_by_kind, created_by_id from hindsight_os.rules where company_id = '${org}' and act = 'set_goal' and source = 'guardrail' order by status`,
      );
      expect(rows.filter((r) => r.business_function_id === plain)).toEqual([{ business_function_id: plain, status: "active", source: "guardrail", created_by_kind: "user", created_by_id: person }]);
      expect(rows.filter((r) => r.business_function_id === dropped).map((r) => r.status)).toEqual(["dropped"]);
      expect(rows.filter((r) => r.business_function_id === proposed).map((r) => r.status)).toEqual(["active"]);
      // A function with no rule gets the system actor.
      expect(rows.filter((r) => r.business_function_id === bare)).toEqual([{ business_function_id: bare, status: "active", source: "guardrail", created_by_kind: "system", created_by_id: SYSTEM }]);
      await tx.unsafe(`delete from hindsight_os.rules where company_id = '${org}'`);
      await tx.unsafe(`delete from hindsight_os.business_functions where company_id = '${org}'`);
    });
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
