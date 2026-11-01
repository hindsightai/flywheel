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
   * Part 3: an agent works a deliverable as a task.
   *
   * The battlecards run on 2026-10-30 wrote three cards as documents and published nothing. Now the agent files
   * the card with create_task, and done on it is the act the rule holds for the person.
   */
  it("an agent files a deliverable task with create_task, and its done waits for a person's approval", async () => {
    const base = `/api/v1/companies/${companyId}`;
    const made = await ctx.services.solutions.instantiate(companyId, "watch-competitors", { name: "Battlecards", variables: {} }, { kind: "user", id: ctx.operator.id });
    const types = (await (await ctx.request("GET", `${base}/business-functions/${made.businessFunctionId}`)).json()).deliverableTypes as Array<{ id: string; key: string }>;
    const battlecard = types.find((t) => t.key === "battlecard")!;

    const client = await spawnClient({ HOS_RUN_ID: runId, HOS_TASK_ID: task.id });
    let cardId: string;
    try {
      const tools = (await client.listTools()).tools.map((t) => t.name);
      for (const name of tools) expect(name).not.toMatch(/case/);

      const filed = await client.callTool({ name: "hos_create_task", arguments: { title: "Mem0 battlecard", businessFunctionId: made.businessFunctionId, deliverableTypeId: battlecard.id, fields: { competitor: "Mem0", "what-changed": "The first card." } } });
      expect(filed.isError).toBeFalsy();
      const card = JSON.parse(text(filed));
      expect(card).toMatchObject({ businessFunctionId: made.businessFunctionId, deliverableTypeId: battlecard.id, fields: { competitor: "Mem0" } });
      cardId = card.id;

      // The rule of this entry holds every card for the person. The refusal says so in a sentence.
      const done = await client.callTool({ name: "hos_update_task", arguments: { taskId: card.id, status: "done", resolution: "The Mem0 card is ready for sellers." } });
      expect(done.isError).toBe(true);
      expect(text(done)).not.toContain("operator_only");
      expect(text(done)).toContain("waits for a person");
    } finally {
      await client.close();
    }

    // The card stays open until a person approves. The approval's yes sends it out.
    const after = (await (await ctx.request("GET", `${base}/tasks/${cardId!}`)).json()) as { status: string };
    expect(after.status).not.toBe("done");
    const approvals = (await (await ctx.request("GET", `${base}/approvals`)).json()).items as Array<{ status: string; effect: { kind: string; taskId: string } | null }>;
    expect(approvals.filter((a) => a.status === "pending").map((a) => a.effect)).toEqual([{ kind: "send_out", taskId: cardId! }]);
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
