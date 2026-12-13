import { eq } from "drizzle-orm";
import { newId, requestThreadAttempts, requestThreadCommands, requestThreadMessages, requestThreads, taskInteractions } from "@hindsight-os/db";
import { appendRequestMessage, createRequestThreadWithin, getOpenRequestAttempt } from "../../src/repos/request-threads";
import { repairLegacyReviewReplies } from "../../src/services/legacy-review-replies";
import { createCompany, createTask, hireAgent } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
beforeAll(async () => { ctx = await createTestContext({}, { runtime: "manual" }); });

async function legacyReply() {
  await ctx.reset();
  const company = await createCompany(ctx);
  const agent = await hireAgent(ctx, company.id, { role: "designer", name: "Producer" });
  const task = await createTask(ctx, company.id, { title: "Review script", assignee: { kind: "agent", id: agent.id } });
  return ctx.db.transaction(async tx => {
    const id = newId();
    await tx.insert(taskInteractions).values({ id, companyId: company.id, taskId: task.id, requestedByAgentId: agent.id,
      kind: "approve", status: "pending", title: "Review script", payload: { title: "Review script",
        subject: { kind: "document", title: "Script", body: "Closing paragraph.", documentType: "script" } } });
    const thread = await createRequestThreadWithin(tx, { companyId: company.id, ownerAgentId: agent.id, sourceTaskId: task.id,
      readCapability: "company:read", source: { kind: "interaction", id }, subject: "Review the script",
      message: { deliveryKey: newId(), sender: { kind: "agent", id: agent.id, role: "Producer", team: null }, body: "Ready for review." },
      attempt: { actions: [{ key: "approve", label: "Approve", capability: "decisions:answer" }] } });
    const attempt = (await getOpenRequestAttempt(tx, thread.id))!;
    const deliveryKey = newId();
    const reply = await appendRequestMessage(tx, company.id, thread.id, { deliveryKey, body: "Leave off the last paragraph.",
      sender: { kind: "user", id: ctx.operator.id, role: "owner", team: null } });
    await tx.insert(requestThreadCommands).values({ companyId: company.id, threadId: thread.id, deliveryKey, actorUserId: ctx.operator.id,
      input: { kind: "reply", expectedAttemptId: attempt.id, body: reply.body, keepApprovalOpen: true, deliveryKey },
      result: { messageId: reply.id, status: "open", attemptId: attempt.id } });
    await appendRequestMessage(tx, company.id, thread.id, { deliveryKey: newId(), body: "Done.", sender: { kind: "agent", id: agent.id, role: "Producer", team: null } });
    return { thread, attempt, reply, interactionId: id };
  });
}

it("hands a matched legacy reply to its agent once, preserving the three messages and original command receipt", async () => {
  const { thread, attempt, reply, interactionId } = await legacyReply();
  expect(await repairLegacyReviewReplies(ctx.db, ctx.services.interactions)).toMatchObject({ repaired: 1 });
  expect(await repairLegacyReviewReplies(ctx.db, ctx.services.interactions)).toMatchObject({ repaired: 0 });
  const [after] = await ctx.db.select().from(requestThreads).where(eq(requestThreads.id, thread.id));
  expect(after?.handoff).toMatchObject({ attemptId: attempt.id, ownerMessageId: reply.id, intent: "question" });
  expect(await getOpenRequestAttempt(ctx.db, thread.id)).toBeUndefined();
  expect((await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.id, interactionId)))[0]?.status).toBe("answered");
  expect(await ctx.db.select().from(requestThreadMessages).where(eq(requestThreadMessages.threadId, thread.id))).toHaveLength(3);
  expect((await ctx.db.select().from(requestThreadCommands))[0]?.result.status).toBe("open");
});

it("preserves a later live decision when the legacy command refers to the earlier attempt", async () => {
  const { thread, attempt } = await legacyReply();
  await ctx.db.update(requestThreadAttempts).set({ status: "superseded" }).where(eq(requestThreadAttempts.id, attempt.id));
  const next = await ctx.db.transaction(async tx => {
    const message = await appendRequestMessage(tx, thread.companyId, thread.id, { deliveryKey: newId(), body: "Review the revised script.",
      sender: { kind: "agent", id: thread.ownerAgentId!, role: "Producer", team: null } });
    const [row] = await tx.insert(requestThreadAttempts).values({ id: newId(), threadId: thread.id, messageId: message.id, actions: attempt.actions,
      sourceKind: attempt.sourceKind, sourceId: attempt.sourceId }).returning();
    return row!;
  });
  expect(await repairLegacyReviewReplies(ctx.db, ctx.services.interactions)).toMatchObject({ repaired: 0 });
  expect((await getOpenRequestAttempt(ctx.db, thread.id))?.id).toBe(next.id);
});
