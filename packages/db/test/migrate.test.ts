import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { sql as raw } from "drizzle-orm";
import { AGENT_ROLES, AGGREGATOR_PROVIDERS, CHAT_PROVIDERS, MEASURE_UNITS, REPORT_SOURCES, RULE_EFFECTS, RULE_SOURCES, RULE_STATUSES, ACT_KINDS, TASK_STATUSES, TOOL_PERMISSIONS, WakeReason } from "@hindsightai/shared";
import { agents, companies, companySecrets, packageAccountBindings, tasks, users } from "../src/schema";
import { migrate, MIGRATIONS_DIR, pendingMigrations } from "../src/migrate";
import { seed, OPERATOR_DISPLAY_NAME } from "../src/seed";
import { newId } from "../src/ids";
import { EXPECTED_TABLES } from "../src/tables";
import { GUARDRAILS_AT_0115 } from "./old-guardrails";
import postgres from "postgres";
import { createDatabase } from "../src/client";
import { createTestDatabase, DEFAULT_DATABASE_URL, testDatabaseName, type TestDatabase } from "../src/testing";

/** The seven headings of a plan at the time of migration 0038. */
const HEADINGS_OF_0038 = ["What we are trying to achieve", "The measures that multiply into it", "The process for each measure", "The team", "What we do not know yet", "What good looks like", "Where the work is delivered"];

export { EXPECTED_TABLES };

const tableNames = async (): Promise<string[]> =>
  (
    await t.sql<{ table_name: string }[]>`
    select table_name from information_schema.tables
    where table_schema = 'flywheel' and table_type = 'BASE TABLE' order by table_name`
  ).map((r) => r.table_name);

const columnNames = async (table: string): Promise<string[]> =>
  (
    await t.sql<{ column_name: string }[]>`
    select column_name from information_schema.columns
    where table_schema = 'flywheel' and table_name = ${table} order by column_name`
  ).map((r) => r.column_name);

const indexNames = async (): Promise<string[]> =>
  (await t.sql<{ indexname: string }[]>`select indexname from pg_indexes where schemaname = 'flywheel' order by indexname`).map((r) => r.indexname);

/**
 * No drift: ask drizzle-kit to generate into a throwaway directory and assert it emitted nothing.
 *
 * Three things the CLI forces, each the reason for a line below:
 * - The directory is seeded with the package's `migrations/meta` first. drizzle-kit diffs the schema against the
 *   newest snapshot it finds there, so an empty output directory would make it re-emit the whole schema and the probe
 *   would prove nothing.
 * - `--out` on the command line puts the CLI into "params only" mode, where `dialect` and `schema` are suddenly
 *   missing and `schemaFilter` cannot be given at all (there is no flag for it) — so the override goes through a
 *   throwaway config file instead, which is also the only way to keep `schemaFilter: ["flywheel"]`.
 * - That config's `out` must be relative: the CLI prefixes `./` to whatever it is handed.
 *
 * `--name` is required by the CLI even when nothing is produced; the temp dir is removed either way.
 */
const noPendingMigrations = async (): Promise<boolean> => {
  const out = await mkdtemp(join(tmpdir(), "flywheel-drizzle-"));
  const cwd = fileURLToPath(new URL("..", import.meta.url));
  try {
    await cp(join(cwd, "migrations", "meta"), join(out, "meta"), { recursive: true });
    const config = join(out, "drift.config.ts");
    await writeFile(
      config,
      `import { defineConfig } from "drizzle-kit";\nexport default defineConfig({ dialect: "postgresql", schema: ${JSON.stringify(join(cwd, "src", "schema.ts"))}, out: ${JSON.stringify(relative(cwd, out))}, schemaFilter: ["flywheel"] });\n`,
    );
    execFileSync("pnpm", ["exec", "drizzle-kit", "generate", "--config", config, "--name", "drift_probe"], { cwd, stdio: "pipe" });
    return (await readdir(out)).filter((f) => f.endsWith(".sql")).length === 0;
  } finally {
    await rm(out, { recursive: true, force: true });
  }
};

function pgCode(err: unknown): string | undefined {
  let cursor: unknown = err;
  while (cursor instanceof Error) {
    const code = (cursor as Error & { code?: string }).code;
    if (code) return code;
    cursor = (cursor as Error & { cause?: unknown }).cause;
  }
  return undefined;
}

let t: TestDatabase;

beforeAll(async () => {
  // fresh: drop and recreate, so this file proves the migration applies to an empty database. The suffix keeps that
  // drop off the database the server suite shares — WITH (FORCE) would disconnect it mid-run.
  t = await createTestDatabase({ fresh: true, suffix: "migrate" });
});

/** A folder with the migrations up to the file with this index, so a test can use the schema of that time. */
async function migrationsThrough(last: number): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "flywheel-migrations-"));
  // The migrator reads the journal and the .sql files. The snapshots are 84 MB, and it never opens them.
  const journal = JSON.parse(await readFile(join(MIGRATIONS_DIR, "meta", "_journal.json"), "utf8")) as { entries: Array<{ idx: number; tag: string }> };
  const entries = journal.entries.filter((entry) => entry.idx <= last);
  await mkdir(join(dir, "meta"));
  await writeFile(join(dir, "meta", "_journal.json"), JSON.stringify({ ...journal, entries }));
  for (const entry of entries) await cp(join(MIGRATIONS_DIR, `${entry.tag}.sql`), join(dir, `${entry.tag}.sql`));
  return dir;
}

/**
 * A database with the schema before 0116. That file removed the 4 acts of the server's GitHub code from `act_kind`.
 * The data migrations 0067 and 0070 write those acts, so their tests run their statements here.
 */
let before0116: Promise<{ t: TestDatabase; dir: string }> | null = null;
const databaseBefore0116 = async (): Promise<TestDatabase> => {
  before0116 ??= migrationsThrough(115).then(async (dir) => ({ t: await createTestDatabase({ fresh: true, suffix: "before_0116", dir }), dir }));
  return (await before0116).t;
};

afterAll(async () => {
  await t.close();
  // A database that could not be made left nothing to close.
  const made = before0116 ? await before0116.catch(() => null) : null;
  if (made) {
    await made.t.close();
    await rm(made.dir, { recursive: true, force: true });
  }
});

describe("migrate", () => {
  it("0205 preserves account access for the active revision and matching prepared revisions", async () => {
    const dir = await migrationsThrough(204);
    const old = await createTestDatabase({fresh:true,suffix:"before_revision_accounts",dir});
    try {
      const installation = newId(), active = newId(), candidate = newId(), unrelated = newId(), release = newId(), connection = newId();
      // The account migration reads only the installation, its revisions, and the approved account.
      await old.sql.begin(async tx => {
        await tx.unsafe("set local session_replication_role=replica");
        await tx`insert into flywheel.tool_connections(id,company_id,application_id,name,transport) values(${connection},${newId()},${newId()},'GPU provider','rest_api')`;
        await tx`insert into flywheel.package_installations(id,company_id,team_id,business_function_id,active_revision_id)
          values(${installation},${newId()},${newId()},${newId()},${active})`;
        for (const id of [active,candidate,unrelated]) {
          const target = id === unrelated ? "other" : "gpu";
          await tx`insert into flywheel.package_installation_revisions(id,installation_id,release_id,selection,targets,definition)
            values (${id},${installation},${release},'{}',${JSON.stringify({renderer:target})},${JSON.stringify({bindings:[{component:"renderer",slot:"worker"}]})})`;
        }
        await tx`insert into flywheel.package_account_bindings(installation_id,slot,target_id,connection_id,scopes,max_cost_cents)
          values(${installation},'worker','gpu',${connection},'["submit"]',12)`;
      });
      await migrate(old.db);
      const previous = await old.db.select().from(packageAccountBindings);
      expect(previous).toMatchObject([{connectionId:connection,maxCostCents:12}]);
      const rows=await old.sql`select revision_id,connection_id,max_cost_cents from flywheel.package_revision_account_bindings`;
      expect(rows.map(r=>r.revision_id).sort()).toEqual([active,candidate].sort());
      expect(rows.every(r=>r.connection_id===connection && r.max_cost_cents===12)).toBe(true);
    } finally { await old.close(); await rm(dir,{force:true,recursive:true}); }
  });
  it("0086 drops each current first-use guardrail as a person's drop does, keeps a rule the person wrote, and a second run writes nothing", async () => {
    const statement = await readFile(join(MIGRATIONS_DIR, "0086_first_use_guardrail_dropped.sql"), "utf8");
    const [company, fn, guardrail, own, other] = [newId(), newId(), newId(), newId(), newId()];
    await t.sql.begin(async (tx) => {
      await tx.unsafe(`set local session_replication_role = replica`);
      const insert = (id: string, text: string, act: string, source: string) =>
        tx.unsafe(`insert into flywheel.rules (id, company_id, business_function_id, text, act, effect, source, status, created_by_kind, created_by_id) values ('${id}', '${company}', '${fn}', '${text}', '${act}', 'hold', '${source}', 'active', 'user', '${newId()}')`);
      await insert(guardrail, "Ask me the first time the team does a new kind of outside act.", "new_kind_of_act", "guardrail");
      await insert(own, "Ask me before the first post on a new account.", "new_kind_of_act", "person");
      await insert(other, "Ask me before you spend money or start a paid plan.", "spend", "guardrail");
      await tx.unsafe(statement);
      await tx.unsafe(statement);
      const rows = await tx.unsafe(`select id, act::text, status, retired_at is not null as retired, replaces_rule_id, created_by_kind::text from flywheel.rules where company_id = '${company}' order by created_at, id`);
      const byId = new Map(rows.map((row) => [row.id as string, row]));
      expect(byId.get(guardrail)).toMatchObject({ status: "active", retired: true });
      expect(byId.get(own)).toMatchObject({ status: "active", retired: false });
      expect(byId.get(other)).toMatchObject({ status: "active", retired: false });
      const dropped = rows.filter((row) => row.replaces_rule_id === guardrail);
      expect(dropped).toHaveLength(1);
      expect(dropped[0]).toMatchObject({ act: "new_kind_of_act", status: "dropped", retired: false, created_by_kind: "system" });
      await tx.unsafe(`delete from flywheel.rules where company_id = '${company}'`);
    });
  });

  it("creates every §5 table in schema flywheel", async () => {
    const rows = await t.sql<{ table_name: string }[]>`
      select table_name from information_schema.tables
      where table_schema = 'flywheel' and table_type = 'BASE TABLE' order by table_name`;
    expect(rows.map((r) => r.table_name)).toEqual(EXPECTED_TABLES);
  });

  /**
   * Every `CHECK … IN (…)` the live database holds, against the list `schema.ts` declares.
   *
   * This exists because of a defect it would have caught, and that nothing else did. Two branches each rewrote
   * `chat_endpoints_provider` from its own base — 0019 to ('slack','email'), 0020 to ('slack','discord',
   * 'telegram','teams') — and the second one applied silently removed the first one's provider. Nothing
   * conflicted in the merge, because the two never touched the same line of SQL; `drizzle-kit` was happy;
   * typecheck was happy; `EXPECTED_TABLES` was happy. An email install simply failed on a check constraint with
   * every line of its own code correct.
   *
   * A constraint rewritten wholesale by two branches is the shape that does this, so the assertion is
   * membership rather than exact text: the live constraint must accept every value the enum in `schema.ts`
   * names. A narrowing merge fails here instead of in production.
   */
  it("every value the code can store is a value the database accepts", async () => {
    const declared: Record<string, readonly string[]> = {
      chat_endpoints_provider: CHAT_PROVIDERS,
      chat_external_principals_provider: CHAT_PROVIDERS,
      aggregator_accounts_provider: AGGREGATOR_PROVIDERS,
    };
    const rows = await t.sql<{ conname: string; def: string }[]>`
      select conname, pg_get_constraintdef(oid) as def from pg_constraint
      where connamespace = 'flywheel'::regnamespace and contype = 'c' order by conname`;
    const found = new Map(rows.map((row) => [row.conname, row.def]));
    for (const [name, values] of Object.entries(declared)) {
      const def = found.get(name);
      expect(def, `${name} is not in the database`).toBeDefined();
      // Named one at a time so a failure says which value went missing rather than printing two SQL strings.
      for (const value of values) expect(def, `${name} must accept '${value}'`).toContain(`'${value}'`);
    }
  });

  it("is idempotent", async () => {
    await expect(migrate(t.db)).resolves.toBeUndefined();
  });

  it("gives agents the heartbeat default and task_status the labels of the shared list", async () => {
    const [col] = await t.sql<{ column_default: string }[]>`select column_default from information_schema.columns where table_schema = 'flywheel' and table_name = 'agents' and column_name = 'heartbeat'`;
    // Postgres re-serializes the jsonb default with spaces after the colons.
    expect(col?.column_default).toMatch(/"maxConcurrentRuns":\s*1/);
    const labels = await t.sql<{ enumlabel: string }[]>`select e.enumlabel from pg_enum e join pg_type ty on ty.oid = e.enumtypid join pg_namespace n on n.oid = ty.typnamespace where n.nspname = 'flywheel' and ty.typname = 'task_status' order by e.enumsortorder`;
    expect(labels.map((l) => l.enumlabel)).toEqual([...TASK_STATUSES]);
  });

  it("creates the governance and money tables, the partial unique index, and the pause and permission columns", async () => {
    const tables = await t.sql<{ table_name: string }[]>`
      select table_name from information_schema.tables where table_schema = 'flywheel' and table_name in
      ('task_interactions','budget_policies','budget_reservations','budget_incidents','cost_events','run_usage_receipts','supervisor_actions')
      order by table_name`;
    expect(tables.map((r) => r.table_name)).toEqual([
      "budget_incidents", "budget_policies", "budget_reservations", "cost_events",
      "run_usage_receipts", "supervisor_actions", "task_interactions",
    ]);
    const [open] = await t.sql<{ indexdef: string }[]>`select indexdef from pg_indexes where schemaname = 'flywheel' and indexname = 'budget_incidents_open_unique'`;
    expect(open?.indexdef).toMatch(/WHERE \(status = 'open'/);
    const cols = await t.sql<{ table_name: string; column_name: string }[]>`select table_name, column_name from information_schema.columns where table_schema = 'flywheel' and column_name in ('pause_reason','permissions','source_trust') order by table_name, column_name`;
    expect(cols.map((c) => `${c.table_name}.${c.column_name}`)).toEqual(["agents.pause_reason", "agents.permissions", "companies.pause_reason", "documents.source_trust", "task_comments.source_trust"]);
    const labels = await t.sql<{ enumlabel: string }[]>`select e.enumlabel from pg_enum e join pg_type ty on ty.oid = e.enumtypid join pg_namespace n on n.oid = ty.typnamespace where n.nspname = 'flywheel' and ty.typname = 'task_activity_kind'`;
    expect(labels.map((l) => l.enumlabel)).toEqual(expect.arrayContaining(["approval_requested", "approval_decided", "question_asked", "question_answered", "budget_incident", "supervisor_action", "promoted"]));
    const wakeLabels = await t.sql<{ enumlabel: string }[]>`select e.enumlabel from pg_enum e join pg_type ty on ty.oid = e.enumtypid join pg_namespace n on n.oid = ty.typnamespace where n.nspname = 'flywheel' and ty.typname = 'wake_reason'`;
    expect(wakeLabels.map((l) => l.enumlabel)).toContain("question_answered");
    expect(wakeLabels.map((l) => l.enumlabel).sort()).toEqual([...WakeReason.options].sort());
  });

  it("seeds exactly one operator user and leaves it alone afterwards", async () => {
    const first = await seed(t.db);
    expect(first.created).toBe(false); // createTestDatabase already seeded
    expect(first.userId).toBe(t.operatorId);
    const all = await t.db.select().from(users);
    expect(all).toHaveLength(1);
    expect(all[0]?.displayName).toBe(OPERATOR_DISPLAY_NAME);
  });
});

describe("constraints", () => {
  const company = () => ({
    id: newId(),
    slug: `acme-${newId().slice(-6)}`,
    name: "Acme",
    settings: { disposition: { skepticism: 3, literalism: 3, empathy: 3 } },
    taskKey: "ACME",
  });

  beforeEach(async () => {
    await t.reset();
  });

  it("enforces the actor pair (both set or both null)", async () => {
    const c = company();
    await t.db.insert(companies).values(c);
    const half = { id: newId(), companyId: c.id, identifier: "ACME-1", title: "Video 1", assigneeKind: "user" as const, assigneeId: null };
    await expect(t.db.insert(tasks).values(half)).rejects.toSatisfy((err) => pgCode(err) === "23514");
    await expect(t.db.insert(tasks).values({ ...half, assigneeId: t.operatorId })).resolves.toBeDefined();
    await expect(t.db.insert(tasks).values({ ...half, id: newId(), identifier: "ACME-2", assigneeKind: null, assigneeId: null })).resolves.toBeDefined();
  });

  it("enforces unique company slugs and unique agent slugs per company", async () => {
    const c = company();
    await t.db.insert(companies).values(c);
    await expect(t.db.insert(companies).values({ ...c, id: newId() })).rejects.toSatisfy((err) => pgCode(err) === "23505");
    const agent = { id: newId(), companyId: c.id, slug: "writer", name: "Writer", title: "Writer", avatarSeed: "w" };
    await t.db.insert(agents).values(agent);
    await expect(t.db.insert(agents).values({ ...agent, id: newId() })).rejects.toSatisfy((err) => pgCode(err) === "23505");
  });

  it("rejects a malformed task key", async () => {
    await expect(t.db.insert(companies).values({ ...company(), taskKey: "ab" })).rejects.toSatisfy((err) => pgCode(err) === "23514");
  });

  it("defaults a new agent to active and general and a new task to todo, and the agent_role enum lists the twelve roles; a hire by an agent can be pending_approval", async () => {
    const c = company();
    await t.db.insert(companies).values(c);
    const [agent] = await t.db.insert(agents).values({ id: newId(), companyId: c.id, slug: "ceo", name: "CEO", title: "Chief Executive Officer", avatarSeed: "c" }).returning();
    expect(agent?.status).toBe("active");
    expect(agent?.role).toBe("general");
    const [task] = await t.db.insert(tasks).values({ id: newId(), companyId: c.id, identifier: "ACME-1", title: "First" }).returning();
    expect(task?.status).toBe("todo");
    const labels = await t.sql<{ enumlabel: string }[]>`
      select e.enumlabel from pg_enum e
      join pg_type ty on ty.oid = e.enumtypid
      join pg_namespace n on n.oid = ty.typnamespace
      where n.nspname = 'flywheel' and ty.typname = 'agent_role'
      order by e.enumsortorder`;
    expect(labels.map((row) => row.enumlabel)).toEqual([...AGENT_ROLES]);
    // P1: the status an agent's hire lands in, and the column that records who asked for it.
    const statuses = await t.sql<{ enumlabel: string }[]>`
      select e.enumlabel from pg_enum e
      join pg_type ty on ty.oid = e.enumtypid
      join pg_namespace n on n.oid = ty.typnamespace
      where n.nspname = 'flywheel' and ty.typname = 'agent_status'`;
    expect(statuses.map((row) => row.enumlabel)).toContain("pending_approval");
    const [hire] = await t.db
      .insert(agents)
      .values({ id: newId(), companyId: c.id, slug: "engineer", name: "Engineer", title: "Engineer", avatarSeed: "e", status: "pending_approval", hiredByAgentId: agent!.id })
      .returning();
    expect(hire).toMatchObject({ status: "pending_approval", hiredByAgentId: agent!.id });
  });

  it("keeps one secret per company and key, rejects a malformed key, and cascades on company delete", async () => {
    const c = company();
    await t.db.insert(companies).values(c);
    const row = { id: newId(), companyId: c.id, key: "ANTHROPIC_API_KEY", ciphertext: "v1:a:b:c" };
    await t.db.insert(companySecrets).values(row);
    await expect(t.db.insert(companySecrets).values({ ...row, id: newId() })).rejects.toSatisfy((err) => pgCode(err) === "23505");
    await expect(t.db.insert(companySecrets).values({ ...row, id: newId(), key: "lower_case" })).rejects.toSatisfy((err) => pgCode(err) === "23514");
    await t.db.delete(companies).where(raw`${companies.id} = ${c.id}`);
    expect(await t.db.select().from(companySecrets)).toHaveLength(0);
  });

  it("cascades a company delete to its agents", async () => {
    const c = company();
    await t.db.insert(companies).values(c);
    await t.db.insert(agents).values({ id: newId(), companyId: c.id, slug: "writer", name: "Writer", title: "Writer", avatarSeed: "w" });
    await t.db.delete(companies).where(raw`${companies.id} = ${c.id}`);
    expect(await t.db.select().from(agents)).toHaveLength(0);
  });
});

describe("secrets and tool access", () => {
  it("creates every P5a table in the flywheel schema", async () => {
    // Belt and braces: EXPECTED_TABLES above already asserts the whole list by equality, so this one exists to
    // name P5a's twenty-two in the failure message when the equality diff is 59 names long and unreadable.
    expect(await tableNames()).toEqual(
      expect.arrayContaining([
        "company_secret_versions", "company_secret_bindings", "company_secret_proposals", "secret_access_events",
        "secret_provider_configs", "user_secret_definitions",
        "tool_applications", "tool_connections", "tool_catalog_entries", "tool_profiles", "tool_profile_entries",
        "tool_profile_bindings", "tool_policies", "connection_grants", "connection_grant_delegations",
        "tool_invocations", "tool_call_events", "tool_action_requests", "tool_rate_limit_counters",
        "tool_runtime_slots", "tool_stdio_templates", "tool_access_audit_events",
      ]),
    );
  });

  it("keeps the current ciphertext on company_secrets and adds the columns a version history needs", async () => {
    const columns = await columnNames("company_secrets");
    expect(columns).toEqual(expect.arrayContaining(["ciphertext", "name", "description", "scope", "provider", "latest_version", "fingerprint", "last_rotated_at", "last_used_at", "owner_user_id", "user_secret_definition_id"]));
  });

  it("an approval-gated call has somewhere to keep its sealed arguments", async () => {
    // Task 10 needs this column and cannot add it without a second migration; it ships in 0008 or not at all.
    expect(await columnNames("tool_action_requests")).toEqual(expect.arrayContaining(["canonical_arguments_hash", "sealed_arguments", "signature", "arguments_preview", "expires_at"]));
  });

  it("refuses two active secrets with the same key in a company, and two connections with the same name", async () => {
    const indexes = await indexNames();
    expect(indexes).toEqual(expect.arrayContaining(["company_secrets_company_key_unique", "company_secrets_user_key_unique", "tool_connections_company_name_uq", "tool_applications_company_key_uq", "tool_rate_limit_counters_window_uq"]));
  });

  it("the Drizzle schema and the applied migrations agree (no drift)", async () => {
    await expect(noPendingMigrations()).resolves.toBe(true);
  });
});

describe("0009 environments and sandboxes", () => {
  it("0009 gives every company exactly one local environment slot and one default slot", async () => {
    const indexes = await t.sql<{ indexname: string }[]>`
      select indexname from pg_indexes where schemaname = 'flywheel' and tablename = 'environments' order by indexname
    `;
    expect(indexes.map((r) => r.indexname)).toEqual(
      expect.arrayContaining(["environments_company_default_uq", "environments_company_local_uq", "environments_company_name_uq"]),
    );
  });

  it("0009 keeps a lease row when its environment is deleted, because the row is the teardown reference", async () => {
    const [column] = await t.sql<{ delete_rule: string }[]>`
      select rc.delete_rule
      from information_schema.referential_constraints rc
      join information_schema.key_column_usage kcu on kcu.constraint_name = rc.constraint_name
      where kcu.table_schema = 'flywheel' and kcu.table_name = 'environment_leases' and kcu.column_name = 'environment_id'
    `;
    expect(column?.delete_rule).toBe("SET NULL");
  });
});

describe("0021 the inbound public MCP server", () => {
  it("makes a grant name a user, so an inbound caller cannot be a subject of its own", async () => {
    const columns = await columnNames("public_mcp_grants");
    expect(columns).toEqual(expect.arrayContaining(["company_id", "user_id", "client_id", "scopes", "consent_shown", "revoked_at"]));
    // The point of the whole design, asserted as a schema fact: there is no permission, role, claim or boundary
    // column on a grant. If one is ever added, this fails and whoever added it has to say why the subject's own
    // authority was not enough.
    expect(columns.filter((c) => /permission|role|claim|boundary|preset/.test(c))).toEqual([]);
    // Not nullable: a grant with nobody behind it is a principal of its own, which is the thing this refuses to be.
    const [userId] = await t.sql<{ is_nullable: string }[]>`
      select is_nullable from information_schema.columns
      where table_schema = 'flywheel' and table_name = 'public_mcp_grants' and column_name = 'user_id'`;
    expect(userId?.is_nullable).toBe("NO");
  });

  it("makes PKCE a schema fact: the challenge is not nullable and there is no method column to say 'plain'", async () => {
    const [challenge] = await t.sql<{ is_nullable: string }[]>`
      select is_nullable from information_schema.columns
      where table_schema = 'flywheel' and table_name = 'public_mcp_requests' and column_name = 'code_challenge'`;
    expect(challenge?.is_nullable).toBe("NO");
    expect(await columnNames("public_mcp_requests")).not.toContain("code_challenge_method");
  });

  it("stores a token as a hash and nothing else, with a kind the check constraint pins", async () => {
    const columns = await columnNames("public_mcp_tokens");
    expect(columns).toEqual(expect.arrayContaining(["token_hash", "kind", "expires_at", "used_at", "revoked_at"]));
    // No column a plaintext could be put in, by any name. A token that can be read back is a token that leaks.
    expect(columns.filter((c) => /^(token|access_token|refresh_token|secret|plaintext)$/.test(c))).toEqual([]);
    expect(await indexNames()).toEqual(expect.arrayContaining(["public_mcp_tokens_token_hash_unique", "public_mcp_requests_code_hash_uq"]));
  });
});

describe("0001 teams, business functions, their types and their promises", () => {
  it("gives a business function one team it cannot be without, and the seven traits as columns", async () => {
    const [team] = await t.sql<{ is_nullable: string }[]>`
      select is_nullable from information_schema.columns
      where table_schema = 'flywheel' and table_name = 'business_functions' and column_name = 'team_id'`;
    // Decision 1: one team owns a function. A nullable column would make a function nobody owns legal.
    expect(team?.is_nullable).toBe("NO");
    expect(await columnNames("business_functions")).toEqual(
      expect.arrayContaining(["reviewable_output", "owed_to_a_person", "has_stages", "waits_outside", "has_window", "has_arms", "many_instances"]),
    );
  });

  it("keeps timing in one table with a kind, one row per function, and a size limit per type", async () => {
    // Decision 2: one table. The columns the kind does not use are nullable.
    expect(await columnNames("commitments")).toEqual(
      expect.arrayContaining(["kind", "times", "timezone", "count", "period_minutes", "within_minutes", "wip_cap"]),
    );
    const nullable = await t.sql<{ column_name: string; is_nullable: string }[]>`
      select column_name, is_nullable from information_schema.columns
      where table_schema = 'flywheel' and table_name = 'commitments' and column_name in ('timezone', 'count', 'period_minutes', 'within_minutes', 'wip_cap')`;
    expect(nullable.every((row) => row.is_nullable === "YES")).toBe(true);
    expect(await indexNames()).toEqual(expect.arrayContaining(["teams_company_slug_uq", "business_functions_company_slug_uq", "deliverable_types_function_key_uq", "commitment_slots_function_at_uq"]));
    // Decision 3: the limit is a column on the type, so there is no one number for a video and an invoice.
    expect(await columnNames("deliverable_types")).toEqual(expect.arrayContaining(["key", "label", "fields", "completed_by", "max_bytes", "is_deliverable"]));
  });

  it("links a task to its function and its work product, and the work product carries the stage", async () => {
    expect(await columnNames("tasks")).toEqual(expect.arrayContaining(["business_function_id", "work_product_id", "work_product_stage_id"]));
    for (const gone of ["deliverable_type_id", "stage_id", "entered_stage_at"]) expect(await columnNames("tasks")).not.toContain(gone);
    expect(await columnNames("work_products")).toEqual(expect.arrayContaining(["type_id", "stage_id", "entered_stage_at"]));
    expect(await columnNames("pipelines")).toEqual(expect.arrayContaining(["business_function_id"]));
    expect(await columnNames("pipelines")).not.toContain("next_case_number");
    expect(await columnNames("companies")).not.toContain("next_case_number");
    expect(await columnNames("access_requests")).not.toContain("case_id");
    expect(await columnNames("agents")).toEqual(expect.arrayContaining(["team_id"]));
  });

  it("refuses a skipped slot with no reason, and a second record of the same slot", async () => {
    await t.reset();
    const c = { id: newId(), slug: `acme-${newId().slice(-6)}`, name: "Acme", settings: { disposition: { skepticism: 3, literalism: 3, empathy: 3 } }, taskKey: "ACME" };
    await t.db.insert(companies).values(c);
    const teamId = newId();
    await t.sql`insert into flywheel.teams (id, company_id, name, slug) values (${teamId}, ${c.id}, 'Media Network', 'media-network')`;
    const functionId = newId();
    await t.sql`
      insert into flywheel.business_functions (id, company_id, team_id, name, slug)
      values (${functionId}, ${c.id}, ${teamId}, 'Example channel', 'example-channel')`;
    const slot = "2026-10-28T18:00:00.000Z";
    await expect(t.sql`
      insert into flywheel.commitment_slots (id, company_id, business_function_id, slot_at, status)
      values (${newId()}, ${c.id}, ${functionId}, ${slot}, 'skipped')`).rejects.toSatisfy((err) => pgCode(err) === "23514");
    await expect(t.sql`
      insert into flywheel.commitment_slots (id, company_id, business_function_id, slot_at, status, reason)
      values (${newId()}, ${c.id}, ${functionId}, ${slot}, 'skipped', 'nothing was approved by 18:00')`).resolves.toBeDefined();
    await expect(t.sql`
      insert into flywheel.commitment_slots (id, company_id, business_function_id, slot_at, status, reason)
      values (${newId()}, ${c.id}, ${functionId}, ${slot}, 'filled', '')`).rejects.toSatisfy((err) => pgCode(err) === "23505");
    // A function belongs to one team, and losing the team takes the function with it.
    await t.sql`delete from flywheel.teams where id = ${teamId}`;
    expect(await t.sql`select id from flywheel.business_functions where id = ${functionId}`).toHaveLength(0);
  });

  it("the Drizzle schema and the applied migrations agree (no drift)", async () => {
    await expect(noPendingMigrations()).resolves.toBe(true);
  });
});

describe("0003 the fact store and the KPIs", () => {
  /** One company, one team, one function and one measure, as raw rows. The service layer is tested elsewhere. */
  async function aMeasure(): Promise<{ companyId: string; functionId: string; measureId: string }> {
    await t.reset();
    const c = { id: newId(), slug: `acme-${newId().slice(-6)}`, name: "Acme", settings: { disposition: { skepticism: 3, literalism: 3, empathy: 3 } }, taskKey: "ACME" };
    await t.db.insert(companies).values(c);
    const teamId = newId();
    await t.sql`insert into flywheel.teams (id, company_id, name, slug) values (${teamId}, ${c.id}, 'Media Network', 'media-network')`;
    const functionId = newId();
    await t.sql`
      insert into flywheel.business_functions (id, company_id, team_id, name, slug)
      values (${functionId}, ${c.id}, ${teamId}, 'Example channel', 'example-channel')`;
    const measureId = newId();
    await t.sql`
      insert into flywheel.measures (id, company_id, business_function_id, key, name, source, from_name, origin, read_at_clock)
      values (${measureId}, ${c.id}, ${functionId}, 'video-views', 'Video views', 'browser', 'YouTube Studio', 'https://studio.youtube.com', '07:00')`;
    return { companyId: c.id, functionId, measureId };
  }

  it("accepts every source the code can store, including the page read", async () => {
    const labels = await t.sql<{ enumlabel: string }[]>`
      select e.enumlabel from pg_enum e
      join pg_type ty on ty.oid = e.enumtypid
      join pg_namespace n on n.oid = ty.typnamespace
      where n.nspname = 'flywheel' and ty.typname = 'report_source'
      order by e.enumsortorder`;
    // Exact equality: a value the shared list names and the database does not is a write that fails at runtime.
    expect(labels.map((row) => row.enumlabel)).toEqual([...REPORT_SOURCES]);
    const units = await t.sql<{ enumlabel: string }[]>`
      select e.enumlabel from pg_enum e
      join pg_type ty on ty.oid = e.enumtypid
      join pg_namespace n on n.oid = ty.typnamespace
      where n.nspname = 'flywheel' and ty.typname = 'measure_unit'
      order by e.enumsortorder`;
    expect(units.map((row) => row.enumlabel)).toEqual([...MEASURE_UNITS]);
  });

  it("names each measure once per function, and keeps the reading time apart from the writing time", async () => {
    const { companyId, functionId, measureId } = await aMeasure();
    await expect(t.sql`
      insert into flywheel.measures (id, company_id, business_function_id, key, name, source, origin)
      values (${newId()}, ${companyId}, ${functionId}, 'video-views', 'Video views again', 'browser', 'https://studio.youtube.com')`).rejects.toSatisfy((err) => pgCode(err) === "23505");
    // Two readings of one measure, at two reading times. Both survive, and neither edits the other.
    const older = "2026-10-27T12:00:00.000Z";
    const newer = "2026-10-28T12:00:00.000Z";
    for (const readAt of [older, newer]) {
      await t.sql`
        insert into flywheel.facts (id, company_id, measure_id, business_function_id, value, source, read_at)
        values (${newId()}, ${companyId}, ${measureId}, ${functionId}, 22140, 'browser', ${readAt})`;
    }
    const rows = await t.sql<{ read_at: string; created_at: string }[]>`select read_at, created_at from flywheel.facts order by read_at`;
    expect(rows).toHaveLength(2);
    // `read_at` is when the number was true and `created_at` is when we wrote it. Both readings were written now.
    expect(new Date(rows[0]!.read_at).toISOString()).toBe(older);
    expect(new Date(rows[0]!.created_at).getTime()).toBeGreaterThan(new Date(rows[0]!.read_at).getTime());
    expect(await indexNames()).toEqual(expect.arrayContaining(["facts_measure_read_at_idx", "measures_function_key_uq", "kpis_function_key_uq"]));
  });

  it("refuses a fact with half an actor, and a ratio KPI with no denominator", async () => {
    const { companyId, functionId, measureId } = await aMeasure();
    await expect(t.sql`
      insert into flywheel.facts (id, company_id, measure_id, business_function_id, value, source, read_at, recorded_by_kind)
      values (${newId()}, ${companyId}, ${measureId}, ${functionId}, 1, 'agent', now(), 'agent')`).rejects.toSatisfy((err) => pgCode(err) === "23514");
    await expect(t.sql`
      insert into flywheel.kpis (id, company_id, business_function_id, key, name, measure_id, combine)
      values (${newId()}, ${companyId}, ${functionId}, 'views', 'Views', ${measureId}, 'ratio')`).rejects.toSatisfy((err) => pgCode(err) === "23514");
    await expect(t.sql`
      insert into flywheel.kpis (id, company_id, business_function_id, key, name, measure_id, combine, ratio_denominator_measure_id)
      values (${newId()}, ${companyId}, ${functionId}, 'views', 'Views', ${measureId}, 'ratio', ${measureId})`).resolves.toBeDefined();
    // Losing the function takes its measures, its KPIs and every reading with it.
    await t.sql`delete from flywheel.business_functions where id = ${functionId}`;
    expect(await t.sql`select id from flywheel.measures where id = ${measureId}`).toHaveLength(0);
    expect(await t.sql`select id from flywheel.kpis where business_function_id = ${functionId}`).toHaveLength(0);
  });

  /**
   * 0004: a page read names its page.
   *
   * The server grants `browser` by comparing the page the measure names to the origin the agent's browser is
   * on. A row that says `browser` and names no page could never be checked, so the table refuses one.
   */
  it("refuses a measure read in the browser that names no page", async () => {
    const { companyId, functionId } = await aMeasure();
    await expect(t.sql`
      insert into flywheel.measures (id, company_id, business_function_id, key, name, source)
      values (${newId()}, ${companyId}, ${functionId}, 'engaged-views', 'Engaged views', 'browser')`).rejects.toSatisfy((err) => pgCode(err) === "23514");
    // Every other source needs no page: nobody reads a count on one.
    await expect(t.sql`
      insert into flywheel.measures (id, company_id, business_function_id, key, name, source)
      values (${newId()}, ${companyId}, ${functionId}, 'videos-published', 'Videos published', 'count')`).resolves.toBeDefined();
  });

  it("the Drizzle schema and the applied migrations agree (no drift)", async () => {
    await expect(noPendingMigrations()).resolves.toBe(true);
  });
});

describe("0006 one stop table, and rules in its place", () => {
  /** Task 1.4: a rule holds a deliverable, so the stops table and its setting type are gone. */
  it("has dropped the stops table and its setting type", async () => {
    expect(await tableNames()).not.toContain("stops");
    const types = await t.sql<{ typname: string }[]>`
      select ty.typname from pg_type ty join pg_namespace n on n.oid = ty.typnamespace
      where n.nspname = 'flywheel' and ty.typname = 'stop_setting'`;
    expect(types).toHaveLength(0);
  });

  /** A rule's act, source and status are Postgres types. Each one must hold the same labels as the shared list. */
  it("carries the act kinds, the rule effects, the rule sources and the rule statuses the code can store", async () => {
    const labelsOf = async (type: string) =>
      (
        await t.sql<{ enumlabel: string }[]>`
        select e.enumlabel from pg_enum e
        join pg_type ty on ty.oid = e.enumtypid
        join pg_namespace n on n.oid = ty.typnamespace
        where n.nspname = 'flywheel' and ty.typname = ${type}
        order by e.enumsortorder`
      ).map((row) => row.enumlabel);
    expect(await labelsOf("act_kind")).toEqual([...ACT_KINDS]);
    expect(await labelsOf("rule_effect")).toEqual([...RULE_EFFECTS]);
    expect(await labelsOf("rule_source")).toEqual([...RULE_SOURCES]);
    expect(await labelsOf("rule_status")).toEqual([...RULE_STATUSES]);
  });

  /** A person's setting for one tool is a Postgres type. It holds the same labels as the shared list. */
  it("carries the tool permissions the code can store, and a column for the annotations of a catalog tool", async () => {
    const labels = await t.sql<{ enumlabel: string }[]>`
      select e.enumlabel from pg_enum e
      join pg_type ty on ty.oid = e.enumtypid
      join pg_namespace n on n.oid = ty.typnamespace
      where n.nspname = 'flywheel' and ty.typname = 'tool_permission'
      order by e.enumsortorder`;
    expect(labels.map((row) => row.enumlabel)).toEqual([...TOOL_PERMISSIONS]);
    expect(await columnNames("tool_permissions")).toEqual(expect.arrayContaining(["company_id", "business_function_id", "connection_id", "tool_name", "permission", "set_by_kind", "set_by_id"]));
    expect(await columnNames("tool_catalog_entries")).toContain("annotations");
  });

  /** P5 leaves one approval mechanism on an act. The per-edge flag nothing consulted is gone. */
  it("has dropped the transition flag that nothing consulted", async () => {
    expect(await columnNames("pipeline_transitions")).not.toContain("requires_approval");
  });

  it("the Drizzle schema and the applied migrations agree (no drift)", async () => {
    await expect(noPendingMigrations()).resolves.toBe(true);
  });
});

describe("one person in open source", () => {
  it("gives the seeded operator a handle, so a profile URL exists before anyone has signed in", async () => {
    const [operator] = await t.sql<{ slug: string; display_name: string }[]>`
      select slug, display_name from flywheel.users order by created_at, id limit 1`;
    expect(operator?.display_name).toBe(OPERATOR_DISPLAY_NAME);
    expect(operator?.slug).toMatch(/^[a-z0-9][a-z0-9-]*$/);
  });

  it("treats two spellings of one address as one person, and still allows users with no address at all", async () => {
    const a = newId();
    await t.db.insert(users).values({ id: a, slug: `case-a-${a.slice(0, 8)}`, displayName: "Case A", email: "Dana@Example.com", avatarSeed: a });
    const b = newId();
    await expect(
      t.db.insert(users).values({ id: b, slug: `case-b-${b.slice(0, 8)}`, displayName: "Case B", email: "dana@example.com", avatarSeed: b }),
    ).rejects.toThrow();
    // Two users with no address are two users: the index is partial, which is what lets the local operator exist.
    const c = newId();
    const d = newId();
    await t.db.insert(users).values({ id: c, slug: `none-c-${c.slice(0, 8)}`, displayName: "None C", email: null, avatarSeed: c });
    await expect(
      t.db.insert(users).values({ id: d, slug: `none-d-${d.slice(0, 8)}`, displayName: "None D", email: null, avatarSeed: d }),
    ).resolves.toBeDefined();
  });

  it("gives each cloud user id at most one row, and lets every open-source row have none", async () => {
    const a = newId();
    await t.db.insert(users).values({ id: a, slug: `ext-a-${a.slice(0, 8)}`, displayName: "External A", externalId: "cloud-user-1", avatarSeed: a });
    const b = newId();
    await expect(t.db.insert(users).values({ id: b, slug: `ext-b-${b.slice(0, 8)}`, displayName: "External B", externalId: "cloud-user-1", avatarSeed: b })).rejects.toThrow();
    const [operator] = await t.sql<{ external_id: string | null }[]>`select external_id from flywheel.users order by created_at, id limit 1`;
    expect(operator?.external_id).toBeNull();
  });

  // The table list test above already fails on a people table that comes back. This one checks their types.
  it("has dropped the types of the removed people tables", async () => {
    const types = await t.sql<{ typname: string }[]>`
      select ty.typname from pg_type ty join pg_namespace n on n.oid = ty.typnamespace where n.nspname = 'flywheel'`;
    for (const type of ["member_role", "invite_type", "join_request_kind", "join_request_status", "instance_role", "cli_auth_status", "resource_kind", "verification_purpose"]) {
      expect(types.map((row) => row.typname), type).not.toContain(type);
    }
  });

  it("the Drizzle schema and the applied migrations agree (no drift)", async () => {
    await expect(noPendingMigrations()).resolves.toBe(true);
  });

  /** A server reloaded with new code asks this before its first query, so it must agree with what the migrator did. */
  it("knows which migrations are pending: none after migrate, and one the journal names that the database has not seen", async () => {
    expect(await pendingMigrations(t.db)).toEqual([]);
    const dir = await mkdtemp(join(tmpdir(), "flywheel-journal-"));
    try {
      await cp(join(MIGRATIONS_DIR, "meta"), join(dir, "meta"), { recursive: true });
      const journal = JSON.parse(await readFile(join(dir, "meta", "_journal.json"), "utf8")) as { entries: Array<{ idx: number; version: string; when: number; tag: string; breakpoints: boolean }> };
      const last = journal.entries.at(-1)!;
      journal.entries.push({ idx: last.idx + 1, version: last.version, when: last.when + 1000, tag: "9999_not_yet", breakpoints: true });
      await writeFile(join(dir, "meta", "_journal.json"), JSON.stringify(journal));
      expect(await pendingMigrations(t.db, { dir })).toEqual(["9999_not_yet"]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

/** The UPDATE statements of one migration file, in file order. */
async function fillStatementsOf(fileName: string): Promise<string[]> {
  const file = await readFile(join(MIGRATIONS_DIR, fileName), "utf8");
  return file
    .split("--> statement-breakpoint")
    .map((s) =>
      s
        .split("\n")
        .filter((line) => !line.trim().startsWith("--"))
        .join("\n")
        .trim(),
    )
    .filter((s) => /^UPDATE\b/i.test(s));
}

/** Every statement of one custom migration file, in file order, with its comment lines dropped. */
async function customStatements(fileName: string): Promise<string[]> {
  const file = await readFile(join(MIGRATIONS_DIR, fileName), "utf8");
  return file
    .split("--> statement-breakpoint")
    .map((s) =>
      s
        .split("\n")
        .filter((line) => !line.trim().startsWith("--"))
        .join("\n")
        .trim(),
    )
    .filter((s) => s.length > 0);
}

describe("0035 functional teams", () => {
  /** The UPDATE statements of 0035, in file order. They fill the two columns and move the old SEO key. */
  const fillStatements = (): Promise<string[]> => fillStatementsOf("0035_functional_teams.sql");

  it("0035 gives a function its lead and an agent its function, and fills both from the team", async () => {
    expect(await columnNames("business_functions")).toContain("lead_agent_id");
    expect(await columnNames("agents")).toContain("business_function_id");
  });

  it("0035 fills the lead and the agents of a team with one function, and moves the old SEO key", async () => {
    await t.reset();
    const c = { id: newId(), slug: `acme-${newId().slice(-6)}`, name: "Acme", settings: { disposition: { skepticism: 3, literalism: 3, empathy: 3 } }, taskKey: "ACME" };
    await t.db.insert(companies).values(c);

    // Team A has a lead, two agents and one function.
    const leadId = newId();
    const writerId = newId();
    await t.db.insert(agents).values([
      { id: leadId, companyId: c.id, slug: "lead", name: "Lead", title: "Lead", avatarSeed: "l" },
      { id: writerId, companyId: c.id, slug: "writer", name: "Writer", title: "Writer", avatarSeed: "w" },
    ]);
    const teamA = newId();
    await t.sql`insert into flywheel.teams (id, company_id, name, slug, lead_agent_id) values (${teamA}, ${c.id}, 'Marketing', 'marketing', ${leadId})`;
    await t.sql`update flywheel.agents set team_id = ${teamA} where id in (${leadId}, ${writerId})`;
    const seoId = newId();
    await t.sql`
      insert into flywheel.business_functions (id, company_id, team_id, name, slug, solution_key)
      values (${seoId}, ${c.id}, ${teamA}, 'SEO', 'seo', 'grow-organic-traffic')`;

    // Team B has one agent and two functions.
    const otherId = newId();
    await t.db.insert(agents).values({ id: otherId, companyId: c.id, slug: "other", name: "Other", title: "Other", avatarSeed: "o" });
    const teamB = newId();
    await t.sql`insert into flywheel.teams (id, company_id, name, slug) values (${teamB}, ${c.id}, 'Sales', 'sales')`;
    await t.sql`update flywheel.agents set team_id = ${teamB} where id = ${otherId}`;
    await t.sql`
      insert into flywheel.business_functions (id, company_id, team_id, name, slug)
      values (${newId()}, ${c.id}, ${teamB}, 'Outbound', 'outbound'), (${newId()}, ${c.id}, ${teamB}, 'Renewals', 'renewals')`;

    const statements = await fillStatements();
    expect(statements).toHaveLength(3);
    // Run the fill twice. The second run must change nothing.
    for (let pass = 0; pass < 2; pass++) {
      for (const statement of statements) await t.db.execute(raw.raw(statement));
    }

    const [seo] = await t.sql<{ lead_agent_id: string | null; solution_key: string }[]>`
      select lead_agent_id, solution_key from flywheel.business_functions where id = ${seoId}`;
    expect(seo?.lead_agent_id).toBe(leadId);
    expect(seo?.solution_key).toBe("automate-seo-strategy");

    const rows = await t.sql<{ id: string; business_function_id: string | null }[]>`
      select id, business_function_id from flywheel.agents where company_id = ${c.id}`;
    const functionOf = new Map(rows.map((r) => [r.id, r.business_function_id]));
    expect(functionOf.get(leadId)).toBe(seoId);
    expect(functionOf.get(writerId)).toBe(seoId);
    // Team B has two functions, so the fill cannot choose one for its agent.
    expect(functionOf.get(otherId)).toBeNull();

    const teamBLeads = await t.sql<{ lead_agent_id: string | null }[]>`
      select lead_agent_id from flywheel.business_functions where team_id = ${teamB}`;
    expect(teamBLeads.every((r) => r.lead_agent_id === null)).toBe(true);
    expect(await t.sql`select id from flywheel.business_functions where solution_key = 'grow-organic-traffic'`).toHaveLength(0);
  });

  it("0035 sets a function's lead to null when the lead agent is deleted, and an agent's function to null when the function is deleted", async () => {
    const rules = await t.sql<{ table_name: string; column_name: string; delete_rule: string }[]>`
      select kcu.table_name, kcu.column_name, rc.delete_rule
      from information_schema.referential_constraints rc
      join information_schema.key_column_usage kcu on kcu.constraint_name = rc.constraint_name
      where kcu.table_schema = 'flywheel'
        and ((kcu.table_name = 'business_functions' and kcu.column_name = 'lead_agent_id')
          or (kcu.table_name = 'agents' and kcu.column_name = 'business_function_id'))`;
    expect(rules.map((r) => r.delete_rule)).toEqual(["SET NULL", "SET NULL"]);
  });

  it("the Drizzle schema and the applied migrations agree (no drift)", async () => {
    await expect(noPendingMigrations()).resolves.toBe(true);
  });
});

describe("0036 a connect task carries its slot", () => {
  it("0036 adds the slot key and the picked tool to a task", async () => {
    expect(await columnNames("tasks")).toEqual(expect.arrayContaining(["setup_slot_key", "setup_tool_identity"]));
  });

  it("0036 fills the slot key from today's title, once, and only for the entry that wrote the title", async () => {
    await t.reset();
    const c = { id: newId(), slug: `acme-${newId().slice(-6)}`, name: "Acme", settings: { disposition: { skepticism: 3, literalism: 3, empathy: 3 } }, taskKey: "ACME" };
    await t.db.insert(companies).values(c);
    const teamId = newId();
    await t.sql`insert into flywheel.teams (id, company_id, name, slug) values (${teamId}, ${c.id}, 'Finance team', 'finance-team')`;
    const cash = newId();
    const other = newId();
    await t.sql`
      insert into flywheel.business_functions (id, company_id, team_id, name, slug, solution_key)
      values (${cash}, ${c.id}, ${teamId}, 'Cash', 'cash', 'order-to-cash'), (${other}, ${c.id}, ${teamId}, 'Docs', 'docs', 'keep-documentation-up-to-date')`;
    const task = async (functionId: string, title: string, n: number) => {
      const id = newId();
      await t.db.insert(tasks).values({ id, companyId: c.id, identifier: `ACME-${n}`, title, businessFunctionId: functionId });
      return id;
    };
    const hubspot = await task(cash, "Connect HubSpot", 1);
    const filed = await task(cash, "Pick where invoices are filed", 2);
    const plan = await task(cash, "Write the plan", 3);
    // The title belongs to order-to-cash. The same title on another entry's function gets no key.
    const stray = await task(other, "Connect HubSpot", 4);

    const statements = await fillStatementsOf("0036_connect_task_slot.sql");
    expect(statements).toHaveLength(1);
    for (let pass = 0; pass < 2; pass++) for (const statement of statements) await t.db.execute(raw.raw(statement));

    const rows = await t.sql<{ id: string; setup_slot_key: string | null }[]>`select id, setup_slot_key from flywheel.tasks where company_id = ${c.id}`;
    const keyOf = new Map(rows.map((row) => [row.id, row.setup_slot_key]));
    expect(keyOf.get(hubspot)).toBe("crm");
    expect(keyOf.get(filed)).toBe("accounting");
    expect(keyOf.get(plan)).toBeNull();
    expect(keyOf.get(stray)).toBeNull();
  });

  it("the Drizzle schema and the applied migrations agree (no drift)", async () => {
    await expect(noPendingMigrations()).resolves.toBe(true);
  });
});

describe("0037 who can reach a tool", () => {
  it("0037 adds the scope, the team list and the agent switch per connection and tool, and the pending connect", async () => {
    expect(await tableNames()).toEqual(expect.arrayContaining(["connector_scopes", "connector_scope_teams", "connector_agent_off", "pending_connects"]));
    expect(await columnNames("connector_scopes")).toEqual(["company_id", "connection_id", "created_at", "identity", "scope", "updated_at"]);
    expect(await columnNames("connector_scope_teams")).toEqual(["company_id", "connection_id", "created_at", "identity", "team_id"]);
    expect(await columnNames("connector_agent_off")).toEqual(["agent_id", "company_id", "connection_id", "created_at", "identity"]);
    expect(await columnNames("tool_connections")).not.toContain("scope");
    expect(await columnNames("access_requests")).toEqual(expect.arrayContaining(["identity", "kind"]));
    expect(await columnNames("pending_connects")).toEqual(["access_request", "company_id", "created_at", "id", "identity", "oauth_state", "provider", "return_path", "user_id"]);
  });

  it("0037 refuses a scope other than organization or teams", async () => {
    const checks = await t.sql<{ conname: string }[]>`select conname from pg_constraint where conname = 'connector_scopes_scope'`;
    expect(checks).toHaveLength(1);
  });

  it("the Drizzle schema and the applied migrations agree (no drift)", async () => {
    await expect(noPendingMigrations()).resolves.toBe(true);
  });
});

describe("0039 an open connect task names the kind", () => {
  it("0039 renames an open task with its first title, and its pending setup request, once", async () => {
    await t.reset();
    const c = { id: newId(), slug: `acme-${newId().slice(-6)}`, name: "Acme", settings: { disposition: { skepticism: 3, literalism: 3, empathy: 3 } }, taskKey: "ACME" };
    await t.db.insert(companies).values(c);
    const teamId = newId();
    await t.sql`insert into flywheel.teams (id, company_id, name, slug) values (${teamId}, ${c.id}, 'Marketing team', 'marketing-team')`;
    const fn = newId();
    await t.sql`
      insert into flywheel.business_functions (id, company_id, team_id, name, slug, solution_key)
      values (${fn}, ${c.id}, ${teamId}, 'Long form', 'long-form', 'publish-long-form-content')`;
    const task = async (title: string, status: "todo" | "done", n: number) => {
      const id = newId();
      await t.db.insert(tasks).values({ id, companyId: c.id, identifier: `ACME-${n}`, title, status, businessFunctionId: fn, setupSlotKey: "google-analytics", description: "Sign in at https://analytics.google.com." });
      return id;
    };
    const open = await task("Connect Google Analytics", "todo", 1);
    const done = await task("Connect Google Analytics", "done", 2);
    const renamed = await task("Read our numbers", "todo", 3);
    const request = newId();
    await t.sql`
      insert into flywheel.task_interactions (id, company_id, task_id, kind, status, title, payload)
      values (${request}, ${c.id}, ${open}, 'confirmation', 'pending', 'Connect Google Analytics',
        ${JSON.stringify({ setup: true, prompt: "Sign in to Google Analytics.", details: "Sign in at https://analytics.google.com.", acceptLabel: "I connected it" })}::jsonb)`;

    const statements = await customStatements("0039_connect_task_kind_title.sql");
    expect(statements).toHaveLength(1);
    for (let pass = 0; pass < 2; pass++) for (const statement of statements) await t.db.execute(raw.raw(statement));

    const rows = await t.sql<{ id: string; title: string; description: string | null }[]>`select id, title, description from flywheel.tasks where company_id = ${c.id}`;
    const byId = new Map(rows.map((row) => [row.id, row]));
    expect(byId.get(open)?.title).toBe("Connect web analytics");
    expect(byId.get(open)?.description).toContain("Connect a tool for web analytics.");
    expect(byId.get(done)?.title).toBe("Connect Google Analytics");
    expect(byId.get(renamed)?.title).toBe("Read our numbers");
    const [asked] = await t.sql<{ title: string; payload: Record<string, unknown> }[]>`select title, payload from flywheel.task_interactions where id = ${request}`;
    expect(asked?.title).toBe("Connect web analytics");
    expect(asked?.payload).toMatchObject({ setup: true, acceptLabel: "I connected it", prompt: "Connect a tool for web analytics. The team suggests Google Analytics. Read the visits to each long-form page." });
  });

  it("the Drizzle schema and the applied migrations agree (no drift)", async () => {
    await expect(noPendingMigrations()).resolves.toBe(true);
  });
});

describe("0147 the settings of the pace leave a waiting request", () => {
  it("0147 takes the 3 settings out of a waiting request to change the pacing, and withdraws a request with no setting left", async () => {
    await t.reset();
    const c = { id: newId(), slug: `acme-${newId().slice(-6)}`, name: "Acme", settings: { disposition: { skepticism: 3, literalism: 3, empathy: 3 } }, taskKey: "ACME" };
    await t.db.insert(companies).values(c);
    const taskId = newId();
    await t.db.insert(tasks).values({ id: taskId, companyId: c.id, identifier: "ACME-1", title: "Change the pacing: Site", status: "in_review" });
    const agentId = newId();
    const request = async (status: string, change: Record<string, number>, asks: Array<{ change: Record<string, number>; reason: string }>) => {
      const id = newId();
      const payload = { effect: { kind: "change_pacing", businessFunctionId: newId(), agentId, reason: asks.at(-1)!.reason, change, asks: asks.map((ask) => ({ agentId, ...ask })) } };
      await t.sql`
        insert into flywheel.task_interactions (id, company_id, task_id, kind, status, title, payload)
        values (${id}, ${c.id}, ${taskId}, 'approve', ${status}::flywheel.interaction_status, 'Change the pacing: Site', ${JSON.stringify(payload)}::jsonb)`;
      return id;
    };
    const mixed = await request("pending", { planAheadDays: 21, behindDays: 3 }, [{ change: { planAheadDays: 21 }, reason: "The team plans 3 weeks ahead." }, { change: { behindDays: 3 }, reason: "The team reviews sooner." }]);
    const only = await request("pending", { farBehindShare: 0.4, minReadingsForPace: 5 }, [{ change: { farBehindShare: 0.4, minReadingsForPace: 5 }, reason: "The goals are short." }]);
    const answered = await request("accepted", { behindDays: 3 }, [{ change: { behindDays: 3 }, reason: "The team reviews sooner." }]);

    const statements = await customStatements("0147_pace_settings_leave_requests.sql");
    expect(statements).toHaveLength(1);
    for (let pass = 0; pass < 2; pass++) for (const statement of statements) await t.db.execute(raw.raw(statement));

    const read = async (id: string) => (await t.sql<{ status: string; payload: { effect: { change: Record<string, number>; reason: string; asks: Array<{ change: Record<string, number> }> } } }[]>`select status, payload from flywheel.task_interactions where id = ${id}`)[0]!;
    const kept = await read(mixed);
    expect(kept.status).toBe("pending");
    expect(kept.payload.effect).toMatchObject({ change: { planAheadDays: 21 }, reason: "The team plans 3 weeks ahead.", asks: [{ change: { planAheadDays: 21 } }] });
    expect(kept.payload.effect.change).not.toHaveProperty("behindDays");
    expect(kept.payload.effect.asks).toHaveLength(1);
    expect(await read(only)).toMatchObject({ status: "withdrawn", payload: { effect: { change: {} } } });
    expect(await read(answered)).toMatchObject({ status: "accepted", payload: { effect: { change: { behindDays: 3 } } } });
  });
});

describe("0148 the days between strategy reviews leave a waiting request", () => {
  it("0148 takes the 2 settings out of a waiting request to change the pacing, and withdraws a request with no setting left", async () => {
    await t.reset();
    const c = { id: newId(), slug: `acme-${newId().slice(-6)}`, name: "Acme", settings: { disposition: { skepticism: 3, literalism: 3, empathy: 3 } }, taskKey: "ACME" };
    await t.db.insert(companies).values(c);
    const taskId = newId();
    await t.db.insert(tasks).values({ id: taskId, companyId: c.id, identifier: "ACME-1", title: "Change the pacing: Site", status: "in_review" });
    const agentId = newId();
    const request = async (status: string, change: Record<string, number>, asks: Array<{ change: Record<string, number>; reason: string }>) => {
      const id = newId();
      const payload = { effect: { kind: "change_pacing", businessFunctionId: newId(), agentId, reason: asks.at(-1)!.reason, change, asks: asks.map((ask) => ({ agentId, ...ask })) } };
      await t.sql`
        insert into flywheel.task_interactions (id, company_id, task_id, kind, status, title, payload)
        values (${id}, ${c.id}, ${taskId}, 'approve', ${status}::flywheel.interaction_status, 'Change the pacing: Site', ${JSON.stringify(payload)}::jsonb)`;
      return id;
    };
    const mixed = await request("pending", { planAheadDays: 21, reviewEveryDays: 14 }, [{ change: { planAheadDays: 21 }, reason: "The team plans 3 weeks ahead." }, { change: { reviewEveryDays: 14 }, reason: "The team reviews sooner." }]);
    const only = await request("pending", { reviewEveryDays: 14, reviewGapDays: 7 }, [{ change: { reviewEveryDays: 14, reviewGapDays: 7 }, reason: "The goals are short." }]);
    const answered = await request("accepted", { reviewEveryDays: 14 }, [{ change: { reviewEveryDays: 14 }, reason: "The team reviews sooner." }]);

    const statements = await customStatements("0148_review_day_settings_leave_requests.sql");
    expect(statements).toHaveLength(1);
    for (let pass = 0; pass < 2; pass++) for (const statement of statements) await t.db.execute(raw.raw(statement));

    const read = async (id: string) => (await t.sql<{ status: string; payload: { effect: { change: Record<string, number>; reason: string; asks: Array<{ change: Record<string, number> }> } } }[]>`select status, payload from flywheel.task_interactions where id = ${id}`)[0]!;
    const kept = await read(mixed);
    expect(kept.status).toBe("pending");
    expect(kept.payload.effect).toMatchObject({ change: { planAheadDays: 21 }, reason: "The team plans 3 weeks ahead.", asks: [{ change: { planAheadDays: 21 } }] });
    expect(kept.payload.effect.change).not.toHaveProperty("reviewEveryDays");
    expect(kept.payload.effect.asks).toHaveLength(1);
    expect(await read(only)).toMatchObject({ status: "withdrawn", payload: { effect: { change: {} } } });
    expect(await read(answered)).toMatchObject({ status: "accepted", payload: { effect: { change: { reviewEveryDays: 14 } } } });
  });
});

describe("0040 a task a delivery home filed is closed", () => {
  it("0040 closes an open task of a slot that became a delivery home, and its pending setup request, once", async () => {
    await t.reset();
    const c = { id: newId(), slug: `acme-${newId().slice(-6)}`, name: "Acme", settings: { disposition: { skepticism: 3, literalism: 3, empathy: 3 } }, taskKey: "ACME" };
    await t.db.insert(companies).values(c);
    const teamId = newId();
    await t.sql`insert into flywheel.teams (id, company_id, name, slug) values (${teamId}, ${c.id}, 'Marketing team', 'marketing-team')`;
    const fn = newId();
    await t.sql`
      insert into flywheel.business_functions (id, company_id, team_id, name, slug, solution_key)
      values (${fn}, ${c.id}, ${teamId}, 'Long form', 'long-form', 'publish-long-form-content')`;
    const task = async (title: string, slot: string, n: number) => {
      const id = newId();
      await t.db.insert(tasks).values({ id, companyId: c.id, identifier: `ACME-${n}`, title, businessFunctionId: fn, setupSlotKey: slot });
      return id;
    };
    const site = await task("Pick where your pages are published", "site", 1);
    const analytics = await task("Connect web analytics", "google-analytics", 2);
    const request = newId();
    await t.sql`
      insert into flywheel.task_interactions (id, company_id, task_id, kind, status, title, payload)
      values (${request}, ${c.id}, ${site}, 'confirmation', 'pending', 'Pick where your pages are published', ${JSON.stringify({ setup: true, acceptLabel: "I connected it" })}::jsonb)`;

    const statements = await customStatements("0040_close_delivery_slot_tasks.sql");
    expect(statements).toHaveLength(1);
    for (let pass = 0; pass < 2; pass++) for (const statement of statements) await t.db.execute(raw.raw(statement));

    const rows = await t.sql<{ id: string; status: string; resolution: string | null }[]>`select id, status, resolution from flywheel.tasks where company_id = ${c.id}`;
    const byId = new Map(rows.map((row) => [row.id, row]));
    expect(byId.get(site)).toMatchObject({ status: "done", resolution: "Skipped. The lead picks where the work is delivered, in the plan." });
    expect(byId.get(analytics)?.status).toBe("todo");
    const [asked] = await t.sql<{ status: string }[]>`select status from flywheel.task_interactions where id = ${request}`;
    expect(asked?.status).toBe("rejected");
  });

  it("the Drizzle schema and the applied migrations agree (no drift)", async () => {
    await expect(noPendingMigrations()).resolves.toBe(true);
  });
});

describe("0038 the plan's seventh heading", () => {
  async function aPlan(body: string) {
    const c = { id: newId(), slug: `acme-${newId().slice(-6)}`, name: "Acme", settings: { disposition: { skepticism: 3, literalism: 3, empathy: 3 } }, taskKey: "ACME" };
    await t.db.insert(companies).values(c);
    const documentId = newId();
    const revisionId = newId();
    await t.sql`insert into flywheel.documents (id, company_id, owner_kind, owner_id, key, title) values (${documentId}, ${c.id}, 'pipeline', ${newId()}, 'plan', 'Plan')`;
    await t.sql`insert into flywheel.document_revisions (id, company_id, document_id, revision_number, body) values (${revisionId}, ${c.id}, ${documentId}, 1, ${body})`;
    await t.sql`update flywheel.documents set current_revision_id = ${revisionId} where id = ${documentId}`;
    return documentId;
  }
  const SIX = ["# Plan", "", ...HEADINGS_OF_0038.slice(0, 6).flatMap((heading) => [`## ${heading}`, "", "Text.", ""])].join("\n");

  it("0038 adds the heading to a six-heading plan once, as a system revision with the reason", async () => {
    await t.reset();
    const six = await aPlan(SIX);
    const seven = await aPlan(`${SIX}\n## Where the work is delivered\n\nThe card store.\n`);
    const statements = await customStatements("0038_plan_delivery_heading.sql");
    expect(statements).toHaveLength(2);
    for (let pass = 0; pass < 2; pass++) for (const statement of statements) await t.db.execute(raw.raw(statement));

    const revisions = await t.sql<{ document_id: string; revision_number: number; body: string; author_kind: string | null; author_id: string | null; summary: string | null }[]>`
      select document_id, revision_number, body, author_kind, author_id, summary from flywheel.document_revisions order by document_id, revision_number`;
    const ofSix = revisions.filter((row) => row.document_id === six);
    expect(ofSix.map((row) => row.revision_number)).toEqual([1, 2]);
    expect(ofSix[1]).toMatchObject({ author_kind: "system", author_id: "00000000-0000-0000-0000-000000000000", summary: "Added the heading Where the work is delivered." });
    expect(ofSix[1]!.body.endsWith("## Where the work is delivered\n")).toBe(true);
    for (const heading of HEADINGS_OF_0038) expect(ofSix[1]!.body).toContain(`## ${heading}\n`);
    const [doc] = await t.sql<{ current_revision_id: string }[]>`select current_revision_id from flywheel.documents where id = ${six}`;
    const [current] = await t.sql<{ revision_number: number }[]>`select revision_number from flywheel.document_revisions where id = ${doc!.current_revision_id}`;
    expect(current?.revision_number).toBe(2);
    expect(revisions.filter((row) => row.document_id === seven)).toHaveLength(1);
  });

  it("the Drizzle schema and the applied migrations agree (no drift)", async () => {
    await expect(noPendingMigrations()).resolves.toBe(true);
  });
});

describe("0041 the slot of a raised connect task, and milestones", () => {
  it("0041 adds the slot to a task and the milestone table", async () => {
    expect(await columnNames("tasks")).toContain("setup_slot");
    expect(await tableNames()).toContain("function_milestones");
    expect(await columnNames("function_milestones")).toEqual(["business_function_id", "company_id", "detail", "key", "reached_at"]);
  });

  it("0041 keeps one row per function and key, and drops the rows of a deleted function", async () => {
    await t.reset();
    const c = { id: newId(), slug: `acme-${newId().slice(-6)}`, name: "Acme", settings: { disposition: { skepticism: 3, literalism: 3, empathy: 3 } }, taskKey: "ACME" };
    await t.db.insert(companies).values(c);
    const teamId = newId();
    const functionId = newId();
    await t.sql`insert into flywheel.teams (id, company_id, name, slug) values (${teamId}, ${c.id}, 'Marketing', 'marketing')`;
    await t.sql`insert into flywheel.business_functions (id, company_id, team_id, name, slug) values (${functionId}, ${c.id}, ${teamId}, 'SEO', 'seo')`;
    await t.sql`insert into flywheel.function_milestones (company_id, business_function_id, key, reached_at) values (${c.id}, ${functionId}, 'installed', now())`;
    await t.sql`insert into flywheel.function_milestones (company_id, business_function_id, key, reached_at) values (${c.id}, ${functionId}, 'installed', now()) on conflict do nothing`;
    const [row] = await t.sql<{ n: number; detail: unknown }[]>`select count(*)::int as n, min(detail::text)::jsonb as detail from flywheel.function_milestones where business_function_id = ${functionId}`;
    expect(row).toEqual({ n: 1, detail: {} });
    await t.sql`delete from flywheel.business_functions where id = ${functionId}`;
    const [after] = await t.sql<{ n: number }[]>`select count(*)::int as n from flywheel.function_milestones`;
    expect(after?.n).toBe(0);
  });

  it("the Drizzle schema and the applied migrations agree (no drift)", async () => {
    await expect(noPendingMigrations()).resolves.toBe(true);
  });
});

describe("0042 a setup task that holds nothing", () => {
  it("0042 adds setup_optional to a task, false by default", async () => {
    expect(await columnNames("tasks")).toContain("setup_optional");
  });

  it("the Drizzle schema and the applied migrations agree (no drift)", async () => {
    await expect(noPendingMigrations()).resolves.toBe(true);
  });
});

/**
 * The standard guardrails as the migrations up to 0097 knew them: the list at 0115, with the delete guardrail in
 * third place. 0098 dropped that guardrail, because a tool that deletes asks first by its permission.
 */
const GUARDRAILS_BEFORE_0098 = [
  ...GUARDRAILS_AT_0115.slice(0, 2),
  { key: "delete-outside", text: "Ask me before you delete or overwrite anything outside Flywheel.", act: "delete_outside" as const },
  ...GUARDRAILS_AT_0115.slice(2),
];

/**
 * The standard guardrails as the migrations up to 0085 knew them: the list before 0098 with the first-use guardrail in
 * sixth place. 0086 dropped that guardrail, so the tests of the earlier data migrations read this list.
 */
const GUARDRAILS_BEFORE_0086 = [
  ...GUARDRAILS_BEFORE_0098.slice(0, 5),
  { key: "new-kind-of-act", text: "Ask me the first time the team does a new kind of outside act.", act: "new_kind_of_act" as const },
  ...GUARDRAILS_BEFORE_0098.slice(5),
];

describe("0067 existing functions keep every stop", () => {
  // `old` has the schema before 0116. These statements need the 4 acts that 0116 removed.
  let old: TestDatabase;
  beforeAll(async () => {
    old = await databaseBefore0116();
  });

  const NEW_ACTS = ["accept_plan", "approve_preview", "cancel_task", "change_testing", "choose_repository", "close_pull_request", "merge_pull_request", "retire_agent"];
  /** The six guardrails an install wrote before Part C. */
  const SIX = GUARDRAILS_BEFORE_0086.slice(0, 6);

  async function anOrganization() {
    const c = { id: newId(), slug: `acme-${newId().slice(-6)}`, name: "Acme", settings: { disposition: { skepticism: 3, literalism: 3, empathy: 3 } }, taskKey: "ACME" };
    await old.sql`insert into flywheel.companies (id, slug, name, settings, task_key) values (${c.id}, ${c.slug}, ${c.name}, ${JSON.stringify(c.settings)}::jsonb, ${c.taskKey})`;
    const teamId = newId();
    await old.sql`insert into flywheel.teams (id, company_id, name, slug) values (${teamId}, ${c.id}, 'Marketing', 'marketing')`;
    return { companyId: c.id, teamId };
  }

  /** A function with the six guardrails. `dropped` names the acts whose current row the person dropped. */
  async function aFunction(org: { companyId: string; teamId: string }, slug: string, dropped: string[] = []) {
    const functionId = newId();
    await old.sql`insert into flywheel.business_functions (id, company_id, team_id, name, slug) values (${functionId}, ${org.companyId}, ${org.teamId}, ${slug}, ${slug})`;
    for (const guardrail of SIX) {
      const status = dropped.includes(guardrail.act) ? "dropped" : "active";
      await old.sql`insert into flywheel.rules (id, company_id, business_function_id, text, act, source, status, created_by_kind, created_by_id) values (${newId()}, ${org.companyId}, ${functionId}, ${guardrail.text}, ${guardrail.act}, 'guardrail', ${status}, 'user', ${org.companyId})`;
    }
    return functionId;
  }

  async function actsOf(companyId: string, functionId: string | null) {
    const rows = await old.sql<{ act: string; text: string; effect: string; source: string; status: string; created_by_kind: string; created_by_id: string }[]>`
      select act, text, effect, source, status, created_by_kind, created_by_id from flywheel.rules
      where company_id = ${companyId} and business_function_id is not distinct from ${functionId} and act::text <> all(${SIX.map((g) => g.act)})`;
    return [...rows].sort((a, b) => (a.act < b.act ? -1 : a.act > b.act ? 1 : 0));
  }

  it("0067 writes one row of each new act for a function with guardrail 6, and a second run writes none", async () => {
    await old.reset();
    const org = await anOrganization();
    const kept = await aFunction(org, "seo");
    const noSix = await aFunction(org, "social", ["new_kind_of_act"]);
    const other = await anOrganization();
    const onlyNoSix = await aFunction(other, "ads", ["new_kind_of_act"]);
    // A function that installed after Part C and whose person dropped the preview guardrail keeps it dropped.
    const newer = await aFunction(org, "docs");
    await old.sql`insert into flywheel.rules (id, company_id, business_function_id, text, act, source, status, created_by_kind, created_by_id) values (${newId()}, ${org.companyId}, ${newer}, 'Ask me to approve the preview of a pull request before it can be merged.', 'approve_preview', 'guardrail', 'dropped', 'user', ${org.companyId})`;

    const statements = await customStatements("0067_guardrails_for_old_stops.sql");
    expect(statements).toHaveLength(2);
    for (let pass = 0; pass < 2; pass++) for (const statement of statements) await old.db.execute(raw.raw(statement));

    const rows = await actsOf(org.companyId, kept);
    expect(rows.map((r) => r.act)).toEqual(NEW_ACTS);
    for (const row of rows) {
      expect(row).toMatchObject({ effect: "hold", source: "guardrail", status: "active", created_by_kind: "user", created_by_id: org.companyId });
      // 0070 changes the text of the repository guardrail. 0067 writes the text it had then.
      expect(row.text).toBe(row.act === "choose_repository" ? OLD_REPOSITORY_TEXT : GUARDRAILS_BEFORE_0086.find((g) => g.act === row.act)!.text);
    }
    expect(await actsOf(org.companyId, noSix)).toEqual([]);
    expect((await actsOf(org.companyId, newer)).map((r) => `${r.act}:${r.status}`)).toEqual(NEW_ACTS.map((act) => `${act}:${act === "approve_preview" ? "dropped" : "active"}`));
    expect(await actsOf(other.companyId, onlyNoSix)).toEqual([]);

    const organizationRows = await actsOf(org.companyId, null);
    expect(organizationRows.map((r) => r.act)).toEqual(["create_function"]);
    expect(organizationRows[0]).toMatchObject({ text: "Ask me before an agent creates a team, a function or installs a catalog entry.", source: "guardrail", status: "active" });
    expect(await actsOf(other.companyId, null)).toEqual([]);
  });
});

/** The text of the repository guardrail before 0070. */
const OLD_REPOSITORY_TEXT = "Ask me before the lead picks or changes the repository.";

describe("0070 every function keeps every stop", () => {
  // `old` has the schema before 0116. These statements need the 4 acts that 0116 removed.
  let old: TestDatabase;
  beforeAll(async () => {
    old = await databaseBefore0116();
  });

  const NEW_ACTS = ["accept_plan", "approve_preview", "cancel_task", "change_testing", "choose_repository", "close_pull_request", "merge_pull_request", "retire_agent"];
  const SYSTEM_ID = "00000000-0000-0000-0000-000000000000";

  async function anOrganization() {
    const c = { id: newId(), slug: `acme-${newId().slice(-6)}`, name: "Acme", settings: { disposition: { skepticism: 3, literalism: 3, empathy: 3 } }, taskKey: "ACME" };
    await old.sql`insert into flywheel.companies (id, slug, name, settings, task_key) values (${c.id}, ${c.slug}, ${c.name}, ${JSON.stringify(c.settings)}::jsonb, ${c.taskKey})`;
    const teamId = newId();
    await old.sql`insert into flywheel.teams (id, company_id, name, slug) values (${teamId}, ${c.id}, 'Marketing', 'marketing')`;
    return { companyId: c.id, teamId };
  }

  async function aFunction(org: { companyId: string; teamId: string }, slug: string) {
    const functionId = newId();
    await old.sql`insert into flywheel.business_functions (id, company_id, team_id, name, slug) values (${functionId}, ${org.companyId}, ${org.teamId}, ${slug}, ${slug})`;
    return functionId;
  }

  async function aRule(companyId: string, functionId: string | null, act: string, text: string, status: string, source = "guardrail", by = companyId) {
    const id = newId();
    await old.sql`insert into flywheel.rules (id, company_id, business_function_id, text, act, source, status, created_by_kind, created_by_id) values (${id}, ${companyId}, ${functionId}, ${text}, ${act}, ${source}, ${status}, 'user', ${by})`;
    return id;
  }

  async function rowsOf(companyId: string, functionId: string | null) {
    const rows = await old.sql<{ act: string; text: string; status: string; source: string; created_by_kind: string; created_by_id: string }[]>`
      select act, text, status, source, created_by_kind, created_by_id from flywheel.rules
      where company_id = ${companyId} and business_function_id is not distinct from ${functionId} order by act::text, created_at`;
    return [...rows];
  }

  async function run0070(passes = 1) {
    const statements = await customStatements("0070_guardrails_for_every_function.sql");
    expect(statements).toHaveLength(4);
    for (let pass = 0; pass < passes; pass++) for (const statement of statements) await old.db.execute(raw.raw(statement));
  }

  it("0070 writes each new act for a function made by hand and for a function with no guardrail 6, and a second run writes none", async () => {
    await old.reset();
    const org = await anOrganization();
    const byHand = await aFunction(org, "by-hand");
    const noSix = await aFunction(org, "no-six");
    const person = newId();
    await aRule(org.companyId, noSix, "new_kind_of_act", GUARDRAILS_BEFORE_0086.find((g) => g.act === "new_kind_of_act")!.text, "dropped", "guardrail", person);
    const empty = await anOrganization();

    await run0070(2);

    for (const [functionId, kind, id] of [[byHand, "system", SYSTEM_ID], [noSix, "user", person]] as const) {
      const rows = (await rowsOf(org.companyId, functionId)).filter((row) => NEW_ACTS.includes(row.act));
      expect(rows.map((row) => row.act)).toEqual(NEW_ACTS);
      for (const row of rows) {
        expect(row).toMatchObject({ source: "guardrail", status: "active", created_by_kind: kind, created_by_id: id });
        expect(row.text).toBe(GUARDRAILS_BEFORE_0086.find((g) => g.act === row.act)!.text);
      }
    }
    for (const companyId of [org.companyId, empty.companyId]) {
      expect((await rowsOf(companyId, null)).map((row) => `${row.act}:${row.status}`)).toEqual(["create_function:active"]);
    }
  });

  it("0070 keeps a dropped row as the person left it, and writes no organization row where one was dropped", async () => {
    await old.reset();
    const org = await anOrganization();
    const fn = await aFunction(org, "seo");
    await aRule(org.companyId, fn, "merge_pull_request", "Ask me before a pull request is merged.", "dropped");
    await aRule(org.companyId, fn, "approve_preview", "Show me each preview.", "active", "person");
    await aRule(org.companyId, null, "create_function", "Ask me before an agent creates a team, a function or installs a catalog entry.", "dropped");

    await run0070();

    const rows = await rowsOf(org.companyId, fn);
    expect(rows.filter((row) => row.act === "merge_pull_request").map((row) => row.status)).toEqual(["dropped"]);
    expect(rows.filter((row) => row.act === "approve_preview").map((row) => [row.text, row.source])).toEqual([["Show me each preview.", "person"]]);
    expect(rows.filter((row) => NEW_ACTS.includes(row.act))).toHaveLength(NEW_ACTS.length);
    expect((await rowsOf(org.companyId, null)).map((row) => row.status)).toEqual(["dropped"]);
  });

  it("0070 writes the guardrail when the only row of the act is an agent's proposal that the person declined", async () => {
    await old.reset();
    const org = await anOrganization();
    const fn = await aFunction(org, "seo");
    // The chain of a declined proposal: the proposal, retired, then the dropped row that replaced it.
    const proposal = await aRule(org.companyId, fn, "approve_preview", "Ask me about each preview.", "proposed", "proposed");
    await old.sql`update flywheel.rules set retired_at = now() where id = ${proposal}`;
    await aRule(org.companyId, fn, "approve_preview", "Ask me about each preview.", "dropped", "proposed");
    // An agent's proposal that still waits for the person.
    await aRule(org.companyId, fn, "merge_pull_request", "Ask me before each merge.", "proposed", "proposed");

    await run0070();

    const rows = await rowsOf(org.companyId, fn);
    for (const act of ["approve_preview", "merge_pull_request"]) {
      expect(rows.filter((row) => row.act === act && row.source === "guardrail").map((row) => [row.status, row.text]), act).toEqual([["active", GUARDRAILS_BEFORE_0086.find((g) => g.act === act)!.text]]);
    }
  });

  it("0070 gives the repository guardrail its new text, and keeps a person's text", async () => {
    await old.reset();
    const org = await anOrganization();
    const fn = await aFunction(org, "seo");
    const other = await aFunction(org, "docs");
    await aRule(org.companyId, fn, "choose_repository", OLD_REPOSITORY_TEXT, "active");
    await aRule(org.companyId, other, "choose_repository", OLD_REPOSITORY_TEXT, "active", "person");

    await run0070();

    const text = GUARDRAILS_BEFORE_0086.find((g) => g.act === "choose_repository")!.text;
    expect(text).not.toBe(OLD_REPOSITORY_TEXT);
    expect((await rowsOf(org.companyId, fn)).filter((row) => row.act === "choose_repository").map((row) => row.text)).toEqual([text]);
    expect((await rowsOf(org.companyId, other)).filter((row) => row.act === "choose_repository").map((row) => row.text)).toEqual([OLD_REPOSITORY_TEXT]);
  });

  it("0070 names the rule on each pending preview and plan request that names none, when exactly one rule holds it", async () => {
    await old.reset();
    const org = await anOrganization();
    const fn = await aFunction(org, "seo");
    const two = await aFunction(org, "two-rules");
    await aRule(org.companyId, two, "accept_plan", "Ask me before the plan is accepted.", "active", "person");
    await aRule(org.companyId, two, "accept_plan", "Show me the plan.", "active", "person");

    let number = 0;
    async function aRequest(functionId: string, payload: Record<string, unknown>, status = "pending") {
      const taskId = newId();
      number += 1;
      await old.sql`insert into flywheel.tasks (id, company_id, identifier, title, business_function_id) values (${taskId}, ${org.companyId}, ${`ACME-${number}`}, 'Work', ${functionId})`;
      const id = newId();
      await old.sql`insert into flywheel.task_interactions (id, company_id, task_id, kind, status, title, payload) values (${id}, ${org.companyId}, ${taskId}, 'approve', ${status}, 'Approve', ${JSON.stringify(payload)}::jsonb)`;
      return id;
    }
    const preview = await aRequest(fn, { title: "Approve", effect: { kind: "send_out", taskId: newId() }, previewWorkProductId: newId() });
    const plan = await aRequest(fn, { title: "Accept", effect: { kind: "accept_plan", businessFunctionId: fn, documentId: newId(), revisionId: newId() } });
    const sendOut = await aRequest(fn, { title: "Send", effect: { kind: "send_out", taskId: newId() } });
    const done = await aRequest(fn, { title: "Accept", effect: { kind: "accept_plan", businessFunctionId: fn, documentId: newId(), revisionId: newId() } }, "accepted");
    const twoRules = await aRequest(two, { title: "Accept", effect: { kind: "accept_plan", businessFunctionId: two, documentId: newId(), revisionId: newId() } });

    await run0070();

    const ruleOf = async (requestId: string) => (await old.sql<{ rule_id: string | null }[]>`select payload->>'ruleId' as rule_id from flywheel.task_interactions where id = ${requestId}`)[0]!.rule_id;
    const [previewRule] = await old.sql<{ id: string }[]>`select id from flywheel.rules where business_function_id = ${fn} and act = 'approve_preview'`;
    const [planRule] = await old.sql<{ id: string }[]>`select id from flywheel.rules where business_function_id = ${fn} and act = 'accept_plan'`;
    expect(await ruleOf(preview)).toBe(previewRule!.id);
    expect(await ruleOf(plan)).toBe(planRule!.id);
    expect(await ruleOf(sendOut)).toBeNull();
    expect(await ruleOf(done)).toBeNull();
    expect(await ruleOf(twoRules)).toBeNull();
  });
});

/**
 * 0116 removes the tables, the columns and the 4 acts of the server's GitHub code. This test fills a database at 0115
 * with a row of each kind that the code wrote, and a row beside each one that must stay. Then it applies 0116.
 */
describe("0116 removes what only the server's GitHub code used", () => {
  it("removes each row of the feature, and keeps each row beside it", async () => {
    const dir = await migrationsThrough(115);
    const at0115 = await createTestDatabase({ fresh: true, suffix: "at_0115", dir });
    const sql = at0115.sql;
    const id = () => newId();
    const [org, team, fn, agent, stage] = [id(), id(), id(), id(), id()];
    const [application, githubConnection, slackConnection, githubEndpoint, slackEndpoint, repository] = [id(), id(), id(), id(), id(), id()];
    const tasks = { waits: id(), blocked: id(), plain: id() };
    const rules = { guardrail: id(), wasMerge: id(), nowSpend: id(), wasSpend: id(), nowMerge: id(), other: id() };
    const requests = { merge: id(), preview: id(), sendOut: id() };
    const run = id();
    try {
      await sql.begin(async (tx) => {
        // Only the rows of this test matter. The foreign keys are off, so the test needs no pipeline and no work product.
        await tx.unsafe("set local session_replication_role = replica");
        await tx`insert into flywheel.companies (id, slug, name, settings, task_key) values (${org}, 'acme', 'Acme', '{}'::jsonb, 'ACME')`;
        await tx`insert into flywheel.teams (id, company_id, name, slug) values (${team}, ${org}, 'Marketing', 'marketing')`;
        await tx`insert into flywheel.business_functions (id, company_id, team_id, name, slug) values (${fn}, ${org}, ${team}, 'SEO', 'seo')`;
        await tx`insert into flywheel.agents (id, company_id, slug, name, title, avatar_seed, blocked_reason_code, blocked_since) values (${agent}, ${org}, 'engineer', 'Engineer', 'Engineer', 'e', 'coding_needs_local', now())`;
        await tx`insert into flywheel.tasks (id, company_id, identifier, title, waiting_on, waiting_since, repository_id) values (${tasks.waits}, ${org}, 'ACME-1', 'A page', 'The pull request on GitHub', now(), ${repository})`;
        await tx`insert into flywheel.tasks (id, company_id, identifier, title, blocked_reason_code, blocked_since) values (${tasks.blocked}, ${org}, 'ACME-2', 'A page', 'coding_needs_work_product', now())`;
        await tx`insert into flywheel.tasks (id, company_id, identifier, title, waiting_on, waiting_since) values (${tasks.plain}, ${org}, 'ACME-3', 'A page', 'The printer', now())`;
        await tx`insert into flywheel.runs (id, company_id, agent_id, scope, invocation_source, harness, failure_code) values (${run}, ${org}, ${agent}, 'task', 'manual', 'fake', 'coding_other_repository')`;
        await tx`insert into flywheel.skills (id, company_id, slug, name, enabled) values (${id()}, ${org}, 'changing-code-through-a-pull-request', 'Changing code', true), (${id()}, ${org}, 'another-skill', 'Another', true)`;
        await tx`insert into flywheel.pipeline_stages (id, company_id, pipeline_id, key, name, position, advanced_by_server) values (${stage}, ${org}, ${id()}, 'in-pull-request', 'In pull request', 2, true)`;

        const rule = (ruleId: string, act: string, retired: boolean, replaces: string | null) =>
          tx`insert into flywheel.rules (id, company_id, business_function_id, text, act, source, status, created_by_kind, created_by_id, retired_at, replaces_rule_id) values (${ruleId}, ${org}, ${fn}, 'A rule', ${act}::flywheel.act_kind, 'person', 'active', 'user', ${id()}, ${retired ? tx`now()` : null}, ${replaces})`;
        await rule(rules.guardrail, "approve_preview", false, null);
        // A person changed this rule from a merge to a spend. The rule of today is the spend.
        await rule(rules.wasMerge, "merge_pull_request", true, null);
        await rule(rules.nowSpend, "spend", false, rules.wasMerge);
        // A person changed this rule from a spend to a merge. The rule of today is the merge.
        await rule(rules.wasSpend, "spend", true, null);
        await rule(rules.nowMerge, "merge_pull_request", false, rules.wasSpend);
        await rule(rules.other, "accept_plan", false, null);
        await tx`insert into flywheel.act_samples (company_id, act, scope) values (${org}, 'merge_pull_request', ${fn}), (${org}, 'spend', ${fn})`;

        const request = (requestId: string, payload: object) =>
          tx`insert into flywheel.task_interactions (id, company_id, task_id, kind, status, title, payload) values (${requestId}, ${org}, ${tasks.plain}, 'approve', 'pending', 'Approve', ${JSON.stringify(payload)}::jsonb)`;
        await request(requests.merge, { title: "Merge", effect: { kind: "merge_pull_request", taskId: tasks.plain, workProductId: id(), method: "merge" } });
        await request(requests.preview, { title: "Approve", effect: { kind: "send_out", taskId: tasks.plain }, previewWorkProductId: id() });
        await request(requests.sendOut, { title: "Send out", effect: { kind: "send_out", taskId: tasks.plain } });

        await tx`insert into flywheel.tool_applications (id, company_id, key, name, type) values (${application}, ${org}, 'github', 'GitHub', 'mcp_http')`;
        await tx`insert into flywheel.tool_connections (id, company_id, application_id, name, transport) values (${githubConnection}, ${org}, ${application}, 'GitHub (Engineer)', 'rest_api'), (${slackConnection}, ${org}, ${application}, 'Slack', 'rest_api')`;
        await tx`insert into flywheel.company_secrets (id, company_id, key, ciphertext) values (${id()}, ${org}, 'GITHUB_APP_PRIVATE_KEY_A', 'x'), (${id()}, ${org}, 'GITHUB_WEBHOOK_SECRET_A', 'x'), (${id()}, ${org}, 'GITHUB_CLIENT_SECRET_A', 'x'), (${id()}, ${org}, 'SLACK_BOT_TOKEN_A', 'x')`;
        await tx`insert into flywheel.chat_endpoints (id, company_id, provider, public_id, connection_id, agent_id, capabilities, app_private_key_secret_key, signing_secret_key, client_secret_key) values (${githubEndpoint}, ${org}, 'github', 'a', ${githubConnection}, ${agent}, '{}'::jsonb, 'GITHUB_APP_PRIVATE_KEY_A', 'GITHUB_WEBHOOK_SECRET_A', 'GITHUB_CLIENT_SECRET_A')`;
        await tx`insert into flywheel.chat_endpoints (id, company_id, provider, public_id, connection_id, agent_id, capabilities, bot_token_secret_key) values (${slackEndpoint}, ${org}, 'slack', 'b', ${slackConnection}, ${agent}, '{}'::jsonb, 'SLACK_BOT_TOKEN_A')`;
        await tx`insert into flywheel.chat_external_principals (id, company_id, provider, provider_account_id, external_id) values (${id()}, ${org}, 'github', '1', '1'), (${id()}, ${org}, 'slack', '1', '1')`;
        await tx`insert into flywheel.repositories (id, company_id, provider, owner, name, default_branch, installation_id, endpoint_id) values (${repository}, ${org}, 'github', 'acme', 'site', 'main', '1', ${githubEndpoint})`;
        await tx`insert into flywheel.pull_requests (id, company_id, repository_id, work_product_id, state) values (${id()}, ${org}, ${repository}, ${id()}, 'draft')`;
        await tx`insert into flywheel.function_deliveries (id, company_id, business_function_id, delivery_key, kind) values (${id()}, ${org}, ${fn}, 'site', 'code')`;
      });

      await migrate(at0115.db);
      expect(await pendingMigrations(at0115.db)).toEqual([]);

      // The rules: a rule of today with a GitHub act goes with its history. A rule of today with another act stays whole.
      const left = await sql<{ id: string; act: string | null }[]>`select id, act from flywheel.rules where company_id = ${org}`;
      expect(Object.fromEntries(left.map((row) => [row.id, row.act]))).toEqual({ [rules.wasMerge]: null, [rules.nowSpend]: "spend", [rules.other]: "accept_plan" });
      expect((await sql`select act from flywheel.act_samples where company_id = ${org}`).map((row) => row.act)).toEqual(["spend"]);

      const statusOf = async (requestId: string) => (await sql<{ status: string }[]>`select status from flywheel.task_interactions where id = ${requestId}`)[0]!.status;
      expect([await statusOf(requests.merge), await statusOf(requests.preview), await statusOf(requests.sendOut)]).toEqual(["withdrawn", "withdrawn", "pending"]);

      const taskRows = await sql<{ id: string; waiting_on: string | null; waiting_since: Date | null; blocked_reason_code: string | null; blocked_since: Date | null }[]>`select id, waiting_on, waiting_since, blocked_reason_code, blocked_since from flywheel.tasks where company_id = ${org}`;
      const taskOf = (taskId: string) => taskRows.find((row) => row.id === taskId)!;
      expect(taskOf(tasks.waits)).toMatchObject({ waiting_on: null, waiting_since: null });
      expect(taskOf(tasks.blocked)).toMatchObject({ blocked_reason_code: null, blocked_since: null });
      expect(taskOf(tasks.plain).waiting_on).toBe("The printer");
      expect(await sql`select blocked_reason_code, blocked_since from flywheel.agents where id = ${agent}`).toEqual([{ blocked_reason_code: null, blocked_since: null }]);
      expect(await sql`select failure_code from flywheel.runs where id = ${run}`).toEqual([{ failure_code: "configuration" }]);
      expect(await sql`select slug, enabled from flywheel.skills where company_id = ${org} order by slug`).toEqual([{ slug: "another-skill", enabled: true }, { slug: "changing-code-through-a-pull-request", enabled: false }]);
      // The stage stays. Its owner now finishes it with a done.
      expect(await sql`select key from flywheel.pipeline_stages where id = ${stage}`).toEqual([{ key: "in-pull-request" }]);

      // The GitHub channel goes with its connection and its 3 secrets. The Slack channel beside it stays whole.
      expect((await sql`select provider from flywheel.chat_endpoints where company_id = ${org}`).map((row) => row.provider)).toEqual(["slack"]);
      expect((await sql`select provider from flywheel.chat_external_principals where company_id = ${org}`).map((row) => row.provider)).toEqual(["slack"]);
      expect((await sql`select id from flywheel.tool_connections where company_id = ${org}`).map((row) => row.id)).toEqual([slackConnection]);
      expect((await sql`select key from flywheel.company_secrets where company_id = ${org}`).map((row) => row.key)).toEqual(["SLACK_BOT_TOKEN_A"]);
    } finally {
      await at0115.close();
      await rm(dir, { recursive: true, force: true });
    }
  });
});

/**
 * 0117 removes the 2 tables, the column and the 13 labels of the supervisor agent. This test fills a database at 0116
 * with a row of each kind that the agent wrote, and a row beside each one that must stay. Then it applies 0117.
 */
describe("0117 removes what only the supervisor agent used", () => {
  it("removes each row of the agent, and keeps each row beside it", async () => {
    const dir = await migrationsThrough(116);
    const at0116 = await createTestDatabase({ fresh: true, suffix: "at_0116", dir });
    const release = await migrationsThrough(117);
    const sql = at0116.sql;
    const id = () => newId();
    const [org, project] = [id(), id()];
    const agentIds = { supervisor: id(), pausedByIt: id(), pausedByBudget: id() };
    const taskIds = { finding: id(), retry: id() };
    const blockers = { paged: id(), clearedByIt: id(), clearedByPerson: id() };
    const labelsOf = async (type: string) =>
      (
        await sql<{ enumlabel: string }[]>`
        select e.enumlabel from pg_enum e
        join pg_type ty on ty.oid = e.enumtypid
        join pg_namespace n on n.oid = ty.typnamespace
        where n.nspname = 'flywheel' and ty.typname = ${type}
        order by e.enumsortorder`
      ).map((row) => row.enumlabel);
    try {
      await sql.begin(async (tx) => {
        // Only the rows of this test matter, so the foreign keys are off.
        await tx.unsafe("set local session_replication_role = replica");
        await tx`insert into flywheel.companies (id, slug, name, settings, task_key, pause_reason) values (${org}, 'acme', 'Acme', '{}'::jsonb, 'ACME', 'supervisor')`;
        await tx`insert into flywheel.projects (id, company_id, key, name, pause_reason) values (${project}, ${org}, 'SITE', 'Site', 'supervisor')`;
        await tx`insert into flywheel.agents (id, company_id, slug, name, title, avatar_seed, role, permissions) values (${agentIds.supervisor}, ${org}, 'supervisor', 'Supervisor', 'Supervisor', 's', 'supervisor', '{"preset":"supervisor","boundary":null,"extraClaims":[],"revokedClaims":[]}'::jsonb)`;
        await tx`insert into flywheel.agents (id, company_id, slug, name, title, avatar_seed, role, status, pause_reason) values (${agentIds.pausedByIt}, ${org}, 'writer', 'Writer', 'Writer', 'w', 'pm', 'paused', 'supervisor'), (${agentIds.pausedByBudget}, ${org}, 'editor', 'Editor', 'Editor', 'e', 'pm', 'paused', 'budget')`;
        await tx`insert into flywheel.supervisor_limits (company_id) values (${org})`;
        await tx`insert into flywheel.supervisor_findings (id, company_id, summary) values (${id()}, ${org}, 'The brief is old.')`;
        await tx`insert into flywheel.supervisor_actions (id, company_id, cause, action, code, finding_id) values (${id()}, ${org}, 'supervisor_judgement', 'paged', 'supervisor_paged', null), (${id()}, ${org}, 'retry_exhausted', 'retried', 'supervisor_retried', null), (${id()}, ${org}, 'supervisor_judgement', 'paused', 'paused', ${id()})`;
        await tx`insert into flywheel.tasks (id, company_id, identifier, title, blocked_reason_code, blocked_reason_params, blocked_since) values (${taskIds.finding}, ${org}, 'ACME-1', 'A page', 'supervisor_finding', '{"summary":"The brief is old"}'::jsonb, now()), (${taskIds.retry}, ${org}, 'ACME-2', 'A page', 'retry_exhausted', '{"agent":"Writer"}'::jsonb, now())`;
        await tx`insert into flywheel.task_blockers (id, company_id, task_id, cause) values (${blockers.paged}, ${org}, ${taskIds.finding}, 'supervisor_paged')`;
        await tx`insert into flywheel.task_blockers (id, company_id, task_id, cause, resolved_at, resolved_by) values (${blockers.clearedByIt}, ${org}, ${taskIds.retry}, 'agent_error', now(), 'supervisor'), (${blockers.clearedByPerson}, ${org}, ${taskIds.retry}, 'agent_error', now(), 'operator')`;
      });

      await migrate(at0116.db, { dir: release });
      expect(await pendingMigrations(at0116.db, { dir: release })).toEqual([]);

      const agentRows = await sql<{ id: string; role: string; status: string; pause_reason: string | null; preset: string | null }[]>`select id, role, status, pause_reason, permissions->>'preset' as preset from flywheel.agents where company_id = ${org}`;
      const agentOf = (agentId: string) => agentRows.find((row) => row.id === agentId)!;
      expect(agentOf(agentIds.supervisor)).toMatchObject({ role: "general", status: "active", preset: "standard" });
      expect(agentOf(agentIds.pausedByIt)).toMatchObject({ role: "pm", status: "paused", pause_reason: "manual" });
      expect(agentOf(agentIds.pausedByBudget)).toMatchObject({ role: "pm", status: "paused", pause_reason: "budget" });
      expect(await sql`select pause_reason from flywheel.companies where id = ${org}`).toEqual([{ pause_reason: "manual" }]);
      expect(await sql`select pause_reason from flywheel.projects where id = ${project}`).toEqual([{ pause_reason: "manual" }]);

      const tables = (await sql<{ table_name: string }[]>`select table_name from information_schema.tables where table_schema = 'flywheel' and table_name like 'supervisor_%'`).map((row) => row.table_name);
      expect(tables).toEqual(["supervisor_actions"]);
      const columns = (await sql<{ column_name: string }[]>`select column_name from information_schema.columns where table_schema = 'flywheel' and table_name = 'supervisor_actions'`).map((row) => row.column_name);
      expect(columns).not.toContain("finding_id");
      expect((await sql`select action from flywheel.supervisor_actions where company_id = ${org} order by action`).map((row) => row.action)).toEqual(["retried", "paged"]);

      const taskRows = await sql<{ id: string; blocked_reason_code: string | null; blocked_reason_params: unknown; blocked_since: Date | null }[]>`select id, blocked_reason_code, blocked_reason_params, blocked_since from flywheel.tasks where company_id = ${org}`;
      const taskOf = (taskId: string) => taskRows.find((row) => row.id === taskId)!;
      expect(taskOf(taskIds.finding)).toMatchObject({ blocked_reason_code: null, blocked_reason_params: null, blocked_since: null });
      expect(taskOf(taskIds.retry)).toMatchObject({ blocked_reason_code: "retry_exhausted", blocked_reason_params: { agent: "Writer" } });
      const blockerRows = await sql<{ id: string; resolved_by: string | null }[]>`select id, resolved_by from flywheel.task_blockers where company_id = ${org}`;
      expect(Object.fromEntries(blockerRows.map((row) => [row.id, row.resolved_by]))).toEqual({ [blockers.clearedByIt]: "superseded", [blockers.clearedByPerson]: "operator" });

      expect(await labelsOf("agent_role")).toEqual([...AGENT_ROLES]);
      expect(await labelsOf("pause_reason")).toEqual(["manual", "budget"]);
      expect(await labelsOf("blocker_resolution")).toEqual(["wake_admitted", "run_advanced", "operator", "superseded"]);
      expect(await labelsOf("supervisor_action_kind")).toEqual(["retried", "reconciled", "released_and_rewoke", "waited_and_rewoke", "paged"]);
    } finally {
      await at0116.close();
      await rm(release, { recursive: true, force: true });
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("0118 removes the 2 claims of the supervisor agent from each agent", () => {
  it("removes the 2 claims from the extra claims and the revoked claims, keeps each other claim, and a second run writes nothing", async () => {
    const file = await readFile(join(MIGRATIONS_DIR, "0118_supervision_claims_go.sql"), "utf8");
    const [org, both, revoked, none] = [newId(), newId(), newId(), newId()];
    const permissions = (extraClaims: string[], revokedClaims: string[]) => JSON.stringify({ preset: "standard", extraClaims, revokedClaims, boundary: null, assignment: { mode: "company_default", blockAssignment: false } });
    await t.sql`insert into flywheel.companies (id, slug, name, settings, task_key) values (${org}, 'claims', 'Claims', '{}'::jsonb, 'CLAIMS')`;
    const insert = (id: string, slug: string, extraClaims: string[], revokedClaims: string[]) =>
      t.sql`insert into flywheel.agents (id, company_id, slug, name, title, avatar_seed, permissions) values (${id}, ${org}, ${slug}, ${slug}, 'Writer', ${slug}, ${permissions(extraClaims, revokedClaims)}::jsonb)`;
    await insert(both, "both", ["tools:request", "supervision:read", "routines:read", "supervision:act"], []);
    await insert(revoked, "revoked", ["supervision:act"], ["supervision:read", "tools:use"]);
    await insert(none, "none", ["tools:request"], ["tools:use"]);
    const stored = async () => {
      const rows = await t.sql<{ id: string; permissions: { extraClaims: string[]; revokedClaims: string[] }; xmin: string }[]>`select id, permissions, xmin::text from flywheel.agents where company_id = ${org}`;
      return Object.fromEntries(rows.map((row) => [row.id, { extraClaims: row.permissions.extraClaims, revokedClaims: row.permissions.revokedClaims, xmin: row.xmin }]));
    };
    const before = await stored();
    await t.sql.unsafe(file);
    const after = await stored();
    expect(after[both]).toMatchObject({ extraClaims: ["tools:request", "routines:read"], revokedClaims: [] });
    expect(after[revoked]).toMatchObject({ extraClaims: [], revokedClaims: ["tools:use"] });
    // The file does not write a row that holds neither claim.
    expect(after[none]).toEqual(before[none]);
    await t.sql.unsafe(file);
    expect(await stored()).toEqual(after);
    await t.sql`delete from flywheel.companies where id = ${org}`;
  });
});

/**
 * 0119 drops the column that held the type of a scheduled item. This test fills a database at 0118 with 1 task with
 * a planned type and 1 with none. Then it applies 0119.
 */
describe("0119 drops the planned type of a task", () => {
  it("drops the column, and keeps each task with each other value", async () => {
    const dir = await migrationsThrough(118);
    const at0118 = await createTestDatabase({ fresh: true, suffix: "at_0118", dir });
    const sql = at0118.sql;
    const [org, planned, plain, type] = [newId(), newId(), newId(), newId()];
    try {
      await sql.begin(async (tx) => {
        // Only the rows of this test matter, so the foreign keys are off.
        await tx.unsafe("set local session_replication_role = replica");
        await tx`insert into flywheel.companies (id, slug, name, settings, task_key) values (${org}, 'acme', 'Acme', '{}'::jsonb, 'ACME')`;
        await tx`insert into flywheel.tasks (id, company_id, identifier, title, status, starts_at, planned_type_id) values (${planned}, ${org}, 'ACME-1', 'Vector database pricing', 'scheduled', '2026-12-01T09:00:00Z', ${type})`;
        await tx`insert into flywheel.tasks (id, company_id, identifier, title, status) values (${plain}, ${org}, 'ACME-2', 'Read the numbers', 'todo')`;
      });

      await migrate(at0118.db);
      expect(await pendingMigrations(at0118.db)).toEqual([]);

      const columns = (await sql<{ column_name: string }[]>`select column_name from information_schema.columns where table_schema = 'flywheel' and table_name = 'tasks'`).map((row) => row.column_name);
      expect(columns).not.toContain("planned_type_id");
      // This client gives a time as text.
      const rows = await sql<{ identifier: string; title: string; status: string; starts_at: string | null }[]>`select identifier, title, status, starts_at from flywheel.tasks where company_id = ${org} order by identifier`;
      expect(rows.map((row) => ({ ...row, starts_at: row.starts_at ? new Date(row.starts_at).toISOString() : null }))).toEqual([
        { identifier: "ACME-1", title: "Vector database pricing", status: "scheduled", starts_at: "2026-12-01T09:00:00.000Z" },
        { identifier: "ACME-2", title: "Read the numbers", status: "todo", starts_at: null },
      ]);
    } finally {
      await at0118.close();
      await rm(dir, { recursive: true, force: true });
    }
  });
});

/**
 * 0120 removes 3 texts that setup once wrote from server code into the instruction of a routine. This test fills a
 * database at 0119 with 7 routines. 4 hold a text as setup wrote it. 3 do not.
 */
describe("0120 removes the text of the server from each installed routine", () => {
  const STEPS = [
    "1. Call read_plan_needs with your business function's id.",
    '2. When it returns no reason, write "Nothing to plan" on this task and mark it done. Stop here.',
    "3. Read each reason. Read the readings of each result check it names.",
    "4. For each goal it names, put the work the goal needs on the schedule with schedule_work. Or call hold_plan with the goal id and the reason to add no work.",
    "5. Mark this task done. Give one sentence for each goal: what you scheduled, or why you held it.",
  ];
  const DECISION =
    "Then decide on each routine of your function. Read them with list_routines. Keep it, change it with update_routine, or stop it with update_routine and enabled false. Delete a routine that repeats another one with delete_routine. Give the numbers as the reason for each change. File a task for each new chance the numbers show. Give each task an end that an agent can reach.";
  const readingBlock = (functionId: string) =>
    [
      "",
      "Read these numbers, one fact each:",
      "- views (Views), on https://studio.example/analytics",
      "- watch_hours (Watch hours)",
      "",
      `Read the measure ids from GET /api/v1/companies/{companyId}/business-functions/${functionId}/measures.`,
      "Then post each reading to POST /api/v1/companies/{companyId}/facts.",
      "Give the measure id, the value and the time you read the number.",
      "Open the page in the browser this product runs.",
      "The server records a page read only while that browser is open on the page.",
    ].join("\n");
  const SUMMARY = "The text that setup added from server code is removed. The method is in a skill.";

  it("changes each routine that holds a text as setup wrote it, with 1 new revision, and keeps each other routine", async () => {
    const dir = await migrationsThrough(119);
    const at0119 = await createTestDatabase({ fresh: true, suffix: "at_0119", dir });
    const sql = at0119.sql;
    const org = newId();
    const functionId = newId();
    const changedByPerson = [...STEPS.slice(0, 3), "4. For each goal it names, put 2 items on the schedule.", STEPS[4]!].join("\n");
    const routines = {
      planned: { id: newId(), name: "Plan the schedule", keptKey: "plan-the-schedule", before: STEPS.join("\n"), after: "Plan the schedule of each goal that needs work." },
      plannedChanged: { id: newId(), name: "Plan the schedule", keptKey: "plan-the-schedule", before: changedByPerson, after: null },
      review: { id: newId(), name: "Weekly review", keptKey: null, before: `Score the week.\n\n${DECISION}`, after: "Score the week." },
      reviewChanged: { id: newId(), name: "Weekly review", keptKey: null, before: `${DECISION}\n\nThen update the content plan.`, after: null },
      reading: { id: newId(), name: "Studio reading", keptKey: null, before: `Read the 3 numbers.\n${readingBlock(functionId)}`, after: "Read the 3 numbers." },
      reviewWithReading: { id: newId(), name: "Weekly review", keptKey: null, before: `Score the week.\n\n${DECISION}\n${readingBlock(functionId)}`, after: "Score the week." },
      report: { id: newId(), name: "Daily report", keptKey: null, before: "Write the report.", after: null },
    };
    const definitionOf = (name: string, instructions: string) => ({ name, description: "", instructions, taskTitle: name, agentId: null, projectId: null, priority: 0, enabled: true, skipWhenOpen: true, onOverlap: "skip", onMissed: "skip", skipWhenQuiet: false });
    const stored = async () => {
      const rows = await sql<{ id: string; instructions: string; moved: boolean }[]>`select id, instructions, updated_at > '2026-01-01T00:00:00Z' as moved from flywheel.routines where company_id = ${org}`;
      const revisions = await sql<{ routine_id: string; revision_number: number; definition: Record<string, unknown>; summary: string | null; author_kind: string | null; author_id: string | null }[]>`
        select routine_id, revision_number, definition, summary, author_kind, author_id from flywheel.routine_revisions where company_id = ${org} order by routine_id, revision_number`;
      return Object.fromEntries(rows.map((row) => [row.id, { instructions: row.instructions, moved: row.moved, revisions: revisions.filter((revision) => revision.routine_id === row.id) }]));
    };
    try {
      await sql.begin(async (tx) => {
        // Only the rows of this test matter, so the foreign keys are off.
        await tx.unsafe("set local session_replication_role = replica");
        await tx`insert into flywheel.companies (id, slug, name, settings, task_key) values (${org}, 'acme', 'Acme', '{}'::jsonb, 'ACME')`;
        for (const routine of Object.values(routines)) {
          await tx`insert into flywheel.routines (id, company_id, name, instructions, task_title, kept_key, updated_at) values (${routine.id}, ${org}, ${routine.name}, ${routine.before}, ${routine.name}, ${routine.keptKey}, '2026-01-01T00:00:00Z')`;
          await tx`insert into flywheel.routine_revisions (id, company_id, routine_id, revision_number, definition, summary) values (${newId()}, ${org}, ${routine.id}, 1, ${JSON.stringify(definitionOf(routine.name, routine.before))}::jsonb, 'Created')`;
        }
      });

      await migrate(at0119.db);
      expect(await pendingMigrations(at0119.db)).toEqual([]);

      const after = await stored();
      for (const routine of Object.values(routines)) {
        const row = after[routine.id]!;
        if (routine.after === null) {
          expect(row, routine.name).toMatchObject({ instructions: routine.before, moved: false });
          expect(row.revisions, routine.name).toHaveLength(1);
          continue;
        }
        expect(row, routine.name).toMatchObject({ instructions: routine.after, moved: true });
        expect(row.revisions.map((revision) => revision.revision_number), routine.name).toEqual([1, 2]);
        // The revision before keeps the old text, so a person can restore it.
        expect(row.revisions[0]!.definition, routine.name).toEqual(definitionOf(routine.name, routine.before));
        expect(row.revisions[1], routine.name).toMatchObject({ definition: definitionOf(routine.name, routine.after), summary: SUMMARY, author_kind: null, author_id: null });
      }

      // A second run finds no text of setup, so it writes nothing.
      for (const statement of await customStatements("0120_installed_routines_lose_server_text.sql")) await sql.unsafe(statement);
      expect(await stored()).toEqual(after);
    } finally {
      await at0119.close();
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("migrate commits a file that adds an enum label before the next file", () => {
  it("one migrate from 0065 applies 0066 and 0067 to a database with guardrails", async () => {
    const baseUrl = process.env.FLYWHEEL_DATABASE_URL ?? DEFAULT_DATABASE_URL;
    const name = testDatabaseName(baseUrl, "upgrade");
    const url = new URL(baseUrl);
    const maintenance = postgres({ host: url.hostname, port: Number(url.port || 5432), user: decodeURIComponent(url.username), password: decodeURIComponent(url.password), database: "postgres", max: 1, onnotice: () => {} });
    await maintenance.unsafe(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await maintenance.unsafe(`CREATE DATABASE "${name}"`);
    url.pathname = `/${name}`;
    const sql = postgres(url.toString(), { max: 1, onnotice: () => {} });
    // The migrations up to 0065, as a database had them before Part C.
    const dir = await migrationsThrough(65);
    try {
      const db = createDatabase(sql);
      await migrate(db, { dir });
      expect(await pendingMigrations(db)).toEqual(expect.arrayContaining(["0066_act_kinds", "0067_guardrails_for_old_stops"]));

      const [companyId, teamId, functionId] = [newId(), newId(), newId()];
      await sql`insert into flywheel.companies (id, slug, name, settings, task_key) values (${companyId}, 'acme', 'Acme', ${JSON.stringify({ disposition: { skepticism: 3, literalism: 3, empathy: 3 } })}::jsonb, 'ACME')`;
      await sql`insert into flywheel.teams (id, company_id, name, slug) values (${teamId}, ${companyId}, 'Marketing', 'marketing')`;
      await sql`insert into flywheel.business_functions (id, company_id, team_id, name, slug) values (${functionId}, ${companyId}, ${teamId}, 'SEO', 'seo')`;
      await sql`insert into flywheel.rules (id, company_id, business_function_id, text, act, source, status, created_by_kind, created_by_id) values (${newId()}, ${companyId}, ${functionId}, 'Ask me the first time the team does a new kind of outside act.', 'new_kind_of_act', 'guardrail', 'active', 'user', ${companyId})`;

      // The full migrate also applies 0073, 0074 and 0075, which write the change_pacing, change_north_star and set_goal guardrails.
      // 0086 drops the first-use guardrail, so its current row is the dropped one.
      await migrate(db);
      const rows = await sql<{ act: string; status: string }[]>`select act, status from flywheel.rules where company_id = ${companyId} and retired_at is null`;
      expect(rows.filter((r) => r.status === "dropped").map((r) => r.act)).toEqual(["new_kind_of_act"]);
      expect(rows.map((r) => r.act).sort()).toEqual(["accept_plan", "cancel_task", "change_north_star", "change_pacing", "change_testing", "create_function", "new_kind_of_act", "retire_agent", "set_goal"].sort());
      expect(await pendingMigrations(db)).toEqual([]);
    } finally {
      await sql.end({ timeout: 5 });
      await maintenance.unsafe(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
      await maintenance.end({ timeout: 2 });
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("0095 an installed type reads at the catalog's offsets", () => {
  async function aType(companyId: string, teamId: string, solutionKey: string, key: string, readsAt: number[] | null) {
    const functionId = newId();
    const typeId = newId();
    await t.sql`insert into flywheel.business_functions (id, company_id, team_id, name, slug, solution_key) values (${functionId}, ${companyId}, ${teamId}, ${key}, ${`fn-${functionId.slice(-8)}`}, ${solutionKey})`;
    await t.sql`insert into flywheel.deliverable_types (id, company_id, business_function_id, key, label, result_after_hours, result_reads_at_hours) values (${typeId}, ${companyId}, ${functionId}, ${key}, ${key}, 168, ${readsAt})`;
    return typeId;
  }
  const readsAtOf = async (typeId: string) => (await t.sql<{ r: number[] | null }[]>`select result_reads_at_hours as r from flywheel.deliverable_types where id = ${typeId}`)[0]!.r;

  it("sets the offsets of the catalog's short video and article when they are null, and keeps every other type", async () => {
    await t.reset();
    const companyId = newId();
    const teamId = newId();
    await t.db.insert(companies).values({ id: companyId, slug: `acme-${companyId.slice(-6)}`, name: "Acme", settings: { disposition: { skepticism: 3, literalism: 3, empathy: 3 } }, taskKey: "ACME" });
    await t.sql`insert into flywheel.teams (id, company_id, name, slug) values (${teamId}, ${companyId}, 'Media', 'media')`;
    const video = await aType(companyId, teamId, "run-a-youtube-channel", "short-video", null);
    const article = await aType(companyId, teamId, "automate-seo-strategy", "article", null);
    const changed = await aType(companyId, teamId, "run-a-youtube-channel", "short-video", [48]);
    const byHand = await aType(companyId, teamId, "", "short-video", null);
    const otherEntry = await aType(companyId, teamId, "run-social-media", "article", null);

    const statements = (await customStatements("0095_acoustic_juggernaut.sql")).filter((statement) => statement.startsWith("UPDATE"));
    expect(statements).toHaveLength(2);
    for (let pass = 0; pass < 2; pass++) for (const statement of statements) await t.db.execute(raw.raw(statement));

    expect(await readsAtOf(video)).toEqual([24, 72, 168]);
    expect(await readsAtOf(article)).toEqual([168, 336, 672]);
    expect(await readsAtOf(changed)).toEqual([48]);
    expect(await readsAtOf(byHand)).toBeNull();
    expect(await readsAtOf(otherEntry)).toBeNull();
  });
});

describe("0072 the north star, goals, hypotheses and team tests", () => {
  async function aFunction(): Promise<{ companyId: string; teamId: string; functionId: string }> {
    await t.reset();
    const [companyId, teamId, functionId] = [newId(), newId(), newId()];
    await t.sql`insert into flywheel.companies (id, slug, name, settings, task_key) values (${companyId}, ${`acme-${companyId.slice(-6)}`}, 'Acme', ${JSON.stringify({ disposition: { skepticism: 3, literalism: 3, empathy: 3 } })}::jsonb, 'ACME')`;
    await t.sql`insert into flywheel.teams (id, company_id, name, slug) values (${teamId}, ${companyId}, 'Marketing', 'marketing')`;
    await t.sql`insert into flywheel.business_functions (id, company_id, team_id, name, slug) values (${functionId}, ${companyId}, ${teamId}, 'SEO', 'seo')`;
    return { companyId, teamId, functionId };
  }

  async function aHypothesis(companyId: string, teamId: string, functionId: string, slug: string): Promise<string> {
    const id = newId();
    await t.sql`
      insert into flywheel.hypotheses (id, company_id, team_id, business_function_id, slug, title, statement, measure_key, expected, scope)
      values (${id}, ${companyId}, ${teamId}, ${functionId}, ${slug}, 'Shorter titles', 'Shorter titles get more clicks because they fit the screen.', 'views', ${JSON.stringify({ direction: "up" })}::jsonb, 'piece')`;
    return id;
  }

  it("creates the six tables with the columns of PRD section 6", async () => {
    expect(await columnNames("north_stars")).toEqual(["body", "business_function_id", "company_id", "confirmed_by_user_id", "created_at", "done_value", "id", "measure_key", "statement", "status", "updated_at"]);
    expect(await columnNames("north_star_measures")).toEqual(["measure_key", "north_star_id", "position"]);
    expect(await columnNames("north_star_days")).toEqual(["current", "day", "north_star_id", "projected_done_on", "trend"]);
    expect(await columnNames("goals")).toEqual(
      ["approach", "business_function_id", "company_id", "created_at", "created_by_id", "created_by_kind", "decision", "end_on", "hypothesis_id", "id", "measure_key", "metric_kpi_id", "plan_quiet_reason", "plan_quiet_since", "shape", "start_measured", "start_on", "start_value", "status", "target", "updated_at"],
    );
    expect(await columnNames("goal_paces")).toEqual(["actual_rate", "actual_rate_kind", "current", "day", "expected_now", "goal_id", "needed_rate", "needed_rate_kind", "projected", "status"]);
    expect(await columnNames("hypotheses")).toEqual(
      ["business_function_id", "company_id", "created_at", "created_by_id", "created_by_kind", "decided_on", "decision", "evidence", "expected", "id", "measure_key", "scope", "slug", "statement", "status", "team_id", "title", "updated_at"],
    );
    expect(await columnNames("team_tests")).toEqual(
      ["alternate", "business_function_id", "change", "company_id", "created_at", "decided_at", "decision", "hypothesis_id", "id", "measure_key", "other_causes_checked", "period_days", "reason", "result", "review_on", "review_task_id", "start_on", "status"],
    );
  });

  it("adds the new columns, with the defaults that keep old rows valid", async () => {
    expect(await columnNames("tasks")).toEqual(expect.arrayContaining(["starts_at", "goal_id"]));
    expect(await columnNames("deliverable_types")).toContain("result_after_hours");
    expect(await columnNames("experiments")).toContain("hypothesis_id");
    expect(await columnNames("business_functions")).toEqual(expect.arrayContaining(["pacing", "result_reader_agent_id", "outcome_daily_on"]));
    const { companyId, functionId } = await aFunction();
    const [fn] = await t.sql<{ pacing: unknown }[]>`select pacing from flywheel.business_functions where id = ${functionId}`;
    expect(fn!.pacing).toEqual({});
    const [org] = await t.sql<{ pacing: unknown }[]>`select pacing from flywheel.companies where id = ${companyId}`;
    expect(org!.pacing).toEqual({});
    const measureId = newId();
    await t.sql`insert into flywheel.measures (id, company_id, business_function_id, key, name, source) values (${measureId}, ${companyId}, ${functionId}, 'views', 'Views', 'agent')`;
    const [measure] = await t.sql<{ settle_days: number }[]>`select settle_days from flywheel.measures where id = ${measureId}`;
    expect(measure!.settle_days).toBe(0);
    expect(await indexNames()).toEqual(expect.arrayContaining(["tasks_scheduled_starts_idx", "north_stars_function_active_uq", "hypotheses_team_slug_uq", "tasks_goal_idx", "hypotheses_function_idx", "experiments_hypothesis_idx"]));
  });

  it("keeps one active north star per function, and any number of ended ones", async () => {
    const { companyId, functionId } = await aFunction();
    const star = (status: string) => t.sql`
      insert into flywheel.north_stars (id, company_id, business_function_id, statement, measure_key, status)
      values (${newId()}, ${companyId}, ${functionId}, 'Reach many readers', 'views', ${status})`;
    await star("ended");
    await star("ended");
    await star("active");
    await expect(star("active")).rejects.toSatisfy((err) => pgCode(err) === "23505");
  });

  it("names a hypothesis once per team, and the same slug in another team is fine", async () => {
    const { companyId, teamId, functionId } = await aFunction();
    await aHypothesis(companyId, teamId, functionId, "short-titles");
    await expect(aHypothesis(companyId, teamId, functionId, "short-titles")).rejects.toSatisfy((err) => pgCode(err) === "23505");
    const [otherTeam, otherFunction] = [newId(), newId()];
    await t.sql`insert into flywheel.teams (id, company_id, name, slug) values (${otherTeam}, ${companyId}, 'Sales', 'sales')`;
    await t.sql`insert into flywheel.business_functions (id, company_id, team_id, name, slug) values (${otherFunction}, ${companyId}, ${otherTeam}, 'Outreach', 'outreach')`;
    await expect(aHypothesis(companyId, otherTeam, otherFunction, "short-titles")).resolves.toBeDefined();
  });

  it("keeps a pace row once per goal and day, and clears a task's goal when the goal goes", async () => {
    const { companyId, teamId, functionId } = await aFunction();
    const hypothesisId = await aHypothesis(companyId, teamId, functionId, "short-titles");
    const goalId = newId();
    await t.sql`
      insert into flywheel.goals (id, company_id, business_function_id, hypothesis_id, measure_key, start_value, target, start_on, end_on, shape, approach, status)
      values (${goalId}, ${companyId}, ${functionId}, ${hypothesisId}, 'views', 100, 120, '2026-11-01', '2026-12-01', 'linear', 'Write shorter titles.', 'active')`;
    const pace = () => t.sql`
      insert into flywheel.goal_paces (goal_id, day, current, expected_now, status)
      values (${goalId}, '2026-11-10', 104.5, 106, 'behind')`;
    await pace();
    await expect(pace()).rejects.toSatisfy((err) => pgCode(err) === "23505");

    const taskId = newId();
    await t.sql`
      insert into flywheel.tasks (id, company_id, identifier, title, status, starts_at, goal_id)
      values (${taskId}, ${companyId}, 'ACME-1', 'Write a post', 'scheduled', '2026-11-12T09:00:00Z', ${goalId})`;
    await t.sql`delete from flywheel.goals where id = ${goalId}`;
    const [task] = await t.sql<{ goal_id: string | null; status: string }[]>`select goal_id, status from flywheel.tasks where id = ${taskId}`;
    expect(task).toEqual({ goal_id: null, status: "scheduled" });
    expect(await t.sql`select goal_id from flywheel.goal_paces where goal_id = ${goalId}`).toHaveLength(0);
  });

  it("refuses to delete a hypothesis that a goal or a team test names, and refuses a rate kind it does not know", async () => {
    const { companyId, teamId, functionId } = await aFunction();
    const hypothesisId = await aHypothesis(companyId, teamId, functionId, "short-titles");
    const goalId = newId();
    await t.sql`
      insert into flywheel.goals (id, company_id, business_function_id, hypothesis_id, measure_key, start_value, target, start_on, end_on, approach)
      values (${goalId}, ${companyId}, ${functionId}, ${hypothesisId}, 'views', 100, 120, '2026-11-01', '2026-12-01', 'Write shorter titles.')`;
    await expect(t.sql`delete from flywheel.hypotheses where id = ${hypothesisId}`).rejects.toSatisfy((err) => pgCode(err) === "23503");
    expect(await t.sql`select id from flywheel.goals where id = ${goalId}`).toHaveLength(1);

    const otherId = await aHypothesis(companyId, teamId, functionId, "weekly-review");
    await t.sql`
      insert into flywheel.team_tests (id, company_id, business_function_id, hypothesis_id, measure_key, change, start_on, period_days, review_on)
      values (${newId()}, ${companyId}, ${functionId}, ${otherId}, 'views', 'Post twice a week.', '2026-11-01', 14, '2026-11-29')`;
    await expect(t.sql`delete from flywheel.hypotheses where id = ${otherId}`).rejects.toSatisfy((err) => pgCode(err) === "23503");

    const pace = (day: string, kind: string) => t.sql`
      insert into flywheel.goal_paces (goal_id, day, expected_now, needed_rate, needed_rate_kind, status)
      values (${goalId}, ${day}, 106, 0.5, ${kind}, 'behind')`;
    await expect(pace("2026-11-11", "linear")).resolves.toBeDefined();
    await expect(pace("2026-11-12", "steep")).rejects.toSatisfy((err) => pgCode(err) === "23514");
  });

  it("the Drizzle schema and the applied migrations agree (no drift)", async () => {
    await expect(noPendingMigrations()).resolves.toBe(true);
  });
});

describe("0151 the getting-started steps of a function", () => {
  it("0151 adds the table", async () => {
    expect(await tableNames()).toContain("function_path_steps");
    expect(await columnNames("function_path_steps")).toEqual(["business_function_id", "checkpoint_interaction_id", "company_id", "done_at", "id", "opened_at", "status", "step_key", "task_id", "work_product_id"]);
  });

  it("0152 indexes a step by its task, and the index is not unique", async () => {
    const [row] = await t.sql<{ indexdef: string }[]>`select indexdef from pg_indexes where schemaname = 'flywheel' and indexname = 'function_path_steps_task_idx'`;
    expect(row?.indexdef).toContain("(task_id)");
    expect(row?.indexdef).not.toContain("UNIQUE");
  });

  it("0151 keeps one row per function and step, clears a deleted task, and drops the rows of a deleted function", async () => {
    await t.reset();
    const c = { id: newId(), slug: `acme-${newId().slice(-6)}`, name: "Acme", settings: { disposition: { skepticism: 3, literalism: 3, empathy: 3 } }, taskKey: "ACME" };
    await t.db.insert(companies).values(c);
    const teamId = newId();
    const functionId = newId();
    const taskId = newId();
    await t.sql`insert into flywheel.teams (id, company_id, name, slug) values (${teamId}, ${c.id}, 'Marketing', 'marketing')`;
    await t.sql`insert into flywheel.business_functions (id, company_id, team_id, name, slug) values (${functionId}, ${c.id}, ${teamId}, 'SEO', 'seo')`;
    await t.sql`insert into flywheel.tasks (id, company_id, identifier, title, business_function_id) values (${taskId}, ${c.id}, 'ACME-1', 'Discovery', ${functionId})`;
    await t.sql`insert into flywheel.function_path_steps (id, company_id, business_function_id, step_key, task_id) values (${newId()}, ${c.id}, ${functionId}, 'discovery', ${taskId})`;
    await expect(t.sql`insert into flywheel.function_path_steps (id, company_id, business_function_id, step_key) values (${newId()}, ${c.id}, ${functionId}, 'discovery')`).rejects.toSatisfy((err) => pgCode(err) === "23505");
    const [row] = await t.sql<{ status: string; done_at: Date | null }[]>`select status, done_at from flywheel.function_path_steps where business_function_id = ${functionId}`;
    expect(row).toEqual({ status: "open", done_at: null });
    await t.sql`delete from flywheel.tasks where id = ${taskId}`;
    const [cleared] = await t.sql<{ task_id: string | null }[]>`select task_id from flywheel.function_path_steps where business_function_id = ${functionId}`;
    expect(cleared?.task_id).toBeNull();
    await t.sql`delete from flywheel.business_functions where id = ${functionId}`;
    const [after] = await t.sql<{ n: number }[]>`select count(*)::int as n from flywheel.function_path_steps`;
    expect(after?.n).toBe(0);
  });

  it("the Drizzle schema and the applied migrations agree (no drift)", async () => {
    await expect(noPendingMigrations()).resolves.toBe(true);
  });
});

describe("0153 what a document is for, and its cap", () => {
  it("0153 adds purpose and max_chars to documents, both nullable", async () => {
    expect(await columnNames("documents")).toEqual(expect.arrayContaining(["purpose", "max_chars"]));
    const rows = await t.sql<{ column_name: string; is_nullable: string; data_type: string }[]>`
      select column_name, is_nullable, data_type from information_schema.columns
      where table_schema = 'flywheel' and table_name = 'documents' and column_name in ('purpose', 'max_chars') order by column_name`;
    expect(rows.map((r) => ({ ...r }))).toEqual([
      { column_name: "max_chars", is_nullable: "YES", data_type: "integer" },
      { column_name: "purpose", is_nullable: "YES", data_type: "text" },
    ]);
  });
});

describe("0154 the folder of a function", () => {
  it("0154 gives the shared directory to the first function of each entry and to each hand-made function, and leaves a later function of the same entry to its slug", async () => {
    await t.reset();
    const org = newId();
    const team = newId();
    await t.sql`insert into flywheel.companies (id, slug, name, settings, task_key) values (${org}, 'folders', 'Folders', '{}'::jsonb, 'FOLD')`;
    await t.sql`insert into flywheel.teams (id, company_id, name, slug) values (${team}, ${org}, 'Team', 'team')`;
    const insert = async (slug: string, solutionKey: string, createdAt: string) => {
      const id = newId();
      await t.sql`insert into flywheel.business_functions (id, company_id, team_id, name, slug, solution_key, created_at) values (${id}, ${org}, ${team}, ${slug}, ${slug}, ${solutionKey}, ${createdAt}::timestamptz)`;
      return id;
    };
    const first = await insert("first-channel", "run-a-youtube-channel", "2026-11-30T10:00:00Z");
    const second = await insert("second-channel", "run-a-youtube-channel", "2026-12-02T10:00:00Z");
    const other = await insert("seo", "run-seo", "2026-12-01T10:00:00Z");
    const byHand = await insert("by-hand", "", "2026-12-01T11:00:00Z");
    const byHandToo = await insert("by-hand-too", "", "2026-12-01T12:00:00Z");
    for (const statement of await fillStatementsOf("0154_function_work_dir.sql")) await t.sql.unsafe(statement);
    const rows = await t.sql<{ id: string; work_dir: string | null }[]>`select id, work_dir from flywheel.business_functions where company_id = ${org}`;
    const folder = Object.fromEntries(rows.map((row) => [row.id, row.work_dir]));
    expect(folder).toEqual({ [first]: ".", [second]: null, [other]: ".", [byHand]: ".", [byHandToo]: "." });
    const [column] = await t.sql<{ is_nullable: string; data_type: string }[]>`select is_nullable, data_type from information_schema.columns where table_schema = 'flywheel' and table_name = 'business_functions' and column_name = 'work_dir'`;
    expect({ ...column }).toEqual({ is_nullable: "YES", data_type: "text" });
  });

  it("the Drizzle schema and the applied migrations agree (no drift)", async () => {
    await expect(noPendingMigrations()).resolves.toBe(true);
  });
});

describe("0155 the saved logins of a function", () => {
  it("0155 adds a nullable business_function_id to saved logins, browsers and access requests", async () => {
    for (const table of ["browser_identities", "browser_sessions", "access_requests"]) {
      const [column] = await t.sql<{ is_nullable: string; data_type: string }[]>`select is_nullable, data_type from information_schema.columns where table_schema = 'flywheel' and table_name = ${table} and column_name = 'business_function_id'`;
      expect({ ...column }, table).toEqual({ is_nullable: "YES", data_type: "uuid" });
    }
  });

  it("the Drizzle schema and the applied migrations agree (no drift)", async () => {
    await expect(noPendingMigrations()).resolves.toBe(true);
  });
});

describe("0156 a function that signs in apart", () => {
  it("0156 stores signs_in_apart for a later install of an entry, and gives its pending asks to it", async () => {
    await t.reset();
    const org = newId();
    const team = newId();
    await t.sql`insert into flywheel.companies (id, slug, name, settings, task_key) values (${org}, 'apart', 'Apart', '{}'::jsonb, 'APRT')`;
    await t.sql`insert into flywheel.teams (id, company_id, name, slug) values (${team}, ${org}, 'Team', 'team')`;
    const insert = async (slug: string, solutionKey: string, workDir: string | null, createdAt: string) => {
      const id = newId();
      await t.sql`insert into flywheel.business_functions (id, company_id, team_id, name, slug, solution_key, work_dir, created_at) values (${id}, ${org}, ${team}, ${`The ${slug}`}, ${slug}, ${solutionKey}, ${workDir}, ${createdAt}::timestamptz)`;
      return id;
    };
    const first = await insert("first-channel", "run-a-youtube-channel", ".", "2026-11-30T10:00:00Z");
    const second = await insert("second-channel", "run-a-youtube-channel", null, "2026-12-02T10:00:00Z");
    const alone = await insert("seo", "run-seo", null, "2026-12-01T10:00:00Z");
    const byHand = await insert("by-hand", "", null, "2026-12-01T11:00:00Z");
    const task = async (identifier: string, functionId: string) => {
      const id = newId();
      await t.sql`insert into flywheel.tasks (id, company_id, identifier, title, business_function_id) values (${id}, ${org}, ${identifier}, 'Connect', ${functionId})`;
      return id;
    };
    const secondTask = await task("APRT-1", second);
    const firstTask = await task("APRT-2", first);
    const ask = async (account: string, taskId: string, status: string) => {
      const id = newId();
      await t.sql`insert into flywheel.access_requests (id, company_id, account, purpose, task_id, status) values (${id}, ${org}, ${account}, 'Sign in', ${taskId}, ${status})`;
      return id;
    };
    const ofSecond = await ask("Google", secondTask, "pending");
    const ofFirst = await ask("YouTube", firstTask, "pending");
    const decided = await ask("Google again", secondTask, "connected");
    for (const statement of await fillStatementsOf("0156_function_signs_in_apart.sql")) await t.sql.unsafe(statement);
    const rows = await t.sql<{ id: string; signs_in_apart: boolean }[]>`select id, signs_in_apart from flywheel.business_functions where company_id = ${org}`;
    expect(Object.fromEntries(rows.map((row) => [row.id, row.signs_in_apart]))).toEqual({ [first]: false, [second]: true, [alone]: false, [byHand]: false });
    const asks = await t.sql<{ id: string; account: string; shown_as: string | null; business_function_id: string | null }[]>`select id, account, shown_as, business_function_id from flywheel.access_requests where company_id = ${org}`;
    const byId = Object.fromEntries(asks.map((row) => [row.id, { account: row.account, shownAs: row.shown_as, fn: row.business_function_id }]));
    expect(byId[ofSecond]).toEqual({ account: "Google (second-channel)", shownAs: "Google (The second-channel)", fn: second });
    expect(byId[ofFirst]).toEqual({ account: "YouTube", shownAs: null, fn: null });
    expect(byId[decided]).toEqual({ account: "Google again", shownAs: null, fn: null });
  });

  it("the Drizzle schema and the applied migrations agree (no drift)", async () => {
    await expect(noPendingMigrations()).resolves.toBe(true);
  });
});

it("0165 adopts a legacy profile once and quarantines a profile used by multiple teams", async () => {
  const dir = await migrationsThrough(164);
  const old = await createTestDatabase({ fresh: true, suffix: "before_team_profiles", dir });
  const sql = old.sql;
  try {
    const seedProfile = async (mode: "solo" | "mixed" | "organization") => {
      const org = newId(), conn = newId(), app = newId(), team = newId(), login = newId();
      await sql`insert into flywheel.companies(id,slug,name,settings,task_key) values(${org},${org},'Video','{}',${mode.slice(0,4).toUpperCase()})`;
      await sql`insert into flywheel.tool_applications(id,company_id,key,name,type) values(${app},${org},'browser','Browser','mcp_http')`;
      await sql`insert into flywheel.tool_connections(id,company_id,application_id,name,transport,config) values(${conn},${org},${app},'Browser','mcp_http','{"url":"flywheel://browser"}')`;
      await sql`insert into flywheel.browser_identities(id,company_id,connection_id,name,check_url,device,has_state,status) values(${login},${org},${conn},'Video login','https://example.org','{}',true,'signed_in')`;
      await sql`insert into flywheel.teams(id,company_id,name,slug) values(${team},${org},'Video','video')`;
      const other = mode === "mixed" ? newId() : team;
      if (mode === "mixed") await sql`insert into flywheel.teams(id,company_id,name,slug) values(${other},${org},'Audio','audio')`;
      for (const [index, owner] of [team, other].entries()) {
        const fn = newId(), task = newId();
        await sql`insert into flywheel.business_functions(id,company_id,team_id,name,slug) values(${fn},${org},${owner},'Produce',${"produce-"+index})`;
        await sql`insert into flywheel.tasks(id,company_id,identifier,title,business_function_id) values(${task},${org},${"VIDEO-"+index},'Produce',${fn})`;
        await sql`insert into flywheel.browser_sessions(id,company_id,task_id,connection_id,identity_id,provider,status) values(${newId()},${org},${task},${conn},${login},'self_hosted','closed')`;
      }
      const alternative = newId(), alternateFunction = newId();
      await sql`insert into flywheel.business_functions(id,company_id,team_id,name,slug,signs_in_apart) values(${alternateFunction},${org},${team},'Alternate','alternate',true)`;
      await sql`insert into flywheel.browser_identities(id,company_id,connection_id,name,check_url,device,has_state,business_function_id) values(${alternative},${org},${conn},'Alternate','https://example.org','{}',true,${alternateFunction})`;
      if (mode === "organization") {
        const task = newId();
        await sql`insert into flywheel.tasks(id,company_id,identifier,title) values(${task},${org},'ORG-3','Organization browser')`;
        await sql`insert into flywheel.browser_sessions(id,company_id,task_id,connection_id,provider,status) values(${newId()},${org},${task},${conn},'self_hosted','closed')`;
      }
      return { org, conn, team, login, alternative };
    };
    const solo = await seedProfile("solo"), mixed = await seedProfile("mixed"), orgAndTeam = await seedProfile("organization");
    await migrate(old.db);
    async function verify() {
      const [single] = await sql`select team_id,profile_quarantined,has_state from flywheel.browser_identities where id=${solo.login}`;
      expect(single).toEqual({team_id: solo.team,profile_quarantined:false,has_state:true});
      const [shared] = await sql`select team_id,profile_quarantined,has_state from flywheel.browser_identities where id=${mixed.login}`;
      expect(shared).toEqual({team_id:null,profile_quarantined:true,has_state:true});
      const [adopted] = await sql`select profile_mappings from flywheel.browser_settings where connection_id=${solo.conn}`;
      expect(adopted!.profile_mappings[solo.team]).toEqual({profileId:`connection-${solo.conn}`,jarScope:null});
      const [isolated] = await sql`select profile_mappings from flywheel.browser_settings where connection_id=${mixed.conn}`;
      expect(Object.values(isolated!.profile_mappings)).not.toContainEqual({profileId:`connection-${mixed.conn}`,jarScope:null});
      const [alternate] = await sql`select team_id, profile_quarantined from flywheel.browser_identities where id=${solo.alternative}`;
      expect(alternate).toEqual({team_id:solo.team,profile_quarantined:true});
      const [orgShared] = await sql`select team_id,profile_quarantined from flywheel.browser_identities where id=${orgAndTeam.login}`;
      expect(orgShared).toEqual({team_id:null,profile_quarantined:true});
    }
    await verify();
    const upgrade = await readFile(join(MIGRATIONS_DIR,"0165_team_browser_profiles.sql"),"utf8");
    await sql.begin(async tx => { for (const statement of upgrade.split("--> statement-breakpoint")) await tx.unsafe(statement); });
    await verify();
  } finally {
    await old.close();
    await rm(dir,{recursive:true,force:true});
  }
},120000);

it("upgrades populated unclassified metrics without reinterpreting readings or an approved goal", async () => {
  const dir = await migrationsThrough(172);
  const old = await createTestDatabase({ fresh: true, suffix: "metric_upgrade", dir });
  try {
    const company = newId(), fn = newId(), measure = newId(), metric = newId(), fact = newId(), goal = newId();
    await old.sql.begin(async (tx) => {
      // Only the four rows under migration matter to the fixture.
      await tx.unsafe("set local session_replication_role = replica");
      await tx`insert into flywheel.measures (id,company_id,business_function_id,key,name,source) values (${measure},${company},${fn},'custom','Custom','agent')`;
      await tx`insert into flywheel.kpis (id,company_id,business_function_id,key,name,measure_id) values (${metric},${company},${fn},'custom','Custom',${measure})`;
      await tx`insert into flywheel.facts (id,company_id,business_function_id,measure_id,value,source,read_at) values (${fact},${company},${fn},${measure},0,'agent','2026-12-01T05:00:00Z')`;
      await tx`insert into flywheel.goals (id,company_id,business_function_id,hypothesis_id,measure_key,start_value,target,start_on,end_on,approach,status)
        values (${goal},${company},${fn},${newId()},'custom',0,58,'2026-11-01','2027-01-01','Approved by operator','active')`;
    });
    await migrate(old.db);
    await migrate(old.db);
    expect(await old.sql`select id, meaning from flywheel.measures`).toEqual([{ id: measure, meaning: null }]);
    expect(await old.sql`select id, calculation from flywheel.kpis`).toEqual([{ id: metric, calculation: null }]);
    expect(await old.sql`select id, value::float, source, revision, effective_date, extract(epoch from read_at)::float as observed from flywheel.facts`).toEqual([{ id: fact, value: 0, source: "agent", revision: 1, effective_date: null, observed: Date.parse("2026-12-01T05:00:00Z") / 1000 }]);
    expect(await old.sql`select id, metric_kpi_id, measure_key, target, status from flywheel.goals`).toEqual([{ id: goal, metric_kpi_id: null, measure_key: "custom", target: 58, status: "active" }]);
  } finally {
    await old.close();
    await rm(dir, { recursive: true, force: true });
  }
}, 120_000);

it("refuses to retire unconverted or divergent publications, then preserves their complete source and approved release", async () => {
  const dir = await migrationsThrough(173);
  const releaseA = await migrationsThrough(177);
  const old = await createTestDatabase({ fresh: true, suffix: "work_model_legacy", dir });
  try {
    const org = newId(),
      fn = newId(),
      team = newId(),
      type = newId(),
      wp = newId(),
      doc = newId(),
      revision = newId();
    const agent = newId(),
      task = newId(),
      run = newId(),
      evidenceType = newId(),
      evidenceVersion = newId(),
      policy = newId(),
      observation = newId();
    const sent = "2026-12-01T13:00:00.000Z";
    const stock = {
      reporter: "stage_owner",
      requireApproval: true,
      browserOrigin: "https://studio.youtube.com",
      fields: [
        { name: "channelId", kind: "text", required: true },
        { name: "videoId", kind: "text", required: true },
        { name: "visibility", kind: "text", required: true, choices: ["private", "unlisted", "scheduled", "public"] },
        { name: "scheduledFor", kind: "datetime" },
      ],
      identityFields: ["channelId", "videoId"],
      acceptedValues: { visibility: "public" },
      requiredBindings: ["channelId"],
      boundValues: { channelId: "team-channel" },
      nextCheckField: "scheduledFor",
      requiredWhen: [{ field: "visibility", value: "scheduled", valueField: "scheduledFor" }],
    };
    const custom = { ...stock, acceptedValues: { visibility: "unlisted" } };
    await old.sql.begin(async (tx) => {
      await tx`insert into flywheel.companies(id,name,slug,settings,task_key) values (${org},'Example','example','{}','EX')`;
      await tx`insert into flywheel.teams(id,company_id,name,slug) values (${team},${org},'Team','team')`;
      await tx`insert into flywheel.business_functions(id,company_id,team_id,name,slug) values (${fn},${org},${team},'Channel','channel')`;
      await tx`insert into flywheel.deliverable_types(id,company_id,business_function_id,key,label,fields) values (${type},${org},${fn},'clip','Clip','[{"name":"local-title","kind":"text"}]')`;
      await tx`insert into flywheel.work_products(id,company_id,business_function_id,type_id,title,source,sent_out_at) values (${wp},${org},${fn},${type},'Approved clip','person',${sent})`;
      await tx`insert into flywheel.documents(id,company_id,owner_kind,owner_id,key,title) values (${doc},${org},'work_product',${wp},'deliverable','Clip')`;
      await tx`insert into flywheel.document_revisions(id,company_id,document_id,revision_number,body) values (${revision},${org},${doc},7,'Approved bytes')`;
      await tx`update flywheel.work_products set approved_revision_id=${revision} where id=${wp}`;
      await tx`insert into flywheel.agents(id,company_id,slug,name,title,avatar_seed) values (${agent},${org},'publisher','Publisher','Publisher','p')`;
      await tx`insert into flywheel.tasks(id,company_id,identifier,title,business_function_id) values (${task},${org},'EX-7','Deliver',${fn})`;
      await tx`insert into flywheel.runs(id,company_id,agent_id,task_id,scope,invocation_source,harness) values (${run},${org},${agent},${task},'task','assigned','local')`;
      await tx`insert into flywheel.youtube_publications(company_id,work_product_id,revision_id,channel_id,video_id,visibility,observed_at,evidence,source_task_id,source_run_id,release_at)
        values (${org},${wp},${revision},'channel','clip','public',${sent},'Observed',${task},${run},'2026-12-01T12:20:00.123456Z')`;
    });
    // The migration serializes timestamptz in UTC, including its original fractional precision.
    const originalRows = () => old.sql.begin(async tx => {
      await tx`set local time zone 'UTC'`;
      return tx`select to_jsonb(p) as source from flywheel.youtube_publications p`;
    });
    const [original] = await originalRows();
    const refuse = async () => {
      await expect(migrate(old.db)).rejects.toMatchObject({
        cause: {
          message: expect.stringContaining(wp),
          hint: expect.stringContaining("work-model dry-run"),
        },
      });
      expect(await originalRows()).toEqual([original]);
    };
    await refuse();
    await migrate(old.db, { dir: releaseA });
    expect(await old.sql`select type_id,version,fields from flywheel.work_type_versions`).toEqual([
      { type_id: type, version: 1, fields: [{ name: "local-title", kind: "text" }] },
    ]);
    expect(
      await old.sql`select id,approved_revision_id,definition_version,extract(epoch from sent_out_at)::float as sent_out_at from flywheel.work_products`,
    ).toEqual([{ id: wp, approved_revision_id: revision, definition_version: 1, sent_out_at: Date.parse(sent) / 1000 }]);
    expect(await old.sql`select revision_id from flywheel.youtube_publications`).toEqual([{ revision_id: revision }]);
    expect(await old.sql`select id from flywheel.work_product_activity`).toHaveLength(0);
    expect(await old.sql`select id from flywheel.work_product_evidence`).toHaveLength(0);
    await old.sql.begin(async (tx) => {
      await tx`update flywheel.business_functions set solution_key='run-a-youtube-channel' where id=${fn}`;
      await tx`insert into flywheel.evidence_types (id,company_id,business_function_id,key) values (${evidenceType},${org},${fn},'upload-check')`;
      await tx`insert into flywheel.evidence_type_versions (id,company_id,evidence_type_id,version,definition,reason)
        values (${evidenceVersion},${org},${evidenceType},1,${JSON.stringify(stock)}::jsonb,'Original policy'),
          (${newId()},${org},${evidenceType},2,${JSON.stringify(custom)}::jsonb,'Edited policy')`;
      await tx`insert into flywheel.final_stage_policies (id,company_id,type_id,stage_id,evidence_version_id,version)
        values (${policy},${org},${type},${newId()},${evidenceVersion},1)`;
      await tx`insert into flywheel.work_product_evidence
        (id,company_id,business_function_id,work_product_id,policy_id,revision_id,target,reporter,actor_id,run_id,task_id,observed_at,values,note,idempotency_key)
        values (${observation},${org},${fn},${wp},${policy},${revision},'{"channelId":"channel","videoId":"clip"}','legacy_agent_observation',
          ${agent},${run},${task},${sent},'{"channelId":"channel","videoId":"clip","visibility":"public"}','Observed',${"legacy:youtube_publications:" + wp})`;
    });
    await old.sql`update flywheel.youtube_publications set evidence='Newer evidence' where work_product_id=${wp}`;
    await expect(migrate(old.db)).rejects.toMatchObject({ cause: { message: expect.stringContaining(wp) } });
    expect(await old.sql`select evidence from flywheel.youtube_publications`).toEqual([{ evidence: "Newer evidence" }]);
    const otherRun = newId();
    await old.sql`update flywheel.youtube_publications set evidence='Observed',source_run_id=${otherRun} where work_product_id=${wp}`;
    await expect(migrate(old.db)).rejects.toMatchObject({ cause: { message: expect.stringContaining(wp) } });
    expect(await old.sql`select source_run_id from flywheel.youtube_publications`).toEqual([{ source_run_id: otherRun }]);
    await old.sql`update flywheel.youtube_publications set source_run_id=${run} where work_product_id=${wp}`;
    // A had no generic claim index. Detect historical conflicts before activating the new runtime.
    const conflicting = newId();
    await old.sql`insert into flywheel.work_products(id,company_id,business_function_id,type_id,title,source)
      values (${conflicting},${org},${fn},${type},'Other cut','person')`;
    const previousTarget = async (workId: string, videoId: string) => old.sql`
      insert into flywheel.work_product_evidence
        (id,company_id,business_function_id,work_product_id,policy_id,target,reporter,actor_id,observed_at,values,idempotency_key)
      values (${newId()},${org},${fn},${workId},${policy},jsonb_build_object('channelId','channel','videoId',${videoId}::text),'agent',
        ${agent},${sent},'{}','previous')`;
    await previousTarget(conflicting, "clip");
    await previousTarget(wp, "superseded");
    await expect(migrate(old.db)).rejects.toMatchObject({ cause: { hint: expect.stringContaining("conflicting external identities") } });
    expect(await old.sql`select work_product_id from flywheel.youtube_publications`).toEqual([{ work_product_id: wp }]);
    await old.sql`delete from flywheel.work_products where id=${conflicting}`;

    await migrate(old.db);
    await migrate(old.db);
    expect(await old.sql`select to_regclass('flywheel.youtube_publications') is null as retired`).toEqual([{ retired: true }]);
    expect(
      await old.sql`select id,source_record as source from flywheel.work_product_evidence where source_record is not null`,
    ).toEqual([{ id: observation, ...original }]);
    expect(await old.sql`select id,approved_revision_id from flywheel.work_products`).toEqual([
      { id: wp, approved_revision_id: revision },
    ]);
    await expect(old.sql`update flywheel.work_product_evidence set source_record='{}'`).rejects.toThrow(/immutable/);
    expect(await old.sql`select work_product_id,identity,namespace from flywheel.work_evidence_claims order by identity`).toEqual([
      { work_product_id: wp, identity: { videoId: "clip" }, namespace: "youtube-video" },
      { work_product_id: wp, identity: { videoId: "superseded" }, namespace: "youtube-video" },
    ]);
    expect(await old.sql`select definition from flywheel.evidence_type_versions order by version`).toEqual([
      {
        definition: {
          ...stock,
          exclusiveIdentity: { namespace: "youtube-video", fields: ["videoId"] },
          publicLink: { origin: "https://www.youtube.com", path: "/watch", queryParameter: "v", identityField: "videoId" },
        },
      },
      { definition: custom },
    ]);
    await expect(old.sql`update flywheel.evidence_type_versions set definition='{}'`).rejects.toThrow(/immutable/);
    await expect(old.sql`update flywheel.work_type_versions set fields='[]'`).rejects.toThrow(/immutable/);
  } finally {
    await old.close();
    await rm(dir, { recursive: true, force: true });
    await rm(releaseA, { recursive: true, force: true });
  }
}, 120000);

it("keeps the old gate for a channel with no publications until each terminal stage has an evidence policy", async () => {
  const before = await migrationsThrough(173);
  const releaseA = await migrationsThrough(177);
  const old = await createTestDatabase({ fresh: true, suffix: "unconverted_channel", dir: before });
  try {
    const org = newId();
    const team = newId();
    const fn = newId();
    const type = newId();
    const pipeline = newId();
    const first = newId();
    const publish = newId();
    const archive = newId();
    const evidence = newId();
    const version = newId();
    const refuse = async (stage: string) => {
      await expect(migrate(old.db)).rejects.toMatchObject({
        cause: {
          message: expect.stringContaining(stage),
          hint: expect.stringContaining("bind an evidence policy for each final stage"),
        },
      });
      expect(await old.sql`select count(*)::int as count from flywheel.youtube_publications`).toEqual([{ count: 0 }]);
    };
    await old.sql.begin(async (tx) => {
      await tx`insert into flywheel.companies(id,name,slug,task_key,settings) values (${org},'Example','example','EX','{}')`;
      await tx`insert into flywheel.teams(id,company_id,name,slug) values (${team},${org},'Team','team')`;
      await tx`insert into flywheel.business_functions(id,company_id,team_id,name,slug,solution_key)
        values (${fn},${org},${team},'Channel','channel','run-a-youtube-channel')`;
      await tx`insert into flywheel.deliverable_types(id,company_id,business_function_id,key,label)
        values (${type},${org},${fn},'short-video','Clip'),(${newId()},${org},${fn},'notes','Notes')`;
    });
    await refuse("(not defined)");
    await migrate(old.db, { dir: releaseA });
    await old.sql.begin(async (tx) => {
      await tx`insert into flywheel.pipelines(id,company_id,key,name) values (${pipeline},${org},'channel','Channel')`;
      await tx`update flywheel.deliverable_types set pipeline_id=${pipeline} where id=${type}`;
      await tx`insert into flywheel.pipeline_stages (id,company_id,pipeline_id,key,name,position,is_terminal) values
        (${first},${org},${pipeline},'prepare','Prepare',0,true),(${publish},${org},${pipeline},'renamed','Publish',1,false),
        (${archive},${org},${pipeline},'withdraw','Withdraw',2,false)`;
      await tx`insert into flywheel.pipeline_transitions(company_id,pipeline_id,from_stage_id,to_stage_id)
        values (${org},${pipeline},${first},${publish}),(${org},${pipeline},${first},${archive})`;
      await tx`insert into flywheel.evidence_types(id,company_id,business_function_id,key) values (${evidence},${org},${fn},'observed')`;
      await tx`insert into flywheel.evidence_type_versions(id,company_id,evidence_type_id,version,definition,reason)
        values (${version},${org},${evidence},1,'{}','Fixture')`;
    });
    const bind = (
      stage: string,
    ) => old.sql`insert into flywheel.final_stage_policies(id,company_id,type_id,stage_id,evidence_version_id,version)
      values (${newId()},${org},${type},${stage},${version},1)`;
    await bind(first);
    await refuse("renamed");
    await bind(publish);
    await refuse("withdraw");
    await bind(archive);
    await migrate(old.db);
    expect(await old.sql`select to_regclass('flywheel.youtube_publications') is null as retired`).toEqual([{ retired: true }]);
  } finally {
    await old.close();
    await rm(before, { recursive: true, force: true });
    await rm(releaseA, { recursive: true, force: true });
  }
}, 120_000);

it("retains reserved prefixes, counters and issued task links when projects retire", async () => {
  const dir = await migrationsThrough(214);
  const old = await createTestDatabase({ fresh: true, suffix: "task_namespaces", dir });
  const beforeRetirement = await migrationsThrough(223);
  try {
    const org = newId(), task = newId();
    await old.sql`insert into flywheel.companies(id,name,slug,task_key,settings) values (${org},'Example','example','ORG','{}')`;
    await old.sql`insert into flywheel.projects(id,company_id,name,key) values (${newId()},${org},'Legacy','BUY')`;
    await old.sql`insert into flywheel.tasks(id,company_id,identifier,title) values
      (${task},${org},'ORG-17','Existing link'),(${newId()},${org},'PAST-4','Deleted project')`;
    const activity = newId();
    await old.sql`insert into flywheel.task_activity(id,company_id,task_id,kind,data)
      values (${activity},${org},${task},'project_changed','{"name":"Legacy"}')`;
    const firstTeam = newId(), secondTeam = newId();
    await old.sql`insert into flywheel.teams(id,company_id,name,slug,created_at) values
      (${firstTeam},${org},'Buy Team','buyers','2026-01-01'),(${secondTeam},${org},'Buy Team','buyers-two','2026-02-01')`;
    await migrate(old.db, { dir: beforeRetirement });
    await expect(migrate(old.db)).rejects.toMatchObject({ cause: { message: "Cannot retire projects while flywheel.projects contains records" } });
    expect(await old.sql`select name from flywheel.projects where company_id=${org}`).toEqual([{ name: "Legacy" }]);
    await old.sql`delete from flywheel.projects where company_id=${org}`;
    await old.sql`update flywheel.task_namespaces set next_task_number=6 where team_id=${secondTeam}`;
    await migrate(old.db);
    expect(await old.sql`select to_regclass('flywheel.projects') is null as retired`).toEqual([{ retired: true }]);
    expect(await old.sql`select table_name from information_schema.columns where table_schema='flywheel' and column_name in ('project_id', 'hired_for_project_id')`).toEqual([]);
    expect(await old.sql`select task_id,kind,data from flywheel.task_activity where id=${activity}`)
      .toEqual([{ task_id: task, kind: "project_changed", data: { name: "Legacy" } }]);
    expect(await old.sql`select team_id from flywheel.tasks where id=${task}`).toEqual([{ team_id: null }]);
    expect(await old.sql`select next_task_number from flywheel.task_namespaces where team_id=${secondTeam}`).toEqual([{ next_task_number: 6 }]);
    expect(await old.sql`select key, issuer from flywheel.task_namespaces where company_id=${org} order by key`)
      .toEqual([{ key: "BUY", issuer: "project" }, { key: "BUYA", issuer: "team" }, { key: "BUYB", issuer: "team" }, { key: "ORG", issuer: "company" }, { key: "PAST", issuer: "historical" }]);
    await old.sql`update flywheel.tasks set team_id=${firstTeam} where id=${task}`;
    await old.sql`delete from flywheel.teams where id=${firstTeam}`;
    expect(await old.sql`select team_id, identifier from flywheel.tasks where id=${task}`).toEqual([{ team_id: null, identifier: "ORG-17" }]);
    expect(await old.sql`select key,team_id from flywheel.task_namespaces where company_id=${org} and key='BUYA'`)
      .toEqual([{ key: "BUYA", team_id: null }]);
    expect(await old.sql`select key from flywheel.task_namespaces where team_id=${secondTeam}`).toEqual([{ key: "BUYB" }]);
    expect(await old.sql`select next_task_number from flywheel.companies where id=${org}`).toEqual([{ next_task_number: 18 }]);
  } finally {
    await old.close();
    await rm(beforeRetirement, { recursive: true, force: true });
    await rm(dir, { recursive: true, force: true });
  }
});

it("0230 refuses unresolved delegations and live filer wakes, preserving history and timed wakes on retry", async () => {
  const dir = await migrationsThrough(229);
  const old = await createTestDatabase({ fresh: true, suffix: "delegation", dir });
  try {
    const org = newId(), lead = newId(), worker = newId(), parent = newId(), child = newId(), legacy = newId(), wake = newId(), timer = newId();
    await old.sql`insert into flywheel.companies(id,name,slug,task_key,settings) values (${org},'Example','example','EX','{}')`;
    await old.sql`insert into flywheel.agents(id,company_id,slug,name,title,avatar_seed) values
      (${lead},${org},'lead','Lead','Lead','l'), (${worker},${org},'worker','Worker','Worker','w')`;
    await old.sql`insert into flywheel.tasks(id,company_id,identifier,title,parent_task_id,created_by_kind,created_by_id,assignee_kind,assignee_id) values
      (${parent},${org},'EX-1','Reconcile',null,null,null,'agent',${lead}),
      (${child},${org},'EX-2','Count',${parent},'agent',${lead},'agent',${worker}),
      (${legacy},${org},'EX-3','Unknown',null,'agent',${lead},'agent',${worker})`;
    await expect(migrate(old.db)).rejects.toMatchObject({ cause: { message: expect.stringContaining(legacy) } });
    await old.sql`update flywheel.tasks set parent_task_id=${parent} where id=${legacy}`;
    await old.sql`insert into flywheel.agent_wakeup_requests(id,company_id,agent_id,task_id,reason,status,payload,idempotency_key,not_before) values
      (${wake},${org},${lead},null,'children_completed','deferred','{"filedTasks":[]}','legacy',null),
      (${timer},${org},${lead},${parent},'scheduled','pending','{}','later','2030-01-01T12:00:00Z')`;
    await expect(migrate(old.db)).rejects.toMatchObject({ cause: { message: expect.stringContaining(wake) } });
    const run = newId();
    await old.sql`insert into flywheel.runs(id,company_id,agent_id,wake_id,scope,invocation_source,status,harness)
      values (${run},${org},${lead},${wake},'company','children_completed','scheduled_retry','fake')`;
    await old.sql`update flywheel.agent_wakeup_requests set status='claimed',run_id=${run} where id=${wake}`;
    await expect(migrate(old.db)).rejects.toMatchObject({ cause: { message: expect.stringContaining(wake) } });
    await old.sql`update flywheel.runs set status='completed' where id=${run}`;
    const setup = newId(), ongoing = newId();
    await old.sql`insert into flywheel.tasks(id,company_id,identifier,title,parent_task_id,status) values
      (${setup},${org},'EX-4','Setup',null,'done'), (${ongoing},${org},'EX-5','Recurring inventory check',${setup},'todo')`;
    await expect(migrate(old.db)).rejects.toMatchObject({ cause: { message: expect.stringContaining(ongoing) } });
    await old.sql`alter table flywheel.tasks add column return_mode text`;
    await old.sql`update flywheel.tasks set return_mode='record' where id=${ongoing}`;
    await old.sql`update flywheel.tasks set parent_task_id=${legacy} where id=${parent}`;
    await expect(migrate(old.db)).rejects.toMatchObject({ cause: { message: expect.stringContaining("cycle") } });
    await old.sql`update flywheel.tasks set parent_task_id=null where id=${parent}`;
    await migrate(old.db);
    await migrate(old.db);
    expect(await old.sql`select return_mode from flywheel.tasks order by identifier`).toEqual([
      { return_mode: "record" }, { return_mode: "parent" }, { return_mode: "parent" }, { return_mode: "record" }, { return_mode: "record" },
    ]);
    expect(await old.sql`select payload from flywheel.agent_wakeup_requests where id=${wake}`).toEqual([{ payload: { filedTasks: [] } }]);
    expect(await old.sql`select not_before = '2030-01-01T12:00:00Z'::timestamptz as preserved from flywheel.agent_wakeup_requests where id=${timer}`).toEqual([{ preserved: true }]);
    await old.sql`insert into flywheel.tasks(id,company_id,identifier,title) values (${newId()},${org},'EX-6','Legacy insert')`;
    expect(await old.sql`select return_mode from flywheel.tasks where identifier='EX-6'`).toEqual([{return_mode: "record"}]);
    await expect(old.sql`update flywheel.tasks set return_mode=null where id=${parent}`).rejects.toMatchObject({ code: "23502" });
    await expect(old.sql`update flywheel.tasks set parent_task_id=null where id=${child}`).rejects.toMatchObject({ code: "23514" });
    await expect(old.sql`update flywheel.tasks set return_mode='parent' where id=${parent}`).rejects.toMatchObject({ code: "23514" });
  } finally {
    await old.close();
    await rm(dir, { recursive: true, force: true });
  }
});

it("0231 blocks unresolved active results and live snapshots, quarantines spoofed history and replays safely", async () => {
  const dir = await migrationsThrough(230);
  const old = await createTestDatabase({ fresh: true, suffix: "result_binding", dir });
  try {
    const org = newId(), team = newId(), fn = newId(), type = newId(), task = newId(), agent = newId(), product = newId();
    const review = newId(), revision = newId();
    await old.sql`insert into flywheel.companies(id,name,slug,task_key,settings) values (${org},'Example','example','EX','{}')`;
    await old.sql`insert into flywheel.teams(id,company_id,name,slug) values (${team},${org},'Stock','stock')`;
    await old.sql`insert into flywheel.business_functions(id,company_id,team_id,name,slug) values (${fn},${org},${team},'Counts','counts')`;
    await old.sql`insert into flywheel.agents(id,company_id,team_id,slug,name,title,avatar_seed)
      values (${agent},${org},${team},'lead','Lead','Lead','l')`;
    await old.sql`insert into flywheel.deliverable_types(id,company_id,business_function_id,key,label,completed_by)
      values (${type},${org},${fn},'result','Result','internal_assignment')`;
    await old.sql`insert into flywheel.tasks(id,company_id,team_id,business_function_id,identifier,title,assignee_kind,assignee_id)
      values (${task},${org},${team},${fn},'EX-1','Count','agent',${agent})`;
    await old.sql`insert into flywheel.work_products(id,company_id,business_function_id,type_id,title,source,created_by_kind,created_by_id,created_by_task_id,external_ref)
      values (${product},${org},${fn},${type},'Unproven','agent','agent',${agent},${task},'delivery-v1/count')`;
    await expect(migrate(old.db)).rejects.toMatchObject({ cause: { message: expect.stringContaining(product) } });
    await old.sql`update flywheel.work_products set closed_at=now(),stop_reason='Cancelled' where id=${product}`;
    await old.sql`insert into flywheel.documents(id,company_id,owner_kind,owner_id,key,title)
      values (${review},${org},'task',${task},'assignment-review-v1','Review')`;
    await old.sql`insert into flywheel.document_revisions(id,company_id,document_id,revision_number,body)
      values (${revision},${org},${review},1,'{"status":"reviewing"}')`;
    await old.sql`update flywheel.documents set current_revision_id=${revision} where id=${review}`;
    for (const body of ['{"status":"reviewing"}','{"status":"accepted"}','{broken']) {
      await old.sql`update flywheel.document_revisions set body=${body} where id=${revision}`;
      await expect(migrate(old.db)).rejects.toMatchObject({ cause: { message: expect.stringContaining(task) } });
    }
    await old.sql`update flywheel.tasks set status='done' where id=${task}`;
    // A name alone is insufficient even on a task with a genuine result.
    const real = newId(), document = newId(), pin = newId(), run = newId(), spoof = newId();
    await old.sql`insert into flywheel.task_activity(id,company_id,task_id,kind,data)
      values (${newId()},${org},${task},'created','{"assignmentMode":"delivery-v1"}')`;
    await old.sql`insert into flywheel.work_products(id,company_id,business_function_id,type_id,title,source,created_by_kind,created_by_id,created_by_task_id,external_ref,closed_at)
      values (${real},${org},${fn},${type},'Report','agent','agent',${agent},${task},'delivery-v1/report',now()),
      (${spoof},${org},${fn},${type},'External','agent','agent',${agent},${task},'delivery-v1/external',now())`;
    await old.sql`insert into flywheel.work_product_activity(id,company_id,work_product_id,kind,actor_kind,actor_id,task_id)
      values (${newId()},${org},${real},'created','agent',${agent},${task})`;
    await old.sql`insert into flywheel.runs(id,company_id,agent_id,task_id,scope,invocation_source,status,harness)
      values (${run},${org},${agent},${task},'task','assigned','completed','fake')`;
    await old.sql`insert into flywheel.documents(id,company_id,owner_kind,owner_id,key,title)
      values (${document},${org},'work_product',${real},'deliverable','Report')`;
    await old.sql`insert into flywheel.document_revisions(id,company_id,document_id,revision_number,body,task_id,author_kind,author_id,run_id)
      values (${pin},${org},${document},1,'Counted',${task},'agent',${agent},${run})`;
    await old.sql`insert into flywheel.document_write_operations(document_id,agent_id,operation_id,fingerprint,revision_id)
      values (${document},${agent},${newId()},${"a".repeat(64)},${pin})`;
    await old.sql`update flywheel.documents set current_revision_id=${pin} where id=${document}`;
    await old.sql`update flywheel.work_products set approved_revision_id=${pin} where id=${real}`;
    await migrate(old.db);
    await migrate(old.db);
    const migration = await readFile(join(MIGRATIONS_DIR, "0231_result_bindings.sql"), "utf8");
    const backfill = migration.slice(migration.indexOf("-- Result backfill.")).split("--> statement-breakpoint");
    const replay = (conflict: boolean) => old.sql.begin(async tx => {
      if (conflict) await tx`update flywheel.task_results set result_key='other' where work_product_id=${real}`;
      for (const command of backfill) await tx.unsafe(command);
    });
    await replay(false);
    await expect(replay(true)).rejects.toThrow(real);
    expect(await old.sql`select work_product_id,result_key from flywheel.task_results`).toEqual([{ work_product_id: real, result_key: "report" }]);
    expect(await old.sql`select * from flywheel.work_product_revision_sources`).toEqual([]);
    expect(await old.sql`select external_ref from flywheel.work_products where id=${product}`).toEqual([{ external_ref: "delivery-v1/count" }]);
  } finally {
    await old.close();
    await rm(dir, { recursive: true, force: true });
  }
});

it("0233 settles only proven pre-review answers, preserving review bytes and pending turns across retries", async () => {
  const dir = await migrationsThrough(232);
  const old = await createTestDatabase({ fresh: true, suffix: "historical_answers", dir });
  const { sql } = old;
  try {
    const org = newId(), agent = newId(), task = newId(), thread = newId(), reviewed = newId();
    const { userId } = await seed(old.db);
    await sql`insert into flywheel.companies(id,name,slug,task_key,settings) values (${org},'Inventory','inventory','EX','{}')`;
    await sql`insert into flywheel.agents(id,company_id,slug,name,title,avatar_seed)
      values (${agent},${org},'lead','Lead','Lead','lead')`;
    await sql`insert into flywheel.tasks(id,company_id,identifier,title,assignee_kind,assignee_id,conversation_agent_id) values
      (${task},${org},'EX-1','Prepare','agent',${agent},null),
      (${thread},${org},'EX-2','Discuss','agent',${agent},${agent}),
      (${reviewed},${org},'EX-3','Count','agent',${agent},null)`;
    await sql`insert into flywheel.task_relations(id,company_id,task_id,related_task_id,kind)
      values (${newId()},${org},${task},${thread},'blocks')`;
    await sql`insert into flywheel.inbox_subjects(task_id,company_id,user_id,origin,assignment_id)
      values (${thread},${org},${userId},${newId()},${task})`;
    await sql`insert into flywheel.task_activity(id,company_id,task_id,kind,data)
      select gen_random_uuid(),company_id,id,'created','{"directAssignment":true,"assignmentMode":"delivery-v1"}'
      from flywheel.tasks where id in (${task},${reviewed})`;

    const question = async (channel = thread, author = userId) => {
      const id = newId();
      await sql`insert into flywheel.task_comments(id,company_id,task_id,author_kind,author_id,body)
        values (${id},${org},${channel},'user',${author},'Count "A"')`;
      return id;
    };
    const answer = async (source: string, author = agent, channel = thread) => {
      const id = newId();
      await sql`insert into flywheel.task_comments(id,company_id,task_id,author_kind,author_id,body,reply_to,mail_kind)
        values (${id},${org},${channel},'agent',${author},'Counted',${source},'final')`;
      return id;
    };
    await answer(await question());
    await sql`insert into flywheel.task_activity(id,company_id,task_id,kind,data)
      values (${newId()},${org},${task},'status_changed','{"before":"done","after":"todo"}')`;
    const approval = await question();
    await answer(approval);
    await sql`update flywheel.inbox_subjects set origin=${approval} where task_id=${thread}`;
    await sql`insert into flywheel.task_activity(id,company_id,task_id,kind,actor_kind,actor_id,data)
      values (${newId()},${org},${thread},'created','user',${userId},'{"requireAcceptance":true}')`;
    const source = await question(), reply = await answer(source);
    const existing = await question(), prior = await answer(existing);
    await sql`insert into flywheel.task_activity(id,company_id,task_id,kind,data) values
      (${newId()},${org},${task},'assignment_direction',jsonb_build_object('pendingTurnId',${source}::uuid)),
      (${newId()},${org},${task},'assignment_direction',jsonb_build_object('turnId',${existing}::uuid,'thread',${thread}::uuid,'assignmentEffect','unchanged','replyId',${prior}::uuid))`;
    await question();
    await question(task);
    await answer(await question(thread, newId()));
    await answer(await question(), newId());
    await answer(await question(), agent, task);
    const ambiguous = await question();
    await answer(ambiguous);
    await answer(ambiguous);
    const quarantined = await question(), untrusted = await answer(await question());
    await answer(quarantined);
    await sql`update flywheel.task_comments set source_trust='{"state":"quarantined"}' where id in (${quarantined},${untrusted})`;
    const failed = await answer(await question());
    await sql`update flywheel.task_comments set author_kind='system',author_id=${newId()} where id=${failed}`;
    const protectedTurn = await question();
    await answer(protectedTurn);
    await sql`update flywheel.task_comments set mail_kind='reviewed_question' where id=${protectedTurn}`;

    const direct = await question(reviewed), document = newId(), revision = newId();
    const digest = (parts: unknown[]) => createHash("sha256").update(JSON.stringify(parts)).digest("hex");
    const bound = digest(["Count", "", [{ id: direct, body: 'Count "A"' }]]);
    const body = JSON.stringify({status: "reviewing", direction: bound});
    await sql`insert into flywheel.documents(id,company_id,owner_kind,owner_id,key,title)
      values (${document},${org},'task',${reviewed},'assignment-review-v1','Review')`;
    await sql`insert into flywheel.document_revisions(id,company_id,document_id,revision_number,body)
      values (${revision},${org},${document},1,${body})`;
    await sql`update flywheel.documents set current_revision_id=${revision} where id=${document}`;
    const snapshot = () => sql`select
      (select jsonb_agg(c order by id) from flywheel.task_comments c) as comments,
      (select jsonb_agg(r order by id) from flywheel.task_relations r) as holds,
      (select jsonb_agg(v order by id) from flywheel.document_revisions v) as revisions`;
    const before = await snapshot();
    const convert = await readFile(join(MIGRATIONS_DIR, "0233_review_cutoff.sql"), "utf8");
    await sql`update flywheel.task_activity set data='{"directAssignment":"true","assignmentMode":"delivery-v1"}'
      where task_id=${task} and kind='created'`;
    await sql.unsafe(convert);
    expect(await sql`select id from flywheel.task_activity where data->>'turnId'=${source}`).toHaveLength(0);
    await sql`update flywheel.task_activity set data='{"directAssignment":true,"assignmentMode":"delivery-v1"}'
      where task_id=${task} and kind='created'`;
    for (let pass = 0; pass < 2; pass++) {
      await sql.unsafe(convert);
      expect(await snapshot()).toEqual(before);
      const activity = await sql`select task_id,data from flywheel.task_activity where kind='assignment_direction'`;
      expect(activity.filter(a => a.task_id === reviewed).map(a => a.data)).toEqual(expect.arrayContaining([
        {cutoff: digest(["Count", "", []]), bound}, {pendingTurnId: direct},
      ]));
      expect(activity.filter(a => a.task_id === task).map(a => a.data)).toEqual(expect.arrayContaining([
        {turnId: source, thread, assignmentEffect: "addressed", replyId: reply},
        {turnId: existing, thread, assignmentEffect: "unchanged", replyId: prior},
        {pendingTurnId: source},
      ]));
      expect(activity).toHaveLength(5);
    }
    await migrate(old.db);
    await migrate(old.db);
    expect(await sql`select id from flywheel.task_comments where assignment_action is not null`).toHaveLength(0);
    for (const action of ["pause", "resume"]) {
      expect(await sql`update flywheel.task_comments set assignment_action=${action} where id=${source}
        returning assignment_action`).toEqual([{assignment_action: action}]);
    }
  } finally {
    await old.close();
    await rm(dir, {recursive: true, force: true});
  }
});
