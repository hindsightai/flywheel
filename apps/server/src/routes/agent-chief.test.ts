import { eq } from "drizzle-orm";
import { keyResults as keyResultsTable } from "@hindsight-os/db";
import type { Approval, ApprovalSubject, DecompositionStarted, GoalDetail, GoalTree, GoalTreeNode, KeyResult, OrientationShape, TaskComment, TaskDetail, ThreadItem } from "@hindsight-os/shared";
import { decisionOf } from "../services/okr-tree";
import {
  aChiefAtResearch,
  aChiefCompany,
  aChiefCompanyWithAgreedOkr,
  asAgent,
  createCompany,
  defaultTeamHires,
  defaultTeamWorkstreams,
  flattenTree,
  hireAgent,
  proposeDefaultTeam,
  recordVideoFindings,
  startDecomposition,
  treeKeyResults,
  wakesFor,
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
const start = (token: string, body: unknown = { shape: "initiative", because: "He wants this measured every week." }) => ctx.request("POST", "/api/v1/agents/me/start-decomposition", body, asAgent(token));
const agree = (token: string) => ctx.request("POST", "/api/v1/agents/me/okr-drafts/agree", undefined, asAgent(token));
const propose = (token: string, body: unknown) => ctx.request("POST", "/api/v1/agents/me/org-proposals", body, asAgent(token));

/** A key result, a sub-objective and a whole tree, each overridable, for the cases that are about one rule at a time. */
const aKeyResult = (over: Record<string, unknown> = {}) => ({ metric: "Subscribers", unit: "count", target: 1000, dueDate: "2027-04-01", kind: "lagging", basis: { kind: "boss", note: "You said a thousand by April" }, ...over });
const aNode = (over: Record<string, unknown> = {}) => ({ title: "Publish every week without fail", why: "A channel nobody can predict is a channel nobody comes back to", ...over });
const aTree = (over: Record<string, unknown> = {}) => ({ objective: { title: VIDEO_OBJECTIVE, decision: "as_is" }, children: [aNode({ keyResults: [aKeyResult()] })], research: {}, ...over });

/** D2: the two hires on a project's plan. Neither owns a key result, because a project has none. */
const PROJECT_HIRES = [
  { name: "Ada Vance", title: "Competitive Analyst", lead: true, mission: "Read what each named competitor sells and at what price.", ownsKeyResultId: null },
  { name: "Bo Ferrer", title: "Sales Writer", mission: "Write each card and have a seller check it.", ownsKeyResultId: null },
];

const goals = async (companyId: string) => ((await (await ctx.request("GET", `/api/v1/companies/${companyId}/goals`)).json()) as { items: { id: string; title: string; status: string; parentGoalId: string | null }[] }).items;
const tree = async (companyId: string) => ((await (await ctx.request("GET", `/api/v1/companies/${companyId}/goals/tree`)).json()) as GoalTree).roots;
/** Every key result row of the company, however it got there: what proves a redraft left no orphan behind. */
const allKeyResultIds = async (companyId: string) => (await ctx.db.select({ id: keyResultsTable.id }).from(keyResultsTable).where(eq(keyResultsTable.companyId, companyId))).map((row) => row.id);
const pendingProposals = async (companyId: string) => (await ctx.services.approvals.list(companyId, "pending")).items.filter((a) => a.kind === "org_proposal");

/**
 * A chief company at `research` with the two findings already on its record, so a tree may rest a number on one —
 * which is where a tree may first be drafted at all now (P10b Task 8).
 */
async function aChiefWithFindings(over: { shape?: OrientationShape } = {}) {
  const base = await aChiefAtResearch(ctx, undefined, over.shape ?? "initiative");
  const findings = await recordVideoFindings(ctx, base.company.id, base.chief.id);
  return { ...base, findingIds: findings.map((finding) => finding.id) };
}


/** The first thing the Boss says, which is his objective and so the project's name and the research task's title. */
const BOSS_OBJECTIVE = "Create a YouTube channel to make money";
/** What he answered when she asked him for the detail. It is not the objective, and must not name anything. */
const BOSS_ANSWER = "Trail running videos for runners training for their first ultra.";

/** The sentence she says at the handoff, pinned here: the Boss hears the same words every time. */
const HANDOFF_LINE =
  "That's your objective, Boss. Let's get started. I've opened the project and I'm on the first task now: finding out what this actually takes. Watch it below, and I'll post what I find as I find it.";

/**
 * A chief company at `details`, in the order a real conversation runs: the Boss says what he wants, she asks what
 * it is about (her question is what moves the stage), and he answers. Both of his messages are on the thread, which
 * is the whole point — the project is named after the first, never the last.
 */
async function aChiefAtDetails() {
  const base = await aChiefCompany(ctx);
  const comment = (body: string, token?: string) => ctx.request("POST", `/api/v1/companies/${base.company.id}/tasks/${base.conversationTaskId}/comments`, { body }, token ? asAgent(token) : undefined);
  expect((await comment(BOSS_OBJECTIVE)).status).toBe(201);
  expect((await comment("What is the channel about, Boss, and who is it for?", base.token)).status).toBe(201);
  expect((await comment(BOSS_ANSWER)).status).toBe(201);
  expect(await ctx.services.orientation.find(base.company.id)).toMatchObject({ stage: "details" });
  return base;
}

/** The conversation's comments, oldest first. */
async function comments(companyId: string, taskId: string): Promise<TaskComment[]> {
  const { items } = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${taskId}/thread`)).json()) as { items: ThreadItem[] };
  return items.flatMap((item) => (item.type === "comment" ? [item.comment] : []));
}

describe("POST /agents/me/start-decomposition (start_decomposition)", () => {
  it("opens the objective's project and her two tasks, the second blocked by the first, with exactly one wake, and says her line on the conversation", async () => {
    const { company, chief, token, conversationTaskId } = await aChiefAtDetails();
    const before = await wakesFor(ctx, company.id, chief.id);

    const res = await start(token);
    expect(res.status).toBe(201);
    const body = (await res.json()) as DecompositionStarted;

    // The project is the objective in the Boss's own words — the FIRST thing he said, not the discovery he answered
    // afterwards — hers to lead.
    expect(body.project).toMatchObject({ name: BOSS_OBJECTIVE, status: "active", lead: { kind: "agent", id: chief.id }, goalId: null, keyResultId: null });
    // D5: the Chief's own breakdown is finished when the Boss has agreed a board. No outside day fixes that.
    expect(body.project).toMatchObject({ scheduleKind: "asap", targetDate: null });
    expect(body.project.name).not.toContain("Trail running");
    /**
     * The key comes from the company's name, not the project's. A project is named after what the Boss said, which
     * is a sentence: "I want competitive battlecards and competitive analysis for Hindsight Agent Memory" gave
     * `IWCBCA`, and every task under it read `IWCBCA-4`. "Acme Video" gives `AV`.
     */
    expect(body.project.key).toBe("AV");

    // Two tasks of her own, both in that project, the research first and the drafting behind it, each with its
    // deliverable and the tool that hands it over in the description.
    expect(body.tasks).toHaveLength(2);
    expect(body.tasks.map((task) => task.title)).toEqual([`Find out what this takes: ${BOSS_OBJECTIVE}`, "Draft the objective tree"]);
    for (const task of body.tasks) expect(task).toMatchObject({ projectId: body.project.id, assignee: { kind: "agent", id: chief.id }, status: "todo" });
    expect(body.tasks[0]?.description).toBe("Record each fact with `record_fact` and each guess with `record_assumption`.");
    expect(body.tasks[1]?.description).toBe("Draft the objective tree with `draft_okr_tree`; every key result needs a basis.");
    expect(body.tasks.map((task) => task.identifier.split("-")[0])).toEqual([body.project.key, body.project.key]);

    // The chain is a `blocks` relation, which is what frees the second when the first closes.
    const drafting = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks/${body.tasks[1]!.id}`)).json()) as TaskDetail;
    expect(drafting.relations.map((relation) => [relation.kind, relation.taskId, relation.relatedTaskId])).toEqual([["blocks", body.tasks[0]!.id, body.tasks[1]!.id]]);

    // Exactly one wake: the research is assigned, the drafting is not, and her own sentence wakes nobody.
    const added = (await wakesFor(ctx, company.id, chief.id)).filter((wake) => !before.some((earlier) => earlier.id === wake.id));
    expect(added.map((wake) => [wake.reason, wake.taskId])).toEqual([["assigned", body.tasks[0]!.id]]);

    expect(await ctx.services.orientation.find(company.id)).toMatchObject({ stage: "research", objectiveProjectId: body.project.id });

    // The line is hers, on the conversation, in the words the product promises.
    expect(body.line).toBe(HANDOFF_LINE);
    const hers = (await comments(company.id, conversationTaskId)).filter((comment) => comment.body === HANDOFF_LINE);
    expect(hers).toHaveLength(1);
    expect(hers[0]?.author).toEqual({ kind: "agent", id: chief.id });
  });

  it("frees the drafting task with a dependency_cleared wake once the research closes", async () => {
    const { company, chief, token } = await aChiefAtDetails();
    const { tasks } = await startDecomposition(ctx, token);
    expect((await ctx.request("PATCH", `/api/v1/companies/${company.id}/tasks/${tasks[0]!.id}`, { status: "done" })).status).toBe(200);
    const wakes = await wakesFor(ctx, company.id, chief.id);
    expect(wakes.filter((wake) => wake.reason === "dependency_cleared").map((wake) => wake.taskId)).toEqual([tasks[1]!.id]);
  });

  it("is refused from objective, writing no project and no task", async () => {
    const { company, token } = await aChiefCompany(ctx);
    const res = await start(token);
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: { message: string } }).error.message).toContain("the breakdown starts from details");
    expect(await ctx.services.projects.list(company.id)).toEqual([]);
    expect(await ctx.services.orientation.find(company.id)).toMatchObject({ stage: "objective", objectiveProjectId: null });
  });

  it("is refused a second time: the objective already has a project", async () => {
    const { company, chief, token } = await aChiefAtDetails();
    const first = await startDecomposition(ctx, token);
    const again = await start(token);
    expect(again.status).toBe(409);
    expect(((await again.json()) as { error: { message: string } }).error.message).toContain("already started");
    // Nothing was written twice: one project, two tasks, one wake.
    expect((await ctx.services.projects.list(company.id)).map((project) => project.id)).toEqual([first.project.id]);
    const inProject = ((await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks?projectId=${first.project.id}`)).json()) as { items: { id: string }[] }).items;
    expect(inProject.map((task) => task.id).sort()).toEqual(first.tasks.map((task) => task.id).sort());
    expect((await wakesFor(ctx, company.id, chief.id)).filter((wake) => wake.reason === "assigned")).toHaveLength(1);
  });

  it("refuses draft_okr_tree from details: research precedes numbers", async () => {
    const { company, token } = await aChiefAtDetails();
    const res = await draft(token, aTree());
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: { message: string } }).error.message).toContain("start_decomposition");
    expect(await goals(company.id)).toHaveLength(0);
    expect(await ctx.services.orientation.find(company.id)).toMatchObject({ stage: "details", draftGoalId: null });
  });

  it("is the Chief's alone, and needs the claim", async () => {
    const { company, token } = await aChiefAtDetails();
    const general = (await hireAgent(ctx, company.id, { role: "general", name: "Helper", harness: { kind: "fake", config: {} } })) as { id: string; apiKey: { token: string } };
    expect((await ctx.request("PATCH", `/api/v1/companies/${company.id}/agents/${general.id}/trust`, { preset: "chief_of_staff" })).status).toBe(200);
    const refused = await start(general.apiKey.token);
    expect(refused.status).toBe(403);
    expect(((await refused.json()) as { error: { message: string } }).error.message).toContain("not the Chief of Staff");

    const plain = (await hireAgent(ctx, company.id, { role: "engineer", name: "Builder", harness: { kind: "fake", config: {} } })) as { apiKey: { token: string } };
    expect(((await (await start(plain.apiKey.token)).json()) as { error: { code: string } }).error.code).toBe("missing_claim");
    // The operator's own session is not an agent at all, and nothing was written by any of them.
    // The body is the one `start` sends. The validator runs before the handler, so a call with no body answers 400,
    // and this case is about who may call the route.
    expect((await ctx.request("POST", "/api/v1/agents/me/start-decomposition", { shape: "initiative", because: "He wants this measured every week." })).status).toBe(401);
    expect(await ctx.services.projects.list(company.id)).toEqual([]);
    expect(await ctx.services.orientation.find(company.id)).toMatchObject({ stage: "details", objectiveProjectId: null });
    // And it is still hers to call.
    expect((await start(token)).status).toBe(201);
  });

  /**
   * D1: she names the shape and says why, in one sentence, before she does anything. The Boss reads it and can
   * argue with it. He is never asked to classify his own request.
   */
  it("opens a project-shaped breakdown: the plan task instead of the tree task, and her sentence naming the shape", async () => {
    const { company, token, conversationTaskId } = await aChiefAtDetails();
    const res = await ctx.request("POST", "/api/v1/agents/me/start-decomposition", { shape: "project", because: "He asked for one set of battlecards and named them." }, asAgent(token));
    expect(res.status).toBe(201);
    const body = (await res.json()) as DecompositionStarted;

    expect(body.tasks.map((task) => task.title)).toEqual([`Find out what this takes: ${BOSS_OBJECTIVE}`, "Write the plan"]);
    expect(body.tasks[1]?.description).toBe("Write the plan with `propose_team`: the deliverable, how you get there, who does it, and what you are not doing.");
    expect(body.project.deliverable).toBe("A plan the Boss has approved");
    expect(await ctx.services.orientation.find(company.id)).toMatchObject({ stage: "research", shape: "project", shapeBecause: "He asked for one set of battlecards and named them." });

    // Two sentences of hers, the shape first, then the one the product always says. Both on the conversation.
    const said = (await comments(company.id, conversationTaskId)).map((comment) => comment.body);
    expect(body.shapeLine).toContain("This is a project");
    expect(body.shapeLine).toContain("He asked for one set of battlecards and named them.");
    expect(said.filter((body) => body === HANDOFF_LINE)).toHaveLength(1);
    expect(said.indexOf(body.shapeLine)).toBeLessThan(said.indexOf(HANDOFF_LINE));
  });

  it("opens an initiative-shaped breakdown unchanged, and says so", async () => {
    const { company, token } = await aChiefAtDetails();
    const body = await startDecomposition(ctx, token, { shape: "initiative", because: "He wants this measured every week." });
    expect(body.tasks[1]?.title).toBe("Draft the objective tree");
    expect(body.project.deliverable).toBe("An objective tree the Boss has agreed");
    expect(body.shapeLine).toContain("This is an initiative");
    expect(await ctx.services.orientation.find(company.id)).toMatchObject({ shape: "initiative" });
  });

  it("refuses a handoff with no shape, and one with no reason, writing nothing", async () => {
    const { company, token } = await aChiefAtDetails();
    expect((await ctx.request("POST", "/api/v1/agents/me/start-decomposition", {}, asAgent(token))).status).toBe(400);
    expect((await ctx.request("POST", "/api/v1/agents/me/start-decomposition", { shape: "project", because: " " }, asAgent(token))).status).toBe(400);
    expect(await ctx.services.projects.list(company.id)).toEqual([]);
    expect(await ctx.services.orientation.find(company.id)).toMatchObject({ stage: "details", shape: null });
  });
});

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
    const { company, token } = await aChiefAtResearch(ctx);
    const res = await draft(token, aTree({ children: [aNode({ keyResults: [aKeyResult()], children: [aNode({ title: "Ship a gear review a week" })] })] }));
    expect(res.status).toBe(400);
    expect(JSON.stringify(await res.json())).toContain("Key results belong on a sub-objective with no children of its own");
    expect(await goals(company.id)).toHaveLength(0);
    expect(await ctx.services.orientation.find(company.id)).toMatchObject({ stage: "research", draftGoalId: null });
  });

  it("refuses a fourth level, and a digit in any title", async () => {
    const { company, token } = await aChiefAtResearch(ctx);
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
    expect(await ctx.services.orientation.find(company.id)).toMatchObject({ stage: "research", draftGoalId: null });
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

  it("opens her propose-team task in the objective's project, with its wake, because propose_team is refused before agreement", async () => {
    const { company, chief, token, findingIds, project } = await aChiefWithFindings();
    await draft(token, videoTree(findingIds));
    const before = await wakesFor(ctx, company.id, chief.id);
    expect((await agree(token)).status).toBe(200);

    const inProject = ((await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks?projectId=${project.id}`)).json()) as { items: { id: string; title: string; description: string; assignee: unknown; status: string }[] }).items;
    const propose = inProject.filter((task) => task.title === "Propose the team");
    expect(propose).toHaveLength(1);
    expect(propose[0]).toMatchObject({ assignee: { kind: "agent", id: chief.id }, status: "todo", description: "Propose the team with `propose_team`; one owner per leading key result." });

    const added = (await wakesFor(ctx, company.id, chief.id)).filter((wake) => !before.some((earlier) => earlier.id === wake.id));
    expect(added.map((wake) => [wake.reason, wake.taskId])).toEqual([["assigned", propose[0]!.id]]);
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
    const teamHires = defaultTeamHires(numbers);
    const res = await propose(token, { templateKey: "video_production", budgetCents: 5000, hires: teamHires, workstreams: defaultTeamWorkstreams(numbers, teamHires) });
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

  /**
   * The Boss approves a proposal hire by hire, and a ticked hire is named rather than numbered, so two hires
   * with one name make a tick ambiguous: hiring both is not what he asked for. Two agents in one company
   * sharing a name is unreadable on every other page besides.
   */
  it("rejects two hires that share a name, and names the second one's field", async () => {
    const { company, token, keyResults } = await aChiefCompanyWithAgreedOkr(ctx);
    const hires = defaultTeamHires(keyResults);
    const twins = await propose(token, { hires: [hires[0], { ...hires[1], name: hires[0]!.name }] });
    expect(twins.status).toBe(400);
    expect(JSON.stringify(await twins.json())).toContain("hires.1.name");
    expect(await pendingProposals(company.id)).toHaveLength(0);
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
    const res = await propose(token, { hires, workstreams: defaultTeamWorkstreams(keyResults, hires) });
    expect(res.status).toBe(201);
    const { approval } = (await res.json()) as { approval: Approval };
    expect(approval.subject).toMatchObject({ kind: "org_proposal", objective: VIDEO_OBJECTIVE, budgetCents: 0, templateKey: null });
  });

  /**
   * D3: the plan says how. An initiative's plan ties each number to the work that moves it, and at least one piece
   * of that work repeats, because a number nobody reads again is not measured.
   */
  describe("the operational layer on an initiative's plan", () => {
    it("carries the layer onto the subject, with the cadence in words the server wrote", async () => {
      const { company, token, keyResults } = await aChiefCompanyWithAgreedOkr(ctx);
      const hires = defaultTeamHires(keyResults);
      const res = await propose(token, { hires, workstreams: defaultTeamWorkstreams(keyResults, hires) });
      expect(res.status).toBe(201);
      const { approval } = (await res.json()) as { approval: Approval };
      const subject = approval.subject as Extract<ApprovalSubject, { kind: "org_proposal" }>;
      expect(subject.workstreams?.length).toBeGreaterThanOrEqual(2);
      const repeating = subject.workstreams!.filter((stream) => stream.kind === "routine");
      expect(repeating.length).toBeGreaterThan(0);
      // The words are the server's, from the same function a routine's own page reads.
      expect(repeating[0]!.cadenceDescribes).toBe("Every Monday at 09:00");
      expect(subject.workstreams!.every((stream) => stream.movesKeyResultId !== null)).toBe(true);
      expect(company.id).toBeDefined();
    });

    it("refuses a plan with no workstreams", async () => {
      const { token, keyResults } = await aChiefCompanyWithAgreedOkr(ctx);
      expect((await propose(token, { hires: defaultTeamHires(keyResults), workstreams: [] })).status).toBe(400);
    });

    /**
     * The ceiling on what one click starts. Four numbers, two pieces of work each, is eight projects and eight runs
     * at once on a live company, with no way back. P10c already found four projects unreadable.
     */
    it("refuses more work than the tree has numbers plus two, and more than two against one number", async () => {
      const { token, keyResults } = await aChiefCompanyWithAgreedOkr(ctx);
      expect(keyResults.length).toBe(4);
      const hires = defaultTeamHires(keyResults);
      const one = defaultTeamWorkstreams(keyResults, hires)[0]!;
      // Six is the ceiling for a four-number tree, so seven is refused.
      const seven = Array.from({ length: 7 }, (_item, index) => ({ ...one, name: `Stream ${index}`, movesKeyResultId: keyResults[index % keyResults.length]!.id }));
      const res = await propose(token, { hires, workstreams: seven });
      expect(res.status).toBe(400);
      expect(await res.text()).toMatch(/at most 6/);

      // Three against the first number, inside the plan's own ceiling, is still refused.
      const crowded = [...defaultTeamWorkstreams(keyResults, hires), { ...one, name: "A third on the same number" }];
      expect(crowded).toHaveLength(6);
      expect(crowded.filter((stream) => stream.movesKeyResultId === keyResults[0]!.id)).toHaveLength(3);
      const second = await propose(token, { hires, workstreams: crowded });
      expect(second.status).toBe(400);
      expect(await second.text()).toContain(keyResults[0]!.metric);
    });

    it("takes the plan at the ceiling: one piece of work per number, plus its reading", async () => {
      const { token, keyResults } = await aChiefCompanyWithAgreedOkr(ctx);
      const hires = defaultTeamHires(keyResults);
      expect((await propose(token, { hires, workstreams: defaultTeamWorkstreams(keyResults, hires) })).status).toBe(201);
    });

    it("refuses a number with no work behind it, and names which number", async () => {
      const { token, keyResults } = await aChiefCompanyWithAgreedOkr(ctx);
      const hires = defaultTeamHires(keyResults);
      const streams = defaultTeamWorkstreams(keyResults, hires).filter((stream) => stream.movesKeyResultId !== keyResults[0]!.id);
      const res = await propose(token, { hires, workstreams: streams });
      expect(res.status).toBe(400);
      expect(await res.text()).toContain(keyResults[0]!.metric);
    });

    it("refuses a plan where nothing repeats", async () => {
      const { token, keyResults } = await aChiefCompanyWithAgreedOkr(ctx);
      const hires = defaultTeamHires(keyResults);
      const bounded = defaultTeamWorkstreams(keyResults, hires).map((stream) => ({ ...stream, kind: "project" as const, cadence: null }));
      const res = await propose(token, { hires, workstreams: bounded });
      expect(res.status).toBe(400);
      expect(await res.text()).toMatch(/repeats/i);
    });

    it("refuses a cadence that can never fire, before anything is written", async () => {
      const { company, token, keyResults } = await aChiefCompanyWithAgreedOkr(ctx);
      const hires = defaultTeamHires(keyResults);
      const streams = defaultTeamWorkstreams(keyResults, hires).map((stream) => (stream.kind === "routine" ? { ...stream, cadence: { kind: "cron" as const, expression: "0 9 31 2 *", timeZone: "UTC" } } : stream));
      expect((await propose(token, { hires, workstreams: streams })).status).toBe(400);
      expect((await ctx.services.approvals.list(company.id, "all")).items.filter((a) => a.kind === "org_proposal")).toHaveLength(0);
    });

    it("refuses an owner nobody proposed, a key result off the tree, and a guess that is already settled", async () => {
      const { company, token, keyResults, chief } = await aChiefCompanyWithAgreedOkr(ctx);
      const hires = defaultTeamHires(keyResults);
      const streams = defaultTeamWorkstreams(keyResults, hires);
      expect((await propose(token, { hires, workstreams: streams.map((stream, index) => (index === 0 ? { ...stream, ownerName: "Nobody At All" } : stream)) })).status).toBe(400);
      expect((await propose(token, { hires, workstreams: streams.map((stream, index) => (index === 0 ? { ...stream, movesKeyResultId: UNKNOWN_ID } : stream)) })).status).toBe(400);
      const guess = await ctx.services.evidence.recordAssumption(company.id, { statement: "Three competitors is the whole set." }, { actor: { kind: "agent", id: chief.id } });
      await ctx.services.evidence.resolveAssumption(company.id, guess.id, { status: "confirmed" });
      expect((await propose(token, { hires, workstreams: streams.map((stream, index) => (index === 0 ? { ...stream, testsAssumptionId: guess.id } : stream)) })).status).toBe(400);
    });

    it("carries an open guess onto the plan in words, so the page shows no identifier", async () => {
      const { company, token, keyResults, chief } = await aChiefCompanyWithAgreedOkr(ctx);
      const hires = defaultTeamHires(keyResults);
      const guess = await ctx.services.evidence.recordAssumption(company.id, { statement: "Weekly posting is what returns a viewer." }, { actor: { kind: "agent", id: chief.id } });
      const streams = defaultTeamWorkstreams(keyResults, hires).map((stream, index) => (index === 0 ? { ...stream, testsAssumptionId: guess.id } : stream));
      const res = await propose(token, { hires, workstreams: streams });
      expect(res.status).toBe(201);
      const subject = ((await res.json()) as { approval: Approval }).approval.subject as Extract<ApprovalSubject, { kind: "org_proposal" }>;
      expect(subject.workstreams![0]!.testsAssumption).toBe("Weekly posting is what returns a viewer.");
    });
  });
});

/** D2 and D3: a project's plan carries the same layer and names no number, because it has none. */
describe("the operational layer on a project's plan", () => {
  it("takes workstreams with no key result, and refuses one that names a number", async () => {
    const { token } = await aChiefAtResearch(ctx, undefined, "project");
    const plan = { objective: "Win more deals against our closest competitor", deliverable: "A battlecard for each of the three named competitors", hires: PROJECT_HIRES, workstreams: [{ name: "The three battlecards", kind: "project" as const, deliverable: "A battlecard for each of the three named competitors", ownerName: PROJECT_HIRES[0]!.name, byDate: "2027-04-01" }] };
    expect((await propose(token, plan)).status).toBe(201);
    expect((await propose(token, { ...plan, workstreams: [{ ...plan.workstreams[0]!, movesKeyResultId: UNKNOWN_ID }] })).status).toBe(400);
  });

  it("does not insist a project's plan repeats: three cards written once is a whole plan", async () => {
    const { token } = await aChiefAtResearch(ctx, undefined, "project");
    const res = await propose(token, { objective: "Win more deals against our closest competitor", deliverable: "A battlecard for each of the three named competitors", hires: PROJECT_HIRES, workstreams: [{ name: "The three battlecards", kind: "project" as const, deliverable: "A battlecard for each of the three named competitors" }] });
    expect(res.status).toBe(201);
  });
});

/**
 * D2: a project's plan is shorter and it is the same object. It names what gets handed over and how she gets
 * there. It names no key results, because there are none, and the Boss approves it once.
 */
describe("propose_team for a project", () => {
  const plan = {
    objective: "Win more deals against our closest competitor",
    deliverable: "A battlecard for each of the three named competitors",
    notDoing: ["No pricing changes. The cards describe what we already sell."],
    hires: PROJECT_HIRES,
    // P11c D3: the plan says how. One bounded piece of work, naming no number, because a project has none.
    workstreams: [{ name: "The three battlecards", kind: "project" as const, deliverable: "A battlecard for each of the three named competitors", ownerName: PROJECT_HIRES[0]!.name, byDate: "2027-04-01" }],
  };

  it("takes the plan straight out of research, with no tree and nothing agreed", async () => {
    const { company, token } = await aChiefAtResearch(ctx, undefined, "project");
    const res = await propose(token, plan);
    expect(res.status).toBe(201);
    const { approval } = (await res.json()) as { approval: Approval };
    expect(approval.subject).toMatchObject({ kind: "org_proposal", shape: "project", objective: plan.objective, deliverable: plan.deliverable, keyResults: [], notDoing: plan.notDoing });
    expect(approval.payload).toMatchObject({ goalId: null });
    expect(await ctx.services.orientation.find(company.id)).toMatchObject({ stage: "team", draftGoalId: null, agreedAt: null });
    expect(await goals(company.id)).toHaveLength(0);
  });

  it("closes her plan task, because the plan is the thing that task asked for", async () => {
    const { company, token } = await aChiefAtResearch(ctx, undefined, "project");
    await propose(token, plan);
    const open = ((await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks?status=todo`)).json()) as { items: { title: string }[] }).items;
    expect(open.map((task) => task.title)).not.toContain("Write the plan");
  });

  it("refuses a project plan with no deliverable, and one that names a key result", async () => {
    const { token } = await aChiefAtResearch(ctx, undefined, "project");
    const { deliverable: _deliverable, ...noDeliverable } = plan;
    expect((await propose(token, noDeliverable)).status).toBe(400);
    expect((await propose(token, { ...plan, hires: [{ ...plan.hires[0]!, ownsKeyResultId: UNKNOWN_ID }, plan.hires[1]!] })).status).toBe(400);
  });

  it("refuses a project plan with no objective: there is no agreed goal to borrow a title from", async () => {
    const { token } = await aChiefAtResearch(ctx, undefined, "project");
    const { objective: _objective, ...noObjective } = plan;
    expect((await propose(token, noObjective)).status).toBe(400);
  });

  it("refuses a deliverable on an initiative's proposal: the key results are how we will know", async () => {
    const { token, keyResults } = await aChiefCompanyWithAgreedOkr(ctx);
    expect((await propose(token, { hires: defaultTeamHires(keyResults), deliverable: "A battlecard set" })).status).toBe(400);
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
    expect(await ctx.services.orientation.find(company.id)).toMatchObject({ stage: "research", draftGoalId: null });

    // And without the claim, the refusal is the claim's, before the role is looked at.
    const plain = (await hireAgent(ctx, company.id, { role: "engineer", name: "Builder", harness: { kind: "fake", config: {} } })) as { apiKey: { token: string } };
    const refused = await draft(plain.apiKey.token, videoTree(findingIds));
    expect(refused.status).toBe(403);
    expect(((await refused.json()) as { error: { code: string } }).error.code).toBe("missing_claim");
    // The operator's own session is not an agent at all.
    expect((await ctx.request("POST", "/api/v1/agents/me/okr-tree", videoTree(findingIds))).status).toBe(401);
  });
});

describe("the objective's project and the objective", () => {
  it("the first tree joins the project her research ran in to the objective, so the goal page finds the work", async () => {
    const { company, chief, token, project } = await aChiefAtResearch(ctx);
    const findings = await recordVideoFindings(ctx, company.id, chief.id);
    const res = await ctx.request("POST", "/api/v1/agents/me/okr-tree", videoTree(findings.map((f) => f.id)), asAgent(token));
    expect(res.status).toBe(201);
    const root = ((await res.json()) as { goal: { id: string } }).goal;
    const after = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/projects/${project.id}`)).json()) as { goalId: string | null };
    expect(after.goalId).toBe(root.id);
  });
});

describe("one owner per number", () => {
  it("refuses a proposal where two hires own the same key result, naming the second", async () => {
    const { company, token, keyResults } = await aChiefCompanyWithAgreedOkr(ctx);
    const first = keyResults[0]!;
    const hires = [
      { name: "Ada Vance", title: "Showrunner", lead: true, mission: `Own ${first.metric}.`, ownsKeyResultId: first.id },
      { name: "Bo Ferrer", title: "Channel Analyst", mission: `Own ${first.metric} too.`, ownsKeyResultId: first.id },
    ];
    const workstreams = [{ name: `Read ${first.metric}`, kind: "routine" as const, deliverable: `A weekly reading of ${first.metric}`, cadence: { kind: "cron" as const, expression: "0 9 * * 1", timeZone: "UTC" }, movesKeyResultId: first.id }];
    const res = await ctx.request("POST", "/api/v1/agents/me/org-proposals", { hires, workstreams }, asAgent(token));
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: { details: { fields: [{ path: "hires.1.ownsKeyResultId" }] } } });
    expect(((await (await ctx.request("GET", `/api/v1/companies/${company.id}/approvals`)).json()) as { items: unknown[] }).items).toHaveLength(0);
  });
});

/**
 * D1: the Boss overrules her. He reads "This is a project" and says he wants it measured, so she changes it and
 * says so. The change is a tool call and not a side effect of some other tool, because the Boss has to see it.
 */
describe("POST /agents/me/shape (set_shape)", () => {
  const setShape = (token: string, body: unknown) => ctx.request("POST", "/api/v1/agents/me/shape", body, asAgent(token));
  const approve = (companyId: string, approvalId: string) => ctx.request("POST", `/api/v1/companies/${companyId}/approvals/${approvalId}/approve`, { decisionNote: "" });
  const findingIdsFor = async (companyId: string) => (await ctx.services.evidence.listFindings(companyId)).map((finding) => finding.id);

  it("changes the shape, retitles her second task, and says the new sentence on the conversation", async () => {
    const { company, token, conversationTaskId } = await aChiefAtDetails();
    const started = await startDecomposition(ctx, token, { shape: "project", because: "One set of battlecards." });
    const res = await setShape(token, { shape: "initiative", because: "He wants a weekly number on it." });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ shape: "initiative", stage: "research" });

    expect(await ctx.services.orientation.find(company.id)).toMatchObject({ shape: "initiative", shapeBecause: "He wants a weekly number on it." });
    const second = await ctx.services.tasks.get(company.id, started.tasks[1]!.id);
    expect(second).toMatchObject({ title: "Draft the objective tree", status: "todo" });
    expect((await comments(company.id, conversationTaskId)).map((comment) => comment.body)).toContainEqual(expect.stringContaining("This is an initiative"));
  });

  it("unblocks the tree it used to refuse", async () => {
    const { company, token } = await aChiefWithFindings({ shape: "project" });
    expect((await draft(token, videoTree(await findingIdsFor(company.id)))).status).toBe(409);
    expect((await setShape(token, { shape: "initiative", because: "He wants a weekly number on it." })).status).toBe(200);
    expect((await draft(token, videoTree(await findingIdsFor(company.id)))).status).toBe(201);
  });

  it("is refused before the handoff, and refused once the team is approved", async () => {
    // Its own name, because the running company below takes the fixture default.
    const early = await aChiefCompany(ctx, { name: "Acme Early", slug: "acme-early" });
    expect((await setShape(early.token, { shape: "project", because: "x" })).status).toBe(409);

    const running = await aChiefCompanyWithAgreedOkr(ctx);
    const proposal = await proposeDefaultTeam(ctx, running.token, running.keyResults);
    expect((await approve(running.company.id, proposal.id)).status).toBe(200);
    expect((await setShape(running.token, { shape: "project", because: "x" })).status).toBe(409);
  });

  /**
   * The switch at `team` leaves her an initiative with no board, and her brief sends her to draft one. The route
   * has to let her, or the only answer she has to a Boss who declined her plan is a dead end.
   */
  it("leaves the tree open after a switch at team", async () => {
    const { company, chief, token } = await aChiefAtResearch(ctx, undefined, "project");
    // Her plan reaches the desk, which is what puts a project at `team`. `propose_team` carries a project plan from
    // Task 6 on, so the proposal is made through the orientation service here.
    const plan = await ctx.services.approvals.create(company.id, { kind: "generic", title: "The plan", rationale: "", payload: {}, subject: { kind: "unrenderable" }, taskIds: [] }, { kind: "agent", id: chief.id });
    expect(await ctx.services.orientation.onProposal(company.id, plan.id)).toMatchObject({ stage: "team", shape: "project", draftGoalId: null });

    expect((await setShape(token, { shape: "initiative", because: "He wants a weekly number on it." })).status).toBe(200);
    await recordVideoFindings(ctx, company.id, chief.id);
    expect((await draft(token, videoTree(await findingIdsFor(company.id)))).status).toBe(201);
  });

  it("is the Chief's alone, needs the claim, and needs a reason", async () => {
    const { company, token } = await aChiefAtResearch(ctx);
    expect((await setShape(token, { shape: "project" })).status).toBe(400);
    const plain = (await hireAgent(ctx, company.id, { role: "engineer", name: "Builder", harness: { kind: "fake", config: {} } })) as { apiKey: { token: string } };
    expect(((await (await setShape(plain.apiKey.token, { shape: "project", because: "x" })).json()) as { error: { code: string } }).error.code).toBe("missing_claim");
    expect((await ctx.request("POST", "/api/v1/agents/me/shape", { shape: "project", because: "x" })).status).toBe(401);
  });
});
