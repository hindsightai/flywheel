import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { getDefaultEnvironment, StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { fileURLToPath } from "node:url";
import { aGrantedCatalog, bind, createCompany, createTask, hireAgent } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

// The bin end to end: the app listens on a loopback port, `bin/hos-agent-mcp.mjs` is spawned the way the CLI adapters spawn it
// (tsx's register, no build), and what its tools answer lands through the HTTP API as the agent's own writes. No real CLI.
const BIN = fileURLToPath(new URL("../../../../packages/agent-mcp/bin/hos-agent-mcp.mjs", import.meta.url));

let ctx: TestContext;
let served: { url: string; close(): Promise<void> };
let companyId: string;
let writer: { id: string; apiKey: { token: string } };
let task: { id: string };
let runId: string;
beforeAll(async () => {
  ctx = await createTestContext();
  served = await ctx.listen();
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
  writer = await hireAgent(ctx, companyId, { name: "Writer", title: "W", harness: { kind: "fake", config: {} } });
  task = await createTask(ctx, companyId, { title: "Hook", status: "in_progress", assignee: { kind: "agent", id: writer.id } });
  const run = await ctx.runtime.runs.create(null, { companyId, agentId: writer.id, taskId: task.id, wakeId: null, invocationSource: "assigned", harness: "fake" });
  await ctx.runtime.runs.start(run.id);
  runId = run.id;
});
afterAll(async () => {
  await served.close();
  await ctx.close();
});

/** The environment the last child was spawned with. The guard-rail assertion is about what is *not* in it. */
let childEnv: Record<string, string> = {};

async function spawnClient(extraEnv: Record<string, string>) {
  const env = { ...getDefaultEnvironment(), HOS_API_URL: served.url, HOS_API_KEY: writer.apiKey.token, HOS_COMPANY_ID: companyId, HOS_AGENT_ID: writer.id, ...extraEnv };
  childEnv = env;
  const client = new Client({ name: "test", version: "0" });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [BIN], env, stderr: "pipe" }));
  return client;
}

/**
 * `aGrantedCatalog` with the listening URL alongside it. The plan asked for a separate helper that drove the whole
 * create-and-grant sequence over `fetch` rather than `ctx.request`; it is the same app, the same process and the
 * same database either way, and `aConnection` inserts its application and connection rows directly (deliberately —
 * `POST /tool-connections` answers a *draft* connection, which is the opposite of what every caller wants), so an
 * HTTP retelling could not be faithful and would buy nothing. What this test is actually about is the *child*
 * reaching the server over a socket, and that is `HOS_API_URL`, not how the fixture seeded the rows. So: the
 * fixture, plus the url the child is pointed at, plus the credential the server will resolve and the child will
 * never see.
 */
async function aGrantedCatalogOverHttp(toolNames: string[]) {
  // Its own company: the suite's `beforeEach` already holds the "acme" slug, and `aConnection` hires a "Writer".
  const company = (await createCompany(ctx, { name: "Connector Co", slug: "connector-co" })) as { id: string };
  const built = await aGrantedCatalog(ctx, toolNames, { companyId: company.id, include: toolNames[0]!, withRun: true });
  await ctx.services.secrets.put(built.company.id, "NOTION_TOKEN", "notion-secret-value");
  await bind(ctx, built.company.id, { key: "NOTION_TOKEN", targetType: "tool_connection", targetId: built.connection.id, configPath: "headers.Authorization" });
  return { ...built, token: built.agent.apiKey.token, url: served.url };
}
// callTool answers a union (the legacy `toolResult` shape included); every tool here answers text content.
const text = (r: unknown) => (r as { content: { text: string }[] }).content[0]!.text;

describe("the stdio MCP server against a served app", () => {
  it("hos_me answers the bound run and hos_report_progress lands a comment authored by the agent in that run", async () => {
    const client = await spawnClient({ HOS_RUN_ID: runId, HOS_TASK_ID: task.id });
    try {
      const tools = await client.listTools();
      expect(tools.tools.map((t) => t.name)).toEqual(expect.arrayContaining(["hos_me", "hos_report_progress", "hos_block_task", "hos_api_request"]));
      // The asking tool is live too, and needs no claim: it is how an agent stops and waits for the operator.
      expect(tools.tools.map((t) => t.name)).toContain("hos_ask_user_questions");
      const me = await client.callTool({ name: "hos_me", arguments: {} });
      expect(me.isError).toBeFalsy();
      expect(JSON.parse(text(me))).toMatchObject({ id: writer.id, companyId, runId, taskId: task.id });
      const progress = await client.callTool({ name: "hos_report_progress", arguments: { body: "Half done." } });
      expect(progress.isError).toBeFalsy();
      expect(JSON.parse(text(progress))).toMatchObject({ author: { kind: "agent", id: writer.id } });
      // The hiring tool is live and goes through the governance door: the hire waits for the operator, as one approval.
      const hired = await client.callTool({ name: "hos_hire_agent", arguments: { role: "designer", rationale: "Make the brand guide." } });
      expect(hired.isError).toBeFalsy();
      expect(JSON.parse(text(hired))).toMatchObject({
        agent: { role: "designer", status: "pending_approval", hiredByAgentId: writer.id },
        approval: { kind: "hire_agent", status: "pending" },
      });
      expect(text(hired)).not.toContain("hos_");
      const asked = await client.callTool({ name: "hos_ask_user_questions", arguments: { title: "Which name?", questions: [{ id: "q1", prompt: "Which name?", options: [{ id: "a", label: "Northstar" }] }] } });
      expect(asked.isError).toBeFalsy();
      expect(JSON.parse(text(asked))).toMatchObject({ kind: "questions", status: "pending", taskId: task.id, requestedByAgentId: writer.id, sourceRunId: runId });
    } finally {
      await client.close();
    }
    const thread = await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}/thread`)).json();

    const comments = thread.items.filter((i: { type: string }) => i.type === "comment");
    expect(comments).toHaveLength(1);
    expect(comments[0].comment).toMatchObject({ body: "Half done.", author: { kind: "agent", id: writer.id } });
    expect((await ctx.runtime.runs.get(companyId, runId)).status).toBe("running");
    // The question is a card in the thread, and the task shows the oldest cause the operator still owes — the hire it
    // asked about first, not the question it asked second; one task, one sentence.
    expect(thread.items.filter((i: { type: string }) => i.type === "interaction")).toMatchObject([{ interaction: { title: "Which name?", status: "pending" } }]);
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}`)).json()).blockedReason).toMatchObject({ code: "approval_pending", params: { title: "Hire Designer", agent: "Writer" } });
    // The hire is parked for the operator, and the one record of it is the approval the inbox shows.
    const agents = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/agents`)).json()).items;
    expect(agents.filter((a: { status: string }) => a.status === "pending_approval")).toMatchObject([{ name: "Designer", hiredByAgentId: writer.id }]);
    const approvals = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/approvals`)).json()).items;
    expect(approvals).toMatchObject([{ kind: "hire_agent", status: "pending", title: "Hire Designer", requestedBy: { kind: "agent", id: writer.id } }]);
  }, 30_000);

  it("a connector tool is listed and callable from the stdio server with nothing but the run's own key", async () => {
    // The whole guard rail in one assertion: the child was given HOS_API_KEY and no connector credential, and the
    // call still worked, because the call happened in the server.
    const built = await aGrantedCatalogOverHttp(["search_pages"]);
    ctx.fakeMcp.answer("search_pages", { content: [{ type: "text", text: "two pages" }] });
    const client = await spawnClient({
      HOS_API_KEY: built.token,
      HOS_COMPANY_ID: built.company.id,
      HOS_AGENT_ID: built.agent.id,
      HOS_RUN_ID: built.run!.id,
      HOS_TASK_ID: built.task!.id,
    });
    try {
      const tools = await client.listTools();
      expect(tools.tools.map((t) => t.name)).toContain("hos_notion__search_pages");
      const result = await client.callTool({ name: "hos_notion__search_pages", arguments: { q: "roadmap" } });
      expect(result.isError).toBeFalsy();
      expect(JSON.stringify(result)).toContain("two pages");
    } finally {
      await client.close();
    }
    // The server resolved the credential and called upstream with it; the child's environment never held it.
    expect(ctx.fakeMcp.calls.at(-1)).toMatchObject({ name: "search_pages", args: { q: "roadmap" }, credentials: { "headers.Authorization": "notion-secret-value" } });
    expect(Object.keys(childEnv)).not.toContain("NOTION_TOKEN");
    expect(JSON.stringify(childEnv)).not.toContain("notion-secret-value");
  }, 30_000);

  /**
   * P4.1: the five verbs against a real pipeline.
   *
   * Triage leads to Working and Working leads to Done, and nothing else is drawn. So the move to Working is
   * allowed, the move from Triage straight to Done is refused, and the refusal names both stages. The claim,
   * the block and the close land as the agent's own writes, which is what the case page then reads.
   */
  it("an agent claims a case, reads it, moves it along a drawn edge, is refused an undrawn one, blocks it and resolves it", async () => {
    const base = `/api/v1/companies/${companyId}`;
    const made = await (await ctx.request("POST", `${base}/pipelines`, {
      key: "support",
      name: "Support",
      stages: [
        { key: "triage", name: "Triage", position: 0 },
        { key: "working", name: "Working", position: 1 },
        { key: "done", name: "Done", position: 2, isTerminal: true },
      ],
    })).json();
    const stage = (key: string) => made.stages.find((entry: { key: string }) => entry.key === key).id;
    await ctx.request("PUT", `${base}/pipelines/${made.id}/transitions`, {
      transitions: [
        { fromStageId: stage("triage"), toStageId: stage("working") },
        { fromStageId: stage("working"), toStageId: stage("done") },
      ],
    });
    const filed = await (await ctx.request("POST", `${base}/pipelines/${made.id}/cases`, { title: "The printer is on fire" })).json();

    const client = await spawnClient({ HOS_RUN_ID: runId, HOS_TASK_ID: task.id });
    try {
      const tools = (await client.listTools()).tools.map((t) => t.name);
      expect(tools).toEqual(expect.arrayContaining(["hos_read_case_context", "hos_claim_case", "hos_move_case", "hos_block_case", "hos_resolve_case"]));

      const claimed = await client.callTool({ name: "hos_claim_case", arguments: { caseId: filed.id } });
      expect(claimed.isError).toBeFalsy();
      expect(JSON.parse(text(claimed))).toMatchObject({ id: filed.id, claimedByAgentId: writer.id });

      // A second claim is refused: the case is already held.
      const again = await client.callTool({ name: "hos_claim_case", arguments: { caseId: filed.id } });
      expect(again.isError).toBe(true);
      expect(text(again)).toContain("already on that case");

      const read = await client.callTool({ name: "hos_read_case_context", arguments: { caseId: filed.id } });
      expect(read.isError).toBeFalsy();
      const pack = JSON.parse(text(read));
      expect(pack.pipeline).toMatchObject({ key: "support", stageName: "Triage", nextStages: ["Working"] });
      expect(pack.events.map((event: { kind: string }) => event.kind)).toContain("claimed");

      // P4.3: the move names the party outside this company, so the queue says who holds the work.
      const moved = await client.callTool({ name: "hos_move_case", arguments: { caseId: filed.id, toStageId: stage("working"), note: "Triaged and reproduced.", waitingOn: "Trellis Foods facilities" } });
      expect(moved.isError).toBeFalsy();
      const after = JSON.parse(text(moved));
      expect(after).toMatchObject({ stageName: "Working", waitingOn: "Trellis Foods facilities" });
      expect(after.waitingSince).not.toBeNull();

      // The edge nobody drew. The sentence names both stages, which is what the model needs to pick again.
      const refused = await client.callTool({ name: "hos_move_case", arguments: { caseId: filed.id, toStageId: stage("triage") } });
      expect(refused.isError).toBe(true);
      expect(JSON.parse(text(refused)).error.message).toBe("Working does not lead to Triage");

      const blocked = await client.callTool({ name: "hos_block_case", arguments: { caseId: filed.id, cause: "waiting on the part", detail: "The replacement fuser arrives on 3 November 2026." } });
      expect(blocked.isError).toBeFalsy();
      expect(JSON.parse(text(blocked)).blockers).toMatchObject([{ cause: "waiting on the part" }]);

      const resolved = await client.callTool({ name: "hos_resolve_case", arguments: { caseId: filed.id, resolution: "Replaced the fuser and printed a test page." } });
      expect(resolved.isError).toBeFalsy();
      // P4.3: the close clears the wait. Finished work waits on nobody.
      expect(JSON.parse(text(resolved))).toMatchObject({ status: "resolved", resolution: "Replaced the fuser and printed a test page.", waitingOn: null, waitingSince: null });
    } finally {
      await client.close();
    }

    // Every write is the agent's own, read back through the timeline the case page shows.
    const events = (await (await ctx.request("GET", `${base}/cases/${filed.id}/events`)).json()).items;
    expect(events.map((event: { kind: string }) => event.kind)).toEqual(["created", "claimed", "transitioned", "blocked", "resolved"]);
    for (const event of events.slice(1)) expect(event.actor).toMatchObject({ kind: "agent", id: writer.id });
  }, 30_000);

  /**
   * Spec section 3: an agent writes the type it was told to write.
   *
   * The battlecards run on 2026-10-30 wrote three cards as documents and published nothing. No tool filed a
   * work item, so Published work stayed empty and the publish stop never asked anybody.
   */
  it("an agent files a deliverable work item and its resolve waits for a person's approval", async () => {
    const base = `/api/v1/companies/${companyId}`;
    const made = await ctx.services.solutions.instantiate(companyId, "watch-competitors", { name: "Battlecards", variables: {} }, { kind: "user", id: ctx.operator.id });
    const types = (await (await ctx.request("GET", `${base}/business-functions/${made.businessFunctionId}`)).json()).deliverableTypes as Array<{ id: string; key: string }>;
    const battlecard = types.find((t) => t.key === "battlecard")!;

    const client = await spawnClient({ HOS_RUN_ID: runId, HOS_TASK_ID: task.id });
    let caseId: string;
    try {
      const filed = await client.callTool({ name: "hos_file_case", arguments: { title: "Mem0 battlecard", businessFunctionId: made.businessFunctionId, deliverableTypeId: battlecard.id, fields: { competitor: "Mem0", "what-changed": "The first card." } } });
      expect(filed.isError).toBeFalsy();
      const item = JSON.parse(text(filed));
      expect(item).toMatchObject({ businessFunctionId: made.businessFunctionId, deliverableTypeId: battlecard.id, status: "open" });
      caseId = item.id;

      // Run three: the Writer named the work item by its identifier. The stop answers, not the surface guard.
      const resolved = await client.callTool({ name: "hos_resolve_case", arguments: { caseId: item.identifier, resolution: "The Mem0 card is ready for sellers." } });
      expect(resolved.isError).toBe(true);
      expect(text(resolved)).not.toContain("operator_only");
      expect(text(resolved)).toContain("waits for a person");
    } finally {
      await client.close();
    }

    // The item stays open until a person approves. The approval is the person's, on the review queue.
    const after = (await (await ctx.request("GET", `${base}/cases/${caseId!}`)).json()) as { status: string };
    expect(after.status).toBe("open");
    const approvals = (await (await ctx.request("GET", `${base}/approvals`)).json()).items as Array<{ status: string; effect: { kind: string; caseId: string } | null }>;
    expect(approvals.filter((a) => a.status === "pending").map((a) => a.effect)).toEqual([{ kind: "publish_deliverable", caseId: caseId! }]);
  }, 30_000);

  it("without a run binding, a read works and a write comes back as an error the model can read, not a protocol failure", async () => {
    const client = await spawnClient({});
    try {
      const me = await client.callTool({ name: "hos_me", arguments: {} });
      expect(JSON.parse(text(me))).toMatchObject({ id: writer.id, runId: null, taskId: null });
      const blocked = await client.callTool({ name: "hos_block_task", arguments: { taskId: task.id, reason: "No brand guide." } });
      expect(blocked.isError).toBe(true);
      expect(JSON.parse(text(blocked)).error.code).toBe("unauthorized");
    } finally {
      await client.close();
    }
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}`)).json()).status).toBe("in_progress");
  }, 30_000);
});
