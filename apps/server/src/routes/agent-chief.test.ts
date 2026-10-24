import { eq } from "drizzle-orm";
import { keyResults as keyResultsTable } from "@hindsight-os/db";
import type { Approval, GoalDetail, GoalTree, GoalTreeNode, KeyResult } from "@hindsight-os/shared";
import { decisionOf } from "../services/okr-tree";
import {
  aChiefCompany,
  aChiefCompanyWithAgreedOkr,
  asAgent,
  createCompany,
  defaultTeamHires,
  flattenTree,
  hireAgent,
  proposeDefaultTeam,
  recordVideoFindings,
  treeKeyResults,
  UNKNOWN_ID,
  VIDEO_FINDINGS,
  VIDEO_KEY_RESULTS,
  VIDEO_OBJECTIVE,
  videoTree,
} from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
beforeEach(() => ctx.reset());
afterAll(() => ctx.close());

const draft = (token: string, body: unknown) => ctx.request("POST", "/api/v1/agents/me/okr-tree", body, asAgent(token));
const agree = (token: string) => ctx.request("POST", "/api/v1/agents/me/okr-drafts/agree", undefined, asAgent(token));
const propose = (token: string, body: unknown) => ctx.request("POST", "/api/v1/agents/me/org-proposals", body, asAgent(token));

/** A key result, a sub-objective and a whole tree, each overridable, for the cases that are about one rule at a time. */
const aKeyResult = (over: Record<string, unknown> = {}) => ({ metric: "Subscribers", unit: "count", target: 1000, dueDate: "2027-04-01", kind: "lagging", basis: { kind: "boss", note: "You said a thousand by April" }, ...over });
const aNode = (over: Record<string, unknown> = {}) => ({ title: "Publish every week without fail", why: "A channel nobody can predict is a channel nobody comes back to", ...over });
const aTree = (over: Record<string, unknown> = {}) => ({ objective: { title: VIDEO_OBJECTIVE, decision: "as_is" }, children: [aNode({ keyResults: [aKeyResult()] })], research: {}, ...over });

const goals = async (companyId: string) => ((await (await ctx.request("GET", `/api/v1/companies/${companyId}/goals`)).json()) as { items: { id: string; title: string; status: string; parentGoalId: string | null }[] }).items;
const tree = async (companyId: string) => ((await (await ctx.request("GET", `/api/v1/companies/${companyId}/goals/tree`)).json()) as GoalTree).roots;
/** Every key result row of the company, however it got there: what proves a redraft left no orphan behind. */
const allKeyResultIds = async (companyId: string) => (await ctx.db.select({ id: keyResultsTable.id }).from(keyResultsTable).where(eq(keyResultsTable.companyId, companyId))).map((row) => row.id);
const pendingProposals = async (companyId: string) => (await ctx.services.approvals.list(companyId, "pending")).items.filter((a) => a.kind === "org_proposal");

/** A fresh chief company with the two research findings already on its record, so a tree may rest a number on one. */
async function aChiefWithFindings() {
  const base = await aChiefCompany(ctx);
  const findings = await recordVideoFindings(ctx, base.company.id, base.chief.id);
  return { ...base, findingIds: findings.map((finding) => finding.id) };
}

describe("POST /agents/me/okr-tree (draft_okr_tree)", () => {
  it("lands the objective, its two sub-objectives and the numbers on them, and moves the orientation to okr", async () => {
    const { company, chief, token, findingIds } = await aChiefWithFindings();
    const res = await draft(token, videoTree(findingIds));
    expect(res.status).toBe(201);
    const { goal, tree: board } = (await res.json()) as { goal: GoalDetail; tree: GoalTreeNode };

    // The root is the Boss's objective, hers to own, with what she did with his words readable off the description.
    expect(goal).toMatchObject({ title: VIDEO_OBJECTIVE, status: "draft", owner: { kind: "agent", id: chief.id } });
    expect(goal.description).toBe("Decision: clarified\nYou said a channel runners come back to; I read that as subscribers who watch more than one video.");
    // The one reader of that format, which is what Task 13's board renders rather than parsing the prefix again.
    expect(decisionOf(goal.description)).toEqual({ decision: "clarified", note: "You said a channel runners come back to; I read that as subscribers who watch more than one video." });
    expect(goal.keyResults).toEqual([]);

    // Three draft goals: the root and its two children, and nothing else in the company.
    const rows = await goals(company.id);
    expect(rows).toHaveLength(3);
    expect(rows.every((row) => row.status === "draft")).toBe(true);
    expect(rows.filter((row) => row.parentGoalId === goal.id)).toHaveLength(2);

    // The board carries the numbers under the leaves they belong to, each with its kind, and each `why` as its node's words.
    expect(board.id).toBe(goal.id);
    expect(board.children.map((child) => child.title)).toEqual(["Earn a place in the Partner Programme", "Publish every week without fail"]);
    expect(board.children.map((child) => child.description)).toEqual(["The channel cannot pay for itself until the platform lets it", "A channel nobody can predict is a channel nobody comes back to"]);
    // A sub-objective's description is its `why` and nothing else: no decision to read off one.
    expect(decisionOf(board.children[0]!.description)).toBeNull();
    expect(board.children.flatMap((child) => child.keyResults.map((kr) => [kr.metric, kr.kind, kr.target]))).toEqual([
      ["Subscribers", "gate", 1000],
      ["Watch hours", "gate", 4000],
      ["Videos published", "leading", 12],
      ["Gear revenue", "lagging", 500],
    ]);

    // Four numbers, on the leaves, each with the basis it was drafted on — two on a fact, one on the Boss's word.
    const numbers = await treeKeyResults(ctx, company.id, board);
    expect(numbers).toHaveLength(4);
    expect(numbers.filter((kr) => kr.basis.kind === "finding").map((kr) => kr.basis.id)).toEqual([findingIds[0], findingIds[0], findingIds[1]]);
    expect(numbers.find((kr) => kr.metric === "Videos published")?.basis).toMatchObject({ kind: "boss", id: null, note: "One a week is what you said you could film" });

    expect(await ctx.services.orientation.find(company.id)).toMatchObject({ stage: "okr", draftGoalId: goal.id });
  });

  it("refuses a number on a sub-objective that has children of its own, naming the field", async () => {
    const { company, token } = await aChiefCompany(ctx);
    const res = await draft(token, aTree({ children: [aNode({ keyResults: [aKeyResult()], children: [aNode({ title: "Ship a gear review a week" })] })] }));
    expect(res.status).toBe(400);
    expect(JSON.stringify(await res.json())).toContain("Key results belong on a sub-objective with no children of its own");
    expect(await goals(company.id)).toHaveLength(0);
    expect(await ctx.services.orientation.find(company.id)).toMatchObject({ stage: "objective", draftGoalId: null });
  });

  it("refuses a fourth level, and a digit in any title", async () => {
    const { company, token } = await aChiefCompany(ctx);
    const fourDeep = aTree({ children: [aNode({ children: [aNode({ title: "Ship a gear review a week", children: [aNode({ title: "Film on the trail" })] })] })] });
    expect((await draft(token, fourDeep)).status).toBe(400);
    expect((await draft(token, aTree({ objective: { title: "Reach 1000 subscribers", decision: "as_is" } }))).status).toBe(400);
    expect((await draft(token, aTree({ children: [aNode({ title: "Publish 52 videos", keyResults: [aKeyResult()] })] }))).status).toBe(400);
    expect(await goals(company.id)).toHaveLength(0);
  });

  it("refuses a basis the research does not declare, and one it declares that belongs to another company", async () => {
    const { company, token, findingIds } = await aChiefWithFindings();
    const onAFact = (id: string | undefined, research: Record<string, unknown>) => aTree({ children: [aNode({ keyResults: [aKeyResult({ basis: { kind: "finding", id, note: "The Partner Programme asks for a thousand" } })] })], research });

    // The shape's half of D3: a number resting on a fact nobody listed in `research` is a number with a buried source.
    const undeclared = await draft(token, onAFact(findingIds[0], {}));
    expect(undeclared.status).toBe(400);
    expect(JSON.stringify(await undeclared.json())).toContain("Every finding or assumption a key result rests on must be named in research");

    // The server's half: declared, well-formed, and another company's row entirely.
    const other = (await createCompany(ctx, { name: "Other", slug: "other-video" })) as { id: string };
    const otherChief = (await hireAgent(ctx, other.id, { role: "chief_of_staff", name: "Their Chief" })) as { id: string };
    const stranger = (await recordVideoFindings(ctx, other.id, otherChief.id))[0]!;
    const foreign = await draft(token, onAFact(stranger.id, { findingIds: [stranger.id] }));
    expect(foreign.status).toBe(400);
    expect(JSON.stringify(await foreign.json())).toContain("children.0.keyResults.0.basis.id");

    // And an id of nothing at all is refused the same way.
    expect((await draft(token, onAFact(UNKNOWN_ID, { findingIds: [UNKNOWN_ID] }))).status).toBe(400);
    // Nothing was written by any of them.
    expect(await goals(company.id)).toHaveLength(0);
    expect(await allKeyResultIds(company.id)).toEqual([]);
    expect(await ctx.services.orientation.find(company.id)).toMatchObject({ stage: "objective", draftGoalId: null });
  });

  it("replaces the subtree on a redraft, leaving no orphan goal or key result behind", async () => {
    const { company, token, findingIds } = await aChiefWithFindings();
    const first = (await (await draft(token, videoTree(findingIds))).json()) as { goal: GoalDetail; tree: GoalTreeNode };
    const before = await allKeyResultIds(company.id);
    expect(before).toHaveLength(4);

    const res = await draft(token, aTree({ objective: { title: "Become the channel runners trust", decision: "scoped", decisionNote: "You said this year; the Partner Programme takes two quarters." }, children: [aNode({ keyResults: [...VIDEO_KEY_RESULTS] })] }));
    expect(res.status).toBe(201);
    const { goal, tree: board } = (await res.json()) as { goal: GoalDetail; tree: GoalTreeNode };

    // The Boss keeps looking at the same board: the root is reused, retitled, with the new decision on it.
    expect(goal.id).toBe(first.goal.id);
    expect(goal.title).toBe("Become the channel runners trust");
    expect(goal.description).toBe("Decision: scoped\nYou said this year; the Partner Programme takes two quarters.");
    expect(decisionOf(goal.description)?.decision).toBe("scoped");

    // One child now, with three numbers; the two old children and their four numbers are gone, not alongside.
    const rows = await goals(company.id);
    expect(rows).toHaveLength(2);
    expect(rows.map((row) => row.id).sort()).toEqual([goal.id, board.children[0]!.id].sort());
    const after = await allKeyResultIds(company.id);
    expect(after).toHaveLength(3);
    expect(after.some((id) => before.includes(id))).toBe(false);
    expect(board.children[0]?.keyResults.map((kr) => kr.metric)).toEqual(["Subscribers", "Videos published", "Watch time"]);
    expect(await ctx.services.orientation.find(company.id)).toMatchObject({ stage: "okr", draftGoalId: goal.id });
  });

  it("is refused once the objective is agreed, and leaves the tree untouched", async () => {
    const { company, token, draft: agreed, keyResults } = await aChiefCompanyWithAgreedOkr(ctx);
    const res = await draft(token, aTree({ objective: { title: "Something else entirely", decision: "as_is" } }));
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: { message: string } }).error.message).toContain("agreed");
    expect(await goals(company.id)).toHaveLength(3);
    expect((await ctx.services.goals.get(company.id, agreed.id)).status).toBe("active");
    expect((await allKeyResultIds(company.id)).sort()).toEqual(keyResults.map((kr) => kr.id).sort());
  });
});

describe("POST /agents/me/okr-drafts/agree (mark_okr_agreed)", () => {
  it("flips every node of the tree to active, not only the root, and the stage to team_pending", async () => {
    const { company, token, findingIds } = await aChiefWithFindings();
    const { goal } = (await (await draft(token, videoTree(findingIds))).json()) as { goal: GoalDetail };
    const res = await agree(token);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ stage: "team_pending" });

    const rows = await goals(company.id);
    expect(rows).toHaveLength(3);
    expect(rows.every((row) => row.status === "active")).toBe(true);
    expect(rows.map((row) => row.id)).toContain(goal.id);
    expect(await ctx.services.orientation.find(company.id)).toMatchObject({ stage: "team_pending" });
  });

  it("leaves a draft goal that is not on the tree alone", async () => {
    const { company, token, findingIds } = await aChiefWithFindings();
    await draft(token, videoTree(findingIds));
    const elsewhere = (await (await ctx.request("POST", `/api/v1/companies/${company.id}/goals`, { title: "Something else entirely", status: "draft" })).json()) as { id: string };
    expect((await agree(token)).status).toBe(200);
    expect((await ctx.services.goals.get(company.id, elsewhere.id)).status).toBe("draft");
  });

  it("is a conflict before anything is drafted", async () => {
    const { token } = await aChiefCompany(ctx);
    expect((await agree(token)).status).toBe(409);
  });
});

describe("GET /companies/{id}/goals/tree over the objective tree", () => {
  it("shows the numbers under the leaves they are on, with their kind, and names the owner the objective has", async () => {
    const { company, chief, tree: board } = await aChiefCompanyWithAgreedOkr(ctx);
    const roots = await tree(company.id);
    expect(roots.map((root) => root.id)).toEqual([board.id]);
    const root = roots[0]!;

    // The objective is the Chief's, by name; a sub-objective has no owner yet, so it carries no name at all.
    expect(root.ownerName).toBe(chief.name);
    expect(root.keyResults).toEqual([]);
    for (const child of root.children) expect(child.ownerName).toBeUndefined();

    expect(flattenTree(root)).toHaveLength(3);
    expect(root.children.flatMap((child) => child.keyResults.map((kr) => [kr.metric, kr.kind, kr.current, kr.target, kr.unit, kr.unmeasured, kr.stale]))).toEqual([
      ["Subscribers", "gate", 0, 1000, "count", false, false],
      ["Watch hours", "gate", 0, 4000, "count", false, false],
      ["Videos published", "leading", 0, 12, "count", false, false],
      ["Gear revenue", "lagging", 0, 500, "usd", false, false],
    ]);
  });

  it("marks a number stale once the fact it rests on has been superseded", async () => {
    const { company, chief, findings } = await aChiefCompanyWithAgreedOkr(ctx);
    await ctx.services.evidence.recordFinding(company.id, { ...VIDEO_FINDINGS[0]!, statement: "The Partner Programme now asks for five hundred subscribers", supersedesId: findings[0]!.id }, { actor: { kind: "agent", id: chief.id } });
    const root = (await tree(company.id))[0]!;
    const stale = root.children.flatMap((child) => child.keyResults.filter((kr) => kr.stale).map((kr) => kr.metric));
    expect(stale).toEqual(["Subscribers", "Watch hours"]);
  });
});

describe("POST /agents/me/org-proposals (propose_team)", () => {
  it("is refused before agreement and opens an org_proposal approval over the tree's numbers after it", async () => {
    const { company, chief, token, conversationTaskId, findingIds } = await aChiefWithFindings();
    const { goal, tree: board } = (await (await draft(token, videoTree(findingIds))).json()) as { goal: GoalDetail; tree: GoalTreeNode };
    const numbers = await treeKeyResults(ctx, company.id, board);
    const early = await propose(token, { templateKey: "video_production", hires: defaultTeamHires(numbers) });
    expect(early.status).toBe(409);
    expect(((await early.json()) as { error: { message: string } }).error.message).toBe("The Boss has not agreed the objective yet");
    expect(await pendingProposals(company.id)).toHaveLength(0);

    expect((await agree(token)).status).toBe(200);
    const res = await propose(token, { templateKey: "video_production", budgetCents: 5000, hires: defaultTeamHires(numbers) });
    expect(res.status).toBe(201);
    const { approval } = (await res.json()) as { approval: Approval };
    expect(approval).toMatchObject({ kind: "org_proposal", status: "pending", title: "Team proposal", rationale: "The team to deliver the agreed objective", requestedBy: { kind: "agent", id: chief.id }, payload: { goalId: goal.id, conversationTaskId } });
    expect(approval.subject.kind).toBe("org_proposal");
    if (approval.subject.kind !== "org_proposal") throw new Error("unreachable");
    expect(approval.subject).toMatchObject({ objective: VIDEO_OBJECTIVE, budgetCents: 5000, templateKey: "video_production" });
    expect(approval.subject.hires).toHaveLength(4);
    expect(approval.subject.hires.map((h) => h.roleKey)).toEqual(["showrunner", "channel_analyst", "writer", "thumbnail_title_lead"]);
    expect(approval.subject.hires.filter((h) => h.lead).map((h) => h.title)).toEqual(["Showrunner"]);
    // Every owned number is one of the tree's leaves', which is where numbers live now.
    for (const hire of approval.subject.hires) expect(numbers.map((kr) => kr.id)).toContain(hire.ownsKeyResultId);

    const pending = await pendingProposals(company.id);
    expect(pending.map((a) => a.id)).toEqual([approval.id]);
    expect(await ctx.services.orientation.find(company.id)).toMatchObject({ stage: "team", proposalApprovalId: approval.id });
    // D10: not linked to the conversation, so the Boss's thread carries no "approval pending" sentence.
    expect((await ctx.services.approvals.get(company.id, approval.id)).tasks).toEqual([]);
    // No agent was hired: the team is created on approval, not now (D3).
    const agents = ((await (await ctx.request("GET", `/api/v1/companies/${company.id}/agents`)).json()) as { items: { role: string }[] }).items;
    expect(agents.map((a) => a.role)).toEqual(["chief_of_staff"]);
  });

  it("rejects an ownsKeyResultId that is not on the agreed tree, and a team of one", async () => {
    const { company, token, keyResults } = await aChiefCompanyWithAgreedOkr(ctx);
    const hires = defaultTeamHires(keyResults);
    const stranger = await propose(token, { hires: [hires[0], { ...hires[1], ownsKeyResultId: UNKNOWN_ID }] });
    expect(stranger.status).toBe(400);
    expect(JSON.stringify(await stranger.json())).toContain("hires.1.ownsKeyResultId");
    expect((await propose(token, { hires: [hires[0]] })).status).toBe(400);
    expect(await pendingProposals(company.id)).toHaveLength(0);
    expect(await ctx.services.orientation.find(company.id)).toMatchObject({ stage: "team_pending", proposalApprovalId: null });
  });

  it("a second propose_team cancels the first pending proposal", async () => {
    const { company, token, keyResults } = await aChiefCompanyWithAgreedOkr(ctx);
    const first = await proposeDefaultTeam(ctx, token, keyResults);
    const second = await proposeDefaultTeam(ctx, token, keyResults, { objective: "Become the channel runners come back to, weekly" });
    expect(second.id).not.toBe(first.id);
    expect((await pendingProposals(company.id)).map((a) => a.id)).toEqual([second.id]);
    expect(await ctx.services.approvals.get(company.id, first.id)).toMatchObject({ status: "cancelled", decidedBy: { kind: "agent" } });
    expect(await ctx.services.orientation.find(company.id)).toMatchObject({ stage: "team", proposalApprovalId: second.id });
  });

  it("the objective defaults to the agreed root's title and a hire may own no key result", async () => {
    const { token, keyResults } = await aChiefCompanyWithAgreedOkr(ctx);
    const hires = defaultTeamHires(keyResults).slice(0, 2).map((h) => ({ ...h, ownsKeyResultId: null }));
    const res = await propose(token, { hires });
    expect(res.status).toBe(201);
    const { approval } = (await res.json()) as { approval: Approval };
    expect(approval.subject).toMatchObject({ kind: "org_proposal", objective: VIDEO_OBJECTIVE, budgetCents: 0, templateKey: null });
  });
});

describe("the desk is the Chief's alone", () => {
  it("a non-chief agent is refused with 403 even with the claims", async () => {
    const { company, findingIds } = await aChiefWithFindings();
    const general = (await hireAgent(ctx, company.id, { role: "general", name: "Helper", harness: { kind: "fake", config: {} } })) as { id: string; apiKey: { token: string } };
    const trust = await ctx.request("PATCH", `/api/v1/companies/${company.id}/agents/${general.id}/trust`, { preset: "chief_of_staff" });
    expect(trust.status).toBe(200);
    const res = await draft(general.apiKey.token, videoTree(findingIds));
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: { code: string; message: string } }).error).toMatchObject({ code: "forbidden", message: expect.stringContaining("not the Chief of Staff") });
    expect((await agree(general.apiKey.token)).status).toBe(403);
    expect((await propose(general.apiKey.token, { hires: [] })).status).toBe(400); // the body fails first; the door is still closed:
    const invented: KeyResult[] = [{ id: UNKNOWN_ID, metric: "Subscribers", target: 1, unit: "count", dueDate: "2027-01-01" } as unknown as KeyResult];
    expect((await propose(general.apiKey.token, { hires: defaultTeamHires(invented) })).status).toBe(403);
    // Nothing moved.
    expect(await goals(company.id)).toHaveLength(0);
    expect(await ctx.services.orientation.find(company.id)).toMatchObject({ stage: "objective", draftGoalId: null });

    // And without the claim, the refusal is the claim's, before the role is looked at.
    const plain = (await hireAgent(ctx, company.id, { role: "engineer", name: "Builder", harness: { kind: "fake", config: {} } })) as { apiKey: { token: string } };
    const refused = await draft(plain.apiKey.token, videoTree(findingIds));
    expect(refused.status).toBe(403);
    expect(((await refused.json()) as { error: { code: string } }).error.code).toBe("missing_claim");
    // The operator's own session is not an agent at all.
    expect((await ctx.request("POST", "/api/v1/agents/me/okr-tree", videoTree(findingIds))).status).toBe(401);
  });
});
