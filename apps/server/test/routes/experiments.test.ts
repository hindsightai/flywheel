import { businessFunctions } from "@hindsight-os/db";
import { MeasureDefine } from "@hindsight-os/shared";
import { eq } from "drizzle-orm";
import { asAgent, createBusinessFunction, createCompany, createTeam, hireAgent } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
let companyId: string;
let functionId: string;
let key: Record<string, string>;

beforeAll(async () => {
  ctx = await createTestContext({}, { databaseSuffix: "experimentsroutes" });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
  const agent = (await hireAgent(ctx, companyId, { role: "general", name: "Analyst" })) as { id: string; apiKey: { token: string } };
  key = asAgent(agent.apiKey.token);
  const team = await createTeam(ctx, companyId, { name: "Search", slug: "search", agentIds: [agent.id] });
  const fn = await createBusinessFunction(ctx, companyId, {
    teamId: team.id,
    name: "Search",
    slug: "search",
    deliverableTypes: [{ key: "page", label: "Page", fields: [{ name: "title", kind: "text", required: true }, { name: "page-kind", kind: "text", choice: true }] }],
  });
  functionId = fn.id;
  await ctx.services.facts.define(companyId, functionId, MeasureDefine.parse({ key: "clicks-a-page", name: "Clicks a page", source: "agent", from: "An agent of the team" }));
  await ctx.db.update(businessFunctions).set({ hasArms: true }).where(eq(businessFunctions.id, functionId));
});
afterAll(() => ctx.close());

const day = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

describe("the test routes", () => {
  it("lets an agent start, list and decide a test, and lets the person list it", async () => {
    const body = { businessFunctionId: functionId, question: "Which kind of page wins clicks", choiceField: "page-kind", values: ["comparison", "topic"], measureKey: "clicks-a-page", expected: "Comparison wins", reviewOn: day(28) };
    const started = await ctx.request("POST", "/api/v1/agents/me/experiments", body, key);
    expect(started.status).toBe(201);
    const experiment = (await started.json()) as { id: string };

    const listed = await ctx.request("GET", `/api/v1/agents/me/experiments?businessFunctionId=${functionId}`, undefined, key);
    expect(listed.status).toBe(200);
    expect(await listed.json()).toMatchObject({ items: [{ id: experiment.id, measureKey: "clicks-a-page", readout: [{ value: "comparison", median: null, sampleSize: 0 }, { value: "topic", median: null, sampleSize: 0 }] }] });

    const decided = await ctx.request("POST", `/api/v1/agents/me/experiments/${experiment.id}/decide`, { decision: "dropped", result: "No page had a reading." }, key);
    expect(decided.status).toBe(200);
    expect(await decided.json()).toMatchObject({ status: "dropped" });

    const person = await ctx.request("GET", `/api/v1/companies/${companyId}/business-functions/${functionId}/experiments`);
    expect(person.status).toBe(200);
    expect(await person.json()).toMatchObject({ items: [{ id: experiment.id, status: "dropped" }] });
  });

  it("refuses the list to an agent of another team", async () => {
    const outsider = (await hireAgent(ctx, companyId, { role: "general", name: "Outsider" })) as { id: string; apiKey: { token: string } };
    await createTeam(ctx, companyId, { name: "Other", slug: "other", agentIds: [outsider.id] });
    const res = await ctx.request("GET", `/api/v1/agents/me/experiments?businessFunctionId=${functionId}`, undefined, asAgent(outsider.apiKey.token));
    expect(res.status).toBe(403);
    expect((await res.json()).error.message).toBe("This function is not the work of your team.");
  });

  it("refuses an extension with no new day, kept with no value, and a person on the agent route", async () => {
    const body = { businessFunctionId: functionId, question: "Which kind of page wins clicks", choiceField: "page-kind", values: ["comparison", "topic"], measureKey: "clicks-a-page", expected: "Comparison wins", reviewOn: day(28) };
    const experiment = (await (await ctx.request("POST", "/api/v1/agents/me/experiments", body, key)).json()) as { id: string };
    expect((await ctx.request("POST", `/api/v1/agents/me/experiments/${experiment.id}/decide`, { decision: "extended", result: "Too few." }, key)).status).toBe(400);
    expect((await ctx.request("POST", `/api/v1/agents/me/experiments/${experiment.id}/decide`, { decision: "kept", result: "Comparison won." }, key)).status).toBe(400);
    const kept = await ctx.request("POST", `/api/v1/agents/me/experiments/${experiment.id}/decide`, { decision: "kept", value: "comparison", result: "Comparison won." }, key);
    expect(kept.status).toBe(200);
    expect(await kept.json()).toMatchObject({ status: "kept", keptValue: "comparison" });
    expect((await ctx.request("POST", "/api/v1/agents/me/experiments", body)).status).toBe(401);
  });
});
