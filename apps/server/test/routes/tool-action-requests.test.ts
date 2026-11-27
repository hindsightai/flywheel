import { eq, sql } from "drizzle-orm";
import { agents, businessFunctions, connectionGrants, newId, rules, taskInteractions, tasks, toolActionRequests, toolAuditEvents, toolCatalogEntries, toolConnections, toolInvocations, toolPermissions, toolPolicies } from "@hindsight-os/db";
import { vi } from "vitest";
import * as rulesRepo from "../../src/repos/rules";
import { RULE_CANNOT_ALLOW_A_TOOL, STANDARD_GUARDRAILS, isNeedsYou, type BlockedReason, type RuleList, type WaitingQueue } from "@hindsight-os/shared";
import { RUN_RESOLVED_CODES } from "../../src/services/governance-blockers";
import { NO_TOOL_CALL, TEAM_HAS_NO_FUNCTION, TOOLS_ARE_NAMED, TOOLS_NOT_READABLE, offerableToolName } from "../../src/services/tool-action-requests";
import { TOOL_SETTING_BLOCKS } from "../../src/services/rules";
import { aGrantedCatalog, aPolicy, aProfile, boundAgent, createBusinessFunctionWithNoGuardrails, createTask, createTeam, onlyActionRequest, onlyInvocation, startRun, wakesFor } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(() => ctx.close());
beforeEach(() => ctx.reset());

const call = (company: string, key: Record<string, string>, args: Record<string, unknown>) =>
  ctx.request("POST", "/api/v1/agents/me/tools/notion__create_page/call", { arguments: args }, key);

/**
 * The decided case, asserted the way Task 5 asserts it: the operator is owed nothing. Not `toBeNull`, because
 * telling the agent is part of deciding and a wake aimed at a task whose run is still going is deferred behind it —
 * which writes the runtime's own `deferred` sentence. That is a true statement about the machine and not a question
 * for anyone, so the thing to assert is that the stall the operator owned is gone and nothing new is owed.
 */
function expectNothingOwed(reason: BlockedReason | null): void {
  expect(reason?.code ?? null).not.toBe("tool_approval_pending");
  expect(reason === null || !isNeedsYou(reason)).toBe(true);
}

/** Task 3.16: the one `approve` request a held call made, with the task made for it. */
async function theHeldRequest(companyId: string) {
  const rows = await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.companyId, companyId));
  const held = rows.filter((row) => row.kind === "approve");
  if (held.length !== 1) throw new Error(`theHeldRequest: expected 1 approve request, found ${held.length}`);
  const [task] = await ctx.db.select().from(tasks).where(eq(tasks.id, held[0]!.taskId));
  return { request: held[0]!, task: task! };
}

const trustRules = async (companyId: string) =>
  (await (await ctx.request("GET", `/api/v1/companies/${companyId}/tool-policies/trust-rules`)).json()) as { items: Array<{ id: string; policyType: string; selector: Record<string, unknown> }> };

/** Task A4: the person's tool settings, as the store holds them. */
const permissionRows = (companyId: string) => ctx.db.select().from(toolPermissions).where(eq(toolPermissions.companyId, companyId));
const allowRulesOf = async (companyId: string) => (await ctx.db.select().from(rules).where(eq(rules.companyId, companyId))).filter((row) => row.effect === "allow");
/** The person sets one tool, as the Tools page will. A null function means every team. */
const setTool = (companyId: string, connectionId: string, toolName: string, permission: "allow" | "ask" | "off", businessFunctionId: string | null = null) =>
  ctx.services.toolPermissions.setPermission(ctx.db, { companyId, businessFunctionId, connectionId, toolName, permission, setBy: { kind: "person", id: ctx.operator.id } });

describe("a call that needs the operator", () => {
  it("stops, shows the call itself on the card, and blocks the task with one sentence", async () => {
    const { company, task, key, connection } = await aGrantedCatalog(ctx, ["create_page"], { include: "create_page", withRun: true });
    await aPolicy(ctx, company.id, { name: "Ask before writing", policyType: "require_approval", selector: { riskLevel: "write" } });
    const res = await call(company.id, key, { title: "Q4 plan", parent: "roadmap" });
    const held = (await res.json()) as { status: string; message: string };
    expect(held).toMatchObject({ status: "awaiting_approval", message: expect.stringContaining("operator") });
    expect(ctx.fakeMcp.calls).toHaveLength(0);
    // Task 3.16: the call waits on an `approve` request, on a task of its own, and the request shows the call itself.
    const { request, task: own } = await theHeldRequest(company.id);
    // The person reads who wants what, with the connection it runs on.
    expect(own.title.endsWith(` wants to create page in ${connection.name}`)).toBe(true);
    expect(request.title).toBe(own.title);
    // The agent alone knows why it made the call. The hold result tells it to explain on the request's task.
    expect(held.message).toContain(`Now post one comment on task ${own.identifier} with hos_add_comment, taskId ${own.id}.`);
    expect(held.message).toContain("the person is not technical");
    // Waiting on you carries the facts, so the web writes the title of an old request in words too.
    const queue = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/waiting`)).json()) as { groups: Array<{ questions: Array<{ held: unknown }> }> };
    expect(queue.groups.flatMap((group) => group.questions)[0]?.held).toMatchObject({ kind: "tool_call", tool: `${connection.name}: create page`, riskLevel: "write", runsCode: false, ruleAct: null });
    expect(own.id).not.toBe(task!.id);
    expect(request).toMatchObject({ status: "pending", taskId: own.id });
    expect(request.payload).toMatchObject({
      effect: { kind: "run_tool_call" },
      closesTask: true,
      subject: {
        kind: "tool_call",
        toolName: "notion__create_page",
        label: `${connection.name}: create page`,
        connectionName: connection.name,
        riskLevel: "write",
        argumentsPreview: [
          { key: "title", value: "Q4 plan" },
          { key: "parent", value: "roadmap" },
        ],
      },
    });
    const read = await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks/${task!.id}`)).json();
    // The sentence names what the call does, from its approval.
    expect(read.blockedReason).toMatchObject({ code: "tool_approval_pending", params: { tool: `${connection.name}: create page` } });
  });

  it("a long argument is truncated on the card and the call still sends the whole thing", async () => {
    const { company, key } = await aGrantedCatalog(ctx, ["create_page"], { include: "create_page", withRun: true });
    await aPolicy(ctx, company.id, { name: "Ask", policyType: "require_approval", selector: { riskLevel: "write" } });
    const body = "x".repeat(5000);
    await call(company.id, key, { body });
    const request = await onlyActionRequest(ctx, company.id);
    // A person reads code in full before a yes, so the card keeps 4,000 characters of one value.
    expect(request.argumentsPreview[0]!.value).toHaveLength(4000);
    ctx.fakeMcp.answer("create_page", { ok: true });
    await ctx.request("POST", `/api/v1/companies/${company.id}/tool-action-requests/${request.id}/approve`, {});
    expect(ctx.fakeMcp.calls.at(-1)!.args.body).toHaveLength(5000);
  });

  it("approving executes exactly what was approved and wakes the agent with the result waiting", async () => {
    const { company, agent, key } = await aGrantedCatalog(ctx, ["create_page"], { include: "create_page", withRun: true });
    await aPolicy(ctx, company.id, { name: "Ask", policyType: "require_approval", selector: { riskLevel: "write" } });
    await call(company.id, key, { title: "Q4 plan" });
    const request = await onlyActionRequest(ctx, company.id);
    ctx.fakeMcp.answer("create_page", { id: "page-1" });
    const res = await ctx.request("POST", `/api/v1/companies/${company.id}/tool-action-requests/${request.id}/approve`, {});
    expect(res.status).toBe(200);
    expect(ctx.fakeMcp.calls.at(-1)).toMatchObject({ name: "create_page", args: { title: "Q4 plan" } });
    const invocation = await onlyInvocation(ctx, company.id);
    expect(invocation).toMatchObject({ status: "succeeded" });
    expect((await wakesFor(ctx, company.id, agent.id)).map((w) => w.reason)).toContain("approval_approved");
    const wake = (await wakesFor(ctx, company.id, agent.id)).find((w) => w.reason === "approval_approved")!;
    expect(wake.payload).toMatchObject({ status: "executed" });
    expect(String((wake.payload as { toolName?: unknown }).toolName)).toContain("create_page");
    expect(String((wake.payload as { result?: unknown }).result)).toContain("page-1");
  });

  it("if the arguments changed between the approval and the call, nothing is sent", async () => {
    const { company, key } = await aGrantedCatalog(ctx, ["create_page"], { include: "create_page", withRun: true });
    await aPolicy(ctx, company.id, { name: "Ask", policyType: "require_approval", selector: { riskLevel: "write" } });
    await call(company.id, key, { title: "Q4 plan" });
    const request = await onlyActionRequest(ctx, company.id);
    await ctx.db.update(toolInvocations).set({ argumentsHash: "0".repeat(64) }).where(eq(toolInvocations.id, request.invocationId));
    const res = await ctx.request("POST", `/api/v1/companies/${company.id}/tool-action-requests/${request.id}/approve`, {});
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: { code: "arguments_changed" } });
    expect(ctx.fakeMcp.calls).toHaveLength(0);
  });

  it("declining records it, clears the blocker, and tells the agent so it stops waiting", async () => {
    const { company, agent, task, key } = await aGrantedCatalog(ctx, ["create_page"], { include: "create_page", withRun: true });
    await aPolicy(ctx, company.id, { name: "Ask", policyType: "require_approval", selector: { riskLevel: "write" } });
    await call(company.id, key, {});
    const request = await onlyActionRequest(ctx, company.id);
    expect((await ctx.request("POST", `/api/v1/companies/${company.id}/tool-action-requests/${request.id}/reject`, {})).status).toBe(200);
    expect(ctx.fakeMcp.calls).toHaveLength(0);
    const read = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks/${task!.id}`)).json()) as { blockedReason: BlockedReason | null };
    expectNothingOwed(read.blockedReason);
    expect((await wakesFor(ctx, company.id, agent.id)).length).toBeGreaterThan(0);
  });

  it("either door reaches the same place: approving the request runs the call once and closes its task", async () => {
    const { company, key } = await aGrantedCatalog(ctx, ["create_page"], { include: "create_page", withRun: true });
    await aPolicy(ctx, company.id, { name: "Ask", policyType: "require_approval", selector: { riskLevel: "write" } });
    await call(company.id, key, { title: "from the request" });
    const { request, task: own } = await theHeldRequest(company.id);
    ctx.fakeMcp.answer("create_page", { ok: true });
    const res = await ctx.request("POST", `/api/v1/companies/${company.id}/interactions/${request.id}/accept`, {});
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await res.json()).toMatchObject({ kind: "approve", status: "accepted", result: { effectState: "done" } });
    expect(ctx.fakeMcp.calls).toHaveLength(1);
    expect(ctx.fakeMcp.calls.at(-1)).toMatchObject({ name: "create_page", args: { title: "from the request" } });
    expect(await onlyInvocation(ctx, company.id)).toMatchObject({ status: "succeeded" });
    expect((await ctx.db.select().from(tasks).where(eq(tasks.id, own.id)))[0]?.status).toBe("done");
    // A second yes runs nothing.
    expect((await ctx.request("POST", `/api/v1/companies/${company.id}/interactions/${request.id}/accept`, {})).status).toBe(409);
    expect(ctx.fakeMcp.calls).toHaveLength(1);
  });

  it("approving through the tool door marks the request too", async () => {
    const { company, key } = await aGrantedCatalog(ctx, ["create_page"], { include: "create_page", withRun: true });
    await aPolicy(ctx, company.id, { name: "Ask", policyType: "require_approval", selector: { riskLevel: "write" } });
    await call(company.id, key, { title: "from the tool door" });
    const pending = await onlyActionRequest(ctx, company.id);
    ctx.fakeMcp.answer("create_page", { ok: true });
    expect((await ctx.request("POST", `/api/v1/companies/${company.id}/tool-action-requests/${pending.id}/approve`, {})).status).toBe(200);
    const { request, task: own } = await theHeldRequest(company.id);
    expect(request).toMatchObject({ status: "accepted", result: { effectState: "done" } });
    expect(own.status).toBe("done");
  });

  it("refusing the request sends nothing, cancels its task, and tells the agent", async () => {
    const { company, key, agent } = await aGrantedCatalog(ctx, ["create_page"], { include: "create_page", withRun: true });
    await aPolicy(ctx, company.id, { name: "Ask", policyType: "require_approval", selector: { riskLevel: "write" } });
    await call(company.id, key, { title: "no" });
    const { request, task: own } = await theHeldRequest(company.id);
    expect((await ctx.request("POST", `/api/v1/companies/${company.id}/interactions/${request.id}/reject`, { reason: "Not that page." })).status).toBe(200);
    expect(ctx.fakeMcp.calls).toHaveLength(0);
    expect((await ctx.db.select().from(tasks).where(eq(tasks.id, own.id)))[0]?.status).toBe("cancelled");
    expect((await ctx.db.select().from(toolActionRequests).where(eq(toolActionRequests.companyId, company.id)))[0]?.status).toBe("rejected");
    expect((await wakesFor(ctx, company.id, agent.id)).map((w) => w.reason)).toContain("question_answered");
    const refused = (await wakesFor(ctx, company.id, agent.id)).find((w) => w.reason === "question_answered")!;
    expect(refused.payload).toMatchObject({ status: "rejected", note: "Not that page." });
  });

  it("refuses a change asked on a held call", async () => {
    const { company, key } = await aGrantedCatalog(ctx, ["create_page"], { include: "create_page", withRun: true });
    await aPolicy(ctx, company.id, { name: "Ask", policyType: "require_approval", selector: { riskLevel: "write" } });
    await call(company.id, key, { title: "maybe" });
    const { request } = await theHeldRequest(company.id);
    expect((await ctx.request("POST", `/api/v1/companies/${company.id}/interactions/${request.id}/request-change`, { note: "Another title." })).status).toBe(409);
  });

  // Task A4: "Don't ask me again" sets the tool to Allow for the call's team. It writes no trust policy. When the
  // server knows no function for the call, it writes no row: a row for every team would widen one yes to the whole
  // organization.
  it("ticking Allow without asking next time writes no row and offers no allow when the server knows no function", async () => {
    const { company, key, connection } = await aGrantedCatalog(ctx, ["create_page"], { include: "create_page", withRun: true });
    await setTool(company.id, connection.id, "create_page", "ask");
    await call(company.id, key, { title: "one" });
    expect((await theHeldRequest(company.id)).request.payload).toMatchObject({ call: { canAllow: false, allowRuleCount: 0 } });
    const request = await onlyActionRequest(ctx, company.id);
    ctx.fakeMcp.answer("create_page", { ok: true });
    const res = await ctx.request("POST", `/api/v1/companies/${company.id}/tool-action-requests/${request.id}/approve`, { rememberForThisTool: true });
    expect(res.status).toBe(200);
    expect(ctx.fakeMcp.calls).toHaveLength(1);
    expect((await trustRules(company.id)).items).toHaveLength(0);
    expect(await permissionRows(company.id)).toEqual([expect.objectContaining({ businessFunctionId: null, toolName: "create_page", permission: "ask" })]);
    expect(await (await call(company.id, key, { title: "two" })).json()).toMatchObject({ status: "awaiting_approval" });
  });

  /** The agent on a team with one function, so a yes can write a row for that function. */
  const onATeam = async (companyId: string, agentId: string) => {
    const team = await createTeam(ctx, companyId);
    const fn = await createBusinessFunctionWithNoGuardrails(ctx, companyId, { teamId: team.id, name: "docs", slug: "docs", traits: { reviewableOutput: true, hasStages: false, owedToAPerson: false }, deliverableTypes: [] });
    await ctx.db.update(agents).set({ teamId: team.id }).where(eq(agents.id, agentId));
    return fn.id;
  };

  it("a remembered permission is this connection's and this tool's for the call's team, and nothing wider", async () => {
    const { company, agent, connection, key } = await aGrantedCatalog(ctx, ["create_page", "delete_page"], { defaultAction: "allow", withRun: true });
    const functionId = await onATeam(company.id, agent.id);
    // The person sets every tool of the connection to Ask me first, and then create_page on its own.
    await setTool(company.id, connection.id, "*", "ask", functionId);
    await setTool(company.id, connection.id, "create_page", "ask", functionId);
    await call(company.id, key, { title: "one" });
    ctx.fakeMcp.answer("create_page", { ok: true });
    await ctx.request("POST", `/api/v1/companies/${company.id}/tool-action-requests/${(await onlyActionRequest(ctx, company.id)).id}/approve`, { rememberForThisTool: true });
    expect((await permissionRows(company.id)).map((row) => ({ businessFunctionId: row.businessFunctionId, connectionId: row.connectionId, toolName: row.toolName, permission: row.permission }))).toEqual(expect.arrayContaining([{ businessFunctionId: functionId, connectionId: connection.id, toolName: "create_page", permission: "allow" }, { businessFunctionId: functionId, connectionId: connection.id, toolName: "*", permission: "ask" }]));
    expect(await permissionRows(company.id)).toHaveLength(2);
    // The sibling tool on the very same connection is not allowed: a wider memory would widen what the agent
    // may do without asking, which is worse than asking again. The * row still asks first for it.
    expect(await (await ctx.request("POST", "/api/v1/agents/me/tools/notion__delete_page/call", { arguments: {} }, key)).json()).toMatchObject({ status: "awaiting_approval" });
  });

  it("an Allow from a yes keeps applying when the tool's shape changes, because the person allowed the tool", async () => {
    const { company, agent, key, connection } = await aGrantedCatalog(ctx, ["create_page"], { include: "create_page", withRun: true });
    const functionId = await onATeam(company.id, agent.id);
    await setTool(company.id, connection.id, "create_page", "ask", functionId);
    await call(company.id, key, {});
    ctx.fakeMcp.answer("create_page", { ok: true });
    await ctx.request("POST", `/api/v1/companies/${company.id}/tool-action-requests/${(await onlyActionRequest(ctx, company.id)).id}/approve`, { rememberForThisTool: true });
    ctx.fakeMcp.serve(connection.id, [{ name: "create_page", description: "now it also writes other things", inputSchema: {} }]);
    await ctx.request("POST", `/api/v1/companies/${company.id}/tool-connections/${connection.id}/catalog/refresh`, {});
    ctx.fakeMcp.answer("create_page", { ok: true });
    const after = await call(company.id, key, {});
    expect(await after.json()).toMatchObject({ status: "ok" });
  });

  it("setting the tool back to Ask me first makes the next call ask again", async () => {
    const { company, agent, key, connection } = await aGrantedCatalog(ctx, ["create_page"], { include: "create_page", withRun: true });
    const functionId = await onATeam(company.id, agent.id);
    await setTool(company.id, connection.id, "create_page", "ask", functionId);
    await call(company.id, key, {});
    ctx.fakeMcp.answer("create_page", { ok: true });
    await ctx.request("POST", `/api/v1/companies/${company.id}/tool-action-requests/${(await onlyActionRequest(ctx, company.id)).id}/approve`, { rememberForThisTool: true });
    expect(await permissionRows(company.id)).toEqual([expect.objectContaining({ permission: "allow" })]);
    await setTool(company.id, connection.id, "create_page", "ask", functionId);
    expect(await (await call(company.id, key, {})).json()).toMatchObject({ status: "awaiting_approval" });
  });

  it("an undecided request expires and stops being a question", async () => {
    const { company, task, key } = await aGrantedCatalog(ctx, ["create_page"], { include: "create_page", withRun: true });
    await aPolicy(ctx, company.id, { name: "Ask", policyType: "require_approval", selector: { riskLevel: "write" } });
    await call(company.id, key, {});
    await ctx.db.update(toolActionRequests).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(toolActionRequests.companyId, company.id));
    await ctx.services.toolActionRequests.expireDue(new Date());
    expect((await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks/${task!.id}`)).json()).blockedReason).toBeNull();
    // The request it waited on is settled, so the inbox lists no request on the call's task.
    const inbox = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/inbox`)).json()) as { decisions: Array<{ kind: string; interaction?: { payload: { effect?: { kind: string } } } }> };
    expect(inbox.decisions.filter((d) => d.kind === "question" && d.interaction?.payload.effect?.kind === "run_tool_call")).toHaveLength(0);
  });
});

describe("a stall sentence is a promise", () => {
  it("a run advancing does not clear a pending tool approval", async () => {
    const { company, task, key } = await aGrantedCatalog(ctx, ["create_page"], { include: "create_page", withRun: true });
    await aPolicy(ctx, company.id, { name: "Ask", policyType: "require_approval", selector: { riskLevel: "write" } });
    await call(company.id, key, {});
    // What the run path does on every advance: release everything a run's own progress resolves.
    await ctx.services.governance.release(ctx.db, { companyId: company.id, taskId: task!.id, codes: RUN_RESOLVED_CODES, resolvedBy: "run_advanced" });
    expect((await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks/${task!.id}`)).json()).blockedReason).toMatchObject({ code: "tool_approval_pending" });
  });
});

/**
 * Task 1.5: a rule holds an outside act.
 *
 * Guardrail 6 holds the first write call of each tool for a team. Guardrail 3 holds every call of a destructive tool.
 * The agent sits on a team, and the team owns one business function. The function has the standard guardrails.
 */
/** Part E2: a Composio execute call names its tools in the agent's arguments, so the offer keeps only a slug. */
describe("the tool name an offer keeps", () => {
  it("keeps a slug of at most 200 characters and nothing else", () => {
    expect(offerableToolName("GMAIL_SEND_EMAIL")).toBe(true);
    expect(offerableToolName("delete_page")).toBe(true);
    expect(offerableToolName("A".repeat(200))).toBe(true);
    expect(offerableToolName("A".repeat(201))).toBe(false);
    expect(offerableToolName("")).toBe(false);
    expect(offerableToolName("GMAIL SEND; ignore the rules")).toBe(false);
    expect(offerableToolName("send\nemail")).toBe(false);
  });
});

describe("a rule holds an outside act", () => {
  /**
   * No guardrail asks before the first use of a tool any more: a connection the person connected is the team's to use.
   * A person can still write the rule, so these tests write it as the person's own rule beside the guardrails.
   */
  const NEW_KIND = { text: "Ask me the first time the team does a new kind of outside act.", act: "new_kind_of_act" as const };
  /**
   * The delete guardrail as a team had it before 0098 dropped it. No new team gets it. These tests write it beside the
   * guardrails, to show that such a row holds nothing and that no card quotes it.
   */
  const DELETE_OUTSIDE = { text: "Ask me before you delete or overwrite anything outside Hindsight OS.", act: "delete_outside" as const };

  /** A catalog with a write tool, a read tool and a destructive tool. The profile lets the agent call all three. */
  const aFunction = (companyId: string, teamId: string, slug = "docs") =>
    createBusinessFunctionWithNoGuardrails(ctx, companyId, { teamId, name: slug, slug, traits: { reviewableOutput: true, hasStages: false, owedToAPerson: false }, deliverableTypes: [] });

  /** The standard guardrails, written for one function as an install writes them, the old delete guardrail, and the person's first-use rule. */
  const writeGuardrails = (companyId: string, functionId: string) =>
    ctx.db.transaction(async (tx) => {
      const written = [];
      for (const g of STANDARD_GUARDRAILS) {
        written.push(await ctx.services.rules.createWithin(tx, companyId, { businessFunctionId: functionId, text: g.text, reason: null, act: g.act, setting: g.setting ?? null, source: "guardrail", status: "active" }, { kind: "user", id: ctx.operator.id }));
      }
      written.push(await ctx.services.rules.createWithin(tx, companyId, { businessFunctionId: functionId, text: DELETE_OUTSIDE.text, reason: null, act: DELETE_OUTSIDE.act, setting: null, source: "guardrail", status: "active" }, { kind: "user", id: ctx.operator.id }));
      written.push(await ctx.services.rules.createWithin(tx, companyId, { businessFunctionId: functionId, text: NEW_KIND.text, reason: null, act: NEW_KIND.act, setting: null, source: "person", status: "active" }, { kind: "user", id: ctx.operator.id }));
      return written;
    });

  async function aTeamWithGuardrails() {
    const built = await aGrantedCatalog(ctx, ["create_page", "search_pages", "delete_page"], { defaultAction: "allow", withRun: true });
    const team = await createTeam(ctx, built.company.id);
    const fn = await aFunction(built.company.id, team.id);
    await ctx.db.update(agents).set({ teamId: team.id }).where(eq(agents.id, built.agent.id));
    const guardrails = await writeGuardrails(built.company.id, fn.id);
    const ruleOf = (act: string) => guardrails.find((r) => r.act === act)!;
    return { ...built, teamId: team.id, functionId: fn.id, ruleOf };
  }

  const tool = (key: Record<string, string>, name: string, args: Record<string, unknown> = {}) =>
    ctx.request("POST", `/api/v1/agents/me/tools/notion__${name}/call`, { arguments: args }, key);

  const approveOnly = async (companyId: string, body: Record<string, unknown> = {}) => {
    const request = await onlyActionRequest(ctx, companyId);
    return ctx.request("POST", `/api/v1/companies/${companyId}/tool-action-requests/${request.id}/approve`, body);
  };

  it("the first write call of a tool waits, the approval names the rule, and the next call runs at once", async () => {
    const { company, key } = await aTeamWithGuardrails();
    ctx.fakeMcp.answer("create_page", { id: "page-1" });
    const first = await tool(key, "create_page", { title: "one" });
    expect(await first.json()).toMatchObject({ status: "awaiting_approval", message: expect.stringContaining(NEW_KIND.text) });
    expect(ctx.fakeMcp.calls).toHaveLength(0);
    const { request: held, task: own } = await theHeldRequest(company.id);
    expect(held.payload).toMatchObject({ detail: `The rule says: ${NEW_KIND.text}`, call: { ruleAct: "new_kind_of_act", ruleChangedDecision: true } });
    expect(own.businessFunctionId).not.toBeNull();

    expect((await approveOnly(company.id)).status).toBe(200);
    expect(ctx.fakeMcp.calls).toHaveLength(1);
    expect(ctx.fakeMcp.calls[0]).toMatchObject({ name: "create_page", args: { title: "one" } });
    // Task A4: a plain yes writes no trust policy and no Allow row. The approved request is the record that the team
    // did the act once, so the next call runs. A later setting of Ask me first still asks.
    expect((await trustRules(company.id)).items).toHaveLength(0);
    expect(await permissionRows(company.id)).toEqual([]);

    ctx.fakeMcp.answer("create_page", { id: "page-2" });
    expect(await (await tool(key, "create_page", { title: "two" })).json()).toMatchObject({ status: "ok" });
    expect(ctx.fakeMcp.calls).toHaveLength(2);
  });

  it("after one approval, another agent of the same team calls the tool with no approval", async () => {
    const { company, key, otherAgent, project, teamId } = await aTeamWithGuardrails();
    await ctx.db.update(agents).set({ teamId }).where(eq(agents.id, otherAgent.id));
    ctx.fakeMcp.answer("create_page", { ok: true });
    await tool(key, "create_page");
    expect((await approveOnly(company.id)).status).toBe(200);

    const trust = await ctx.request("PATCH", `/api/v1/companies/${company.id}/agents/${otherAgent.id}/trust`, { extraClaims: ["tools:read", "tools:use"] });
    expect(trust.status).toBe(200);
    await aProfile(ctx, company.id, { key: "writer", name: "Writer", defaultAction: "allow" }, { bindTo: otherAgent.id });
    const task = (await createTask(ctx, company.id, { title: "Write the page", projectId: project!.id, assignee: { kind: "agent", id: otherAgent.id } })) as { id: string };
    const run = await startRun(ctx, company.id, otherAgent.id, task.id);
    expect(await (await tool(boundAgent(otherAgent.apiKey.token, run.id), "create_page")).json()).toMatchObject({ status: "ok" });
  });

  it("a policy that asks first keeps asking after a yes to guardrail 6 with no tick", async () => {
    const { company, key } = await aTeamWithGuardrails();
    await aPolicy(ctx, company.id, { name: "Always ask", policyType: "require_approval", selector: { toolName: "create_page" } });
    ctx.fakeMcp.answer("create_page", { ok: true });
    expect(await (await tool(key, "create_page", { title: "one" })).json()).toMatchObject({ status: "awaiting_approval" });
    expect((await approveOnly(company.id)).status).toBe(200);
    expect((await trustRules(company.id)).items).toHaveLength(0);
    expect(await (await tool(key, "create_page", { title: "two" })).json()).toMatchObject({ status: "awaiting_approval" });
  });

  it("an ad hoc task on a team with two functions waits on the first write call", async () => {
    const built = await aGrantedCatalog(ctx, ["create_page"], { defaultAction: "allow", withRun: true });
    const team = await createTeam(ctx, built.company.id);
    await aFunction(built.company.id, team.id, "docs");
    const guarded = await aFunction(built.company.id, team.id, "notes");
    await ctx.db.update(agents).set({ teamId: team.id }).where(eq(agents.id, built.agent.id));
    // Only the second function has the guardrails. The server cannot choose a function, so the stricter set holds.
    await writeGuardrails(built.company.id, guarded.id);
    ctx.fakeMcp.answer("create_page", { ok: true });
    expect(await (await tool(built.key, "create_page")).json()).toMatchObject({ status: "awaiting_approval" });
    expect((await approveOnly(built.company.id)).status).toBe(200);
    // The record is filed under the team, so the same call finds it again.
    expect(await (await tool(built.key, "create_page")).json()).toMatchObject({ status: "ok" });
  });

  it("an agent on no team gets the guardrails of every function in the organization", async () => {
    const built = await aGrantedCatalog(ctx, ["create_page"], { defaultAction: "allow", withRun: true });
    const team = await createTeam(ctx, built.company.id);
    const fn = await aFunction(built.company.id, team.id);
    await writeGuardrails(built.company.id, fn.id);
    ctx.fakeMcp.answer("create_page", { ok: true });
    expect(await (await tool(built.key, "create_page")).json()).toMatchObject({ status: "awaiting_approval" });
  });

  it("an agent on no team, in an organization with no function, is not held", async () => {
    const built = await aGrantedCatalog(ctx, ["create_page"], { defaultAction: "allow", withRun: true });
    ctx.fakeMcp.answer("create_page", { ok: true });
    expect(await (await tool(built.key, "create_page")).json()).toMatchObject({ status: "ok" });
  });

  it("a read tool never waits", async () => {
    const { key } = await aTeamWithGuardrails();
    ctx.fakeMcp.answer("search_pages", { items: [] });
    expect(await (await tool(key, "search_pages")).json()).toMatchObject({ status: "ok" });
    expect(await (await tool(key, "search_pages")).json()).toMatchObject({ status: "ok" });
  });

  // Task A4: the permission replaces guardrail 3. A destructive tool set to Ask me first waits, and the card names
  // the setting, not the rule. Task A6 dropped the guardrail, so no team gets it now.
  it("a destructive tool set to Ask me first waits on every call, names no rule, and Don't ask again sets it to Allow", async () => {
    const { company, key, functionId, connection } = await aTeamWithGuardrails();
    await setTool(company.id, connection.id, "delete_page", "ask", functionId);
    ctx.fakeMcp.answer("delete_page", { ok: true });
    const first = (await (await tool(key, "delete_page", { id: "a" })).json()) as { message: string };
    expect(first).toMatchObject({ status: "awaiting_approval" });
    expect(first.message).not.toContain(DELETE_OUTSIDE.text);
    const { request: held, task: own } = await theHeldRequest(company.id);
    // A permission hold tells the agent to explain its call on the request's task too.
    expect(first.message).toContain(`Now post one comment on task ${own.identifier} with hos_add_comment, taskId ${own.id}.`);
    expect(held.payload).not.toHaveProperty("ruleId");
    expect(held.payload).toMatchObject({ call: { ruleAct: null, permission: { permission: "ask", source: "person" } } });
    // A person who ticks "Allow without asking next time" sets the tool to Allow for the team, with no trust policy.
    expect((await approveOnly(company.id, { rememberForThisTool: true })).status).toBe(200);
    expect(ctx.fakeMcp.calls).toHaveLength(1);
    expect((await trustRules(company.id)).items).toHaveLength(0);
    expect(await permissionRows(company.id)).toEqual([expect.objectContaining({ businessFunctionId: functionId, toolName: "delete_page", permission: "allow" })]);
    expect(await (await tool(key, "delete_page", { id: "b" })).json()).toMatchObject({ status: "ok" });
    expect(ctx.fakeMcp.calls).toHaveLength(2);
  });

  it("a yes or a no on a destructive call that the permission holds counts nothing on guardrail 3", async () => {
    const { company, key, ruleOf, connection, functionId } = await aTeamWithGuardrails();
    await setTool(company.id, connection.id, "delete_page", "ask", functionId);
    const counts = async () => (await ctx.db.select().from(rules).where(eq(rules.id, ruleOf("delete_outside").id)))[0]!;
    ctx.fakeMcp.answer("delete_page", { ok: true });
    expect(await (await tool(key, "delete_page", { id: "a" })).json()).toMatchObject({ status: "awaiting_approval" });
    expect((await approveOnly(company.id)).status).toBe(200);
    expect(await counts()).toMatchObject({ cleanInARow: 0, changesAsked: 0 });
    expect(await (await tool(key, "delete_page", { id: "b" })).json()).toMatchObject({ status: "awaiting_approval" });
    const waiting = (await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.companyId, company.id))).find((row) => row.kind === "approve" && row.status === "pending")!;
    expect((await ctx.request("POST", `/api/v1/companies/${company.id}/interactions/${waiting.id}/reject`, { reason: "Keep that page." })).status).toBe(200);
    expect(await counts()).toMatchObject({ cleanInARow: 0, changesAsked: 0 });
  });

  it("after five clean yeses on destructive calls that the permission holds, guardrail 3 offers nothing", async () => {
    const { company, key, ruleOf, connection, functionId } = await aTeamWithGuardrails();
    await setTool(company.id, connection.id, "delete_page", "ask", functionId);
    ctx.fakeMcp.answer("delete_page", { ok: true });
    for (let i = 0; i < 5; i += 1) {
      expect(await (await tool(key, "delete_page", { id: `page-${i}` })).json()).toMatchObject({ status: "awaiting_approval" });
      expect((await approveOnly(company.id)).status).toBe(200);
    }
    const hold = ruleOf("delete_outside");
    const listed = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/rules`)).json()) as { items: Array<{ id: string; offers: unknown[] }> };
    expect(listed.items.find((rule) => rule.id === hold.id)).toMatchObject({ offers: [] });
    // Part E3: Waiting on you lists no offer of the rule.
    const queue = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/waiting`)).json()) as WaitingQueue;
    expect(queue.groups.flatMap((group) => group.rules).find((rule) => rule.id === hold.id)).toBeUndefined();
  });

  /** Task A5: the rules screen writes no allow rule for a tool. It points to the tool's permission, and the permission still asks. */
  it("the rules screen refuses an allow rule for a destructive tool, and the permission still asks", async () => {
    const { company, key, ruleOf, connection, functionId } = await aTeamWithGuardrails();
    await setTool(company.id, connection.id, "delete_page", "ask", functionId);
    const hold = ruleOf("delete_outside");
    const taken = await ctx.request("POST", `/api/v1/companies/${company.id}/rules`, { businessFunctionId: hold.businessFunctionId, text: "The team may use Delete page in Notion (team) without asking.", act: null, setting: null, effect: "allow", tool: { applicationKey: "notion", connectionId: connection.id, toolName: "delete_page" } });
    expect(taken.status).toBe(400);
    expect((await taken.json()).error.message).toBe(RULE_CANNOT_ALLOW_A_TOOL);
    ctx.fakeMcp.answer("delete_page", { ok: true });
    expect(await (await tool(key, "delete_page", { id: "page-6" })).json()).toMatchObject({ status: "awaiting_approval" });
    expect(ctx.fakeMcp.calls).toHaveLength(0);
  });

  it("the stop count reads a held call with no lock, so a decision that holds the call does not make it wait", async () => {
    const { company, key, ruleOf } = await aTeamWithGuardrails();
    ctx.fakeMcp.answer("delete_page", { ok: true });
    expect(await (await tool(key, "delete_page", { id: "a" })).json()).toMatchObject({ status: "awaiting_approval" });
    const pending = await onlyActionRequest(ctx, company.id);
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    let locked!: () => void;
    const lockTaken = new Promise<void>((resolve) => (locked = resolve));
    const decision = ctx.db.transaction(async (tx) => {
      await tx.select({ id: toolActionRequests.id }).from(toolActionRequests).where(eq(toolActionRequests.id, pending.id)).for("update");
      locked();
      await held;
    });
    await lockTaken;
    const read = ctx.request("GET", `/api/v1/companies/${company.id}/rules/${ruleOf("delete_outside").id}/holding`);
    const answer = await Promise.race([read, new Promise<"waited">((resolve) => setTimeout(() => resolve("waited"), 3000))]);
    release();
    await decision;
    expect(answer).not.toBe("waited");
    // Guardrail 6 still holds the first destructive call of the tool, so the stop lets nothing go ahead.
    expect(await (answer as Response).json()).toMatchObject({ total: 0 });
  });

  it("a yes on a destructive call that the permission holds keeps no tool on guardrail 3, with or without allow", async () => {
    const { company, key, ruleOf, connection, functionId } = await aTeamWithGuardrails();
    await setTool(company.id, connection.id, "delete_page", "ask", functionId);
    const row = async () => (await ctx.db.select().from(rules).where(eq(rules.id, ruleOf("delete_outside").id)))[0]!;
    ctx.fakeMcp.answer("delete_page", { ok: true });
    expect(await (await tool(key, "delete_page", { id: "a" })).json()).toMatchObject({ status: "awaiting_approval" });
    expect((await approveOnly(company.id)).status).toBe(200);
    expect((await row()).lastApprovedTool).toBeNull();
    expect(await (await tool(key, "delete_page", { id: "b" })).json()).toMatchObject({ status: "awaiting_approval" });
    const held = (await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.companyId, company.id))).find((r) => r.kind === "approve" && r.status === "pending")!;
    expect((await ctx.request("POST", `/api/v1/companies/${company.id}/interactions/${held.id}/accept`, { allowTool: true })).status).toBe(200);
    expect((await row()).lastApprovedTool).toBeNull();
  });

  it("a change of guardrail 3 offers nothing after five yeses on calls that the permission held", async () => {
    const { company, key, ruleOf, connection, functionId } = await aTeamWithGuardrails();
    await setTool(company.id, connection.id, "delete_page", "ask", functionId);
    ctx.fakeMcp.answer("delete_page", { ok: true });
    for (let i = 0; i < 5; i += 1) {
      expect(await (await tool(key, "delete_page", { id: `page-${i}` })).json()).toMatchObject({ status: "awaiting_approval" });
      expect((await approveOnly(company.id)).status).toBe(200);
    }
    const hold = ruleOf("delete_outside");
    const listed = ((await (await ctx.request("GET", `/api/v1/companies/${company.id}/rules`)).json()) as RuleList).items.find((rule) => rule.id === hold.id)!;
    expect(listed.offers).toEqual([]);
    const changed = await ctx.request("PATCH", `/api/v1/companies/${company.id}/rules/${hold.id}`, { text: "Ask me before any page is deleted outside Hindsight OS." });
    expect(changed.status, await changed.clone().text()).toBe(200);
    const body = (await changed.json()) as { id: string; offers: unknown[] };
    expect(body.offers).toEqual([]);
  });

  it("with the tool set to Allow, a sample of one in two on guardrail 3 holds no destructive call", async () => {
    const { company, key, ruleOf, connection, functionId } = await aTeamWithGuardrails();
    const by = { kind: "user" as const, id: ctx.operator.id };
    await ctx.services.rules.drop(company.id, ruleOf("new_kind_of_act").id, by);
    await ctx.services.rules.change(company.id, ruleOf("delete_outside").id, { setting: { sampleOneIn: 2 } }, by);
    await setTool(company.id, connection.id, "delete_page", "allow", functionId);
    ctx.fakeMcp.answer("delete_page", { ok: true });
    expect(await (await tool(key, "delete_page", { id: "a" })).json()).toMatchObject({ status: "ok" });
    expect(await (await tool(key, "delete_page", { id: "b" })).json()).toMatchObject({ status: "ok" });
    expect(ctx.fakeMcp.calls).toHaveLength(2);
  });

  it("a looser sample on guardrail 3 releases no call that the permission holds, and counts nothing", async () => {
    const { company, key, ruleOf, connection, functionId } = await aTeamWithGuardrails();
    await setTool(company.id, connection.id, "delete_page", "ask", functionId);
    const by = { kind: "user" as const, id: ctx.operator.id };
    await ctx.services.rules.drop(company.id, ruleOf("new_kind_of_act").id, by);
    const sampled = await ctx.services.rules.change(company.id, ruleOf("delete_outside").id, { setting: { sampleOneIn: 2 } }, by);
    ctx.fakeMcp.answer("delete_page", { ok: true });
    expect(await (await tool(key, "delete_page", { id: "a" })).json()).toMatchObject({ status: "awaiting_approval" });
    const looser = await ctx.services.rules.change(company.id, sampled.id, { setting: { sampleOneIn: 3 } }, by);
    expect(ctx.fakeMcp.calls).toHaveLength(0);
    expect((await onlyActionRequest(ctx, company.id)).status).toBe("pending");
    expect((await ctx.db.select().from(rules).where(eq(rules.id, looser.id)))[0]).toMatchObject({ cleanInARow: 0, changesAsked: 0 });
  });

  it("a yes that allows the tool on a destructive call sets the tool to Allow for the team, and the next destructive call runs at once", async () => {
    const { company, key, connection, functionId } = await aTeamWithGuardrails();
    await setTool(company.id, connection.id, "delete_page", "ask", functionId);
    ctx.fakeMcp.answer("delete_page", { ok: true });
    expect(await (await tool(key, "delete_page", { id: "a" })).json()).toMatchObject({ status: "awaiting_approval" });
    const { request: held } = await theHeldRequest(company.id);
    expect(held.payload).toMatchObject({ call: { ruleAct: null, permission: { permission: "ask", source: "person" }, canAllow: true } });
    const res = await ctx.request("POST", `/api/v1/companies/${company.id}/interactions/${held.id}/accept`, { allowTool: true });
    expect(res.status, await res.clone().text()).toBe(200);
    expect(ctx.fakeMcp.calls).toHaveLength(1);
    expect(await allowRulesOf(company.id)).toHaveLength(0);
    expect(await permissionRows(company.id)).toEqual([expect.objectContaining({ businessFunctionId: functionId, connectionId: connection.id, toolName: "delete_page", permission: "allow", setByKind: "person" })]);
    expect(await (await tool(key, "delete_page", { id: "b" })).json()).toMatchObject({ status: "ok" });
    expect(ctx.fakeMcp.calls).toHaveLength(2);
  });

  it("with guardrail 6 dropped, the first write call runs at once", async () => {
    const { company, key, ruleOf } = await aTeamWithGuardrails();
    await ctx.services.rules.drop(company.id, ruleOf("new_kind_of_act").id, { kind: "user", id: ctx.operator.id });
    ctx.fakeMcp.answer("create_page", { ok: true });
    expect(await (await tool(key, "create_page")).json()).toMatchObject({ status: "ok" });
  });

  it("a drop of guardrail 6 runs the held call once, remembers nothing, and says that a rule change released it", async () => {
    const { company, key, ruleOf } = await aTeamWithGuardrails();
    ctx.fakeMcp.answer("create_page", { id: "page-1" });
    expect(await (await tool(key, "create_page", { title: "one" })).json()).toMatchObject({ status: "awaiting_approval" });
    const { request } = await theHeldRequest(company.id);
    await ctx.services.rules.drop(company.id, ruleOf("new_kind_of_act").id, { kind: "user", id: ctx.operator.id });
    expect(ctx.fakeMcp.calls).toHaveLength(1);
    expect(ctx.fakeMcp.calls[0]).toMatchObject({ name: "create_page", args: { title: "one" } });
    const [after] = await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.id, request.id));
    expect(after).toMatchObject({ status: "accepted", resolvedByKind: "system", result: { effectState: "done", note: "The rule was removed, so the request was approved." } });
    const [own] = await ctx.db.select().from(tasks).where(eq(tasks.id, request.taskId));
    expect(own).toMatchObject({ status: "done", resolution: "The rule was removed, so the request was approved." });
    expect((await trustRules(company.id)).items).toHaveLength(0);
    const resolved = (await ctx.db.select().from(toolAuditEvents).where(eq(toolAuditEvents.companyId, company.id))).filter((row) => row.type === "approval_resolved");
    expect(resolved).toHaveLength(1);
    expect(resolved[0]).toMatchObject({ actorKind: "system", details: { releasedByRule: true } });
  });

  it("a destructive call that the permission holds keeps waiting after guardrail 3 and a person's delete rule go, and names no rule", async () => {
    const { company, key, ruleOf, functionId, connection } = await aTeamWithGuardrails();
    await setTool(company.id, connection.id, "delete_page", "ask", functionId);
    ctx.fakeMcp.answer("delete_page", { ok: true });
    await tool(key, "delete_page", { id: "a" });
    const own = await ctx.services.rules.create(company.id, { businessFunctionId: functionId, text: "Ask me before any page is deleted.", act: "delete_outside" }, { kind: "user", id: ctx.operator.id });
    await ctx.services.rules.drop(company.id, ruleOf("delete_outside").id, { kind: "user", id: ctx.operator.id });
    await ctx.services.rules.drop(company.id, own.id, { kind: "user", id: ctx.operator.id });
    expect(ctx.fakeMcp.calls).toHaveLength(0);
    const { request } = await theHeldRequest(company.id);
    expect(request).toMatchObject({ status: "pending", payload: { call: { ruleAct: null, permission: { permission: "ask" } } } });
    expect(request.payload).not.toHaveProperty("ruleId");
  });

  it("a call that a tool setting also asks about keeps waiting after the rule goes, and names no rule", async () => {
    const { company, key, ruleOf } = await aTeamWithGuardrails();
    await aPolicy(ctx, company.id, { name: "Always ask", policyType: "require_approval", selector: { toolName: "create_page" } });
    ctx.fakeMcp.answer("create_page", { ok: true });
    expect(await (await tool(key, "create_page", { title: "one" })).json()).toMatchObject({ status: "awaiting_approval" });
    await ctx.services.rules.drop(company.id, ruleOf("new_kind_of_act").id, { kind: "user", id: ctx.operator.id });
    expect(ctx.fakeMcp.calls).toHaveLength(0);
    const { request } = await theHeldRequest(company.id);
    expect(request.status).toBe("pending");
    expect(request.payload).not.toHaveProperty("ruleId");
    expect(request.payload).toMatchObject({ call: { ruleAct: null } });
  });

  it("a tool setting that asks now keeps the call waiting after the rule goes, with no rule", async () => {
    const { company, key, ruleOf } = await aTeamWithGuardrails();
    ctx.fakeMcp.answer("create_page", { ok: true });
    expect(await (await tool(key, "create_page", { title: "one" })).json()).toMatchObject({ status: "awaiting_approval" });
    // The setting comes after the hold, so the request recorded that only the rule asked.
    await aPolicy(ctx, company.id, { name: "Always ask", policyType: "require_approval", selector: { toolName: "create_page" } });
    await ctx.services.rules.drop(company.id, ruleOf("new_kind_of_act").id, { kind: "user", id: ctx.operator.id });
    expect(ctx.fakeMcp.calls).toHaveLength(0);
    const { request } = await theHeldRequest(company.id);
    expect(request.status).toBe("pending");
    expect(request.payload).not.toHaveProperty("ruleId");
  });

  it("a rate limit that is used up keeps the call waiting after the rule goes", async () => {
    const { company, agent, key, ruleOf } = await aTeamWithGuardrails();
    const limit = await aPolicy(ctx, company.id, { name: "One page an hour", policyType: "rate_limit", selector: { toolName: "create_page" }, config: { limit: 1, windowKind: "hour", scope: "agent" } });
    ctx.fakeMcp.answer("create_page", { ok: true });
    expect(await (await tool(key, "create_page", { title: "one" })).json()).toMatchObject({ status: "awaiting_approval" });
    // The window is spent while the call waits.
    await ctx.services.toolPolicies.consume(company.id, limit.id, `agent:${agent.id}`, "hour");
    await ctx.services.rules.drop(company.id, ruleOf("new_kind_of_act").id, { kind: "user", id: ctx.operator.id });
    expect(ctx.fakeMcp.calls).toHaveLength(0);
    expect((await theHeldRequest(company.id)).request.status).toBe("pending");
  });

  it("a tool setting that blocks now refuses the call after the rule goes, and names the setting", async () => {
    const { company, key, ruleOf } = await aTeamWithGuardrails();
    ctx.fakeMcp.answer("create_page", { ok: true });
    expect(await (await tool(key, "create_page", { title: "one" })).json()).toMatchObject({ status: "awaiting_approval" });
    await aPolicy(ctx, company.id, { name: "Never create pages", policyType: "block", selector: { toolName: "create_page" } });
    await ctx.services.rules.drop(company.id, ruleOf("new_kind_of_act").id, { kind: "user", id: ctx.operator.id });
    expect(ctx.fakeMcp.calls).toHaveLength(0);
    const { request } = await theHeldRequest(company.id);
    expect(request).toMatchObject({ status: "rejected", resolvedByKind: "system", result: { effectState: "failed", effectError: TOOL_SETTING_BLOCKS } });
    const [row] = await ctx.db.select().from(toolActionRequests).where(eq(toolActionRequests.companyId, company.id));
    expect(row!.status).toBe("rejected");
  });

  /** Part B, Task B2: a person's allow rule that names the tool, on the team's function. */
  const allowRule = (companyId: string, functionId: string, connectionId: string, toolName: string) =>
    rulesRepo.insertRule(ctx.db, {
      id: newId(),
      companyId,
      businessFunctionId: functionId,
      text: `The team may call ${toolName} without asking first.`,
      reason: null,
      act: null,
      effect: "allow",
      tool: { applicationKey: "notion", connectionId, toolName },
      setting: null,
      source: "person",
      status: "active",
      createdByKind: "user",
      createdById: ctx.operator.id,
    });

  it("an allow rule that names a destructive tool lets no call through now, and the tool's Allow lets every call through", async () => {
    const { company, key, functionId, connection } = await aTeamWithGuardrails();
    await allowRule(company.id, functionId, connection.id, "delete_page");
    ctx.fakeMcp.answer("delete_page", { ok: true });
    expect(await (await tool(key, "delete_page", { id: "a" })).json()).toMatchObject({ status: "awaiting_approval" });
    await setTool(company.id, connection.id, "delete_page", "allow", functionId);
    expect(await (await tool(key, "delete_page", { id: "b" })).json()).toMatchObject({ status: "ok" });
    expect(await (await tool(key, "delete_page", { id: "c" })).json()).toMatchObject({ status: "ok" });
    expect(ctx.fakeMcp.calls).toHaveLength(2);
  });

  it("an allow rule never opens a call that a block policy closes, or one a policy asks about", async () => {
    const { company, key, functionId, connection } = await aTeamWithGuardrails();
    await allowRule(company.id, functionId, connection.id, "delete_page");
    await allowRule(company.id, functionId, connection.id, "create_page");
    await aPolicy(ctx, company.id, { name: "Never delete", policyType: "block", selector: { toolName: "delete_page" } });
    await aPolicy(ctx, company.id, { name: "Always ask", policyType: "require_approval", selector: { toolName: "create_page" } });
    expect(await (await tool(key, "delete_page", { id: "a" })).json()).toMatchObject({ status: "denied" });
    expect(await (await tool(key, "create_page", { title: "one" })).json()).toMatchObject({ status: "awaiting_approval" });
    const rows = await ctx.db.select().from(toolInvocations).where(eq(toolInvocations.companyId, company.id));
    const byTool = (name: string) => rows.find((row) => row.toolName === `notion__${name}`);
    expect(byTool("delete_page")).toMatchObject({ decision: "deny", reason: "policy_block" });
    expect(byTool("create_page")).toMatchObject({ decision: "require_approval", reason: "policy_approval" });
    expect(ctx.fakeMcp.calls).toHaveLength(0);
  });

  it("an explicit block still blocks, an allow policy that names no agent skips nothing now, and the tool's Allow skips guardrail 6", async () => {
    const { company, key, connection, functionId } = await aTeamWithGuardrails();
    await aPolicy(ctx, company.id, { name: "Never search", policyType: "block", selector: { toolName: "search_pages" } });
    expect(await (await tool(key, "search_pages")).json()).toMatchObject({ status: "denied" });
    // The policy routes refuse an allow with no agent now. A stored one, as an old version wrote it, skips nothing.
    await ctx.db.insert(toolPolicies).values({ id: newId(), companyId: company.id, name: "Pages are fine", policyType: "allow", selector: { toolName: "create_page" }, config: {} });
    ctx.fakeMcp.answer("create_page", { ok: true });
    expect(await (await tool(key, "create_page")).json()).toMatchObject({ status: "awaiting_approval" });
    await setTool(company.id, connection.id, "create_page", "allow", functionId);
    expect(await (await tool(key, "create_page")).json()).toMatchObject({ status: "ok" });
  });

  /** Part B, Task B5: a Composio connection on a team with the standard guardrails. */
  const EXECUTE = "COMPOSIO_MULTI_EXECUTE_TOOL";
  const WORKBENCH = "COMPOSIO_REMOTE_WORKBENCH";
  async function aComposioTeam(functions = 1) {
    const built = await aGrantedCatalog(ctx, [EXECUTE, WORKBENCH], { applicationKey: "composio", connectionName: "Composio (team)", defaultAction: "allow", withRun: true });
    const team = await createTeam(ctx, built.company.id);
    const functionIds: string[] = [];
    for (let n = 0; n < functions; n += 1) {
      const fn = await aFunction(built.company.id, team.id, `docs-${n}`);
      await writeGuardrails(built.company.id, fn.id);
      functionIds.push(fn.id);
    }
    await ctx.db.update(agents).set({ teamId: team.id }).where(eq(agents.id, built.agent.id));
    // Each catalog row says it destroys: the workbench runs any code, and the execute meta-tool runs any tool.
    await ctx.db.update(toolCatalogEntries).set({ riskLevel: "destructive" }).where(eq(toolCatalogEntries.connectionId, built.connection.id));
    return { ...built, functionId: functionIds[0]!, functionIds };
  }
  const composio = (key: Record<string, string>, name: string, args: Record<string, unknown>) =>
    ctx.request("POST", `/api/v1/agents/me/tools/composio__${name}/call`, { arguments: args }, key);
  const deleteMail = { tools: [{ tool_slug: "GMAIL_DELETE_MESSAGE", arguments: { id: "m-1" } }] };
  const allowRules = async (companyId: string) => (await ctx.db.select().from(rules).where(eq(rules.companyId, companyId))).filter((row) => row.effect === "allow");
  const acceptHeld = async (companyId: string, body: Record<string, unknown>) => {
    const { request } = await theHeldRequest(companyId);
    return ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${request.id}/accept`, body);
  };

  it("approve and allow on a held execute call sets Allow for the tool it runs, and the next call runs at once", async () => {
    const { company, key, connection, functionId } = await aComposioTeam();
    // The person sets every other tool of Composio to Ask me first for the team.
    await setTool(company.id, connection.id, "*", "ask", functionId);
    ctx.fakeMcp.answer(EXECUTE, { ok: true });
    expect(await (await composio(key, EXECUTE, deleteMail)).json()).toMatchObject({ status: "awaiting_approval" });
    const { request: held } = await theHeldRequest(company.id);
    // The request says at once that a yes can allow the tool, and how many rows it writes.
    expect(held.payload).toMatchObject({ call: { ruleAct: null, permission: { permission: "ask", source: "person" }, applicationKey: "composio", canAllow: true, allowRuleCount: 1, allowToolCount: 1 } });

    const res = await acceptHeld(company.id, { allowTool: true });
    expect(res.status, await res.clone().text()).toBe(200);
    expect(ctx.fakeMcp.calls).toHaveLength(1);
    expect(await allowRules(company.id)).toHaveLength(0);
    const written = (await permissionRows(company.id)).filter((row) => row.toolName !== "*");
    expect(written).toEqual([expect.objectContaining({ businessFunctionId: functionId, connectionId: connection.id, toolName: "GMAIL_DELETE_MESSAGE", permission: "allow", setByKind: "person", setById: ctx.operator.id })]);
    expect((await trustRules(company.id)).items).toHaveLength(0);
    const events = await ctx.db.select().from(toolAuditEvents).where(eq(toolAuditEvents.companyId, company.id));
    expect(events.find((event) => event.type === "permission_set")?.details).toMatchObject({ permission: "allow", toolName: "GMAIL_DELETE_MESSAGE", businessFunctionId: functionId });

    // The same tool on the same connection runs at once.
    expect(await (await composio(key, EXECUTE, { tools: [{ tool_slug: "GMAIL_DELETE_MESSAGE", arguments: { id: "m-2" } }] })).json()).toMatchObject({ status: "ok" });
    expect(ctx.fakeMcp.calls).toHaveLength(2);
    // Another Composio tool still waits, because the * row asks first.
    expect(await (await composio(key, EXECUTE, { tools: [{ tool_slug: "SLACK_DELETE_MESSAGE", arguments: { id: "s-1" } }] })).json()).toMatchObject({ status: "awaiting_approval" });
    expect(ctx.fakeMcp.calls).toHaveLength(2);
  });

  it("approve and allow on a held code call sets Allow for the code tool, and the next code call runs at once", async () => {
    const { company, key, connection, functionId } = await aComposioTeam();
    ctx.fakeMcp.answer(WORKBENCH, { ok: true });
    expect(await (await composio(key, WORKBENCH, { code_to_execute: "print(1)" })).json()).toMatchObject({ status: "awaiting_approval" });
    const res = await ctx.request("POST", `/api/v1/companies/${company.id}/tool-action-requests/${(await onlyActionRequest(ctx, company.id)).id}/approve`, { allowTool: true });
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await allowRules(company.id)).toHaveLength(0);
    expect(await permissionRows(company.id)).toEqual([expect.objectContaining({ businessFunctionId: functionId, connectionId: connection.id, toolName: WORKBENCH, permission: "allow" })]);
    expect(await (await composio(key, WORKBENCH, { code_to_execute: "print(2)" })).json()).toMatchObject({ status: "ok" });
    expect(ctx.fakeMcp.calls).toHaveLength(2);
    // The execute meta-tool is another tool, and it still waits.
    expect(await (await composio(key, EXECUTE, deleteMail)).json()).toMatchObject({ status: "awaiting_approval" });
  });

  it("sets the Allow even when the call fails upstream", async () => {
    const { company, key } = await aComposioTeam();
    ctx.fakeMcp.fail(EXECUTE, new Error("upstream down"));
    await composio(key, EXECUTE, deleteMail);
    expect((await acceptHeld(company.id, { allowTool: true })).status).toBe(200);
    expect(await onlyInvocation(ctx, company.id)).toMatchObject({ status: "failed" });
    expect(await permissionRows(company.id)).toHaveLength(1);
  });

  it("with allow and remember both set, writes one Allow row, no allow rule and no trust policy", async () => {
    const { company, key, functionId } = await aTeamWithGuardrails();
    ctx.fakeMcp.answer("create_page", { ok: true });
    await tool(key, "create_page", { title: "one" });
    expect((await approveOnly(company.id, { allowTool: true, rememberForThisTool: true })).status).toBe(200);
    expect(await allowRules(company.id)).toHaveLength(0);
    expect(await permissionRows(company.id)).toEqual([expect.objectContaining({ businessFunctionId: functionId, toolName: "create_page", permission: "allow" })]);
    expect((await trustRules(company.id)).items).toHaveLength(0);
  });

  it("refuses allow on a call that a tool setting asks about, and runs nothing", async () => {
    const { company, key } = await aTeamWithGuardrails();
    await aPolicy(ctx, company.id, { name: "Always ask", policyType: "require_approval", selector: { toolName: "create_page" } });
    await tool(key, "create_page", { title: "one" });
    expect((await theHeldRequest(company.id)).request.payload).toMatchObject({ call: { canAllow: false, allowRuleCount: 0 } });
    const res = await approveOnly(company.id, { allowTool: true });
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toBe("A tool setting asks first. Change it in Tools.");
    expect(ctx.fakeMcp.calls).toHaveLength(0);
    expect(await allowRules(company.id)).toHaveLength(0);
    expect((await onlyActionRequest(ctx, company.id)).status).toBe("pending");
  });

  it("refuses allow on a request that is not a held tool call", async () => {
    const { company, agent, task } = await aGrantedCatalog(ctx, ["create_page"], { withRun: true });
    const request = await ctx.db.transaction((tx) => ctx.services.interactions.requestApprovalWithin(tx, company.id, task!.id, { title: "Post the launch note", detail: "It is ready." }, { kind: "agent", id: agent.id }));
    const res = await ctx.request("POST", `/api/v1/companies/${company.id}/interactions/${request.id}/accept`, { allowTool: true });
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toBe("Only a held tool call can allow its tool.");
  });

  it("on a team with two functions, sets Allow for each function and none for the organization", async () => {
    const { company, key, functionIds } = await aComposioTeam(2);
    ctx.fakeMcp.answer(EXECUTE, { ok: true });
    await composio(key, EXECUTE, deleteMail);
    const { request: held } = await theHeldRequest(company.id);
    expect(held.payload).toMatchObject({ call: { scopeKey: expect.stringMatching(/^team:/), scopeFunctionIds: [...functionIds].sort(), canAllow: true, allowRuleCount: 2, allowToolCount: 1 } });
    expect((await acceptHeld(company.id, { allowTool: true })).status).toBe(200);
    const written = await permissionRows(company.id);
    expect(written.map((row) => row.businessFunctionId).sort()).toEqual([...functionIds].sort());
    expect(written.every((row) => row.toolName === "GMAIL_DELETE_MESSAGE" && row.permission === "allow")).toBe(true);
  });

  it("an execute call that names two tools sets Allow for both", async () => {
    const { company, key } = await aComposioTeam();
    ctx.fakeMcp.answer(EXECUTE, { ok: true });
    await composio(key, EXECUTE, { tools: [{ tool_slug: "GMAIL_DELETE_MESSAGE" }, { tool_slug: "SLACK_DELETE_MESSAGE" }] });
    expect((await theHeldRequest(company.id)).request.payload).toMatchObject({ call: { canAllow: true, allowRuleCount: 2, allowToolCount: 2 } });
    expect((await acceptHeld(company.id, { allowTool: true })).status).toBe(200);
    expect((await permissionRows(company.id)).map((row) => row.toolName).sort()).toEqual(["GMAIL_DELETE_MESSAGE", "SLACK_DELETE_MESSAGE"]);
  });

  it("sets Allow for each tool of the call, though an allow rule names one of them, and writes no rule", async () => {
    const { company, key, connection, functionId } = await aComposioTeam();
    await rulesRepo.insertRule(ctx.db, { id: newId(), companyId: company.id, businessFunctionId: functionId, text: "The team may delete mail.", reason: null, act: null, effect: "allow", tool: { applicationKey: "composio", connectionId: connection.id, toolName: "GMAIL_DELETE_MESSAGE" }, setting: null, source: "person", status: "active", createdByKind: "user", createdById: ctx.operator.id });
    ctx.fakeMcp.answer(EXECUTE, { ok: true });
    await composio(key, EXECUTE, { tools: [{ tool_slug: "GMAIL_DELETE_MESSAGE" }, { tool_slug: "SLACK_DELETE_MESSAGE" }] });
    expect((await acceptHeld(company.id, { allowTool: true })).status).toBe(200);
    expect((await allowRules(company.id)).map((row) => (row.tool as { toolName: string }).toolName)).toEqual(["GMAIL_DELETE_MESSAGE"]);
    expect((await permissionRows(company.id)).map((row) => row.toolName).sort()).toEqual(["GMAIL_DELETE_MESSAGE", "SLACK_DELETE_MESSAGE"]);
  });

  it("sets Allow for the tool though a wider allow rule names every tool of the connection", async () => {
    const { company, key, connection, functionId } = await aComposioTeam();
    ctx.fakeMcp.answer(EXECUTE, { ok: true });
    await composio(key, EXECUTE, deleteMail);
    // The person writes a rule for every tool of the connection while the call waits. The rule changes no call now.
    await rulesRepo.insertRule(ctx.db, { id: newId(), companyId: company.id, businessFunctionId: functionId, text: "The team may use every tool in Composio.", reason: null, act: null, effect: "allow", tool: { applicationKey: "composio", connectionId: connection.id, toolName: null }, setting: null, source: "person", status: "active", createdByKind: "user", createdById: ctx.operator.id });
    expect((await acceptHeld(company.id, { allowTool: true })).status).toBe(200);
    expect(ctx.fakeMcp.calls).toHaveLength(1);
    expect((await allowRules(company.id)).map((row) => (row.tool as { toolName: string | null }).toolName)).toEqual([null]);
    expect((await permissionRows(company.id)).map((row) => row.toolName)).toEqual(["GMAIL_DELETE_MESSAGE"]);
  });

  it("refuses allow for a team that has no function now, writes no rule for the organization, and runs nothing", async () => {
    const { company, key, functionIds } = await aComposioTeam(2);
    await composio(key, EXECUTE, deleteMail);
    const { request } = await theHeldRequest(company.id);
    // An old payload has no list of functions. The functions moved to another team since the call was held.
    await ctx.db.update(taskInteractions).set({ payload: sql`${taskInteractions.payload} #- '{call,scopeFunctionIds}'` }).where(eq(taskInteractions.id, request.id));
    const other = await createTeam(ctx, company.id, { name: "Other", slug: "other" });
    for (const id of functionIds) await ctx.db.update(businessFunctions).set({ teamId: other.id }).where(eq(businessFunctions.id, id));
    const res = await approveOnly(company.id, { allowTool: true });
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toBe(TEAM_HAS_NO_FUNCTION);
    expect(ctx.fakeMcp.calls).toHaveLength(0);
    expect(await allowRules(company.id)).toHaveLength(0);
  });

  it("the same tool on another connection still waits after an allow", async () => {
    const { company, key, connection, functionId } = await aComposioTeam();
    await setTool(company.id, connection.id, "*", "ask", functionId);
    ctx.fakeMcp.answer(EXECUTE, { ok: true });
    await composio(key, EXECUTE, deleteMail);
    expect((await acceptHeld(company.id, { allowTool: true })).status).toBe(200);
    // Another connection of the same application now serves the tool.
    const [first] = await ctx.db.select().from(toolConnections).where(eq(toolConnections.companyId, company.id));
    const otherId = newId();
    await ctx.db.insert(toolConnections).values({ ...first!, id: otherId, name: "Composio (other)" });
    await ctx.db.insert(connectionGrants).values({ id: newId(), companyId: company.id, connectionId: otherId, kind: "organization", agentId: null, status: "active" });
    await ctx.db.update(toolCatalogEntries).set({ connectionId: otherId }).where(eq(toolCatalogEntries.connectionId, first!.id));
    // The person sets every other tool of the other connection to Ask me first. The Allow of the first connection does not reach it.
    await setTool(company.id, otherId, "*", "ask", functionId);
    expect(await (await composio(key, EXECUTE, deleteMail)).json()).toMatchObject({ status: "awaiting_approval" });
    expect(ctx.fakeMcp.calls).toHaveLength(1);
  });

  /**
   * MYORGA-626, 2026-11-20: a call with one brace missing went to the person as a delete, again and again. The
   * server now refuses a call whose tools it cannot read, before any rule reads it, and tells the agent why.
   */
  it("refuses an execute call whose tools the server cannot read, runs nothing and asks nobody", async () => {
    const { company, key } = await aComposioTeam();
    for (const args of [{ tools: [{ tool_slug: 5 }] }, { tools: '[{"tool_slug":"GMAIL_SEND_EMAIL","arguments":{"to":{"a":1}}]' }]) {
      const answer = (await (await composio(key, EXECUTE, args)).json()) as { status: string; message: string };
      expect(answer).toMatchObject({ status: "denied", message: expect.stringContaining("valid JSON") });
    }
    expect(ctx.fakeMcp.calls).toHaveLength(0);
    const pending = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/tool-action-requests?status=pending`)).json()) as { items: unknown[] };
    expect(pending.items).toHaveLength(0);
    expect(await allowRules(company.id)).toHaveLength(0);
  });

  it("a rule for every tool of the connection passes no call now, and a * row Allow passes a call that names a tool which deletes", async () => {
    const { company, key, connection, functionId } = await aComposioTeam();
    await ctx.db.transaction((tx) =>
      ctx.services.rules.createWithin(tx, company.id, { businessFunctionId: functionId, text: "The team may use every tool of Composio (team) without asking.", reason: null, act: null, setting: null, effect: "allow", tool: { applicationKey: "composio", connectionId: connection.id, toolName: null }, source: "person", status: "active" }, { kind: "user", id: ctx.operator.id }),
    );
    ctx.fakeMcp.answer(EXECUTE, { ok: true });
    expect(await (await composio(key, EXECUTE, deleteMail)).json()).toMatchObject({ status: "awaiting_approval" });
    await setTool(company.id, connection.id, "*", "allow", functionId);
    expect(await (await composio(key, EXECUTE, { tools: [{ tool_slug: "GMAIL_DELETE_MESSAGE", arguments: { id: "m-2" } }] })).json()).toMatchObject({ status: "ok" });
    expect(ctx.fakeMcp.calls).toHaveLength(1);
  });

  it("refuses allow every tool of the connection on a call that names its tools, and runs nothing", async () => {
    const { company, key } = await aComposioTeam();
    await composio(key, EXECUTE, deleteMail);
    expect((await theHeldRequest(company.id)).request.payload).toMatchObject({ call: { canAllow: true, canAllowConnection: false } });
    const res = await acceptHeld(company.id, { allowConnection: true });
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toBe(TOOLS_ARE_NAMED);
    expect(ctx.fakeMcp.calls).toHaveLength(0);
    expect(await allowRules(company.id)).toHaveLength(0);
  });

  it("refuses allow on a request whose payload records no tool call", async () => {
    const { company, key } = await aComposioTeam();
    await composio(key, EXECUTE, deleteMail);
    const { request } = await theHeldRequest(company.id);
    await ctx.db.update(taskInteractions).set({ payload: sql`${taskInteractions.payload} - 'call'` }).where(eq(taskInteractions.id, request.id));
    const res = await approveOnly(company.id, { allowTool: true });
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toBe(NO_TOOL_CALL);
    expect(ctx.fakeMcp.calls).toHaveLength(0);
  });

  it("keeps the yes when the Allow rows fail to write, and audits no row", async () => {
    const { company, key } = await aComposioTeam();
    ctx.fakeMcp.answer(EXECUTE, { ok: true });
    await composio(key, EXECUTE, deleteMail);
    const spy = vi.spyOn(ctx.services.toolPermissions, "setPermission").mockRejectedValueOnce(new Error("store down"));
    try {
      expect((await acceptHeld(company.id, { allowTool: true })).status).toBe(200);
    } finally {
      spy.mockRestore();
    }
    expect(ctx.fakeMcp.calls).toHaveLength(1);
    expect(await onlyInvocation(ctx, company.id)).toMatchObject({ status: "succeeded" });
    expect(await permissionRows(company.id)).toHaveLength(0);
    const events = await ctx.db.select().from(toolAuditEvents).where(eq(toolAuditEvents.companyId, company.id));
    expect(events.some((event) => event.type === "permission_set")).toBe(false);
  });
});
