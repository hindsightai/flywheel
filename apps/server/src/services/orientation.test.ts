import { AGENT_ROLE_HEARTBEATS, type ApprovalSubject } from "@hindsight-os/shared";
import { ConflictError, NotFoundError } from "../errors";
import { createCompany, createGoal, createTask, hireAgent, startRun } from "../test/fixtures";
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
  companyId = (await createCompany(ctx)).id;
  const chief = await hireAgent(ctx, companyId, { role: "chief_of_staff", name: "Chief" });
  chiefId = chief.id;
  // D11: the wizard hires the Chief with her timer off so it cannot interrupt the Boss mid-sentence; the fixture mirrors that.
  await ctx.services.agents.patch(companyId, chiefId, { heartbeat: { intervalSec: 0 } });
  conversationTaskId = (await createTask(ctx, companyId, { title: "Orientation" })).id;
});
afterAll(() => ctx.close());

const orientation = () => ctx.services.orientation;
const begin = () => orientation().create({ companyId, chiefAgentId: chiefId, conversationTaskId });
const aDraft = async () => (await createGoal(ctx, companyId, { title: "Become the channel runners come back to", status: "draft" })).id;
const anOrgProposal = (subject: Record<string, unknown> = { kind: "org_proposal", hires: [] }) =>
  ctx.services.approvals.create(companyId, { kind: "org_proposal", title: "Team proposal", rationale: "", payload: {}, subject: subject as unknown as ApprovalSubject, taskIds: [] }, { kind: "agent", id: chiefId });

/** Walks the machine to `okr` with a draft goal; returns the goal id. */
async function toOkr(): Promise<string> {
  await begin();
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
    const other = (await createCompany(ctx, { name: "Other", slug: "other" })).id;
    expect(await orientation().onBossMessage(other, "Hello")).toBeNull();
  });
});

describe("orientation: onDraft", () => {
  it("moves objective, details, and okr to okr and records the draft goal", async () => {
    await begin();
    const first = await aDraft();
    expect(await orientation().onDraft(companyId, first)).toMatchObject({ stage: "okr", draftGoalId: first });
    const second = (await createGoal(ctx, companyId, { title: "Second draft", status: "draft" })).id;
    expect(await orientation().onDraft(companyId, second)).toMatchObject({ stage: "okr", draftGoalId: second });
  });

  it("moves details to okr too", async () => {
    await begin();
    await orientation().onBossMessage(companyId, "Running videos.");
    expect(await orientation().onDraft(companyId, await aDraft())).toMatchObject({ stage: "okr" });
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
    const other = (await createCompany(ctx, { name: "Other", slug: "other" })).id;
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
    await begin();
    await expect(orientation().onAgreed(companyId)).rejects.toBeInstanceOf(ConflictError);
    await orientation().onDraft(companyId, await aDraft());
    await orientation().onAgreed(companyId);
    await expect(orientation().onAgreed(companyId)).rejects.toBeInstanceOf(ConflictError);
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
    // All four fields land: hourly, only when actionable, twelve runs and $5 a day. The first real Chief ran 75 times
    // in seven hours on the supervisor's quarter-hour heartbeat, so this is the test that keeps the caps in place.
    expect(chief.heartbeat).toMatchObject({ intervalSec: 3600, skipTimerWhenNoActionableWork: true, maxDailyRuns: 12, maxDailyCostCents: 500 });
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
    expect(state).toMatchObject({ conversationTaskId, stage: "objective", draftGoal: null, proposal: null, liveRunId: null });
  });

  it("carries the draft goal with its key results, the pending proposal, and the Chief's running run on the conversation task", async () => {
    const { goalId, approvalId } = await toTeam();
    await ctx.services.keyResults.create(companyId, goalId, { metric: "Subscribers", unit: "count", current: 0, target: 1000, dueDate: "2027-04-01", kind: "lagging", basis: { kind: "boss", id: null, note: "You said a thousand by April" }, measurement: { kind: "boss", cadence: "weekly", connectionId: null } });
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
    expect(await orientation().forPrompt(companyId)).toEqual({ stage: "details", questionsAsked: 1, draft: null, proposal: null, recentEdits: [] });
  });

  it("lists the draft's objective and key results, and the proposal's hires by name and title", async () => {
    const goalId = await toTeamPending();
    await ctx.services.keyResults.create(companyId, goalId, { metric: "Subscribers", unit: "count", current: 0, target: 1000, dueDate: "2027-04-01", kind: "lagging", basis: { kind: "boss", id: null, note: "You said a thousand by April" }, measurement: { kind: "boss", cadence: "weekly", connectionId: null } });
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
      questionsAsked: 0,
      draft: { objective: "Become the channel runners come back to", keyResults: [{ metric: "Subscribers", current: 0, target: 1000, unit: "count", dueDate: "2027-04-01", owner: null }] },
      proposal: { hires: [{ name: "Mara", role: "Showrunner", benched: false }, { name: "Theo", role: "Channel Analyst", benched: false }], templateKey: "video_production" },
      recentEdits: [],
    });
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
    expect(prompt?.proposal).toEqual({ hires: [{ name: "Theo", role: "Channel Analyst", benched: false }], templateKey: "video_production" });
    expect((await orientation().state(companyId)).proposal).toBeNull();
  });

  it("is null once the orientation is complete", async () => {
    await toRunning();
    expect(await orientation().forPrompt(companyId)).not.toBeNull();
    await orientation().complete(companyId);
    expect(await orientation().forPrompt(companyId)).toBeNull();
  });
});
