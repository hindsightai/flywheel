import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { agentActionAudit } from "@hindsight-os/db";
import { asAgent, boundAgent, createCompany, createTask, hireAgent, startRun } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
let companyId: string;
let agent: { id: string; apiKey: { token: string } };
/** Delegation needs a run binding, so most of these act as an agent inside one. */
let inRun: Record<string, string>;
beforeAll(async () => {
  ctx = await createTestContext({}, { runtime: "manual" });
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
  agent = (await hireAgent(ctx, companyId, { role: "engineer", name: "Nora" })) as { id: string; apiKey: { token: string } };
  const run = await startRun(ctx, companyId, agent.id, null);
  inRun = boundAgent(agent.apiKey.token, run.id);
});

const base = () => `/api/v1/companies/${companyId}`;

describe("what agents did", () => {
  it("records a write and attributes it to the agent", async () => {
    const created = await ctx.request("POST", "/api/v1/agents/me/tasks", { title: "From the agent" }, inRun);
    expect(created.status).toBe(201);
    const audit = await (await ctx.request("GET", `${base()}/audit/agent-actions`)).json();
    expect(audit.items).toHaveLength(1);
    expect(audit.items[0]).toMatchObject({ agentName: "Nora", action: "POST /agents/me/tasks", result: "allowed", status: 201 });
  });

  /** A row per poll would bury the actions, which is how an audit trail becomes unreadable and then unread. */
  it("records no row for a read", async () => {
    await ctx.request("GET", "/api/v1/agents/me/tasks", undefined, inRun);
    await ctx.request("GET", "/api/v1/agents/me", undefined, inRun);
    expect(await ctx.db.select().from(agentActionAudit)).toEqual([]);
  });

  it("records an agent's write to a task route of the organization, with the run and the task", async () => {
    const task = (await createTask(ctx, companyId, { title: "Work", assignee: { kind: "agent", id: agent.id } })) as { id: string };
    const run = await startRun(ctx, companyId, agent.id, null);
    const headers = boundAgent(agent.apiKey.token, run.id);
    const patched = await ctx.request("PATCH", `${base()}/tasks/${task.id}`, { title: "Work, renamed" }, headers);
    const commented = await ctx.request("POST", `${base()}/tasks/${task.id}/comments`, { body: "Done the first part." }, headers);
    const rows = await ctx.db.select().from(agentActionAudit);
    expect(rows.map((row) => row.action).sort()).toEqual(["PATCH /companies/{id}/tasks/{id}", "POST /companies/{id}/tasks/{id}/comments"]);
    expect(rows.find((row) => row.action.startsWith("PATCH"))).toMatchObject({ agentId: agent.id, runId: run.id, taskId: task.id, status: patched.status });
    expect(rows.find((row) => row.action.startsWith("POST"))).toMatchObject({ runId: run.id, taskId: task.id, status: commented.status });
  });

  it("records a write the agent surface refuses", async () => {
    const refused = await ctx.request("POST", `${base()}/projects`, { name: "Not mine to make" }, inRun);
    expect(refused.status).toBe(403);
    const rows = await ctx.db.select().from(agentActionAudit);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ action: "POST /companies/{id}/projects", status: 403, result: "operator_only" });
  });

  it("records no row for a person's write to the same route", async () => {
    const task = (await createTask(ctx, companyId, { title: "Work" })) as { id: string };
    await ctx.request("PATCH", `${base()}/tasks/${task.id}`, { title: "Renamed by a person" });
    expect(await ctx.db.select().from(agentActionAudit)).toEqual([]);
  });

  it("separates the refusals from the successes", async () => {
    await ctx.request("POST", "/api/v1/agents/me/tasks", { title: "Fine" }, inRun);
    // A task that does not exist: the action was allowed by the claim check and then 404ed.
    await ctx.request("POST", `/api/v1/agents/me/tasks/019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4fff/block`, { reason: "x" }, inRun);
    const allowed = await (await ctx.request("GET", `${base()}/audit/agent-actions?result=allowed`)).json();
    const refused = await (await ctx.request("GET", `${base()}/audit/agent-actions?result=refused`)).json();
    expect(allowed.items.every((item: { result: string }) => item.result === "allowed")).toBe(true);
    expect(refused.items.every((item: { result: string }) => item.result !== "allowed")).toBe(true);
    expect(allowed.items.length + refused.items.length).toBe(2);
  });

  it("stores the route's shape, not the instance, so the column can be grouped", async () => {
    const task = (await createTask(ctx, companyId, { title: "Work", assignee: { kind: "agent", id: agent.id } })) as { id: string };
    await ctx.request("POST", `/api/v1/agents/me/tasks/${task.id}/block`, { reason: "waiting" }, inRun);
    const audit = await (await ctx.request("GET", `${base()}/audit/agent-actions`)).json();
    expect(audit.items[0].action).toBe("POST /agents/me/tasks/{id}/block");
    expect(audit.items[0].action).not.toContain(task.id);
  });

  it("pages, newest first", async () => {
    for (let i = 0; i < 3; i += 1) await ctx.request("POST", "/api/v1/agents/me/tasks", { title: `T${i}` }, inRun);
    const first = await (await ctx.request("GET", `${base()}/audit/agent-actions?limit=2`)).json();
    expect(first.items).toHaveLength(2);
    expect(first.nextCursor).toBeTruthy();
    const second = await (await ctx.request("GET", `${base()}/audit/agent-actions?limit=2&cursor=${encodeURIComponent(first.nextCursor)}`)).json();
    expect(second.items).toHaveLength(1);
  });

  it("downloads as a spreadsheet that cannot execute a cell", async () => {
    await ctx.request("POST", "/api/v1/agents/me/tasks", { title: "From the agent" }, inRun);
    const res = await ctx.app.request(`${base()}/audit/agent-actions.csv`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/csv");
    expect(res.headers.get("content-disposition")).toContain("attachment");
    const csv = await res.text();
    expect(csv.split("\n")[0]).toBe('"when","agent","action","result","status","task","run"');
    // Every cell quoted, and nothing in the body starts a formula.
    for (const line of csv.split("\n").slice(1)) expect(line.startsWith('"')).toBe(true);
  });

  it("filters by agent, task, result and time", async () => {
    const other = (await hireAgent(ctx, companyId, { role: "engineer", name: "Ola" })) as { id: string; apiKey: { token: string } };
    const task = (await createTask(ctx, companyId, { title: "Work", assignee: { kind: "agent", id: agent.id } })) as { id: string };
    const onTask = boundAgent(agent.apiKey.token, (await startRun(ctx, companyId, agent.id, task.id)).id);
    const before = new Date().toISOString();
    await ctx.request("POST", "/api/v1/agents/me/tasks", { title: "Free" }, inRun);
    await ctx.request("POST", `/api/v1/agents/me/tasks/${task.id}/block`, { reason: "waiting" }, onTask);
    await ctx.request("POST", "/api/v1/agents/me/tasks", { title: "Other" }, boundAgent(other.apiKey.token, (await startRun(ctx, companyId, other.id, null)).id));
    const list = async (query: string) => (await (await ctx.request("GET", `${base()}/audit/agent-actions?${query}`)).json()).items as { agentId: string; taskId: string | null; result: string }[];
    expect((await list(`agentId=${agent.id}`)).map((item) => item.agentId)).toEqual([agent.id, agent.id]);
    expect((await list(`taskId=${task.id}`)).map((item) => item.taskId)).toEqual([task.id]);
    expect(await list(`agentId=${other.id}&result=refused`)).toEqual([]);
    expect(await list(`to=${encodeURIComponent(before)}`)).toEqual([]);
    expect(await list(`from=${encodeURIComponent(before)}`)).toHaveLength(3);
    expect((await ctx.request("GET", `${base()}/audit/agent-actions?from=yesterday`)).status).toBe(400);
  });

  it("says on whose behalf the run acted: the person who asked for its task, or the clock", async () => {
    const task = (await createTask(ctx, companyId, { title: "Work", assignee: { kind: "agent", id: agent.id } })) as { id: string };
    await ctx.request("POST", "/api/v1/agents/me/tasks", { title: "Sub" }, boundAgent(agent.apiKey.token, (await startRun(ctx, companyId, agent.id, task.id)).id));
    await ctx.request("POST", "/api/v1/agents/me/tasks", { title: "Daily" }, boundAgent(agent.apiKey.token, (await startRun(ctx, companyId, agent.id, null, "timer")).id));
    await ctx.request("POST", "/api/v1/agents/me/tasks", { title: "By hand" }, inRun);
    const items = (await (await ctx.request("GET", `${base()}/audit/agent-actions`)).json()).items as { onBehalfOf: unknown }[];
    expect(items.map((item) => item.onBehalfOf)).toEqual([null, { kind: "clock" }, { kind: "person", by: { kind: "user", id: ctx.operator.id } }]);
  });


});

describe("the timeline", () => {
  it("puts tasks, runs, hires and notes in one feed, newest first", async () => {
    await createTask(ctx, companyId, { title: "A task" });
    const note = await ctx.request("POST", `${base()}/timeline/notes`, { body: "Standup moved to 10." });
    expect(note.status).toBe(201);
    const timeline = await (await ctx.request("GET", `${base()}/timeline`)).json();
    const kinds = new Set(timeline.items.map((item: { kind: string }) => item.kind));
    expect(kinds.has("task")).toBe(true);
    expect(kinds.has("agent")).toBe(true);
    expect(kinds.has("note")).toBe(true);
    const whens = timeline.items.map((item: { at: string }) => item.at);
    expect([...whens].sort().reverse()).toEqual(whens);
  });

  it("pages with a cursor that is a time, so a new entry cannot shift the page", async () => {
    for (let i = 0; i < 4; i += 1) await createTask(ctx, companyId, { title: `T${i}` });
    const first = await (await ctx.request("GET", `${base()}/timeline?limit=3`)).json();
    expect(first.items).toHaveLength(3);
    const second = await (await ctx.request("GET", `${base()}/timeline?limit=3&cursor=${encodeURIComponent(first.nextCursor)}`)).json();
    const firstIds = new Set(first.items.map((item: { id: string }) => item.id));
    expect(second.items.every((item: { id: string }) => !firstIds.has(item.id))).toBe(true);
  });

  it("says which tasks a run touched", async () => {
    const task = (await createTask(ctx, companyId, { title: "Work", assignee: { kind: "agent", id: agent.id } })) as { id: string };
    const run = await ctx.runtime.runs.create(null, { companyId, agentId: agent.id, taskId: task.id, wakeId: null, invocationSource: "manual", harness: "fake" });
    const res = await (await ctx.request("GET", `${base()}/runs/${run.id}/tasks`)).json();
    expect(res.taskIds).toEqual([task.id]);
  });

  it("lists every task a run created, changed or commented on, each once with what the run did", async () => {
    const own = (await createTask(ctx, companyId, { title: "Own", assignee: { kind: "agent", id: agent.id } })) as { id: string };
    const changed = (await createTask(ctx, companyId, { title: "Changed" })) as { id: string };
    const commented = (await createTask(ctx, companyId, { title: "Commented" })) as { id: string };
    const untouched = (await createTask(ctx, companyId, { title: "Untouched" })) as { id: string };
    const run = await startRun(ctx, companyId, agent.id, own.id);
    const headers = boundAgent(agent.apiKey.token, run.id);
    const made = await (await ctx.request("POST", "/api/v1/agents/me/tasks", { title: "Made by the run" }, headers)).json();
    expect((await ctx.request("PATCH", `${base()}/tasks/${changed.id}`, { title: "Changed, renamed" }, headers)).status).toBe(200);
    expect((await ctx.request("POST", `${base()}/tasks/${commented.id}/comments`, { body: "A note." }, headers)).status).toBe(201);
    expect((await ctx.request("POST", `${base()}/tasks/${commented.id}/comments`, { body: "A second note." }, headers)).status).toBe(201);
    const res = await (await ctx.request("GET", `${base()}/runs/${run.id}/tasks`)).json();
    expect(res.taskIds).toEqual([own.id, made.id, changed.id, commented.id]);
    expect(res.taskIds).not.toContain(untouched.id);
    expect(res.touches).toEqual([
      { taskId: own.id, kinds: ["worked"] },
      { taskId: made.id, kinds: ["created"] },
      { taskId: changed.id, kinds: ["changed"] },
      { taskId: commented.id, kinds: ["commented"] },
    ]);
  });
});
