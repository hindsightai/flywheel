import { eq } from "drizzle-orm";
import { newId, pipelineStages, requestThreads, workProducts } from "@hindsight-os/db";
import { productBaselines } from "../../src/repos/owner-decision-baselines";
import { assertOwnerRelease } from "../../src/services/owner-release";
import { aWorkProduct, aWrittenTask, boundAgent, createBusinessFunction, createCompany, createTeam,
  hireAgent, stagesForType, startRun, writeTestDeliverable } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
beforeAll(async () => { ctx = await createTestContext({}, { runtime: "manual" }); }, 60_000);
afterAll(() => ctx.close());

it("keeps the accepted quote binding across tasks, refusals and a scoped amendment", async () => {
  await ctx.reset();
  const companyId = (await createCompany(ctx)).id;
  const agent = await hireAgent(ctx, companyId, { name: "Purchasing agent", role: "engineer", claims: { extra: ["governance:approvals:request"] } });
  const team = await createTeam(ctx, companyId, { name: "Purchasing", slug: "purchasing", agentIds: [agent.id] });
  const fn = await createBusinessFunction(ctx, companyId, { teamId: team.id, name: "Purchasing", slug: "buy",
    traits: { reviewableOutput: true }, deliverableTypes: [{ key: "quote", label: "Quote", isDeliverable: true, fields: [
      { name: "supplier", kind: "text", identity: true, required: true }, { name: "price", kind: "text", required: true },
    ] }] });
  const typeId = fn.deliverableTypes[0]!.id;
  const stages = await stagesForType(ctx, companyId, typeId, [{ key: "source", ownerAgentId: agent.id },
    { key: "order", ownerAgentId: agent.id }, { key: "closed" }]);
  const stageId = stages.get("source")!;
  await ctx.db.update(pipelineStages).set({ review: { material: "revision", authorizationLabel: "Accept quote for ordering",
    ownerView: { primary: "selection", headings: [], fields: ["supplier", "price"] } } }).where(eq(pipelineStages.id, stageId));
  const { workProduct: work, task } = await aWorkProduct(ctx, companyId, { functionId: fn.id, typeId, title: "Site supplies",
    fields: { supplier: "North", price: "100" } });
  const version = await writeTestDeliverable(ctx, companyId, work.id);
  const next = await aWrittenTask(ctx, companyId, work.id, "order");
  const headers = (taskId: string) => startRun(ctx, companyId, agent.id, taskId).then(run => boundAgent(agent.apiKey.token, run.id));
  const request = await ctx.request("POST", `/api/v1/agents/me/tasks/${task!.id}/request-review`, {
    summary: "Approve the quote", scope: { kind: "product_checkpoint", workProductId: work.id, stageId },
    draft: { subject: "Site supplies quote", body: "Review the confirmed price and supplier.", deliveryKey: newId(), revisionId: version.currentRevision.id },
  }, await headers(task!.id));
  expect(request.status, await request.clone().text()).toBe(200);
  const { requestThreadId: threadId } = await request.json();
  const base = "/api/v1/companies/" + companyId;
  const path = base + "/mailbox/conversations/" + threadId;
  const read = async () => (await ctx.request("GET", path)).json();
  const act = (attemptId: string, action: string) => ctx.request("POST", path + "/act", { attemptId, action, deliveryKey: newId() });
  const accepted = await act((await read()).currentAttemptId, "approve");
  expect(accepted.status, await accepted.clone().text()).toBe(200);
  const original = (await read()).messages.at(-1);
  const fields = [{ name: "supplier", value: "North" }, { name: "price", value: "100" }];
  expect(original.receipt.baseline).toMatchObject({ fields, workProductId: work.id });
  const updatePrice = (price: string) => ctx.request("PATCH", base + "/work-products/" + work.id, { fields: { price } });
  expect((await updatePrice("120")).status).toBe(409);
  const key = await headers(next.id);
  const amend = (baselineId: string, price: string) => ctx.request("POST", "/api/v1/agents/me/approvals", {
    title: "Update the order price", taskIds: [next.id], amendment: { baselineId, proposed: "Accept the updated price of " + price, evidence: "New written estimate for " + price, ifDeclined: "Keep the original quote",
      fields: [{ name: "price", value: price }] }, draft: { threadId, deliveryKey: newId(), subject: "Price revision", body: "The supplier sent a revised quote." },
  }, key);
  const release = () => ctx.db.transaction(async tx => {
    const [current] = await tx.select().from(workProducts).where(eq(workProducts.id, work.id));
    return assertOwnerRelease(tx, current!);
  });
  const advance = async () => {
    const [current] = await ctx.db.select({ stageId: workProducts.stageId }).from(workProducts).where(eq(workProducts.id, work.id));
    return ctx.request("POST", base + "/work-products/" + work.id + "/move", { stageKey: current?.stageId === stageId ? "order" : "closed" });
  };
  for (const action of ["refuse", "approve"]) {
    const price = action === "refuse" ? "125" : "120";
    const opened = await amend(original.id, price);
    expect(opened.status, await opened.clone().text()).toBe(201);
    expect((await opened.json()).requestThreadId).toBe(threadId);
    const pending = await read();
    expect(pending.messages.at(-1).body).toContain("100 → " + price);
    const blocked = await advance();
    expect(blocked.status, await blocked.clone().text()).toBe(409);
    expect(await blocked.json()).toMatchObject({ error: { details: { code: "amendment_pending" } } });
    expect((await act(pending.currentAttemptId, action)).status).toBe(200);
    if (action === "refuse") {
      expect((await updatePrice("120")).status).toBe(409);
      await expect(release()).resolves.toBeUndefined();
      const replay = await amend(original.id, price);
      expect((await replay.json()).requestThreadId).toBe(threadId);
      expect((await read()).currentAttemptId).toBeNull();
    }
  }
  const revised = (await read()).messages.at(-1);
  expect(revised.receipt.baseline).toMatchObject({ supersedes: original.id, fields: [fields[0], { name: "price", value: "120" }] });
  await expect(release()).rejects.toThrow("price");
  expect((await updatePrice("120")).status).toBe(200);
  await expect(release()).resolves.toBeUndefined();
  expect((await ctx.request("PATCH", base + "/work-products/" + work.id, { fields: { supplier: "South" } })).status).toBe(409);
  expect((await amend(original.id, "140")).status).toBe(409);
  await ctx.db.update(requestThreads).set({ recipientUserId: ctx.operator.id }).where(eq(requestThreads.id, threadId));
  expect(await productBaselines(ctx.db, companyId, work.id)).toEqual([]);
  const privateChange = await updatePrice("140");
  expect(privateChange.status).toBe(409);
  const denial = await privateChange.text();
  expect(denial).not.toContain(threadId);
  expect(denial).not.toContain(original.id);
  const moved = await advance();
  expect(moved.status, await moved.clone().text()).toBe(200);
});
