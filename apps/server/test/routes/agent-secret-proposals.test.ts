import { eq } from "drizzle-orm";
import { companySecretProposals } from "@hindsight-os/db";
import { isNeedsYou, type BlockedReason } from "@hindsight-os/shared";
import { RUN_RESOLVED_CODES } from "../../src/services/governance-blockers";
import { aConnectionAndAgent, anAgentOnATask, wakesFor } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(() => ctx.close());
beforeEach(() => ctx.reset());

/**
 * What "the blocker is cleared" has to mean once the answer also wakes the asker. The asking agent's own run is
 * still live on the task in these fixtures, so the wake defers behind it and the runtime writes its own `deferred`
 * sentence — which `executor.releaseDeferred` lifts the moment that run ends and which asks the operator nothing.
 * So: the credential question is gone, and whatever is left is not something the operator owes an answer to.
 */
function expectNothingOwed(reason: BlockedReason | null): void {
  expect(reason?.code ?? null).not.toBe("secret_proposal_pending");
  expect(reason === null || !isNeedsYou(reason)).toBe(true);
}

describe("an agent asks for a credential", () => {
  it("raises a proposal from inside a run, and the task says what it is waiting for", async () => {
    const { company, agent, task, key } = await anAgentOnATask(ctx);
    const res = await ctx.request(
      "POST",
      "/api/v1/agents/me/secret-proposals",
      { kind: "secret", key: "FIGMA_TOKEN", name: "Figma token", justification: "The mock-up task needs read access to the file.", taskId: task.id },
      key,
    );
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ kind: "secret", status: "pending", key: "FIGMA_TOKEN", proposedByAgentId: agent.id });
    const read = await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks/${task.id}`)).json();
    expect(read).toMatchObject({ blockedReason: { code: "secret_proposal_pending", params: { key: "FIGMA_TOKEN" } } });
  });

  it("needs the claim: an agent without tools:request is refused with the sentence and the code", async () => {
    const { key } = await anAgentOnATask(ctx, { claims: { revoked: ["tools:request"] } });
    const res = await ctx.request("POST", "/api/v1/agents/me/secret-proposals", { kind: "secret", key: "FIGMA_TOKEN", name: "Figma token", justification: "x" }, key);
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: { code: "missing_claim", details: { claim: "tools:request" }, message: expect.stringContaining("ask for a credential") } });
  });

  it("asking twice for the same key is the same question, so the second is 409 and the inbox still shows one row", async () => {
    const { company, key } = await anAgentOnATask(ctx);
    await ctx.request("POST", "/api/v1/agents/me/secret-proposals", { kind: "secret", key: "FIGMA_TOKEN", name: "Figma token", justification: "x" }, key);
    const again = await ctx.request("POST", "/api/v1/agents/me/secret-proposals", { kind: "secret", key: "FIGMA_TOKEN", name: "Figma token", justification: "x" }, key);
    expect(again.status).toBe(409);
    const inbox = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/inbox`)).json()) as { decisions: Array<{ kind: string }> };
    expect(inbox.decisions.filter((d) => d.kind === "secret_proposal")).toHaveLength(1);
  });

  it("an agent may ask for a binding to a key the company already has, naming the connection", async () => {
    const { company, connection, key } = await aConnectionAndAgent(ctx);
    await ctx.services.secrets.put(company.id, "NOTION_TOKEN", "n");
    const res = await ctx.request(
      "POST",
      "/api/v1/agents/me/secret-proposals",
      { kind: "binding", key: "NOTION_TOKEN", justification: "The research task needs the workspace.", targetConnectionId: connection.id },
      key,
    );
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ kind: "binding", targetConnectionName: connection.name });
  });

  it("no route anywhere hands an agent a value", async () => {
    const { company, key } = await anAgentOnATask(ctx);
    await ctx.services.secrets.put(company.id, "NOTION_TOKEN", "super-secret-value");
    const mine = await ctx.request("GET", "/api/v1/agents/me/secrets", undefined, key);
    expect(mine.status).toBe(200);
    const body = await mine.json();
    expect(JSON.stringify(body)).not.toContain("super-secret-value");
    expect(body).toMatchObject({ items: [expect.objectContaining({ key: "NOTION_TOKEN" })] });
    // There is no sibling that returns one. The route table is the proof, not this comment.
    expect(ctx.app.routes.some((r) => /secrets\/.*\/value$/.test(r.path) && r.path.startsWith("/api/v1/agents/me"))).toBe(false);
  });
});

describe("the operator decides", () => {
  it("approving a secret proposal with a value stores it, clears the blocker, and wakes the asker", async () => {
    const { company, agent, task, key } = await anAgentOnATask(ctx);
    const proposal = (await (
      await ctx.request("POST", "/api/v1/agents/me/secret-proposals", { kind: "secret", key: "FIGMA_TOKEN", name: "Figma token", justification: "x", taskId: task.id }, key)
    ).json()) as { id: string };
    const res = await ctx.request("POST", `/api/v1/companies/${company.id}/secret-proposals/${proposal.id}/approve`, { value: "fig-live" });
    expect(res.status).toBe(200);
    expect(await ctx.services.secrets.keys(company.id)).toContain("FIGMA_TOKEN");
    const read = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks/${task.id}`)).json()) as { blockedReason: BlockedReason | null };
    expectNothingOwed(read.blockedReason);
    expect((await wakesFor(ctx, company.id, agent.id)).map((w) => w.reason)).toContain("approval_approved");
    const wake = (await wakesFor(ctx, company.id, agent.id)).find((w) => w.reason === "approval_approved")!;
    expect(wake.payload).toMatchObject({ secretProposalId: proposal.id, status: "approved", key: "FIGMA_TOKEN" });
  });

  it("approving a secret proposal without a value is 400: there is nothing to store", async () => {
    const { company, key } = await anAgentOnATask(ctx);
    const proposal = (await (
      await ctx.request("POST", "/api/v1/agents/me/secret-proposals", { kind: "secret", key: "FIGMA_TOKEN", name: "Figma token", justification: "x" }, key)
    ).json()) as { id: string };
    expect((await ctx.request("POST", `/api/v1/companies/${company.id}/secret-proposals/${proposal.id}/approve`, {})).status).toBe(400);
  });

  it("rejecting records the decision, clears the blocker, and wakes the asker so it stops waiting", async () => {
    const { company, agent, task, key } = await anAgentOnATask(ctx);
    const proposal = (await (
      await ctx.request("POST", "/api/v1/agents/me/secret-proposals", { kind: "secret", key: "FIGMA_TOKEN", name: "Figma token", justification: "x", taskId: task.id }, key)
    ).json()) as { id: string };
    expect((await ctx.request("POST", `/api/v1/companies/${company.id}/secret-proposals/${proposal.id}/reject`, {})).status).toBe(200);
    const read = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks/${task.id}`)).json()) as { blockedReason: BlockedReason | null };
    expectNothingOwed(read.blockedReason);
    expect((await wakesFor(ctx, company.id, agent.id)).length).toBeGreaterThan(0);
  });

  it("the inbox row is one sentence and two buttons, and ages like every other decision", async () => {
    const { company, key } = await anAgentOnATask(ctx);
    await ctx.request("POST", "/api/v1/agents/me/secret-proposals", { kind: "secret", key: "FIGMA_TOKEN", name: "Figma token", justification: "The mock-up task needs it." }, key);
    const inbox = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/inbox`)).json()) as {
      decisions: Array<{ kind: string; sentence: string; actions: string[]; params: Record<string, string> }>;
    };
    const row = inbox.decisions.find((d) => d.kind === "secret_proposal")!;
    expect(row.sentence).toBe("secret_proposal");
    expect(row.actions).toEqual(["answer", "decline"]);
    expect(row.params).toMatchObject({ key: "FIGMA_TOKEN" });
  });

  it("an unanswered proposal expires after its deadline and stops being a question", async () => {
    const { company, task, key } = await anAgentOnATask(ctx);
    await ctx.request("POST", "/api/v1/agents/me/secret-proposals", { kind: "secret", key: "FIGMA_TOKEN", name: "Figma token", justification: "x", taskId: task.id }, key);
    await ctx.db
      .update(companySecretProposals)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(companySecretProposals.companyId, company.id));
    await ctx.services.secretProposals.expireDue(new Date());
    const inbox = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/inbox`)).json()) as { decisions: Array<{ kind: string }> };
    expect(inbox.decisions.filter((d) => d.kind === "secret_proposal")).toHaveLength(0);
    const read = await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks/${task.id}`)).json();
    expect(read.blockedReason).toBeNull();
  });
});

describe("a stall sentence is a promise", () => {
  it("a run advancing does not clear a pending credential question", async () => {
    const { company, task, key } = await anAgentOnATask(ctx);
    await ctx.request("POST", "/api/v1/agents/me/secret-proposals", { kind: "secret", key: "FIGMA_TOKEN", name: "Figma token", justification: "x", taskId: task.id }, key);
    // What the run path does on every advance: release everything a run's own progress resolves.
    await ctx.services.governance.release(ctx.db, { companyId: company.id, taskId: task.id, codes: RUN_RESOLVED_CODES, resolvedBy: "run_advanced" });
    const read = await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks/${task.id}`)).json();
    expect(read.blockedReason).toMatchObject({ code: "secret_proposal_pending" });
  });
});
