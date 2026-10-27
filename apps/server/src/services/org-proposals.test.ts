import { ApprovalSubject, type Agent, type Approval, type GoalTreeNode, type OrgProposalHireInput, type Project, type Task, type TaskComment, type ThreadItem } from "@hindsight-os/shared";
import { aChiefAtResearch, aChiefCompanyWithAgreedOkr, defaultTeamHires, defaultTeamWorkstreams, proposeDefaultTeam, proposeProjectPlan, treeKeyResults, wakesFor } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";
import { chooseHires, hireProjectBounds as bounds, partialApprovalComment } from "./org-proposals";

/** Whole days from one calendar date to another, for the "not more than 28 days" condition of R18. */
const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
beforeEach(() => ctx.reset());
afterAll(() => ctx.close());

const decide = (companyId: string, approvalId: string, verb: "approve" | "reject" | "request-revision", decisionNote: string, approvedHires?: string[]) =>
  ctx.request("POST", `/api/v1/companies/${companyId}/approvals/${approvalId}/${verb}`, { decisionNote, ...(approvedHires ? { approvedHires } : {}) });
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

/**
 * A team proposal as one raised before P11c's operational layer existed: the objective, the hires, and no
 * `workstreams` at all.
 *
 * `propose_team` refuses a plan that carries no layer, so this cannot come through the route. It goes through the
 * approvals service and the orientation the same way the route does, which is what leaves the stage at `team`.
 */
async function proposeWithoutLayer(base: { company: { id: string }; chief: { id: string }; draft: { title: string }; conversationTaskId: string }, hires: OrgProposalHireInput[]): Promise<Approval> {
  const approval = await ctx.services.approvals.create(
    base.company.id,
    {
      kind: "org_proposal",
      title: "Team proposal",
      rationale: "The team, before the plan said how the work gets done.",
      payload: { goalId: null, conversationTaskId: base.conversationTaskId },
      // Parsed here so the defaults the route gets from Zod are on it too, and `workstreams` stays absent.
      subject: ApprovalSubject.parse({ kind: "org_proposal", objective: base.draft.title, budgetCents: 0, hires }),
      taskIds: [],
    },
    { kind: "agent", id: base.chief.id },
  );
  await ctx.services.orientation.onProposal(base.company.id, approval.id);
  return approval;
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
    // waiting for the Chief's next timer. Now every hire the plan gave work to is woken. P11c D3 makes the count one
    // per piece of work it leads, so this reads "at least one" and the layer's own test counts them.
    for (const h of hires) expect(await assignedWakes(company.id, h.id), h.name).not.toHaveLength(0);
  });

  it("approving opens one project per owned number, led by its hire, with one first task that wakes it", async () => {
    const base = await aChiefCompanyWithAgreedOkr(ctx);
    const { company, tree, keyResults, project: objectiveProject } = base;
    const proposal = await proposeWithoutLayer(base, defaultTeamHires(keyResults));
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

  /**
   * P10c R17, R18, R19. What the walk on 2026-10-24 produced: four projects named after metrics, every one of them
   * with `startDate: null` and `targetDate: null` and no deliverable, holding twenty-eight tasks by the end of the
   * evening. A project with no end is a folder, and the Boss could not tell from any of them what was owed or when.
   *
   * So approval now dates them: today, and four weeks out — or the number's own due date when that is sooner,
   * because a project cannot sensibly outlast the thing it moves. The deliverable names the number.
   */
  it("dates every project approval opens and says what it hands over", async () => {
    const base = await aChiefCompanyWithAgreedOkr(ctx);
    const { company, tree, keyResults, project: objectiveProject } = base;
    const proposal = await proposeWithoutLayer(base, defaultTeamHires(keyResults));
    const approvedOn = new Date();
    const today = approvedOn.toISOString().slice(0, 10);
    expect((await decide(company.id, proposal.id, "approve", "Go.")).status).toBe(200);

    const krs = await keyResultsOf(company.id, tree);
    const opened = (await projectsOf(company.id)).filter((p) => p.id !== objectiveProject.id);
    expect(opened).toHaveLength(krs.length);
    for (const kr of krs) {
      const project = opened.find((p) => p.keyResultId === kr.id)!;
      // R17: the work starts the day the Boss said yes, not on some date the Chief guessed.
      expect(project.startDate, kr.metric).toBe(today);
      // R18: four weeks, because the tree's numbers are all due in 2027 and a first project is not a year long.
      expect(project.targetDate, kr.metric).toBe(bounds(approvedOn, kr.dueDate).targetDate);
      expect(daysBetween(project.startDate!, project.targetDate!), kr.metric).toBeLessThanOrEqual(28);
      // R19: the deliverable names the number, so the Boss reads what this project owes him off the row.
      expect(project.deliverable).toBe(`The first reading of ${kr.metric}, and the week-one work that moves it`);
      // D5: the project holds a day, so the row says which kind of day it is. R18 chose it, and R18 stands.
      expect(project.scheduleKind, kr.metric).toBe("by_date");
      expect(project.parentProjectId).toBeNull();
    }
  });

  it("a hire that owns no number gets no project, no task and no wake: the Chief gives it work in conversation", async () => {
    const base = await aChiefCompanyWithAgreedOkr(ctx);
    const { company, keyResults, project: objectiveProject } = base;
    const owner = defaultTeamHires(keyResults)[0]!;
    const floater = { name: "Rae", title: "Producer", templateKey: "video_production", mission: "Help wherever the Chief points you.", ownsKeyResultId: null };
    const proposal = await proposeWithoutLayer(base, [owner, floater]);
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
    expect(inbox.decisions[0]).toMatchObject({
      kind: "approval",
      sentence: "org_proposal",
      params: { requester: chief.name, count: "4", objective: draft.title },
      // Three, not two: a team the Boss wants changed goes back to the Chief with his words instead of being killed.
      actions: ["approve", "decline", "request_revision"],
    });
  });

  /**
   * The gap the side-by-side of 2026-10-26 found. Paperclip approves a scope line by line and starts on what is
   * ticked; here, unticking a hire sent the Chief a message asking for a new proposal, and the Boss waited another
   * round for a team he had already chosen.
   */
  it("approving two of four hires creates those two, opens a project for each number they own, and tells the Chief who was left off", async () => {
    const base = await aChiefCompanyWithAgreedOkr(ctx);
    const { company, keyResults, conversationTaskId } = base;
    const proposal = await proposeWithoutLayer(base, defaultTeamHires(keyResults));
    const subject = proposal.subject as Extract<typeof proposal.subject, { kind: "org_proposal" }>;
    const kept = subject.hires.slice(0, 2);
    const dropped = subject.hires.slice(2);

    const res = await decide(company.id, proposal.id, "approve", "", kept.map((h) => h.name));
    expect(res.status).toBe(200);

    const hires = (await agentsOf(company.id)).filter((a) => a.role === "general");
    expect(hires.map((h) => h.name).sort()).toEqual(kept.map((h) => h.name).sort());

    // A number whose hire was left off keeps no owner, and no project is opened for it.
    const owned = new Set(kept.flatMap((h) => (h.ownsKeyResultId ? [h.ownsKeyResultId] : [])));
    const projects = (await projectsOf(company.id)).filter((p) => p.keyResultId !== null);
    expect(projects.map((p) => p.keyResultId).sort()).toEqual([...owned].sort());

    // She is woken by this approval and must not delegate to people who were never created.
    const said = (await comments(company.id, conversationTaskId)).map((c) => c.body);
    expect(said).toContain(partialApprovalComment(kept, dropped));
  });

  it("a name that is not on the proposal is refused, and hires nobody", async () => {
    const { company, token, keyResults } = await aChiefCompanyWithAgreedOkr(ctx);
    const proposal = await proposeDefaultTeam(ctx, token, keyResults);
    const res = await decide(company.id, proposal.id, "approve", "", ["Somebody Else"]);
    expect(res.status).toBe(409);
    expect((await agentsOf(company.id)).filter((a) => a.role === "general")).toHaveLength(0);
    // Still open: the Boss reads it again rather than losing the proposal to his own stale page.
    const after = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/approvals/${proposal.id}`)).json()) as { status: string };
    expect(after.status).toBe("pending");
  });
});

/**
 * D3: the Boss approves one page and the work starts. One piece of work on the plan is one project with one task in
 * it, led by the hire the plan named, with the `assigned` wake that makes it run.
 */
describe("approving the operational layer", () => {
  it("opens one project per piece of work, carrying the number it moves and the day the world fixed", async () => {
    const { company, token, keyResults, tree, project: objectiveProject } = await aChiefCompanyWithAgreedOkr(ctx);
    const hires = defaultTeamHires(keyResults);
    const streams = defaultTeamWorkstreams(keyResults, hires).map((stream, index) => (index === 0 ? { ...stream, byDate: "2027-04-01" } : stream));
    const proposal = await proposeDefaultTeam(ctx, token, keyResults, { hires, workstreams: streams });
    expect((await decide(company.id, proposal.id, "approve", "Go.")).status).toBe(200);

    const opened = (await projectsOf(company.id)).filter((p) => p.id !== objectiveProject.id);
    expect(opened).toHaveLength(streams.length);
    for (const stream of streams) {
      const project = opened.find((p) => p.name === stream.name);
      expect(project, stream.name).toBeDefined();
      expect(project).toMatchObject({ status: "active", keyResultId: stream.movesKeyResultId ?? null, deliverable: stream.deliverable });
      expect(project!.startDate).toBe(new Date().toISOString().slice(0, 10));
      expect(project!.lead?.kind).toBe("agent");
    }
    // The day the world fixed wins over the default.
    expect(opened.find((p) => p.name === streams[0]!.name)!.targetDate).toBe("2027-04-01");
    // P10c R17, R18: work that moves a number still ends, four weeks out or on the number's own date when sooner.
    const horizon = new Date();
    horizon.setUTCDate(horizon.getUTCDate() + 28);
    for (const project of opened.filter((p) => p.keyResultId !== null && p.name !== streams[0]!.name)) {
      expect(project.targetDate, project.name).not.toBeNull();
      expect(project.targetDate! <= horizon.toISOString().slice(0, 10)).toBe(true);
    }
    // The number's own objective, so the objective page shows the work under it.
    const krs = await keyResultsOf(company.id, tree);
    for (const project of opened.filter((p) => p.keyResultId !== null)) {
      expect(project.goalId).toBe(krs.find((kr) => kr.id === project.keyResultId)!.goalId);
    }
  });

  it("opens one first task per piece of work, assigned to the hire the plan named, with its wake", async () => {
    const { company, token, keyResults } = await aChiefCompanyWithAgreedOkr(ctx);
    const hires = defaultTeamHires(keyResults);
    const streams = defaultTeamWorkstreams(keyResults, hires);
    const proposal = await proposeDefaultTeam(ctx, token, keyResults, { hires, workstreams: streams });
    expect((await decide(company.id, proposal.id, "approve", "")).status).toBe(200);

    const team = (await agentsOf(company.id)).filter((a) => a.role === "general");
    const projects = await projectsOf(company.id);
    for (const stream of streams) {
      const project = projects.find((p) => p.name === stream.name)!;
      const tasks = await tasksIn(company.id, project.id);
      expect(tasks, stream.name).toHaveLength(1);
      const owner = team.find((agent) => agent.name === stream.ownerName)!;
      expect(tasks[0]).toMatchObject({ assignee: { kind: "agent", id: owner.id } });
      expect(tasks[0]!.description).toContain(stream.deliverable);
      // P10c R19: the figures the hire has to move, in the task, because it has not read the board. The target is
      // written the way a person reads it, so 1000 reads "1,000".
      const kr = keyResults.find((item) => item.id === stream.movesKeyResultId)!;
      expect(tasks[0]!.description, stream.name).toContain(kr.metric);
      expect(tasks[0]!.description, stream.name).toContain(Number(kr.target).toLocaleString("en-US", { maximumFractionDigits: 2 }));
    }
    // Every hire the plan gave work to is woken. The wake is what starts the run.
    for (const name of new Set(streams.map((stream) => stream.ownerName))) {
      const owner = team.find((agent) => agent.name === name)!;
      expect(await assignedWakes(company.id, owner.id), String(name)).not.toHaveLength(0);
    }
  });

  it("opens no first-reading project when the plan says what the work is", async () => {
    const { company, token, keyResults, project: objectiveProject } = await aChiefCompanyWithAgreedOkr(ctx);
    const proposal = await proposeDefaultTeam(ctx, token, keyResults);
    expect((await decide(company.id, proposal.id, "approve", "")).status).toBe(200);
    const opened = (await projectsOf(company.id)).filter((p) => p.id !== objectiveProject.id);
    // P10c R19's project is named after the metric. Every project here is named after a piece of work on the plan.
    expect(opened.some((p) => keyResults.some((kr) => kr.metric === p.name))).toBe(false);
    expect(opened.some((p) => p.deliverable.startsWith("The first reading of"))).toBe(false);
  });

  it("leaves a proposal written before this layer opening exactly what it used to", async () => {
    const base = await aChiefCompanyWithAgreedOkr(ctx);
    const { company, keyResults, tree, project: objectiveProject } = base;
    // No `workstreams` on the subject at all is what an approval raised before P11c carries.
    const proposal = await proposeWithoutLayer(base, defaultTeamHires(keyResults));
    expect((await decide(company.id, proposal.id, "approve", "")).status).toBe(200);
    const krs = await keyResultsOf(company.id, tree);
    const opened = (await projectsOf(company.id)).filter((p) => p.id !== objectiveProject.id);
    expect(opened).toHaveLength(krs.length);
    expect(opened.every((p) => p.keyResultId !== null)).toBe(true);
  });

  it("hands a dropped owner's work to the lead, and tells the Chief on her conversation", async () => {
    const { company, token, keyResults, conversationTaskId } = await aChiefCompanyWithAgreedOkr(ctx);
    const hires = defaultTeamHires(keyResults);
    const streams = defaultTeamWorkstreams(keyResults, hires);
    const dropped = hires.find((hire) => hire.lead !== true)!.name;
    const kept = hires.filter((hire) => hire.name !== dropped).map((hire) => hire.name);
    const proposal = await proposeDefaultTeam(ctx, token, keyResults, { hires, workstreams: streams });
    expect((await decide(company.id, proposal.id, "approve", "", kept)).status).toBe(200);

    const team = (await agentsOf(company.id)).filter((a) => a.role === "general");
    expect(team.some((agent) => agent.name === dropped)).toBe(false);
    const orphaned = streams.filter((stream) => stream.ownerName === dropped);
    expect(orphaned.length).toBeGreaterThan(0);
    const projects = await projectsOf(company.id);
    for (const stream of orphaned) {
      const project = projects.find((p) => p.name === stream.name)!;
      expect(project.lead?.kind).toBe("agent");
      expect(team.some((agent) => agent.id === project.lead!.id)).toBe(true);
    }
    const said = (await comments(company.id, conversationTaskId)).map((comment) => comment.body);
    expect(said.some((body) => body.includes(dropped) && /now lead/i.test(body))).toBe(true);
  });

  /**
   * D5 and D3: a repeating piece of work gets its routine, on its own project, with the cadence the Boss read. The
   * link from a routine to a project has existed since P6b W10 and nothing ever created one from a plan.
   */
  it("creates one routine per repeating piece of work, on that work's project, with its cadence", async () => {
    const { company, token, keyResults } = await aChiefCompanyWithAgreedOkr(ctx);
    const hires = defaultTeamHires(keyResults);
    const streams = defaultTeamWorkstreams(keyResults, hires);
    const proposal = await proposeDefaultTeam(ctx, token, keyResults, { hires, workstreams: streams });
    // The server filled `cadenceDescribes` onto the subject (Task 5); the sentence on the routine's own trigger
    // must be the one the Boss actually read, not one recomputed here.
    const subject = proposal.subject as Extract<ApprovalSubject, { kind: "org_proposal" }>;
    const repeating = (subject.workstreams ?? []).filter((stream) => stream.kind === "routine");
    expect(repeating.length).toBeGreaterThan(0);
    expect((await decide(company.id, proposal.id, "approve", "")).status).toBe(200);

    const team = (await agentsOf(company.id)).filter((a) => a.role === "general");
    const projects = await projectsOf(company.id);
    const routines = await ctx.services.routines.list(company.id);
    // One per repeating workstream, and none for the bounded ones.
    const fromPlan = routines.filter((routine) => streams.some((stream) => stream.name === routine.name));
    expect(fromPlan).toHaveLength(repeating.length);
    for (const stream of repeating) {
      const routine = fromPlan.find((r) => r.name === stream.name)!;
      const project = projects.find((p) => p.name === stream.name)!;
      expect(routine).toMatchObject({ projectId: project.id, enabled: true, skipWhenOpen: true, revisionCount: 1 });
      expect(routine.agentId).toBe(team.find((agent) => agent.name === stream.ownerName)!.id);
      expect(routine.triggers).toHaveLength(1);
      expect(routine.triggers[0]).toMatchObject({ kind: "schedule", enabled: true });
      // Task 2 made both sentences come out of the same function, so they are equal rather than merely similar.
      expect(routine.triggers[0]!.describes).toBe(stream.cadenceDescribes);
      expect(routine.nextDueAt).not.toBeNull();
      expect(routine.instructions).toContain(stream.deliverable);
    }
  });

  /**
   * A plan with nothing repeating is refused for an initiative, so the bounded case is a project shape. Its one
   * piece of work hands its deliverable over once, and nothing repeats it.
   */
  it("creates no routine for a bounded piece of work", async () => {
    const { company, token } = await aChiefAtResearch(ctx, undefined, "project");
    const approval = await proposeProjectPlan(ctx, token);
    const subject = approval.subject as Extract<ApprovalSubject, { kind: "org_proposal" }>;
    expect((subject.workstreams ?? []).every((stream) => stream.kind === "project")).toBe(true);
    expect((await decide(company.id, approval.id, "approve", "")).status).toBe(200);
    // Asserted by name rather than by count: `onboarding.ts:104` gives every company a weekly refresh routine.
    const fromPlan = (await ctx.services.routines.list(company.id)).filter((routine) => (subject.workstreams ?? []).some((stream) => stream.name === routine.name));
    expect(fromPlan).toHaveLength(0);
  });

  /**
   * D3: the Boss said this sometimes needs experimentation. A piece of work that names an open guess is that, and
   * approving the plan points the guess at the task that will settle it.
   */
  it("points the guess at the first task of the work that tests it", async () => {
    const { company, token, keyResults, chief } = await aChiefCompanyWithAgreedOkr(ctx);
    const guess = await ctx.services.evidence.recordAssumption(company.id, { statement: "Weekly posting is what returns a viewer." }, { actor: { kind: "agent", id: chief.id } });
    expect(guess.testTaskId).toBeNull();
    const hires = defaultTeamHires(keyResults);
    const streams = defaultTeamWorkstreams(keyResults, hires).map((stream, index) => (index === 0 ? { ...stream, testsAssumptionId: guess.id } : stream));
    const proposal = await proposeDefaultTeam(ctx, token, keyResults, { hires, workstreams: streams });
    expect((await decide(company.id, proposal.id, "approve", "")).status).toBe(200);

    const project = (await projectsOf(company.id)).find((p) => p.name === streams[0]!.name)!;
    const tasks = await tasksIn(company.id, project.id);
    expect(tasks).toHaveLength(1);
    const after = (await ctx.services.evidence.listAssumptions(company.id)).find((row) => row.id === guess.id)!;
    expect(after.testTaskId).toBe(tasks[0]!.id);
    expect(after.status).toBe("open");
    // The hire reads the guess in the task, because it has not read the plan.
    expect(tasks[0]!.description).toContain("Weekly posting is what returns a viewer.");
  });

  it("leaves every other guess alone", async () => {
    const { company, token, keyResults, chief } = await aChiefCompanyWithAgreedOkr(ctx);
    const untouched = await ctx.services.evidence.recordAssumption(company.id, { statement: "Nobody tests this one." }, { actor: { kind: "agent", id: chief.id } });
    const proposal = await proposeDefaultTeam(ctx, token, keyResults);
    expect((await decide(company.id, proposal.id, "approve", "")).status).toBe(200);
    expect((await ctx.services.evidence.listAssumptions(company.id)).find((row) => row.id === untouched.id)!.testTaskId).toBeNull();
  });

  /** D2 and D3: a project's plan opens the same way, with no number on any of it. */
  it("opens a project shape's work with no key result and no goal on any project", async () => {
    const { company, token } = await aChiefAtResearch(ctx, undefined, "project");
    const approval = await proposeProjectPlan(ctx, token);
    expect((await decide(company.id, approval.id, "approve", "")).status).toBe(200);
    const subject = approval.subject as Extract<ApprovalSubject, { kind: "org_proposal" }>;
    const projects = await projectsOf(company.id);
    for (const stream of subject.workstreams ?? []) {
      const project = projects.find((p) => p.name === stream.name)!;
      expect(project).toMatchObject({ keyResultId: null, goalId: null, status: "active", deliverable: stream.deliverable });
      expect(await tasksIn(company.id, project.id)).toHaveLength(1);
    }
    expect(await ctx.services.orientation.find(company.id)).toMatchObject({ stage: "running" });
  });
});

/**
 * The plan document and the objective tree were the same promise written twice: one readable and unmeasurable,
 * one measurable and unreadable, under a nav item the Boss has called useless. The proposal is both now, and it
 * is the thing he ticks.
 */
describe("the team proposal as the one page", () => {
  it("carries the agreed tree's numbers, read by the server, and the Chief's own words for what we are not doing", async () => {
    const { company, token, keyResults, tree } = await aChiefCompanyWithAgreedOkr(ctx);
    const notDoing = ["No shorts. One long video a week beats five of anything."];
    const proposal = await proposeDefaultTeam(ctx, token, keyResults, { notDoing });
    const subject = proposal.subject as Extract<typeof proposal.subject, { kind: "org_proposal" }>;

    // Every number on the agreed tree, with what the board holds for it.
    const onTree = await keyResultsOf(company.id, tree);
    expect(subject.keyResults.map((kr) => kr.id).sort()).toEqual(onTree.map((kr) => kr.id).sort());
    for (const stated of subject.keyResults) {
      const real = onTree.find((kr) => kr.id === stated.id)!;
      expect(stated).toEqual({ id: real.id, metric: real.metric, current: real.current, target: real.target, unit: real.unit, direction: real.direction, dueDate: real.dueDate });
    }
    expect(subject.notDoing).toEqual(notDoing);
  });

  /** She cannot describe a number nobody has: the numbers are the server's read, not a field she fills in. */
  it("ignores numbers the Chief sends, and takes none when she names nothing she is not doing", async () => {
    const { company, token, keyResults, tree } = await aChiefCompanyWithAgreedOkr(ctx);
    const proposal = await proposeDefaultTeam(ctx, token, keyResults, {
      keyResults: [{ id: keyResults[0]!.id, metric: "Something she made up", current: 99, target: 1, unit: "count", direction: "at_least", dueDate: "2030-01-01" }],
    });
    const subject = proposal.subject as Extract<typeof proposal.subject, { kind: "org_proposal" }>;
    expect(subject.keyResults.some((kr) => kr.metric === "Something she made up")).toBe(false);
    expect(subject.keyResults).toHaveLength((await keyResultsOf(company.id, tree)).length);
    expect(subject.notDoing).toEqual([]);
  });
});

describe("chooseHires", () => {
  const hire = (name: string, ownsKeyResultId: string | null = null) => ({ name, title: name, templateKey: null, roleKey: name, lead: false, mission: "m", ownsKeyResultId });
  const team = [hire("Ada"), hire("Theo", "kr_1"), hire("Ines")];

  it("no selection means the whole proposal", () => {
    expect(chooseHires(team, undefined)).toEqual({ hired: team, dropped: [] });
  });

  it("keeps the ticked hires in the proposal's own order and reports the rest", () => {
    const { hired, dropped } = chooseHires(team, ["Ines", "Ada"]);
    expect(hired.map((h) => h.name)).toEqual(["Ada", "Ines"]);
    expect(dropped.map((h) => h.name)).toEqual(["Theo"]);
  });

  it("refuses a name the proposal does not carry, because the proposal has changed under the operator", () => {
    expect(() => chooseHires(team, ["Ada", "Nobody"])).toThrow(/nobody called Nobody/);
  });

  it("refuses an empty team: approving nobody is a decline", () => {
    expect(() => chooseHires([], [])).toThrow();
    expect(() => chooseHires(team, [])).toThrow();
  });

  it("names the number that loses its owner, so the Chief is not told only who is missing", () => {
    expect(partialApprovalComment([hire("Ada")], [hire("Theo", "kr_1")])).toBe("Approved the team proposal without Theo. Hired: Ada. Theo owned a number, so that number has no owner now.");
    expect(partialApprovalComment([hire("Ada")], [hire("Ines")])).toBe("Approved the team proposal without Ines. Hired: Ada.");
    expect(partialApprovalComment([hire("Ada")], [hire("Theo", "kr_1"), hire("Ines", "kr_2")])).toBe(
      "Approved the team proposal without Theo, Ines. Hired: Ada. Theo, Ines owned numbers, so those numbers have no owner now.",
    );
  });
});

/**
 * P10c R18 in isolation, because the agreed-tree fixture's numbers are all due in 2027 and the branch that matters
 * most is the other one: a number due inside the month ends the project on its own date rather than four weeks out.
 */
describe("hireProjectBounds", () => {
  it("ends the first project four weeks out, or on the number's own date when that is sooner", () => {
    expect(bounds(new Date("2026-10-24T09:00:00Z"), "2027-04-01")).toEqual({ startDate: "2026-10-24", targetDate: "2026-11-21" });
    expect(bounds(new Date("2026-10-24T09:00:00Z"), "2026-11-10")).toEqual({ startDate: "2026-10-24", targetDate: "2026-11-10" });
    expect(bounds(new Date("2026-10-24T09:00:00Z"), "2026-11-21")).toEqual({ startDate: "2026-10-24", targetDate: "2026-11-21" });
    // A number that is already past does not end the project before it starts: R14 holds here too.
    expect(bounds(new Date("2026-10-24T09:00:00Z"), "2026-09-01")).toEqual({ startDate: "2026-10-24", targetDate: "2026-10-24" });
    // Across a month end and a leap day, because adding 28 to a day number is not how a calendar works.
    expect(bounds(new Date("2027-02-10T23:59:00Z"), "2027-12-31")).toEqual({ startDate: "2027-02-10", targetDate: "2027-03-10" });
  });
});
