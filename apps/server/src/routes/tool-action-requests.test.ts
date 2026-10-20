import { eq } from "drizzle-orm";
import { toolActionRequests, toolInvocations } from "@hindsight-os/db";
import { isNeedsYou, type BlockedReason } from "@hindsight-os/shared";
import { RUN_RESOLVED_CODES } from "../services/governance-blockers";
import { aGrantedCatalog, aPolicy, onlyActionRequest, onlyInvocation, wakesFor } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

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

const trustRules = async (companyId: string) =>
  (await (await ctx.request("GET", `/api/v1/companies/${companyId}/tool-policies/trust-rules`)).json()) as { items: Array<{ id: string; policyType: string; selector: Record<string, unknown> }> };

describe("a call that needs the operator", () => {
  it("stops, shows the call itself on the card, and blocks the task with one sentence", async () => {
    const { company, task, key, connection } = await aGrantedCatalog(ctx, ["create_page"], { include: "create_page", withRun: true });
    await aPolicy(ctx, company.id, { name: "Ask before writing", policyType: "require_approval", selector: { riskLevel: "write" } });
    const res = await call(company.id, key, { title: "Q4 plan", parent: "roadmap" });
    expect(await res.json()).toMatchObject({ status: "awaiting_approval", message: expect.stringContaining("operator") });
    expect(ctx.fakeMcp.calls).toHaveLength(0);
    const inbox = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/inbox`)).json()) as {
      decisions: Array<{ kind: string; sentence: string; actions: string[]; approval: { kind: string; subject: Record<string, unknown> } }>;
    };
    const row = inbox.decisions.find((d) => d.kind === "tool_approval")!;
    expect(row.sentence).toBe("tool_approval");
    expect(row.actions).toEqual(["approve", "decline"]);
    expect(row.approval.kind).toBe("tool_action");
    // The card shows the call, not an identifier: the whole point of allowed enhancement 2.
    expect(row.approval.subject).toMatchObject({
      kind: "tool_call",
      toolName: "notion__create_page",
      connectionName: connection.name,
      riskLevel: "write",
      argumentsPreview: [
        { key: "title", value: "Q4 plan" },
        { key: "parent", value: "roadmap" },
      ],
    });
    const read = await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks/${task!.id}`)).json();
    expect(read.blockedReason).toMatchObject({ code: "tool_approval_pending", params: { tool: "notion__create_page" } });
  });

  it("a long argument is truncated on the card and the call still sends the whole thing", async () => {
    const { company, key } = await aGrantedCatalog(ctx, ["create_page"], { include: "create_page", withRun: true });
    await aPolicy(ctx, company.id, { name: "Ask", policyType: "require_approval", selector: { riskLevel: "write" } });
    const body = "x".repeat(2000);
    await call(company.id, key, { body });
    const request = await onlyActionRequest(ctx, company.id);
    expect(request.argumentsPreview[0]!.value).toHaveLength(500);
    ctx.fakeMcp.answer("create_page", { ok: true });
    await ctx.request("POST", `/api/v1/companies/${company.id}/tool-action-requests/${request.id}/approve`, {});
    expect(ctx.fakeMcp.calls.at(-1)!.args.body).toHaveLength(2000);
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

  it("either door reaches the same place: deciding the approval itself runs the call", async () => {
    const { company, key } = await aGrantedCatalog(ctx, ["create_page"], { include: "create_page", withRun: true });
    await aPolicy(ctx, company.id, { name: "Ask", policyType: "require_approval", selector: { riskLevel: "write" } });
    await call(company.id, key, { title: "from the approvals page" });
    const request = await onlyActionRequest(ctx, company.id);
    ctx.fakeMcp.answer("create_page", { ok: true });
    const res = await ctx.request("POST", `/api/v1/companies/${company.id}/approvals/${request.approvalId}/approve`, { decisionNote: "" });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ kind: "tool_action", status: "approved" });
    expect(ctx.fakeMcp.calls.at(-1)).toMatchObject({ name: "create_page", args: { title: "from the approvals page" } });
    expect(await onlyInvocation(ctx, company.id)).toMatchObject({ status: "succeeded" });
  });

  it("ticking Allow without asking next time leaves a rule, and the next identical call goes straight through", async () => {
    const { company, key } = await aGrantedCatalog(ctx, ["create_page"], { include: "create_page", withRun: true });
    await aPolicy(ctx, company.id, { name: "Ask", policyType: "require_approval", selector: { riskLevel: "write" } });
    await call(company.id, key, { title: "one" });
    const request = await onlyActionRequest(ctx, company.id);
    ctx.fakeMcp.answer("create_page", { ok: true });
    await ctx.request("POST", `/api/v1/companies/${company.id}/tool-action-requests/${request.id}/approve`, { rememberForThisTool: true });
    const rules = await trustRules(company.id);
    expect(rules.items).toHaveLength(1);
    expect(rules.items[0]).toMatchObject({ policyType: "trust_rule", selector: { toolName: "create_page" } });
    const second = await call(company.id, key, { title: "two" });
    expect(await second.json()).toMatchObject({ status: "ok" });
  });

  it("a remembered permission is this agent's, this connection's and this tool's, and nothing wider", async () => {
    const { company, agent, connection, key } = await aGrantedCatalog(ctx, ["create_page", "delete_page"], { defaultAction: "allow", withRun: true });
    await aPolicy(ctx, company.id, { name: "Ask", policyType: "require_approval", selector: {} });
    await call(company.id, key, { title: "one" });
    ctx.fakeMcp.answer("create_page", { ok: true });
    await ctx.request("POST", `/api/v1/companies/${company.id}/tool-action-requests/${(await onlyActionRequest(ctx, company.id)).id}/approve`, { rememberForThisTool: true });
    expect((await trustRules(company.id)).items[0]!.selector).toEqual({ agentId: agent.id, connectionId: connection.id, toolName: "create_page" });
    // The sibling tool on the very same connection is not remembered: a wider memory would widen what the agent
    // may do without asking, which is worse than asking again.
    expect(await (await ctx.request("POST", "/api/v1/agents/me/tools/notion__delete_page/call", { arguments: {} }, key)).json()).toMatchObject({ status: "awaiting_approval" });
  });

  it("a remembered permission stops applying when the tool's shape changes, and the call asks again", async () => {
    const { company, key, connection } = await aGrantedCatalog(ctx, ["create_page"], { include: "create_page", withRun: true });
    await aPolicy(ctx, company.id, { name: "Ask", policyType: "require_approval", selector: { riskLevel: "write" } });
    await call(company.id, key, {});
    ctx.fakeMcp.answer("create_page", { ok: true });
    await ctx.request("POST", `/api/v1/companies/${company.id}/tool-action-requests/${(await onlyActionRequest(ctx, company.id)).id}/approve`, { rememberForThisTool: true });
    ctx.fakeMcp.serve(connection.id, [{ name: "create_page", description: "now it also deletes things", inputSchema: {} }]);
    await ctx.request("POST", `/api/v1/companies/${company.id}/tool-connections/${connection.id}/catalog/refresh`, {});
    const after = await call(company.id, key, {});
    expect(await after.json()).toMatchObject({ status: "awaiting_approval" });
  });

  it("revoking a remembered permission makes the next call ask again", async () => {
    const { company, key } = await aGrantedCatalog(ctx, ["create_page"], { include: "create_page", withRun: true });
    await aPolicy(ctx, company.id, { name: "Ask", policyType: "require_approval", selector: { riskLevel: "write" } });
    await call(company.id, key, {});
    ctx.fakeMcp.answer("create_page", { ok: true });
    await ctx.request("POST", `/api/v1/companies/${company.id}/tool-action-requests/${(await onlyActionRequest(ctx, company.id)).id}/approve`, { rememberForThisTool: true });
    const rule = (await trustRules(company.id)).items[0]!;
    await ctx.request("POST", `/api/v1/companies/${company.id}/tool-policies/${rule.id}/revoke`, {});
    expect(await (await call(company.id, key, {})).json()).toMatchObject({ status: "awaiting_approval" });
  });

  it("an undecided request expires and stops being a question", async () => {
    const { company, task, key } = await aGrantedCatalog(ctx, ["create_page"], { include: "create_page", withRun: true });
    await aPolicy(ctx, company.id, { name: "Ask", policyType: "require_approval", selector: { riskLevel: "write" } });
    await call(company.id, key, {});
    await ctx.db.update(toolActionRequests).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(toolActionRequests.companyId, company.id));
    await ctx.services.toolActionRequests.expireDue(new Date());
    expect((await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks/${task!.id}`)).json()).blockedReason).toBeNull();
    const inbox = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/inbox`)).json()) as { decisions: Array<{ kind: string }> };
    expect(inbox.decisions.filter((d) => d.kind === "tool_approval")).toHaveLength(0);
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
