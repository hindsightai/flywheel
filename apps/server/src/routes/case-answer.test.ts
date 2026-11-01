import type { AccessRequestView, BusinessFunction, Case, CaseEventList } from "@hindsight-os/shared";
import { createBusinessFunction, createCompany, createTeam } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

/**
 * Answering a work item.
 *
 * The person gives the work item the one thing it asked for. The ask goes, the work item closes with the answer,
 * and the function starts when nothing is owed to a person any more.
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
      name: "Generated Genius AI",
      slug: "generated-genius-ai",
      status: "setting_up",
      traits: { reviewableOutput: true, hasStages: true, owedToAPerson: true },
    })
  ).id;
});
afterAll(() => ctx.close());

const base = () => `/api/v1/companies/${companyId}`;
const json = async <T>(method: string, path: string, body?: unknown) => (await (await ctx.request(method, `${base()}${path}`, body)).json()) as T;

/** A work item that asks the person to pick one of two subjects. */
const decideItem = (title = "What should this channel be about?") =>
  json<Case>("POST", "/cases", {
    title,
    businessFunctionId: functionId,
    asks: {
      verb: "decide",
      options: [
        { key: "how-things-work", label: "How things work", detail: "Engineering, nature, history" },
        { key: "ai-news", label: "AI news" },
      ],
    },
  });

/** A work item that asks the person to go and do something no agent can do. */
const doItem = (title = "Verify your phone number on YouTube") =>
  json<Case>("POST", "/cases", {
    title,
    businessFunctionId: functionId,
    asks: { verb: "do", instruction: "Open youtube.com/verify_phone_number and verify a phone number.", confirmLabel: "I verified it" },
  });

const theFunction = () => json<BusinessFunction>("GET", `/business-functions/${functionId}`);

describe("answering a work item", () => {
  /**
   * The ask stays on the closed work item.
   *
   * Clearing it made every finished setup item fall through to the generic case page: a work item with no ask
   * is not a work item any more. Status is what says it is done, and the queue already filters on status.
   */
  it("takes the option a decide asks for and closes the work item with that option", async () => {
    const item = await decideItem();
    const answered = await json<Case>("POST", `/cases/${item.id}/answer`, { optionKey: "how-things-work", note: "Start with bridges." });
    expect(answered).toMatchObject({ status: "resolved", resolution: "How things work. Start with bridges." });
    expect(answered.asks).toMatchObject({ verb: "decide" });

    // The timeline carries the option key, so the agent that acts on the answer never parses the sentence.
    const events = await json<CaseEventList>("GET", `/cases/${item.id}/events`);
    expect(events.items.at(-1)).toMatchObject({ kind: "resolved", data: { answer: { verb: "decide", optionKey: "how-things-work", label: "How things work", note: "Start with bridges." } } });
  });

  it("refuses an option the work item never offered, and an answer that says nothing at all", async () => {
    const item = await decideItem();
    const wrong = await ctx.request("POST", `${base()}/cases/${item.id}/answer`, { optionKey: "something-else" });
    expect(wrong.status).toBe(400);
    expect((await wrong.json()).error.details.field).toBe("optionKey");
    const empty = await ctx.request("POST", `${base()}/cases/${item.id}/answer`, {});
    expect(empty.status).toBe(400);
    expect((await empty.json()).error.details.field).toBe("note");
    // Neither one touched the ask.
    expect((await json<Case>("GET", `/cases/${item.id}`)).asks).toMatchObject({ verb: "decide" });
  });

  /**
   * UX spec 5.6: the question, a text box and a send button, and the options below are the help on offer.
   *
   * So the person's own words are an answer. Requiring an option key made somebody pick "research it" to say
   * what they already knew.
   */
  it("takes a decide answered in the person's own words", async () => {
    const item = await decideItem();
    const said = await ctx.request("POST", `${base()}/cases/${item.id}/answer`, { note: "Short explainers about how engines work." });
    expect(said.status).toBe(200);
    const after = await json<Case>("GET", `/cases/${item.id}`);
    expect(after.status).toBe("resolved");
    expect(after.resolution).toBe("Short explainers about how engines work.");
  });

  it("takes the confirmation a do asks for, and refuses an answer that confirms nothing", async () => {
    const item = await doItem();
    const unconfirmed = await ctx.request("POST", `${base()}/cases/${item.id}/answer`, { confirmed: false });
    expect(unconfirmed.status).toBe(400);
    expect((await unconfirmed.json()).error.details.field).toBe("confirmed");
    const answered = await json<Case>("POST", `/cases/${item.id}/answer`, { confirmed: true });
    expect(answered).toMatchObject({ status: "resolved", resolution: "I verified it" });
    expect(answered.asks).toMatchObject({ verb: "do" });
  });

  /** The resolution is what the person said. The button label is not part of the answer. */
  it("keeps the person's words as the answer to a do, and the label only when they said nothing", async () => {
    const said = await doItem();
    const answered = await json<Case>("POST", `/cases/${said.id}/answer`, { confirmed: true, note: "Track Hindsight, Mem0, Zep and Letta." });
    expect(answered.resolution).toBe("Track Hindsight, Mem0, Zep and Letta.");

    const silent = await doItem("Verify the phone");
    const confirmed = await json<Case>("POST", `/cases/${silent.id}/answer`, { confirmed: true });
    expect(confirmed.resolution).toBe("I verified it");
  });

  /** The team carries on without it. The answer says so, and the function starts. */
  it("takes a decline on a do, closes the work item as skipped, and starts the function", async () => {
    const item = await doItem("Connect Slack");
    const answered = await json<Case>("POST", `/cases/${item.id}/answer`, { declined: true, note: "We do not use Slack." });
    expect(answered).toMatchObject({ status: "resolved", resolution: "Skipped. We do not use Slack." });
    expect((await theFunction()).status).toBe("running");
    const events = await json<CaseEventList>("GET", `/cases/${item.id}/events`);
    expect(events.items.at(-1)).toMatchObject({ kind: "resolved", data: { answer: { verb: "do", declined: true } } });
  });

  /**
   * The access request the connect item carries closes with it.
   *
   * Left pending, the inbox lists the account as owed, the agent door says it is still outstanding, and a new
   * ask for the same account is refused. The team would believe it is still waiting.
   */
  it("declines the access request a connect item carries, so nothing reads the account as still owed", async () => {
    const item = await doItem("Connect Slack");
    const by = { kind: "user" as const, id: ctx.operator.id };
    const request = await ctx.services.accessRequests.raiseWithin(ctx.db, companyId, { account: "Slack", purpose: "Publish the card where sellers read.", origins: ["https://slack.com"] }, by, { caseId: item.id });
    expect(request?.status).toBe("pending");

    await json<Case>("POST", `/cases/${item.id}/answer`, { declined: true });
    const view = await json<AccessRequestView>("GET", "/access-requests");
    expect(view.items.find((row) => row.id === request!.id)).toMatchObject({ status: "declined", decidedBy: by });
  });

  it("refuses an answer that both confirms and declines", async () => {
    const item = await doItem();
    const both = await ctx.request("POST", `${base()}/cases/${item.id}/answer`, { confirmed: true, declined: true });
    expect(both.status).toBe(400);
    expect((await both.json()).error.details.field).toBe("declined");
    expect((await json<Case>("GET", `/cases/${item.id}`)).status).toBe("open");
  });

  it("refuses a decline on a decide", async () => {
    const item = await decideItem();
    expect((await ctx.request("POST", `${base()}/cases/${item.id}/answer`, { declined: true })).status).toBe(400);
  });

  it("refuses an answer to a work item that asks nothing, and an answer to one already answered", async () => {
    const plain = await json<Case>("POST", "/cases", { title: "Read what this company already pays for", businessFunctionId: functionId });
    const nothing = await ctx.request("POST", `${base()}/cases/${plain.id}/answer`, { confirmed: true });
    expect(nothing.status).toBe(409);

    const item = await doItem();
    expect((await ctx.request("POST", `${base()}/cases/${item.id}/answer`, { confirmed: true })).status).toBe(200);
    expect((await ctx.request("POST", `${base()}/cases/${item.id}/answer`, { confirmed: true })).status).toBe(409);
  });

  /** What the answer unblocks: the function runs once nobody owes it anything. */
  it("starts the function on the last answer, and leaves it setting up while one work item is still owed", async () => {
    const first = await decideItem();
    const second = await doItem();
    expect((await theFunction()).status).toBe("setting_up");

    await json<Case>("POST", `/cases/${first.id}/answer`, { optionKey: "ai-news" });
    expect((await theFunction()).status).toBe("setting_up");

    const last = await json<Case>("POST", `/cases/${second.id}/answer`, { confirmed: true });
    expect((await theFunction()).status).toBe("running");
    // The event says which function the answer started.
    const events = await json<CaseEventList>("GET", `/cases/${last.id}/events`);
    expect(events.items.at(-1)?.data).toMatchObject({ startedFunctionId: functionId });
  });

  it("leaves a function that is already running alone, and answers a work item under no function", async () => {
    await ctx.request("PATCH", `${base()}/business-functions/${functionId}`, { status: "running" });
    const item = await doItem();
    expect((await ctx.request("POST", `${base()}/cases/${item.id}/answer`, { confirmed: true })).status).toBe(200);
    expect((await theFunction()).status).toBe("running");

    const loose = await json<Case>("POST", "/cases", { title: "Sign the lease", asks: { verb: "do", instruction: "Sign it.", confirmLabel: "Signed" } });
    expect(await json<Case>("POST", `/cases/${loose.id}/answer`, { confirmed: true })).toMatchObject({ status: "resolved" });
  });

  /**
   * A work item closed by something other than an answer.
   *
   * A sign-in closes the connect work item through `resolveCaseWithin`, not through `answer`. That path left
   * the ask on the row, so the connect screen drew itself again over a work item that was already done, and
   * the function it belonged to never started.
   */
  it("clears the ask and starts the function when a work item is closed without an answer", async () => {
    const first = await decideItem();
    const second = await doItem();
    await json<Case>("POST", `/cases/${first.id}/answer`, { optionKey: "ai-news" });
    expect((await theFunction()).status).toBe("setting_up");

    const closed = await json<Case>("POST", `/cases/${second.id}/resolve`, { resolution: "Connected YouTube." });
    expect(closed).toMatchObject({ status: "resolved", resolution: "Connected YouTube." });
    expect((await theFunction()).status).toBe("running");
  });

  /** The person deletes the last ask instead of answering it. Nothing is owed any more, so the held work starts. */
  it("starts the function when the person removes the last work item that asks", async () => {
    const first = await decideItem();
    const second = await doItem();
    await json<Case>("POST", `/cases/${first.id}/answer`, { optionKey: "ai-news" });
    expect((await theFunction()).status).toBe("setting_up");

    expect((await ctx.request("DELETE", `${base()}/cases/${second.id}`)).status).toBe(204);
    expect((await theFunction()).status).toBe("running");
  });

  it("is not found for a work item in another company", async () => {
    const item = await doItem();
    const other = await createCompany(ctx, { name: "Other", slug: "other" });
    expect((await ctx.request("POST", `/api/v1/companies/${other.id}/cases/${item.id}/answer`, { confirmed: true })).status).toBe(404);
  });
});
