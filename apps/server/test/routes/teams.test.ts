import { asAgent, createBusinessFunction, createCompany, createTask, createTeam, hireAgent, UNKNOWN_ID } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
let companyId: string;
beforeAll(async () => {
  ctx = await createTestContext();
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
});
afterAll(() => ctx.close());

const base = () => `/api/v1/companies/${companyId}/teams`;

const post = async (body: Record<string, unknown>, company = companyId) => {
  const res = await ctx.request("POST", `/api/v1/companies/${company}/teams`, body);
  return { res, body: await res.json() };
};

describe("POST .../teams", () => {
  it("honors an explicit abbreviation, reports conflicts and keeps the key on rename", async () => {
    const first = await post({ name: "Purchasing", slug: "purchasing", taskKey: "BUY" });
    expect(first.body).toMatchObject({ taskKey: "BUY" });
    const renamed = await ctx.request("PATCH", `${base()}/${first.body.id}`, { name: "Procurement" });
    expect(await renamed.json()).toMatchObject({ taskKey: "BUY" });
    const duplicate = await post({ name: "Second", slug: "second", taskKey: "BUY" });
    expect(duplicate.res.status).toBe(409);
    expect(duplicate.body.error.details.field).toBe("taskKey");
  });

  it("reserves independent keys for concurrent teams", async () => {
    const requests = await Promise.all(["first", "second"].map(slug => post({ name: "Vídeo Team", slug })));
    expect(requests.map(item => item.res.status)).toEqual([201, 201]);
    const keys = await ctx.sql`select key from flywheel.task_namespaces where company_id=${companyId} and issuer='team' order by key`;
    expect(keys).toEqual([{ key: "VIDEO" }, { key: "VIDEOA" }]);
  });

  it("makes a team with nobody in it, and takes a lead and a roster", async () => {
    const plain = await post({ name: "Media Network", slug: "media-network" });
    expect(plain.res.status).toBe(201);
    expect(plain.body).toMatchObject({ companyId, name: "Media Network", slug: "media-network", leadAgentId: null, leadAgentName: null, agentIds: [] });

    const lead = await hireAgent(ctx, companyId, { name: "Network Director", title: "Network Director" });
    const producer = await hireAgent(ctx, companyId, { name: "Producer", title: "Producer" });
    const full = await post({ name: "Second Network", slug: "second-network", leadAgentId: lead.id, agentIds: [lead.id, producer.id] });
    expect(full.res.status).toBe(201);
    expect(full.body).toMatchObject({ leadAgentId: lead.id, leadAgentName: "Network Director" });
    expect(full.body.agentIds.sort()).toEqual([lead.id, producer.id].sort());
  });

  it("refuses a duplicate slug, a malformed slug, an unknown company and a foreign agent", async () => {
    await post({ name: "Media Network", slug: "media-network" });
    const dupe = await post({ name: "Again", slug: "media-network" });
    expect(dupe.res.status).toBe(409);
    expect(dupe.body.error.details.field).toBe("slug");
    expect((await post({ name: "x", slug: "Media Network" })).res.status).toBe(400);
    expect((await post({ name: "x", slug: "ok-slug" }, UNKNOWN_ID)).res.status).toBe(404);
    const other = await createCompany(ctx, { name: "Other", slug: "other" });
    const foreign = await hireAgent(ctx, other.id, { name: "Foreign", title: "T" });
    const across = await post({ name: "x", slug: "across", agentIds: [foreign.id] });
    expect(across.res.status).toBe(404);
    expect(across.body.error.details.field).toBe("agentIds");
    // The same slug in another company is another team.
    expect((await post({ name: "Media Network", slug: "media-network" }, other.id)).res.status).toBe(201);
  });
});

describe("GET and PATCH .../teams", () => {
  it("counts board work for declared functions, chosen teams, and the assignee's team", async () => {
    const agent = await hireAgent(ctx, companyId, { name: "Editor", title: "Editor" });
    const first = await createTeam(ctx, companyId, { name: "Studio", slug: "studio", agentIds: [agent.id] });
    const second = await createTeam(ctx, companyId, { name: "Custom support", slug: "custom-support" });
    const fn = await createBusinessFunction(ctx, companyId, { teamId: second.id, name: "Support", slug: "support", traits: {}, deliverableTypes: [] });
    const assignment = { kind: "agent", id: agent.id };
    await createTask(ctx, companyId, { title: "Assigned directly", assignee: assignment });
    await createTask(ctx, companyId, { title: "Explicit team", teamId: second.id, assignee: assignment });
    await createTask(ctx, companyId, { title: "Function ownership", businessFunctionId: fn.id, assignee: assignment });
    const standing = await createTask(ctx, companyId, { title: "Standing work", businessFunctionId: fn.id });
    await ctx.services.documents.create(companyId, { ownerKind: "task", ownerId: standing.id, key: "standing-instructions", title: "Standing instructions", body: "Review open matters." }, { kind: "user", id: ctx.operator.id });
    const closed = await createTask(ctx, companyId, { title: "Previously finished", teamId: second.id });
    await ctx.sql`update flywheel.tasks set status='done' where id=${closed.id}`;
    const other = await createCompany(ctx, { name: "Other", slug: "other" });
    await createTeam(ctx, other.id);

    const response = await ctx.request("GET", `${base()}/work-counts`);
    expect(response.status).toBe(200);
    const { items } = await response.json();
    expect(items).toHaveLength(2);
    expect(items).toEqual(expect.arrayContaining([
      { teamId: first.id, boardCount: 1, workCount: 0, publishedCount: 0 },
      { teamId: second.id, boardCount: 2, workCount: 0, publishedCount: 0 },
    ]));
  });

  it("lists by name, gets one, and scopes both to the company", async () => {
    await createTeam(ctx, companyId, { name: "Media Network", slug: "media-network" });
    const second = await createTeam(ctx, companyId, { name: "Growth", slug: "growth" });
    const list = await (await ctx.request("GET", base())).json();
    expect(list.items.map((team: { slug: string }) => team.slug)).toEqual(["growth", "media-network"]);
    expect((await ctx.request("GET", `${base()}/${second.id}`)).status).toBe(200);
    const other = await createCompany(ctx, { name: "Other", slug: "other" });
    expect((await ctx.request("GET", `/api/v1/companies/${other.id}/teams/${second.id}`)).status).toBe(404);
    expect((await ctx.request("GET", `${base()}/${UNKNOWN_ID}`)).status).toBe(404);
  });

  it("renames, sets and clears the lead, and replaces the membership", async () => {
    const team = await createTeam(ctx, companyId);
    const producer = await hireAgent(ctx, companyId, { name: "Producer", title: "Producer" });
    const editor = await hireAgent(ctx, companyId, { name: "Editor", title: "Editor" });
    const url = `${base()}/${team.id}`;

    const named = await (await ctx.request("PATCH", url, { name: "The Network", leadAgentId: producer.id, agentIds: [producer.id, editor.id] })).json();
    expect(named).toMatchObject({ name: "The Network", slug: "media-network", leadAgentId: producer.id });
    expect(named.agentIds.sort()).toEqual([producer.id, editor.id].sort());

    // An agent the new roster leaves out keeps its job and loses its team.
    const trimmed = await (await ctx.request("PATCH", url, { agentIds: [producer.id] })).json();
    expect(trimmed.agentIds).toEqual([producer.id]);
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}/agents/${editor.id}`)).json()).status).toBe("active");

    expect(await (await ctx.request("PATCH", url, { leadAgentId: null })).json()).toMatchObject({ leadAgentId: null, leadAgentName: null });
    expect((await ctx.request("PATCH", url, {})).status).toBe(400);
    expect((await ctx.request("PATCH", `${base()}/${UNKNOWN_ID}`, { name: "x" })).status).toBe(404);
  });

  it("puts the lead first in agentIds, and the others in the order they had", async () => {
    const team = await createTeam(ctx, companyId);
    const editor = await hireAgent(ctx, companyId, { name: "Editor", title: "Editor" });
    const producer = await hireAgent(ctx, companyId, { name: "Producer", title: "Producer" });
    const writer = await hireAgent(ctx, companyId, { name: "Writer", title: "Writer" });
    const url = `${base()}/${team.id}`;

    // The Producer is second by name and first as the lead.
    const led = await (await ctx.request("PATCH", url, { leadAgentId: producer.id, agentIds: [writer.id, editor.id, producer.id] })).json();
    expect(led.agentIds).toEqual([producer.id, editor.id, writer.id]);
    const listed = await (await ctx.request("GET", base())).json();
    expect(listed.items.find((item: { id: string }) => item.id === team.id).agentIds).toEqual([producer.id, editor.id, writer.id]);

    // Make lead: the new lead moves to the top at once.
    expect((await (await ctx.request("PATCH", url, { leadAgentId: writer.id })).json()).agentIds).toEqual([writer.id, editor.id, producer.id]);

    // With no lead the order is the one it was before.
    expect((await (await ctx.request("PATCH", url, { leadAgentId: null })).json()).agentIds).toEqual([editor.id, producer.id, writer.id]);
  });
});

/** Issue 1: the boss changes the slug of a team. The old slug keeps naming the team, so its links still open it. */
describe("PATCH .../teams with a slug", () => {
  const patch = (id: string, body: Record<string, unknown>, headers?: Record<string, string>) => ctx.request("PATCH", `${base()}/${id}`, body, headers);

  it("moves the team to the new slug, keeps the old one, and marks the slug as set by hand", async () => {
    const team = await createTeam(ctx, companyId, { name: "Media Network", slug: "media-network" });
    const res = await patch(team.id, { slug: "the-network" });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ slug: "the-network", previousSlugs: ["media-network"], slugSetByHand: true });
    const again = await (await patch(team.id, { slug: "network-hq" })).json();
    expect(again.previousSlugs).toEqual(["media-network", "the-network"]);
    // Back to an old slug: it is the current slug again, so it leaves the old ones.
    const back = await (await patch(team.id, { slug: "media-network" })).json();
    expect(back).toMatchObject({ slug: "media-network", previousSlugs: ["the-network", "network-hq"] });
    expect((await (await ctx.request("GET", base())).json()).items[0]).toMatchObject({ slug: "media-network", previousSlugs: ["the-network", "network-hq"] });
  });

  it("refuses a malformed slug", async () => {
    const team = await createTeam(ctx, companyId);
    for (const slug of ["Media Network", "media--network", "-media", "m", "a".repeat(65)]) expect((await patch(team.id, { slug })).status).toBe(400);
  });

  it("refuses a slug another team holds now, and one another team held before, and says which team", async () => {
    const growth = await createTeam(ctx, companyId, { name: "Growth", slug: "growth" });
    const media = await createTeam(ctx, companyId, { name: "Media Network", slug: "media-network" });
    const now = await patch(media.id, { slug: "growth" });
    expect(now.status).toBe(409);
    const nowBody = await now.json();
    expect(nowBody.error.message).toBe("The team Growth uses the address growth. Pick another.");
    expect(nowBody.error.details.field).toBe("slug");

    expect((await patch(growth.id, { slug: "growth-desk" })).status).toBe(200);
    const before = await patch(media.id, { slug: "growth" });
    expect(before.status).toBe(409);
    expect((await before.json()).error.message).toBe("The team Growth used the address growth before, and its old links still open it. Pick another.");
    // A new team cannot take the old slug either.
    expect((await post({ name: "Growth again", slug: "growth" })).res.status).toBe(409);
    // The same slug in another organization is free.
    const other = await createCompany(ctx, { name: "Other", slug: "other" });
    const foreign = await createTeam(ctx, other.id, { name: "Foreign", slug: "foreign" });
    expect((await ctx.request("PATCH", `/api/v1/companies/${other.id}/teams/${foreign.id}`, { slug: "growth" })).status).toBe(200);
  });

  it("lets only the boss change the slug", async () => {
    const team = await createTeam(ctx, companyId);
    const agent = (await hireAgent(ctx, companyId, { role: "engineer", name: "Writer" })) as { apiKey: { token: string } };
    expect((await patch(team.id, { slug: "agent-pick" }, asAgent(agent.apiKey.token))).status).toBe(403);
    expect((await (await ctx.request("GET", `${base()}/${team.id}`)).json()).slug).toBe("media-network");
  });
});

describe("the delete of a team", () => {
  it("previews the counts, deletes the team with its function, and then answers 404 for it", async () => {
    const team = await createTeam(ctx, companyId);
    const fn = await createBusinessFunction(ctx, companyId, { teamId: team.id, name: "Media", slug: "media", traits: {}, deliverableTypes: [] });
    const preview = await ctx.request("GET", `${base()}/${team.id}/removal`);
    expect(preview.status).toBe(200);
    expect(await preview.json()).toMatchObject({ name: "Media Network", agents: 0, openTasks: 0, toolsToOrganization: [] });
    expect((await ctx.request("DELETE", `${base()}/${team.id}`)).status).toBe(204);
    expect((await ctx.request("GET", `${base()}/${team.id}`)).status).toBe(404);
    expect((await ctx.request("GET", `/api/v1/companies/${companyId}/business-functions/${fn.id}`)).status).toBe(404);
    expect((await ctx.request("DELETE", `${base()}/${team.id}`)).status).toBe(404);
  });

  it("refuses an agent key with 403 on the preview and on the delete", async () => {
    const team = await createTeam(ctx, companyId);
    const agent = (await hireAgent(ctx, companyId, { role: "engineer", name: "Writer" })) as { apiKey: { token: string } };
    expect((await ctx.request("GET", `${base()}/${team.id}/removal`, undefined, asAgent(agent.apiKey.token))).status).toBe(403);
    expect((await ctx.request("DELETE", `${base()}/${team.id}`, undefined, asAgent(agent.apiKey.token))).status).toBe(403);
    expect((await ctx.request("GET", `${base()}/${team.id}`)).status).toBe(200);
  });

  it("answers 404 for an unknown team", async () => {
    expect((await ctx.request("GET", `${base()}/${UNKNOWN_ID}/removal`)).status).toBe(404);
    expect((await ctx.request("DELETE", `${base()}/${UNKNOWN_ID}`)).status).toBe(404);
  });
});

it("retries only this team's quota-blocked work after a manual plan reset", async () => {
  const editor = await hireAgent(ctx, companyId, { name: "Editor", title: "Editor" });
  const team = await createTeam(ctx, companyId, { name: "Video", slug: "video", agentIds: [editor.id] });
  const other = await hireAgent(ctx, companyId, { name: "Writer", title: "Writer" });
  const later = new Date(Date.now() + 86400_000);
  async function blocked(agentId: string, exhausted: boolean) {
    const task = await createTask(ctx, companyId, { title: "Draft", assignee: { kind: "agent", id: agentId }, status: "todo" });
    const run = await ctx.runtime.runs.create(null, { companyId, taskId: task.id, agentId, wakeId: null, invocationSource: "assigned", harness: "claude_local", attempt: exhausted ? 3 : 1 });
    await ctx.runtime.runs.start(run.id);
    await ctx.runtime.runs.finish(run.id, { status: exhausted ? "failed" : "scheduled_retry", retryAt: exhausted ? null : later,
      exitCode: 1, signal: null, usage: null, costCents: null, summary: null, outcome: "failed", effects: null,
      failureCode: "provider_quota", failureMessage: "weekly limit", result: {} });
    await ctx.runtime.blockers.block(null, { companyId, taskId: task.id, runId: run.id,
      cause: exhausted ? "retry_exhausted" : "provider_quota", params: { providerPlan: "claude", resetAt: later.toISOString() } });
    return run;
  }
  const scheduled = await blocked(editor.id, false);
  const exhausted = await blocked(editor.id, true);
  const outside = await blocked(other.id, false);
  const url = `${base()}/${team.id}/retry-plan-limit`;
  expect((await ctx.request("POST", url, undefined, asAgent(editor.apiKey.token))).status).toBe(403);
  expect((await ctx.request("POST", url)).status).toBe(204);
  expect((await ctx.request("POST", url)).status).toBe(204);
  ctx.fakeAdapter.behave({ sleepMs: 60_000 });
  await ctx.runtime.tick();
  const list = await (await ctx.request("GET", `/api/v1/companies/${companyId}/runs`)).json();
  for (const run of [scheduled, exhausted]) {
    expect(list.items.filter((r: { retryOfRunId: string }) => r.retryOfRunId === run.id)).toHaveLength(1);
  }
  expect(list.items.find((r: { id: string }) => r.id === outside.id)).toMatchObject({ status: "scheduled_retry", retryAt: later.toISOString() });
});
