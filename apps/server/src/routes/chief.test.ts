import { and, asc, eq } from "drizzle-orm";
import { taskActivity } from "@hindsight-os/db";
import type { ChiefState, GoalDetail, GoalTreeNode, TaskComment, ThreadItem } from "@hindsight-os/shared";
import { aChiefAtResearch, aChiefCompany, asAgent, createCompany, recordVideoFindings, startDecomposition, treeKeyResults, videoTree, wakesFor } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
beforeEach(() => ctx.reset());
afterAll(() => ctx.close());

const AGREEMENT = "That's right, Chief. The objective and key results are agreed. What team do we need to deliver them?";

const state = (companyId: string) => ctx.request("GET", `/api/v1/companies/${companyId}/chief`);
const message = (companyId: string, body: unknown) => ctx.request("POST", `/api/v1/companies/${companyId}/chief/messages`, body);
const agree = (companyId: string) => ctx.request("POST", `/api/v1/companies/${companyId}/chief/agree`);
/**
 * P10b: the board is a tree, so the fixture's draft is one — the objective, two sub-objectives, and the numbers on
 * them, resting on the two facts the Chief's research established first.
 *
 * Task 8: and the walk to it goes through the handoff, because a tree cannot be drafted before the research task
 * that pays for it exists — her question moves the orientation to `details`, `start_decomposition` to `research`.
 */
async function draft(companyId: string, chiefId: string, token: string, conversationTaskId: string) {
  const asked = await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${conversationTaskId}/comments`, { body: "What is the channel about, Boss, and who is it for?" }, asAgent(token));
  expect(asked.status).toBe(201);
  await startDecomposition(ctx, token);
  const findings = await recordVideoFindings(ctx, companyId, chiefId);
  return ctx.request("POST", "/api/v1/agents/me/okr-tree", videoTree(findings.map((f) => f.id)), asAgent(token));
}

/** The conversation's comments, oldest first, as the operator's thread shows them. */
async function comments(companyId: string, taskId: string): Promise<TaskComment[]> {
  const res = await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${taskId}/thread`);
  expect(res.status).toBe(200);
  const { items } = (await res.json()) as { items: ThreadItem[] };
  return items.flatMap((item) => (item.type === "comment" ? [item.comment] : []));
}

const stageOf = async (companyId: string) => (await ctx.services.orientation.find(companyId))?.stage;

describe("GET /companies/{id}/chief", () => {
  it("answers the home page's state for a fresh chief company: objective, no boards, nobody typing", async () => {
    const { company, chief, conversationTaskId } = await aChiefCompany(ctx);
    const res = await state(company.id);
    expect(res.status).toBe(200);
    const body = (await res.json()) as ChiefState;
    expect(body.stage).toBe("objective");
    expect(body.chief.id).toBe(chief.id);
    expect(body.conversationTaskId).toBe(conversationTaskId);
    expect(body.draftGoal).toBeNull();
    expect(body.proposal).toBeNull();
    expect(body.liveRunId).toBeNull();
  });

  it("is 404 for a company that never onboarded", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    expect((await state(company.id)).status).toBe(404);
  });
});

describe("POST /companies/{id}/chief/messages", () => {
  it("is the Boss's comment on the conversation task: the thread shows it, the Chief is woken, and the stage waits for her question", async () => {
    const { company, chief, conversationTaskId } = await aChiefCompany(ctx);
    const res = await message(company.id, { body: "I run a video channel about trail running." });
    expect(res.status).toBe(201);
    const comment = (await res.json()) as TaskComment;
    expect(comment).toMatchObject({ taskId: conversationTaskId, body: "I run a video channel about trail running.", author: { kind: "user", id: ctx.operator.id } });

    const thread = await comments(company.id, conversationTaskId);
    expect(thread.map((c) => c.id)).toContain(comment.id);

    const wakes = await wakesFor(ctx, company.id, chief.id);
    expect(wakes.filter((w) => w.reason === "commented")).toHaveLength(1);
    expect(wakes.find((w) => w.reason === "commented")?.taskId).toBe(conversationTaskId);

    expect(await stageOf(company.id)).toBe("objective");
  });

  /**
   * A chief of staff who has to be woken up is not one. The Boss hit this three times in one evening: he typed,
   * the comment landed, the `commented` wake was refused because she was paused, and nothing anywhere said so.
   */
  it("puts a Chief the operator paused back on duty, because the Boss speaking to her is the instruction", async () => {
    const { company, chief } = await aChiefCompany(ctx);
    expect((await ctx.request("POST", `/api/v1/companies/${company.id}/agents/${chief.id}/pause`, {})).status).toBe(200);
    expect((await (await ctx.request("GET", `/api/v1/companies/${company.id}/agents/${chief.id}`)).json())).toMatchObject({ status: "paused", pauseReason: "manual" });

    expect((await message(company.id, { body: "Catch me up on what is blocked." })).status).toBe(201);

    const after = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/agents/${chief.id}`)).json()) as { status: string; pauseReason: string | null };
    expect(after).toMatchObject({ status: "active", pauseReason: null });
    // And the wake his words enqueued is hers to take, rather than one admission will refuse.
    expect((await wakesFor(ctx, company.id, chief.id)).filter((w) => w.reason === "commented")).toHaveLength(1);
  });

  /**
   * The judgement in the rule: a hand that paused her is a hand that can change its mind, and a sentence does not
   * undo a spend limit. A budget hard stop stays exactly where it is.
   */
  it("leaves a budget hard stop alone: a sentence does not undo a spend limit", async () => {
    const { company, chief } = await aChiefCompany(ctx);
    await ctx.services.agents.pause(company.id, chief.id, "budget");

    expect((await message(company.id, { body: "What happened?" })).status).toBe(201);

    expect((await (await ctx.request("GET", `/api/v1/companies/${company.id}/agents/${chief.id}`)).json())).toMatchObject({ status: "paused", pauseReason: "budget" });
  });

  it("rejects an empty message, and a company without a Chief is 404", async () => {
    const { company } = await aChiefCompany(ctx);
    expect((await message(company.id, { body: "   " })).status).toBe(400);
    const plain = (await createCompany(ctx)) as { id: string };
    expect((await message(plain.id, { body: "Hello?" })).status).toBe(404);
  });
});

describe("POST /companies/{id}/chief/agree", () => {
  it("from okr: the goal goes active, the stage to team_pending, and the agreement sentence lands on the thread as the Boss's words", async () => {
    const { company, chief, token, conversationTaskId } = await aChiefCompany(ctx);
    const drafted = await draft(company.id, chief.id, token, conversationTaskId);
    expect(drafted.status).toBe(201);
    const { goal } = (await drafted.json()) as { goal: GoalDetail };

    const res = await agree(company.id);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ stage: "team_pending" });

    const goals = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/goals/${goal.id}`)).json()) as GoalDetail;
    expect(goals.status).toBe("active");

    const thread = await comments(company.id, conversationTaskId);
    const sentence = thread.filter((c) => c.body === AGREEMENT);
    expect(sentence).toHaveLength(1);
    expect(sentence[0]?.author).toEqual({ kind: "user", id: ctx.operator.id });

    const wakes = await wakesFor(ctx, company.id, chief.id);
    expect(wakes.some((w) => w.reason === "commented" && (w.payload as { commentIds?: string[] }).commentIds?.includes(sentence[0]!.id))).toBe(true);
  });

  it("is idempotent once agreed: a second call answers the stage and posts nothing", async () => {
    const { company, chief, token, conversationTaskId } = await aChiefCompany(ctx);
    await draft(company.id, chief.id, token, conversationTaskId);
    expect((await agree(company.id)).status).toBe(200);
    const before = await comments(company.id, conversationTaskId);

    const again = await agree(company.id);
    expect(again.status).toBe(200);
    expect(await again.json()).toEqual({ stage: "team_pending" });
    expect(await comments(company.id, conversationTaskId)).toHaveLength(before.length);
    expect(before.filter((c) => c.body === AGREEMENT)).toHaveLength(1);
  });

  it("is 409 while nothing is on the desk, and 404 for a company without a Chief", async () => {
    const { company, conversationTaskId } = await aChiefCompany(ctx);
    // The onboarding already said its opening lines on the thread; the refusal adds nothing to them.
    const before = await comments(company.id, conversationTaskId);
    const res = await agree(company.id);
    expect(res.status).toBe(409);
    expect(JSON.stringify(await res.json())).toContain("Nothing is on the desk to agree yet");
    expect(await stageOf(company.id)).toBe("objective");
    expect(await comments(company.id, conversationTaskId)).toHaveLength(before.length);

    const plain = (await createCompany(ctx)) as { id: string };
    expect((await agree(plain.id)).status).toBe(404);
  });
});

describe("PATCH /companies/{id}/key-results/{krId} on the draft board", () => {
  it("writes a key_result_edited activity on the conversation task, which the Chief's brief lists as a recent edit", async () => {
    const { company, chief, token, conversationTaskId } = await aChiefCompany(ctx);
    const { tree } = (await (await draft(company.id, chief.id, token, conversationTaskId)).json()) as { tree: GoalTreeNode };
    // The numbers are on the tree's leaves now, not on the root objective; the Boss's edit to one is still her edit.
    const subscribers = (await treeKeyResults(ctx, company.id, tree)).find((kr) => kr.metric === "Subscribers");
    expect(subscribers).toBeDefined();

    const res = await ctx.request("PATCH", `/api/v1/companies/${company.id}/key-results/${subscribers!.id}`, { target: 2000 });
    expect(res.status).toBe(200);

    const rows = await ctx.db
      .select()
      .from(taskActivity)
      .where(and(eq(taskActivity.taskId, conversationTaskId), eq(taskActivity.kind, "key_result_edited")))
      .orderBy(asc(taskActivity.createdAt), asc(taskActivity.id));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ actorKind: "user", actorId: ctx.operator.id, data: { keyResultId: subscribers!.id, metric: "Subscribers", target: 2000 } });

    const prompt = await ctx.services.orientation.forPrompt(company.id);
    expect(prompt?.recentEdits).toEqual(["Subscribers target now 2,000"]);
    // An edit is not a message: the stage does not move.
    expect(await stageOf(company.id)).toBe("okr");
  });

  it("writes no activity for a key result off the draft board", async () => {
    const { company, conversationTaskId } = await aChiefCompany(ctx);
    const other = (await (await ctx.request("POST", `/api/v1/companies/${company.id}/goals`, { title: "Something else entirely" })).json()) as { id: string };
    const kr = (await (await ctx.request("POST", `/api/v1/companies/${company.id}/goals/${other.id}/key-results`, { metric: "Sponsors", unit: "count", target: 3, dueDate: "2027-04-01", kind: "lagging", basis: { kind: "boss", note: "Three sponsors is what you asked for" } })).json()) as { id: string };
    expect((await ctx.request("PATCH", `/api/v1/companies/${company.id}/key-results/${kr.id}`, { target: 5 })).status).toBe(200);
    const rows = await ctx.db.select().from(taskActivity).where(and(eq(taskActivity.taskId, conversationTaskId), eq(taskActivity.kind, "key_result_edited")));
    expect(rows).toHaveLength(0);
  });
});

describe("the operator comment path and the orientation (D1)", () => {
  it("the Boss's comment leaves objective alone; the Chief's own comment there (her question) moves it to details", async () => {
    const { company, chief, token, conversationTaskId } = await aChiefCompany(ctx);
    const first = await ctx.request("POST", `/api/v1/companies/${company.id}/tasks/${conversationTaskId}/comments`, { body: "A channel runners come back to." });
    expect(first.status).toBe(201);
    expect(await stageOf(company.id)).toBe("objective");

    const asked = await ctx.request("POST", `/api/v1/companies/${company.id}/tasks/${conversationTaskId}/comments`, { body: "What is the channel about, Boss, and who is it for?" }, asAgent(token));
    expect(asked.status).toBe(201);
    expect(await stageOf(company.id)).toBe("details");
    expect(chief.role).toBe("chief_of_staff");
  });

  /**
   * P10b Task 8: `research` is where she works for a few hours and posts what she finds, and the Boss answers in
   * the same thread. Neither side of that conversation may move the stage, or the breakdown would end the moment
   * somebody said something.
   */
  it("leaves the stage alone at research: her findings posts and the Boss's replies move nothing", async () => {
    const { company, token, conversationTaskId } = await aChiefAtResearch(ctx);
    expect(await stageOf(company.id)).toBe("research");
    const hers = await ctx.request("POST", `/api/v1/companies/${company.id}/tasks/${conversationTaskId}/comments`, { body: "The Partner Programme asks for a thousand subscribers." }, asAgent(token));
    expect(hers.status).toBe(201);
    expect(await stageOf(company.id)).toBe("research");

    expect((await message(company.id, { body: "Good to know." })).status).toBe(201);
    expect(await stageOf(company.id)).toBe("research");
    // The one Boss answer that was counted is the one he gave at `details`; nothing here is a question answered.
    expect((await ctx.services.orientation.find(company.id))?.questionsAsked).toBe(1);
  });

  it("a user comment on some other task leaves the orientation alone", async () => {
    const { company } = await aChiefCompany(ctx);
    const task = (await (await ctx.request("POST", `/api/v1/companies/${company.id}/tasks`, { title: "Unrelated" })).json()) as { id: string };
    expect((await ctx.request("POST", `/api/v1/companies/${company.id}/tasks/${task.id}/comments`, { body: "Not for the Chief." })).status).toBe(201);
    expect(await stageOf(company.id)).toBe("objective");
  });
});

it("the conversation itself never sits in the inbox as a review", async () => {
  const { company } = await aChiefCompany(ctx);
  const inbox = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/inbox`)).json()) as { items: unknown[]; decisions: unknown[] };
  expect(inbox.items).toHaveLength(0);
  expect(inbox.decisions).toHaveLength(0);
});
