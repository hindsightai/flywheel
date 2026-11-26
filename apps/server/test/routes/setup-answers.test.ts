import { eq } from "drizzle-orm";
import { businessFunctions, memoryPages, northStars, tasks } from "@hindsight-os/db";
import { MeasureDefine } from "@hindsight-os/shared";
import type { AccessRequestView, BusinessFunction, Task, TaskInteraction } from "@hindsight-os/shared";
import { setupRequestOf } from "../../src/services/setup";
import { createBusinessFunction, createCompany, createTask, createTeam } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

// A test waits up to 5 s for a retain that runs after the commit. The test timeout must be longer than that wait.
vi.setConfig({ testTimeout: 15_000 });

/**
 * Answering a setup task.
 *
 * An install makes one task per setup question and one per connection. Each carries one request to the person.
 * The answer closes the task with the answer as its resolution. The function starts when no setup task of it is
 * still open. Part 3 moved these behaviours here from the case answer route.
 */
let ctx: TestContext;
let companyId: string;
let teamId: string;
let functionId: string;
beforeAll(async () => {
  ctx = await createTestContext({}, { runtime: "manual" });
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
  teamId = (await createTeam(ctx, companyId)).id;
  functionId = (
    await createBusinessFunction(ctx, companyId, {
      teamId,
      name: "Example channel",
      slug: "example-channel",
      status: "setting_up",
      traits: { reviewableOutput: true, hasStages: true, owedToAPerson: true },
    })
  ).id;
});
afterAll(() => ctx.close());

const base = () => `/api/v1/companies/${companyId}`;
const json = async <T>(method: string, path: string, body?: unknown) => (await (await ctx.request(method, `${base()}${path}`, body)).json()) as T;

/** A setup task and its request, written the way the install writes them. An optional one holds nothing. */
async function setupTask(title: string, ask: Parameters<typeof setupRequestOf>[2], under: string | null = functionId, optional = false, northStar = false): Promise<{ task: Task; request: TaskInteraction }> {
  const task = (await createTask(ctx, companyId, { title, ...(under ? { businessFunctionId: under } : {}) })) as Task;
  const made = setupRequestOf(title, "", ask);
  // An older install asked for the north star in setup. The answer path still reads such a request.
  const create = northStar ? { ...made, payload: { ...made.payload, northStar: true } } : made;
  const request = await ctx.services.interactions.raiseSetupWithin(ctx.db, companyId, task.id, create as typeof made, { optional });
  return { task, request };
}

/** A setup task that asks the person to pick one of two subjects. */
const question = (title = "What should this channel be about?") =>
  setupTask(title, {
    verb: "decide",
    options: [
      { key: "how-things-work", label: "How things work", detail: "Engineering, nature, history" },
      { key: "ai-news", label: "AI news", detail: "" },
    ],
  });

/** A setup task that asks the person to go and do something no agent can do. */
const chore = (title = "Verify your phone number on YouTube") => setupTask(title, { verb: "do", instruction: "Open youtube.com/verify_phone_number and verify a phone number.", confirmLabel: "I verified it", inWords: false });

const theFunction = () => json<BusinessFunction>("GET", `/business-functions/${functionId}`);
const taskRow = async (id: string) => (await ctx.db.select().from(tasks).where(eq(tasks.id, id)))[0]!;
const respond = (id: string, answer: { optionIds?: string[]; otherText?: string }) => ctx.request("POST", `${base()}/interactions/${id}/respond`, { answers: [{ questionId: "answer", ...answer }] });
const accept = (id: string, note?: string) => ctx.request("POST", `${base()}/interactions/${id}/accept`, note === undefined ? {} : { note });
const reject = (id: string, reason = "") => ctx.request("POST", `${base()}/interactions/${id}/reject`, { reason });

/** PRD 4.1 and AC 1: the setup ask for the north star that an older install made. The options are the measures the entry names. */
const northStarAsk = async () => {
  for (const [key, name] of [["readers", "Readers"], ["sign-ups", "Sign-ups"]] as const) await ctx.services.facts.define(companyId, functionId, MeasureDefine.parse({ key, name, source: "agent", from: "An agent of the team" }));
  return setupTask(
    "Set the north star",
    { verb: "decide", options: [{ key: "readers", label: "Readers", detail: "Each person who read a page" }, { key: "sign-ups", label: "Sign-ups", detail: "" }] },
    functionId,
    false,
    true,
  );
};
const answerNorthStar = (id: string, northStar: Record<string, unknown> | undefined) => ctx.request("POST", `${base()}/interactions/${id}/respond`, northStar ? { northStar } : { answers: [{ questionId: "answer", optionIds: ["readers"] }] });

describe("answering the north star in setup", () => {
  it("creates the active north star with the statement, the measure and the done value", async () => {
    const { task, request } = await northStarAsk();
    expect(request).toMatchObject({ kind: "questions", payload: { northStar: true } });
    const res = await answerNorthStar(request.id, { statement: "More readers each week", measureKey: "readers", doneValue: 5000 });
    expect(res.status, await res.clone().text()).toBe(200);
    const rows = await ctx.db.select().from(northStars).where(eq(northStars.businessFunctionId, functionId));
    expect(rows).toEqual([expect.objectContaining({ statement: "More readers each week", measureKey: "readers", doneValue: 5000, status: "active" })]);
    expect(await taskRow(task.id)).toMatchObject({ status: "done", resolution: "The north star: More readers each week. The measure: Readers. The done value: 5000." });
  });

  /** Fix M: the setup answer does what the person's PUT does after the commit: the north-star event and the north star page. */
  it("retains the north-star event and makes the north star page after the commit", async () => {
    const { request } = await northStarAsk();
    expect((await answerNorthStar(request.id, { statement: "More readers each week", measureKey: "readers", doneValue: 5000 })).status).toBe(200);
    const [set] = await ctx.db.select().from(northStars).where(eq(northStars.businessFunctionId, functionId));
    const deadline = Date.now() + 5000;
    let page: (typeof memoryPages.$inferSelect)[] = [];
    for (;;) {
      page = await ctx.db.select().from(memoryPages).where(eq(memoryPages.businessFunctionId, functionId));
      const retained = ctx.hindsight.retained("hos-acme-media-network").filter((item) => item.tags.includes("kind:north-star"));
      if ((page.some((row) => row.kind === "north-star") && retained.length > 0) || Date.now() > deadline) {
        expect(retained).toEqual([expect.objectContaining({ documentId: `north-star:${set!.id}` })]);
        expect(retained[0]!.tags).toEqual(expect.arrayContaining(["measure:readers"]));
        break;
      }
      await new Promise((r) => setTimeout(r, 20));
    }
    expect(page.filter((row) => row.kind === "north-star")).toHaveLength(1);
  });

  it("takes no done value", async () => {
    const { request } = await northStarAsk();
    expect((await answerNorthStar(request.id, { statement: "More sign-ups", measureKey: "sign-ups" })).status).toBe(200);
    const rows = await ctx.db.select().from(northStars).where(eq(northStars.businessFunctionId, functionId));
    expect(rows).toEqual([expect.objectContaining({ measureKey: "sign-ups", doneValue: null })]);
  });

  /**
   * The north star answer and a saved sign-in at the same time. Each is a last answer. The sign-in updates its task
   * twice and takes KEY SHARE on the function row. The north star answer takes NO KEY UPDATE, so neither waits on the other forever.
   */
  it("sets the north star and starts the function once when a sign-in is saved at the same time", async () => {
    const { request } = await northStarAsk();
    const connect = await chore("Connect Slack");
    const by = { kind: "user" as const, id: ctx.operator.id };
    const signIn = await ctx.services.accessRequests.raiseWithin(ctx.db, companyId, { account: "Slack", purpose: "Publish the card where sellers read.", origins: ["https://slack.com"] }, by, { taskId: connect.task.id });
    const [answered] = await Promise.all([answerNorthStar(request.id, { statement: "More readers each week", measureKey: "readers" }), ctx.services.accessRequests.decide(companyId, signIn!.id, { status: "connected" }, by)]);
    expect(answered.status).toBe(200);
    expect(await ctx.db.select().from(northStars).where(eq(northStars.businessFunctionId, functionId))).toHaveLength(1);
    expect((await theFunction()).status).toBe("running");
  });

  /**
   * The race of the test above, in a fixed order. An open transaction holds KEY SHARE on the function row, as a
   * sign-in does after its task update. The north star answer must finish while that lock is held. FOR UPDATE waits on it.
   */
  it("answers the north star while another transaction holds KEY SHARE on the function row", async () => {
    const { request } = await northStarAsk();
    let outcome: number | "blocked" = "blocked";
    await ctx.db.transaction(async (tx) => {
      await tx.select({ id: businessFunctions.id }).from(businessFunctions).where(eq(businessFunctions.id, functionId)).for("key share");
      const blocked = new Promise<"blocked">((resolve) => setTimeout(() => resolve("blocked"), 3000));
      outcome = await Promise.race([answerNorthStar(request.id, { statement: "More readers each week", measureKey: "readers" }).then((res) => res.status), blocked]);
    });
    expect(outcome).toBe(200);
  });

  it("refuses a measure the ask does not offer, and an answer with no north star", async () => {
    const { task, request } = await northStarAsk();
    const wrong = await answerNorthStar(request.id, { statement: "More views", measureKey: "views" });
    expect(wrong.status).toBe(400);
    expect((await wrong.json()).error.details.field).toBe("measureKey");
    const none = await answerNorthStar(request.id, undefined);
    expect(none.status).toBe(400);
    expect((await none.json()).error.details.field).toBe("northStar");
    expect((await taskRow(task.id)).status).not.toBe("done");
    expect(await ctx.db.select().from(northStars).where(eq(northStars.businessFunctionId, functionId))).toEqual([]);
  });
});

describe("answering a setup task", () => {
  it("takes the option a question offers and closes the task with that option and the person's words", async () => {
    const { task, request } = await question();
    const res = await respond(request.id, { optionIds: ["how-things-work"], otherText: "Start with bridges." });
    expect(res.status).toBe(200);
    // The request keeps the option id, so the agent that acts on the answer never parses the sentence.
    expect(await res.json()).toMatchObject({ status: "answered", result: { answers: [{ questionId: "answer", optionIds: ["how-things-work"] }] } });
    expect(await taskRow(task.id)).toMatchObject({ status: "done", resolution: "How things work. Start with bridges." });
  });

  it("refuses an option the question never offered, and an answer that says nothing at all", async () => {
    const { task, request } = await question();
    const wrong = await respond(request.id, { optionIds: ["something-else"] });
    expect(wrong.status).toBe(400);
    expect((await wrong.json()).error.details.field).toBe("optionIds");
    const empty = await respond(request.id, {});
    expect(empty.status).toBe(400);
    expect((await empty.json()).error.details.field).toBe("otherText");
    // Neither one closed the task or the request.
    expect((await taskRow(task.id)).status).not.toBe("done");
    const list = await json<{ items: TaskInteraction[] }>("GET", `/tasks/${task.id}/interactions`);
    expect(list.items[0]?.status).toBe("pending");
  });

  /** UX spec 5.6: the person's own words are an answer. The options are the help on offer. */
  it("takes a question answered in the person's own words", async () => {
    const { task, request } = await question();
    expect((await respond(request.id, { otherText: "Short explainers about how engines work." })).status).toBe(200);
    expect(await taskRow(task.id)).toMatchObject({ status: "done", resolution: "Short explainers about how engines work." });
  });

  it("takes the confirmation a chore asks for, with the label as the answer when the person said nothing", async () => {
    const { task, request } = await chore();
    const res = await accept(request.id);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: "accepted", delivery: "not_applicable" });
    expect(await taskRow(task.id)).toMatchObject({ status: "done", resolution: "I verified it" });
  });

  /** The resolution is what the person said. The button label is not part of the answer. */
  it("keeps the person's words as the answer to a chore", async () => {
    const { task, request } = await chore();
    expect((await accept(request.id, "Track Hindsight, Mem0, Zep and Letta.")).status).toBe(200);
    expect((await taskRow(task.id)).resolution).toBe("Track Hindsight, Mem0, Zep and Letta.");
  });

  /**
   * Run five: a question the person answers in words became a yes or no. The card had no text field, so the
   * answer saved was the button label. An ask marked `inWords` carries that mark, and a yes needs the words.
   */
  it("asks for the words on a question answered in words, and refuses a yes with none", async () => {
    const { task, request } = await setupTask("Which site is ours?", { verb: "do", instruction: "Give the address of our site.", confirmLabel: "Save the answer", inWords: true });
    expect(request).toMatchObject({ kind: "confirmation", payload: { prompt: "Give the address of our site.", acceptLabel: "Save the answer", inWords: true } });
    const empty = await accept(request.id);
    expect(empty.status).toBe(400);
    expect((await empty.json()).error.details.field).toBe("note");
    expect((await taskRow(task.id)).status).not.toBe("done");
    expect((await accept(request.id, "https://hindsight.vectorize.io")).status).toBe(200);
    expect(await taskRow(task.id)).toMatchObject({ status: "done", resolution: "https://hindsight.vectorize.io" });
  });

  it("keeps a chore a plain yes or no", async () => {
    const { request } = await chore();
    expect(request.payload).toMatchObject({ inWords: false });
  });

  /** The team carries on without it. The answer says so, and the function starts. */
  it("takes a decline on a chore, closes the task as skipped, and starts the function", async () => {
    const { task, request } = await chore("Connect Slack");
    expect((await reject(request.id, "We do not use Slack.")).status).toBe(200);
    expect(await taskRow(task.id)).toMatchObject({ status: "done", resolution: "Skipped. We do not use Slack." });
    expect((await theFunction()).status).toBe("running");
  });

  /** Left pending, the inbox lists the account as owed and a new ask for the same account is refused. */
  it("declines the sign-in a connect task carries, so nothing reads the account as still owed", async () => {
    const { task, request } = await chore("Connect Slack");
    const by = { kind: "user" as const, id: ctx.operator.id };
    const signIn = await ctx.services.accessRequests.raiseWithin(ctx.db, companyId, { account: "Slack", purpose: "Publish the card where sellers read.", origins: ["https://slack.com"] }, by, { taskId: task.id });
    expect(signIn?.status).toBe("pending");

    expect((await reject(request.id)).status).toBe(200);
    const view = await json<AccessRequestView>("GET", "/access-requests");
    expect(view.items.find((row) => row.id === signIn!.id)).toMatchObject({ status: "declined", decidedBy: by });
  });

  /** A saved sign-in closes the connect task and its request, and the function starts on that close. */
  it("closes the connect task and its request when the sign-in is saved, and starts the function", async () => {
    const { task, request } = await chore("Connect Slack");
    const by = { kind: "user" as const, id: ctx.operator.id };
    const signIn = await ctx.services.accessRequests.raiseWithin(ctx.db, companyId, { account: "Slack", purpose: "Publish the card where sellers read.", origins: ["https://slack.com"] }, by, { taskId: task.id });
    await ctx.services.accessRequests.decide(companyId, signIn!.id, { status: "connected" }, by);

    expect(await taskRow(task.id)).toMatchObject({ status: "done", resolution: "Connected Slack." });
    const list = await json<{ items: TaskInteraction[] }>("GET", `/tasks/${task.id}/interactions`);
    expect(list.items[0]).toMatchObject({ id: request.id, status: "accepted" });
    expect((await theFunction()).status).toBe("running");
  });

  it("refuses a decline on a question", async () => {
    const { task, request } = await question();
    expect((await reject(request.id)).status).toBe(400);
    expect((await taskRow(task.id)).status).not.toBe("done");
  });

  it("refuses a second answer to a request already answered", async () => {
    const { request } = await chore();
    expect((await accept(request.id)).status).toBe(200);
    expect((await accept(request.id)).status).toBe(409);
  });

  /** What the answer unblocks: the function runs once nobody owes it anything. */
  it("starts the function on the last answer, and leaves it setting up while one setup task is still owed", async () => {
    const first = await question();
    const second = await chore();
    expect((await theFunction()).status).toBe("setting_up");

    expect((await respond(first.request.id, { optionIds: ["ai-news"] })).status).toBe(200);
    expect((await theFunction()).status).toBe("setting_up");

    expect((await accept(second.request.id)).status).toBe(200);
    expect((await theFunction()).status).toBe("running");
  });

  /** Part 1: an optional request is a recommended tool or an ask that does not block. It holds nothing. */
  it("starts the function on the last blocking answer while an optional request is still open", async () => {
    const blocking = await chore();
    const optional = await setupTask("Connect search performance", { verb: "do", instruction: "Connect a tool for search performance.", confirmLabel: "I connected it", inWords: false }, functionId, true);
    expect(optional.request.payload).toMatchObject({ setup: true, optional: true });
    expect((await accept(blocking.request.id)).status).toBe(200);
    expect((await theFunction()).status).toBe("running");
    // Answered later, it still closes with the answer.
    expect((await accept(optional.request.id)).status).toBe(200);
    expect((await taskRow(optional.task.id)).status).toBe("done");
    expect((await theFunction()).status).toBe("running");
  });

  /** An open task of the function with no setup request on it is owed to nobody. */
  it("counts only setup requests as owed", async () => {
    const { request } = await chore();
    await createTask(ctx, companyId, { title: "Read what this company already pays for", businessFunctionId: functionId });
    expect((await accept(request.id)).status).toBe(200);
    expect((await theFunction()).status).toBe("running");
  });

  it("leaves a function that is already running alone, and answers a setup task under no function", async () => {
    await ctx.request("PATCH", `${base()}/business-functions/${functionId}`, { status: "running" });
    const { request } = await chore();
    expect((await accept(request.id)).status).toBe(200);
    expect((await theFunction()).status).toBe("running");

    const loose = await setupTask("Sign the lease", { verb: "do", instruction: "Sign it.", confirmLabel: "Signed", inWords: false }, null);
    expect((await accept(loose.request.id)).status).toBe(200);
    expect(await taskRow(loose.task.id)).toMatchObject({ status: "done", resolution: "Signed" });
  });

  /** Task 3.19: moved from the case tests. A setup task the person cancels owes nothing, so the function starts. */
  it("starts the function when the person cancels the last setup task", async () => {
    const first = await question();
    const second = await chore();
    expect((await respond(first.request.id, { optionIds: ["ai-news"] })).status).toBe(200);
    expect((await theFunction()).status).toBe("setting_up");

    expect((await ctx.request("PATCH", `${base()}/tasks/${second.task.id}`, { status: "cancelled" })).status).toBe(200);
    expect((await theFunction()).status).toBe("running");
  });

  /** Task 3.19: moved from the case tests. A deleted setup task takes its request with it, so the function starts. */
  it("starts the function when the person deletes the last setup task", async () => {
    const first = await question();
    const second = await chore();
    expect((await respond(first.request.id, { optionIds: ["ai-news"] })).status).toBe(200);
    expect((await theFunction()).status).toBe("setting_up");

    expect((await ctx.request("DELETE", `${base()}/tasks/${second.task.id}`)).status).toBe(204);
    expect((await theFunction()).status).toBe("running");
  });

  it("is not found for a request in another company", async () => {
    const { request } = await chore();
    const other = await createCompany(ctx, { name: "Other", slug: "other" });
    expect((await ctx.request("POST", `/api/v1/companies/${other.id}/interactions/${request.id}/accept`, {})).status).toBe(404);
  });
});
