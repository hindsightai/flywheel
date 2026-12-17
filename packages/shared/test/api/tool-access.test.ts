import {
  ToolApplication, ToolApplicationCreate, ToolCatalogEntry, ToolConnection, ToolConnectionCreate,
  ToolInvocationSummary, ToolPolicy, ToolPolicyCreate, ToolPolicyReorder, ToolProfile, ToolProfileEntryCreate,
  AgentToolList, AgentToolCall, ConnectionGrantCreate,
} from "../../src/api/tool-access";

const ID = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f50";
const at = "2026-10-20T00:00:00.000Z";

describe("tool applications and connections", () => {
  it("requires a key and a type on an application and rejects a type it does not know", () => {
    expect(ToolApplicationCreate.parse({ key: "notion", name: "Notion", type: "mcp_http" }).status).toBe("active");
    expect(ToolApplicationCreate.safeParse({ key: "notion", name: "Notion", type: "soap" }).success).toBe(false);
    expect(ToolApplicationCreate.safeParse({ name: "Notion", type: "mcp_http" }).success).toBe(false);
    expect(ToolApplication.parse({ id: ID, companyId: ID, key: "notion", name: "Notion", description: "", type: "mcp_http", status: "active", createdAt: at, updatedAt: at }).key).toBe("notion");
  });

  it("a connection names its transport and its credential keys, never a value", () => {
    const created = ToolConnectionCreate.parse({ applicationId: ID, name: "Notion (team)", transport: "mcp_http", config: { url: "https://mcp.example.com" }, credentialKeys: ["NOTION_TOKEN"] });
    expect(created.authKind).toBe("api_key");
    expect(created.credentialPolicy).toBe("shared");
    expect(Object.keys(ToolConnection.shape)).not.toContain("credentialValue");
    expect(ToolConnectionCreate.safeParse({ applicationId: ID, name: "x", transport: "mcp_http", config: {}, credentialKeys: ["lowercase"] }).success).toBe(false);
    expect(ToolConnectionCreate.safeParse({ applicationId: ID, name: "x", transport: "carrier_pigeon", config: {} }).success).toBe(false);
  });

  it("a catalog entry carries one risk level from the effect scale and the hash its trust rules pin", () => {
    const parsed = ToolCatalogEntry.parse({ id: ID, companyId: ID, connectionId: ID, name: "search_pages", toolName: "search_pages", title: "Search pages", description: "", inputSchema: {}, riskLevel: "read", status: "active", versionHash: "abc", firstSeenAt: at, lastSeenAt: at, reviewedAt: null, quarantineReason: null });
    expect(parsed.riskLevel).toBe("read");
    expect(ToolCatalogEntry.safeParse({ ...parsed, riskLevel: "critical" }).success).toBe(false);
  });
});

describe("profiles, policies and grants", () => {
  it("a profile defaults to deny and an entry needs exactly one selector", () => {
    expect(ToolProfile.parse({ id: ID, companyId: ID, key: "readers", name: "Readers", description: "", status: "active", defaultAction: "deny", newToolsReviewedAt: null, createdAt: at, updatedAt: at }).defaultAction).toBe("deny");
    expect(ToolProfileEntryCreate.safeParse({ effect: "include", selector: { toolName: "search_pages" } }).success).toBe(true);
    expect(ToolProfileEntryCreate.safeParse({ effect: "include", selector: {} }).success).toBe(false);
    expect(ToolProfileEntryCreate.safeParse({ effect: "include", selector: { toolName: "a", riskLevel: "read" } }).success).toBe(false);
  });

  it("a policy carries its type, its order and the config its type needs", () => {
    expect(ToolPolicyCreate.parse({ name: "No writes", policyType: "block", selector: { riskLevel: "write" } }).priority).toBe(100);
    expect(ToolPolicyCreate.safeParse({ name: "Slow down", policyType: "rate_limit", selector: {}, config: { limit: 10, windowKind: "hour", scope: "agent" } }).success).toBe(true);
    expect(ToolPolicyCreate.safeParse({ name: "Slow down", policyType: "rate_limit", selector: {} }).success).toBe(false);
    expect(ToolPolicyReorder.parse({ policyIds: [ID] }).policyIds).toEqual([ID]);
    expect(ToolPolicy.safeParse({ id: ID, companyId: ID, name: "x", description: "", policyType: "defer_runtime", priority: 1, enabled: true, selector: {}, config: {}, createdAt: at, updatedAt: at }).success).toBe(false);
  });

  it("a grant names an organization, or one agent, and never both", () => {
    expect(ConnectionGrantCreate.safeParse({ kind: "organization" }).success).toBe(true);
    expect(ConnectionGrantCreate.safeParse({ kind: "agent", agentId: ID }).success).toBe(true);
    expect(ConnectionGrantCreate.safeParse({ kind: "agent" }).success).toBe(false);
    expect(ConnectionGrantCreate.safeParse({ kind: "organization", agentId: ID }).success).toBe(false);
  });
});

describe("the agent's own view", () => {
  it("lists a tool with the schema the harness needs and no credential anywhere", () => {
    const list = AgentToolList.parse({ items: [{ name: "notion__search_pages", title: "Search pages", description: "", inputSchema: { type: "object" }, riskLevel: "read", connectionName: "Notion (team)" }] });
    expect(list.items[0]?.name).toBe("notion__search_pages");
    expect(JSON.stringify(list)).not.toMatch(/token|secret|key/i);
  });

  it("a call is a name and arguments, and a result says plainly what happened", () => {
    expect(AgentToolCall.parse({ arguments: { q: "roadmap" } }).arguments).toEqual({ q: "roadmap" });
    expect(AgentToolCall.parse({}).arguments).toEqual({});
  });

  it("an invocation summary never carries the arguments themselves, only their redacted shape", () => {
    const summary = ToolInvocationSummary.parse({ id: ID, companyId: ID, toolName: "notion__search_pages", connectionId: ID, connectionName: "Notion (team)", agentId: ID, runId: ID, taskId: null, status: "succeeded", decision: "allow", reason: "profile", policyIds: [], argumentsSummary: { keys: ["q"], bytes: 18 }, resultBytes: 420, errorCode: null, latencyMs: 120, startedAt: at, completedAt: at, createdAt: at });
    expect(summary.argumentsSummary).toEqual({ keys: ["q"], bytes: 18 });
    expect(Object.keys(ToolInvocationSummary.shape)).not.toContain("arguments");
  });
});
