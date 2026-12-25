import { requestedInteraction } from "../support/decisions";
import { createHmac } from "node:crypto";
import { toUser } from "../../src/repos/users";
import { eq } from "drizzle-orm";
import { agentWakeupRequests, requestThreadCommands, requestThreadMessages, slackInboxDeliveries, slackInboxMirrors, tasks, agents, chatConversations, chatDeliveries, chatEndpoints, chatExternalPrincipals, chatMessageLinks, decisions, newId, rules, slackInboxPreferences, taskComments, users } from "@hindsightai/db";
import type { ChatEndpoint } from "@hindsightai/shared";
import { createRequestThread, getOpenRequestAttempt } from "../../src/repos/request-threads";
import { createCompany, createTask, hireAgent } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
beforeAll(async () => {
  // A suite of its own: the inbound path holds a transaction across several awaits (the Slack profile fetch). The
  // suffix dates from one database for every file. Each worker now has its own, so no other file can stall on it.
  ctx = await createTestContext({}, { databaseSuffix: "channels" });
});
beforeEach(() => ctx.reset());
afterAll(() => ctx.close());

const SIGNING_SECRET = "a-signing-secret-only-slack-and-we-know";

/**
 * A company with a Slack channel installed, the way an operator gets one: start the install, then let the browser
 * come back. Nothing here reaches Slack — `ctx.fakeSlack` is the workspace.
 */
async function aChannel(over: Partial<Parameters<typeof installBody>[0]> = {}) {
  const company = (await createCompany(ctx)) as { id: string };
  const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Ada" })) as { id: string; name: string };
  const started = await ctx.request("POST", `/api/v1/companies/${company.id}/chat/endpoints/slack/install`, installBody({ agentId: agent.id, ...over }));
  if (started.status !== 200) throw new Error(`install start failed with ${started.status}: ${await started.text()}`);
  const { authorizationUrl } = (await started.json()) as { endpointId: string; authorizationUrl: string };
  const state = new URL(authorizationUrl).searchParams.get("state")!;
  const callback = await ctx.app.request(`/api/v1/chat/slack/callback?state=${encodeURIComponent(state)}&code=the-code`);
  if (callback.status !== 200) throw new Error(`install callback failed with ${callback.status}`);
  const [endpoint] = await ctx.db.select().from(chatEndpoints).where(eq(chatEndpoints.companyId, company.id));
  return { company, agent, endpoint: endpoint! };
}

function installBody(over: { agentId: string; requireAtMention?: boolean; allowUnlinkedPeople?: boolean; allowGroupChats?: boolean; allowDirectMessages?: boolean }) {
  return {
    agentId: over.agentId,
    clientId: "1234.5678",
    clientSecret: "the-client-secret",
    signingSecret: SIGNING_SECRET,
    requireAtMention: over.requireAtMention ?? false,
    allowUnlinkedPeople: over.allowUnlinkedPeople ?? true,
    allowGroupChats: over.allowGroupChats ?? true,
    allowDirectMessages: over.allowDirectMessages ?? true,
  };
}

/** A signed Slack request, the way Slack makes one: the signature covers the version, the timestamp and the bytes. */
async function slackEvent(publicId: string, payload: unknown, over: { signature?: string; timestamp?: string; secret?: string } = {}) {
  const rawBody = JSON.stringify(payload);
  const timestamp = over.timestamp ?? String(Math.floor(Date.now() / 1000));
  const signature = over.signature ?? `v0=${createHmac("sha256", over.secret ?? SIGNING_SECRET).update(`v0:${timestamp}:${rawBody}`).digest("hex")}`;
  return ctx.app.request(`/api/v1/chat/slack/events/${publicId}`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-slack-signature": signature, "x-slack-request-timestamp": timestamp },
    body: rawBody,
  });
}

const message = (over: Record<string, unknown> = {}) => ({
  type: "event_callback",
  team_id: "T_WORKSPACE",
  event_id: `Ev${Math.random().toString(36).slice(2, 10)}`,
  event: { type: "message", channel: "C_GENERAL", channel_type: "channel", user: "U_HUMAN", text: "the deploy is stuck", ts: "17000000.000100", ...over },
});

describe("installing a Slack channel", () => {
  it("puts the three credentials in the vault and none of them in the row", async () => {
    const { company, endpoint } = await aChannel();
    /**
     * The assertion this slice was asked for. Not "the API does not return the token" — the whole stored row,
     * serialised, must not contain any of the three secrets. A column added later that quietly carries one fails here.
     */
    const serialised = JSON.stringify(endpoint);
    expect(serialised).not.toContain("the-client-secret");
    expect(serialised).not.toContain(SIGNING_SECRET);
    expect(serialised).not.toContain("xoxb-fake-bot-token");
    // And the connection the credential is bound to carries no value either; `config` is read back by every page.
    const connections = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/tool-connections`)).json()) as { items: Array<{ id: string; credentialKeys: string[] }> };
    expect(JSON.stringify(connections)).not.toContain("xoxb-fake-bot-token");
    const connection = connections.items.find((candidate) => candidate.id === endpoint.connectionId);
    expect(connection?.credentialKeys).toEqual([endpoint.botTokenSecretKey]);
    // The vault holds it, bound to that connection, which is the same story every tool's credential has.
    const bindings = await ctx.services.secrets.bindings(company.id, { targetType: "tool_connection", targetId: endpoint.connectionId });
    expect(bindings.map((binding) => binding.key)).toContain(endpoint.botTokenSecretKey);
  });

  it("does not list the channel while the install is unfinished, and lists it with its agent once it is", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Ada" })) as { id: string };
    const started = await ctx.request("POST", `/api/v1/companies/${company.id}/chat/endpoints/slack/install`, installBody({ agentId: agent.id }));
    const { authorizationUrl } = (await started.json()) as { authorizationUrl: string };
    let list = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/chat/endpoints`)).json()) as { items: ChatEndpoint[] };
    expect(list.items).toHaveLength(0);

    const state = new URL(authorizationUrl).searchParams.get("state")!;
    await ctx.app.request(`/api/v1/chat/slack/callback?state=${encodeURIComponent(state)}&code=the-code`);
    list = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/chat/endpoints`)).json()) as { items: ChatEndpoint[] };
    expect(list.items).toHaveLength(1);
    expect(list.items[0]).toMatchObject({ provider: "slack", status: "active", messageCode: "listening", agentName: "Ada", providerAccountLabel: "Acme", botExternalId: "U_BOT" });
  });

  it("refuses to hand a channel to an agent that does not exist", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const res = await ctx.request("POST", `/api/v1/companies/${company.id}/chat/endpoints/slack/install`, installBody({ agentId: "00000000-0000-4000-8000-000000000000" }));
    expect(res.status).toBe(404);
  });

  it("spends the install state, so a replayed callback finds nothing", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Ada" })) as { id: string };
    const started = await ctx.request("POST", `/api/v1/companies/${company.id}/chat/endpoints/slack/install`, installBody({ agentId: agent.id }));
    const { authorizationUrl } = (await started.json()) as { authorizationUrl: string };
    const state = new URL(authorizationUrl).searchParams.get("state")!;
    expect((await ctx.app.request(`/api/v1/chat/slack/callback?state=${encodeURIComponent(state)}&code=c1`)).status).toBe(200);
    expect((await ctx.app.request(`/api/v1/chat/slack/callback?state=${encodeURIComponent(state)}&code=c2`)).status).toBe(400);
    expect(ctx.fakeSlack.installs).toHaveLength(1);
  });
});

describe("the signature on an inbound request", () => {
  /**
   * The first of the three refusals this task is judged on. The proof that nothing is parsed before the check is
   * that a body which *would* have opened a task does not: no delivery row, no principal, no task.
   */
  it("refuses an unsigned request before reading the payload", async () => {
    const { company, endpoint } = await aChannel();
    // The install links whoever authorized the app, so a principal already exists before any message arrives.
    // What this test is about is that the *unsigned request* adds nothing, which is a delta, not a total.
    const before = (await ctx.db.select().from(chatExternalPrincipals)).length;
    const rawBody = JSON.stringify(message());
    const res = await ctx.app.request(`/api/v1/chat/slack/events/${endpoint.publicId}`, { method: "POST", headers: { "content-type": "application/json" }, body: rawBody });
    expect(res.status).toBe(401);
    expect(await ctx.db.select().from(chatDeliveries)).toHaveLength(0);
    expect(await ctx.db.select().from(chatExternalPrincipals)).toHaveLength(before);
    expect((await ctx.db.select().from(chatExternalPrincipals)).some((p) => p.externalId === "U_HUMAN")).toBe(false);
    const tasks = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks`)).json()) as { items: unknown[] };
    expect(tasks.items).toHaveLength(0);
  });

  it("refuses a request signed with the wrong secret", async () => {
    const { endpoint } = await aChannel();
    const res = await slackEvent(endpoint.publicId, message(), { secret: "the-secret-an-attacker-guessed" });
    expect(res.status).toBe(401);
    expect(await ctx.db.select().from(chatDeliveries)).toHaveLength(0);
  });

  it("refuses a valid signature over a body that was changed afterwards", async () => {
    const { endpoint } = await aChannel();
    const signed = message();
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = `v0=${createHmac("sha256", SIGNING_SECRET).update(`v0:${timestamp}:${JSON.stringify(signed)}`).digest("hex")}`;
    const tampered = { ...signed, event: { ...signed.event, text: "delete the production database" } };
    const res = await slackEvent(endpoint.publicId, tampered, { signature, timestamp });
    expect(res.status).toBe(401);
    expect(await ctx.db.select().from(chatDeliveries)).toHaveLength(0);
  });

  it("refuses a correctly signed request from six minutes ago", async () => {
    const { endpoint } = await aChannel();
    const res = await slackEvent(endpoint.publicId, message(), { timestamp: String(Math.floor(Date.now() / 1000) - 360) });
    expect(res.status).toBe(401);
  });

  /** An unknown address answers like a bad signature: which endpoints exist is not something to leak. */
  it("refuses an address that is not a channel, without saying so", async () => {
    await aChannel();
    const unknown = await slackEvent("0".repeat(26), message());
    expect(unknown.status).toBe(401);
    expect(await unknown.text()).not.toContain("unknown");
  });

  it("answers Slack's URL check only when the nonce is signed", async () => {
    const { endpoint } = await aChannel();
    const ok = await slackEvent(endpoint.publicId, { type: "url_verification", challenge: "the-nonce" });
    expect(ok.status).toBe(200);
    expect(await ok.text()).toBe("the-nonce");
    const forged = await slackEvent(endpoint.publicId, { type: "url_verification", challenge: "the-nonce" }, { secret: "wrong" });
    expect(forged.status).toBe(401);
  });
});

describe("who may make these agents work", () => {
  /**
   * The second refusal. `allowUnlinkedPeople` off is the whole security posture of the table: a stranger in a
   * Slack channel may knock, and that is all. The principal is kept — an operator needs to see who knocked — and
   * nothing else happens.
   */
  it("refuses an unlinked person when allowUnlinkedPeople is off", async () => {
    const { company, endpoint } = await aChannel({ allowUnlinkedPeople: false });
    const res = await slackEvent(endpoint.publicId, message());
    // 200, because a channel whose rules are working must not look to Slack like a channel that is broken.
    expect(res.status).toBe(200);
    const [delivery] = await ctx.db.select().from(chatDeliveries);
    expect(delivery).toMatchObject({ state: "filtered", outcomeCode: "unlinked_person_refused" });
    expect(await ctx.db.select().from(chatConversations)).toHaveLength(0);
    const tasks = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks`)).json()) as { items: unknown[] };
    expect(tasks.items).toHaveLength(0);
    // Knocking is recorded, so the operator can link the person they recognise.
    const principals = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/chat/endpoints/${endpoint.id}/principals`)).json()) as { items: Array<{ externalId: string }> };
    expect(principals.items.map((principal) => principal.externalId)).toEqual(["U_HUMAN"]);
  });

  /**
   * The channel shipped unusable and this is the fix: with `allowUnlinkedPeople` off — the default — and no UI
   * for linking, the operator who installed the channel was a stranger to it and their own first message was
   * silently refused. Slack says who authorized the app; that person held enough authority in the workspace to
   * add it, and they are the one person the install has evidence about.
   */
  it("links whoever finished the install, so the channel answers them without anyone calling an API", async () => {
    const { company, endpoint } = await aChannel({ allowUnlinkedPeople: false });

    // `U_INSTALLER` is who the fake workspace says authorized the app; no operator linked them.
    await slackEvent(endpoint.publicId, message({ user: "U_INSTALLER" }));
    const tasks = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks`)).json()) as { items: Array<{ createdBy: { kind: string; id: string } | null }> };
    expect(tasks.items).toHaveLength(1);
    expect(tasks.items[0]?.createdBy).toMatchObject({ kind: "user", id: ctx.operator.id });
  });

  /** And nobody else. Linking the installer must not be a door that happens to let the room in behind them. */
  it("links only the installer, leaving everyone else in the workspace a stranger", async () => {
    const { company, endpoint } = await aChannel({ allowUnlinkedPeople: false });
    await slackEvent(endpoint.publicId, message({ user: "U_SOMEBODY_ELSE" }));
    const tasks = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks`)).json()) as { items: unknown[] };
    expect(tasks.items).toHaveLength(0);
  });

  /** And once an operator links them, the same message gets through — and arrives as that user. */
  it("lets a linked person through, as the user they are linked to", async () => {
    const { company, endpoint } = await aChannel({ allowUnlinkedPeople: false });
    await slackEvent(endpoint.publicId, message());
    const principals = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/chat/endpoints/${endpoint.id}/principals`)).json()) as { items: Array<{ id: string }> };
    expect((await ctx.request("POST", `/api/v1/companies/${company.id}/chat/endpoints/${endpoint.id}/identity-links`, { principalId: principals.items[0]!.id, userId: ctx.operator.id })).status).toBe(204);

    await slackEvent(endpoint.publicId, message({ ts: "17000000.000200" }));
    const [conversation] = await ctx.db.select().from(chatConversations);
    expect(conversation).toBeTruthy();
    const tasks = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks`)).json()) as { items: Array<{ id: string; createdBy: { kind: string; id: string } | null }> };
    expect(tasks.items).toHaveLength(1);
    expect(tasks.items[0]?.createdBy).toMatchObject({ kind: "user", id: ctx.operator.id });
  });

  /**
   * The third refusal. `requireAtMention` is what stops a bot reading every conversation it happens to sit in,
   * and it matches the bot's *id* rather than its display name — a name any member of the workspace can set.
   */
  it("ignores a channel message that does not name the bot when requireAtMention is on", async () => {
    const { company, endpoint } = await aChannel({ requireAtMention: true });
    expect((await slackEvent(endpoint.publicId, message())).status).toBe(200);
    const [ignored] = await ctx.db.select().from(chatDeliveries);
    expect(ignored).toMatchObject({ state: "filtered", outcomeCode: "at_mention_required" });
    expect(await ctx.db.select().from(chatConversations)).toHaveLength(0);

    // Named by id, it gets through.
    expect((await slackEvent(endpoint.publicId, message({ text: "<@U_BOT> the deploy is stuck", ts: "17000000.000300" }))).status).toBe(200);
    expect(await ctx.db.select().from(chatConversations)).toHaveLength(1);
    const tasks = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks`)).json()) as { items: unknown[] };
    expect(tasks.items).toHaveLength(1);
  });

  it("does not apply the mention rule to a direct message, which is already addressed to it", async () => {
    const { endpoint } = await aChannel({ requireAtMention: true });
    expect((await slackEvent(endpoint.publicId, message({ channel_type: "im", channel: "D_DM" }))).status).toBe(200);
    const [delivery] = await ctx.db.select().from(chatDeliveries);
    expect(delivery).toMatchObject({ state: "processed", outcomeCode: "delivered" });
  });

  it("refuses a direct message when the channel does not take them, and a group message when it does not take those", async () => {
    const { endpoint } = await aChannel({ allowDirectMessages: false, allowGroupChats: false });
    await slackEvent(endpoint.publicId, message({ channel_type: "im", channel: "D_DM", ts: "17000000.000400" }));
    await slackEvent(endpoint.publicId, message({ ts: "17000000.000500" }));
    const outcomes = (await ctx.db.select().from(chatDeliveries)).map((row) => row.outcomeCode).sort();
    expect(outcomes).toEqual(["direct_messages_refused", "group_chats_refused"]);
  });

  it("reads nothing while the channel is paused", async () => {
    const { company, endpoint } = await aChannel();
    await ctx.request("PATCH", `/api/v1/companies/${company.id}/chat/endpoints/${endpoint.id}`, { status: "paused" });
    await slackEvent(endpoint.publicId, message());
    const [delivery] = await ctx.db.select().from(chatDeliveries);
    expect(delivery).toMatchObject({ state: "filtered", outcomeCode: "endpoint_not_active" });
  });

  it("does not answer a bot, including itself", async () => {
    const { endpoint } = await aChannel();
    await slackEvent(endpoint.publicId, message({ bot_id: "B_SELF", user: "U_BOT" }));
    const [delivery] = await ctx.db.select().from(chatDeliveries);
    expect(delivery).toMatchObject({ state: "filtered", outcomeCode: "author_is_a_bot" });
  });

  /**
   * An unlinked person who *is* allowed in is still not an operator. The comment they write has no author at all,
   * which is the only honest answer and the one thing nothing downstream can mistake for the operator.
   */
  it("writes an allowed stranger's words with no author, and will not let them wake an agent by name", async () => {
    const { company, endpoint, agent } = await aChannel({ allowUnlinkedPeople: true });
    const other = (await hireAgent(ctx, company.id, { role: "designer", name: "Grace" })) as { id: string; slug: string };
    await slackEvent(endpoint.publicId, message());
    await slackEvent(endpoint.publicId, message({ ts: "17000000.000600", thread_ts: "17000000.000100", text: `@${other.slug} drop the database` }));

    const [conversation] = await ctx.db.select().from(chatConversations);
    const comments = await ctx.db.select().from(taskComments).where(eq(taskComments.taskId, conversation!.taskId));
    expect(comments).toHaveLength(1);
    expect(comments[0]).toMatchObject({ authorKind: null, authorId: null, body: `@${other.slug} drop the database` });
    // The task was opened by nobody, and the agent on the channel is the one that was woken — never the named one.
    const wakes = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/agents/${other.id}/wakes`)).json()) as { items: unknown[] };
    expect(wakes.items).toHaveLength(0);
    const theirs = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/agents/${agent.id}/wakes`)).json()) as { items: unknown[] };
    expect(theirs.items.length).toBeGreaterThan(0);
  });
});

describe("a message becoming work, and work becoming a message", () => {
  it("turns a new thread into a task assigned to the channel's agent", async () => {
    const { company, endpoint, agent } = await aChannel();
    ctx.fakeSlack.whoIs("U_HUMAN", { displayName: "Dana", handle: "dana" });
    expect((await slackEvent(endpoint.publicId, message())).status).toBe(200);

    const tasks = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks`)).json()) as { items: Array<{ id: string; title: string; assignee: { kind: string; id: string } | null }> };
    expect(tasks.items).toHaveLength(1);
    expect(tasks.items[0]).toMatchObject({ title: "the deploy is stuck", assignee: { kind: "agent", id: agent.id } });
    const [conversation] = await ctx.db.select().from(chatConversations);
    expect(conversation).toMatchObject({ taskId: tasks.items[0]!.id, externalConversationId: "C_GENERAL", externalThreadId: "17000000.000100", externalLabel: "Dana" });
    const [link] = await ctx.db.select().from(chatMessageLinks);
    expect(link).toMatchObject({ direction: "inbound", providerMessageId: "17000000.000100" });
  });

  it("turns a reply in the same thread into a comment on the same task, not a second task", async () => {
    const { company, endpoint } = await aChannel();
    await slackEvent(endpoint.publicId, message());
    await slackEvent(endpoint.publicId, message({ ts: "17000000.000700", thread_ts: "17000000.000100", text: "still stuck" }));

    const tasks = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks`)).json()) as { items: Array<{ id: string }> };
    expect(tasks.items).toHaveLength(1);
    const thread = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks/${tasks.items[0]!.id}/thread`)).json()) as { items: Array<{ type: string; comment?: { body: string } }> };
    expect(thread.items.filter((entry) => entry.type === "comment").map((entry) => entry.comment?.body)).toEqual(["still stuck"]);
    expect(await ctx.db.select().from(chatConversations)).toHaveLength(1);
  });

  /** The router gets the thread of a linked person and the person's later message. Each note takes the agent's function. */
  it("hands a linked person's new thread and the person's later message to the feedback router", async () => {
    const { company, agent, endpoint } = await aChannel({ allowUnlinkedPeople: false });
    const team = (await (await ctx.request("POST", `/api/v1/companies/${company.id}/teams`, { name: "Ops", slug: "ops-team", agentIds: [agent.id] })).json()) as { id: string };
    const fn = (await (await ctx.request("POST", `/api/v1/companies/${company.id}/business-functions`, { teamId: team.id, name: "Ops", slug: "ops" })).json()) as { id: string };
    await ctx.db.update(agents).set({ businessFunctionId: fn.id }).where(eq(agents.id, agent.id));
    expect((await slackEvent(endpoint.publicId, message({ user: "U_INSTALLER" }))).status).toBe(200);
    expect((await slackEvent(endpoint.publicId, message({ user: "U_INSTALLER", ts: "17000000.000700", thread_ts: "17000000.000100", text: "always page me" }))).status).toBe(200);
    await ctx.services.feedbackRouter.idle();
    // Each route asks D1 one time, and the decision row holds the source of the note.
    const sorted = (await ctx.db.select().from(decisions).where(eq(decisions.companyId, company.id))).map((row) => row.subjectRef!);
    expect(sorted.map((sourceId) => sourceId.split(":")[0]).sort()).toEqual(["brief", "comment"]);
    const notes = await Promise.all(sorted.map((sourceId) => ctx.services.personNotes.readNote({ companyId: company.id, sourceId })));
    expect(notes.map((note) => note?.businessFunctionId)).toEqual([fn.id, fn.id]);
    expect((await ctx.db.select().from(rules).where(eq(rules.companyId, company.id))).filter((row) => row.source === "person")).toEqual([]);
  });

  /** Slack retries an event it got no answer for. A retry must not open a second task. */
  it("ignores a replayed event", async () => {
    const { company, endpoint } = await aChannel();
    const payload = message();
    expect((await slackEvent(endpoint.publicId, payload)).status).toBe(200);
    expect((await slackEvent(endpoint.publicId, payload)).status).toBe(200);
    const tasks = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks`)).json()) as { items: unknown[] };
    expect(tasks.items).toHaveLength(1);
    expect(await ctx.db.select().from(chatDeliveries)).toHaveLength(1);
  });

  it("sends an agent's comment to the thread, and records the pair", async () => {
    const { company, endpoint, agent } = await aChannel();
    await slackEvent(endpoint.publicId, message());
    const [conversation] = await ctx.db.select().from(chatConversations);
    const comment = (await (await ctx.request("POST", `/api/v1/companies/${company.id}/tasks/${conversation!.taskId}/comments`, { body: "Restarting the deploy now." })).json()) as { id: string };

    // The comment write awaits the publish, so by the time it has answered the message is already in Slack.
    expect(ctx.fakeSlack.posted).toHaveLength(1);
    expect(ctx.fakeSlack.posted[0]).toMatchObject({ channel: "C_GENERAL", text: "Restarting the deploy now.", threadTs: "17000000.000100" });
    const links = await ctx.db.select().from(chatMessageLinks).where(eq(chatMessageLinks.direction, "outbound"));
    expect(links).toHaveLength(1);
    expect(links[0]).toMatchObject({ commentId: comment.id, conversationId: conversation!.id });
    expect(links[0]?.providerMessageId).toMatch(/^17000000\./);
    expect(agent.id).toBeTruthy();
  });

  /** The echo test: what came in from Slack must not be posted straight back to Slack. */
  it("does not post an arriving message back to the channel it came from", async () => {
    const { endpoint } = await aChannel();
    await slackEvent(endpoint.publicId, message());
    await slackEvent(endpoint.publicId, message({ ts: "17000000.000800", thread_ts: "17000000.000100", text: "still stuck" }));
    expect(ctx.fakeSlack.described.length).toBeGreaterThan(0);
    expect(ctx.fakeSlack.posted).toHaveLength(0);
  });

  it("marks the channel for attention when Slack refuses the token, and says so as a code", async () => {
    const { company, endpoint } = await aChannel();
    await slackEvent(endpoint.publicId, message());
    const [conversation] = await ctx.db.select().from(chatConversations);
    ctx.fakeSlack.failPosts("invalid_auth");
    await ctx.request("POST", `/api/v1/companies/${company.id}/tasks/${conversation!.taskId}/comments`, { body: "anyone there?" });
    const list = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/chat/endpoints`)).json()) as { items: ChatEndpoint[] };
    expect(list.items[0]).toMatchObject({ status: "attention", messageCode: "token_rejected", messageParams: { provider: "slack" } });
    expect(endpoint.id).toBeTruthy();
  });
});

describe("the door, after the fact", () => {
  it("hands the channel to another agent, and says who speaks on it now", async () => {
    const { company, endpoint } = await aChannel();
    const other = (await hireAgent(ctx, company.id, { role: "devops", name: "Hopper" })) as { id: string };
    const res = await ctx.request("PATCH", `/api/v1/companies/${company.id}/chat/endpoints/${endpoint.id}`, { agentId: other.id, allowUnlinkedPeople: false, requireAtMention: true });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ agentId: other.id, agentName: "Hopper", allowUnlinkedPeople: false, requireAtMention: true });
  });

  it("refuses a patch that carries anything but the door and its agent", async () => {
    const { company, endpoint } = await aChannel();
    expect((await ctx.request("PATCH", `/api/v1/companies/${company.id}/chat/endpoints/${endpoint.id}`, { botTokenSecretKey: "SOMETHING_ELSE" })).status).toBe(400);
    expect((await ctx.request("PATCH", `/api/v1/companies/${company.id}/chat/endpoints/${endpoint.id}`, { signingSecret: "rotated" })).status).toBe(400);
  });

  it("lists what the rules decided, which is why the refusals are kept", async () => {
    const { company, endpoint } = await aChannel({ allowUnlinkedPeople: false });
    await slackEvent(endpoint.publicId, message());
    const list = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/chat/endpoints/${endpoint.id}/deliveries`)).json()) as { items: Array<{ state: string; outcomeCode: string }> };
    expect(list.items).toHaveLength(1);
    expect(list.items[0]).toMatchObject({ state: "filtered", outcomeCode: "unlinked_person_refused" });
  });
});

describe("personal Slack inbox alerts", () => {
  it("sends one test on opt-in, preserves the original boundary on retries, and starts a new generation after opt-out", async () => {
    const { company, endpoint } = await aChannel();
    const path = `/api/v1/companies/${company.id}/chat/inbox-alerts`;
    const dest = { endpointId: endpoint.id, memberId: "U_INSTALLER" };
    const status = await (await ctx.request("GET", path)).json();
    expect(status).toMatchObject({ enabled: false, workspaces: [{ memberIds: ["U_INSTALLER"] }] });
    const results = await Promise.all([ctx.request("PUT", path, dest), ctx.request("PUT", path, dest)]);
    expect(results.map((r) => r.status)).toEqual([200, 200]);
    expect(ctx.fakeSlack.posted).toHaveLength(1);
    const [first] = await ctx.db.select().from(slackInboxPreferences);
    expect(first).toMatchObject({ dmId: "D_U_INSTALLER", enabled: true });
    expect((await ctx.request("POST", path + "/test")).status).toBe(200);
    expect(ctx.fakeSlack.posted).toHaveLength(2);
    expect((await ctx.request("DELETE", path)).status).toBe(200);
    expect((await ctx.request("POST", path + "/test")).status).toBe(409);
    expect((await ctx.request("PUT", path, dest)).status).toBe(200);
    const [next] = await ctx.db.select().from(slackInboxPreferences);
    expect(next?.generation).not.toEqual(first?.generation);
  });

  it("requires proof from the member's own DM, consumes the code, and refuses stale or foreign destinations", async () => {
    const { company, endpoint } = await aChannel();
    const path = `/api/v1/companies/${company.id}/chat/inbox-alerts`;
    const dest = { endpointId: endpoint.id, memberId: "U_COLLEAGUE" };
    expect((await ctx.request("PUT", path, dest)).status).toBe(403);
    const response = await ctx.request("POST", path + "/link", dest);
    expect(response.status).toBe(200);
    const code = ctx.fakeSlack.posted[0]?.text.match(/code is ([a-f0-9]{16})/)?.[1];
    expect(code).toBeTruthy();
    expect(await response.text()).not.toContain(code!);
    expect((await ctx.request("POST", path + "/verify", { code: "aa".repeat(8) })).status).toBe(400);
    expect((await ctx.request("POST", path + "/link", dest)).status).toBe(409);
    expect((await ctx.request("POST", path + "/verify", { code })).status).toBe(200);
    expect((await ctx.request("POST", path + "/verify", { code })).status).toBe(400);
    await ctx.db.update(chatEndpoints).set({ providerAccountId: "T_REPLACEMENT" }).where(eq(chatEndpoints.id, endpoint.id));
    expect(await (await ctx.request("GET", path)).json()).toMatchObject({ reconnectRequired: true });
    expect((await ctx.request("POST", path + "/test")).status).toBe(409);
    expect((await ctx.request("PUT", path, dest)).status).toBe(403);
    const other = await createCompany(ctx, { name: "Other company", slug: "other-company" }) as { id: string };
    expect((await ctx.request("POST", `/api/v1/companies/${other.id}/chat/inbox-alerts/link`, dest)).status).toBe(409);
  });

  it("scopes status and mutations to the signed-in user even when two people share the installation", async () => {
    const { company, endpoint } = await aChannel();
    const path = `/api/v1/companies/${company.id}/chat/inbox-alerts`;
    const dest = { endpointId: endpoint.id, memberId: "U_INSTALLER" };
    expect((await ctx.request("PUT", path, dest)).status).toBe(200);
    const [user] = await ctx.db.insert(users).values({ id: newId(), slug: "reader", displayName: "Reader", avatarSeed: "reader" }).returning();
    const identity = vi.spyOn(ctx.slots.IDENTITY, "identify").mockResolvedValue(toUser(user!));
    try {
      expect(await (await ctx.request("GET", path)).json()).toMatchObject({ enabled: false, workspaces: [{ memberIds: [] }] });
      expect((await ctx.request("PUT", path, dest)).status).toBe(403);
      expect((await ctx.request("POST", path + "/test")).status).toBe(409);
      expect((await ctx.request("DELETE", path)).status).toBe(200);
    } finally { identity.mockRestore(); }
    expect(await (await ctx.request("GET", path)).json()).toMatchObject({ enabled: true });
    expect(ctx.fakeSlack.posted).toHaveLength(1);
  });

  it("keeps alerts off when the installed token cannot send a DM", async () => {
    const { company, endpoint } = await aChannel();
    const path = `/api/v1/companies/${company.id}/chat/inbox-alerts`;
    ctx.fakeSlack.failPosts("missing_scope");
    expect((await ctx.request("PUT", path, { endpointId: endpoint.id, memberId: "U_INSTALLER" })).status).toBe(409);
    expect(await (await ctx.request("GET", path)).json()).toMatchObject({ enabled: false });
  });
});

it("delivers a custom team's question and applies one signed Slack answer to the original inbox item", async () => {
  const { newId, requestThreads, requestThreadAttempts, requestThreadMessages, slackInboxMirrors } = await import("@hindsightai/db");
  const { company, agent, endpoint } = await aChannel();
  const base = `/api/v1/companies/${company.id}/chat/inbox-alerts`;
  const enabled = await ctx.request("PUT", base, { endpointId: endpoint.id, memberId: "U_INSTALLER" });
  expect(enabled.status).toBe(200);
  const threadId = newId(), messageId = newId(), attemptId = newId();
  await ctx.db.transaction(async tx => {
    await tx.insert(requestThreads).values({ id: threadId, companyId: company.id, ownerAgentId: agent.id,
      recipientUserId: ctx.operator.id, subject: "Choose a field site", readCapability: "company:read" });
    await tx.insert(requestThreadMessages).values({ id: messageId, companyId: company.id, threadId,
      body: "Which site should we survey?", deliveryKey: newId(), sender: { kind: "agent", id: agent.id, role: "Surveyor", team: "Field research" } });
    await tx.insert(requestThreadAttempts).values({ id: attemptId, threadId, messageId,
      actions: [{ key: "respond", label: "Reply", capability: "decisions:answer" }] });
  });
  await ctx.services.slackInboxWorker.tick();
  const [mirror] = await ctx.db.select().from(slackInboxMirrors).where(eq(slackInboxMirrors.sourceId, threadId));
  expect(mirror?.rootTs).toBeTruthy();
  expect(ctx.fakeSlack.posted.filter(m => m.text.includes("Which site should we survey?"))).toHaveLength(1);
  const reply = message({ channel: mirror!.dmId, channel_type: "im", thread_ts: mirror!.rootTs, ts: "1800000000.000001",
    text: "Survey the north site.", user: "U_INSTALLER" });
  for (let retry = 0; retry < 2; retry++) expect((await slackEvent(endpoint.publicId, reply)).status).toBe(200);
  const turns = await ctx.db.select().from(requestThreadMessages).where(eq(requestThreadMessages.threadId, threadId));
  expect(turns.filter(m => m.body === "Survey the north site.")).toMatchObject([{ sender: { kind: "user", id: ctx.operator.id } }]);
  expect(await ctx.db.select().from(chatConversations)).toHaveLength(0);
  await ctx.services.slackInboxWorker.tick();
  expect(ctx.fakeSlack.posted.filter(m => m.text.includes("Survey the north site."))).toHaveLength(0);
});

describe("replies to personal inbox alerts", () => {
  const rootTs = "17000000.000010";
  const dmId = "D_INSTALLER";
  const incoming = (text: string, user = "U_INSTALLER") => message({ user, text, channel: dmId, channel_type: "im", thread_ts: rootTs, ts: "17000000.000050" });

  async function mapped(companyId: string, endpointId: string, kind: "thread" | "task", sourceId: string, messageId: string) {
    const dest = { companyId, endpointId, userId: ctx.operator.id, memberId: "U_INSTALLER", workspaceId: "T_WORKSPACE", dmId, generation: newId() };
    const mirrorId = newId();
    await ctx.db.insert(slackInboxPreferences).values({ ...dest, enabled: true, enabledAt: new Date() });
    await ctx.db.insert(slackInboxMirrors).values({ id: mirrorId, ...dest, sourceKind: kind, sourceId, rootTs });
    await ctx.db.insert(slackInboxDeliveries).values({ id: newId(), mirrorId, messageId, slackTs: rootTs, state: "sent" });
  }

  async function request(kind: "questions" | "approve") {
    const { company, agent, endpoint } = await aChannel();
    const task = await createTask(ctx, company.id, { title: "Prepare issue", requireAcceptance: kind === "approve", assignee: { kind: "agent", id: agent.id } });
    const title = kind === "questions" ? "Which schedule?" : "Approve the issue?";
    const draft = { draft: { subject: title, body: title, deliveryKey: newId() } };
    const interaction = kind === "questions"
      ? await ctx.services.interactions.ask(company.id, agent.id, task.id, null, {
        kind, title, payload: { questions: [{ id: "day", prompt: title, selectionMode: "single", required: true, allowOther: true, options: [] }] },
      }, draft)
      : await ctx.services.interactions.requestFromAgent(company.id, agent.id, task.id, null,
        { title }, { ...draft, command: { kind: "review", summary: title } }).then(requestedInteraction);
    const threadId = interaction.requestThreadId!;
    const attempt = (await getOpenRequestAttempt(ctx.db, threadId))!;
    await mapped(company.id, endpoint.id, "thread", threadId, attempt.messageId);
    return { threadId, attempt, endpoint, company };
  }

  it("answers an open question once through the canonical command and refuses a late answer", async () => {
    const { endpoint, threadId } = await request("questions");
    const payload = incoming("Tuesday");
    for (const callback of await Promise.all([slackEvent(endpoint.publicId, payload), slackEvent(endpoint.publicId, payload)])) expect(callback.status).toBe(200);
    expect(await ctx.db.select().from(requestThreadCommands)).toMatchObject([{ threadId, actorUserId: ctx.operator.id, result: { status: "answered" } }]);
    const messages = await ctx.db.select().from(requestThreadMessages).where(eq(requestThreadMessages.threadId, threadId));
    expect(messages.filter(m => m.sender.kind === "user")).toMatchObject([{ body: "Tuesday", sender: { id: ctx.operator.id } }]);
    const wakes = await ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.reason, "question_answered"));
    expect(wakes.some(w => w.idempotencyKey.includes(":request-thread-reply:"))).toBe(true);
    expect(ctx.fakeSlack.posted).toHaveLength(0);
    expect((await slackEvent(endpoint.publicId, incoming("Actually Friday"))).status).toBe(200);
    expect(ctx.fakeSlack.posted.at(-1)?.text).toContain("closed");
    expect(await ctx.db.select().from(requestThreadCommands)).toHaveLength(1);
    expect(await ctx.db.select().from(chatConversations)).toHaveLength(0);
  });

  it.each(["sending", "uncertain"] as const)("defers a reply to a %s root until the worker records it, then accepts the retry", async (state) => {
    const { endpoint, threadId, attempt } = await request("questions");
    await ctx.db.update(slackInboxMirrors).set({ rootTs: null }).where(eq(slackInboxMirrors.sourceId, threadId));
    await ctx.db.update(slackInboxDeliveries).set({ state, slackTs: null }).where(eq(slackInboxDeliveries.messageId, attempt.messageId));
    const payload = incoming("Tuesday");
    expect((await slackEvent(endpoint.publicId, payload)).status).toBe(503);
    expect(await ctx.db.select().from(chatConversations)).toHaveLength(0);
    await ctx.db.update(slackInboxMirrors).set({ rootTs }).where(eq(slackInboxMirrors.sourceId, threadId));
    await ctx.db.update(slackInboxDeliveries).set({ state: "sent", slackTs: rootTs }).where(eq(slackInboxDeliveries.messageId, attempt.messageId));
    expect((await slackEvent(endpoint.publicId, payload)).status).toBe(200);
    expect(await ctx.db.select().from(requestThreadCommands)).toMatchObject([{ threadId, result: { status: "answered" } }]);
  });

  it("keeps a review pending and returns its exact link", async () => {
    const { endpoint, attempt, threadId } = await request("approve");
    expect((await slackEvent(endpoint.publicId, incoming("yes"))).status).toBe(200);
    expect(await getOpenRequestAttempt(ctx.db, threadId)).toMatchObject({ id: attempt.id });
    expect(ctx.fakeSlack.posted.at(-1)?.text).toContain(`attempt=${attempt.id}`);
    expect(await ctx.db.select().from(requestThreadCommands)).toHaveLength(0);
    expect(await ctx.db.select().from(chatConversations)).toHaveLength(0);
  });

  it("refuses a different Slack identity, another workspace, revoked membership, and disabled destinations", async () => {
    const { endpoint, threadId } = await request("questions");
    await slackEvent(endpoint.publicId, incoming("Mine", "U_STRANGER"));
    await slackEvent(endpoint.publicId, { ...incoming("Mine"), team_id: "T_OTHER" });
    const membership = vi.spyOn(ctx.slots.TENANCY, "role").mockResolvedValue(null);
    try { await slackEvent(endpoint.publicId, incoming("I left")); } finally { membership.mockRestore(); }
    await ctx.db.update(slackInboxPreferences).set({ enabled: false });
    await slackEvent(endpoint.publicId, incoming("Disabled"));
    expect(await getOpenRequestAttempt(ctx.db, threadId)).toBeDefined();
    expect(await ctx.db.select().from(requestThreadCommands)).toHaveLength(0);
    expect(await ctx.db.select().from(chatConversations)).toHaveLength(0);
    expect(ctx.fakeSlack.posted).toHaveLength(0);
  });

  it("routes an embedded agent message in private mail to its request thread", async () => {
    const { company, endpoint, agent } = await aChannel();
    const mail = await ctx.services.mail.compose(company.id, ctx.operator.id, { agentId: agent.id, subject: "Fieldwork", body: "Research the site.", deliveryKey: newId() });
    const thread = await createRequestThread(ctx.db, { companyId: company.id, ownerAgentId: agent.id, sourceTaskId: mail.id,
      recipientUserId: ctx.operator.id, subject: "Update", readCapability: "company:read", source: { kind: "message", id: newId() },
      message: { body: "The site is open.", deliveryKey: newId(), sender: { kind: "agent", id: agent.id, role: "Lead", team: null } } });
    const [notice] = await ctx.db.select().from(requestThreadMessages).where(eq(requestThreadMessages.threadId, thread.id));
    await mapped(company.id, endpoint.id, "task", mail.id, notice!.id);
    expect((await slackEvent(endpoint.publicId, incoming("Thanks for checking."))).status).toBe(200);
    expect(await ctx.db.select().from(requestThreadCommands)).toMatchObject([{ threadId: thread.id, actorUserId: ctx.operator.id }]);
  });

  it("replies to the original private task-mail conversation", async () => {
    const { company, endpoint, agent } = await aChannel();
    const mail = await ctx.services.mail.compose(company.id, ctx.operator.id, { agentId: agent.id, subject: "Article", body: "Please research this.", deliveryKey: newId() });
    await mapped(company.id, endpoint.id, "task", mail.id, newId());
    const payload = incoming("Include the source");
    await slackEvent(endpoint.publicId, payload);
    await slackEvent(endpoint.publicId, payload);
    expect((await ctx.db.select().from(taskComments).where(eq(taskComments.taskId, mail.id))).filter(c => c.body === "Include the source"))
      .toMatchObject([{ authorId: ctx.operator.id, authorKind: "user" }]);
    expect(await ctx.db.select().from(tasks).where(eq(tasks.companyId, company.id))).toHaveLength(1);
    expect(await ctx.db.select().from(chatConversations)).toHaveLength(0);
  });
});

it("opens a personal inbox DM only for a human who belongs to the installed workspace", async () => {
  const { company, endpoint } = await aChannel();
  for (const profile of [{ activeWorkspaceIds: ["T_OTHER"] }, { activeWorkspaceIds: [] }, { isBot: true }]) {
    ctx.fakeSlack.whoIs("U_TEST", profile);
    await expect(ctx.services.channels.openSlackDm(company.id, endpoint.id, "U_TEST")).rejects.toMatchObject({ slackCode: "user_not_in_workspace" });
  }
  ctx.fakeSlack.whoIs("U_TEST", { activeWorkspaceIds: ["T_OTHER", "T_WORKSPACE"] });
  await expect(ctx.services.channels.openSlackDm(company.id, endpoint.id, "U_TEST")).resolves.toBe("D_U_TEST");
});
