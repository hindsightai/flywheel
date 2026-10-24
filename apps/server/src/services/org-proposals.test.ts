import type { Agent, GoalTreeNode, Project, Task, TaskComment, ThreadItem } from "@hindsight-os/shared";
import { aChiefCompanyWithAgreedOkr, defaultTeamHires, proposeDefaultTeam, treeKeyResults, wakesFor } from "../test/fixtures";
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
const projectsOf = async (companyId: string) => ((await (await ctx.request("GET", `/api/v1/companies/${companyId}/projects`)).json()) as { items: Project[] }).items;
const tasksIn = async (companyId: string, projectId: string) =>
  ((await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks?projectId=${projectId}`)).json()) as { items: Task[] }).items;
const assignedWakes = async (companyId: string, agentId: string) => (await wakesFor(ctx, companyId, agentId)).filter((w) => w.reason === "assigned");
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
    // D11: approval starts the team. This assertion used to be "the hires got no wake" — the first live walk of P10a
    // approved a proposal and found an idle team, four agents on `intervalSec: 0` with nothing delegated to them,
    // waiting for the Chief's next timer. Now each hire's first task wakes it, exactly once.
    for (const h of hires) expect(await assignedWakes(company.id, h.id)).toHaveLength(1);
  });

  it("approving opens one project per owned number, led by its hire, with one first task that wakes it", async () => {
    const { company, token, tree, keyResults, project: objectiveProject } = await aChiefCompanyWithAgreedOkr(ctx);
    const proposal = await proposeDefaultTeam(ctx, token, keyResults);
    expect((await decide(company.id, proposal.id, "approve", "Go.")).status).toBe(200);

    const hires = (await agentsOf(company.id)).filter((a) => a.role === "general");
    const krs = await keyResultsOf(company.id, tree);
    const opened = (await projectsOf(company.id)).filter((p) => p.id !== objectiveProject.id);
    expect(opened).toHaveLength(krs.length);
    for (const kr of krs) {
      const owner = kr.owner;
      expect(owner?.kind).toBe("agent");
      const project = opened.find((p) => p.keyResultId === kr.id);
      expect(project, kr.metric).toBeDefined();
      // Named after the number it exists to move, on that number's own objective, keyed off the name.
      expect(project!.name).toBe(kr.metric);
      expect(project!.goalId).toBe(kr.goalId);
      expect(project!.key).toMatch(/^[A-Z]{2,6}$/);
      expect(project!.status).toBe("active");
      expect(project!.lead).toEqual({ kind: "agent", id: owner!.id });

      const tasks = await tasksIn(company.id, project!.id);
      expect(tasks, kr.metric).toHaveLength(1);
      expect(tasks[0]!.assignee).toEqual({ kind: "agent", id: owner!.id });
      expect(tasks[0]!.title).toBe(`Plan how you will move ${kr.metric}`);
      expect(tasks[0]!.description).toContain(kr.metric);
      expect(tasks[0]!.description).toContain("plan as a document");
    }
    // The numbers and the date are the key result's own, written the way a person reads them.
    const subscribers = opened.find((p) => p.name === "Subscribers")!;
    expect((await tasksIn(company.id, subscribers.id))[0]!.description).toBe(
      "Move Subscribers from 0 to 1,000 by April 1, 2027. Read the objective tree and what the company has found out so far. Your first deliverable is a plan as a document, and the tasks for your first week.",
    );
    const gear = opened.find((p) => p.name === "Gear revenue")!;
    const gearTask = (await tasksIn(company.id, gear.id))[0]!;
    expect(gearTask.description).toContain("from $0 to $500 by April 1, 2027");

    expect(hires).toHaveLength(krs.length);
    for (const h of hires) expect(await assignedWakes(company.id, h.id)).toHaveLength(1);
  });

  it("a hire that owns no number gets no project, no task and no wake: the Chief gives it work in conversation", async () => {
    const { company, token, keyResults, project: objectiveProject } = await aChiefCompanyWithAgreedOkr(ctx);
    const owner = defaultTeamHires(keyResults)[0]!;
    const floater = { name: "Rae", title: "Producer", templateKey: "video_production", mission: "Help wherever the Chief points you.", ownsKeyResultId: null };
    const proposal = await proposeDefaultTeam(ctx, token, keyResults, { hires: [owner, floater] });
    expect((await decide(company.id, proposal.id, "approve", "Go.")).status).toBe(200);

    const hires = (await agentsOf(company.id)).filter((a) => a.role === "general");
    expect(hires).toHaveLength(2);
    const rae = hires.find((h) => h.name === "Rae")!;
    const led = hires.find((h) => h.name === owner.name)!;
    const opened = (await projectsOf(company.id)).filter((p) => p.id !== objectiveProject.id);
    expect(opened).toHaveLength(1);
    expect(opened[0]!.lead).toEqual({ kind: "agent", id: led.id });
    expect(await assignedWakes(company.id, led.id)).toHaveLength(1);
    expect(await wakesFor(ctx, company.id, rae.id)).toHaveLength(0);
    const assigned = ((await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks?assignee=agent:${rae.id}`)).json()) as { items: Task[] }).items;
    expect(assigned).toHaveLength(0);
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
    const { company, chief, token, tree, keyResults, conversationTaskId, project } = await aChiefCompanyWithAgreedOkr(ctx);
    const proposal = await proposeDefaultTeam(ctx, token, keyResults);
    const before = (await wakesFor(ctx, company.id, chief.id)).length;
    const res = await decide(company.id, proposal.id, "reject", "Too many people for a first month.");
    expect(res.status).toBe(200);
    expect(((await res.json()) as { status: string }).status).toBe("rejected");

    // D3: nothing was created; the only agent is still the Chief.
    expect((await agentsOf(company.id)).map((a) => a.id)).toEqual([chief.id]);
    expect((await ctx.services.orientation.find(company.id))?.stage).toBe("team");
    expect((await keyResultsOf(company.id, tree)).every((k) => k.owner === null)).toBe(true);
    // D11 opens a project per owned number on approval only: a decline leaves the objective's project alone on the board.
    expect((await projectsOf(company.id)).map((p) => p.id)).toEqual([project.id]);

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
