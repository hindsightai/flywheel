import { dynamicTools, toolNameOf } from "../src/dynamic";

const env = { apiUrl: "http://localhost:1", apiKey: "k", companyId: "c", agentId: "a", runId: "r", taskId: null };

describe("the agent's dynamic tools", () => {
  it("asks the server what it may use and names each one under the product prefix", async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            items: [{ name: "notion__search_pages", title: "Search pages", description: "Search the workspace", inputSchema: { type: "object", properties: { q: { type: "string" } } }, riskLevel: "read", connectionName: "Notion (team)" }],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
    );
    const tools = await dynamicTools(env, fetchImpl as unknown as typeof fetch);
    expect(fetchImpl).toHaveBeenCalledWith("http://localhost:1/api/v1/agents/me/tools", expect.objectContaining({ method: "GET" }));
    expect(tools).toHaveLength(1);
    expect(toolNameOf(tools[0]!)).toBe("flywheel_notion__search_pages");
    expect(tools[0]!.description).toContain("Notion (team)");
  });

  it("a tool call posts to the server and nothing else; the credential is never the client's business", async () => {
    const calls: Array<{ url: string; body: unknown }> = [];
    const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
      if (String(url).endsWith("/tools")) {
        return new Response(JSON.stringify({ items: [{ name: "notion__search_pages", title: "t", description: "d", inputSchema: { type: "object" }, riskLevel: "read", connectionName: "N" }] }), { status: 200, headers: { "content-type": "application/json" } });
      }
      calls.push({ url: String(url), body: JSON.parse(String(init.body)) });
      return new Response(JSON.stringify({ status: "ok", message: "", result: { pages: 2 }, invocationId: "i", retryAt: null }), { status: 200, headers: { "content-type": "application/json" } });
    });
    const [tool] = await dynamicTools(env, fetchImpl as unknown as typeof fetch);
    const result = await tool!.call({ q: "roadmap" }, fetchImpl as unknown as typeof fetch);
    expect(calls[0]).toEqual({ url: "http://localhost:1/api/v1/agents/me/tools/notion__search_pages/call", body: { arguments: { q: "roadmap" } } });
    expect(result).toEqual({ pages: 2 });
  });

  it("returns a queued browser start to the agent as a normal tool result", async () => {
    const wait = { status: "waiting", message: "Waiting for a browser.", result: { reason: "browser_capacity", waitId: "w" }, invocationId: "i", retryAt: null };
    const fetchImpl = vi.fn<typeof fetch>(async url => Response.json(String(url).endsWith("/tools")
      ? { items: [{ name: "browser__browser_start", title: "Open a browser", description: "", inputSchema: { type: "object" }, riskLevel: "read", connectionName: "Browser" }] }
      : wait));
    const [tool] = await dynamicTools(env, fetchImpl);
    await expect(tool!.call({}, fetchImpl)).resolves.toEqual(wait);
  });

  it("a refusal comes back as text the model can act on, flagged as an error, never as a thrown protocol fault", async () => {
    const fetchImpl = vi.fn(async (url: string) =>
      String(url).endsWith("/tools")
        ? new Response(JSON.stringify({ items: [{ name: "notion__create_page", title: "t", description: "d", inputSchema: { type: "object" }, riskLevel: "write", connectionName: "N" }] }), { status: 200, headers: { "content-type": "application/json" } })
        : new Response(JSON.stringify({ status: "denied", message: "notion__create_page is not allowed for you. Ask the operator if you need it.", result: null, invocationId: "i", retryAt: null }), { status: 200, headers: { "content-type": "application/json" } }),
    );
    const [tool] = await dynamicTools(env, fetchImpl as unknown as typeof fetch);
    await expect(tool!.call({}, fetchImpl as unknown as typeof fetch)).rejects.toMatchObject({ message: expect.stringContaining("Ask the operator") });
  });

  it("a server that cannot answer leaves the agent with its built-in tools and no error", async () => {
    const fetchImpl = vi.fn(async () => new Response("gateway down", { status: 502 }));
    await expect(dynamicTools(env, fetchImpl as unknown as typeof fetch)).resolves.toEqual([]);
  });
});
