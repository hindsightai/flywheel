import { createHash } from "node:crypto";
import { newId, schema } from "@hindsightai/db";
import { drizzle } from "drizzle-orm/postgres-js";
import { expect, it } from "vitest";
import { readReview, SPEC } from "../../src/repos/assignment-review";
import { findTask, lockTask } from "../../src/repos/tasks";
import { applyWithin, readState } from "../../src/services/assignment-delivery";
import { boundAgent, createCompany, finishRun, startRun } from "../support/fixtures";
import { createTestContext } from "../support/harness";

it("preserves review snapshot bytes and reads each specification revision once", async () => {
  const lab = await createTestContext();
  try {
    const { id: companyId } = await createCompany(lab);
    const made = await lab.services.solutions.instantiate(companyId, "start-from-nothing", {
      name: "Travel", want: "Publish the route", variables: {}, harness: { kind: "fake", model: null },
    }, { kind: "user", id: lab.operator.id });
    const taskId = made.taskIds[0]!, agentId = made.agentIds[0]!;
    const key = await lab.services.keys.issueForAgent(companyId, agentId, "test", "standing");
    const command = async (runId: string, body: object) => {
      const res = await lab.request("POST", "/api/v1/agents/me/assignment-delivery", body, boundAgent(key.token, runId));
      expect(res.status, await res.clone().text()).toBe(200);
      return res.json();
    };
    const owner = await startRun(lab, companyId, agentId, taskId);
    const spec = { version: 1 as const, outcome: "Arrival", recipient: "Visitors", intendedUse: "Visit", responsibility: {kind:"bounded" as const},
      outputs: [{ key: "route", title: "Map", purpose: "Find gate", completionCriteria: ["Entrance"], sourceRevisionIds: [] }] };
    const initial = { action: "set_delivery_spec" as const, spec, operationId: newId(), reason: "Plan", baseRevisionId: null };
    const plan = await command(owner.id, initial);
    const item = await command(owner.id, { action: "save_work_product", key: "route", title: "Map",
      note: "Directions", body: "Use north gate", operationId: newId(), baseRevisionId: null });
    await command(owner.id, { action: "request_delivery_review" });
    await finishRun(lab, owner.id);
    const reviewer = await startRun(lab, companyId, agentId, taskId);
    const task = (await findTask(lab.db, companyId, taskId))!;
    const { direction, inventory } = await readState(lab.db, task);
    const baseline = JSON.stringify([direction, { untracked: [], spec, revisionId: plan.revisionId, items: [{
      key: "route", reference: false, producerTaskId: taskId, visible: true, changed: true, mediaArtifactId: null,
      sourceRevisionIds: [], title: "Map", workProductId: item.workProductId, revisionId: item.revisionId, file: null,
      readable: true, stopped: false, closed: false,
    }] }]);
    expect(JSON.stringify([direction, inventory])).toBe(baseline);
    expect((await readReview(lab.db, task))?.value.snapshot).toBe(createHash("sha256").update(baseline).digest("hex"));

    const queries: unknown[][] = [];
    const db = drizzle(lab.sql, { schema, logger: { logQuery(query, params) {
      if (query.startsWith("select")) queries.push(params);
    } } });
    const unexpected = async () => { throw new Error("No work product writes on spec replay"); };
    const replay = async (input: Omit<typeof initial, "baseRevisionId"> & { baseRevisionId: string | null }, revisionId: string) => {
      queries.length = 0;
      await db.transaction(async tx => {
        const locked = (await lockTask(tx, companyId, taskId))!;
        expect(await applyWithin(tx, locked, { companyId, agentId, runId: reviewer.id }, input, {
          documents: lab.services.documents, wakes: lab.services.wakes, slug: "", file: null,
          resolve: unexpected, write: unexpected, copy: unexpected,
        })).toEqual({ revisionId });
      });
      expect(queries.filter(p => p.includes(revisionId))).toHaveLength(1);
      const specReads = queries.filter(p => p.includes(SPEC));
      expect(specReads.filter(p => !p.includes(plan.revisionId))).toHaveLength(1);
      expect(specReads.filter(p => p.includes(plan.revisionId))).toHaveLength(input.baseRevisionId ? 1 : 0);
    };
    await replay(initial, plan.revisionId);
    const refresh = { ...initial, operationId: newId(), reason: "Refresh", baseRevisionId: plan.revisionId };
    const revised = await command(reviewer.id, refresh);
    await replay(refresh, revised.revisionId);
  } finally {
    await lab.close();
  }
});
