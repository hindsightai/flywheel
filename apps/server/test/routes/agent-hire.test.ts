import { eq } from "drizzle-orm";
import { agents, goals, hypotheses, newId, rules, taskInteractions, tasks } from "@hindsight-os/db";
import { findSolution } from "@hindsight-os/shared";
import { asAgent, createBusinessFunction, createCompany, createProject, createTeam, hireAgent, UNKNOWN_ID, wakesFor } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";
import { leadOfInstall, openThePlan } from "../support/open-the-plan";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(() => ctx.close());
beforeEach(() => ctx.reset());

/** A person writes a rule that holds hires. With no function it holds a hire by any agent. */
const holdHires = (companyId: string, businessFunctionId: string | null = null) =>
  ctx.services.rules.create(companyId, { businessFunctionId, text: "Ask me before any agent hires.", act: "hire_agent" }, { kind: "user", id: ctx.operator.id });

/** The one held hire's request, with the task made for it. */
async function theHireRequest(companyId: string) {
  const rows = (await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.companyId, companyId))).filter((row) => row.kind === "approve");
  if (rows.length !== 1) throw new Error(`theHireRequest: expected 1 approve request, found ${rows.length}`);
  const [task] = await ctx.db.select().from(tasks).where(eq(tasks.id, rows[0]!.taskId));
  return { request: rows[0]!, task: task! };
}

describe("the reason link of a hire (PRD 4.11)", () => {
  it("stores the goal the hire names as its reason, and refuses a goal of no organization with 400", async () => {
    const c = (await createCompany(ctx)) as { id: string };
    const ceo = (await hireAgent(ctx, c.id, { role: "ceo" })) as { id: string; apiKey: { token: string } };
    const teamId = (await createTeam(ctx, c.id, { name: "Site", slug: "site-team", agentIds: [ceo.id] })).id;
    const functionId = (await createBusinessFunction(ctx, c.id, { teamId, name: "Site", slug: "site" })).id;
    const hypothesisId = newId();
    await ctx.db.insert(hypotheses).values({ id: hypothesisId, companyId: c.id, teamId, businessFunctionId: functionId, slug: "long-pages", title: "Long pages", statement: "Long pages keep readers.", measureKey: "readers", expected: {}, scope: "piece", status: "testing" });
    const goalId = newId();
    await ctx.db.insert(goals).values({ id: goalId, companyId: c.id, businessFunctionId: functionId, hypothesisId, measureKey: "readers", startValue: 1, target: 2, startOn: "2026-11-01", endOn: "2026-12-01", approach: "More pages.", status: "active" });
    const res = await ctx.request("POST", "/api/v1/agents/me/hires", { role: "engineer", name: "Writer", rationale: "The goal needs two pages a day.", goalId }, asAgent(ceo.apiKey.token));
    expect(res.status, await res.clone().text()).toBe(201);
    const hiredId = ((await res.json()) as { agent: { id: string } }).agent.id;
    expect((await ctx.db.select().from(agents).where(eq(agents.id, hiredId)))[0]).toMatchObject({ reasonGoalId: goalId, reasonHypothesisId: null });
    expect((await ctx.request("POST", "/api/v1/agents/me/hires", { role: "engineer", name: "Other", goalId: UNKNOWN_ID }, asAgent(ceo.apiKey.token))).status).toBe(400);
  });
});

describe("an agent hiring an agent", () => {
  it("with no rule that holds hires, the hire is active at once, no request opens, and the new key never leaks", async () => {
    const c = (await createCompany(ctx)) as { id: string };
    const ceo = (await hireAgent(ctx, c.id, { role: "ceo" })) as { id: string; apiKey: { token: string } };
    const res = await ctx.request("POST", "/api/v1/agents/me/hires", { role: "engineer", name: "Intern", rationale: "We need a second pair of hands." }, asAgent(ceo.apiKey.token));
    expect(res.status, await res.clone().text()).toBe(201);
    const body = (await res.json()) as { agent: { id: string; status: string; name: string; hiredByAgentId: string }; request: unknown };
    expect(body.agent).toMatchObject({ status: "active", name: "Intern", hiredByAgentId: ceo.id });
    expect(body.request).toBeNull();
    expect(body).not.toHaveProperty("agent.apiKey");
    expect(JSON.stringify(body)).not.toContain("hos_");
    expect((await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.companyId, c.id))).filter((row) => row.kind === "approve")).toEqual([]);
  });

  /** Audit row 5: a hire by an agent with no word on waiting reads the rule. No fixed default holds it. */
  it("a hire by an agent that says nothing on waiting is active with no rule, and waits with a rule", async () => {
    const c = (await createCompany(ctx)) as { id: string };
    const ceo = (await hireAgent(ctx, c.id, { role: "ceo" })) as { id: string };
    const hireAs = (name: string) => ctx.db.transaction((tx) => ctx.services.agents.hireWithin(tx, c.id, { role: "engineer", name, status: "active" }, { kind: "agent", id: ceo.id }));
    expect(await hireAs("Free")).toMatchObject({ status: "active" });
    const rule = await holdHires(c.id);
    const held = await hireAs("Held");
    expect(held).toMatchObject({ status: "pending_approval" });
    // A pending agent never waits with no request: the hire opens the approve request itself, with the rule.
    const { request } = await theHireRequest(c.id);
    expect(request).toMatchObject({ kind: "approve", status: "pending" });
    expect(request.payload).toMatchObject({ effect: { kind: "hire_agent", agentId: held.id }, ruleId: rule.id });
  });

  it("with a rule that holds hires, the agent waits on a task \"<hirer> wants to hire <name> as <title>\" with an approve request", async () => {
    const c = (await createCompany(ctx)) as { id: string };
    const rule = await holdHires(c.id);
    const ceo = (await hireAgent(ctx, c.id, { role: "ceo" })) as { id: string; apiKey: { token: string } };
    const res = await ctx.request("POST", "/api/v1/agents/me/hires", { role: "engineer", name: "Intern", rationale: "We need a second pair of hands." }, asAgent(ceo.apiKey.token));
    expect(res.status, await res.clone().text()).toBe(201);
    const body = (await res.json()) as { agent: { id: string; status: string; title: string }; request: { id: string; kind: string; status: string; title: string }; message: string | null };
    expect(body.agent).toMatchObject({ status: "pending_approval" });
    const ceoName = ((await (await ctx.request("GET", `/api/v1/companies/${c.id}/agents/${ceo.id}`)).json()) as { name: string }).name;
    const title = `${ceoName} wants to hire Intern as ${body.agent.title}`;
    expect(body.request).toMatchObject({ kind: "approve", status: "pending", title });

    const { request, task } = await theHireRequest(c.id);
    expect(request.id).toBe(body.request.id);
    expect(task).toMatchObject({ title, status: "todo" });
    // The hiring agent alone knows why it hires. The answer tells it to explain on the request's task.
    expect(body.message).toContain(`Now post one comment on task ${task.identifier} with hos_add_comment, taskId ${task.id}.`);
    expect(request.payload).toMatchObject({ effect: { kind: "hire_agent", agentId: body.agent.id }, ruleId: rule.id, closesTask: true, subject: { kind: "hire", name: "Intern", role: "engineer" } });
    expect(String(request.payload.detail)).toContain("We need a second pair of hands.");
    expect(String(request.payload.detail)).toContain("The rule says: Ask me before any agent hires.");
  });

  it("a drop of the rule that held the hire starts the hire, and the task says that no person approved it", async () => {
    const c = (await createCompany(ctx)) as { id: string };
    const rule = await holdHires(c.id);
    const ceo = (await hireAgent(ctx, c.id, { role: "ceo" })) as { id: string; apiKey: { token: string } };
    const res = await ctx.request("POST", "/api/v1/agents/me/hires", { role: "engineer", name: "Intern", rationale: "We need a second pair of hands." }, asAgent(ceo.apiKey.token));
    const body = (await res.json()) as { agent: { id: string } };
    await ctx.services.rules.drop(c.id, rule.id, { kind: "user", id: ctx.operator.id });
    const { request, task } = await theHireRequest(c.id);
    expect(request).toMatchObject({ status: "accepted", resolvedByKind: "system" });
    expect(task).toMatchObject({ status: "done", resolution: "The rule was removed, so the request was approved." });
    const [hired] = await ctx.db.select().from(agents).where(eq(agents.id, body.agent.id));
    expect(hired!.status).toBe("active");
  });

  it("a hire that another rule still holds keeps waiting, and quotes that rule", async () => {
    const c = (await createCompany(ctx)) as { id: string };
    const rule = await holdHires(c.id);
    const other = await ctx.services.rules.create(c.id, { businessFunctionId: null, text: "Ask me before a new agent joins.", act: "hire_agent" }, { kind: "user", id: ctx.operator.id });
    const ceo = (await hireAgent(ctx, c.id, { role: "ceo" })) as { id: string; apiKey: { token: string } };
    await ctx.request("POST", "/api/v1/agents/me/hires", { role: "engineer", name: "Intern", rationale: "We need a second pair of hands." }, asAgent(ceo.apiKey.token));
    const before = (await theHireRequest(c.id)).request;
    const dropping = (before.payload as { ruleId: string }).ruleId === rule.id ? rule : other;
    const keeping = dropping === rule ? other : rule;
    await ctx.services.rules.drop(c.id, dropping.id, { kind: "user", id: ctx.operator.id });
    const { request } = await theHireRequest(c.id);
    expect(request).toMatchObject({ status: "pending", payload: { ruleId: keeping.id } });
    expect(String(request.payload.detail)).toContain(`The rule says: ${keeping.text}`);
  });

  it("approving the request starts the hire, closes its task and wakes the agent that asked", async () => {
    const c = (await createCompany(ctx)) as { id: string };
    await holdHires(c.id);
    const ceo = (await hireAgent(ctx, c.id, { role: "ceo" })) as { id: string; apiKey: { token: string } };
    const body = (await (await ctx.request("POST", "/api/v1/agents/me/hires", { role: "engineer", name: "Intern" }, asAgent(ceo.apiKey.token))).json()) as { agent: { id: string }; request: { id: string } };
    const accepted = await ctx.request("POST", `/api/v1/companies/${c.id}/interactions/${body.request.id}/accept`, {});
    expect(accepted.status, await accepted.clone().text()).toBe(200);
    expect(await accepted.json()).toMatchObject({ status: "accepted", result: { effectState: "done" } });
    expect((await (await ctx.request("GET", `/api/v1/companies/${c.id}/agents/${body.agent.id}`)).json()).status).toBe("active");
    expect((await theHireRequest(c.id)).task.status).toBe("done");
    expect((await wakesFor(ctx, c.id, ceo.id)).some((w) => w.reason === "question_answered")).toBe(true);
  });

  it("refusing the request retires the waiting agent and cancels its task", async () => {
    const c = (await createCompany(ctx)) as { id: string };
    await holdHires(c.id);
    const ceo = (await hireAgent(ctx, c.id, { role: "ceo" })) as { id: string; apiKey: { token: string } };
    const body = (await (await ctx.request("POST", "/api/v1/agents/me/hires", { role: "engineer" }, asAgent(ceo.apiKey.token))).json()) as { agent: { id: string }; request: { id: string } };
    expect((await ctx.request("POST", `/api/v1/companies/${c.id}/interactions/${body.request.id}/reject`, { reason: "Not now." })).status).toBe(200);
    expect((await (await ctx.request("GET", `/api/v1/companies/${c.id}/agents/${body.agent.id}`)).json()).status).toBe("retired");
    expect((await theHireRequest(c.id)).task.status).toBe("cancelled");
  });

  it("refuses a change asked on a held hire", async () => {
    const c = (await createCompany(ctx)) as { id: string };
    await holdHires(c.id);
    const ceo = (await hireAgent(ctx, c.id, { role: "ceo" })) as { id: string; apiKey: { token: string } };
    const body = (await (await ctx.request("POST", "/api/v1/agents/me/hires", { role: "engineer" }, asAgent(ceo.apiKey.token))).json()) as { request: { id: string } };
    expect((await ctx.request("POST", `/api/v1/companies/${c.id}/interactions/${body.request.id}/request-change`, { note: "A designer." })).status).toBe(409);
  });

  it("deciding on the agent's page answers the request too", async () => {
    const c = (await createCompany(ctx)) as { id: string };
    await holdHires(c.id);
    const ceo = (await hireAgent(ctx, c.id, { role: "ceo" })) as { id: string; apiKey: { token: string } };
    const body = (await (await ctx.request("POST", "/api/v1/agents/me/hires", { role: "engineer" }, asAgent(ceo.apiKey.token))).json()) as { agent: { id: string } };
    expect((await ctx.request("POST", `/api/v1/companies/${c.id}/agents/${body.agent.id}/approve`, {})).status).toBe(200);
    const { request, task } = await theHireRequest(c.id);
    expect(request.status).toBe("accepted");
    expect(task.status).toBe("done");
  });

  it("a decision on the agent's page counts on the rule that held the hire", async () => {
    const c = (await createCompany(ctx)) as { id: string };
    const rule = await holdHires(c.id);
    const ceo = (await hireAgent(ctx, c.id, { role: "ceo" })) as { id: string; apiKey: { token: string } };
    const hire = async () => ((await (await ctx.request("POST", "/api/v1/agents/me/hires", { role: "engineer" }, asAgent(ceo.apiKey.token))).json()) as { agent: { id: string } }).agent.id;
    const counts = async () => (await ctx.db.select().from(rules).where(eq(rules.id, rule.id)))[0]!;
    expect((await ctx.request("POST", `/api/v1/companies/${c.id}/agents/${await hire()}/approve`, {})).status).toBe(200);
    expect(await counts()).toMatchObject({ cleanInARow: 1, changesAsked: 0 });
    expect((await ctx.request("POST", `/api/v1/companies/${c.id}/agents/${await hire()}/decline`, {})).status).toBe(200);
    expect(await counts()).toMatchObject({ cleanInARow: 0, changesAsked: 1 });
  });

  it("a sample of one in two lets the first hire start and holds the second", async () => {
    const c = (await createCompany(ctx)) as { id: string };
    await ctx.services.rules.create(c.id, { businessFunctionId: null, text: "Ask me about one hire in two.", act: "hire_agent", setting: { sampleOneIn: 2 } }, { kind: "user", id: ctx.operator.id });
    const ceo = (await hireAgent(ctx, c.id, { role: "ceo" })) as { id: string; apiKey: { token: string } };
    const first = await ctx.request("POST", "/api/v1/agents/me/hires", { role: "engineer", name: "First" }, asAgent(ceo.apiKey.token));
    expect(((await first.json()) as { agent: { status: string } }).agent.status).toBe("active");
    const second = (await (await ctx.request("POST", "/api/v1/agents/me/hires", { role: "engineer", name: "Second" }, asAgent(ceo.apiKey.token))).json()) as { agent: { status: string }; request: { id: string } | null };
    expect(second.agent.status).not.toBe("active");
    expect((await theHireRequest(c.id)).request.payload).toMatchObject({ samplePlace: 2 });
  });

  it("a rule for another team's function does not hold the hire", async () => {
    const c = (await createCompany(ctx)) as { id: string };
    const mine = await createTeam(ctx, c.id, { name: "Sales", slug: "sales" });
    const theirs = await createTeam(ctx, c.id, { name: "Media", slug: "media" });
    await createBusinessFunction(ctx, c.id, { teamId: mine.id, name: "Watch competitors", slug: "watch-competitors" });
    const other = await createBusinessFunction(ctx, c.id, { teamId: theirs.id, name: "Run a channel", slug: "run-a-channel" });
    await holdHires(c.id, other.id);
    const lead = (await hireAgent(ctx, c.id, { role: "ceo" })) as { id: string; apiKey: { token: string } };
    await ctx.db.update(agents).set({ teamId: mine.id }).where(eq(agents.id, lead.id));
    const body = (await (await ctx.request("POST", "/api/v1/agents/me/hires", { role: "engineer" }, asAgent(lead.apiKey.token))).json()) as { agent: { status: string }; request: unknown };
    expect(body.agent.status).toBe("active");
    expect(body.request).toBeNull();
  });

  /**
   * MARKET-2: the CEO hired a researcher, the researcher could not reach the web, and it took a whole run and a
   * stall sentence to find out. The CEO had no way to know and should not have needed one — a role that is about
   * sources arrives able to read them.
   *
   * Hired through the operator's door because that is the one that can name a harness; the agent door takes the
   * registry's recommendation, which under the test registry is a harness with no web option at all.
   */
  it("a hired researcher can read the web; a hired engineer cannot", async () => {
    const c = (await createCompany(ctx)) as { id: string };
    const hired = async (role: string) => {
      const res = await ctx.request("POST", `/api/v1/companies/${c.id}/agents`, { role, name: `${role}-one`, harness: { kind: "claude_local", config: {} } });
      expect(res.status).toBe(201);
      return ((await res.json()) as { harness: { config: Record<string, unknown> } }).harness.config;
    };

    expect(await hired("researcher")).toMatchObject({ webAccess: true });
    expect(await hired("engineer")).toMatchObject({ webAccess: false });
  });

  /**
   * Part 9 pass test, M1: the "Build your own" lead hired without a role key, and the hires ran on the default
   * harness with no web access. A hire by an agent runs on the hiring agent's harness, model and effort.
   */
  it("a hire by an agent takes the hiring agent's harness, model, effort and web access", async () => {
    const c = (await createCompany(ctx)) as { id: string };
    const res = await ctx.request("POST", `/api/v1/companies/${c.id}/agents`, {
      role: "ceo",
      name: "Lead",
      harness: { kind: "claude_local", config: { model: "opus", effort: "high", webAccess: true } },
    });
    expect(res.status, await res.clone().text()).toBe(201);
    const lead = (await res.json()) as { apiKey: { token: string } };
    const hire = await ctx.request("POST", "/api/v1/agents/me/hires", { role: "general", name: "Writer" }, asAgent(lead.apiKey.token));
    expect(hire.status, await hire.clone().text()).toBe(201);
    const { agent } = (await hire.json()) as { agent: { harness: { kind: string; config: Record<string, unknown> } } };
    expect(agent.harness).toMatchObject({ kind: "claude_local", config: { model: "opus", effort: "high", webAccess: true } });
  });

  it("a hire by an agent with codeAccess never has codeAccess", async () => {
    const c = (await createCompany(ctx)) as { id: string };
    const res = await ctx.request("POST", `/api/v1/companies/${c.id}/agents`, {
      role: "ceo",
      name: "Lead",
      harness: { kind: "claude_local", config: { model: "opus", webAccess: true, codeAccess: true } },
    });
    expect(res.status, await res.clone().text()).toBe(201);
    const lead = (await res.json()) as { apiKey: { token: string } };
    const hire = await ctx.request("POST", "/api/v1/agents/me/hires", { role: "general", name: "Writer" }, asAgent(lead.apiKey.token));
    expect(hire.status, await hire.clone().text()).toBe(201);
    const { agent } = (await hire.json()) as { agent: { harness: { config: Record<string, unknown> } } };
    expect(agent.harness.config).toMatchObject({ model: "opus", webAccess: true });
    expect(agent.harness.config.codeAccess).toBeUndefined();
  });

  it("a hire by a lead with no web access still gets the web access its role suggests", async () => {
    const c = (await createCompany(ctx)) as { id: string };
    const res = await ctx.request("POST", `/api/v1/companies/${c.id}/agents`, { role: "ceo", name: "Lead", harness: { kind: "claude_local", config: { model: "opus" } } });
    const lead = (await res.json()) as { apiKey: { token: string } };
    const hire = await ctx.request("POST", "/api/v1/agents/me/hires", { role: "researcher", name: "Reader" }, asAgent(lead.apiKey.token));
    expect(hire.status, await hire.clone().text()).toBe(201);
    const { agent } = (await hire.json()) as { agent: { harness: { kind: string; config: Record<string, unknown> } } };
    expect(agent.harness).toMatchObject({ kind: "claude_local", config: { model: "opus", webAccess: true } });
  });

  /**
   * P10c R20. A temp is a pair of hands for one project, and the agent that asks for one says which project. The
   * field has to survive the governance door, because the project is what makes the hire finite — without it the
   * walk's four-project pile grows a staff list to match.
   */
  it("records the project a temp was hired for, and refuses a project that is not this company's", async () => {
    const c = (await createCompany(ctx)) as { id: string };
    const ceo = (await hireAgent(ctx, c.id, { role: "ceo" })) as { id: string; apiKey: { token: string } };
    const project = (await createProject(ctx, c.id, { key: "PTB", name: "Pitch the ten brands" })) as { id: string };

    const res = await ctx.request("POST", "/api/v1/agents/me/hires", { role: "general", name: "Pitch Hand", hiredForProjectId: project.id }, asAgent(ceo.apiKey.token));
    expect(res.status, await res.clone().text()).toBe(201);
    expect(((await res.json()) as { agent: { hiredForProjectId: string } }).agent.hiredForProjectId).toBe(project.id);

    const stray = await ctx.request("POST", "/api/v1/agents/me/hires", { role: "general", name: "Stray", hiredForProjectId: UNKNOWN_ID }, asAgent(ceo.apiKey.token));
    expect(stray.status).toBe(404);
  });

  it("declining on the agent's page retires the waiting agent and refuses the request", async () => {
    const c = (await createCompany(ctx)) as { id: string };
    await holdHires(c.id);
    const ceo = (await hireAgent(ctx, c.id, { role: "ceo" })) as { id: string; apiKey: { token: string } };
    const body = (await (await ctx.request("POST", "/api/v1/agents/me/hires", { role: "engineer" }, asAgent(ceo.apiKey.token))).json()) as { agent: { id: string } };
    expect((await ctx.request("POST", `/api/v1/companies/${c.id}/agents/${body.agent.id}/decline`, {})).status).toBe(200);
    const { request, task } = await theHireRequest(c.id);
    expect(request.status).toBe("rejected");
    expect(task.status).toBe("cancelled");
    expect((await (await ctx.request("GET", `/api/v1/companies/${c.id}/agents/${body.agent.id}`)).json()).status).toBe("retired");
  });

  it("refuses the hire when the requester has no hiring claim", async () => {
    const c = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, c.id, { role: "engineer", name: "Writer" })) as { id: string; apiKey: { token: string } };
    await ctx.request("PATCH", `/api/v1/companies/${c.id}/agents/${agent.id}/trust`, { revokedClaims: ["delegation:agents:create"] });
    const res = await ctx.request("POST", "/api/v1/agents/me/hires", { role: "engineer" }, asAgent(agent.apiKey.token));
    expect(res.status).toBe(403);
    expect((await res.json()).error.message).toBe("Writer is not allowed to hire agents.");
  });
});

describe("hiring a supervisor (P7)", () => {
  it("starts with the supervisor preset, both supervision claims, a fifteen-minute heartbeat that never skips, and no boundary", async () => {
    const c = (await createCompany(ctx)) as { id: string };
    const sup = (await hireAgent(ctx, c.id, { role: "supervisor" })) as { id: string; name: string; title: string; heartbeat: { intervalSec: number; skipTimerWhenNoActionableWork: boolean } };
    expect(sup).toMatchObject({ name: "Supervisor", title: "Supervisor", heartbeat: { intervalSec: 900, skipTimerWhenNoActionableWork: false, enabled: true } });
    const trust = await (await ctx.request("GET", `/api/v1/companies/${c.id}/agents/${sup.id}/trust`)).json();
    expect(trust).toMatchObject({ preset: "supervisor", boundary: null });
    expect(trust.effectiveClaims).toEqual(expect.arrayContaining(["supervision:read", "supervision:act", "discovery:tasks:read"]));
    expect(trust.effectiveClaims).not.toContain("governance:approvals:decide");
    // It arrives knowing how to supervise: the shipped skill is installed and given to it, and to it only.
    const skills = (await (await ctx.request("GET", `/api/v1/companies/${c.id}/agents/${sup.id}/skills`)).json()).items as Array<{ slug: string }>;
    expect(skills.map((s) => s.slug)).toContain("supervising-the-organization");
    // P10b: writing objectives is the Chief of Staff's job, so a supervisor is not given that doctrine.
    expect(skills.map((s) => s.slug)).not.toContain("writing-okrs");
    // An engineer is untouched by the new role: it keeps the standard preset and the hire's own heartbeat.
    // UX fixes, Task 10: the hire has no timer. Timer runs with no task held the agent's slot for 18 to 22 minutes
    // in each organization. Work in review wakes its reviewer, and the answer wakes the hire.
    const eng = (await hireAgent(ctx, c.id, { role: "engineer" })) as { id: string; heartbeat: { intervalSec: number } };
    expect(eng.heartbeat).toMatchObject({ enabled: false, intervalSec: 0, maxConcurrentRuns: 5 });
    expect((await (await ctx.request("GET", `/api/v1/companies/${c.id}/agents/${eng.id}/trust`)).json()).preset).toBe("standard");
  });

  it("moving any agent to the supervisor preset clears a low-trust boundary, as moving to standard does", async () => {
    const c = (await createCompany(ctx)) as { id: string };
    const eng = (await hireAgent(ctx, c.id, { role: "engineer" })) as { id: string };
    const fenced = await ctx.request("PATCH", `/api/v1/companies/${c.id}/agents/${eng.id}/trust`, { preset: "low_trust_review", boundary: { allowedToolClasses: [], projectIds: [], taskIds: [] } });
    expect(fenced.status).toBe(200);
    const promoted = await (await ctx.request("PATCH", `/api/v1/companies/${c.id}/agents/${eng.id}/trust`, { preset: "supervisor" })).json();
    expect(promoted).toMatchObject({ preset: "supervisor", boundary: null });
    expect(promoted.effectiveClaims).toContain("supervision:act");
  });

  /**
   * The Boss answered the question the product asked him, so the work moves.
   *
   * Approving a hire woke whoever asked for it and left the hire where it was: its tasks kept "waiting for your
   * approval before it can start" and nothing woke it. Three tasks on a live company sat that way for seven
   * minutes after all three hires were approved.
   */
  it("starts the hire's own waiting work when the operator approves it", async () => {
    const c = (await createCompany(ctx)) as { id: string };
    // Task 3.16: only a hire a rule holds waits for the person.
    await holdHires(c.id);
    const chief = (await hireAgent(ctx, c.id, { role: "ceo" })) as { apiKey: { token: string } };
    const asked = await ctx.request("POST", "/api/v1/agents/me/hires", { role: "researcher", name: "Scope Researcher", rationale: "Somebody has to find out." }, asAgent(chief.apiKey.token));
    const hired = ((await asked.json()) as { agent: { id: string } }).agent;
    const task = await (await ctx.request("POST", `/api/v1/companies/${c.id}/tasks`, { title: "Find out what is true", assignee: { kind: "agent", id: hired.id } })).json();
    await ctx.services.blockers.block(null, { companyId: c.id, taskId: task.id, cause: "hire_pending_approval", params: { agent: "Scope Researcher" } });

    const approved = await ctx.request("POST", `/api/v1/companies/${c.id}/agents/${hired.id}/approve`, {});
    expect(approved.status).toBe(200);
    // Whatever the task says now, it no longer says the hire is waiting to be approved.
    expect((await (await ctx.request("GET", `/api/v1/companies/${c.id}/tasks/${task.id}`)).json()).blockedReason?.code).not.toBe("hire_pending_approval");
    expect(await wakesFor(ctx, c.id, hired.id)).not.toHaveLength(0);
  });
});


/**
 * Functional teams, Task 10: a hire belongs to the hirer's function.
 *
 * Both entries install in Marketing team, and both have a role with the key `writer`. The second lead hires
 * a writer. The hire must take the second entry's role, the second function's id and the second lead's harness.
 */
describe("a hire in a team with two functions", () => {
  const by = () => ({ kind: "user" as const, id: ctx.operator.id });
  const SECOND = "publish-long-form-content";

  /** Both functions installed. The first opens its plan and hires its team. The person accepts the second plan. */
  async function twoFunctions() {
    const companyId = (await createCompany(ctx)).id;
    const install = (key: string) => ctx.services.solutions.instantiate(companyId, key, { name: "", variables: {}, harness: { kind: "fake", model: null } }, by());
    const first = await install("automate-seo-strategy");
    const second = await install(SECOND);
    expect(second.teamId).toBe(first.teamId);
    // openThePlan hires every role of the first entry, its writer among them.
    await openThePlan(ctx, companyId, first, "automate-seo-strategy");
    const lead = await leadOfInstall(ctx, companyId, second);
    expect((await lead.writePlan(await lead.fitted())).status).toBe(200);
    await ctx.services.interactions.accept(companyId, (await (await lead.requestApproval()).json()).id, {}, by());
    return { companyId, first, second, lead };
  }

  async function hiredRow(res: Response) {
    expect(res.status, await res.clone().text()).toBe(201);
    const [row] = await ctx.db.select().from(agents).where(eq(agents.id, ((await res.json()) as { agent: { id: string } }).agent.id));
    return row!;
  }

  it("gives a writer hired by the second lead the second function, and the second entry's title and charter", async () => {
    const { second, lead } = await twoFunctions();
    const writer = await hiredRow(await lead.hire({ roleKey: "writer", rationale: "Write the articles." }));
    expect(writer.businessFunctionId).toBe(second.businessFunctionId);
    expect(writer.title).toBe("Staff writer");
    expect(writer.charter).toContain("Writes each article against the approved outline and the style guide");
  });

  it("counts only the second function's writers to pick the model of the hire", async () => {
    const { lead } = await twoFunctions();
    const role = findSolution(SECOND)!.roles.find((candidate) => candidate.key === "writer")!;
    const models = role.models;
    // The first writer of this function runs the first model. The first function's writer does not count.
    role.models = ["haiku", "sonnet"];
    try {
      const writer = await hiredRow(await lead.hire({ roleKey: "writer", rationale: "Write the articles." }));
      expect(writer.harness?.config).toMatchObject({ model: "haiku" });
    } finally {
      role.models = models;
    }
  });

  it("runs the hire on the second lead's harness", async () => {
    const { lead } = await twoFunctions();
    await ctx.db.update(agents).set({ harness: { kind: "claude_local", config: {} } }).where(eq(agents.id, lead.lead));
    const writer = await hiredRow(await lead.hire({ roleKey: "writer", rationale: "Write the articles." }));
    expect(writer.harness?.kind).toBe("claude_local");
  });

  it("gives a hire with no roleKey by the second lead the second function", async () => {
    const { second, lead } = await twoFunctions();
    const helper = await hiredRow(await lead.hire({ role: "researcher", name: "Fact checker", rationale: "Check each claim." }));
    expect(helper.businessFunctionId).toBe(second.businessFunctionId);
  });
});
