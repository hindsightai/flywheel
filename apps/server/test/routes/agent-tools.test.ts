import { eq } from "drizzle-orm";
import { toolInvocations } from "@hindsight-os/db";
import { aGrantedCatalog, aPolicy, bind } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(() => ctx.close());
beforeEach(() => ctx.reset());

const invocations = async (companyId: string) =>
  (await (await ctx.request("GET", `/api/v1/companies/${companyId}/tool-invocations`)).json()) as { items: Array<Record<string, unknown>> };

describe("an agent lists its tools", () => {
  it("sees what its profile reaches, with the schema the harness needs and no credential", async () => {
    const { company, key } = await aGrantedCatalog(ctx, ["search_pages", "create_page"], { include: "search_pages" });
    await ctx.services.secrets.put(company.id, "NOTION_TOKEN", "notion-secret-value");
    const res = await ctx.request("GET", "/api/v1/agents/me/tools", undefined, key);
    const body = (await res.json()) as { items: Array<{ name: string; inputSchema: unknown; riskLevel: string; connectionName: string }> };
    expect(body.items.map((t) => t.name)).toEqual(["notion__search_pages"]);
    expect(body.items[0]!.inputSchema).toMatchObject({ type: "object" });
    expect(JSON.stringify(body)).not.toContain("notion-secret-value");
  });

  it("needs tools:read, and an agent without it is refused with the sentence", async () => {
    // `revokeClaims` is `revokedClaims` on the trust PATCH; `effectiveClaims` subtracts it from preset ∪ extras,
    // so the claim `aGrantedCatalog` grants is removed again and `requireClaims` is what answers.
    const { key } = await aGrantedCatalog(ctx, ["search_pages"], { include: "search_pages", revokeClaims: ["tools:read"] });
    const res = await ctx.request("GET", "/api/v1/agents/me/tools", undefined, key);
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: { code: "missing_claim", details: { claim: "tools:read" } } });
  });

  it("lists a tool that will ask for approval, because hiding it would make the agent work around a fence it cannot see", async () => {
    const { company, key } = await aGrantedCatalog(ctx, ["create_page"], { include: "create_page" });
    await aPolicy(ctx, company.id, { name: "Ask", policyType: "require_approval", selector: { riskLevel: "write" } });
    const body = (await (await ctx.request("GET", "/api/v1/agents/me/tools", undefined, key)).json()) as { items: Array<{ name: string }> };
    expect(body.items.map((t) => t.name)).toEqual(["notion__create_page"]);
  });
});

describe("an agent calls a tool", () => {
  it("calls upstream with the resolved credential, returns the result, and records one invocation", async () => {
    const { company, agent, key, connection, run, task } = await aGrantedCatalog(ctx, ["search_pages"], { include: "search_pages", withRun: true });
    await ctx.services.secrets.put(company.id, "NOTION_TOKEN", "notion-secret-value");
    await bind(ctx, company.id, { key: "NOTION_TOKEN", targetType: "tool_connection", targetId: connection.id, configPath: "headers.Authorization" });
    ctx.fakeMcp.answer("search_pages", { content: [{ type: "text", text: "two pages" }] });
    const res = await ctx.request("POST", "/api/v1/agents/me/tools/notion__search_pages/call", { arguments: { q: "roadmap" } }, key);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: "ok", result: { content: [{ type: "text", text: "two pages" }] } });
    expect(ctx.fakeMcp.calls.at(-1)).toMatchObject({ name: "search_pages", args: { q: "roadmap" }, credentials: { "headers.Authorization": "notion-secret-value" } });
    const listed = await invocations(company.id);
    expect(listed.items).toHaveLength(1);
    expect(listed.items[0]).toMatchObject({
      status: "succeeded",
      decision: "allow",
      reason: "profile",
      toolName: "notion__search_pages",
      runId: run!.id,
      taskId: task!.id,
      agentId: agent.id,
      argumentsSummary: { keys: ["q"] },
    });
  });

  it("stores the shape of the arguments and the result, never either of them", async () => {
    const { company, key } = await aGrantedCatalog(ctx, ["search_pages"], { include: "search_pages", withRun: true });
    ctx.fakeMcp.answer("search_pages", { content: [{ type: "text", text: "a-very-private-answer" }] });
    await ctx.request("POST", "/api/v1/agents/me/tools/notion__search_pages/call", { arguments: { q: "a-very-private-question" } }, key);
    const dump = JSON.stringify(await invocations(company.id));
    expect(dump).not.toContain("a-very-private-question");
    expect(dump).not.toContain("a-very-private-answer");
    expect(dump).toContain('"keys":["q"]');
  });

  it("a denied call tells the agent why in a sentence it can act on, and sets no blocker on the task", async () => {
    const { company, key, task } = await aGrantedCatalog(ctx, ["create_page"], { include: "create_page", withRun: true });
    await aPolicy(ctx, company.id, { name: "No writes", policyType: "block", selector: { riskLevel: "write" } });
    const res = await ctx.request("POST", "/api/v1/agents/me/tools/notion__create_page/call", { arguments: {} }, key);
    expect(res.status).toBe(200); // a refusal is a tool result the model reads, not a protocol error
    expect(await res.json()).toMatchObject({ status: "denied", message: expect.stringContaining("not allowed"), result: null });
    const read = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks/${task!.id}`)).json()) as { blockedReason: unknown };
    expect(read.blockedReason).toBeNull(); // nothing is owed by the operator, so nothing stalls
  });

  it("an unknown tool name and a tool outside the profile are both denied and both recorded", async () => {
    const { company, key } = await aGrantedCatalog(ctx, ["search_pages", "create_page"], { include: "search_pages", withRun: true });
    expect(await (await ctx.request("POST", "/api/v1/agents/me/tools/notion__nope/call", { arguments: {} }, key)).json()).toMatchObject({ status: "denied" });
    expect(await (await ctx.request("POST", "/api/v1/agents/me/tools/notion__create_page/call", { arguments: {} }, key)).json()).toMatchObject({ status: "denied" });
    expect((await invocations(company.id)).items).toHaveLength(2);
  });

  it("a tool behind a connection the operator turned off is denied, and the denial is recorded", async () => {
    const { company, key, connection } = await aGrantedCatalog(ctx, ["search_pages"], { include: "search_pages", withRun: true, defaultAction: "allow" });
    await ctx.request("PATCH", `/api/v1/companies/${company.id}/tool-connections/${connection.id}`, { enabled: false });
    const res = await ctx.request("POST", "/api/v1/agents/me/tools/notion__search_pages/call", { arguments: {} }, key);
    expect(await res.json()).toMatchObject({ status: "denied" });
    expect((await invocations(company.id)).items[0]).toMatchObject({ decision: "deny", reason: "tool_quarantined" });
    expect(ctx.fakeMcp.calls).toHaveLength(0);
  });

  it("a call without a run is refused: an invocation with nothing to audit it against is not an invocation", async () => {
    // `requireRun` (apps/server/src/auth/current-actor.ts) throws UnauthorizedError -> 401 `unauthorized`.
    // The 403 `run_not_active` comes from the principal resolver and only for a key whose `purpose === "run"` with
    // a missing or dead run header. `aGrantedCatalog({ withRun: false })` hands back a *standing* key, so this
    // request never reaches that branch — 401 is the right expectation here, and the 403 path is already covered
    // by P2's own current-actor tests.
    const { key } = await aGrantedCatalog(ctx, ["search_pages"], { include: "search_pages", withRun: false });
    const res = await ctx.request("POST", "/api/v1/agents/me/tools/notion__search_pages/call", { arguments: {} }, key);
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ error: { code: "unauthorized" } });
  });

  it("a reviewed agent is refused every connector tool while no sandbox exists, and the refusal names the fence", async () => {
    const { company, agent, key } = await aGrantedCatalog(ctx, ["search_pages"], { include: "search_pages", withRun: true, defaultAction: "allow" });
    // `extraClaims` is sent again in the same PATCH as the preset. Moving to `low_trust_review` replaces the
    // preset's claims with `[]`, and `effectiveClaims` is preset union extras minus revocations — so without
    // these two the request answers 403 `missing_claim` from `trust.requireClaims`, `decideToolAccess` never
    // runs, and no invocation row is written. The fence is what must deny here, not the claim check.
    const patched = await ctx.request("PATCH", `/api/v1/companies/${company.id}/agents/${agent.id}/trust`, {
      preset: "low_trust_review",
      extraClaims: ["tools:read", "tools:use"],
      boundary: { allowedToolClasses: ["git.read"], projectIds: [], taskIds: [], allowedSecretBindings: [] },
    });
    expect(patched.status).toBe(200);
    const res = await ctx.request("POST", "/api/v1/agents/me/tools/notion__search_pages/call", { arguments: {} }, key);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: "denied", message: expect.stringContaining("being reviewed") });
    expect((await invocations(company.id)).items[0]).toMatchObject({ reason: "tool_class_not_allowed", decision: "deny" });
  });

  it("and the claim check is still the outer fence: no claim, no invocation row at all", async () => {
    // The companion to the test above, so the two failure modes can never be confused again.
    const { company, key } = await aGrantedCatalog(ctx, ["search_pages"], { include: "search_pages", withRun: true, revokeClaims: ["tools:use"] });
    const res = await ctx.request("POST", "/api/v1/agents/me/tools/notion__search_pages/call", { arguments: {} }, key);
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: { code: "missing_claim", details: { claim: "tools:use" } } });
    expect((await invocations(company.id)).items).toHaveLength(0);
  });

  it("a missing required credential answers failed with a sentence, and never opens a session", async () => {
    const { company, key, connection } = await aGrantedCatalog(ctx, ["search_pages"], { include: "search_pages", withRun: true });
    // The catalog was read while the connection needed nothing; the operator has since said it needs a key and has
    // not stored it yet. That is the state a call has to answer honestly rather than discover upstream.
    await ctx.request("PATCH", `/api/v1/companies/${company.id}/tool-connections/${connection.id}`, { credentialKeys: ["NOTION_TOKEN"] });
    // The catalog refresh the fixture did opened one session; the call under test must open none.
    const openedBefore = ctx.fakeMcp.opened.length;
    const res = await ctx.request("POST", "/api/v1/agents/me/tools/notion__search_pages/call", { arguments: {} }, key);
    expect(await res.json()).toMatchObject({ status: "failed", message: expect.stringContaining("not configured") });
    expect(ctx.fakeMcp.calls).toHaveLength(0);
    expect(ctx.fakeMcp.opened).toHaveLength(openedBefore);
  });

  it("an upstream failure is a readable sentence, not a stack trace, and the invocation says failed", async () => {
    const { company, key } = await aGrantedCatalog(ctx, ["search_pages"], { include: "search_pages", withRun: true });
    ctx.fakeMcp.fail("search_pages", new Error("upstream exploded at https://notion.example.com/v1/pages?token=abc123456789012345678901234567890\nat Object.<anonymous>"));
    const res = await ctx.request("POST", "/api/v1/agents/me/tools/notion__search_pages/call", { arguments: {} }, key);
    const body = (await res.json()) as { status: string; message: string };
    expect(body.status).toBe("failed");
    expect(body.message).not.toContain("token=abc");
    expect(body.message).not.toContain("at Object.");
    const listed = (await invocations(company.id)) as { items: Array<{ status: string; errorCode: string }> };
    expect(listed.items[0]).toMatchObject({ status: "failed" });
    expect(JSON.stringify(listed)).not.toContain("token=abc");
  });

  it("plan Task C3: a failed call keeps the first 500 characters of its sanitized error for a reflection", async () => {
    const { company, key } = await aGrantedCatalog(ctx, ["search_pages"], { include: "search_pages", withRun: true });
    ctx.fakeMcp.fail("search_pages", new Error(`upstream exploded at https://notion.example.com/v1/pages?token=abc123456789012345678901234567890 ${"x".repeat(900)}`));
    await ctx.request("POST", "/api/v1/agents/me/tools/notion__search_pages/call", { arguments: {} }, key);
    const [row] = await ctx.db.select().from(toolInvocations).where(eq(toolInvocations.companyId, company.id));
    expect(row?.errorCode).toBe("upstream_error");
    expect(row?.errorText).toContain("upstream exploded");
    expect(row?.errorText).not.toContain("token=abc");
    expect(row?.errorText?.length).toBeLessThanOrEqual(500);
  });

  it("plan Task C3: a call with no stored credential keeps the sentence the agent got as its error text", async () => {
    const { company, key, connection } = await aGrantedCatalog(ctx, ["search_pages"], { include: "search_pages", withRun: true });
    await ctx.request("PATCH", `/api/v1/companies/${company.id}/tool-connections/${connection.id}`, { credentialKeys: ["NOTION_TOKEN"] });
    await ctx.request("POST", "/api/v1/agents/me/tools/notion__search_pages/call", { arguments: {} }, key);
    const [row] = await ctx.db.select().from(toolInvocations).where(eq(toolInvocations.companyId, company.id));
    expect(row).toMatchObject({ errorCode: "missing_secret", errorText: expect.stringContaining("not configured") });
  });

  it("a rate-limited call says when to come back and consumes nothing upstream", async () => {
    const { company, key } = await aGrantedCatalog(ctx, ["search_pages"], { include: "search_pages", withRun: true });
    await aPolicy(ctx, company.id, { name: "One a day", policyType: "rate_limit", selector: {}, config: { limit: 1, windowKind: "day", scope: "agent" } });
    ctx.fakeMcp.answer("search_pages", { ok: true });
    expect(await (await ctx.request("POST", "/api/v1/agents/me/tools/notion__search_pages/call", { arguments: {} }, key)).json()).toMatchObject({ status: "ok" });
    const second = (await (await ctx.request("POST", "/api/v1/agents/me/tools/notion__search_pages/call", { arguments: {} }, key)).json()) as { status: string; retryAt: string };
    expect(second.status).toBe("rate_limited");
    expect(Date.parse(second.retryAt)).toBeGreaterThan(Date.now());
    expect(ctx.fakeMcp.calls).toHaveLength(1);
  });

  it("the window is consumed only by a call that was going to happen, not by a denial", async () => {
    const { company, key } = await aGrantedCatalog(ctx, ["search_pages", "create_page"], { include: "search_pages", withRun: true });
    await aPolicy(ctx, company.id, { name: "Two a day", policyType: "rate_limit", selector: {}, config: { limit: 2, windowKind: "day", scope: "agent" } });
    ctx.fakeMcp.answer("search_pages", { ok: true });
    await ctx.request("POST", "/api/v1/agents/me/tools/notion__create_page/call", { arguments: {} }, key); // denied by profile
    expect(await (await ctx.request("POST", "/api/v1/agents/me/tools/notion__search_pages/call", { arguments: {} }, key)).json()).toMatchObject({ status: "ok" });
    expect(await (await ctx.request("POST", "/api/v1/agents/me/tools/notion__search_pages/call", { arguments: {} }, key)).json()).toMatchObject({ status: "ok" });
  });

  it("every call leaves an audit trail the operator can read, decision and outcome and latency", async () => {
    const { company, key } = await aGrantedCatalog(ctx, ["search_pages"], { include: "search_pages", withRun: true });
    ctx.fakeMcp.answer("search_pages", { ok: true });
    await ctx.request("POST", "/api/v1/agents/me/tools/notion__search_pages/call", { arguments: { q: "x" } }, key);
    const audit = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/tool-audit`)).json()) as { items: Array<{ type: string; outcome: string; details: Record<string, unknown> }> };
    expect(audit.items.map((e) => e.type)).toEqual(expect.arrayContaining(["policy_decision", "call_started", "call_completed"]));
    const completed = audit.items.find((e) => e.type === "call_completed")!;
    expect(completed.outcome).toBe("success");
    expect(typeof completed.details.latencyMs).toBe("number");
  });

  it("a write call the agent really made shows in the task thread; a read call does not, because the thread is not a log", async () => {
    const { company, key, task } = await aGrantedCatalog(ctx, ["search_pages", "create_page"], { include: "search_pages", withRun: true, defaultAction: "allow" });
    ctx.fakeMcp.answer("search_pages", { ok: true });
    ctx.fakeMcp.answer("create_page", { ok: true });
    await ctx.request("POST", "/api/v1/agents/me/tools/notion__search_pages/call", { arguments: {} }, key);
    await ctx.request("POST", "/api/v1/agents/me/tools/notion__create_page/call", { arguments: { title: "Q4" } }, key);
    const thread = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks/${task!.id}/thread`)).json()) as {
      items: Array<{ type: string; activity?: { kind: string; data: Record<string, unknown> } }>;
    };
    const toolCalls = thread.items.filter((i) => i.activity?.kind === "tool_call");
    expect(toolCalls).toHaveLength(1);
    expect(toolCalls[0]!.activity!.data).toMatchObject({ toolName: "notion__create_page", riskLevel: "write" });
    expect(JSON.stringify(thread)).not.toContain("Q4");
  });
});
