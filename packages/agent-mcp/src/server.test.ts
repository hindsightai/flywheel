import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createAgentMcpServer } from "./server";

function recordingFetch(answers: Record<string, unknown>) {
  const calls: { method: string; url: string; body: unknown; headers: Record<string, string> }[] = [];
  const impl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ method: init?.method ?? "GET", url, body: init?.body ? JSON.parse(String(init.body)) : undefined, headers: Object.fromEntries(new Headers(init?.headers).entries()) });
    const key = `${init?.method ?? "GET"} ${new URL(url).pathname}`;
    const body = answers[key] ?? { error: { code: "not_found", message: `no answer for ${key}`, requestId: "t" } };
    return new Response(JSON.stringify(body), { status: answers[key] ? 200 : 404, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return { impl, calls };
}

const env = { apiUrl: "http://hos.test", apiKey: "hos_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" };

async function connect(fetchImpl: typeof fetch) {
  const server = createAgentMcpServer(env, fetchImpl);
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: "test", version: "0" });
  await client.connect(clientSide);
  return client;
}

describe("agent MCP server", () => {
  it("advertises the live tools with hos_ prefixes and descriptions", async () => {
    const client = await connect(recordingFetch({}).impl);
    const tools = await client.listTools();
    expect(tools.tools.map((t) => t.name)).toContain("hos_report_progress");
    expect(tools.tools.map((t) => t.name)).toContain("hos_hire_agent");
    expect(tools.tools.map((t) => t.name)).not.toContain("hos_ask_user_questions");
    expect(tools.tools.find((t) => t.name === "hos_me")?.description).toMatch(/who you are/i);
  });
  it("me calls GET /agents/me with the bearer key and the run id header", async () => {
    const { impl, calls } = recordingFetch({ "GET /api/v1/agents/me": { id: "a1", name: "Wren" } });
    const client = await connect(impl);
    const result = await client.callTool({ name: "hos_me", arguments: {} });
    // An empty arguments object reaches the handler as `{}` (the SDK passes parsed args for a raw-shape inputSchema): the call happened and parsed.
    expect(result.isError).toBeFalsy();
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ url: "http://hos.test/api/v1/agents/me", headers: { authorization: "Bearer hos_ak_x", "x-hos-run-id": "r1" } });
    expect(JSON.parse((result.content as { text: string }[])[0]!.text)).toMatchObject({ name: "Wren" });
  });
  it("arguments flow into the call: list_tasks builds the query string from them", async () => {
    const { impl, calls } = recordingFetch({ "GET /api/v1/companies/c1/tasks": { items: [], nextCursor: null } });
    const client = await connect(impl);
    await client.callTool({ name: "hos_list_tasks", arguments: { status: ["todo", "blocked"], q: "hook" } });
    expect(new URL(calls[0]!.url).search).toBe("?status=todo&status=blocked&q=hook");
  });
  it("report_progress posts a comment on the bound task; add_comment can name another task", async () => {
    const { impl, calls } = recordingFetch({ "POST /api/v1/companies/c1/tasks/t1/comments": { id: "cm" }, "POST /api/v1/companies/c1/tasks/t9/comments": { id: "cm2" } });
    const client = await connect(impl);
    await client.callTool({ name: "hos_report_progress", arguments: { body: "Half done" } });
    await client.callTool({ name: "hos_add_comment", arguments: { taskId: "t9", body: "FYI" } });
    expect(calls.map((c) => [c.method, new URL(c.url).pathname, c.body])).toEqual([
      ["POST", "/api/v1/companies/c1/tasks/t1/comments", { body: "Half done" }],
      ["POST", "/api/v1/companies/c1/tasks/t9/comments", { body: "FYI" }],
    ]);
  });
  it("hire_agent posts the hire to the agent door, which opens the approval, with the agent's own key", async () => {
    const { impl, calls } = recordingFetch({ "POST /api/v1/agents/me/hires": { agent: { id: "a2", name: "Engineer", status: "pending_approval" }, approval: { id: "ap", kind: "hire_agent", status: "pending" } } });
    const client = await connect(impl);
    const r = await client.callTool({ name: "hos_hire_agent", arguments: { role: "engineer", rationale: "Ship the thing." } });
    expect(r.isError).toBeFalsy();
    expect(calls[0]).toMatchObject({ method: "POST", url: "http://hos.test/api/v1/agents/me/hires", body: { role: "engineer", rationale: "Ship the thing.", taskId: "t1" }, headers: { authorization: "Bearer hos_ak_x" } });
    expect(JSON.parse((r.content as { text: string }[])[0]!.text)).toMatchObject({ agent: { status: "pending_approval" }, approval: { status: "pending" } });
  });
  it("an API error comes back as a tool result with isError, not a protocol failure; a stub says not_available_yet", async () => {
    const client = await connect(recordingFetch({}).impl);
    const r = await client.callTool({ name: "hos_get_task", arguments: { taskId: "nope" } });
    expect(r.isError).toBe(true);
    expect((r.content as { text: string }[])[0]!.text).toMatch(/not_found/);
    const server = createAgentMcpServer(env, recordingFetch({}).impl, { includeStubs: true });
    const [c, s] = InMemoryTransport.createLinkedPair();
    await server.connect(s);
    const client2 = new Client({ name: "t", version: "0" });
    await client2.connect(c);
    const stub = await client2.callTool({ name: "hos_ask_user_questions", arguments: { questions: ["Which first?"] } });
    expect(JSON.parse((stub.content as { text: string }[])[0]!.text)).toEqual({ ok: false, reason: "not_available_yet", availableIn: "P3" });
  });
  it("a non-JSON body (an HTML 502 from a proxy) is a bad_response tool error, not a SyntaxError", async () => {
    const proxy = (async () => new Response("<html><body><h1>502 Bad Gateway</h1></body></html>", { status: 502, headers: { "content-type": "text/html" } })) as typeof fetch;
    const client = await connect(proxy);
    const r = await client.callTool({ name: "hos_me", arguments: {} });
    expect(r.isError).toBe(true);
    const body = JSON.parse((r.content as { text: string }[])[0]!.text);
    expect(body.error.code).toBe("bad_response");
    expect(body.error.message).toContain("502 Bad Gateway");
  });
  it("api_request refuses paths outside /api/v1 and anything with ..", async () => {
    const client = await connect(recordingFetch({}).impl);
    for (const path of ["/etc/passwd", "/api/v1/../x", "http://x"]) {
      const r = await client.callTool({ name: "hos_api_request", arguments: { method: "GET", path } });
      expect(r.isError).toBe(true);
    }
  });
});
