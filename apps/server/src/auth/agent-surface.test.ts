import { asAgent, createCompany, hireAgent } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";
import { AGENT_ALLOWLIST, isAgentAllowed, isSelfAuthenticatingPath } from "./agent-surface";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(() => ctx.close());
beforeEach(() => ctx.reset());

const ID = "01a15640-3275-74d8-b8ec-8677f4a08f61";
/**
 * A route's declared path with a plausible value in every slot, so the guard sees the shape it would see in the
 * product. The company is the agent's own, so the company guard has nothing to say and the refusal under test is the
 * only one that can answer.
 */
const concrete = (path: string, companyId: string) => path.replace(/:[A-Za-z]+\??/g, (slot) => (slot === ":companyId" ? companyId : slot === ":n" ? "1" : ID));

describe("the operator surface is denied to an agent key by default", () => {
  it("refuses every registered route that is not on the allowlist, so a route added later needs no guard of its own", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Probe" })) as { id: string; apiKey: { token: string } };
    const key = asAgent(agent.apiKey.token);

    // The app's own route table, not a list anyone maintains: a route added later is probed here the day it is added.
    const routes = ctx.app.routes.filter((r) => r.method !== "ALL" && r.path.startsWith("/api/v1"));
    const open: string[] = [];
    const checked: string[] = [];
    for (const route of routes) {
      const path = concrete(route.path, company.id);
      if (isAgentAllowed(route.method, path)) continue;
      /**
       * A channel's inbound door is neither the operator's nor an agent's: a chat provider posts to it and it
       * proves every byte itself. Skipped here rather than expected to answer `operator_only`, because answering
       * that would mean this guard had looked at a request addressed to somebody else — and for Microsoft, whose
       * proof is a bearer token, looking at it is what used to turn a valid activity into a 401.
       */
      if (isSelfAuthenticatingPath(path)) continue;
      checked.push(`${route.method} ${route.path}`);
      const res = await ctx.request(route.method, path, route.method === "GET" ? undefined : {}, key);
      const body = (await res.json().catch(() => null)) as { error?: { code?: string } } | null;
      if (res.status !== 403 || body?.error?.code !== "operator_only") open.push(`${route.method} ${route.path} -> ${res.status} ${body?.error?.code ?? ""}`);
    }
    expect(open).toEqual([]);
    // The table really was walked: the operator surface is the bulk of the API, not a handful of routes.
    expect(checked.length).toBeGreaterThan(50);
  });

  it("lets through exactly the allowlist, and refuses with the code and the sentence a machine reads", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Probe" })) as { id: string; apiKey: { token: string } };
    const res = await ctx.request("PUT", `/api/v1/companies/${company.id}/secrets/ANTHROPIC_API_KEY`, { value: "sk-x" }, asAgent(agent.apiKey.token));
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({
      error: {
        code: "operator_only",
        message: `PUT /api/v1/companies/${company.id}/secrets/ANTHROPIC_API_KEY is the operator's: an agent key cannot call it.`,
        details: { method: "PUT", path: `/api/v1/companies/${company.id}/secrets/ANTHROPIC_API_KEY` },
      },
    });
    // The agent door is untouched: no path under it is the operator's.
    expect(isAgentAllowed("POST", "/api/v1/agents/me/tasks")).toBe(true);
    expect(isAgentAllowed("GET", "/api/v1/agents/me")).toBe(true);
    expect(isAgentAllowed("PUT", `/api/v1/agents/me/tasks/${ID}/dependencies`)).toBe(true);
    // P10a: the Chief's desk tools ride the same door as every other agent route.
    expect(isAgentAllowed("POST", "/api/v1/agents/me/okr-tree")).toBe(true);
    expect(isAgentAllowed("POST", "/api/v1/agents/me/okr-drafts/agree")).toBe(true);
    expect(isAgentAllowed("POST", "/api/v1/agents/me/org-proposals")).toBe(true);
    // P10b: a project an agent opens for the work that moves one key result rides the same door.
    expect(isAgentAllowed("POST", "/api/v1/agents/me/projects")).toBe(true);
  });

  it("matches a slot only where a real id would stand, so a static segment behind one is still the operator's", () => {
    // `goals/tree` and `tasks/by-identifier/X` sit where an id does; neither is on the list, and neither leaks through it.
    expect(isAgentAllowed("GET", `/api/v1/companies/${ID}/goals/${ID}`)).toBe(true);
    expect(isAgentAllowed("GET", `/api/v1/companies/${ID}/goals/tree`)).toBe(false);
    expect(isAgentAllowed("GET", `/api/v1/companies/${ID}/goals/by-slug/launch`)).toBe(false);
    expect(isAgentAllowed("GET", `/api/v1/companies/${ID}/tasks/by-identifier`)).toBe(false);
    expect(isAgentAllowed("GET", `/api/v1/companies/${ID}/documents/${ID}/revisions/2`)).toBe(true);
    expect(isAgentAllowed("GET", `/api/v1/companies/${ID}/documents/${ID}/revisions/latest`)).toBe(false);
    // The method is part of the match: the read of a task is not the delete of one.
    expect(isAgentAllowed("DELETE", `/api/v1/companies/${ID}/tasks/${ID}`)).toBe(false);
    // A tool name is not a uuid, so the `:id` slot could never have matched it: the agent door's prefix entry is
    // what lets the call through, and the operator's half of the tool model stays closed either way.
    expect(isAgentAllowed("POST", "/api/v1/agents/me/tools/notion__search_pages/call")).toBe(true);
    expect(isAgentAllowed("GET", "/api/v1/agents/me/tools")).toBe(true);
    expect(isAgentAllowed("POST", `/api/v1/companies/${ID}/tool-connections`)).toBe(false);
    expect(isAgentAllowed("GET", `/api/v1/companies/${ID}/tool-invocations`)).toBe(false);
    expect(isAgentAllowed("GET", `/api/v1/companies/${ID}/tool-audit`)).toBe(false);
    // Every entry parsed, so a typo in the list is a loud failure rather than a silently dead entry.
    expect(AGENT_ALLOWLIST.every((line) => /^(ALL|GET|POST|PUT|PATCH|DELETE) \/api\/v1\//.test(line))).toBe(true);
  });

  /**
   * The one shape under `/api/v1` that this guard is not allowed to look at, and the narrowness of it.
   *
   * A channel's inbound door proves itself — and for Microsoft the proof is a bearer token in the very header this
   * guard reads, so looking at it would mean answering 401 to a valid Teams activity. Everything beside the door,
   * including the browser callback that finishes an install, stays the operator's.
   */
  it("steps aside only for a channel's inbound door, and for nothing beside it", () => {
    for (const provider of ["slack", "discord", "telegram", "teams"]) {
      expect(isSelfAuthenticatingPath(`/api/v1/chat/${provider}/events/0f2c4a6e8b1d3f5a7c9e0b2d4f`)).toBe(true);
    }
    expect(isSelfAuthenticatingPath("/api/v1/chat/slack/callback")).toBe(false);
    expect(isSelfAuthenticatingPath("/api/v1/chat/discord/callback")).toBe(false);
    expect(isSelfAuthenticatingPath(`/api/v1/companies/${ID}/chat/endpoints`)).toBe(false);
    expect(isSelfAuthenticatingPath("/api/v1/chat/slack/events/abc/extra")).toBe(false);
    expect(isSelfAuthenticatingPath("/api/v1/chat/slack/events")).toBe(false);
    expect(isSelfAuthenticatingPath(`/api/v1/companies/${ID}/secrets/ANTHROPIC_API_KEY`)).toBe(false);
  });
});
