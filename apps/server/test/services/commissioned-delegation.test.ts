import { expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { taskActivity } from "@hindsightai/db";
import { createTestContext } from "../support/harness";
import { boundAgent, createCompany, startRun } from "../support/fixtures";

it("records independent work against the authenticated commission and keeps ordinary research internal", async () => {
  const lab = await createTestContext();
  try {
    const { id } = await createCompany(lab);
    const made = await lab.services.solutions.instantiate(id, "start-from-nothing", {
      name: "Acquisition", want: "Grow signups", variables: {}, harness: { kind: "claude_local", model: null },
    }, { kind: "user", id: lab.operator.id });
    const root = made.taskIds[0]!, agent = made.agentIds[0]!;
    const key = await lab.services.keys.issueForAgent(id, agent, "test", "standing");
    const run = await startRun(lab, id, agent, root);
    const create = (body: object) => lab.request("POST", "/api/v1/agents/me/tasks", body, boundAgent(key.token, run.id));
    const rejected = await create({ title: "Sizing", parentTaskId: null });
    expect(rejected.status).toBe(409);
    expect(await rejected.text()).toContain("independenceReason");
    const child = await create({ title: "Sizing" });
    expect(child.status, await child.clone().text()).toBe(201);
    const research = await child.json();
    expect(research).toMatchObject({ parentTaskId: root, returnMode: "parent" });
    const creation = await lab.db.select().from(taskActivity).where(eq(taskActivity.taskId, research.id));
    expect(creation.find(event => event.kind === "created")?.data.resultAudience).toBe("team");
    const independenceReason = "Archive receipts unrelated to acquisition.";
    const detached = await create({ title: "Filing", parentTaskId: null, returnMode: "record", independenceReason });
    expect(detached.status, await detached.clone().text()).toBe(201);
    const task = await detached.json();
    expect(task).toMatchObject({ parentTaskId: null, returnMode: "record" });
    const events = await lab.db.select().from(taskActivity).where(eq(taskActivity.taskId, task.id));
    expect(events.find(event => event.kind === "created")?.data).toMatchObject({ originatingRootId: root, independenceReason });
  } finally {
    await lab.close();
  }
});
