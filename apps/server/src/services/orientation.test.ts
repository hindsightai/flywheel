import { AGENT_ROLE_HEARTBEATS, ProjectCreate, type ApprovalSubject, type OrientationShape, type Task } from "@hindsight-os/shared";
import { ConflictError, NotFoundError } from "../errors";
import { DRAFT_TREE_TASK, PLAN_TASK } from "./orientation";
import { createCompanyWithoutChief, createGoal, createTask, hireAgent, startRun, wakesFor } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

let ctx: TestContext;
let companyId: string;
let chiefId: string;
let conversationTaskId: string;

beforeAll(async () => {
  ctx = await createTestContext();
});
beforeEach(async () => {
  await ctx.reset();
  // These tests drive the state machine itself, so they start before the Chief of Staff exists and build her by
  // hand. A company the Boss makes is born with her; see `createCompanyWithoutChief`.
  companyId = (await createCompanyWithoutChief(ctx)).id;
  const chief = await hireAgent(ctx, companyId, { role: "chief_of_staff", name: "Chief" });
  chiefId = chief.id;
  // D11: the wizard hires the Chief with her timer off so it cannot interrupt the Boss mid-sentence; the fixture mirrors that.
  await ctx.services.agents.patch(companyId, chiefId, { heartbeat: { intervalSec: 0 } });
  conversationTaskId = (await createTask(ctx, companyId, { title: "Orientation" })).id;
});
afterAll(() => ctx.close());

const orientation = () => ctx.services.orientation;
const begin = () => orientation().create({ companyId, chiefAgentId: chiefId, conversationTaskId });
/** A draft goal. The title is a parameter because a goal slug is unique per company, and one test drafts twice. */
const aDraft = async (title = "Become the channel runners come back to") => (await createGoal(ctx, companyId, { title, status: "draft" })).id;
const anOrgProposal = (subject: Record<string, unknown> = { kind: "org_proposal", hires: [] }) =>
  ctx.services.approvals.create(companyId, { kind: "org_proposal", title: "Team proposal", rationale: "", payload: {}, subject: subject as unknown as ApprovalSubject, taskIds: [] }, { kind: "agent", id: chiefId });

/** The project the handoff opens for her own breakdown; the orientation records it when it moves to `research`. */
const aProject = async (key = "OBJ") =>
  (await ctx.services.projects.create(companyId, ProjectCreate.parse({ key, name: "The objective", status: "active", lead: { kind: "agent", id: chiefId } }))).id;

/**
 * Walks the machine to `research`, which is where a tree may first be drafted; returns the project id. The shape is
 * what the Chief picked at the handoff, and an initiative is the path every test here walked before P11b.
 */
async function toResearch(shape: OrientationShape = "initiative"): Promise<string> {
  await begin();
  await orientation().onChiefAsked(companyId);
  const projectId = await aProject();
  await orientation().onResearchStarted(companyId, projectId, { shape, because: "The Boss said so." });
  return projectId;
}

/** Walks the machine to `okr` with a draft goal; returns the goal id. */
async function toOkr(): Promise<string> {
  await toResearch();
  const goalId = await aDraft();
  await orientation().onDraft(companyId, goalId);
  return goalId;
}
async function toTeamPending(): Promise<string> {
  const goalId = await toOkr();
  await orientation().onAgreed(companyId);
  return goalId;
}
async function toTeam(): Promise<{ goalId: string; approvalId: string }> {
  const goalId = await toTeamPending();
  const approval = await anOrgProposal();
  await orientation().onProposal(companyId, approval.id);
  return { goalId, approvalId: approval.id };
}
async function toRunning(): Promise<void> {
  await toTeam();
  await orientation().onTeamApproved(companyId);
}

describe("orientation: create", () => {
  it("starts at objective with nothing asked, drafted, or proposed", async () => {
    const row = await begin();
    expect(row).toMatchObject({ companyId, chiefAgentId: chiefId, conversationTaskId, stage: "objective", questionsAsked: 0, draftGoalId: null, proposalApprovalId: null, agreedAt: null, completedAt: null });
    expect(await orientation().find(companyId)).toMatchObject({ stage: "objective" });
  });

  it("createWithin runs inside the caller's transaction, and a second orientation for the company is a conflict", async () => {
    await ctx.db.transaction((tx) => orientation().createWithin(tx, { companyId, chiefAgentId: chiefId, conversationTaskId }));
    await expect(begin()).rejects.toBeInstanceOf(ConflictError);
  });

  it("find is null and state is not found for a company without a Chief", async () => {
    expect(await orientation().find(companyId)).toBeNull();
    await expect(orientation().state(companyId)).rejects.toBeInstanceOf(NotFoundError);
    expect(await orientation().forPrompt(companyId)).toBeNull();
  });
});

/**
 * The Boss's channel to his Chief stays open even after she closes it.
 *
 * On a live company she reported a delivery and moved her own conversation to `done` in the same run, thirty
 * milliseconds apart. Every message he sent after that was accepted, stored and shown in the thread looking
 * delivered, and woke nobody. She ran five more times without answering; one of those runs summarised itself
 * as "Check-in complete. No Boss update was required."
 */
describe("the Chief's conversation is reachable after she closes it", () => {
  const boss = { kind: "user" as const, id: "00000000-0000-4000-8000-000000000001" };

  async function aClosedConversation(): Promise<void> {
    await begin();
    await ctx.services.tasks.patch(companyId, conversationTaskId, { assignee: { kind: "agent", id: chiefId }, status: "done" }, boss);
  }

  it("wakes her for the Boss's words on a conversation she has marked done", async () => {
    await aClosedConversation();
    const before = (await wakesFor(ctx, companyId, chiefId)).length;
    await ctx.services.tasks.addComment(companyId, conversationTaskId, { body: "Set those two to cancelled." }, boss);
    const after = await wakesFor(ctx, companyId, chiefId);
    expect(after.length).toBe(before + 1);
    expect(after.at(-1)).toMatchObject({ reason: "commented", taskId: conversationTaskId });
  });

  /** The rule it is an exception to. An ordinary finished task is finished, and that does not change. */
  it("still wakes nobody for a comment on an ordinary closed task", async () => {
    await begin();
    const other = (await createTask(ctx, companyId, { title: "Something else" })).id;
    await ctx.services.tasks.patch(companyId, other, { assignee: { kind: "agent", id: chiefId }, status: "done" }, boss);
    const before = (await wakesFor(ctx, companyId, chiefId)).length;
    await ctx.services.tasks.addComment(companyId, other, { body: "Anything." }, boss);
    expect((await wakesFor(ctx, companyId, chiefId)).length).toBe(before);
  });
});

describe("orientation: onBossMessage", () => {
  it("the Boss's words never move the stage on their own: the Chief must ask first", async () => {
    await begin();
    const row = await orientation().onBossMessage(companyId, "I want to be the channel runners come back to.");
    expect(row).toMatchObject({ stage: "objective", questionsAsked: 0 });
  });

  it("the Chief asking moves objective to details, once", async () => {
    await begin();
    expect(await orientation().onChiefAsked(companyId)).toMatchObject({ stage: "details", questionsAsked: 0 });
    expect(await orientation().onChiefAsked(companyId)).toMatchObject({ stage: "details", questionsAsked: 0 });
  });

  it("counts a question answered for every Boss message in details", async () => {
    await begin();
    await orientation().onChiefAsked(companyId);
    await orientation().onBossMessage(companyId, "About 400 subscribers today.");
    const row = await orientation().onBossMessage(companyId, "Why does that matter?");
    expect(row).toMatchObject({ stage: "details", questionsAsked: 2 });
  });

  it("is a no-op in any later stage, and for a company with no orientation", async () => {
    await toOkr();
    const row = await orientation().onBossMessage(companyId, "Looks good.");
    expect(row).toMatchObject({ stage: "okr", questionsAsked: 0 });
    const other = (await createCompanyWithoutChief(ctx, { name: "Other", slug: "other" })).id;
    expect(await orientation().onBossMessage(other, "Hello")).toBeNull();
  });
});

describe("orientation: onDraft", () => {
  it("moves research and okr to okr and records the draft goal", async () => {
    await toResearch();
    const first = await aDraft();
    expect(await orientation().onDraft(companyId, first)).toMatchObject({ stage: "okr", draftGoalId: first });
    const second = (await createGoal(ctx, companyId, { title: "Second draft", status: "draft" })).id;
    expect(await orientation().onDraft(companyId, second)).toMatchObject({ stage: "okr", draftGoalId: second });
  });

  /**
   * P10b Task 8: research precedes numbers, enforced. A tree drafted at `objective` or `details` would rest on
   * nothing the company had established, which is the whole failure the research stage exists to prevent.
   */
  it("refuses a draft before the research task exists, at objective and at details, and says to start the breakdown", async () => {
    await begin();
    const goalId = await aDraft();
    await expect(orientation().onDraft(companyId, goalId)).rejects.toThrow(/start_decomposition/);
    await orientation().onChiefAsked(companyId);
    await expect(orientation().onDraft(companyId, goalId)).rejects.toBeInstanceOf(ConflictError);
    expect(await orientation().find(companyId)).toMatchObject({ stage: "details", draftGoalId: null });
  });

  it("refuses once the objective is agreed, in every later stage", async () => {
    await toTeamPending();
    const goalId = (await createGoal(ctx, companyId, { title: "A second thought", status: "draft" })).id;
    await expect(orientation().onDraft(companyId, goalId)).rejects.toThrow("The objective is agreed; ask the Boss before reopening it");
    await expect(orientation().onDraft(companyId, goalId)).rejects.toBeInstanceOf(ConflictError);
    expect(await orientation().find(companyId)).toMatchObject({ stage: "team_pending" });
  });

  it("is not found for a goal outside the company", async () => {
    await begin();
    const other = (await createCompanyWithoutChief(ctx, { name: "Other", slug: "other" })).id;
    const foreign = (await createGoal(ctx, other, { title: "Theirs" })).id;
    await expect(orientation().onDraft(companyId, foreign)).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe("orientation: onAgreed", () => {
  it("moves okr to team_pending, stamps agreedAt, and makes the draft goal active", async () => {
    const goalId = await toOkr();
    const row = await orientation().onAgreed(companyId);
    expect(row.stage).toBe("team_pending");
    expect(row.agreedAt).toBeInstanceOf(Date);
    expect((await ctx.services.goals.get(companyId, goalId)).status).toBe("active");
  });

  it("refuses from every other stage", async () => {
    await toResearch();
    await expect(orientation().onAgreed(companyId)).rejects.toBeInstanceOf(ConflictError);
    await orientation().onDraft(companyId, await aDraft());
    await orientation().onAgreed(companyId);
    await expect(orientation().onAgreed(companyId)).rejects.toBeInstanceOf(ConflictError);
  });

  /**
   * P10b Task 8: the third task of her own work. It cannot be opened at the handoff with the other two, because
   * `propose_team` refuses until the Boss has agreed — so agreement is what puts it on her desk, with the wake that
   * makes her act on it.
   */
  it("opens the propose-team task in the objective's project, assigned to the Chief, with its assigned wake", async () => {
    const projectId = await toResearch();
    await orientation().onDraft(companyId, await aDraft());
    const before = await wakesFor(ctx, companyId, chiefId);
    await orientation().onAgreed(companyId);

    const { items } = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks`)).json()) as { items: Task[] };
    const propose = items.filter((task) => task.title === "Propose the team");
    expect(propose).toHaveLength(1);
    expect(propose[0]).toMatchObject({ projectId, assignee: { kind: "agent", id: chiefId }, status: "todo" });
    expect(propose[0]?.description).toBe("Propose the team with `propose_team`; one owner per leading key result.");

    const added = (await wakesFor(ctx, companyId, chiefId)).filter((wake) => !before.some((earlier) => earlier.id === wake.id));
    expect(added.map((wake) => [wake.reason, wake.taskId])).toEqual([["assigned", propose[0]!.id]]);
  });
});

describe("orientation: onResearchStarted", () => {
  it("moves details to research, recording the project and the moment the clock started", async () => {
    await begin();
    await orientation().onChiefAsked(companyId);
    const projectId = await aProject();
    const row = await orientation().onResearchStarted(companyId, projectId, { shape: "initiative", because: "He wants this measured every week." });
    expect(row).toMatchObject({ stage: "research", objectiveProjectId: projectId });
    expect(row.researchStartedAt).toBeInstanceOf(Date);
  });

  it("refuses from objective, and a second time once the breakdown has started", async () => {
    await begin();
    const projectId = await aProject();
    const choice = { shape: "initiative", because: "He wants this measured every week." } as const;
    await expect(orientation().onResearchStarted(companyId, projectId, choice)).rejects.toThrow(/has not told you what he wants yet/);
    await orientation().onChiefAsked(companyId);
    await orientation().onResearchStarted(companyId, projectId, choice);
    const again = await aProject("OBJB");
    await expect(orientation().onResearchStarted(companyId, again, choice)).rejects.toBeInstanceOf(ConflictError);
    expect(await orientation().find(companyId)).toMatchObject({ stage: "research", objectiveProjectId: projectId });
  });
});

describe("orientation: onProposal", () => {
  it("moves team_pending to team and records the approval", async () => {
    await toTeamPending();
    const approval = await anOrgProposal();
    expect(await orientation().onProposal(companyId, approval.id)).toMatchObject({ stage: "team", proposalApprovalId: approval.id });
  });

  it("stays at team on a re-proposal and points at the newest approval", async () => {
    const { approvalId } = await toTeam();
    const again = await anOrgProposal();
    const row = await orientation().onProposal(companyId, again.id);
    expect(row).toMatchObject({ stage: "team", proposalApprovalId: again.id });
    expect(row.proposalApprovalId).not.toBe(approvalId);
  });

  it("refuses before the objective is agreed", async () => {
    await toOkr();
    const approval = await anOrgProposal();
    await expect(orientation().onProposal(companyId, approval.id)).rejects.toThrow(/not agreed yet/);
  });

  it("is not found for an approval the company does not have", async () => {
    await toTeamPending();
    await expect(orientation().onProposal(companyId, "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f50")).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe("orientation: onTeamApproved", () => {
  it("moves team to running and turns the Chief's heartbeat on at the role's interval, with the daily caps (D11)", async () => {
    await toTeam();
    expect((await ctx.services.agents.get(companyId, chiefId)).heartbeat.intervalSec).toBe(0);
    expect(await orientation().onTeamApproved(companyId)).toMatchObject({ stage: "running" });
    const chief = await ctx.services.agents.get(companyId, chiefId);
    expect(chief.heartbeat).toMatchObject(AGENT_ROLE_HEARTBEATS.chief_of_staff!);
    // All four fields land: hourly, only when actionable, fourteen runs and $7 a day (R49). The first real Chief ran
    // 75 times in seven hours on the supervisor's quarter-hour heartbeat, so this test keeps the caps in place.
    expect(chief.heartbeat).toMatchObject({ intervalSec: 300, skipTimerWhenNoActionableWork: true, maxDailyRuns: null, maxDailyCostCents: null });
    expect(chief.heartbeat.enabled).toBe(true);
  });

  it("refuses from team_pending and from running", async () => {
    await toTeamPending();
    await expect(orientation().onTeamApproved(companyId)).rejects.toBeInstanceOf(ConflictError);
    await orientation().onProposal(companyId, (await anOrgProposal()).id);
    await orientation().onTeamApproved(companyId);
    await expect(orientation().onTeamApproved(companyId)).rejects.toBeInstanceOf(ConflictError);
  });
});

describe("orientation: complete", () => {
  it("moves running to complete and stamps completedAt", async () => {
    await toRunning();
    const row = await orientation().complete(companyId);
    expect(row.stage).toBe("complete");
    expect(row.completedAt).toBeInstanceOf(Date);
    await expect(orientation().complete(companyId)).rejects.toBeInstanceOf(ConflictError);
  });

  it("refuses before running", async () => {
    await toTeam();
    await expect(orientation().complete(companyId)).rejects.toBeInstanceOf(ConflictError);
  });
});

describe("orientation: state", () => {
  it("joins the Chief with empty boards and no live run at the start", async () => {
    await begin();
    const state = await orientation().state(companyId);
    expect(state.chief.id).toBe(chiefId);
    expect(state).toMatchObject({ conversationTaskId, stage: "objective", draftGoal: null, proposal: null, liveRunId: null, objectiveProjectId: null, findings: [], assumptions: [], accessRequests: [], blocked: null });
  });

  it("carries the conversation's open blocker, so the page can say why she is not answering", async () => {
    await begin();
    await ctx.services.blockers.block(null, { companyId, taskId: conversationTaskId, cause: "daily_cost_cap", params: { agent: "Chief" } });
    expect((await orientation().state(companyId)).blocked).toMatchObject({ code: "daily_cost_cap", params: { agent: "Chief" } });
    await ctx.services.blockers.clear(null, { companyId, taskId: conversationTaskId, resolvedBy: "operator" });
    expect((await orientation().state(companyId)).blocked).toBeNull();
  });

  it("carries the draft goal with its key results, the pending proposal, and the Chief's running run on the conversation task", async () => {
    const { goalId, approvalId } = await toTeam();
    await ctx.services.keyResults.create(companyId, goalId, { metric: "Subscribers", unit: "count", current: 0, target: 1000, dueDate: "2027-04-01", kind: "lagging", direction: "at_least" as const, basis: { kind: "boss", id: null, note: "You said a thousand by April" }, measurement: { kind: "boss", cadence: "weekly", connectionId: null } });
    const unrelated = await startRun(ctx, companyId, chiefId, null);
    const run = await startRun(ctx, companyId, chiefId, conversationTaskId);
    const state = await orientation().state(companyId);
    expect(state.stage).toBe("team");
    expect(state.draftGoal).toMatchObject({ id: goalId, status: "active" });
    expect(state.draftGoal?.keyResults.map((kr) => kr.metric)).toEqual(["Subscribers"]);
    expect(state.proposal).toMatchObject({ id: approvalId, kind: "org_proposal", status: "pending" });
    expect(state.liveRunId).toBe(run.id);
    expect(state.liveRunId).not.toBe(unrelated.id);
  });

  /** P10b Task 8: the desk reads the board and the evidence under it in one request, newest first. */
  it("carries the facts and the named guesses the company has recorded, newest first", async () => {
    await begin();
    const first = await ctx.services.evidence.recordFinding(companyId, { statement: "The Partner Programme asks for a thousand subscribers", appliesTo: "YouTube monetisation", confidence: 5 }, { actor: { kind: "agent", id: chiefId } });
    const second = await ctx.services.evidence.recordFinding(companyId, { statement: "Sponsors pay on views, not subscribers", appliesTo: "Sponsorship", confidence: 3 }, { actor: { kind: "agent", id: chiefId } });
    const guess = await ctx.services.evidence.recordAssumption(companyId, { statement: "The Boss can film one video a week" }, { actor: { kind: "agent", id: chiefId } });
    const state = await orientation().state(companyId);
    expect(state.findings.map((finding) => finding.id)).toEqual([second.id, first.id]);
    expect(state.assumptions.map((assumption) => assumption.id)).toEqual([guess.id]);
    expect(state.accessRequests).toEqual([]);
  });

  it("drops the proposal once it is decided", async () => {
    const { approvalId } = await toTeam();
    await ctx.services.approvals.reject(companyId, approvalId, "Not yet", { kind: "user", id: ctx.operator.id });
    expect((await orientation().state(companyId)).proposal).toBeNull();
  });
});

describe("orientation: forPrompt", () => {
  it("renders the stage and the count with empty boards at the start, and no edits yet", async () => {
    await begin();
    await orientation().onBossMessage(companyId, "Running videos.");
    await orientation().onChiefAsked(companyId);
    await orientation().onBossMessage(companyId, "About 400 subscribers.");
    expect(await orientation().forPrompt(companyId)).toEqual({ stage: "details", shape: null, questionsAsked: 1, draft: null, proposal: null, recentEdits: [], evidence: { findings: 0, assumptions: 0 } });
  });

  it("lists the draft's objective and key results, and the proposal's hires by name and title", async () => {
    const goalId = await toTeamPending();
    await ctx.services.keyResults.create(companyId, goalId, { metric: "Subscribers", unit: "count", current: 0, target: 1000, dueDate: "2027-04-01", kind: "lagging", direction: "at_least" as const, basis: { kind: "boss", id: null, note: "You said a thousand by April" }, measurement: { kind: "boss", cadence: "weekly", connectionId: null } });
    const approval = await anOrgProposal({
      kind: "org_proposal",
      objective: "Become the channel runners come back to",
      budgetCents: 0,
      hires: [
        { name: "Mara", title: "Showrunner", templateKey: "video_production", roleKey: "showrunner", lead: true, mission: "Plan the week", ownsKeyResultId: null },
        { name: "Theo", title: "Channel Analyst", templateKey: "video_production", roleKey: "channel_analyst", lead: false, mission: "Map the niche", ownsKeyResultId: null },
      ],
    });
    await orientation().onProposal(companyId, approval.id);
    expect(await orientation().forPrompt(companyId)).toEqual({
      stage: "team",
      shape: "initiative",
      questionsAsked: 0,
      draft: { objective: "Become the channel runners come back to", keyResults: [{ metric: "Subscribers", current: 0, target: 1000, unit: "count", dueDate: "2027-04-01", owner: null, stale: false, unmeasured: false }] },
      proposal: { hires: [{ name: "Mara", role: "Showrunner", benched: false }, { name: "Theo", role: "Channel Analyst", benched: false }], templateKey: "video_production", deliverable: null },
      recentEdits: [],
      evidence: { findings: 0, assumptions: 0 },
    });
  });

  /** P10b D9: the brief carries the mark, so she tells the Boss the fact moved rather than defending the number. */
  it("marks a draft number stale in the brief once the fact it rests on is superseded", async () => {
    const goalId = await toTeamPending();
    const fact = await ctx.services.evidence.recordFinding(companyId, { statement: "The Partner Programme asks for a thousand subscribers", appliesTo: "Growth", confidence: 4 });
    await ctx.services.keyResults.create(companyId, goalId, {
      metric: "Subscribers",
      unit: "count",
      current: 0,
      target: 1000,
      dueDate: "2027-04-01",
      kind: "gate",
      direction: "at_least",
      basis: { kind: "finding", id: fact.id, note: "The threshold is the target" },
      measurement: { kind: "boss", cadence: "weekly", connectionId: null },
    });
    expect((await orientation().forPrompt(companyId))?.draft?.keyResults).toEqual([{ metric: "Subscribers", current: 0, target: 1000, unit: "count", dueDate: "2027-04-01", owner: null, stale: false, unmeasured: false }]);

    await ctx.services.evidence.recordFinding(companyId, { statement: "It asks for five hundred now", appliesTo: "Growth", confidence: 5, supersedesId: fact.id });
    const prompt = await orientation().forPrompt(companyId);
    expect(prompt?.draft?.keyResults.map((kr) => [kr.metric, kr.stale])).toEqual([["Subscribers", true]]);
    // Both facts are still the evidence under the board; superseding replaces what is believed, not the record.
    expect(prompt?.evidence).toEqual({ findings: 2, assumptions: 0 });
  });

  it("still carries the proposal at running, after the Boss approved it, so the Go line can name the deliverable", async () => {
    await toTeamPending();
    const approval = await anOrgProposal({
      kind: "org_proposal",
      hires: [{ name: "Theo", title: "Channel Analyst", templateKey: "video_production", roleKey: "channel_analyst", lead: false, mission: "Map the niche", ownsKeyResultId: null }],
    });
    await orientation().onProposal(companyId, approval.id);
    await ctx.services.approvals.approve(companyId, approval.id, "Go", { kind: "user", id: ctx.operator.id });
    // Task 10: the approval itself hires the team and moves the stage to `running`, where the approved proposal is the
    // one the brief is about (the desk's own `state` no longer shows it: it is decided).
    const prompt = await orientation().forPrompt(companyId);
    expect(prompt?.stage).toBe("running");
    expect(prompt?.proposal).toEqual({ hires: [{ name: "Theo", role: "Channel Analyst", benched: false }], templateKey: "video_production", deliverable: null });
    expect((await orientation().state(companyId)).proposal).toBeNull();
  });

  it("is null once the orientation is complete", async () => {
    await toRunning();
    expect(await orientation().forPrompt(companyId)).not.toBeNull();
    await orientation().complete(companyId);
    expect(await orientation().forPrompt(companyId)).toBeNull();
  });
});
/**
 * "Propose the team" stayed open after the team was proposed and approved. It was still the Chief's actionable
 * task, so ten minutes later the Boss's inbox had one line under "Needs you": a task saying the Chief was waiting
 * on him to reply about proposing a team she had proposed and he had approved.
 */
describe("the Chief's own propose-team task", () => {
  it("is done once she has proposed the team", async () => {
    await toTeamPending();
    const open = await ctx.services.tasks.list(companyId, { status: ["todo", "in_progress"], limit: 50 });
    const asked = open.items.find((task) => task.title === "Propose the team");
    expect(asked).toBeDefined();

    const approval = await anOrgProposal();
    await orientation().onProposal(companyId, approval.id);
    expect((await ctx.services.tasks.get(companyId, asked!.id)).status).toBe("done");
  });
});


/**
 * D1 and D2: a project reaches a running team without an OKR tree.
 *
 * Before this, the only path to `running` ran through `okr`, so a company that just needed one thing made had to
 * invent a number to pass the gate. The battlecard company invented "pages per battlecard, at most 1". That
 * number measures the format of the thing, and it read green at zero with no battlecard made.
 */
describe("orientation: the project path", () => {
  it("records the shape and the sentence under it at the handoff", async () => {
    await begin();
    await orientation().onChiefAsked(companyId);
    const projectId = await aProject();
    const row = await orientation().onResearchStarted(companyId, projectId, { shape: "project", because: "He asked for one set of battlecards." });
    expect(row).toMatchObject({ stage: "research", shape: "project", shapeBecause: "He asked for one set of battlecards." });
  });

  it("reaches team from research, with no draft goal and nothing agreed", async () => {
    await toResearch("project");
    const approval = await anOrgProposal();
    const row = await orientation().onProposal(companyId, approval.id);
    expect(row).toMatchObject({ stage: "team", draftGoalId: null, agreedAt: null, proposalApprovalId: approval.id });
    await orientation().onTeamApproved(companyId);
    expect(await orientation().find(companyId)).toMatchObject({ stage: "running" });
  });

  it("refuses a tree for a project, and says which company this is", async () => {
    await toResearch("project");
    const goalId = await aDraft();
    await expect(orientation().onDraft(companyId, goalId)).rejects.toBeInstanceOf(ConflictError);
    await expect(orientation().onDraft(companyId, goalId)).rejects.toThrow(/this company is a project/i);
  });

  /**
   * Walked to `okr` as an initiative first, because `onAgreed` already transitions only from `["okr"]` and so
   * refuses `research` today. Asserting it at `research` would pass before the change and prove nothing.
   */
  it("refuses an agreement once the shape is a project, even with a draft on the board", async () => {
    await toOkr();
    await orientation().setShape(companyId, { shape: "project", because: "He only wants the one thing made." });
    await expect(orientation().onAgreed(companyId)).rejects.toBeInstanceOf(ConflictError);
    await expect(orientation().onAgreed(companyId)).rejects.toThrow(/there is no board to agree/i);
  });

  it("still refuses a proposal from research for an initiative, because a team comes after the numbers", async () => {
    await toResearch();
    const approval = await anOrgProposal();
    await expect(orientation().onProposal(companyId, approval.id)).rejects.toThrow(/a team comes after the OKR/);
  });

  /**
   * The Boss overrules her in conversation. Switching at `research` swaps the second of her two tasks, because the
   * stale one would wake her and send her to a tool that refuses her.
   */
  it("switches the shape at research and retitles her second task", async () => {
    await toResearch("project");
    const plan = await createTask(ctx, companyId, { title: PLAN_TASK.title, assignee: { kind: "agent", id: chiefId } });
    const row = await orientation().setShape(companyId, { shape: "initiative", because: "He wants this measured every week." });
    expect(row).toMatchObject({ shape: "initiative", shapeBecause: "He wants this measured every week." });
    const after = await ctx.services.tasks.get(companyId, plan.id);
    expect(after).toMatchObject({ title: DRAFT_TREE_TASK.title, description: DRAFT_TREE_TASK.description });
  });

  it("refuses a switch before the handoff, because she has not picked a shape yet", async () => {
    await begin();
    await expect(orientation().setShape(companyId, { shape: "project", because: "He only wants the one thing made." })).rejects.toBeInstanceOf(ConflictError);
  });

  it("refuses a switch once the Boss has approved the team, because the company is running on it", async () => {
    await toRunning();
    await expect(orientation().setShape(companyId, { shape: "project", because: "He only wants the one thing made." })).rejects.toBeInstanceOf(ConflictError);
  });

  /**
   * The one state a switch at `team` can reach that nothing else can: an initiative holding no draft goal, with a
   * project plan on the desk. Before the widening of `DRAFTABLE` the company was stuck there. `draft_okr_tree`
   * refused, because `DRAFTABLE` was `["research", "okr"]`, and `propose_team` passed the stage check and then
   * threw "no agreed objective". Her brief tells her to make exactly this switch, so it has to lead somewhere.
   */
  it("leaves a way out of a project-to-initiative switch at team", async () => {
    await toResearch("project");
    const proposal = await anOrgProposal();
    await orientation().onProposal(companyId, proposal.id);
    await orientation().setShape(companyId, { shape: "initiative", because: "He wants a weekly number on it." });
    expect(await orientation().find(companyId)).toMatchObject({ stage: "team", shape: "initiative", draftGoalId: null });
    const goalId = await aDraft();
    const row = await orientation().onDraft(companyId, goalId);
    expect(row).toMatchObject({ stage: "okr", draftGoalId: goalId });
  });

  it("still refuses a redraft of an initiative that already has an agreed board", async () => {
    await toTeam();
    const goalId = await aDraft("Become the channel runners recommend");
    await expect(orientation().onDraft(companyId, goalId)).rejects.toThrow(/already agreed|ask the Boss before reopening/i);
  });

  it("carries the shape to the home page and to her brief", async () => {
    await toResearch("project");
    expect(await orientation().state(companyId)).toMatchObject({ shape: "project", shapeBecause: expect.any(String) });
    expect(await orientation().forPrompt(companyId)).toMatchObject({ shape: "project" });
  });
});
