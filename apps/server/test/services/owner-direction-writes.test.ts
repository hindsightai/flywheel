import { requestedInteraction } from "../support/decisions";
import { eq } from "drizzle-orm";
import { documentRevisions, newId } from "@hindsightai/db";
import { aWorkProduct, boundAgent, createBusinessFunction, createCompany, createTeam, hireAgent, stagesForType, startRun, writeTestDeliverable } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
beforeAll(async () => { ctx = await createTestContext({}, { runtime: "manual" }); }, 60_000);
afterAll(() => ctx.close());

it("records a passage-level account on changed prose and replays both write tools against the original revision", async () => {
  const companyId = (await createCompany(ctx)).id;
  const agent = await hireAgent(ctx, companyId, { name: "Writer", role: "engineer" });
  const team = await createTeam(ctx, companyId, { name: "Reporting", slug: "reports", agentIds: [agent.id] });
  const fn = await createBusinessFunction(ctx, companyId, { teamId: team.id, name: "Field reports", slug: "field-reports",
    deliverableTypes: [{ key: "report", label: "Report", isDeliverable: true, fields: [{ name: "site", kind: "text", required: true, identity: true }] }] });
  const typeId = fn.deliverableTypes[0]!.id;
  await stagesForType(ctx, companyId, typeId, [{ key: "report", ownerAgentId: agent.id }, { key: "complete" }]);
  const { workProduct: work, task } = await aWorkProduct(ctx, companyId, { functionId: fn.id, typeId, title: "Headwater report", fields: { site: "Headwater" } });
  const doc = await writeTestDeliverable(ctx, companyId, work.id);
  const key = boundAgent(agent.apiKey.token, (await startRun(ctx, companyId, agent.id, task!.id)).id);
  const direction = await ctx.services.interactions.requestFromAgent(companyId, agent.id, task!.id, null, { title: "Focus on runoff", decisionScope: "direction" },
    { draft: { subject: "Focus on runoff", body: "May we focus this report on runoff?", deliveryKey: newId() } }).then(requestedInteraction);
  const thread = `/api/v1/companies/${companyId}/mailbox/conversations/${direction.requestThreadId}`;
  const approval = await ctx.request("POST", thread + "/act", { action: "approve", attemptId: direction.requestAttemptId, deliveryKey: newId() });
  expect(approval.status, await approval.clone().text()).toBe(200);
  const baselineId = (await (await ctx.request("GET", thread)).json()).messages.at(-1).id;
  const base = "/api/v1/agents/me/deliverable";
  const write = (body: unknown) => ctx.request("PUT", base, body, key);
  const body = "Runoff increased after the storm.";
  const input = { body, note: "Reordered the findings.", baseRevisionId: doc.currentRevision.id, operationId: newId() };
  const missing = await write(input);
  expect(missing.status, await missing.clone().text()).toBe(409);
  expect(await missing.json()).toMatchObject({ error: { details: { code: "direction_account_required", baselines: [{ id: baselineId }] } } });
  const account = { baselineId, disposition: "preserved", explanation: "The reordered opening still quantifies storm runoff.", passages: [body] };
  expect((await write({ ...input, directionAccounts: [{ ...account, passages: ["Not in the report."] }] })).status).toBe(409);
  expect((await write({ ...input, directionAccounts: [{ ...account, disposition: "departure" }] })).status).toBe(409);
  const sent = { ...input, directionAccounts: [account] };
  const saved = await write(sent);
  expect(saved.status, await saved.clone().text()).toBe(200);
  const first = await saved.json();
  expect(first.deliverable.revisions[0].directionAccounts).toEqual([account]);
  expect((await (await write(sent)).json()).bodyRevisionId).toBe(first.bodyRevisionId);
  expect((await write({ ...sent, directionAccounts: [{ ...account, explanation: "Changed account" }] })).status).toBe(409);
  const unchanged = await write({ body, note: "Preserve the file", sameFile: true, baseRevisionId: first.bodyRevisionId, operationId: newId() });
  expect(unchanged.status).toBe(200);
  const second = await unchanged.json();
  const handover = (payload: unknown) => ctx.request("POST", "/api/v1/agents/me/artifacts", payload, key);
  const thirdBody = "Storm runoff increased by 12%.";
  const hand = { title: "Finished findings", body: thirdBody, workProductId: work.id, baseRevisionId: second.bodyRevisionId, operationId: newId() };
  expect((await handover(hand)).status).toBe(409);
  const final = { ...hand, directionAccounts: [{ ...account, passages: [thirdBody] }] };
  const artifact = await handover(final);
  expect(artifact.status, await artifact.clone().text()).toBe(201);
  expect((await (await handover(final)).json()).id).toBe((await artifact.json()).id);
  const read = await (await ctx.request("GET", base + "?workProductId=" + work.id, undefined, key)).json();
  expect(read.deliverable.revisions[0].directionAccounts).toEqual(final.directionAccounts);
  expect(read.ownerDecisions).toContainEqual(expect.objectContaining({ id: baselineId, scope: "direction" }));
  // Simulate a legacy writer that committed after a direction was approved without recording its account.
  const release = () => ctx.request("POST", `/api/v1/companies/${companyId}/work-products/${work.id}/move`, { stageKey: "complete" });
  await ctx.db.update(documentRevisions).set({ directionAccounts: null }).where(eq(documentRevisions.id, read.bodyRevisionId));
  expect((await release()).status).toBe(409);
  const repair = await write({ baseRevisionId: read.bodyRevisionId, operationId: newId(), body: thirdBody,
    note: "Account for the existing runoff passage.", directionAccounts: final.directionAccounts });
  expect(repair.status, await repair.clone().text()).toBe(200);
  const released = await release();
  expect(released.status, await released.clone().text()).toBe(200);
});
