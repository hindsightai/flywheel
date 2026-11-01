import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { announcements, newId, routineTriggers, tasks, taskInboxArchives } from "@hindsight-os/db";
import { asAgent, createCompany, createTask, hireAgent } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

let ctx: TestContext;
let companyId: string;
beforeAll(async () => {
  ctx = await createTestContext({}, { runtime: "manual" });
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
});

const get = async (path: string) => (await ctx.request("GET", `/api/v1/companies/${companyId}${path}`)).json();

describe("the five inbox views", () => {
  beforeEach(async () => {
    const agent = (await hireAgent(ctx, companyId, { role: "engineer", name: "Nora" })) as { id: string };
    await createTask(ctx, companyId, { title: "Mine", assignee: { kind: "user", id: ctx.operator.id } });
    await createTask(ctx, companyId, { title: "Theirs", assignee: { kind: "agent", id: agent.id }, status: "in_review" });
  });

  it("answers every view, and `all` is the superset", async () => {
    const all = await get("/inbox?view=all");
    expect(all.items.length).toBeGreaterThanOrEqual(2);
    for (const view of ["mine", "recent", "unread", "blocked"]) {
      const inbox = await get(`/inbox?view=${view}`);
      expect(inbox.items.length, view).toBeLessThanOrEqual(all.items.length);
    }
  });

  it("`mine` is only what is assigned to me", async () => {
    const mine = await get("/inbox?view=mine");
    expect(mine.items).toHaveLength(1);
    expect(mine.items[0].task.title).toBe("Mine");
  });

  /**
   * A decision is not a task and has no read state or blocked reason, so including it in those two views
   * would be answering a different question from the one the tab asks.
   *
   * There has to be a real decision in play for this to mean anything: asserting `[]` against a company
   * with no decisions passes whatever the code does, which is how this test was written the first time.
   */
  it("drops the decisions from `unread` and `blocked`, and keeps them everywhere else", async () => {
    const agent = (await hireAgent(ctx, companyId, { role: "cfo", name: "Fin" })) as { id: string; apiKey: { token: string } };
    // Task 3.18: a request on a task is the one kind of decision row a person answers.
    const task = (await createTask(ctx, companyId, { title: "Ads", assignee: { kind: "agent", id: agent.id } })) as { id: string };
    const asked = await ctx.services.interactions.ask(companyId, agent.id, task.id, null, { kind: "confirmation", title: "Spend $200", payload: { prompt: "Spend $200 on ads?", details: "", acceptLabel: "Approve", rejectLabel: "Decline", rejectRequiresReason: false } });
    expect(asked.status).toBe("pending");
    for (const view of ["all", "mine", "recent"]) expect((await get(`/inbox?view=${view}`)).decisions, view).toHaveLength(1);
    expect((await get("/inbox?view=unread")).decisions).toEqual([]);
    expect((await get("/inbox?view=blocked")).decisions).toEqual([]);
  });

  it("sorts `blocked` longest-stopped first, which is the whole reason the age is on the row", async () => {
    const older = (await createTask(ctx, companyId, { title: "Older" })) as { id: string };
    const newer = (await createTask(ctx, companyId, { title: "Newer" })) as { id: string };
    await ctx.db.update(tasks).set({ blockedReasonCode: "agent_paused", blockedReasonParams: { agent: "Nora" }, blockedSince: new Date("2026-10-01T00:00:00Z") }).where(eq(tasks.id, older.id));
    await ctx.db.update(tasks).set({ blockedReasonCode: "agent_paused", blockedReasonParams: { agent: "Nora" }, blockedSince: new Date("2026-10-20T00:00:00Z") }).where(eq(tasks.id, newer.id));
    const blocked = await get("/inbox?view=blocked");
    expect(blocked.items.map((item: { task: { title: string } }) => item.task.title)).toEqual(["Older", "Newer"]);
  });

  it("refuses a view nobody defined rather than guessing", async () => {
    expect((await ctx.request("GET", `/api/v1/companies/${companyId}/inbox?view=whatever`)).status).toBe(400);
  });
});

describe("archiving", () => {
  it("is for good, where a dismissal is only until the task changes", async () => {
    const task = (await createTask(ctx, companyId, { title: "Away", assignee: { kind: "user", id: ctx.operator.id } })) as { id: string };
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${task.id}/inbox-archive`)).status).toBe(204);
    expect((await get("/inbox?view=all")).items.map((item: { task: { id: string } }) => item.task.id)).not.toContain(task.id);

    /**
     * The distinction, made unambiguous. Backdating the archive and then touching the task puts the archive
     * strictly *before* the newest activity, which is exactly the condition that lifts a dismissal — so a
     * query that treated the two alike would bring this task back, and one that does not, will not.
     */
    await ctx.db.update(taskInboxArchives).set({ archivedAt: new Date("2020-01-01T00:00:00Z") }).where(eq(taskInboxArchives.taskId, task.id));
    await ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${task.id}`, { title: "Away, edited" });
    expect((await get("/inbox?view=all")).items.map((item: { task: { id: string } }) => item.task.id)).not.toContain(task.id);

    const archived = await get("/inbox/archived");
    expect(archived.items.map((item: { task: { id: string } }) => item.task.id)).toContain(task.id);

    expect((await ctx.request("DELETE", `/api/v1/companies/${companyId}/tasks/${task.id}/inbox-archive`)).status).toBe(204);
    expect((await get("/inbox?view=all")).items.map((item: { task: { id: string } }) => item.task.id)).toContain(task.id);
  });

  it("is idempotent, and is one row per person per task", async () => {
    const task = (await createTask(ctx, companyId, { title: "Away", assignee: { kind: "user", id: ctx.operator.id } })) as { id: string };
    await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${task.id}/inbox-archive`);
    await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${task.id}/inbox-archive`);
    expect(await ctx.db.select().from(taskInboxArchives)).toHaveLength(1);
  });

  it("brings a dismissed task back on request, rather than only when it changes", async () => {
    const task = (await createTask(ctx, companyId, { title: "Later", assignee: { kind: "user", id: ctx.operator.id } })) as { id: string };
    await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${task.id}/dismiss`);
    expect((await get("/inbox?view=all")).items.map((item: { task: { id: string } }) => item.task.id)).not.toContain(task.id);
    expect((await ctx.request("DELETE", `/api/v1/companies/${companyId}/tasks/${task.id}/dismiss`)).status).toBe(204);
    expect((await get("/inbox?view=all")).items.map((item: { task: { id: string } }) => item.task.id)).toContain(task.id);
  });
});

describe("badges and the attention feed", () => {
  /** A badge that disagrees with the page under it is worse than no badge. */
  it("counts the inbox the same way the inbox page does", async () => {
    await createTask(ctx, companyId, { title: "One", assignee: { kind: "user", id: ctx.operator.id } });
    const badges = await get("/sidebar-badges");
    const inbox = await get("/inbox?view=all");
    expect(badges.inbox).toBe(inbox.unreadCount + inbox.decisions.length);
  });

  it("gives every count in one request", async () => {
    expect(Object.keys(await get("/sidebar-badges")).sort()).toEqual(["approvals", "blocked", "decisions", "failedRuns", "inbox", "joinRequests"]);
  });

  /** Task 3.18: the approvals badge counts the pending `approve` requests on tasks. */
  it("counts each pending request to approve in the approvals badge", async () => {
    const agent = (await hireAgent(ctx, companyId, { role: "engineer", name: "Nora" })) as { id: string };
    const task = (await createTask(ctx, companyId, { title: "Post", assignee: { kind: "agent", id: agent.id } })) as { id: string };
    expect((await get("/sidebar-badges")).approvals).toBe(0);
    await ctx.services.interactions.requestFromAgent(companyId, agent.id, task.id, null, { title: "Post the card" });
    expect((await get("/sidebar-badges")).approvals).toBe(1);
  });

  it("puts everything wanting a person in one feed, longest-waiting first", async () => {
    const stuck = (await createTask(ctx, companyId, { title: "Stuck" })) as { id: string };
    await ctx.db.update(tasks).set({ blockedReasonCode: "agent_paused", blockedReasonParams: { agent: "Nora" }, blockedSince: new Date("2026-10-01T00:00:00Z") }).where(eq(tasks.id, stuck.id));
    const feed = await get("/attention");
    expect(feed.items.some((item: { kind: string }) => item.kind === "blocked")).toBe(true);
    const whens = feed.items.map((item: { since: string }) => item.since);
    expect([...whens].sort()).toEqual(whens);
  });
});

/** A routine the clock did not fire is a fault nobody sees on the routines page unless they open it. */
describe("a routine the clock did not fire", () => {
  type Item = { kind: string; id: string; title: string; href: string; since: string };
  const missed = async () => ((await get("/attention")).items as Item[]).filter((item) => item.kind === "routine_missed");
  const daily = { kind: "schedule", schedule: { kind: "cron", expression: "15 8 * * *", timeZone: "America/Chicago" } };
  const make = async () =>
    (await (await ctx.request("POST", `/api/v1/companies/${companyId}/routines`, { name: "Daily start", taskTitle: "Plan {date}", trigger: daily })).json()) as { id: string; triggers: { id: string }[] };
  const dueAt = async (triggerId: string, at: Date) => ctx.db.update(routineTriggers).set({ nextDueAt: at }).where(eq(routineTriggers.id, triggerId));

  it("adds one item when a trigger is due more than 15 minutes ago", async () => {
    const routine = await make();
    const triggerId = routine.triggers[0]?.id as string;
    await dueAt(triggerId, new Date("2026-01-15T14:15:00.000Z"));
    const items = await missed();
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ id: triggerId, title: "Daily start did not fire at Jan 15, 08:15 CT.", href: `routines/${routine.id}`, since: "2026-01-15T14:15:00.000Z" });
  });

  it("adds nothing for a trigger due less than 15 minutes ago", async () => {
    const routine = await make();
    await dueAt(routine.triggers[0]?.id as string, new Date(Date.now() - 10 * 60_000));
    expect(await missed()).toHaveLength(0);
  });

  it("clears when the trigger fires, whatever the outcome", async () => {
    const routine = await make();
    // The task this makes stays open, so the sweep's firing is a skip.
    await ctx.request("POST", `/api/v1/companies/${companyId}/routines/${routine.id}/run`);
    await dueAt(routine.triggers[0]?.id as string, new Date(Date.now() - 20 * 60_000));
    expect(await missed()).toHaveLength(1);
    await ctx.services.routines.sweep(new Date());
    expect(await missed()).toHaveLength(0);
  });

  /** The trigger names another organization, so `fire` does not find the routine and throws. */
  it("stays while the sweep tries and fails to fire the trigger", async () => {
    const routine = await make();
    const triggerId = routine.triggers[0]?.id as string;
    const other = (await createCompany(ctx, { name: "Other", slug: "other" })).id;
    await ctx.db.update(routineTriggers).set({ companyId: other, nextDueAt: new Date(Date.now() - 20 * 60_000) }).where(eq(routineTriggers.id, triggerId));
    expect(await ctx.services.routines.sweep(new Date())).toEqual({ fired: 0 });
    expect(await missed()).toHaveLength(1);
  });
});

describe("which agents may reach somebody", () => {
  it("is open by default, because a product that starts muted drops work silently", async () => {
    expect(await get("/users/me/inbox-agent-policy")).toEqual({ mode: "open", allowedAgentIds: [] });
  });

  it("keeps an allowlist only while the mode is allowlist", async () => {
    const agent = (await hireAgent(ctx, companyId, { role: "engineer", name: "Nora" })) as { id: string };
    const saved = await (await ctx.request("PUT", `/api/v1/companies/${companyId}/users/me/inbox-agent-policy`, { mode: "allowlist", allowedAgentIds: [agent.id, agent.id] })).json();
    // Deduplicated: a list with the same agent twice is a list with it once.
    expect(saved).toEqual({ mode: "allowlist", allowedAgentIds: [agent.id] });
    const muted = await (await ctx.request("PUT", `/api/v1/companies/${companyId}/users/me/inbox-agent-policy`, { mode: "muted", allowedAgentIds: [agent.id] })).json();
    // A stale allowlist under a mode that does not use it is a list somebody will later be surprised by.
    expect(muted).toEqual({ mode: "muted", allowedAgentIds: [] });
  });
});

describe("announcements", () => {
  async function announce(overrides: Partial<typeof announcements.$inferInsert> = {}) {
    const id = newId();
    await ctx.db.insert(announcements).values({ id, title: "Planned restart", body: "Saturday.", tone: "warning", publishedAt: new Date("2026-10-01T00:00:00Z"), ...overrides });
    return id;
  }

  it("shows what is published and not expired, and nothing else", async () => {
    await announce();
    await announce({ title: "Draft", publishedAt: null });
    await announce({ title: "Expired", expiresAt: new Date("2020-01-01T00:00:00Z") });
    const items = (await (await ctx.request("GET", "/api/v1/announcements/current")).json()).items;
    expect(items.map((item: { title: string }) => item.title)).toEqual(["Planned restart"]);
  });

  it("stays dismissed for the person who dismissed it", async () => {
    const id = await announce();
    expect((await ctx.request("POST", `/api/v1/announcements/${id}/dismiss`)).status).toBe(204);
    expect((await (await ctx.request("GET", "/api/v1/announcements/current")).json()).items).toEqual([]);
  });

  it("refuses to dismiss one that does not exist", async () => {
    expect((await ctx.request("POST", `/api/v1/announcements/${newId()}/dismiss`)).status).toBe(404);
  });
});

describe("following things", () => {
  it("starts with nothing followed, because following is opt-in", async () => {
    expect(await get("/resource-memberships/me")).toEqual({ projects: [], agents: [] });
  });

  it("follows and unfollows one thing at a time", async () => {
    const agent = (await hireAgent(ctx, companyId, { role: "engineer", name: "Nora" })) as { id: string };
    const followed = await (await ctx.request("PUT", `/api/v1/companies/${companyId}/resource-memberships/me/agent/${agent.id}`, { following: true })).json();
    expect(followed.agents).toEqual([agent.id]);
    const unfollowed = await (await ctx.request("PUT", `/api/v1/companies/${companyId}/resource-memberships/me/agent/${agent.id}`, { following: false })).json();
    expect(unfollowed.agents).toEqual([]);
  });
});
