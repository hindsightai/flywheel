import { eq } from "drizzle-orm";
import { chatConversations, chatDeliveries, chatEndpoints, chatExternalPrincipals, chatMessageLinks, taskComments } from "@hindsightai/db";
import type { ChatEndpoint } from "@hindsightai/shared";
import { createCompany, hireAgent } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

/**
 * Discord, Telegram and Microsoft Teams, against the model Slack established.
 *
 * `chat-channels.test.ts` is the Slack half and this is the other three. The point of keeping them apart is not
 * tidiness: that file asserts the rules of the door, this one asserts that three more providers reach the *same*
 * door — so what is tested here, over and over, is the verification step, which is the only part of an inbound
 * request each provider does differently, plus enough of the rest to prove nothing diverged.
 *
 * Every signature in this file is real. Discord's is a genuine Ed25519 signature made by a keypair the fake owns,
 * and Microsoft's is a genuine RS256 token signed by an RSA keypair the fake owns and serves as Microsoft's
 * published key set. A fake that answered "yes, that looked fine" would be testing itself.
 */

let ctx: TestContext;
beforeAll(async () => {
  // A suite of its own, for the reason the Slack suite has one: the inbound path holds a transaction across
  // several awaits. Each worker now has its own database too, so no other file can stall on it.
  ctx = await createTestContext({}, { databaseSuffix: "channels2" });
});
beforeEach(() => ctx.reset());
afterAll(() => ctx.close());

const APPLICATION_ID = "123456789012345678";
const TEAMS_APP_ID = "4a6d1d0e-6f3a-4b53-9c3f-1f2e3d4c5b6a";
const TEAMS_TENANT_ID = "9f8e7d6c-5b4a-4938-8271-615f4e3d2c1b";
const TEAMS_SERVICE_URL = "https://smba.trafficmanager.botframework.com/emea/";
const TEAMS_BOT_ID = `28:${TEAMS_APP_ID}`;

const door = { requireAtMention: false, allowUnlinkedPeople: true, allowGroupChats: true, allowDirectMessages: true };

/**
 * A company and the agent that will answer for it. The slug is made unique because one test installs a channel on
 * three providers at once, and a company slug is unique per instance.
 */
let nextCompany = 0;
async function aCompany() {
  nextCompany += 1;
  const company = (await createCompany(ctx, { name: `Acme ${nextCompany}`, slug: `acme-${nextCompany}` })) as { id: string };
  const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Ada" })) as { id: string; name: string; slug: string };
  return { company, agent };
}

const endpointOf = async (companyId: string) => (await ctx.db.select().from(chatEndpoints).where(eq(chatEndpoints.companyId, companyId)))[0]!;

const tasksOf = async (companyId: string) =>
  ((await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks`)).json()) as { items: Array<{ id: string; title: string; assignee: { kind: string; id: string } | null; createdBy: { kind: string; id: string } | null }> }).items;

// ---- Discord ----

/**
 * A company with a Discord channel installed, the way an operator gets one: start the install with the four
 * details off the application's page, then let the browser come back from Discord's authorize screen.
 */
async function aDiscordChannel(over: Partial<typeof door> = {}) {
  const { company, agent } = await aCompany();
  const started = await ctx.request("POST", `/api/v1/companies/${company.id}/chat/endpoints/discord/install`, {
    agentId: agent.id,
    applicationId: APPLICATION_ID,
    clientSecret: "the-discord-client-secret",
    botToken: "the-discord-bot-token",
    publicKey: ctx.fakeDiscord.publicKeyHex,
    ...door,
    ...over,
  });
  if (started.status !== 200) throw new Error(`discord install start failed with ${started.status}: ${await started.text()}`);
  const { authorizationUrl } = (await started.json()) as { endpointId: string; authorizationUrl: string };
  const state = new URL(authorizationUrl).searchParams.get("state")!;
  const callback = await ctx.app.request(`/api/v1/chat/discord/callback?state=${encodeURIComponent(state)}&code=the-code`);
  if (callback.status !== 200) throw new Error(`discord install callback failed with ${callback.status}`);
  return { company, agent, endpoint: await endpointOf(company.id) };
}

/** A signed Discord request: the signature covers the timestamp and the bytes, in that order, concatenated. */
async function discordRequest(publicId: string, payload: unknown, over: { headers?: Record<string, string>; at?: Date } = {}) {
  const rawBody = JSON.stringify(payload);
  const headers = over.headers ?? ctx.fakeDiscord.signRequest(rawBody, over.at ?? new Date());
  return ctx.app.request(`/api/v1/chat/discord/events/${publicId}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: rawBody });
}

const discordMessage = (over: Record<string, unknown> = {}) => ({
  type: 1,
  event: {
    type: "MESSAGE_CREATE",
    data: {
      id: `D_MSG_${Math.random().toString(36).slice(2, 10)}`,
      channel_id: "C_GENERAL",
      guild_id: "G_SERVER",
      content: "the deploy is stuck",
      author: { id: "D_HUMAN", username: "dana", global_name: "Dana", bot: false },
      mentions: [],
      ...over,
    },
  },
});

describe("Discord", () => {
  it("puts the credentials in the vault and none of them in the row", async () => {
    const { company, endpoint } = await aDiscordChannel();
    const serialised = JSON.stringify(endpoint);
    expect(serialised).not.toContain("the-discord-client-secret");
    expect(serialised).not.toContain("the-discord-bot-token");
    const connections = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/tool-connections`)).json()) as { items: Array<{ id: string; credentialKeys: string[] }> };
    expect(JSON.stringify(connections)).not.toContain("the-discord-bot-token");
    const connection = connections.items.find((candidate) => candidate.id === endpoint.connectionId);
    expect(connection?.credentialKeys).toEqual([endpoint.botTokenSecretKey]);
    const bindings = await ctx.services.secrets.bindings(company.id, { targetType: "tool_connection", targetId: endpoint.connectionId });
    expect(bindings.map((binding) => binding.key)).toContain(endpoint.botTokenSecretKey);
  });

  it("refuses the install when Discord does not accept the bot token, before anything is written", async () => {
    const { company, agent } = await aCompany();
    ctx.fakeDiscord.failDescribe(true);
    const res = await ctx.request("POST", `/api/v1/companies/${company.id}/chat/endpoints/discord/install`, {
      agentId: agent.id,
      applicationId: APPLICATION_ID,
      clientSecret: "s",
      botToken: "a-wrong-token",
      publicKey: ctx.fakeDiscord.publicKeyHex,
      ...door,
    });
    expect(res.status).toBe(400);
    expect(await ctx.db.select().from(chatEndpoints)).toHaveLength(0);
  });

  it("lists the channel as Discord, in the server the bot was added to", async () => {
    const { company } = await aDiscordChannel();
    const list = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/chat/endpoints`)).json()) as { items: ChatEndpoint[] };
    expect(list.items).toHaveLength(1);
    expect(list.items[0]).toMatchObject({ provider: "discord", status: "active", messageCode: "listening", agentName: "Ada", providerAccountLabel: "Acme Guild", botExternalId: "D_BOT" });
    // The address an operator pastes into Discord's interactions endpoint. Public by construction, so it is listed.
    expect(list.items[0]?.inboundUrl).toBe(`http://flywheel.test/api/v1/chat/discord/events/${list.items[0]!.publicId}`);
  });

  /**
   * The handshake, and the reason a Discord endpoint has to answer before it has ever seen a message: Discord
   * posts a signed PING when the URL is saved and will not accept the URL at all unless it gets the PONG back.
   */
  it("answers Discord's PING with a PONG, and only when the PING is signed", async () => {
    const { endpoint } = await aDiscordChannel();
    const ok = await discordRequest(endpoint.publicId, { type: 1, id: "I_1" });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ type: 1 });
    // A ping nobody signed is not a ping from Discord, and it gets the same refusal everything else gets.
    const forged = await discordRequest(endpoint.publicId, { type: 1, id: "I_1" }, { headers: { "x-signature-ed25519": "0".repeat(128), "x-signature-timestamp": String(Math.floor(Date.now() / 1000)) } });
    expect(forged.status).toBe(401);
    // And a webhook-events ping, which wants nothing back at all.
    const events = await discordRequest(endpoint.publicId, { type: 0 });
    expect(events.status).toBe(204);
  });

  /**
   * The refusal this provider is judged on. The proof that nothing is parsed before the Ed25519 check is that a
   * body which *would* have opened a task does not: no delivery row, no principal, no task.
   */
  it("refuses an unsigned request before reading the payload", async () => {
    const { company, endpoint } = await aDiscordChannel();
    const before = (await ctx.db.select().from(chatExternalPrincipals)).length;
    const rawBody = JSON.stringify(discordMessage());
    const res = await ctx.app.request(`/api/v1/chat/discord/events/${endpoint.publicId}`, { method: "POST", headers: { "content-type": "application/json" }, body: rawBody });
    expect(res.status).toBe(401);
    expect(await ctx.db.select().from(chatDeliveries)).toHaveLength(0);
    expect(await ctx.db.select().from(chatExternalPrincipals)).toHaveLength(before);
    expect((await ctx.db.select().from(chatExternalPrincipals)).some((principal) => principal.externalId === "D_HUMAN")).toBe(false);
    expect(await tasksOf(company.id)).toHaveLength(0);
  });

  it("refuses a request signed with somebody else's key", async () => {
    const { endpoint } = await aDiscordChannel();
    const rawBody = JSON.stringify(discordMessage());
    const timestamp = String(Math.floor(Date.now() / 1000));
    // 64 bytes of hexadecimal that is the right shape and the wrong signature.
    const res = await ctx.app.request(`/api/v1/chat/discord/events/${endpoint.publicId}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-signature-ed25519": "ab".repeat(64), "x-signature-timestamp": timestamp },
      body: rawBody,
    });
    expect(res.status).toBe(401);
    expect(await ctx.db.select().from(chatDeliveries)).toHaveLength(0);
  });

  it("refuses a valid signature over a body that was changed afterwards", async () => {
    const { endpoint } = await aDiscordChannel();
    const signed = discordMessage();
    const headers = ctx.fakeDiscord.signRequest(JSON.stringify(signed));
    const tampered = { ...signed, event: { ...signed.event, data: { ...signed.event.data, content: "delete the production database" } } };
    const res = await discordRequest(endpoint.publicId, tampered, { headers });
    expect(res.status).toBe(401);
    expect(await ctx.db.select().from(chatDeliveries)).toHaveLength(0);
  });

  it("refuses a correctly signed request from six minutes ago", async () => {
    const { endpoint } = await aDiscordChannel();
    const res = await discordRequest(endpoint.publicId, discordMessage(), { at: new Date(Date.now() - 360_000) });
    expect(res.status).toBe(401);
  });

  it("refuses an address that is not a channel, and a provider this instance does not serve, without saying so", async () => {
    await aDiscordChannel();
    const unknown = await discordRequest("0".repeat(26), discordMessage());
    expect(unknown.status).toBe(401);
    expect(await unknown.text()).not.toContain("unknown");
    const nonsense = await ctx.app.request("/api/v1/chat/mastodon/events/whatever", { method: "POST", body: "{}" });
    expect(nonsense.status).toBe(401);
  });

  it("refuses an unlinked person when allowUnlinkedPeople is off, and keeps the knock", async () => {
    const { company, endpoint } = await aDiscordChannel({ allowUnlinkedPeople: false });
    const res = await discordRequest(endpoint.publicId, discordMessage());
    expect(res.status).toBe(200);
    const [delivery] = await ctx.db.select().from(chatDeliveries);
    expect(delivery).toMatchObject({ state: "filtered", outcomeCode: "unlinked_person_refused" });
    expect(await tasksOf(company.id)).toHaveLength(0);
    const principals = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/chat/endpoints/${endpoint.id}/principals`)).json()) as { items: Array<{ externalId: string }> };
    expect(principals.items.map((principal) => principal.externalId)).toEqual(["D_HUMAN"]);
  });

  /** Discord's authorize screen names the person who added the bot, so the install can link them as Slack's does. */
  it("links whoever added the bot, so the channel answers them without anyone calling an API", async () => {
    const { company, endpoint } = await aDiscordChannel({ allowUnlinkedPeople: false });
    await discordRequest(endpoint.publicId, discordMessage({ author: { id: "D_INSTALLER", username: "chris", bot: false } }));
    const tasks = await tasksOf(company.id);
    expect(tasks).toHaveLength(1);
    expect(tasks[0]?.createdBy).toMatchObject({ kind: "user", id: ctx.operator.id });
  });

  it("links only the installer, leaving everyone else in the server a stranger", async () => {
    const { company, endpoint } = await aDiscordChannel({ allowUnlinkedPeople: false });
    await discordRequest(endpoint.publicId, discordMessage({ author: { id: "D_SOMEBODY_ELSE", username: "nobody", bot: false } }));
    expect(await tasksOf(company.id)).toHaveLength(0);
  });

  /** Discord resolves every mention into `mentions`, so the rule matches an id and never a name. */
  it("ignores a channel message that does not name the bot when requireAtMention is on", async () => {
    const { company, endpoint } = await aDiscordChannel({ requireAtMention: true });
    expect((await discordRequest(endpoint.publicId, discordMessage())).status).toBe(200);
    const [ignored] = await ctx.db.select().from(chatDeliveries);
    expect(ignored).toMatchObject({ state: "filtered", outcomeCode: "at_mention_required" });

    expect((await discordRequest(endpoint.publicId, discordMessage({ content: "<@D_BOT> the deploy is stuck", mentions: [{ id: "D_BOT" }] }))).status).toBe(200);
    expect(await tasksOf(company.id)).toHaveLength(1);
  });

  it("does not apply the mention rule to a direct message, which Discord sends with no server", async () => {
    const { endpoint } = await aDiscordChannel({ requireAtMention: true });
    expect((await discordRequest(endpoint.publicId, discordMessage({ guild_id: undefined, channel_id: "C_DM" }))).status).toBe(200);
    const [delivery] = await ctx.db.select().from(chatDeliveries);
    expect(delivery).toMatchObject({ state: "processed", outcomeCode: "delivered" });
  });

  it("does not answer a bot, or a webhook with no author worth naming", async () => {
    const { endpoint } = await aDiscordChannel();
    await discordRequest(endpoint.publicId, discordMessage({ author: { id: "D_BOT", username: "acme-bot", bot: true } }));
    await discordRequest(endpoint.publicId, discordMessage({ webhook_id: "W_1", author: { id: "W_1", username: "a webhook" } }));
    expect((await ctx.db.select().from(chatDeliveries)).map((row) => row.outcomeCode)).toEqual(["author_is_a_bot", "author_is_a_bot"]);
  });

  it("turns a new conversation into a task, a reply into a comment on it, and an answer into a message", async () => {
    const { company, endpoint, agent } = await aDiscordChannel();
    const first = discordMessage({ id: "D_ROOT" });
    expect((await discordRequest(endpoint.publicId, first)).status).toBe(200);
    const tasks = await tasksOf(company.id);
    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toMatchObject({ title: "the deploy is stuck", assignee: { kind: "agent", id: agent.id } });
    const [conversation] = await ctx.db.select().from(chatConversations);
    expect(conversation).toMatchObject({ externalConversationId: "C_GENERAL", externalThreadId: "D_ROOT", externalLabel: "Dana" });

    // A reply names the message it answers, which is how Discord groups a conversation inside a channel.
    await discordRequest(endpoint.publicId, discordMessage({ id: "D_REPLY", content: "still stuck", message_reference: { message_id: "D_ROOT" } }));
    expect(await tasksOf(company.id)).toHaveLength(1);
    const comments = await ctx.db.select().from(taskComments).where(eq(taskComments.taskId, conversation!.taskId));
    expect(comments.map((comment) => comment.body)).toEqual(["still stuck"]);

    const comment = (await (await ctx.request("POST", `/api/v1/companies/${company.id}/tasks/${conversation!.taskId}/comments`, { body: "Restarting the deploy now." })).json()) as { id: string };
    expect(ctx.fakeDiscord.posted).toHaveLength(1);
    expect(ctx.fakeDiscord.posted[0]).toMatchObject({ channelId: "C_GENERAL", content: "Restarting the deploy now.", replyToMessageId: "D_ROOT" });
    const links = await ctx.db.select().from(chatMessageLinks).where(eq(chatMessageLinks.direction, "outbound"));
    expect(links).toHaveLength(1);
    expect(links[0]).toMatchObject({ commentId: comment.id, conversationId: conversation!.id });
  });

  it("does not post an arriving message back to the channel it came from", async () => {
    const { endpoint } = await aDiscordChannel();
    await discordRequest(endpoint.publicId, discordMessage({ id: "D_ROOT" }));
    await discordRequest(endpoint.publicId, discordMessage({ id: "D_REPLY", content: "still stuck", message_reference: { message_id: "D_ROOT" } }));
    expect(ctx.fakeDiscord.posted).toHaveLength(0);
  });

  it("ignores a replayed event", async () => {
    const { company, endpoint } = await aDiscordChannel();
    const payload = discordMessage();
    expect((await discordRequest(endpoint.publicId, payload)).status).toBe(200);
    expect((await discordRequest(endpoint.publicId, payload)).status).toBe(200);
    expect(await tasksOf(company.id)).toHaveLength(1);
    expect(await ctx.db.select().from(chatDeliveries)).toHaveLength(1);
  });

  it("marks the channel for attention when Discord refuses the token, and says so as a code", async () => {
    const { company, endpoint } = await aDiscordChannel();
    await discordRequest(endpoint.publicId, discordMessage());
    const [conversation] = await ctx.db.select().from(chatConversations);
    ctx.fakeDiscord.failPosts({ status: 401, code: "0" });
    await ctx.request("POST", `/api/v1/companies/${company.id}/tasks/${conversation!.taskId}/comments`, { body: "anyone there?" });
    const list = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/chat/endpoints`)).json()) as { items: ChatEndpoint[] };
    expect(list.items[0]).toMatchObject({ status: "attention", messageCode: "token_rejected", messageParams: { provider: "discord" } });
  });
});

// ---- Telegram ----

async function aTelegramChannel(over: Partial<typeof door> = {}) {
  const { company, agent } = await aCompany();
  const res = await ctx.request("POST", `/api/v1/companies/${company.id}/chat/endpoints/telegram/install`, {
    agentId: agent.id,
    botToken: "77001:AAEEaaaabbbbccccddddeeeeffff00001111",
    ...door,
    ...over,
  });
  if (res.status !== 200) throw new Error(`telegram install failed with ${res.status}: ${await res.text()}`);
  return { company, agent, installed: (await res.json()) as ChatEndpoint, endpoint: await endpointOf(company.id) };
}

/** An update as Telegram delivers one: the secret we chose comes back in a header, and nothing is signed. */
async function telegramRequest(publicId: string, payload: unknown, over: { secretToken?: string | null } = {}) {
  const secretToken = over.secretToken === undefined ? ctx.fakeTelegram.webhookSecret : over.secretToken;
  return ctx.app.request(`/api/v1/chat/telegram/events/${publicId}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(secretToken === null ? {} : { "x-telegram-bot-api-secret-token": secretToken }) },
    body: JSON.stringify(payload),
  });
}

let nextUpdateId = 1;
const telegramUpdate = (over: Record<string, unknown> = {}) => ({
  update_id: nextUpdateId++,
  message: {
    message_id: 500,
    text: "the deploy is stuck",
    chat: { id: -1001234, type: "supergroup" },
    from: { id: 5551, is_bot: false, first_name: "Dana", username: "dana" },
    ...over,
  },
});

describe("Telegram", () => {
  /**
   * The thing the Telegram adapter exists to get right.
   *
   * Every walkthrough wires a Telegram bot up by putting the bot token in the webhook path and treating "only
   * Telegram knows this URL" as the authentication. A URL is written down by every proxy log, referrer, crash
   * report and shell history it passes through, and that token reads every message the bot can see. So the URL
   * carries the endpoint's public id and nothing else, and the proof is a secret of ours in a header.
   */
  it("registers a webhook whose URL carries no bot token, and proves itself with a header instead", async () => {
    const { installed } = await aTelegramChannel();
    expect(ctx.fakeTelegram.webhooks).toHaveLength(1);
    const [registered] = ctx.fakeTelegram.webhooks;
    expect(registered!.url).toBe(`http://flywheel.test/api/v1/chat/telegram/events/${installed.publicId}`);
    expect(registered!.url).not.toContain("77001:");
    expect(registered!.url).not.toContain("AAEEaaaa");
    // Long enough that nobody guesses it, and legal for Telegram's `secret_token`, which is base64url's alphabet.
    expect(registered!.secretToken).toMatch(/^[A-Za-z0-9_-]{40,}$/);
    // And only the one kind of update this slice turns into work.
    expect(registered!.allowedUpdates).toEqual(["message"]);
  });

  it("puts the bot token in the vault and the secret nowhere a page can read it", async () => {
    const { company, installed, endpoint } = await aTelegramChannel();
    const serialised = JSON.stringify(installed);
    expect(serialised).not.toContain("AAEEaaaa");
    expect(serialised).not.toContain(ctx.fakeTelegram.webhookSecret);
    const connections = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/tool-connections`)).json()) as { items: Array<{ id: string; credentialKeys: string[] }> };
    expect(JSON.stringify(connections)).not.toContain("AAEEaaaa");
    const bindings = await ctx.services.secrets.bindings(company.id, { targetType: "tool_connection", targetId: endpoint.connectionId });
    expect(bindings.map((binding) => binding.key)).toContain(endpoint.botTokenSecretKey);
  });

  it("is listening the moment it is installed, with no browser in the way", async () => {
    const { installed } = await aTelegramChannel();
    expect(installed).toMatchObject({ provider: "telegram", status: "active", messageCode: "listening", agentName: "Ada", providerAccountLabel: "@acme_bot", botExternalId: "77001" });
  });

  it("refuses the install when Telegram does not accept the token, before anything is written", async () => {
    const { company, agent } = await aCompany();
    ctx.fakeTelegram.failDescribe(true);
    const res = await ctx.request("POST", `/api/v1/companies/${company.id}/chat/endpoints/telegram/install`, { agentId: agent.id, botToken: "77001:AAEEwrongwrongwrongwrongwrong", ...door });
    expect(res.status).toBe(400);
    expect(await ctx.db.select().from(chatEndpoints)).toHaveLength(0);
  });

  it("refuses the install when Telegram will not take this channel's address, and does not pretend to be listening", async () => {
    const { company, agent } = await aCompany();
    ctx.fakeTelegram.failWebhook(true);
    const res = await ctx.request("POST", `/api/v1/companies/${company.id}/chat/endpoints/telegram/install`, { agentId: agent.id, botToken: "77001:AAEEaaaabbbbccccddddeeeeffff00001111", ...door });
    expect(res.status).toBe(409);
    expect(await ctx.db.select().from(chatEndpoints)).toHaveLength(0);
  });

  /** The refusal this provider is judged on: no header at all, and nothing in the body is looked at. */
  it("refuses an update with no secret token before reading the payload", async () => {
    const { company, endpoint } = await aTelegramChannel();
    const res = await telegramRequest(endpoint.publicId, telegramUpdate(), { secretToken: null });
    expect(res.status).toBe(401);
    expect(await ctx.db.select().from(chatDeliveries)).toHaveLength(0);
    expect((await ctx.db.select().from(chatExternalPrincipals)).some((principal) => principal.externalId === "5551")).toBe(false);
    expect(await tasksOf(company.id)).toHaveLength(0);
  });

  it("refuses an update bearing the wrong secret token", async () => {
    const { endpoint } = await aTelegramChannel();
    const res = await telegramRequest(endpoint.publicId, telegramUpdate(), { secretToken: "the-secret-an-attacker-guessed" });
    expect(res.status).toBe(401);
    expect(await ctx.db.select().from(chatDeliveries)).toHaveLength(0);
  });

  /** A secret of the right length but the wrong value, so the comparison and not the length is what refuses it. */
  it("refuses a secret token of exactly the right length", async () => {
    const { endpoint } = await aTelegramChannel();
    const real = ctx.fakeTelegram.webhookSecret;
    const wrong = `${real.slice(0, -1)}${real.endsWith("A") ? "B" : "A"}`;
    expect(wrong).toHaveLength(real.length);
    expect((await telegramRequest(endpoint.publicId, telegramUpdate(), { secretToken: wrong })).status).toBe(401);
  });

  /**
   * Telegram will not say who pasted the token, so unlike Slack and Discord nothing is linked by installing one.
   * This is a test of an absence, and it is here because the absence is a thing an operator has to know about:
   * their own first message is refused until they link somebody or open the door.
   */
  it("links nobody, because Telegram never says who installed it", async () => {
    const { company, endpoint } = await aTelegramChannel({ allowUnlinkedPeople: false });
    await telegramRequest(endpoint.publicId, telegramUpdate());
    const [delivery] = await ctx.db.select().from(chatDeliveries);
    expect(delivery).toMatchObject({ state: "filtered", outcomeCode: "unlinked_person_refused" });
    expect(await tasksOf(company.id)).toHaveLength(0);

    // And the way out is the one an operator has: link the person they recognise, and the next message lands.
    const principals = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/chat/endpoints/${endpoint.id}/principals`)).json()) as { items: Array<{ id: string }> };
    expect((await ctx.request("POST", `/api/v1/companies/${company.id}/chat/endpoints/${endpoint.id}/identity-links`, { principalId: principals.items[0]!.id, userId: ctx.operator.id })).status).toBe(204);
    await telegramRequest(endpoint.publicId, telegramUpdate({ message_id: 501 }));
    const tasks = await tasksOf(company.id);
    expect(tasks).toHaveLength(1);
    expect(tasks[0]?.createdBy).toMatchObject({ kind: "user", id: ctx.operator.id });
  });

  /**
   * Telegram writes a mention as `@username` and gives no id to match, so this is the one provider where the rule
   * matches a name. It is safe because the name is the bot's own: BotFather alone can change it, and no member of
   * a group can take it — which is exactly what was not true of a Slack display name.
   */
  it("reads a mention as the bot's own username when requireAtMention is on", async () => {
    const { company, endpoint } = await aTelegramChannel({ requireAtMention: true });
    expect((await telegramRequest(endpoint.publicId, telegramUpdate())).status).toBe(200);
    expect((await ctx.db.select().from(chatDeliveries))[0]).toMatchObject({ outcomeCode: "at_mention_required" });
    await telegramRequest(endpoint.publicId, telegramUpdate({ message_id: 502, text: "@acme_bot the deploy is stuck" }));
    expect(await tasksOf(company.id)).toHaveLength(1);
  });

  it("treats a private chat as a direct message and a group as a group", async () => {
    const { endpoint } = await aTelegramChannel({ allowDirectMessages: false, allowGroupChats: false });
    await telegramRequest(endpoint.publicId, telegramUpdate({ message_id: 503, chat: { id: 5551, type: "private" } }));
    await telegramRequest(endpoint.publicId, telegramUpdate({ message_id: 504 }));
    expect((await ctx.db.select().from(chatDeliveries)).map((row) => row.outcomeCode).sort()).toEqual(["direct_messages_refused", "group_chats_refused"]);
  });

  it("does not answer another bot", async () => {
    const { endpoint } = await aTelegramChannel();
    await telegramRequest(endpoint.publicId, telegramUpdate({ from: { id: 9, is_bot: true, first_name: "Some Bot" } }));
    expect((await ctx.db.select().from(chatDeliveries))[0]).toMatchObject({ outcomeCode: "author_is_a_bot" });
  });

  it("turns a new chat into a task, a reply into a comment on it, and an answer into a message", async () => {
    const { company, endpoint, agent } = await aTelegramChannel();
    await telegramRequest(endpoint.publicId, telegramUpdate({ message_id: 600 }));
    const tasks = await tasksOf(company.id);
    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toMatchObject({ title: "the deploy is stuck", assignee: { kind: "agent", id: agent.id } });
    const [conversation] = await ctx.db.select().from(chatConversations);
    expect(conversation).toMatchObject({ externalConversationId: "-1001234", externalThreadId: "600", externalLabel: "Dana" });

    await telegramRequest(endpoint.publicId, telegramUpdate({ message_id: 601, text: "still stuck", reply_to_message: { message_id: 600 } }));
    expect(await tasksOf(company.id)).toHaveLength(1);
    const comments = await ctx.db.select().from(taskComments).where(eq(taskComments.taskId, conversation!.taskId));
    expect(comments.map((comment) => comment.body)).toEqual(["still stuck"]);

    await ctx.request("POST", `/api/v1/companies/${company.id}/tasks/${conversation!.taskId}/comments`, { body: "Restarting the deploy now." });
    expect(ctx.fakeTelegram.sent).toHaveLength(1);
    // A reply and never a thread id: Telegram refuses a thread id outside a forum, and a reply lands in the topic.
    expect(ctx.fakeTelegram.sent[0]).toMatchObject({ chatId: "-1001234", text: "Restarting the deploy now.", replyToMessageId: 600, messageThreadId: undefined });
  });

  it("keeps a forum topic's messages on one task", async () => {
    const { company, endpoint } = await aTelegramChannel();
    await telegramRequest(endpoint.publicId, telegramUpdate({ message_id: 700, message_thread_id: 690 }));
    await telegramRequest(endpoint.publicId, telegramUpdate({ message_id: 701, message_thread_id: 690, text: "still stuck" }));
    expect(await tasksOf(company.id)).toHaveLength(1);
    expect(await ctx.db.select().from(chatConversations)).toHaveLength(1);
  });

  it("marks the channel for attention when Telegram refuses the token", async () => {
    const { company, endpoint } = await aTelegramChannel();
    await telegramRequest(endpoint.publicId, telegramUpdate());
    const [conversation] = await ctx.db.select().from(chatConversations);
    ctx.fakeTelegram.failSends("401");
    await ctx.request("POST", `/api/v1/companies/${company.id}/tasks/${conversation!.taskId}/comments`, { body: "anyone there?" });
    const list = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/chat/endpoints`)).json()) as { items: ChatEndpoint[] };
    expect(list.items[0]).toMatchObject({ status: "attention", messageCode: "token_rejected", messageParams: { provider: "telegram" } });
  });
});

// ---- Microsoft Teams ----

async function aTeamsChannel(over: Partial<typeof door> = {}) {
  const { company, agent } = await aCompany();
  const res = await ctx.request("POST", `/api/v1/companies/${company.id}/chat/endpoints/teams/install`, {
    agentId: agent.id,
    appId: TEAMS_APP_ID,
    appPassword: "the-teams-app-password",
    tenantId: TEAMS_TENANT_ID,
    ...door,
    ...over,
  });
  if (res.status !== 200) throw new Error(`teams install failed with ${res.status}: ${await res.text()}`);
  return { company, agent, installed: (await res.json()) as ChatEndpoint, endpoint: await endpointOf(company.id) };
}

/** An activity as Microsoft delivers one: a bearer token it signed, naming this bot and its service URL. */
async function teamsRequest(publicId: string, payload: unknown, over: { authorization?: string | null } = {}) {
  const authorization = over.authorization === undefined ? `Bearer ${ctx.fakeTeams.signToken({ appId: TEAMS_APP_ID, serviceUrl: TEAMS_SERVICE_URL })}` : over.authorization;
  return ctx.app.request(`/api/v1/chat/teams/events/${publicId}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(authorization === null ? {} : { authorization }) },
    body: JSON.stringify(payload),
  });
}

const teamsActivity = (over: Record<string, unknown> = {}) => ({
  type: "message",
  id: `A_${Math.random().toString(36).slice(2, 10)}`,
  text: "the deploy is stuck",
  serviceUrl: TEAMS_SERVICE_URL,
  conversation: { id: "19:channel@thread.tacv2", conversationType: "channel", tenantId: TEAMS_TENANT_ID },
  from: { id: "29:dana", name: "Dana", aadObjectId: "aad-dana" },
  recipient: { id: TEAMS_BOT_ID },
  channelData: { tenant: { id: TEAMS_TENANT_ID } },
  entities: [],
  ...over,
});

describe("Microsoft Teams", () => {
  it("proves the app password works at install time, and keeps it in the vault", async () => {
    const { company, installed, endpoint } = await aTeamsChannel();
    expect(ctx.fakeTeams.signIns).toEqual([{ appId: TEAMS_APP_ID, tenantId: TEAMS_TENANT_ID }]);
    expect(JSON.stringify(installed)).not.toContain("the-teams-app-password");
    const bindings = await ctx.services.secrets.bindings(company.id, { targetType: "tool_connection", targetId: endpoint.connectionId });
    expect(bindings.map((binding) => binding.key)).toContain(endpoint.botTokenSecretKey);
  });

  /**
   * The one column that is null for this provider, and the reason it is nullable at all: Microsoft signs its
   * tokens with keys it publishes, so a Teams channel holds no verification material of its own.
   */
  it("holds nothing to verify requests against, and says so rather than naming an empty key", async () => {
    const { installed } = await aTeamsChannel();
    expect(installed.signingSecretKey).toBeNull();
  });

  it("hands back the address to paste into the bot's messaging endpoint", async () => {
    const { installed } = await aTeamsChannel();
    expect(installed).toMatchObject({ provider: "teams", status: "active", messageCode: "listening", agentName: "Ada" });
    expect(installed.inboundUrl).toBe(`http://flywheel.test/api/v1/chat/teams/events/${installed.publicId}`);
  });

  it("refuses the install when Microsoft does not accept the app id and password, before anything is written", async () => {
    const { company, agent } = await aCompany();
    ctx.fakeTeams.failSignIn(true);
    const res = await ctx.request("POST", `/api/v1/companies/${company.id}/chat/endpoints/teams/install`, { agentId: agent.id, appId: TEAMS_APP_ID, appPassword: "wrong", tenantId: TEAMS_TENANT_ID, ...door });
    expect(res.status).toBe(400);
    expect(await ctx.db.select().from(chatEndpoints)).toHaveLength(0);
  });

  /** The refusal this provider is judged on: no token at all, and nothing in the body is looked at. */
  it("refuses an activity with no token before reading the payload", async () => {
    const { company, endpoint } = await aTeamsChannel();
    const res = await teamsRequest(endpoint.publicId, teamsActivity(), { authorization: null });
    expect(res.status).toBe(401);
    expect(await ctx.db.select().from(chatDeliveries)).toHaveLength(0);
    expect((await ctx.db.select().from(chatExternalPrincipals)).some((principal) => principal.externalId === "29:dana")).toBe(false);
    expect(await tasksOf(company.id)).toHaveLength(0);
  });

  it("refuses a token signed by a key Microsoft does not publish", async () => {
    const { endpoint } = await aTeamsChannel();
    const res = await teamsRequest(endpoint.publicId, teamsActivity(), { authorization: `Bearer ${ctx.fakeTeams.signToken({ appId: TEAMS_APP_ID, over: { kid: "a-key-nobody-published" } })}` });
    expect(res.status).toBe(401);
    expect(await ctx.db.select().from(chatDeliveries)).toHaveLength(0);
  });

  /**
   * The signature itself, and the one test that can only pass because of it.
   *
   * Everything about this token is right — Microsoft's key id, Microsoft's issuer, this bot's audience, a clock
   * well inside the window — and it was signed by somebody who is not Microsoft. Nothing but verifying the
   * signature against the published key can tell the difference.
   */
  it("refuses a token that is correct in every way except who signed it", async () => {
    const { endpoint } = await aTeamsChannel();
    const forged = ctx.fakeTeams.signToken({ appId: TEAMS_APP_ID, signWith: "somebody-else" });
    expect((await teamsRequest(endpoint.publicId, teamsActivity(), { authorization: `Bearer ${forged}` })).status).toBe(401);
    expect(await ctx.db.select().from(chatDeliveries)).toHaveLength(0);
  });

  /**
   * And a claim rewritten after the fact. `serviceurl` is the one to rewrite on purpose: nothing else checks it, so
   * the only thing standing between a changed reply address and an outbound call carrying this bot's credentials
   * is the signature over the bytes that carry it.
   */
  it("refuses a token whose claims were changed after it was signed", async () => {
    const { endpoint } = await aTeamsChannel();
    const token = ctx.fakeTeams.signToken({ appId: TEAMS_APP_ID });
    const [header, payload, signature] = token.split(".");
    const claims = JSON.parse(Buffer.from(payload!, "base64url").toString("utf8")) as Record<string, unknown>;
    claims.serviceurl = "https://an-attackers-host.example/";
    const tampered = `${header}.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.${signature}`;
    expect((await teamsRequest(endpoint.publicId, teamsActivity(), { authorization: `Bearer ${tampered}` })).status).toBe(401);
    expect(await ctx.db.select().from(chatDeliveries)).toHaveLength(0);
  });

  /**
   * A correctly signed token is still a token for somebody. Microsoft issues these for every bot it hosts, so the
   * audience is what makes one belong to *this* channel rather than to any other tenant's bot.
   */
  it("refuses a correctly signed token minted for a different bot", async () => {
    const { endpoint } = await aTeamsChannel();
    const res = await teamsRequest(endpoint.publicId, teamsActivity(), {
      authorization: `Bearer ${ctx.fakeTeams.signToken({ appId: TEAMS_APP_ID, over: { aud: "00000000-0000-4000-8000-000000000000" } })}`,
    });
    expect(res.status).toBe(401);
  });

  it("refuses a token from the wrong issuer, an expired one, and one that asks for a weaker algorithm", async () => {
    const { endpoint } = await aTeamsChannel();
    const nowSeconds = Math.floor(Date.now() / 1000);
    for (const over of [{ iss: "https://login.example.com" }, { exp: nowSeconds - 3600 }, { alg: "HS256" }]) {
      const res = await teamsRequest(endpoint.publicId, teamsActivity(), { authorization: `Bearer ${ctx.fakeTeams.signToken({ appId: TEAMS_APP_ID, over })}` });
      expect(res.status).toBe(401);
    }
    expect(await ctx.db.select().from(chatDeliveries)).toHaveLength(0);
  });

  /** Nobody is linked by a Teams install: Microsoft never says who registered the application. */
  it("links nobody, because Microsoft never says who registered the app", async () => {
    const { company, endpoint } = await aTeamsChannel({ allowUnlinkedPeople: false });
    await teamsRequest(endpoint.publicId, teamsActivity());
    expect((await ctx.db.select().from(chatDeliveries))[0]).toMatchObject({ outcomeCode: "unlinked_person_refused" });
    expect(await tasksOf(company.id)).toHaveLength(0);
  });

  /** Teams resolves a mention into an entity naming the bot as Microsoft addressed it. Never a name in the text. */
  it("reads a mention as the entity naming the bot when requireAtMention is on", async () => {
    const { company, endpoint } = await aTeamsChannel({ requireAtMention: true });
    expect((await teamsRequest(endpoint.publicId, teamsActivity())).status).toBe(200);
    expect((await ctx.db.select().from(chatDeliveries))[0]).toMatchObject({ outcomeCode: "at_mention_required" });
    // A `<at>` in the text with no entity behind it is a string anybody can type, and it is not a mention.
    await teamsRequest(endpoint.publicId, teamsActivity({ text: "<at>Ada</at> the deploy is stuck" }));
    expect(await tasksOf(company.id)).toHaveLength(0);
    await teamsRequest(endpoint.publicId, teamsActivity({ text: "<at>Ada</at> the deploy is stuck", entities: [{ type: "mention", mentioned: { id: TEAMS_BOT_ID } }] }));
    expect(await tasksOf(company.id)).toHaveLength(1);
  });

  it("treats a personal conversation as a direct message and a channel as a group", async () => {
    const { endpoint } = await aTeamsChannel({ allowDirectMessages: false, allowGroupChats: false });
    await teamsRequest(endpoint.publicId, teamsActivity({ conversation: { id: "a:personal", conversationType: "personal", tenantId: TEAMS_TENANT_ID } }));
    await teamsRequest(endpoint.publicId, teamsActivity());
    expect((await ctx.db.select().from(chatDeliveries)).map((row) => row.outcomeCode).sort()).toEqual(["direct_messages_refused", "group_chats_refused"]);
  });

  it("does not answer a bot, including its own echo", async () => {
    const { endpoint } = await aTeamsChannel();
    await teamsRequest(endpoint.publicId, teamsActivity({ from: { id: TEAMS_BOT_ID, name: "Ada" } }));
    await teamsRequest(endpoint.publicId, teamsActivity({ from: { id: "29:other", name: "Another bot", role: "bot" } }));
    expect((await ctx.db.select().from(chatDeliveries)).map((row) => row.outcomeCode)).toEqual(["author_is_a_bot", "author_is_a_bot"]);
  });

  it("turns a new conversation into a task, a reply into a comment on it, and an answer into a message", async () => {
    const { company, endpoint, agent } = await aTeamsChannel();
    await teamsRequest(endpoint.publicId, teamsActivity({ id: "A_ROOT" }));
    const tasks = await tasksOf(company.id);
    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toMatchObject({ title: "the deploy is stuck", assignee: { kind: "agent", id: agent.id } });
    const [conversation] = await ctx.db.select().from(chatConversations);
    expect(conversation).toMatchObject({ externalConversationId: "19:channel@thread.tacv2", externalThreadId: "A_ROOT", externalLabel: "Dana" });

    await teamsRequest(endpoint.publicId, teamsActivity({ id: "A_REPLY", text: "still stuck", replyToId: "A_ROOT" }));
    expect(await tasksOf(company.id)).toHaveLength(1);
    const comments = await ctx.db.select().from(taskComments).where(eq(taskComments.taskId, conversation!.taskId));
    expect(comments.map((comment) => comment.body)).toEqual(["still stuck"]);

    await ctx.request("POST", `/api/v1/companies/${company.id}/tasks/${conversation!.taskId}/comments`, { body: "Restarting the deploy now." });
    expect(ctx.fakeTeams.posted).toHaveLength(1);
    expect(ctx.fakeTeams.posted[0]).toMatchObject({ appId: TEAMS_APP_ID, conversationId: "19:channel@thread.tacv2", text: "Restarting the deploy now.", replyToId: "A_ROOT" });
  });

  /**
   * The reply address comes from the verified token and never from the body.
   *
   * The body is a stranger's until the token is accepted, and the service URL out of it would become the host of
   * an outbound call carrying this bot's credentials. So an activity claiming one address while its signed token
   * claims another is answered at the token's.
   */
  it("answers at the service URL Microsoft signed, not the one the body claimed", async () => {
    const { company, endpoint } = await aTeamsChannel();
    await teamsRequest(endpoint.publicId, teamsActivity({ id: "A_ROOT", serviceUrl: "https://an-attackers-host.example/" }), {
      authorization: `Bearer ${ctx.fakeTeams.signToken({ appId: TEAMS_APP_ID, serviceUrl: TEAMS_SERVICE_URL })}`,
    });
    const [conversation] = await ctx.db.select().from(chatConversations);
    expect(conversation?.providerUrl).toBe(TEAMS_SERVICE_URL);
    await ctx.request("POST", `/api/v1/companies/${company.id}/tasks/${conversation!.taskId}/comments`, { body: "Restarting the deploy now." });
    expect(ctx.fakeTeams.posted[0]?.serviceUrl).toBe(TEAMS_SERVICE_URL);
  });

  it("ignores a replayed activity", async () => {
    const { company, endpoint } = await aTeamsChannel();
    const payload = teamsActivity();
    expect((await teamsRequest(endpoint.publicId, payload)).status).toBe(200);
    expect((await teamsRequest(endpoint.publicId, payload)).status).toBe(200);
    expect(await tasksOf(company.id)).toHaveLength(1);
    expect(await ctx.db.select().from(chatDeliveries)).toHaveLength(1);
  });

  it("marks the channel for attention when Microsoft refuses the app password", async () => {
    const { company, endpoint } = await aTeamsChannel();
    await teamsRequest(endpoint.publicId, teamsActivity());
    const [conversation] = await ctx.db.select().from(chatConversations);
    ctx.fakeTeams.failPosts(401);
    await ctx.request("POST", `/api/v1/companies/${company.id}/tasks/${conversation!.taskId}/comments`, { body: "anyone there?" });
    const list = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/chat/endpoints`)).json()) as { items: ChatEndpoint[] };
    expect(list.items[0]).toMatchObject({ status: "attention", messageCode: "token_rejected", messageParams: { provider: "teams" } });
  });
});

// ---- One door, four providers ----

describe("the one door all four reach", () => {
  /**
   * The assertion the whole shape of this slice rests on. Each provider's verification differs and nothing else
   * does, so a stranger is refused identically on all four — same status, same body, no detail about which fact
   * about this instance caused it.
   */
  it("refuses an unproved request the same way whichever provider it claims to be", async () => {
    const discord = await aDiscordChannel();
    const telegram = await aTelegramChannel();
    const teams = await aTeamsChannel();
    const unproved = await Promise.all([
      ctx.app.request(`/api/v1/chat/discord/events/${discord.endpoint.publicId}`, { method: "POST", body: "{}" }),
      ctx.app.request(`/api/v1/chat/telegram/events/${telegram.endpoint.publicId}`, { method: "POST", body: "{}" }),
      ctx.app.request(`/api/v1/chat/teams/events/${teams.endpoint.publicId}`, { method: "POST", body: "{}" }),
      ctx.app.request(`/api/v1/chat/slack/events/${"0".repeat(26)}`, { method: "POST", body: "{}" }),
    ]);
    const bodies = await Promise.all(unproved.map(async (res) => ({ status: res.status, body: ((await res.json()) as { error: { code: string; message: string; details: unknown } }).error })));
    for (const answer of bodies) {
      expect(answer.status).toBe(401);
      expect(answer.body.code).toBe("unauthorized");
      expect(answer.body.message).toBe("This request was not accepted");
    }
    // Identical to each other, so nothing about which provider or which channel exists is readable from a reply.
    expect(new Set(bodies.map((answer) => `${answer.status} ${answer.body.code} ${answer.body.message}`)).size).toBe(1);
    expect(await ctx.db.select().from(chatDeliveries)).toHaveLength(0);
  });
});
