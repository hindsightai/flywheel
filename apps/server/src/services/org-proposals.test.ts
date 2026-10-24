import type { Agent, GoalTreeNode, TaskComment, ThreadItem } from "@hindsight-os/shared";
import { aChiefCompanyWithAgreedOkr, proposeDefaultTeam, treeKeyResults, wakesFor } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
beforeEach(() => ctx.reset());
afterAll(() => ctx.close());

const decide = (companyId: string, approvalId: string, verb: "approve" | "reject" | "request-revision", decisionNote: string) => ctx.request("POST", `/api/v1/companies/${companyId}/approvals/${approvalId}/${verb}`, { decisionNote });
const agentsOf = async (companyId: string) => ((await (await ctx.request("GET", `/api/v1/companies/${companyId}/agents`)).json()) as { items: Agent[] }).items;
/** P10b: every number on the agreed tree, which is where the proposal's owners come from — the root carries none. */
const keyResultsOf = (companyId: string, tree: GoalTreeNode) => treeKeyResults(ctx, companyId, tree);
async function comments(companyId: string, taskId: string): Promise<TaskComment[]> {
  const res = await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${taskId}/thread`);
  expect(res.status).toBe(200);
  const { items } = (await res.json()) as { items: ThreadItem[] };
  return items.flatMap((item) => (item.type === "comment" ? [item.comment] : []));
}

describe("the org proposal decision (P10a Task 10)", () => {
  it("approving an org proposal hires every listed agent active, with a composed charter, reporting to the Chief, owning its key result, and wakes the Chief", async () => {
    const { company, chief, token, draft, tree, keyResults, conversationTaskId } = await aChiefCompanyWithAgreedOkr(ctx);
    const proposal = await proposeDefaultTeam(ctx, token, keyResults);
    const res = await decide(company.id, proposal.id, "approve", "");
    expect(res.status).toBe(200);
    expect(((await res.json()) as { status: string }).status).toBe("approved");

    const hires = (await agentsOf(company.id)).filter((a) => a.role === "general");
    expect(hires).toHaveLength(4);
    for (const h of hires) {
      expect(h.status).toBe("active");
      expect(h.reportsToAgentId).toBe(chief.id);
      expect(h.charter).toContain("## Your mission");
      expect(h.charter).toContain(draft.title);
    }
    // D10: every key result the proposal named an owner for has one now, and it is the hire that was named.
    const krs = await keyResultsOf(company.id, tree);
    expect(krs.length).toBeGreaterThan(0);
    expect(krs.every((k) => k.owner !== null && k.owner.kind === "agent" && hires.some((h) => h.id === k.owner!.id))).toBe(true);
    expect((await ctx.services.orientation.find(company.id))?.stage).toBe("running");

    // The Chief is woken on her conversation even though the approval links no task.
    const wakes = await wakesFor(ctx, company.id, chief.id);
    const woke = wakes.find((w) => w.reason === "approval_approved");
    expect(woke).toBeDefined();
    expect(woke?.taskId).toBe(conversationTaskId);
    // The hires got no wake: approval alone starts nobody's run.
    for (const h of hires) expect(await wakesFor(ctx, company.id, h.id)).toHaveLength(0);
  });

  it("the hires' harness is the Chief's, and their titles and names are the proposal's", async () => {
    const { company, chief, token, keyResults } = await aChiefCompanyWithAgreedOkr(ctx);
    const proposal = await proposeDefaultTeam(ctx, token, keyResults);
    expect((await decide(company.id, proposal.id, "approve", "Go.")).status).toBe(200);
    const subject = proposal.subject.kind === "org_proposal" ? proposal.subject : null;
    expect(subject).not.toBeNull();
    const hires = (await agentsOf(company.id)).filter((a) => a.role === "general");
    expect(hires.map((h) => h.name).sort()).toEqual(subject!.hires.map((h) => h.name).sort());
    expect(hires.map((h) => h.title).sort()).toEqual(subject!.hires.map((h) => h.title).sort());
    for (const h of hires) {
      expect(h.harness?.kind).toBe(chief.harness?.kind);
      // Each charter carries its own mission, and the mission is the one the Boss read on the proposal.
      const proposed = subject!.hires.find((p) => p.name === h.name)!;
      expect(h.charter).toContain(proposed.mission);
      expect(h.charter.startsWith(`# ${proposed.title}`)).toBe(true);
    }
  });

  it("declining creates nobody, keeps the stage at team, and gives the Chief the reason as a comment that wakes her", async () => {
    const { company, chief, token, tree, keyResults, conversationTaskId } = await aChiefCompanyWithAgreedOkr(ctx);
    const proposal = await proposeDefaultTeam(ctx, token, keyResults);
    const before = (await wakesFor(ctx, company.id, chief.id)).length;
    const res = await decide(company.id, proposal.id, "reject", "Too many people for a first month.");
    expect(res.status).toBe(200);
    expect(((await res.json()) as { status: string }).status).toBe("rejected");

    // D3: nothing was created; the only agent is still the Chief.
    expect((await agentsOf(company.id)).map((a) => a.id)).toEqual([chief.id]);
    expect((await ctx.services.orientation.find(company.id))?.stage).toBe("team");
    expect((await keyResultsOf(company.id, tree)).every((k) => k.owner === null)).toBe(true);

    const thread = await comments(company.id, conversationTaskId);
    const decline = thread.find((c) => c.body.includes("Too many people for a first month."));
    expect(decline).toBeDefined();
    expect(decline?.body).toBe("Declined the team proposal: Too many people for a first month.");
    expect(decline?.author).toEqual({ kind: "user", id: ctx.operator.id });
    const wakes = await wakesFor(ctx, company.id, chief.id);
    expect(wakes.length).toBeGreaterThan(before);
    expect(wakes.some((w) => w.reason === "commented" && w.taskId === conversationTaskId && (w.payload as { commentIds?: string[] }).commentIds?.includes(decline!.id))).toBe(true);
    expect(wakes.some((w) => w.reason === "approval_approved")).toBe(false);
  });

  it("an empty decline note still tells the Chief it was declined; a revision request says so, leaves the proposal open, and the next proposal withdraws it", async () => {
    const { company, token, keyResults, conversationTaskId } = await aChiefCompanyWithAgreedOkr(ctx);
    const first = await proposeDefaultTeam(ctx, token, keyResults);
    expect((await decide(company.id, first.id, "reject", "")).status).toBe(200);
    expect((await comments(company.id, conversationTaskId)).some((c) => c.body === "Declined the team proposal.")).toBe(true);

    const second = await proposeDefaultTeam(ctx, token, keyResults);
    const res = await decide(company.id, second.id, "request-revision", "Make the editor the lead.");
    expect(res.status).toBe(200);
    expect(((await res.json()) as { status: string }).status).toBe("revision_requested");
    expect((await comments(company.id, conversationTaskId)).some((c) => c.body === "Sent the team proposal back: Make the editor the lead.")).toBe(true);
    expect((await agentsOf(company.id)).filter((a) => a.role === "general")).toHaveLength(0);

    // A sent-back proposal is still decidable; the Chief's next proposal withdraws it, or an old one could hire a second team.
    const third = await proposeDefaultTeam(ctx, token, keyResults);
    const all = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/approvals?status=all`)).json()) as { items: Array<{ id: string; status: string }> };
    expect(all.items.find((a) => a.id === second.id)?.status).toBe("cancelled");
    expect(all.items.find((a) => a.id === third.id)?.status).toBe("pending");
  });

  it("the inbox row for an org proposal reads as one decision, not four", async () => {
    const { company, chief, token, draft, keyResults } = await aChiefCompanyWithAgreedOkr(ctx);
    await proposeDefaultTeam(ctx, token, keyResults);
    const inbox = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/inbox`)).json()) as { decisions: Array<Record<string, unknown>> };
    expect(inbox.decisions).toHaveLength(1);
    expect(inbox.decisions[0]).toMatchObject({ kind: "approval", sentence: "org_proposal", params: { requester: chief.name, count: "4", objective: draft.title }, actions: ["approve", "decline"] });
  });
});
