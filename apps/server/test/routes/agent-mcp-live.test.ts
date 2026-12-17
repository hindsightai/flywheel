import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { getDefaultEnvironment, StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { newId } from "@hindsightai/db";
import { fileURLToPath } from "node:url";
import { writeTestDeliverable, aGrantedCatalog, aWrittenNextTask, bind, createCompany, createTask, hireAgent, firstTaskOf } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

// The bin end to end: the app listens on a loopback port, `bin/flywheel-agent-mcp.mjs` is spawned the way the CLI adapters spawn it
// (tsx's register, no build), and what its tools answer lands through the HTTP API as the agent's own writes. No real CLI.
const BIN = fileURLToPath(new URL("../../../../packages/agent-mcp/bin/flywheel-agent-mcp.mjs", import.meta.url));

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
  const env = { ...getDefaultEnvironment(), FLYWHEEL_API_URL: served.url, FLYWHEEL_API_KEY: writer.apiKey.token, FLYWHEEL_COMPANY_ID: companyId, FLYWHEEL_AGENT_ID: writer.id, ...extraEnv };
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
 * reaching the server over a socket, and that is `FLYWHEEL_API_URL`, not how the fixture seeded the rows. So: the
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
  it("flywheel_me answers the bound run and flywheel_report_progress lands a comment authored by the agent in that run", async () => {
    const client = await spawnClient({ FLYWHEEL_RUN_ID: runId, FLYWHEEL_TASK_ID: task.id });
    try {
      const tools = await client.listTools();
      expect(tools.tools.map((t) => t.name)).toEqual(expect.arrayContaining(["flywheel_me", "flywheel_report_progress", "flywheel_block_task", "flywheel_api_request"]));
      // The asking tool is live too, and needs no claim: it is how an agent stops and waits for the operator.
      expect(tools.tools.map((t) => t.name)).toContain("flywheel_ask_user_questions");
      const me = await client.callTool({ name: "flywheel_me", arguments: {} });
      expect(me.isError).toBeFalsy();
      expect(JSON.parse(text(me))).toMatchObject({ id: writer.id, companyId, runId, taskId: task.id });
      const progress = await client.callTool({ name: "flywheel_report_progress", arguments: { body: "Half done." } });
      expect(progress.isError).toBeFalsy();
      expect(JSON.parse(text(progress))).toMatchObject({ author: { kind: "agent", id: writer.id } });
      // The hiring tool is live and goes through the governance door. Task 3.16: with no rule that holds hires, it hires at once.
      const hired = await client.callTool({ name: "flywheel_hire_agent", arguments: { role: "designer", rationale: "Make the brand guide." } });
      expect(hired.isError).toBeFalsy();
      expect(JSON.parse(text(hired))).toMatchObject({ agent: { role: "designer", status: "active", hiredByAgentId: writer.id }, request: null });
      expect(text(hired)).not.toContain("flywheel_");
      const draft = { deliveryKey: newId(), subject: "Choose a brand name", body: "Which name should I use in the brand guide?" };
      const asked = await client.callTool({ name: "flywheel_ask_user_questions", arguments: { draft, title: "Which name?", questions: [{ id: "q1", prompt: "Which name?", options: [{ id: "a", label: "Northstar" }, { id: "b", label: "Polestar" }] }] } });
      expect(asked.isError, text(asked)).toBeFalsy();
      const question = JSON.parse(text(asked));
      expect(question).toMatchObject({ kind: "questions", status: "pending", taskId: task.id, requestedByAgentId: writer.id, sourceRunId: runId, requestThreadId: expect.any(String) });
      const conversation = await ctx.request("GET", `/api/v1/companies/${companyId}/mailbox/conversations/${question.requestThreadId}`);
      expect(conversation.status).toBe(200);
      expect(await conversation.json()).toMatchObject({
        subject: draft.subject, sourceTaskId: task.id, source: { kind: "interaction", id: question.id },
        actions: [{ key: "respond" }], messages: [{ body: draft.body, sender: { kind: "agent", id: writer.id } }],
      });
    } finally {
      await client.close();
    }
    const thread = await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}/thread`)).json();

    const comments = thread.items.filter((i: { type: string }) => i.type === "comment");
    expect(comments).toHaveLength(1);
    expect(comments[0].comment).toMatchObject({ body: "Half done.", author: { kind: "agent", id: writer.id } });
    expect((await ctx.runtime.runs.get(companyId, runId)).status).toBe("running");
    // The question is a card in the thread. The agent did not say that the task cannot go on, so the task does not wait.
    expect(thread.items.filter((i: { type: string }) => i.type === "interaction")).toMatchObject([{ interaction: { title: "Which name?", status: "pending", payload: { blocksTask: false } } }]);
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}`)).json()).blockedReason).toBeNull();
    // No rule holds the hire, so nothing waits on the person for it.
    const agents = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/agents`)).json()).items;
    expect(agents.filter((a: { status: string }) => a.status === "pending_approval")).toEqual([]);
  }, 30_000);

  it("a connector tool is listed and callable from the stdio server with nothing but the run's own key", async () => {
    // The whole guard rail in one assertion: the child was given FLYWHEEL_API_KEY and no connector credential, and the
    // call still worked, because the call happened in the server.
    const built = await aGrantedCatalogOverHttp(["search_pages"]);
    ctx.fakeMcp.answer("search_pages", { content: [{ type: "text", text: "two pages" }] });
    const client = await spawnClient({
      FLYWHEEL_API_KEY: built.token,
      FLYWHEEL_COMPANY_ID: built.company.id,
      FLYWHEEL_AGENT_ID: built.agent.id,
      FLYWHEEL_RUN_ID: built.run!.id,
      FLYWHEEL_TASK_ID: built.task!.id,
    });
    try {
      const tools = await client.listTools();
      expect(tools.tools.map((t) => t.name)).toContain("flywheel_notion__search_pages");
      const result = await client.callTool({ name: "flywheel_notion__search_pages", arguments: { q: "roadmap" } });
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
  it("an agent's done on the last task before Published waits for the boss's approval, and the work product tools replace move_task", async () => {
    const base = `/api/v1/companies/${companyId}`;
    const made = await ctx.services.solutions.instantiate(companyId, "watch-competitors", { name: "Battlecards", variables: {} }, { kind: "user", id: ctx.operator.id });
    const types = (await (await ctx.request("GET", `${base}/business-functions/${made.businessFunctionId}`)).json()).deliverableTypes as Array<{ id: string; key: string }>;
    const battlecard = types.find((t) => t.key === "battlecard")!;
    const by = { kind: "user" as const, id: ctx.operator.id };
    const card = await firstTaskOf(ctx, battlecard.id).then((task) => ctx.db.transaction((tx) => ctx.services.workProducts.createWithin(tx, { companyId, functionId: made.businessFunctionId, typeId: battlecard.id, title: "Mem0 battlecard", fields: { competitor: "Mem0" }, source: "person", by, task, scheduled: null })));
    // A person moves the card to the stage before Published. That stage opens the last task.
    let opened = card.openedTask;
    for (const toStageKey of ["drafted", "review"]) {
      await aWrittenNextTask(ctx, companyId, card.workProduct.id);
      opened = (await ctx.db.transaction((tx) => ctx.services.stageMoves.moveWithin(tx, { companyId, workProductId: card.workProduct.id, toStageKey, by }))).openedTask;
    }
    const cardId = opened!.id;
    await writeTestDeliverable(ctx, companyId, card.workProduct.id);

    const client = await spawnClient({ FLYWHEEL_RUN_ID: runId, FLYWHEEL_TASK_ID: task.id });
    try {
      const tools = (await client.listTools()).tools.map((t) => t.name);
      for (const name of tools) expect(name).not.toMatch(/case/);

      // A task has no type and no stage. The work product tools make and move a work product.
      expect(tools).not.toContain("flywheel_move_task");
      expect(tools).toEqual(expect.arrayContaining(["flywheel_create_work_product", "flywheel_move_work_product", "flywheel_list_work_products", "flywheel_get_work_product"]));

      // The rule of this entry holds every card for the person. The refusal says so in a sentence.
      const done = await client.callTool({ name: "flywheel_update_task", arguments: { taskId: cardId, status: "done", resolution: "The Mem0 card is ready for sellers." } });
      expect(done.isError).toBe(true);
      expect(text(done)).not.toContain("operator_only");
      expect(text(done)).toContain("waits for the boss");
    } finally {
      await client.close();
    }

    // The task stays open until a person approves. The `approve` request's yes sends the card out.
    const after = (await (await ctx.request("GET", `${base}/tasks/${cardId}`)).json()) as { status: string };
    expect(after.status).not.toBe("done");
    const requests = (await (await ctx.request("GET", `${base}/tasks/${cardId}/interactions`)).json()).items as Array<{ kind: string; status: string; payload: { effect?: { kind: string; taskId: string } } }>;
    expect(requests.filter((r) => r.kind === "approve" && r.status === "pending").map((r) => r.payload.effect)).toEqual([{ kind: "send_out", taskId: cardId }]);
  }, 30_000);

  it("without a run binding, a read works and a write comes back as an error the model can read, not a protocol failure", async () => {
    const client = await spawnClient({});
    try {
      const me = await client.callTool({ name: "flywheel_me", arguments: {} });
      expect(JSON.parse(text(me))).toMatchObject({ id: writer.id, runId: null, taskId: null });
      const blocked = await client.callTool({ name: "flywheel_block_task", arguments: { taskId: task.id, reason: "No brand guide." } });
      expect(blocked.isError).toBe(true);
      expect(JSON.parse(text(blocked)).error.code).toBe("unauthorized");
    } finally {
      await client.close();
    }
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}`)).json()).status).toBe("in_progress");
  }, 30_000);
});
