import { execFileSync } from "node:child_process";
import { cp, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { sql as raw } from "drizzle-orm";
import { AGENT_ROLES, AGGREGATOR_PROVIDERS, CHAT_PROVIDERS, MEMBER_ROLES } from "@hindsight-os/shared";
import { agents, companies, companySecrets, goals, tasks, users } from "./schema";
import { migrate } from "./migrate";
import { seed, OPERATOR_DISPLAY_NAME } from "./seed";
import { newId } from "./ids";
import { createTestDatabase, type TestDatabase } from "./testing";

export const EXPECTED_TABLES = [
  "agent_action_audit", "agent_api_keys", "agent_skills", "agent_task_sessions", "agent_wakeup_requests", "agents",
  "aggregator_accounts", "announcement_dismissals", "announcements", "approval_comments", "approvals", "artifacts",
  "assets", "board_api_keys", "budget_incidents", "budget_policies", "budget_reservations", "case_attachments", "case_blockers", "case_events", "case_labels", "case_task_links", "cases",
  "chat_conversations",
  "chat_deliveries", "chat_endpoints", "chat_external_principals", "chat_identity_links", "chat_message_links",
  "cli_auth_challenges", "companies", "company_members", "company_notes", "company_onboarding",
  "company_secret_bindings", "company_secret_proposals", "company_secret_versions", "company_secrets",
  "connection_grant_delegations", "connection_grants", "connector_app_snapshots", "connector_app_syncs", "cost_events",
  "decision_model_settings", "decision_queue_items", "decision_queues", "decision_retention",
  "decision_training_examples", "decision_triage", "decisions",
  "document_annotation_comments", "document_annotations",
  "document_revisions", "documents", "environment_leases", "environments", "folder_items", "folders", "goals",
  "hindsight_links", "instance_database_backups", "instance_settings", "instance_user_roles", "invites",
  "join_requests", "labels",
  "pipeline_automation_executions", "pipeline_stages", "pipeline_transitions", "pipelines",
  "plugin_company_settings", "plugin_config", "plugin_job_runs", "plugin_job_schedules", "plugin_lifecycle_acknowledgments",
  "plugin_logs", "plugin_managed_resources", "plugin_migrations", "plugin_state", "plugin_webhook_deliveries", "plugins",
  "principal_permission_grants", "projects",
  "public_mcp_clients", "public_mcp_grants", "public_mcp_requests", "public_mcp_tokens", "queued_comments", "resource_memberships", "routine_revisions", "routine_runs", "routine_triggers", "routines", "run_events", "run_logs",
  "run_usage_receipts", "run_watchdog_decisions", "runs", "secret_access_events", "secret_provider_configs",
  "sessions", "skill_comments", "skill_files", "skill_policies", "skill_sources", "skill_stars", "skill_test_inputs",
  "skill_test_runs", "skill_versions", "skills", "status_card_updates", "status_cards", "summary_slot_revisions", "summary_slots", "supervisor_actions",
  "task_activity", "task_approvals", "task_attachments", "task_blockers", "task_checkouts", "task_comments",
  "task_inbox_archives", "task_inbox_dismissals", "task_interactions", "task_labels", "task_read_states",
  "task_relations", "tasks", "tool_access_audit_events", "tool_action_requests", "tool_applications",
  "tool_call_events", "tool_catalog_entries", "tool_connections", "tool_invocations", "tool_mcp_gateway_sessions",
  "tool_mcp_gateway_tokens", "tool_mcp_gateways", "tool_policies", "tool_profile_bindings", "tool_profile_entries",
  "tool_profiles", "tool_rate_limit_counters", "tool_runtime_slots", "tool_stdio_templates",
  "user_company_preferences", "user_credentials", "user_inbox_agent_policies", "user_secret_definitions",
  "user_sidebar_preferences", "users", "verifications",
];

const tableNames = async (): Promise<string[]> =>
  (
    await t.sql<{ table_name: string }[]>`
    select table_name from information_schema.tables
    where table_schema = 'hindsight_os' and table_type = 'BASE TABLE' order by table_name`
  ).map((r) => r.table_name);

const columnNames = async (table: string): Promise<string[]> =>
  (
    await t.sql<{ column_name: string }[]>`
    select column_name from information_schema.columns
    where table_schema = 'hindsight_os' and table_name = ${table} order by column_name`
  ).map((r) => r.column_name);

const indexNames = async (): Promise<string[]> =>
  (await t.sql<{ indexname: string }[]>`select indexname from pg_indexes where schemaname = 'hindsight_os' order by indexname`).map((r) => r.indexname);

/**
 * No drift: ask drizzle-kit to generate into a throwaway directory and assert it emitted nothing.
 *
 * Three things the CLI forces, each the reason for a line below:
 * - The directory is seeded with the package's `migrations/meta` first. drizzle-kit diffs the schema against the
 *   newest snapshot it finds there, so an empty output directory would make it re-emit the whole schema and the probe
 *   would prove nothing.
 * - `--out` on the command line puts the CLI into "params only" mode, where `dialect` and `schema` are suddenly
 *   missing and `schemaFilter` cannot be given at all (there is no flag for it) — so the override goes through a
 *   throwaway config file instead, which is also the only way to keep `schemaFilter: ["hindsight_os"]`.
 * - That config's `out` must be relative: the CLI prefixes `./` to whatever it is handed.
 *
 * `--name` is required by the CLI even when nothing is produced; the temp dir is removed either way.
 */
const noPendingMigrations = async (): Promise<boolean> => {
  const out = await mkdtemp(join(tmpdir(), "hos-drizzle-"));
  const cwd = fileURLToPath(new URL("..", import.meta.url));
  try {
    await cp(join(cwd, "migrations", "meta"), join(out, "meta"), { recursive: true });
    const config = join(out, "drift.config.ts");
    await writeFile(
      config,
      `import { defineConfig } from "drizzle-kit";\nexport default defineConfig({ dialect: "postgresql", schema: ${JSON.stringify(join(cwd, "src", "schema.ts"))}, out: ${JSON.stringify(relative(cwd, out))}, schemaFilter: ["hindsight_os"] });\n`,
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

afterAll(async () => {
  await t.close();
});

describe("migrate", () => {
  it("creates every §5 table in schema hindsight_os", async () => {
    const rows = await t.sql<{ table_name: string }[]>`
      select table_name from information_schema.tables
      where table_schema = 'hindsight_os' and table_type = 'BASE TABLE' order by table_name`;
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
      where connamespace = 'hindsight_os'::regnamespace and contype = 'c' order by conname`;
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

  it("0003 gives agents the heartbeat default and task_status the blocked label", async () => {
    const [col] = await t.sql<{ column_default: string }[]>`select column_default from information_schema.columns where table_schema = 'hindsight_os' and table_name = 'agents' and column_name = 'heartbeat'`;
    // Postgres re-serializes the jsonb default with spaces after the colons.
    expect(col?.column_default).toMatch(/"maxConcurrentRuns":\s*1/);
    const labels = await t.sql<{ enumlabel: string }[]>`select e.enumlabel from pg_enum e join pg_type ty on ty.oid = e.enumtypid join pg_namespace n on n.oid = ty.typnamespace where n.nspname = 'hindsight_os' and ty.typname = 'task_status'`;
    expect(labels.map((l) => l.enumlabel)).toContain("blocked");
  });

  it("0006 creates the governance and money tables, the partial unique index, and the pause and permission columns, and 0007 the approval subject", async () => {
    const tables = await t.sql<{ table_name: string }[]>`
      select table_name from information_schema.tables where table_schema = 'hindsight_os' and table_name in
      ('approvals','task_approvals','approval_comments','task_interactions','budget_policies','budget_reservations','budget_incidents','cost_events','run_usage_receipts','supervisor_actions')
      order by table_name`;
    expect(tables.map((r) => r.table_name)).toEqual([
      "approval_comments", "approvals", "budget_incidents", "budget_policies", "budget_reservations", "cost_events",
      "run_usage_receipts", "supervisor_actions", "task_approvals", "task_interactions",
    ]);
    const [open] = await t.sql<{ indexdef: string }[]>`select indexdef from pg_indexes where schemaname = 'hindsight_os' and indexname = 'budget_incidents_open_unique'`;
    expect(open?.indexdef).toMatch(/WHERE \(status = 'open'/);
    const cols = await t.sql<{ table_name: string; column_name: string }[]>`select table_name, column_name from information_schema.columns where table_schema = 'hindsight_os' and column_name in ('pause_reason','permissions','source_trust','subject') order by table_name, column_name`;
    expect(cols.map((c) => `${c.table_name}.${c.column_name}`)).toEqual(["agents.pause_reason", "agents.permissions", "approvals.subject", "companies.pause_reason", "documents.source_trust", "projects.pause_reason", "task_comments.source_trust"]);
    const labels = await t.sql<{ enumlabel: string }[]>`select e.enumlabel from pg_enum e join pg_type ty on ty.oid = e.enumtypid join pg_namespace n on n.oid = ty.typnamespace where n.nspname = 'hindsight_os' and ty.typname = 'task_activity_kind'`;
    expect(labels.map((l) => l.enumlabel)).toEqual(expect.arrayContaining(["approval_requested", "approval_decided", "question_asked", "question_answered", "budget_incident", "supervisor_action", "promoted"]));
    const wakeLabels = await t.sql<{ enumlabel: string }[]>`select e.enumlabel from pg_enum e join pg_type ty on ty.oid = e.enumtypid join pg_namespace n on n.oid = ty.typnamespace where n.nspname = 'hindsight_os' and ty.typname = 'wake_reason'`;
    expect(wakeLabels.map((l) => l.enumlabel)).toContain("question_answered");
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
    const half = { id: newId(), companyId: c.id, slug: "video-1", title: "Video 1", ownerKind: "user" as const, ownerId: null };
    await expect(t.db.insert(goals).values(half)).rejects.toSatisfy((err) => pgCode(err) === "23514");
    await expect(t.db.insert(goals).values({ ...half, ownerId: t.operatorId })).resolves.toBeDefined();
    await expect(t.db.insert(goals).values({ ...half, id: newId(), slug: "video-2", ownerKind: null, ownerId: null })).resolves.toBeDefined();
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
      where n.nspname = 'hindsight_os' and ty.typname = 'agent_role'
      order by e.enumsortorder`;
    expect(labels.map((row) => row.enumlabel)).toEqual([...AGENT_ROLES]);
    // P1: the status an agent's hire lands in, and the column that records who asked for it.
    const statuses = await t.sql<{ enumlabel: string }[]>`
      select e.enumlabel from pg_enum e
      join pg_type ty on ty.oid = e.enumtypid
      join pg_namespace n on n.oid = ty.typnamespace
      where n.nspname = 'hindsight_os' and ty.typname = 'agent_status'`;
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

describe("0008 secrets and tool access", () => {
  it("creates every P5a table in the hindsight_os schema", async () => {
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

  it("gives every existing secret a version 1 row, so the vault is never half-migrated", async () => {
    // 0008 backfills; this asserts the backfill statement is in the file rather than trusting it ran.
    // `import.meta.url` is .../packages/db/src/migrate.test.ts, so one level up is the package root.
    const sql = await readFile(new URL("../migrations/0008_secrets_and_tool_access.sql", import.meta.url), "utf8");
    expect(sql).toMatch(/insert into "hindsight_os"\."company_secret_versions"/i);
    // The trap: the migrator runs one transaction, so a label added by `ALTER TYPE ... ADD VALUE` cannot be used by
    // any later statement in the same file. Split on the breakpoint and check statement by statement — a regex with
    // `[\s\S]*` would span statements and match a correctly written file, because this file both adds labels at the
    // top and inserts into company_secret_versions further down.
    const statements = sql.split("--> statement-breakpoint");
    const added: string[] = [];
    for (const statement of statements) {
      const label = /ALTER TYPE[\s\S]*?ADD VALUE\s*'([^']+)'/i.exec(statement)?.[1];
      if (label) {
        added.push(label);
        continue;
      }
      for (const used of added) expect(statement, `0008 uses the enum label '${used}' in the same transaction that adds it`).not.toMatch(new RegExp(`'${used}'`));
    }
    expect(added.sort()).toEqual(["secret_proposal", "tool_action", "tool_call"]);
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
      select indexname from pg_indexes where schemaname = 'hindsight_os' and tablename = 'environments' order by indexname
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
      where kcu.table_schema = 'hindsight_os' and kcu.table_name = 'environment_leases' and kcu.column_name = 'environment_id'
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
      where table_schema = 'hindsight_os' and table_name = 'public_mcp_grants' and column_name = 'user_id'`;
    expect(userId?.is_nullable).toBe("NO");
  });

  it("makes PKCE a schema fact: the challenge is not nullable and there is no method column to say 'plain'", async () => {
    const [challenge] = await t.sql<{ is_nullable: string }[]>`
      select is_nullable from information_schema.columns
      where table_schema = 'hindsight_os' and table_name = 'public_mcp_requests' and column_name = 'code_challenge'`;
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

describe("0026 and 0027: the snapshot catch-up, and real users", () => {
  /**
   * 0026 corrects drizzle's snapshot and must touch no data. An empty file is the claim; this is the check,
   * because a later edit that "just adds one small thing" here would run against every existing instance with
   * no migration of its own to review.
   */
  it("0026 contains no executable statement", async () => {
    const sql = await readFile(new URL("../migrations/0026_snapshot_catch_up.sql", import.meta.url), "utf8");
    const executable = sql
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line !== "" && !line.startsWith("--"));
    expect(executable).toEqual([]);
  });

  it("member_role carries all five levels, in authority order, and matches the shared list exactly", async () => {
    const labels = await t.sql<{ enumlabel: string }[]>`
      select e.enumlabel from pg_enum e
      join pg_type ty on ty.oid = e.enumtypid
      join pg_namespace n on n.oid = ty.typnamespace
      where n.nspname = 'hindsight_os' and ty.typname = 'member_role'
      order by e.enumsortorder`;
    // Exact equality, not containment: the failure this defends against is a value silently dropped, which a
    // `arrayContaining` assertion would wave through.
    expect(labels.map((row) => row.enumlabel)).toEqual([...MEMBER_ROLES]);
  });

  it("gives the seeded operator a handle, so a profile URL exists before anyone has signed in", async () => {
    const [operator] = await t.sql<{ slug: string; display_name: string }[]>`
      select slug, display_name from hindsight_os.users order by created_at, id limit 1`;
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

  it("refuses a company invite with no company, and allows a bootstrap invite without one", async () => {
    const orphan = newId();
    await expect(t.sql`
      insert into hindsight_os.invites (id, company_id, type, token_hash, expires_at)
      values (${orphan}, null, 'company_join', ${`h-${orphan}`}, now() + interval '1 day')`).rejects.toThrow();
    const bootstrap = newId();
    await expect(t.sql`
      insert into hindsight_os.invites (id, company_id, type, token_hash, expires_at)
      values (${bootstrap}, null, 'bootstrap_ceo', ${`h-${bootstrap}`}, now() + interval '1 day')`).resolves.toBeDefined();
  });

  it("keeps no column anywhere in W1 that a plaintext secret could be written to", async () => {
    for (const table of ["user_credentials", "sessions", "verifications", "invites", "board_api_keys", "cli_auth_challenges"]) {
      const columns = await columnNames(table);
      expect(columns.filter((c) => /^(password|token|secret|device_code|api_key|value|plaintext)$/.test(c)), `${table} has a plaintext column`).toEqual([]);
    }
    // And the one value a person is meant to read back — the short code they type into a browser — is the only
    // unhashed credential in the set, by design: it is useless without the device code it is paired with.
    expect(await columnNames("cli_auth_challenges")).toEqual(expect.arrayContaining(["device_code_hash", "user_code", "token_hash"]));
  });

  it("the Drizzle schema and the applied migrations agree (no drift)", async () => {
    await expect(noPendingMigrations()).resolves.toBe(true);
  });
});
