import { sql as raw } from "drizzle-orm";
import { AGENT_ROLES } from "@hindsight-os/shared";
import { agents, companies, companySecrets, goals, tasks, users } from "./schema";
import { migrate } from "./migrate";
import { seed, OPERATOR_DISPLAY_NAME } from "./seed";
import { newId } from "./ids";
import { createTestDatabase, type TestDatabase } from "./testing";

export const EXPECTED_TABLES = [
  "agent_api_keys", "agent_task_sessions", "agent_wakeup_requests", "agents", "approval_comments", "approvals", "budget_incidents", "budget_policies", "budget_reservations", "companies", "company_members", "company_onboarding", "company_secrets", "cost_events", "document_revisions", "documents", "goals", "hindsight_links", "projects", "queued_comments", "run_events", "run_logs", "run_usage_receipts", "run_watchdog_decisions", "runs", "supervisor_actions", "task_activity", "task_approvals", "task_blockers", "task_checkouts", "task_comments", "task_inbox_dismissals", "task_interactions", "task_read_states", "task_relations", "tasks", "users",
];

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
