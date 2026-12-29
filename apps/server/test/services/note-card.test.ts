import { and, eq, ne } from "drizzle-orm";
import { accessRequests, businessFunctions, newId, taskInteractions, tasks } from "@hindsightai/db";
import type { Actor } from "@hindsightai/shared";
import { createCompany, createTask } from "../support/fixtures";
import { createLegacyWorkflowContext, type TestContext } from "../support/harness";

/**
 * A request with `blocksTask: false` in its payload never holds its task. No agent asked it. The person sees it and
 * answers it. It changes nothing else about its task. A database can hold such a request: the question about a note
 * of the person.
 *
 * The proof: a connect task holds a setup request and a sign-in, and a second task holds only a sign-in. Each task
 * behaves the same with and without a card on it, when the card is the oldest open request on it. The same reads give the same answers, and the same
 * decline of the sign-in settles the same rows.
 */
let ctx: TestContext;

beforeAll(async () => {
  // Legacy fixture for kickoff steps and setup requests created on install.
  ctx = await createLegacyWorkflowContext({}, { databaseSuffix: "notecard" });
}, 120_000);
afterAll(() => ctx.close());

async function behaviorOfConnectTask(withCard: boolean) {
  await ctx.reset();
  const companyId = (await createCompany(ctx)).id;
  const by: Actor = { kind: "user", id: ctx.operator.id };
  await ctx.services.solutions.instantiate(companyId, "publish-long-form-content", { name: "", variables: {}, harness: { kind: "fake", model: null } }, by);
  const [task] = await ctx.db.select().from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.setupSlotKey, "google-analytics")));
  const [signIn] = await ctx.db.select().from(accessRequests).where(eq(accessRequests.taskId, task!.id));
  // A second task of the function holds only a sign-in. Waiting on you and the inbox show it.
  const plain = (await createTask(ctx, companyId, { title: "Placeholder task", businessFunctionId: task!.businessFunctionId })) as { id: string };
  const plainSignIn = (await ctx.services.accessRequests.raiseWithin(ctx.db, companyId, { account: "Account one", purpose: "Placeholder purpose", origins: ["https://one.example.com"] }, by, { taskId: plain.id }))!;

  const cardIds: string[] = [];
  if (withCard) for (const on of [task!.id, plain.id]) {
    const [card] = await ctx.db
      .insert(taskInteractions)
      .values({
        id: newId(),
        companyId,
        taskId: on,
        kind: "questions",
        status: "pending",
        title: "Placeholder question",
        payload: { questions: [{ id: "applies_to", prompt: "Placeholder", selectionMode: "single", required: true, allowOther: false, options: [{ id: "every", label: "One" }, { id: "only", label: "Two" }] }], noteSourceId: `comment:${on}`, blocksTask: false },
        requestedByAgentId: null,
        sourceRunId: null,
        idempotencyKey: `note:comment:${on}`,
        delivery: "not_applicable",
      })
      .returning();
    if (!card) throw new Error("The card was not written.");
    cardIds.push(card.id);
    // The card is the oldest open request on the task, so a read that takes the first one would find it.
    const old = new Date("2000-01-01T00:00:00.000Z");
    await ctx.db.update(taskInteractions).set({ createdAt: old, pendingSince: old }).where(eq(taskInteractions.id, card.id));
  }
  const notCard = (id: string | undefined) => !id || !cardIds.includes(id);

  const taskState = async () => {
    const [row] = await ctx.db.select({ status: tasks.status, blocked: tasks.blockedReasonCode }).from(tasks).where(eq(tasks.id, task!.id));
    return row;
  };
  const waiting = await ctx.services.waiting.list(companyId, new Date());
  const inbox = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/inbox`)).json()) as { decisions: { kind: string; interaction?: { id: string }; request?: { id: string } }[] };
  const before = {
    task: await taskState(),
    waitingQuestions: waiting.groups.flatMap((group) => group.questions).filter((question) => notCard(question.id)).length,
    waitingSignIns: waiting.groups.flatMap((group) => group.signIns).map((row) => (row.id === signIn!.id ? "connect" : row.id === plainSignIn.id ? "plain" : "other")).sort(),
    inboxSignIns: inbox.decisions.filter((row) => row.kind === "access_request").map((row) => (row.request?.id === signIn!.id ? "connect" : row.request?.id === plainSignIn.id ? "plain" : "other")).sort(),
    inboxOthers: inbox.decisions.filter((row) => row.kind !== "access_request" && notCard(row.interaction?.id)).length,
  };

  const decided = await ctx.request("POST", `/api/v1/companies/${companyId}/access-requests/${signIn!.id}/decide`, { status: "declined" });
  expect(decided.status, await decided.clone().text()).toBe(200);
  const requests = await ctx.db.select({ status: taskInteractions.status }).from(taskInteractions).where(and(eq(taskInteractions.taskId, task!.id), ...cardIds.map((id) => ne(taskInteractions.id, id))));
  const [fn] = await ctx.db.select({ status: businessFunctions.status }).from(businessFunctions).where(eq(businessFunctions.id, task!.businessFunctionId!));
  return { before, after: { task: await taskState(), requests: requests.map((row) => row.status).sort(), function: fn!.status } };
}

describe("a request with blocksTask false", () => {
  it("leaves a task with a sign-in and a setup request behaving the same", async () => {
    const without = await behaviorOfConnectTask(false);
    const withCard = await behaviorOfConnectTask(true);
    // The scenario holds what the test is about: a sign-in and a setup request that the decline settles.
    expect(without.before.waitingSignIns).toContain("plain");
    expect(without.before.inboxSignIns).toContain("plain");
    expect(without.after.requests).toContain("rejected");
    expect(withCard).toEqual(without);
  });
});
