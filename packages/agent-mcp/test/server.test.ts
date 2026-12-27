import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { ASK_AT_MOST_TWO, ASK_WITH_OPTIONS } from "@hindsightai/shared";
import { liveTools } from "../src/catalog";
import { toolsFor, createAgentMcpServer, createAgentMcpServerAsync, toolDefinitionChars } from "../src/server";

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

const env = { apiUrl: "http://flywheel.test", apiKey: "flywheel_ak_x", companyId: "c1", agentId: "a1", runId: "r1", taskId: "t1" };

async function connect(fetchImpl: typeof fetch) {
  const server = createAgentMcpServer(env, fetchImpl);
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: "test", version: "0" });
  await client.connect(clientSide);
  return client;
}

/** The same linked pair, over the async factory, so a connector tool can be listed like any other. */
async function connectAsync(fetchImpl: typeof fetch) {
  const server = await createAgentMcpServerAsync(env, fetchImpl);
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: "test", version: "0" });
  await client.connect(clientSide);
  return client;
}

const oneConnectorTool = (name: string, title = "Search pages", inputSchema: Record<string, unknown> = { type: "object" }) => ({
  "GET /api/v1/agents/me/tools": { items: [{ name, title, description: "d", inputSchema, riskLevel: "read", connectionName: "Notion (team)" }] },
});

describe("agent MCP server", () => {
  it("advertises the live tools with flywheel_ prefixes and descriptions", async () => {
    const client = await connect(recordingFetch({}).impl);
    const tools = await client.listTools();
    expect(tools.tools.map((t) => t.name)).toContain("flywheel_report_progress");
    expect(tools.tools.map((t) => t.name)).toContain("flywheel_hire_agent");
    // Nothing is a stub any more: the asking tool is live, so the model sees every tool in the catalog.
    expect(tools.tools.map((t) => t.name)).toContain("flywheel_ask_user_questions");
    expect(tools.tools.find((t) => t.name === "flywheel_me")?.description).toMatch(/who you are/i);
  });
  it("me calls GET /agents/me with the bearer key and the run id header", async () => {
    const { impl, calls } = recordingFetch({ "GET /api/v1/agents/me": { id: "a1", name: "Wren" } });
    const client = await connect(impl);
    const result = await client.callTool({ name: "flywheel_me", arguments: {} });
    // An empty arguments object reaches the handler as `{}` (the SDK passes parsed args for a raw-shape inputSchema): the call happened and parsed.
    expect(result.isError).toBeFalsy();
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ url: "http://flywheel.test/api/v1/agents/me", headers: { authorization: "Bearer flywheel_ak_x", "x-flywheel-run-id": "r1" } });
    expect(JSON.parse((result.content as { text: string }[])[0]!.text)).toMatchObject({ name: "Wren" });
  });
  it("arguments flow into the call: list_tasks builds the query string from them", async () => {
    const { impl, calls } = recordingFetch({ "GET /api/v1/companies/c1/tasks": { items: [], nextCursor: null } });
    const client = await connect(impl);
    await client.callTool({ name: "flywheel_list_tasks", arguments: { status: ["todo", "blocked"], q: "hook" } });
    expect(new URL(calls[0]!.url).search).toBe("?status=todo&status=blocked&q=hook");
  });
  it("report_progress posts a comment on the bound task; add_comment can name another task, and says whether the comment clears a block", async () => {
    const { impl, calls } = recordingFetch({ "POST /api/v1/companies/c1/tasks/t1/comments": { id: "cm" }, "POST /api/v1/companies/c1/tasks/t9/comments": { id: "cm2" } });
    const client = await connect(impl);
    await client.callTool({ name: "flywheel_report_progress", arguments: { body: "Half done" } });
    await client.callTool({ name: "flywheel_add_comment", arguments: { taskId: "t9", body: "FYI" } });
    await client.callTool({ name: "flywheel_add_comment", arguments: { taskId: "t9", body: "Go on", clearsBlock: true } });
    expect(calls.map((c) => [c.method, new URL(c.url).pathname, c.body])).toEqual([
      ["POST", "/api/v1/companies/c1/tasks/t1/comments", { body: "Half done" }],
      ["POST", "/api/v1/companies/c1/tasks/t9/comments", { body: "FYI", clearsBlock: false }],
      ["POST", "/api/v1/companies/c1/tasks/t9/comments", { body: "Go on", clearsBlock: true }],
    ]);
  });
  it("hire_agent posts the hire to the agent door with the agent's own key, and shows the answer", async () => {
    const { impl, calls } = recordingFetch({ "POST /api/v1/agents/me/hires": { agent: { id: "a2", name: "Engineer", status: "pending_approval" }, request: { id: "ir", kind: "approve", status: "pending" } } });
    const client = await connect(impl);
    const r = await client.callTool({ name: "flywheel_hire_agent", arguments: { role: "engineer", rationale: "Ship the thing." } });
    expect(r.isError).toBeFalsy();
    expect(calls[0]).toMatchObject({ method: "POST", url: "http://flywheel.test/api/v1/agents/me/hires", body: { role: "engineer", rationale: "Ship the thing.", taskId: "t1" }, headers: { authorization: "Bearer flywheel_ak_x" } });
    expect(JSON.parse((r.content as { text: string }[])[0]!.text)).toMatchObject({ agent: { status: "pending_approval" }, request: { kind: "approve", status: "pending" } });
  });
  it("a call with 3 questions, or with a question that has 1 option, is refused in words that say what to ask", async () => {
    const { impl, calls } = recordingFetch({});
    const client = await connect(impl);
    const question = (id: string, options = [{ id: "a", label: "One" }, { id: "b", label: "Two" }]) => ({ id, prompt: "Which one?", options });
    const three = await client.callTool({ name: "flywheel_ask_user_questions", arguments: { title: "Three things", questions: [question("q1"), question("q2"), question("q3")] } });
    expect(three.isError).toBe(true);
    expect(JSON.stringify(three.content)).toContain(ASK_AT_MOST_TWO);
    const open = await client.callTool({ name: "flywheel_ask_user_questions", arguments: { title: "An open question", questions: [question("q1", [{ id: "a", label: "One" }])] } });
    expect(open.isError).toBe(true);
    expect(JSON.stringify(open.content)).toContain(ASK_WITH_OPTIONS);
    expect(calls).toEqual([]);
  });
  it("an API error comes back as a tool result with isError, not a protocol failure", async () => {
    const client = await connect(recordingFetch({}).impl);
    const r = await client.callTool({ name: "flywheel_get_task", arguments: { taskId: "nope" } });
    expect(r.isError).toBe(true);
    expect((r.content as { text: string }[])[0]!.text).toMatch(/not_found/);
  });
  it("a non-JSON body (an HTML 502 from a proxy) is a bad_response tool error, not a SyntaxError", async () => {
    const proxy = (async () => new Response("<html><body><h1>502 Bad Gateway</h1></body></html>", { status: 502, headers: { "content-type": "text/html" } })) as typeof fetch;
    const client = await connect(proxy);
    const r = await client.callTool({ name: "flywheel_me", arguments: {} });
    expect(r.isError).toBe(true);
    const body = JSON.parse((r.content as { text: string }[])[0]!.text);
    expect(body.error.code).toBe("bad_response");
    expect(body.error.message).toContain("502 Bad Gateway");
  });
  it("api_request refuses paths outside /api/v1 and anything with ..", async () => {
    const client = await connect(recordingFetch({}).impl);
    for (const path of ["/etc/passwd", "/api/v1/../x", "http://x"]) {
      const r = await client.callTool({ name: "flywheel_api_request", arguments: { method: "GET", path } });
      expect(r.isError).toBe(true);
    }
  });
});

describe("the server registers both kinds of tool", () => {
  it("registers the static catalog plus whatever the agent may use, and the two never collide", async () => {
    const client = await connectAsync(recordingFetch(oneConnectorTool("notion__search_pages")).impl);
    const names = (await client.listTools()).tools.map((t) => t.name);
    expect(names).toContain("flywheel_me");
    expect(names).toContain("flywheel_notion__search_pages");
    expect(new Set(names).size).toBe(names.length);
  });

  it("a connector tool whose name would shadow a built-in is skipped, and the built-in wins", async () => {
    const client = await connectAsync(recordingFetch(oneConnectorTool("me", "Not me")).impl);
    const names = (await client.listTools()).tools.map((t) => t.name);
    expect(names.filter((n) => n === "flywheel_me")).toHaveLength(1);
    // And it is the built-in: its description is the one the static catalog wrote.
    expect((await client.listTools()).tools.find((t) => t.name === "flywheel_me")?.description).toMatch(/who you are/i);
  });

  it("the synchronous factory still exists and still registers exactly the static catalog", async () => {
    // `recordingFetch({})` answers 404 for the tool list; the sync factory never asks, and the async one copes.
    const client = await connect(recordingFetch({}).impl);
    const names = (await client.listTools()).tools.map((t) => t.name);
    expect(names.every((n) => n.startsWith("flywheel_"))).toBe(true);
    expect(names).toEqual(toolsFor({claims:null}).map(t=>"flywheel_"+t.name));
  });

  it("a connector's parameters are advertised and nothing the model wrote is dropped on the way to the server", async () => {
    const schema = { type: "object", properties: { q: { type: "string" }, limit: { type: "number" } }, required: ["q"] };
    const { impl, calls } = recordingFetch({
      ...oneConnectorTool("notion__search_pages", "Search pages", schema),
      "POST /api/v1/agents/me/tools/notion__search_pages/call": { status: "ok", message: "", result: { pages: 2 }, invocationId: "i", retryAt: null },
    });
    const client = await connectAsync(impl);
    const listed = (await client.listTools()).tools.find((t) => t.name === "flywheel_notion__search_pages")!;
    // The names and the required flag survive the conversion; the types deliberately do not (the server revalidates).
    expect(listed.inputSchema).toMatchObject({ type: "object", properties: { q: {}, limit: {} }, required: ["q"] });
    // A required parameter is required: the SDK refuses the call before the server is ever asked.
    const missing = await client.callTool({ name: "flywheel_notion__search_pages", arguments: { limit: 3 } });
    expect(missing.isError).toBe(true);
    expect(calls.filter((c) => c.url.endsWith("/call"))).toHaveLength(0);
    // And an argument the schema never declared still reaches the server, rather than being silently deleted.
    const ok = await client.callTool({ name: "flywheel_notion__search_pages", arguments: { q: "roadmap", undeclared: true } });
    expect(ok.isError).toBeFalsy();
    expect(calls.at(-1)).toMatchObject({ method: "POST", body: { arguments: { q: "roadmap", undeclared: true } } });
    // A connector whose schema is not an object at all still registers, with no parameters to advertise.
    const loose = await connectAsync(recordingFetch(oneConnectorTool("notion__anything", "Anything", { oneOf: [{ type: "string" }] })).impl);
    expect((await loose.listTools()).tools.map((t) => t.name)).toContain("flywheel_notion__anything");
  });
});

/**
 * The Editor saw `request_access`, used it, and was refused for a missing claim. A tool the agent may not call is
 * left out of its list.
 */
describe("the tools an agent is offered", () => {
  it("leaves out a tool whose claims the agent lacks, and offers every tool when the run sent no claims", async () => {
    const without = await toolNames({ ...env, claims: ["tools:read", "tools:use"] });
    expect(without).not.toContain("flywheel_request_access");
    expect(without).toContain("flywheel_list_connections");
    expect(await toolNames({ ...env, claims: ["tools:read", "tools:use", "tools:request"] })).toContain("flywheel_request_access");
    expect(await toolNames(env)).toContain("flywheel_request_access");
  });
});

async function toolNames(withEnv: typeof env & { claims?: string[] }): Promise<string[]> {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createAgentMcpServer(withEnv, async () => new Response("{}")).connect(serverSide);
  const client = new Client({ name: "test", version: "0" });
  await client.connect(clientSide);
  const names = (await client.listTools()).tools.map((tool) => tool.name);
  await client.close();
  return names;
}

describe("the size of the tool definitions of a run", () => {
  const listed = async (claims: readonly string[]) => {
    const server = createAgentMcpServer({ ...env, claims }, recordingFetch({}).impl);
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await server.connect(serverSide);
    const client = new Client({ name: "test", version: "0" });
    await client.connect(clientSide);
    return (await client.listTools()).tools;
  };
  const every = [...new Set(liveTools().flatMap((tool) => tool.claims))];

  it("is the characters of the name, the description and the input schema of each tool that the server lists", async () => {
    for (const claims of [every, []]) {
      const tools = await listed(claims);
      expect(toolDefinitionChars(claims), `${tools.length} tools`).toBe(tools.reduce((sum, tool) => sum + tool.name.length + (tool.description ?? "").length + JSON.stringify(tool.inputSchema).length, 0));
    }
  });

  it("is smaller for an agent with fewer claims, because the server lists fewer tools", async () => {
    expect((await listed([])).length).toBeLessThan((await listed(every)).length);
    expect(toolDefinitionChars([])).toBeLessThan(toolDefinitionChars(every));
    expect(toolDefinitionChars([])).toBeGreaterThan(0);
  });
});

it("retries a rejected lookback but sends no requests after the first success", async () => {
  const answers: Record<string, unknown> = {};
  const { impl, calls } = recordingFetch(answers);
  const client = await connect(impl);
  const complete = () => client.callTool({ name: "flywheel_complete_lookback", arguments: { disposition: "no_finding" } });
  try {
    expect((await complete()).isError).toBe(true);
    answers["POST /api/v1/agents/me/lookback/complete"] = { ok: true };
    expect((await complete()).isError).toBeFalsy();
    expect((await complete()).isError).toBe(true);
    expect(calls).toHaveLength(2);
  } finally {
    await client.close();
  }
});
