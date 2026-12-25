import { requestedInteraction } from "../support/decisions";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { MIGRATIONS_DIR, newId } from "@hindsightai/db";
import { createCompany, createTask, hireAgent } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
beforeAll(async () => { ctx = await createTestContext(); });
afterAll(() => ctx.close());

it("binds an identifiable legacy decision while leaving ambiguous conversations and their receipts intact", async () => {
  const org = await createCompany(ctx) as { id: string };
  const agent = await hireAgent(ctx, org.id, { name: "Purchasing", role: "engineer" }) as { id: string };
  const task = async () => (await createTask(ctx, org.id, { title: "Evaluate a supplier", assignee: { kind: "agent", id: agent.id } }) as { id: string }).id;
  const ask = (taskId: string, independentPurpose?: string) => ctx.services.interactions.requestFromAgent(org.id, agent.id, taskId, null,
    { title: "Approve the quote?", ...(independentPurpose && { independentPurpose, subject: { kind: "document" as const, title: "Terms", body: "Separate payment terms.", previousBody: null, documentId: null } }) }, {
      draft: { subject: "Approve the quote?", body: "Please review the proposed quote.", deliveryKey: newId() },
    }).then(requestedInteraction);
  const soleTask = await task();
  const two = await task();
  const sole = await ask(soleTask);
  const other = await ask(two);
  const separate = await ask(two, "separate");
  const path = `/api/v1/companies/${org.id}/mailbox/conversations/${sole.requestThreadId}`;
  expect((await ctx.request("POST", path + "/act", { action: "approve", deliveryKey: newId(), attemptId: sole.requestAttemptId })).status).toBe(200);
  const before = await (await ctx.request("GET", path)).json();
  const migration = await readFile(join(MIGRATIONS_DIR, "0212_task_decision_slots.sql"), "utf8");
  await ctx.sql.begin(async tx => {
    await tx`drop table flywheel.request_decision_deliveries`;
    await tx`delete from flywheel.request_thread_sources where source_kind = 'task_decision'`;
    await tx`update flywheel.task_interactions set idempotency_key = null, payload = payload - 'independentPurpose' where id = ${separate.id}`;
    for (const statement of migration.split("--> statement-breakpoint")) await tx.unsafe(statement);
  });
  expect(await ctx.sql`select thread_id from flywheel.request_thread_sources where source_kind = 'task_decision'`).toEqual([{ thread_id: sole.requestThreadId }]);
  expect((await (await ctx.request("GET", path)).json()).messages).toEqual(before.messages);
  expect(await ask(soleTask)).toMatchObject({ id: sole.id, disposition: "already_closed" });
  await expect(ask(two)).rejects.toThrow("Several existing decisions");
  const opens = await ctx.sql`select id from flywheel.request_thread_attempts where status = 'open'`;
  expect(opens.map(a => a.id).sort()).toEqual([other.requestAttemptId, separate.requestAttemptId].sort());
});
