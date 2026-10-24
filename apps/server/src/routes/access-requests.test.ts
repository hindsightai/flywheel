import { newId, toolApplications, toolConnections } from "@hindsight-os/db";
import type { AccessRequest, AccessRequestView, ChiefState, TaskComment, ThreadItem } from "@hindsight-os/shared";
import { aChiefCompany, asAgent, wakesFor } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
beforeEach(() => ctx.reset());
afterAll(() => ctx.close());

/** The Chief, with the one claim asking a person for something needs. It is per agent, exactly as `request_credential`'s is. */
async function aChiefWhoMayAsk() {
  const base = await aChiefCompany(ctx);
  const patch = await ctx.request("PATCH", `/api/v1/companies/${base.company.id}/agents/${base.chief.id}/trust`, { extraClaims: ["tools:request"] });
  if (patch.status !== 200) throw new Error(`trust patch answered ${patch.status}: ${await patch.text()}`);
  return base;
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

/** The conversation's comments, oldest first, as the operator's thread shows them. */
async function comments(companyId: string, taskId: string): Promise<TaskComment[]> {
  const res = await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${taskId}/thread`);
  const { items } = (await res.json()) as { items: ThreadItem[] };
  return items.flatMap((item) => (item.type === "comment" ? [item.comment] : []));
}

describe("the Chief asks for an account", () => {
  it("names the account, why the work needs it and where it is signed into; it is pending, and it is on the Boss's desk and in the operator's list", async () => {
    const { company, chief, token } = await aChiefWhoMayAsk();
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
      requestedBy: { kind: "agent", id: chief.id },
    });
    // Nothing resembling a credential anywhere in the shape, in either direction.
    expect(Object.keys(request)).not.toContain("value");

    const list = (await (await view(company.id)).json()) as AccessRequestView;
    expect(list.items.map((row) => row.id)).toEqual([request.id]);

    // The desk reads the pending ones, which is what the Boss still owes her an answer to.
    const state = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/chief`)).json()) as ChiefState;
    expect(state.accessRequests.map((row) => row.account)).toEqual(["YouTube Studio"]);

    // And she can read back what is still outstanding without asking the Boss again.
    const outstanding = (await (await mine(token)).json()) as { items: AccessRequest[] };
    expect(outstanding.items.map((row) => row.id)).toEqual([request.id]);
  });

  it("refuses a second pending ask for the same account, naming it: asking twice is the same question twice", async () => {
    const { company, token } = await aChiefWhoMayAsk();
    expect((await ask(token)).status).toBe(201);
    const second = await ask(token);
    expect(second.status).toBe(409);
    expect(await second.json()).toMatchObject({ error: { message: expect.stringContaining("YouTube Studio") } });
    expect(((await (await view(company.id)).json()) as AccessRequestView).items).toHaveLength(1);
  });

  it("needs the claim that puts a question in the operator's inbox", async () => {
    const { token } = await aChiefCompany(ctx);
    expect((await ask(token)).status).toBe(403);
  });

  it("refuses an origin that is not a url, before any row is written", async () => {
    const { company, token } = await aChiefWhoMayAsk();
    expect((await ask(token, { ...STUDIO, origins: ["studio.youtube.com"] })).status).toBe(400);
    expect(((await (await view(company.id)).json()) as AccessRequestView).items).toHaveLength(0);
  });
});

describe("the operator answers", () => {
  it("connecting records the connection and says so on her conversation, which wakes her", async () => {
    const { company, chief, token, conversationTaskId } = await aChiefWhoMayAsk();
    const request = (await (await ask(token)).json()) as AccessRequest;
    const connectionId = await aConnectionNamed(company.id, "YouTube (channel)", "https://www.googleapis.com/youtube/v3");

    const before = await wakesFor(ctx, company.id, chief.id);
    const res = await decide(company.id, request.id, { status: "connected", connectionId });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: "connected", connectionId, decidedBy: { kind: "user", id: ctx.operator.id } });

    // The sentence names the account and the connection that answered it, in the thread she already reads.
    const thread = await comments(company.id, conversationTaskId);
    expect(thread.map((c) => c.body)).toContain("Connected YouTube Studio as YouTube (channel).");

    // And she is woken `commented`, like anything else the Boss says.
    const added = (await wakesFor(ctx, company.id, chief.id)).filter((wake) => !before.some((earlier) => earlier.id === wake.id));
    expect(added.filter((wake) => wake.reason === "commented" && wake.taskId === conversationTaskId)).toHaveLength(1);

    // A decided ask is no longer something the Boss owes her, so it leaves the desk while staying on the list.
    const state = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/chief`)).json()) as ChiefState;
    expect(state.accessRequests).toEqual([]);
    expect(((await (await view(company.id)).json()) as AccessRequestView).items).toHaveLength(1);
  });

  it("declining says so, with the reason when one is given", async () => {
    const { company, token, conversationTaskId } = await aChiefWhoMayAsk();
    const request = (await (await ask(token)).json()) as AccessRequest;
    const res = await decide(company.id, request.id, { status: "declined", note: "We will not connect the channel account; read the public API instead." });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: "declined", connectionId: null });
    const thread = await comments(company.id, conversationTaskId);
    expect(thread.map((c) => c.body)).toContain("Not connecting YouTube Studio. We will not connect the channel account; read the public API instead.");
  });

  it("refuses a connected decision that names no connection, and one that names another company's", async () => {
    const { company, token } = await aChiefWhoMayAsk();
    const request = (await (await ask(token)).json()) as AccessRequest;
    expect((await decide(company.id, request.id, { status: "connected" })).status).toBe(400);
    const elsewhere = await aChiefCompany(ctx, { name: "Other", slug: "other-co" });
    const theirs = await aConnectionNamed(elsewhere.company.id, "Theirs", "https://example.com");
    expect((await decide(company.id, request.id, { status: "connected", connectionId: theirs })).status).toBe(404);
    // Nothing moved: a refused decision leaves the ask exactly where it was.
    expect(((await (await view(company.id)).json()) as AccessRequestView).items[0]).toMatchObject({ status: "pending", connectionId: null });
  });

  it("refuses a second decision on an ask that is already answered", async () => {
    const { company, token } = await aChiefWhoMayAsk();
    const request = (await (await ask(token)).json()) as AccessRequest;
    expect((await decide(company.id, request.id, { status: "declined" })).status).toBe(200);
    const again = await decide(company.id, request.id, { status: "declined" });
    expect(again.status).toBe(409);
    expect(await again.json()).toMatchObject({ error: { details: { status: "declined" } } });
  });

  it("is 404 for an ask of another company", async () => {
    const { token } = await aChiefWhoMayAsk();
    const request = (await (await ask(token)).json()) as AccessRequest;
    const elsewhere = await aChiefCompany(ctx, { name: "Other", slug: "other-co" });
    expect((await decide(elsewhere.company.id, request.id, { status: "declined" })).status).toBe(404);
  });
});

describe("the browser door beside the list", () => {
  it("is the company's browser connection when it has one", async () => {
    const { company, token } = await aChiefWhoMayAsk();
    await ask(token);
    await aConnectionNamed(company.id, "Notion (team)", "https://mcp.example.com");
    const browser = await aConnectionNamed(company.id, "Browser Use", "https://api.browser-use.com/api/v4");
    expect(((await (await view(company.id)).json()) as AccessRequestView).browserConnectionId).toBe(browser);
  });

  it("is the self-hosted browser's connection too, by the same predicate the browser service uses", async () => {
    const { company } = await aChiefWhoMayAsk();
    const browser = await aConnectionNamed(company.id, "Hindsight Browser", "hindsight://browser");
    expect(((await (await view(company.id)).json()) as AccessRequestView).browserConnectionId).toBe(browser);
  });

  it("is null when the company has no browser connection at all", async () => {
    const { company, token } = await aChiefWhoMayAsk();
    await ask(token);
    await aConnectionNamed(company.id, "Notion (team)", "https://mcp.example.com");
    expect(((await (await view(company.id)).json()) as AccessRequestView).browserConnectionId).toBeNull();
  });
});
