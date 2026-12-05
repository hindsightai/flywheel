import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createAgentMcpServer } from "@hindsight-os/agent-mcp";
import { businessFunctions, newId, requestThreads, tasks, teams, workProductLookbacks } from "@hindsight-os/db";
import { eq } from "drizzle-orm";
import { dispatchPendingLookbacks } from "../../src/services/work-product-lookbacks";
import { setUpArticleStages } from "../support/article-stages";
import { boundAgent, createTask, startRun } from "../support/fixtures";

const t = setUpArticleStages();

async function review(title: string, observation?: string) {
  const [fn] = await t.ctx.db.update(businessFunctions).set({ leadAgentId: t.writer.id, lookbacksEnabled: true })
    .where(eq(businessFunctions.id, t.functionId)).returning();
  const stages = await t.articleStages();
  const { workProduct, openedTask } = await t.anArticle(title);
  if (observation) await t.ctx.services.tasks.addComment(t.companyId, openedTask!.id, { body: observation }, t.by());
  await t.ctx.db.transaction(tx => t.ctx.services.stageMoves.stopWithin(tx, {
    companyId: t.companyId, workProductId: workProduct.id, reason: "Screening stopped work",
    by: t.by(), taskId: null,
  }));
  await dispatchPendingLookbacks(t.ctx.db, t.ctx.services.tasks, t.ctx.services.skills);
  const [receipt] = await t.ctx.db.select().from(workProductLookbacks).where(eq(workProductLookbacks.workProductId, workProduct.id));
  const taskId = receipt!.leadTaskId!;
  const run = await startRun(t.ctx, t.companyId, t.writer.id, taskId);
  const agent = t.writer as { id: string; apiKey: { token: string } };
  const headers = boundAgent(agent.apiKey.token, run.id);
  const server = createAgentMcpServer({
    apiUrl: "http://hos.test", apiKey: agent.apiKey.token, companyId: t.companyId, agentId: agent.id, runId: run.id, taskId,
  }, async (input, init) => t.ctx.app.request(String(input), init));
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: "lookback-test", version: "1" });
  await client.connect(clientSide);
  const [team] = await t.ctx.db.select().from(teams).where(eq(teams.id, fn!.teamId));
  return { client, headers, workProduct, openedTask, stages, taskId, team: team! };
}

it("requires all selected stages and keeps the function and team scope when the lead widens the search", async () => {
  const { client, stages, team, headers } = await review("Conflicting approvals");
  try {
    const leadSkills = await t.ctx.services.skills.forAgent(t.companyId, t.writer.id);
    expect(leadSkills.map(skill => skill.slug)).toEqual(expect.arrayContaining(["reviewing-a-completed-work-product", "changing-how-the-team-works"]));
    const script = stages.get("draft")!, build = stages.get("review")!;
    const scope = ["kind:lookback", `team:${team.id}`, `business_function:${t.functionId}`];
    const documents = [
      { documentId: "both", tags: [...scope, `stage:${script}`, `stage:${build}`] },
      { documentId: "script", tags: [...scope, `stage:${script}`] },
      { documentId: "whole", tags: scope },
      { documentId: "other-function", tags: ["kind:lookback", scope[1]!, `business_function:${newId()}`] },
      { documentId: "other-team", tags: ["kind:lookback", `team:${newId()}`, scope[2]!] },
      { documentId: "other-kind", tags: ["kind:archive", ...scope.slice(1)] },
    ];
    for (const document of documents) await t.ctx.hindsight.retainDocument({
      ...document, bankId: team.hindsightBankId!, timestamp: new Date().toISOString(), metadata: {}, content: document.documentId,
    });
    async function reflect(stageIds: string[]) {
      const answer = await client.callTool({ name: "hos_reflect_on_lookbacks", arguments: { question: "Which revision did the Producer choose?", stageIds } });
      const blocks = answer.content as Array<{ text: string }>;
      return { isError: !!answer.isError, body: JSON.parse(blocks[0]!.text) };
    }
    expect((await reflect([script, build])).body.references).toEqual([{ documentId: "both", text: "both" }]);
    expect((await reflect([])).body.references.map((ref: { documentId: string }) => ref.documentId).sort()).toEqual(["both", "script", "whole"]);
    const before = t.ctx.hindsight.calls.length;
    expect((await reflect([newId()])).isError).toBe(true);
    expect(t.ctx.hindsight.calls).toHaveLength(before);
    const invalid = await t.ctx.request("POST", "/api/v1/agents/me/lookback/reflect", { question: "Why?", stageIds: [], bankId: "elsewhere" }, headers);
    expect(invalid.status).toBe(400);
  } finally {
    await client.close();
  }
});

it("closes a clean screening locally when memory is unavailable, without sending a boss message", async () => {
  const { client, headers, taskId } = await review("Stock exchange fact sheet", "The sources supported three of the six required steps. The team stopped before drafting.");
  try {
    const bypass = await t.ctx.request("PATCH", `/api/v1/companies/${t.companyId}/tasks/${taskId}`, { status: "done", resolution: "Reviewed" }, headers);
    expect(bypass.status).toBe(409);
    expect(await bypass.text()).toContain("complete_lookback");
    t.ctx.hindsight.setUnreachable("offline");
    const result = await client.callTool({ name: "hos_complete_lookback", arguments: { disposition: "no_finding" } });
    expect(result.isError).toBeFalsy();
    const [receipt] = await t.ctx.db.select().from(workProductLookbacks);
    expect(receipt).toMatchObject({ disposition: "no_finding", retentionStatus: "none" });
    expect((await t.ctx.db.select().from(tasks).where(eq(tasks.id, taskId)))[0]?.status).toBe("done");
    expect(await t.ctx.db.select().from(requestThreads)).toEqual([]);
    expect(t.ctx.hindsight.calls.filter(c => c.operation === "retainDocument" || c.operation === "reflect")).toEqual([]);
  } finally {
    await client.close();
  }
});

it("accepts a source-backed finding only from the lead's assigned lookback", async () => {
  const { client, headers, stages, taskId, openedTask } = await review("Shipping container render", "Two Editor runs used the same folder and corrupted the file. Engineering owns the concurrency follow-up.");
  try {
    const reason = "Two runs rendered in the same folder. Engineering owns the follow-up to prevent concurrent builds.";
    const finding = { report: reason, sourceRefs: [`task:${openedTask!.id}`], stageIds: [stages.get("draft")!] };
    const ordinary = await createTask(t.ctx, t.companyId, { title: "Different task", assignee: { kind: "agent", id: t.editor.id } });
    const otherRun = await startRun(t.ctx, t.companyId, t.editor.id, ordinary.id);
    const editor = t.editor as { id: string; apiKey: { token: string } };
    const wrong = await t.ctx.request("POST", "/api/v1/agents/me/lookback/complete", { disposition: "finding", findings: [finding] }, boundAgent(editor.apiKey.token, otherRun.id));
    expect([403, 404]).toContain(wrong.status);
    const invented = await t.ctx.request("POST", "/api/v1/agents/me/lookback/complete", {
      disposition: "finding", findings: [{ ...finding, sourceRefs: [`task:${ordinary.id}`] }],
    }, headers);
    expect(invented.ok).toBe(false);
    const result = await client.callTool({ name: "hos_complete_lookback", arguments: { disposition: "finding", findings: [finding] } });
    expect(result.isError).toBeFalsy();
    const [receipt] = await t.ctx.db.select().from(workProductLookbacks).where(eq(workProductLookbacks.leadTaskId, taskId));
    expect(receipt).toMatchObject({ disposition: "finding", retentionStatus: "pending", findings: [{ sourceRefs: finding.sourceRefs, stageIds: finding.stageIds }] });
    expect(await t.ctx.db.select().from(requestThreads)).toEqual([]);
  } finally {
    await client.close();
  }
});

it("screens pitches without a receipt and opens one lookback for a stopped ninth draft", async () => {
  await t.ctx.db.update(businessFunctions).set({ leadAgentId: t.writer.id, lookbacksEnabled: true }).where(eq(businessFunctions.id, t.functionId));
  const screening = await createTask(t.ctx, t.companyId, { title: "Screen five pitches", businessFunctionId: t.functionId });
  await t.ctx.services.tasks.patch(t.companyId, screening.id, { status: "done", resolution: "Rejected five pitches at screening." }, t.by());
  expect(await t.ctx.db.select().from(workProductLookbacks)).toHaveLength(0);

  await t.articleStages();
  const { workProduct, openedTask } = await t.anArticle("Abandoned draft");
  for (let revision = 1; revision <= 9; revision++) {
    await t.ctx.db.transaction(tx => t.ctx.services.documents.upsertWithin(tx, t.companyId, {
      ownerKind: "task", ownerId: openedTask!.id, title: "Script", key: "script", body: `Script version ${revision}`,
    }, t.by(), { taskId: openedTask!.id }));
  }
  const stopped = await t.ctx.request("POST", `/api/v1/companies/${t.companyId}/work-products/${workProduct.id}/stop`, { reason: "Abandoned script at v9." });
  expect(stopped.status).toBe(200);
  await dispatchPendingLookbacks(t.ctx.db, t.ctx.services.tasks, t.ctx.services.skills);
  const receipts = await t.ctx.db.select().from(workProductLookbacks);
  expect(receipts).toHaveLength(1);
  const [leadTask] = await t.ctx.db.select().from(tasks).where(eq(tasks.id, receipts[0]!.leadTaskId!));
  expect(leadTask!.description).toContain("Script v9");
});
