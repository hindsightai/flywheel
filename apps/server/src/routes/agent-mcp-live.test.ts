import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { getDefaultEnvironment, StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { fileURLToPath } from "node:url";
import { createCompany, createTask, hireAgent } from "../test/fixtures";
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

async function spawnClient(extraEnv: Record<string, string>) {
  const env = { ...getDefaultEnvironment(), HOS_API_URL: served.url, HOS_API_KEY: writer.apiKey.token, HOS_COMPANY_ID: companyId, HOS_AGENT_ID: writer.id, ...extraEnv };
  const client = new Client({ name: "test", version: "0" });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [BIN], env, stderr: "pipe" }));
  return client;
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
