import type { Approval, GoalDetail } from "@hindsight-os/shared";
import { aChiefCompany, aChiefCompanyWithAgreedOkr, asAgent, defaultTeamHires, hireAgent, proposeDefaultTeam, UNKNOWN_ID, VIDEO_KEY_RESULTS, VIDEO_OBJECTIVE } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
beforeEach(() => ctx.reset());
afterAll(() => ctx.close());

const draft = (token: string, body: unknown) => ctx.request("POST", "/api/v1/agents/me/okr-drafts", body, asAgent(token));
const agree = (token: string) => ctx.request("POST", "/api/v1/agents/me/okr-drafts/agree", undefined, asAgent(token));
const propose = (token: string, body: unknown) => ctx.request("POST", "/api/v1/agents/me/org-proposals", body, asAgent(token));
const twoKeyResults = [
  { metric: "Subscribers", unit: "count", current: 0, target: 1000, dueDate: "2027-04-01", kind: "lagging", basis: { kind: "boss", note: "You said a thousand by April" } },
  { metric: "Videos published", unit: "count", target: 12, dueDate: "2027-01-15", kind: "leading", basis: { kind: "boss", note: "One a week is what you said you could film" } },
];
const goals = async (companyId: string) => ((await (await ctx.request("GET", `/api/v1/companies/${companyId}/goals`)).json()) as { items: { id: string; status: string }[] }).items;
const pendingProposals = async (companyId: string) => (await ctx.services.approvals.list(companyId, "pending")).items.filter((a) => a.kind === "org_proposal");

describe("POST /agents/me/okr-drafts (draft_okr)", () => {
  it("writes a draft goal with key results and moves the orientation to okr", async () => {
    const { company, chief, token } = await aChiefCompany(ctx);
    const res = await draft(token, { objective: VIDEO_OBJECTIVE, keyResults: twoKeyResults });
    expect(res.status).toBe(201);
    const { goal } = (await res.json()) as { goal: GoalDetail };
    expect(goal).toMatchObject({ title: VIDEO_OBJECTIVE, status: "draft", owner: { kind: "agent", id: chief.id } });
    expect(goal.keyResults).toHaveLength(2);
    expect(goal.keyResults.map((kr) => [kr.position, kr.metric, kr.current, kr.target, kr.dueDate])).toEqual([
      [0, "Subscribers", 0, 1000, "2027-04-01"],
      [1, "Videos published", 0, 12, "2027-01-15"],
    ]);
    expect(await ctx.services.orientation.find(company.id)).toMatchObject({ stage: "okr", draftGoalId: goal.id });
  });

  it("rejects an objective with digits, fewer than two key results, and a key result without a target or a date", async () => {
    const { company, token } = await aChiefCompany(ctx);
    const digits = await draft(token, { objective: "Reach 1000 subscribers", keyResults: twoKeyResults });
    expect(digits.status).toBe(400);
    expect(JSON.stringify(await digits.json())).toContain("An objective carries no digits; put the number in a key result");
    expect((await draft(token, { objective: VIDEO_OBJECTIVE, keyResults: twoKeyResults.slice(0, 1) })).status).toBe(400);
    expect((await draft(token, { objective: VIDEO_OBJECTIVE, keyResults: [twoKeyResults[0], { ...twoKeyResults[1], target: undefined }] })).status).toBe(400);
    expect((await draft(token, { objective: VIDEO_OBJECTIVE, keyResults: [twoKeyResults[0], { ...twoKeyResults[1], dueDate: undefined }] })).status).toBe(400);
    expect((await draft(token, { objective: VIDEO_OBJECTIVE, keyResults: [...VIDEO_KEY_RESULTS, twoKeyResults[0]] })).status).toBe(400);
    // Nothing was written by any of them.
    expect(await goals(company.id)).toHaveLength(0);
    expect(await ctx.services.orientation.find(company.id)).toMatchObject({ stage: "objective", draftGoalId: null });
  });

  it("replaces an earlier draft rather than adding a second goal", async () => {
    const { company, token } = await aChiefCompany(ctx);
    const first = (await (await draft(token, { objective: VIDEO_OBJECTIVE, keyResults: twoKeyResults })).json()) as { goal: GoalDetail };
    const res = await draft(token, { objective: "Become the channel runners trust", keyResults: VIDEO_KEY_RESULTS });
    expect(res.status).toBe(201);
    const { goal } = (await res.json()) as { goal: GoalDetail };
    expect(goal.id).toBe(first.goal.id);
    expect(goal.title).toBe("Become the channel runners trust");
    expect(goal.keyResults.map((kr) => kr.metric)).toEqual(["Subscribers", "Videos published", "Watch time"]);
    expect(goal.keyResults.map((kr) => kr.id)).not.toContain(first.goal.keyResults[0]!.id);
    expect(await goals(company.id)).toHaveLength(1);
    expect(await ctx.services.orientation.find(company.id)).toMatchObject({ stage: "okr", draftGoalId: goal.id });
  });

  it("is refused once the objective is agreed, and leaves the board untouched", async () => {
    const { company, token, draft: agreed } = await aChiefCompanyWithAgreedOkr(ctx);
    const res = await draft(token, { objective: "Something else entirely", keyResults: twoKeyResults });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: { message: string } }).error.message).toContain("agreed");
    expect(await goals(company.id)).toHaveLength(1);
    expect((await ctx.services.goals.get(company.id, agreed.id)).keyResults).toHaveLength(3);
  });
});

describe("POST /agents/me/okr-drafts/agree (mark_okr_agreed)", () => {
  it("flips the goal to active and the stage to team_pending", async () => {
    const { company, token } = await aChiefCompany(ctx);
    const { goal } = (await (await draft(token, { objective: VIDEO_OBJECTIVE, keyResults: twoKeyResults })).json()) as { goal: GoalDetail };
    const res = await agree(token);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ stage: "team_pending" });
    expect((await ctx.services.goals.get(company.id, goal.id)).status).toBe("active");
    expect(await ctx.services.orientation.find(company.id)).toMatchObject({ stage: "team_pending" });
  });

  it("is a conflict before anything is drafted", async () => {
    const { token } = await aChiefCompany(ctx);
    expect((await agree(token)).status).toBe(409);
  });
});

describe("POST /agents/me/org-proposals (propose_team)", () => {
  it("is refused before agreement and opens an org_proposal approval after it", async () => {
    const { company, chief, token, conversationTaskId } = await aChiefCompany(ctx);
    const { goal } = (await (await draft(token, { objective: VIDEO_OBJECTIVE, keyResults: VIDEO_KEY_RESULTS })).json()) as { goal: GoalDetail };
    const early = await propose(token, { templateKey: "video_production", hires: defaultTeamHires(goal) });
    expect(early.status).toBe(409);
    expect(((await early.json()) as { error: { message: string } }).error.message).toBe("The Boss has not agreed the objective yet");
    expect(await pendingProposals(company.id)).toHaveLength(0);

    expect((await agree(token)).status).toBe(200);
    const res = await propose(token, { templateKey: "video_production", budgetCents: 5000, hires: defaultTeamHires(goal) });
    expect(res.status).toBe(201);
    const { approval } = (await res.json()) as { approval: Approval };
    expect(approval).toMatchObject({ kind: "org_proposal", status: "pending", title: "Team proposal", rationale: "The team to deliver the agreed objective", requestedBy: { kind: "agent", id: chief.id }, payload: { goalId: goal.id, conversationTaskId } });
    expect(approval.subject.kind).toBe("org_proposal");
    if (approval.subject.kind !== "org_proposal") throw new Error("unreachable");
    expect(approval.subject).toMatchObject({ objective: VIDEO_OBJECTIVE, budgetCents: 5000, templateKey: "video_production" });
    expect(approval.subject.hires).toHaveLength(4);
    expect(approval.subject.hires.map((h) => h.roleKey)).toEqual(["showrunner", "channel_analyst", "writer", "thumbnail_title_lead"]);
    expect(approval.subject.hires.filter((h) => h.lead).map((h) => h.title)).toEqual(["Showrunner"]);
    for (const hire of approval.subject.hires) expect(goal.keyResults.map((kr) => kr.id)).toContain(hire.ownsKeyResultId);

    const pending = await pendingProposals(company.id);
    expect(pending.map((a) => a.id)).toEqual([approval.id]);
    expect(await ctx.services.orientation.find(company.id)).toMatchObject({ stage: "team", proposalApprovalId: approval.id });
    // D10: not linked to the conversation, so the Boss's thread carries no "approval pending" sentence.
    expect((await ctx.services.approvals.get(company.id, approval.id)).tasks).toEqual([]);
    // No agent was hired: the team is created on approval, not now (D3).
    const agents = ((await (await ctx.request("GET", `/api/v1/companies/${company.id}/agents`)).json()) as { items: { role: string }[] }).items;
    expect(agents.map((a) => a.role)).toEqual(["chief_of_staff"]);
  });

  it("rejects an ownsKeyResultId that is not on the draft goal, and a team of one", async () => {
    const { company, token, draft: goal } = await aChiefCompanyWithAgreedOkr(ctx);
    const hires = defaultTeamHires(goal);
    const stranger = await propose(token, { hires: [hires[0], { ...hires[1], ownsKeyResultId: UNKNOWN_ID }] });
    expect(stranger.status).toBe(400);
    expect(JSON.stringify(await stranger.json())).toContain("hires.1.ownsKeyResultId");
    expect((await propose(token, { hires: [hires[0]] })).status).toBe(400);
    expect(await pendingProposals(company.id)).toHaveLength(0);
    expect(await ctx.services.orientation.find(company.id)).toMatchObject({ stage: "team_pending", proposalApprovalId: null });
  });

  it("a second propose_team cancels the first pending proposal", async () => {
    const { company, token, draft: goal } = await aChiefCompanyWithAgreedOkr(ctx);
    const first = await proposeDefaultTeam(ctx, token, goal);
    const second = await proposeDefaultTeam(ctx, token, goal, { objective: "Become the channel runners come back to, weekly" });
    expect(second.id).not.toBe(first.id);
    expect((await pendingProposals(company.id)).map((a) => a.id)).toEqual([second.id]);
    expect(await ctx.services.approvals.get(company.id, first.id)).toMatchObject({ status: "cancelled", decidedBy: { kind: "agent" } });
    expect(await ctx.services.orientation.find(company.id)).toMatchObject({ stage: "team", proposalApprovalId: second.id });
  });

  it("the objective defaults to the agreed goal's title and a hire may own no key result", async () => {
    const { token, draft: goal } = await aChiefCompanyWithAgreedOkr(ctx);
    const hires = defaultTeamHires(goal).slice(0, 2).map((h) => ({ ...h, ownsKeyResultId: null }));
    const res = await propose(token, { hires });
    expect(res.status).toBe(201);
    const { approval } = (await res.json()) as { approval: Approval };
    expect(approval.subject).toMatchObject({ kind: "org_proposal", objective: VIDEO_OBJECTIVE, budgetCents: 0, templateKey: null });
  });
});

describe("the desk is the Chief's alone", () => {
  it("a non-chief agent is refused with 403 even with the claims", async () => {
    const { company } = await aChiefCompany(ctx);
    const general = (await hireAgent(ctx, company.id, { role: "general", name: "Helper", harness: { kind: "fake", config: {} } })) as { id: string; apiKey: { token: string } };
    const trust = await ctx.request("PATCH", `/api/v1/companies/${company.id}/agents/${general.id}/trust`, { preset: "chief_of_staff" });
    expect(trust.status).toBe(200);
    const res = await draft(general.apiKey.token, { objective: VIDEO_OBJECTIVE, keyResults: twoKeyResults });
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: { code: string; message: string } }).error).toMatchObject({ code: "forbidden", message: expect.stringContaining("not the Chief of Staff") });
    expect((await agree(general.apiKey.token)).status).toBe(403);
    expect((await propose(general.apiKey.token, { hires: [] })).status).toBe(400); // the body fails first; the door is still closed:
    expect((await propose(general.apiKey.token, { hires: defaultTeamHires({ keyResults: [{ id: UNKNOWN_ID, metric: "Subscribers", target: 1, unit: "count", dueDate: "2027-01-01" }] } as unknown as GoalDetail) })).status).toBe(403);
    // Nothing moved.
    expect(await ctx.services.orientation.find(company.id)).toMatchObject({ stage: "objective", draftGoalId: null });

    // And without the claim, the refusal is the claim's, before the role is looked at.
    const plain = (await hireAgent(ctx, company.id, { role: "engineer", name: "Builder", harness: { kind: "fake", config: {} } })) as { apiKey: { token: string } };
    const refused = await draft(plain.apiKey.token, { objective: VIDEO_OBJECTIVE, keyResults: twoKeyResults });
    expect(refused.status).toBe(403);
    expect(((await refused.json()) as { error: { code: string } }).error.code).toBe("missing_claim");
    // The operator's own session is not an agent at all.
    expect((await ctx.request("POST", "/api/v1/agents/me/okr-drafts", { objective: VIDEO_OBJECTIVE, keyResults: twoKeyResults })).status).toBe(401);
  });
});
