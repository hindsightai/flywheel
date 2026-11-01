import { newId, toolApplications, toolConnections } from "@hindsight-os/db";
import type { AccessRequest, AccessRequestView } from "@hindsight-os/shared";
import { asAgent, createCompany, hireAgent } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
beforeEach(() => ctx.reset());
afterAll(() => ctx.close());

/**
 * An agent that may ask the Boss to connect an account. `tools:request` is in no preset, so it is granted per
 * agent: asking the Boss for an account is a job somebody is given, not one every hire carries.
 */
async function anAgentWhoMayAsk(companyBody?: Record<string, unknown>) {
  const company = companyBody ? await createCompany(ctx, companyBody) : await createCompany(ctx);
  const agent = (await hireAgent(ctx, company.id, { role: "general", name: "Ada Vance" })) as { id: string; name: string; apiKey: { token: string } };
  const trust = await ctx.request("PATCH", `/api/v1/companies/${company.id}/agents/${agent.id}/trust`, { extraClaims: ["tools:request"] });
  if (trust.status !== 200) throw new Error(`anAgentWhoMayAsk: trust patch answered ${trust.status}: ${await trust.text()}`);
  return { company, agent, token: agent.apiKey.token };
}

const STUDIO = { account: "YouTube Studio", purpose: "The analyst reads watch hours from Studio; without it the gate is unmeasured", origins: ["https://studio.youtube.com"] };

const ask = (token: string, body: unknown = STUDIO) => ctx.request("POST", "/api/v1/agents/me/access-requests", body, asAgent(token));
const mine = (token: string) => ctx.request("GET", "/api/v1/agents/me/access-requests", undefined, asAgent(token));
const view = (companyId: string) => ctx.request("GET", `/api/v1/companies/${companyId}/access-requests`);
const decide = (companyId: string, id: string, body: unknown) => ctx.request("POST", `/api/v1/companies/${companyId}/access-requests/${id}/decide`, body);

/** A connection of this company, inserted straight in: nothing here is about how a connection is made. */
async function aConnectionNamed(companyId: string, name: string, url: string): Promise<string> {
  const application = { id: newId(), companyId, key: `app-${name.toLowerCase().replace(/\W+/g, "-")}`, name, description: "", type: "rest_api", status: "active" as const };
  await ctx.db.insert(toolApplications).values(application);
  const connection = {
    id: newId(),
    companyId,
    applicationId: application.id,
    name,
    description: "",
    transport: "rest_api",
    authKind: "api_key" as const,
    credentialPolicy: "shared" as const,
    status: "active" as const,
    enabled: true,
    config: { url },
    credentialKeys: [],
    health: "unchecked" as const,
  };
  await ctx.db.insert(toolConnections).values(connection);
  return connection.id;
}

/**
 * The connect work item the ask carries closes with the answer, either way.
 *
 * A decline that left the work item open kept the function setting up for ever. The team carries on without
 * the account, and the work item says so.
 */
describe("deciding an ask that a connect work item carries", () => {
  it("closes the work item as skipped on a decline", async () => {
    const company = await createCompany(ctx);
    const item = (await (
      await ctx.request("POST", `/api/v1/companies/${company.id}/cases`, { title: "Connect YouTube Studio", asks: { verb: "do", instruction: "Sign in to Studio.", confirmLabel: "I connected it" } })
    ).json()) as { id: string };
    const request = await ctx.services.accessRequests.raiseWithin(ctx.db, company.id, STUDIO, { kind: "user", id: ctx.operator.id }, { caseId: item.id });
    expect(request?.status).toBe("pending");

    const declined = await decide(company.id, request!.id, { status: "declined" });
    expect(declined.status).toBe(200);
    expect(await declined.json()).toMatchObject({ status: "declined", decidedBy: { kind: "user", id: ctx.operator.id } });
    const after = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/cases/${item.id}`)).json()) as { status: string; resolution: string | null };
    expect(after).toMatchObject({ status: "resolved", resolution: "Skipped. YouTube Studio is not connected." });
  });

});

/**
 * Part 3, Task 3.6: the ask names the connect task it answers. The answer marks that task done.
 *
 * The task carries the connect request after Task 3.7. Until then the ask names the task.
 */
describe("deciding an ask that names a connect task", () => {
  const aConnectTask = async (companyId: string) =>
    (await (await ctx.request("POST", `/api/v1/companies/${companyId}/tasks`, { title: "Connect YouTube Studio" })).json()) as { id: string };
  const taskOf = async (companyId: string, taskId: string) =>
    (await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${taskId}`)).json()) as { status: string; resolution: string | null; completedAt: string | null };

  it("marks the task done with the account as its resolution when the login is saved", async () => {
    const company = await createCompany(ctx);
    const task = await aConnectTask(company.id);
    const request = await ctx.services.accessRequests.raiseWithin(ctx.db, company.id, STUDIO, { kind: "user", id: ctx.operator.id }, { taskId: task.id });
    expect(request).toMatchObject({ status: "pending", taskId: task.id, caseId: null });

    const connectionId = await aConnectionNamed(company.id, "YouTube Studio", "https://studio.youtube.com");
    const connected = await decide(company.id, request!.id, { status: "connected", connectionId });
    expect(connected.status).toBe(200);
    const after = await taskOf(company.id, task.id);
    expect(after).toMatchObject({ status: "done", resolution: "Connected YouTube Studio." });
    expect(after.completedAt).not.toBeNull();
  });

  it("marks the task done as skipped on a decline, and leaves a task closed by hand as it is", async () => {
    const company = await createCompany(ctx);
    const task = await aConnectTask(company.id);
    const request = await ctx.services.accessRequests.raiseWithin(ctx.db, company.id, STUDIO, { kind: "user", id: ctx.operator.id }, { taskId: task.id });
    expect((await decide(company.id, request!.id, { status: "declined" })).status).toBe(200);
    expect(await taskOf(company.id, task.id)).toMatchObject({ status: "done", resolution: "Skipped. YouTube Studio is not connected." });

    const closed = await aConnectTask(company.id);
    expect((await ctx.request("PATCH", `/api/v1/companies/${company.id}/tasks/${closed.id}`, { status: "cancelled" })).status).toBe(200);
    const second = await ctx.services.accessRequests.raiseWithin(ctx.db, company.id, { ...STUDIO, account: "Studio again" }, { kind: "user", id: ctx.operator.id }, { taskId: closed.id });
    expect((await decide(company.id, second!.id, { status: "declined" })).status).toBe(200);
    expect(await taskOf(company.id, closed.id)).toMatchObject({ status: "cancelled", resolution: null });
  });
});

describe("an agent asks for an account", () => {
  it("names the account, why the work needs it and where it is signed into; it is pending, and it is in the operator's list", async () => {
    const { company, agent, token } = await anAgentWhoMayAsk();
    const res = await ask(token);
    expect(res.status).toBe(201);
    const request = (await res.json()) as AccessRequest;
    expect(request).toMatchObject({
      companyId: company.id,
      account: "YouTube Studio",
      purpose: STUDIO.purpose,
      origins: ["https://studio.youtube.com"],
      status: "pending",
      connectionId: null,
      decidedBy: null,
      decidedAt: null,
      requestedBy: { kind: "agent", id: agent.id },
    });
    // Nothing resembling a credential anywhere in the shape, in either direction.
    expect(Object.keys(request)).not.toContain("value");

    const list = (await (await view(company.id)).json()) as AccessRequestView;
    expect(list.items.map((row) => row.id)).toEqual([request.id]);

    // And the asker can read back what is still outstanding without asking the Boss again.
    const outstanding = (await (await mine(token)).json()) as { items: AccessRequest[] };
    expect(outstanding.items.map((row) => row.id)).toEqual([request.id]);
  });

  it("refuses a second pending ask for the same account, naming it: asking twice is the same question twice", async () => {
    const { company, token } = await anAgentWhoMayAsk();
    expect((await ask(token)).status).toBe(201);
    const second = await ask(token);
    expect(second.status).toBe(409);
    expect(await second.json()).toMatchObject({ error: { message: expect.stringContaining("YouTube Studio") } });
    expect(((await (await view(company.id)).json()) as AccessRequestView).items).toHaveLength(1);
  });

  it("is gated on the claim that puts a question in the operator's inbox, which an ordinary hire does not carry", async () => {
    const company = await createCompany(ctx);
    const hire = (await hireAgent(ctx, company.id, { role: "general" })) as { apiKey: { token: string } };
    expect((await ask(hire.apiKey.token)).status).toBe(403);
  });

  it("refuses an origin that is not a url, before any row is written", async () => {
    const { company, token } = await anAgentWhoMayAsk();
    expect((await ask(token, { ...STUDIO, origins: ["studio.youtube.com"] })).status).toBe(400);
    expect(((await (await view(company.id)).json()) as AccessRequestView).items).toHaveLength(0);
  });
});

describe("the operator answers", () => {
  it("connecting records the connection that answered it, and leaves the ask on the list", async () => {
    const { company, token } = await anAgentWhoMayAsk();
    const request = (await (await ask(token)).json()) as AccessRequest;
    const connectionId = await aConnectionNamed(company.id, "YouTube (channel)", "https://www.googleapis.com/youtube/v3");

    const res = await decide(company.id, request.id, { status: "connected", connectionId });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: "connected", connectionId, decidedBy: { kind: "user", id: ctx.operator.id } });

    // A decided ask stays on the list, which is the record of what was asked and what was answered.
    expect(((await (await view(company.id)).json()) as AccessRequestView).items).toHaveLength(1);
  });

  it("declining takes a reason and records the refusal", async () => {
    const { company, token } = await anAgentWhoMayAsk();
    const request = (await (await ask(token)).json()) as AccessRequest;
    const res = await decide(company.id, request.id, { status: "declined", note: "We will not connect the channel account; read the public API instead." });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: "declined", connectionId: null });
    expect(((await (await view(company.id)).json()) as AccessRequestView).items[0]).toMatchObject({ status: "declined" });
  });

  it("refuses a connected decision that names no connection, and one that names another company's", async () => {
    const { company, token } = await anAgentWhoMayAsk();
    const request = (await (await ask(token)).json()) as AccessRequest;
    expect((await decide(company.id, request.id, { status: "connected" })).status).toBe(400);
    const elsewhere = await createCompany(ctx, { name: "Other", slug: "other-co" });
    const theirs = await aConnectionNamed(elsewhere.id, "Theirs", "https://example.com");
    expect((await decide(company.id, request.id, { status: "connected", connectionId: theirs })).status).toBe(404);
    // Nothing moved: a refused decision leaves the ask exactly where it was.
    expect(((await (await view(company.id)).json()) as AccessRequestView).items[0]).toMatchObject({ status: "pending", connectionId: null });
  });

  it("refuses a second decision on an ask that is already answered", async () => {
    const { company, token } = await anAgentWhoMayAsk();
    const request = (await (await ask(token)).json()) as AccessRequest;
    expect((await decide(company.id, request.id, { status: "declined" })).status).toBe(200);
    const again = await decide(company.id, request.id, { status: "declined" });
    expect(again.status).toBe(409);
    expect(await again.json()).toMatchObject({ error: { details: { status: "declined" } } });
  });

  it("is 404 for an ask of another company", async () => {
    const { token } = await anAgentWhoMayAsk();
    const request = (await (await ask(token)).json()) as AccessRequest;
    const elsewhere = await createCompany(ctx, { name: "Other", slug: "other-co" });
    expect((await decide(elsewhere.id, request.id, { status: "declined" })).status).toBe(404);
  });
});

/**
 * F21: the Boss pressed "Connect it" on an ask for web reading and arrived at the connector marketplace.
 *
 * Nothing in Composio, Arcade or Zapier grants `WebSearch` and `WebFetch`. The asking agent's harness switch does,
 * so the inbox offers that answer instead and this route is what it posts.
 */
describe("the operator lets the agent read the web", () => {
  const WEB = {
    account: "Web page reading: RNLI, RLSS and British Canoeing",
    purpose: "The team reads the public safety pages for cold water shock times. My web search and page fetch tools are not approved, so no agent can open a source page.",
    origins: ["https://rnli.org/safety/float-to-live"],
  };
  const allowWeb = (companyId: string, id: string) => ctx.request("POST", `/api/v1/companies/${companyId}/access-requests/${id}/allow-web`);
  /** A hire runs the fake harness, which advertises no fields; a web switch needs a harness that has one. */
  const onClaudeLocal = async (companyId: string, agentId: string) =>
    ctx.request("PATCH", `/api/v1/companies/${companyId}/agents/${agentId}`, { harness: { kind: "claude_local", config: {} } });

  it("turns the asking agent's switch on and closes the ask", async () => {
    const { company, agent, token } = await anAgentWhoMayAsk();
    expect((await onClaudeLocal(company.id, agent.id)).status).toBe(200);
    const request = (await (await ask(token, WEB)).json()) as AccessRequest;

    const res = await allowWeb(company.id, request.id);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: "connected", connectionId: null, decidedBy: { kind: "user", id: ctx.operator.id } });

    const after = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/agents/${agent.id}`)).json()) as { harness: { config: Record<string, unknown> } };
    expect(after.harness.config).toMatchObject({ webAccess: true });
  });

  /**
   * P2.5: an account ask that names its sign-in page gets "Sign in once", which opens a browser at that page.
   *
   * The connector catalogue holds no card for a site, so `connect` sent the Boss to a search page that could
   * not answer the ask. `connect` stays for an ask that names no page, where the catalogue is the only door.
   */
  it("offers the three answers apart: the web switch, the sign-in page, and the catalogue for an ask that names none", async () => {
    const { company, agent, token } = await anAgentWhoMayAsk();
    await onClaudeLocal(company.id, agent.id);
    await ask(token, WEB);
    await ask(token, STUDIO);
    await ask(token, { account: "Stripe", purpose: "The finance agent reads last month's revenue.", origins: [] });
    const inbox = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/inbox`)).json()) as { decisions: { kind: string; actions: string[]; request?: { account: string } }[] };
    const rows = inbox.decisions.filter((d) => d.kind === "access_request");
    expect(rows.find((d) => d.request?.account === WEB.account)?.actions).toEqual(["allow_web", "decline"]);
    expect(rows.find((d) => d.request?.account === "YouTube Studio")?.actions).toEqual(["sign_in", "decline"]);
    expect(rows.find((d) => d.request?.account === "Stripe")?.actions).toEqual(["connect", "decline"]);
  });

  it("refuses when the asking agent's harness has no web switch, and leaves the ask pending", async () => {
    const { company, token } = await anAgentWhoMayAsk();
    const request = (await (await ask(token, WEB)).json()) as AccessRequest;
    const res = await allowWeb(company.id, request.id);
    expect(res.status).toBe(409);
    expect(((await (await view(company.id)).json()) as AccessRequestView).items[0]).toMatchObject({ status: "pending" });
  });

  it("refuses a second answer on an ask that is already decided, and an ask of another company", async () => {
    const { company, agent, token } = await anAgentWhoMayAsk();
    await onClaudeLocal(company.id, agent.id);
    const request = (await (await ask(token, WEB)).json()) as AccessRequest;
    expect((await allowWeb(company.id, request.id)).status).toBe(200);
    expect((await allowWeb(company.id, request.id)).status).toBe(409);
    const elsewhere = await createCompany(ctx, { name: "Other", slug: "other-co" });
    expect((await allowWeb(elsewhere.id, request.id)).status).toBe(404);
  });
});

describe("the browser door beside the list", () => {
  it("is the company's browser connection when it has one", async () => {
    const { company, token } = await anAgentWhoMayAsk();
    await ask(token);
    await aConnectionNamed(company.id, "Notion (team)", "https://mcp.example.com");
    const browser = await aConnectionNamed(company.id, "Browser Use", "https://api.browser-use.com/api/v4");
    expect(((await (await view(company.id)).json()) as AccessRequestView).browserConnectionId).toBe(browser);
  });

  it("is the self-hosted browser's connection too, by the same predicate the browser service uses", async () => {
    const { company } = await anAgentWhoMayAsk();
    const browser = await aConnectionNamed(company.id, "Hindsight Browser", "hindsight://browser");
    expect(((await (await view(company.id)).json()) as AccessRequestView).browserConnectionId).toBe(browser);
  });

  it("is null when the company has no browser connection at all", async () => {
    const { company, token } = await anAgentWhoMayAsk();
    await ask(token);
    await aConnectionNamed(company.id, "Notion (team)", "https://mcp.example.com");
    expect(((await (await view(company.id)).json()) as AccessRequestView).browserConnectionId).toBeNull();
  });
});
