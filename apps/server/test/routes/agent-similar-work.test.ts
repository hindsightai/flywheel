import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createAgentMcpServer } from "@hindsightai/agent-mcp";
import { businessFunctions } from "@hindsightai/db";
import { eq } from "drizzle-orm";
import { setUpArticleStages } from "../support/article-stages";
import { boundAgent, startRun } from "../support/fixtures";

const t = setUpArticleStages();

it("keeps a custom team's search off until the Boss configures its installed work type", async () => {
  await t.ctx.db.update(businessFunctions).set({ leadAgentId: t.writer.id }).where(eq(businessFunctions.id, t.functionId));
  const stages = await t.articleStages();
  const {
    openedTask,
    workProduct: { id: workId },
  } = await t.anArticle();
  const run = await startRun(t.ctx, t.companyId, t.writer.id, openedTask!.id);
  const headers = boundAgent((t.writer as { apiKey?: { token: string } }).apiKey!.token, run.id);
  const path = "/api/v1/agents/me/similar-work";
  const search = await t.ctx.request("POST", path, { description: "keeping perishable food cold in transit" }, headers);
  expect(search.status).toBe(200);
  expect((await search.json()).matches).toEqual([]);
  const settings = `/api/v1/companies/${t.companyId}/business-functions/${t.functionId}/work-memory/${t.articleTypeId}`;
  const before = await t.ctx.request("GET", settings);
  expect(before.status).toBe(200);
  expect((await before.json()).policy.mode).toBe("disabled");
  const policy = {
    mode: "all",
    captureStopped: true,
    terminals: [{ stageId: stages.get("published"), outcome: "published", evidence: "approved_summary" }],
  };
  expect((await t.ctx.request("PUT", settings, policy, headers)).status).toBe(403);
  expect((await t.ctx.request("PUT", settings, policy)).status).toBe(200);
  expect((await (await t.ctx.request("GET", settings)).json()).policy).toMatchObject(policy);
  expect(
    (
      await t.ctx.request("PATCH", `/api/v1/companies/${t.companyId}/agents/${t.writer.id}/trust`, {
        preset: "low_trust_review",
        boundary: { allowedToolClasses: [], projectIds: [], taskIds: [openedTask!.id] },
      })
    ).status,
  ).toBe(200);
  expect(
    (await t.ctx.request("POST", path + "/" + workId + "/source", { text: "Reviewed text", expectedRevisionId: null }, headers)).status,
  ).toBe(403);
});

it("finds a resolved synthetic ticket through the assigned lead's MCP tools and opens its original", async () => {
  await t.ctx.db.update(businessFunctions).set({ leadAgentId: t.writer.id }).where(eq(businessFunctions.id, t.functionId));
  await t.articleStages();
  const openedTask = await t.ctx.services.tasks.create(
    t.companyId,
    {
      title: "Review resolved work",
      description: "",
      status: "in_progress",
      priority: 0,
      assignee: { kind: "agent", id: t.writer.id },
      parentTaskId: null,
      projectId: null,
      dueDate: null,
      businessFunctionId: t.functionId,
    },
    t.by(),
  );
  const ids = await t.stagesFor(
    t.ticketTypeId,
    "ticket-flow",
    [{ key: "open" }, { key: "resolved", isTerminal: true }],
    [["open", "resolved"]],
  );
  const settings = `/api/v1/companies/${t.companyId}/business-functions/${t.functionId}/work-memory/${t.ticketTypeId}`;
  const enabled = await t.ctx.request("PUT", settings, {
    mode: "all",
    terminals: [{ stageId: ids.get("resolved"), outcome: "resolved", evidence: "approved_summary" }],
  });
  expect(enabled.status).toBe(200);
  const ticket = await t.ctx.services.workProducts.create(
    t.companyId,
    { typeId: t.ticketTypeId, functionId: t.functionId, title: "Resetting a reader after replacing its battery", fields: {} },
    t.by(),
  );
  await t.moveTo(ticket.id, "resolved");
  const run = await startRun(t.ctx, t.companyId, t.writer.id, openedTask!.id);
  const apiKey = (t.writer as { apiKey?: { token: string } }).apiKey!.token;
  const server = createAgentMcpServer(
    { apiUrl: "http://flywheel.test", apiKey, companyId: t.companyId, agentId: t.writer.id, runId: run.id, taskId: openedTask!.id },
    async (input, init) => t.ctx.app.request(String(input), init),
  );
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "work-memory-test", version: "1" });
  await server.connect(b);
  await client.connect(a);
  const call = async (name: string, args: Record<string, unknown>) => {
    const reply = await client.callTool({ name: "flywheel_" + name, arguments: args });
    const data = JSON.parse((reply.content as { text: string }[])[0]!.text);
    expect(reply.isError, JSON.stringify(data)).not.toBe(true);
    return data;
  };
  try {
    const summary = {
      problem: "The reader stopped pairing.",
      details: "The battery had just been replaced.",
      observedOutcome: "A pairing reset restored the reader.",
    };
    const source = await call("write_work_memory_source", {
      workProductId: ticket.id,
      text: Object.values(summary).join("\n"),
      expectedRevisionId: null,
    });
    const context = await call("get_work_memory_context", { workProductId: ticket.id });
    await call("record_work_summary", {
      workProductId: ticket.id,
      ...summary,
      sourceRevisionId: source.revisionId,
      expectedRevision: context.revision,
    });
    expect(await t.ctx.services.workMemoryDelivery.deliverPending()).toBe(1);
    const result = await call("find_similar_work", { description: "pairing reader battery", workType: "ticket" });
    expect(result.matches).toEqual([expect.objectContaining({ workProductId: ticket.id, outcome: "resolved" })]);
    const opened = await call("read_similar_work", { workProductId: ticket.id });
    expect(opened.sourceRevisionId).toBe(source.revisionId);
  } finally {
    await client.close();
    await server.close();
  }
});
