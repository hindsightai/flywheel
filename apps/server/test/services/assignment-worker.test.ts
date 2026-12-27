import { and, eq, inArray } from "drizzle-orm";
import { pipelineStages, agents, agentWakeupRequests, taskComments, runs, taskActivity, taskCheckouts, tasks } from "@hindsightai/db";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { createTestContext, type TestContext } from "../support/harness";
import { boundAgent, createCompany, createTask, createTeam, hireAgent, startRun } from "../support/fixtures";
import { updateTask } from "../../src/repos/tasks";
import { deliveryOrigin, originSql } from "../../src/repos/assignment-origin";
import { readDashboardLifecycle } from "../../src/services/function-dashboard";

let lab: TestContext;
beforeAll(async () => { lab = await createTestContext({}, { runtime: "manual" }); });
afterAll(() => lab.close());

async function example() {
  await lab.reset();
  const { id } = await createCompany(lab);
  const actor = { kind: "user" as const, id: lab.operator.id };
  const made = await lab.services.solutions.instantiate(id, "start-from-nothing",
    { name: "Route planning", want: "Prepare gate directions.", variables: {} }, actor);
  const other = await hireAgent(lab, id, { name: "Editor", title: "Editor", teamId: made.teamId });
  return { id, actor, task: made.taskIds[0]!, agent: made.agentIds[0]!, fn: made.businessFunctionId, thread: made.introductionTaskId!, other };
}

it("classifies the same corpus before applying Home filters, including missing creation", async () => {
  const { id, task, fn } = await example();
  const expected = new Map([[task, "commissioned"]]);
  for (const [data, origin] of [
    [{ directAssignment: true }, "legacy-direct"], [{ directAssignment: "true" }, "ordinary"], [{}, "ordinary"],
    [{ directAssignment: true, assignmentMode: null }, "invalid"], [{ assignmentMode: "future" }, "invalid"],
    [{ assignmentMode: "delivery-v1", directAssignment: "true" }, "invalid"], [null, "ordinary"],
  ] as const) {
    const row = await createTask(lab, id, { title: origin, businessFunctionId: fn });
    const creation = and(eq(taskActivity.taskId, row.id), eq(taskActivity.kind, "created"));
    if (data) await lab.db.update(taskActivity).set({ data }).where(creation);
    else await lab.db.delete(taskActivity).where(creation);
    expected.set(row.id, origin);
  }
  const rows = await lab.db.select({ id: tasks.id, origin: originSql }).from(tasks)
    .leftJoin(taskActivity, and(eq(taskActivity.taskId, tasks.id), eq(taskActivity.companyId, id), eq(taskActivity.kind, "created")))
    .where(and(eq(tasks.companyId, id), inArray(tasks.id, [...expected.keys()])));
  expect(new Map(rows.map(row => [row.id, row.origin]))).toEqual(expected);
  for (const [key, origin] of expected) {
    const single = deliveryOrigin(lab.db, id, key);
    if (origin === "invalid") await expect(single).rejects.toThrow(/unsupported assignment mode/i);
    else expect(await single).toBe(origin);
  }
});

it("keeps malformed assignments blocked on Home and refuses actions", async () => {
  const { id, task, fn, other } = await example();
  const creation = and(eq(taskActivity.taskId, task), eq(taskActivity.kind, "created"));
  for (const data of [{ directAssignment: true, assignmentMode: null }, { directAssignment: "true", assignmentMode: "delivery-v1" },
    { directAssignment: true, assignmentMode: "future" }, { assignmentMode: "delivery-v1" }]) {
    await lab.db.update(taskActivity).set({ data }).where(creation);
    await expect(deliveryOrigin(lab.db, id, task)).rejects.toThrow(/unsupported assignment mode/i);
    expect((await readDashboardLifecycle(lab.db, id, fn)).delivery?.phase).toBe("blocked");
    await expect(updateTask(lab.db, id, task, { assigneeId: other.id })).rejects.toThrow(/unsupported assignment mode/i);
  }
});

it("locks the effective worker and function on partial updates, close and reopen", async () => {
  const { id, task, agent, fn, other } = await example();
  const change = (changes: Parameters<typeof updateTask>[3]) => updateTask(lab.db, id, task, changes);
  expect(await change({ assigneeId: agent, businessFunctionId: fn })).toMatchObject({ assigneeId: agent });
  await expect(change({ assigneeId: other.id })).rejects.toThrow(/worker/);
  await expect(change({ assigneeKind: "user" })).rejects.toThrow(/worker/);
  await expect(change({ businessFunctionId: null })).rejects.toThrow(/worker/);
  await expect(change({ status: "cancelled", assigneeId: null, assigneeKind: null })).rejects.toThrow(/worker/);
  expect(await change({ status: "cancelled" })).toMatchObject({ status: "cancelled" });
  await expect(change({ assigneeId: other.id })).rejects.toThrow(/worker/);
  await expect(change({ status: "todo", assigneeId: other.id })).rejects.toThrow(/worker/);
  expect(await change({ status: "todo" })).toMatchObject({ assigneeId: agent });
});

it("cannot rebind to another team, while an ordinary task can change hands and clear its worker", async () => {
  const { id, task, actor, agent, other } = await example();
  const team = await createTeam(lab, id, { name: "Research", slug: "research", agentIds: [other.id] });
  expect(team.agentIds).toContain(other.id);
  const assignee = { kind: "agent" as const, id: other.id };
  await expect(lab.services.tasks.patch(id, task, { assignee }, actor)).rejects.toThrow(/worker/);
  const ordinary = await createTask(lab, id, { title: "Supplies", assignee: { kind: "agent", id: agent } });
  expect((await lab.services.tasks.patch(id, ordinary.id, { assignee }, actor)).assignee).toEqual(assignee);
  expect((await lab.services.tasks.patch(id, ordinary.id, { assignee: null }, actor)).assignee).toBeNull();
});

it.each(["retired", "membership", "thread", "creation", "stage"])("checks historical %s on reopening", async damage => {
  const { id, task, agent, other, thread } = await example();
  await updateTask(lab.db, id, task, { status: "cancelled" });
  switch (damage) {
    case "stage": await lab.db.update(pipelineStages).set({ ownerAgentId: other.id }).where(eq(pipelineStages.companyId, id)); break;
    case "retired": await lab.db.update(agents).set({ status: "retired" }).where(eq(agents.id, agent)); break;
    case "membership": await lab.db.update(agents).set({ teamId: null }).where(eq(agents.id, agent)); break;
    case "thread": await lab.db.update(tasks).set({ conversationAgentId: other.id }).where(eq(tasks.id, thread)); break;
    case "creation":
      await lab.db.update(taskActivity).set({ data: { directAssignment: true, assignmentMode: "delivery-v1", assignee: { kind: "agent", id: other.id } } })
        .where(and(eq(taskActivity.taskId, task), eq(taskActivity.kind, "created")));
  }
  await expect(updateTask(lab.db, id, task, { status: "todo" })).rejects.toThrow(/worker/);
});

it("refuses to reopen a historical assignment whose function has been removed", async () => {
  const { id, task } = await example();
  await lab.db.update(tasks).set({ status: "cancelled", businessFunctionId: null }).where(eq(tasks.id, task));
  await expect(updateTask(lab.db, id, task, { status: "todo" })).rejects.toThrow(/function/);
});

it.each(["patch", "lead", "rework", "activation", "checkout", "release", "force"])("rolls back %s before changing a protected worker", async action => {
  const { id, actor, task, agent, other } = await example();
  const service = lab.services.tasks;
  const next = { kind: "agent" as const, id: other.id };
  const endpoint = "/api/v1/agents/me/tasks/" + task;
  const force = (clearAssignee: boolean) => lab.request("POST", "/api/v1/companies/" + id + "/tasks/" + task + "/force-release", { clearAssignee });
  const run = await startRun(lab, id, agent, task);
  const key = await lab.services.keys.issueForAgent(id, agent, "test", "standing");
  const auth = boundAgent(key.token, run.id);
  if (action === "release" || action === "force") {
    expect((await lab.request("POST", endpoint + "/checkout", {}, auth)).status).toBe(200);
  }
  if (action === "activation") await lab.db.update(tasks).set({ waitsForStage: true, status: "backlog" }).where(eq(tasks.id, task));
  const snapshot = async () => ({
    task: await lab.db.select().from(tasks).where(eq(tasks.id, task)),
    activities: await lab.db.select().from(taskActivity).where(eq(taskActivity.taskId, task)).orderBy(taskActivity.id),
    checkout: await lab.db.select().from(taskCheckouts).where(eq(taskCheckouts.taskId, task)),
    run: await lab.db.select().from(runs).where(eq(runs.taskId, task)).orderBy(runs.id),
    wakes: await lab.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.taskId, task)).orderBy(agentWakeupRequests.id),
    comments: await lab.db.select().from(taskComments).where(eq(taskComments.taskId, task)).orderBy(taskComments.id),
  });
  const before = await snapshot();
  const cancel = vi.spyOn(lab.runtime.runs, "requestCancel");
  try {
    switch (action) {
      case "patch": await expect(service.patch(id, task, { assignee: next }, actor)).rejects.toThrow(/worker/); break;
      case "lead": await expect(lab.db.transaction(tx => service.reassignWithin(tx, id, task, next, "lookback_lead_changed"))).rejects.toThrow(/worker/); break;
      case "rework": await expect(lab.db.transaction(tx => service.reworkWithin(tx, id, task, other.id, actor))).rejects.toThrow(/worker/); break;
      case "activation": await expect(lab.db.transaction(tx => service.startWrittenWithin(tx, id, task, { assigneeAgentId: other.id }, actor))).rejects.toThrow(/worker/); break;
      case "checkout": {
        const manual = await startRun(lab, id, other.id, null);
        const response = await lab.request("POST", endpoint + "/checkout", {}, boundAgent(other.apiKey.token, manual.id));
        expect(response.status, await response.clone().text()).toBe(409);
        expect(await response.text()).toMatch(/worker/);
        break;
      }
      case "release": expect((await lab.request("POST", endpoint + "/release", {}, auth)).status).toBe(409); break;
      case "force": expect((await force(true)).status).toBe(409); break;
    }
    expect(await snapshot()).toEqual(before);
    expect(cancel).not.toHaveBeenCalled();
    if (action === "force") {
      expect((await force(false)).status).toBe(200);
      expect((await snapshot()).checkout).toEqual([]);
      expect(cancel).toHaveBeenCalledOnce();
    }
  } finally { cancel.mockRestore(); }
});
