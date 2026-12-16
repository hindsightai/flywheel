import { asc, eq } from "drizzle-orm";
import { agents, businessFunctions, toolAuditEvents, webToolPermissions } from "@hindsightai/db";
import { createBusinessFunction, createCompany, createProject, createTask, createTeam, hireAgent } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext(undefined, { runtime: "manual" });
});
afterAll(() => ctx.close());
beforeEach(() => ctx.reset());

const ON = { web_search: true, web_fetch: true };
const OFF = { web_search: false, web_fetch: false };

interface WebSetting {
  toolName: string;
  permission: string;
  source: string;
  scope: string | null;
}

/** Two teams, each with a lead and a hire, and one agent on no team. */
async function anOrganization() {
  const company = await createCompany(ctx);
  const hire = async (name: string) => ((await hireAgent(ctx, company.id, { role: "general", name })) as { id: string }).id;
  const aTeam = async (slug: string) => {
    const team = await createTeam(ctx, company.id, { name: slug, slug });
    const fn = await createBusinessFunction(ctx, company.id, { teamId: team.id, name: slug, slug, traits: { reviewableOutput: true, hasStages: false, owedToAPerson: false }, deliverableTypes: [] });
    const [lead, member] = [await hire(`${slug} lead`), await hire(`${slug} hire`)];
    await ctx.db.update(agents).set({ teamId: team.id }).where(eq(agents.id, lead));
    await ctx.db.update(businessFunctions).set({ leadAgentId: lead }).where(eq(businessFunctions.id, fn.id));
    await ctx.db.update(agents).set({ teamId: team.id, businessFunctionId: fn.id }).where(eq(agents.id, member));
    return { functionId: fn.id, lead, hire: member };
  };
  const [video, search, loose] = [await aTeam("video"), await aTeam("search"), await hire("Loose")];
  const project = (await createProject(ctx, company.id, { key: "PLAT", name: "Platform" })) as { id: string };
  const base = `/api/v1/companies/${company.id}`;
  const put = (toolName: string, permission: string, businessFunctionId: string | null = null) => ctx.request("PUT", `${base}/web-tool-permissions`, { businessFunctionId, toolName, permission });
  const clear = (toolName: string, businessFunctionId: string | null = null) => ctx.request("DELETE", `${base}/web-tool-permissions?toolName=${toolName}${businessFunctionId ? `&businessFunctionId=${businessFunctionId}` : ""}`);
  const listed = async (functionId: string | null = null) => {
    const res = await ctx.request("GET", `${base}/tool-permissions${functionId ? `?businessFunctionId=${functionId}` : ""}`);
    expect(res.status, await res.clone().text()).toBe(200);
    return ((await res.json()) as { webTools: WebSetting[] }).webTools;
  };
  /** What the adapter of one run of the agent is given. */
  const runOf = async (agentId: string) => {
    const task = (await createTask(ctx, company.id, { title: `Work of ${agentId}`, projectId: project.id, assignee: { kind: "agent", id: agentId } })) as { id: string };
    await ctx.runtime.wakes.enqueue(null, { companyId: company.id, agentId, taskId: task.id, reason: "assigned", detail: "web tools", requestedBy: null });
    await ctx.runtime.tick();
    await ctx.runtime.drain();
    const call = ctx.fakeAdapter.calls.find(({ env }) => env.FLYWHEEL_AGENT_ID === agentId && env.FLYWHEEL_TASK_ID === task.id);
    expect(call, `the adapter ran task ${task.id} for agent ${agentId}`).toBeDefined();
    return call!.webTools;
  };
  const readsWeb = async (agentId: string) => ((await (await ctx.request("GET", `${base}/agents/${agentId}`)).json()) as { abilities: { readsWeb: boolean } }).abilities.readsWeb;
  return { company, video, search, loose, put, clear, listed, runOf, readsWeb };
}

describe("the web tools on the Tools page", () => {
  it("lists web search and web fetch as Allow by default, on the page for every team and on a team's page", async () => {
    const { video, listed } = await anOrganization();
    const byDefault = [
      { toolName: "web_search", permission: "allow", source: "default", scope: null },
      { toolName: "web_fetch", permission: "allow", source: "default", scope: null },
    ];
    expect(await listed()).toEqual(byDefault);
    expect(await listed(video.functionId)).toEqual(byDefault);
  });

  it("shows on a team's page the row for every team, and the team's own row when it has one", async () => {
    const { video, search, put, listed } = await anOrganization();
    expect((await put("web_search", "off")).status).toBe(200);
    const res = await put("web_search", "allow", video.functionId);
    expect(await res.json()).toEqual({ toolName: "web_search", permission: "allow", source: "person", scope: "team" });
    expect((await listed())[0]).toEqual({ toolName: "web_search", permission: "off", source: "person", scope: "everyTeam" });
    expect((await listed(video.functionId))[0]).toEqual({ toolName: "web_search", permission: "allow", source: "person", scope: "team" });
    expect((await listed(search.functionId))[0]).toEqual({ toolName: "web_search", permission: "off", source: "person", scope: "everyTeam" });
  });

  it("refuses Ask me first, a tool that is no web tool, and a team of another organization", async () => {
    const { company, put, video } = await anOrganization();
    expect((await put("web_search", "ask")).status).toBe(400);
    expect((await put("browser_start", "off")).status).toBe(400);
    const other = await createCompany(ctx, { name: "Other", slug: "other-co" });
    expect((await ctx.request("PUT", `/api/v1/companies/${other.id}/web-tool-permissions`, { businessFunctionId: video.functionId, toolName: "web_search", permission: "off" })).status).toBe(404);
    expect(await ctx.db.select().from(webToolPermissions).where(eq(webToolPermissions.companyId, company.id))).toEqual([]);
  });

  it("a clear deletes the row, and each write leaves an audit event", async () => {
    const { company, put, clear, listed } = await anOrganization();
    await put("web_fetch", "off");
    const res = await clear("web_fetch");
    expect(await res.json()).toEqual({ toolName: "web_fetch", permission: "allow", source: "default", scope: null });
    expect((await listed())[1]).toMatchObject({ permission: "allow", source: "default" });
    const events = await ctx.db.select().from(toolAuditEvents).where(eq(toolAuditEvents.companyId, company.id)).orderBy(asc(toolAuditEvents.createdAt), asc(toolAuditEvents.id));
    expect(events.filter((event) => event.type === "permission_set").map((event) => event.details)).toEqual([
      { permission: "off", previous: null, businessFunctionId: null, toolName: "web_fetch" },
      { permission: null, previous: "off", businessFunctionId: null, toolName: "web_fetch" },
    ]);
  });

  it("refuses an agent", async () => {
    const { company } = await anOrganization();
    const hired = (await hireAgent(ctx, company.id, { role: "general", name: "Asker" })) as { apiKey: { token: string } };
    const res = await ctx.request("PUT", `/api/v1/companies/${company.id}/web-tool-permissions`, { businessFunctionId: null, toolName: "web_search", permission: "off" }, { authorization: `Bearer ${hired.apiKey.token}` });
    expect([401, 403]).toContain(res.status);
  });
});

describe("the web tools of a run", () => {
  it("gives a lead, a hire and an agent on no team both web tools by default", async () => {
    const { video, loose, runOf } = await anOrganization();
    expect(await runOf(video.lead)).toEqual(ON);
    expect(await runOf(video.hire)).toEqual(ON);
    expect(await runOf(loose)).toEqual(ON);
  });

  it.each(["video lead", "video hire", "search lead", "search hire", "unteamed agent"] as const)(
    "Off for the organization turns both tools off for the %s",
    async (role) => {
      const { video, search, loose, put, runOf } = await anOrganization();
      const agentIds = { "video lead": video.lead, "video hire": video.hire, "search lead": search.lead, "search hire": search.hire, "unteamed agent": loose };
      expect((await put("web_search", "off")).status).toBe(200);
      expect((await put("web_fetch", "off")).status).toBe(200);
      expect(await runOf(agentIds[role])).toEqual(OFF);
    },
  );

  it("a team's Allow wins over the organization's Off, for the lead and the hire of that team alone", async () => {
    const { video, search, loose, put, runOf } = await anOrganization();
    await put("web_search", "off");
    await put("web_fetch", "off");
    await put("web_search", "allow", video.functionId);
    expect(await runOf(video.lead)).toEqual({ web_search: true, web_fetch: false });
    expect(await runOf(video.hire)).toEqual({ web_search: true, web_fetch: false });
    expect(await runOf(search.hire)).toEqual(OFF);
    expect(await runOf(loose)).toEqual(OFF);
  });

  it("a team's Off turns a tool off for that team while every other team keeps it", async () => {
    const { video, search, put, runOf } = await anOrganization();
    await put("web_fetch", "off", video.functionId);
    expect(await runOf(video.hire)).toEqual({ web_search: true, web_fetch: false });
    expect(await runOf(search.lead)).toEqual(ON);
  });

  it("says in an agent's abilities whether it reads the web, from the setting", async () => {
    const { video, search, put, readsWeb } = await anOrganization();
    // The fake harness promises nothing, so the agents run on Claude here.
    for (const agentId of [video.hire, search.hire]) await ctx.db.update(agents).set({ harness: { kind: "claude_local", config: { webAccess: false } } }).where(eq(agents.id, agentId));
    expect(await readsWeb(video.hire)).toBe(true);
    await put("web_search", "off");
    await put("web_fetch", "off");
    await put("web_fetch", "allow", video.functionId);
    expect(await readsWeb(video.hire)).toBe(true);
    expect(await readsWeb(search.hire)).toBe(false);
  });
});
