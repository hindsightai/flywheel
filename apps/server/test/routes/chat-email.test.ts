import { createHmac } from "node:crypto";
import { eq } from "drizzle-orm";
import { chatConversations, chatDeliveries, chatEndpoints, chatExternalPrincipals, chatIdentityLinks, chatMessageLinks, taskComments, tasks as tasksTable } from "@hindsight-os/db";
import type { ChatEndpoint } from "@hindsight-os/shared";
import { createCompany, hireAgent } from "../support/fixtures";
import { FAKE_AGENTMAIL_WEBHOOK_SECRET } from "../support/fake-agentmail";
import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
beforeAll(async () => {
  // A suite of its own, for the reason the Slack suite has one: the inbound path holds a transaction open across
  // several awaits. Each worker now has its own database too, so no other file can stall on it.
  ctx = await createTestContext({}, { databaseSuffix: "emailchannels" });
});
beforeEach(async () => {
  await ctx.reset();
  // The provider's message ids are asserted by name, so they start from one again with every test.
  nextMessage = 1;
  companies = 0;
});
afterAll(() => ctx.close());

const INBOX = "support@acme.test";
const API_KEY = "am-live-the-api-key-nobody-else-has";
/** The bytes the webhook secret actually signs with: the Svix scheme keys its HMAC on the decoded base64. */
const SIGNING_BYTES = Buffer.from(FAKE_AGENTMAIL_WEBHOOK_SECRET.slice("whsec_".length), "base64");

/** A company with a mailbox connected, the way an operator gets one. Nothing here reaches AgentMail. */
async function aChannel(over: Partial<ReturnType<typeof installBody>> = {}) {
  const nth = ++companies;
  const company = (await createCompany(ctx, { name: `Acme ${nth}`, slug: `acme-${nth}` })) as { id: string };
  const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Ada" })) as { id: string; name: string };
  const res = await ctx.request("POST", `/api/v1/companies/${company.id}/chat/endpoints/email/install`, { ...installBody(agent.id), ...over });
  if (res.status !== 200) throw new Error(`install failed with ${res.status}: ${await res.text()}`);
  const endpoint = (await res.json()) as ChatEndpoint;
  return { company, agent, endpoint };
}

function installBody(agentId: string) {
  return { agentId, apiKey: API_KEY, address: INBOX, allowUnlinkedPeople: true, allowGroupChats: true, allowDirectMessages: true };
}

let nextMessage = 1;
let companies = 0;
/** One `message.received` webhook payload, as AgentMail shapes it. Every field is a stranger's claim. */
const mail = (over: Record<string, unknown> = {}, inbox = INBOX) => ({
  event_type: "message.received",
  message: {
    inbox_id: inbox,
    thread_id: "thr_first",
    message_id: `msg_in_${nextMessage++}`,
    from: "Dana <dana@example.com>",
    to: [INBOX],
    cc: [],
    subject: "the deploy is stuck",
    text: "the deploy is stuck",
    headers: {},
    ...over,
  },
});

/** A signed AgentMail webhook, the way the provider makes one: the id, the timestamp and the bytes, joined by dots. */
async function emailEvent(publicId: string, payload: unknown, over: { signature?: string; timestamp?: string; id?: string; secret?: Buffer; headers?: Record<string, string> } = {}) {
  const rawBody = JSON.stringify(payload);
  const id = over.id ?? `msg_${Math.random().toString(36).slice(2, 10)}`;
  const timestamp = over.timestamp ?? String(Math.floor(Date.now() / 1000));
  const signature = over.signature ?? `v1,${createHmac("sha256", over.secret ?? SIGNING_BYTES).update(`${id}.${timestamp}.${rawBody}`).digest("base64")}`;
  return ctx.app.request(`/api/v1/chat/email/events/${publicId}`, {
    method: "POST",
    headers: { "content-type": "application/json", "svix-id": id, "svix-timestamp": timestamp, "svix-signature": signature, ...(over.headers ?? {}) },
    body: rawBody,
  });
}

const tasksOf = async (companyId: string) =>
  ((await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks`)).json()) as { items: Array<{ id: string; title: string; assignee: { kind: string; id: string } | null; createdBy: { kind: string; id: string } | null }> }).items;

describe("connecting a mailbox", () => {
  it("puts the API key in the vault and none of it in the row, the connection or the listing", async () => {
    const { company, endpoint } = await aChannel();
    const [row] = await ctx.db.select().from(chatEndpoints).where(eq(chatEndpoints.companyId, company.id));
    /**
     * The assertion this slice was asked for. Not "the API does not return the key" — the whole stored row and
     * the whole listing, serialised, must not contain it. A column added later that quietly carries one fails here.
     */
    expect(JSON.stringify(row)).not.toContain(API_KEY);
    expect(JSON.stringify(endpoint)).not.toContain(API_KEY);
    expect(JSON.stringify(endpoint)).not.toContain(FAKE_AGENTMAIL_WEBHOOK_SECRET);

    // And the connection the credential is bound to carries no value either; `config` is read back by every page.
    const connections = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/tool-connections`)).json()) as { items: Array<{ id: string; credentialKeys: string[] }> };
    expect(JSON.stringify(connections)).not.toContain(API_KEY);
    const connection = connections.items.find((candidate) => candidate.id === endpoint.connectionId);
    expect(connection?.credentialKeys).toEqual([endpoint.botTokenSecretKey]);

    // The vault holds it, bound to that connection, which is the same story Slack's bot token has.
    const bindings = await ctx.services.secrets.bindings(company.id, { targetType: "tool_connection", targetId: endpoint.connectionId });
    expect(bindings.map((binding) => binding.key)).toContain(endpoint.botTokenSecretKey);
    expect(bindings.find((binding) => binding.key === endpoint.botTokenSecretKey)?.configPath).toBe("headers.Authorization");
  });

  it("lists the channel with the agent that answers it and the address mail arrives at", async () => {
    const { company, agent } = await aChannel();
    const list = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/chat/endpoints`)).json()) as { items: ChatEndpoint[] };
    expect(list.items).toHaveLength(1);
    expect(list.items[0]).toMatchObject({ provider: "email", status: "active", messageCode: "listening", agentName: agent.name, providerAccountLabel: INBOX, botExternalId: INBOX });
    // Email has no mention to require, so the column says so rather than storing a rule nothing reads.
    expect(list.items[0]?.requireAtMention).toBe(false);
  });

  it("registers the webhook against this endpoint's own address", async () => {
    const { endpoint } = await aChannel();
    expect(ctx.fakeAgentMail.webhooks).toHaveLength(1);
    expect(ctx.fakeAgentMail.webhooks[0]?.url).toBe(`http://hos.test/api/v1/chat/email/events/${endpoint.publicId}`);
    // The key is proved before anything is created with it, and it travels as a complete header value.
    expect(ctx.fakeAgentMail.inspections[0]?.authorization).toBe(`Bearer ${API_KEY}`);
  });

  it("refuses a mailbox whose address already carries a + , because that is how a conversation is named", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Ada" })) as { id: string };
    const res = await ctx.request("POST", `/api/v1/companies/${company.id}/chat/endpoints/email/install`, { ...installBody(agent.id), address: "support+sales@acme.test" });
    expect(res.status).toBe(400);
  });

  /** One mailbox, one channel — asked before a webhook is registered, so nothing is left behind to clean up. */
  it("refuses a mailbox that already answers a channel, and registers nothing for the second attempt", async () => {
    await aChannel();
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Grace" })) as { id: string };
    const webhooksBefore = ctx.fakeAgentMail.webhooks.length;
    const res = await ctx.request("POST", `/api/v1/companies/${company.id}/chat/endpoints/email/install`, installBody(agent.id));
    expect(res.status).toBe(409);
    expect(ctx.fakeAgentMail.webhooks).toHaveLength(webhooksBefore);
    expect(await ctx.db.select().from(chatEndpoints)).toHaveLength(1);
  });

  it("leaves no door behind when the provider refuses the key", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Ada" })) as { id: string };
    ctx.fakeAgentMail.failInstall({ status: 401, code: "unauthorized" });
    const res = await ctx.request("POST", `/api/v1/companies/${company.id}/chat/endpoints/email/install`, installBody(agent.id));
    expect(res.status).toBe(409);
    // The provider's own words are not repeated; a code is.
    expect(await res.text()).not.toContain("unauthorized\n");
    // The row stayed a draft, so it is not listed and — the part that matters — it reads nothing.
    const list = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/chat/endpoints`)).json()) as { items: ChatEndpoint[] };
    expect(list.items).toHaveLength(0);
    const [draft] = await ctx.db.select().from(chatEndpoints).where(eq(chatEndpoints.companyId, company.id));
    expect(draft?.status).toBe("draft");
    expect((await emailEvent(draft!.publicId, mail())).status).toBe(401);
    expect(await ctx.db.select().from(chatDeliveries)).toHaveLength(0);
  });

  /** The absence this provider is defined by: there is no evidence about a person in an API key, so nobody is linked. */
  it("links nobody, so even the operator's own address is a stranger to the channel", async () => {
    const { company, endpoint } = await aChannel({ allowUnlinkedPeople: false });
    expect(await ctx.db.select().from(chatIdentityLinks)).toHaveLength(0);
    expect(await ctx.db.select().from(chatExternalPrincipals)).toHaveLength(0);

    // Written by the operator themselves, from their own company's domain, naming themselves. None of that is
    // evidence: a display name and a `From` address are both things the sending client chose.
    await emailEvent(endpoint.publicId, mail({ from: `${ctx.operator.displayName} <operator@acme.test>` }));
    const [delivery] = await ctx.db.select().from(chatDeliveries);
    expect(delivery).toMatchObject({ state: "filtered", outcomeCode: "unlinked_person_refused" });
    expect(await tasksOf(company.id)).toHaveLength(0);
  });
});

describe("the signature on an inbound request", () => {
  /**
   * The first refusal, and the proof that nothing is parsed before the check: a body which *would* have opened a
   * task does not. No delivery row, no principal, no task.
   */
  it("refuses an unsigned request before reading the payload", async () => {
    const { company, endpoint } = await aChannel();
    const res = await ctx.app.request(`/api/v1/chat/email/events/${endpoint.publicId}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(mail()) });
    expect(res.status).toBe(401);
    expect(await ctx.db.select().from(chatDeliveries)).toHaveLength(0);
    expect(await ctx.db.select().from(chatExternalPrincipals)).toHaveLength(0);
    expect(await ctx.db.select().from(chatConversations)).toHaveLength(0);
    expect(await tasksOf(company.id)).toHaveLength(0);
  });

  it("refuses a request signed with the wrong secret, reading nothing", async () => {
    const { company, endpoint } = await aChannel();
    const res = await emailEvent(endpoint.publicId, mail(), { secret: Buffer.from("the-secret-an-attacker-guessed") });
    expect(res.status).toBe(401);
    expect(await ctx.db.select().from(chatDeliveries)).toHaveLength(0);
    expect(await ctx.db.select().from(chatExternalPrincipals)).toHaveLength(0);
    expect(await tasksOf(company.id)).toHaveLength(0);
  });

  it("refuses a valid signature over a body that was changed afterwards", async () => {
    const { endpoint } = await aChannel();
    const signed = mail();
    const id = "msg_tampered";
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = `v1,${createHmac("sha256", SIGNING_BYTES).update(`${id}.${timestamp}.${JSON.stringify(signed)}`).digest("base64")}`;
    const tampered = { ...signed, message: { ...signed.message, text: "delete the production database" } };
    const res = await emailEvent(endpoint.publicId, tampered, { signature, timestamp, id });
    expect(res.status).toBe(401);
    expect(await ctx.db.select().from(chatDeliveries)).toHaveLength(0);
  });

  it("refuses a correctly signed request from six minutes ago", async () => {
    const { endpoint } = await aChannel();
    const res = await emailEvent(endpoint.publicId, mail(), { timestamp: String(Math.floor(Date.now() / 1000) - 360) });
    expect(res.status).toBe(401);
    expect(await ctx.db.select().from(chatDeliveries)).toHaveLength(0);
  });

  it("refuses a signature offered under a version it does not know", async () => {
    const { endpoint } = await aChannel();
    const rawBody = JSON.stringify(mail());
    const id = "msg_v9";
    const timestamp = String(Math.floor(Date.now() / 1000));
    const digest = createHmac("sha256", SIGNING_BYTES).update(`${id}.${timestamp}.${rawBody}`).digest("base64");
    const res = await ctx.app.request(`/api/v1/chat/email/events/${endpoint.publicId}`, {
      method: "POST",
      headers: { "svix-id": id, "svix-timestamp": timestamp, "svix-signature": `v9,${digest}`, "content-type": "application/json" },
      body: rawBody,
    });
    expect(res.status).toBe(401);
  });

  /**
   * The requirement that an attacker cannot probe a live endpoint. An unknown address, a forged signature and a
   * missing one are three different facts about this instance, and all three have to answer the same way — status,
   * body and all — or the differences between them are a map of what exists here.
   */
  it("answers every refusal identically, so a live endpoint cannot be told from an invented one", async () => {
    const { endpoint } = await aChannel();
    const payload = mail();
    const unsigned = await ctx.app.request(`/api/v1/chat/email/events/${endpoint.publicId}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
    const forged = await emailEvent(endpoint.publicId, payload, { secret: Buffer.from("not-the-secret") });
    const stale = await emailEvent(endpoint.publicId, payload, { timestamp: String(Math.floor(Date.now() / 1000) - 3600) });
    const unknown = await emailEvent("0".repeat(26), payload);

    const answers = await Promise.all(
      [unsigned, forged, stale, unknown].map(async (res) => {
        // Every response carries its own request id, which is the one thing that may differ: it identifies this
        // request in our logs and says nothing about the instance.
        const body = (await res.json()) as { error: Record<string, unknown> };
        const { requestId, ...rest } = body.error;
        expect(requestId).toEqual(expect.any(String));
        return { status: res.status, body: JSON.stringify(rest) };
      }),
    );
    expect(answers.map((answer) => answer.status)).toEqual([401, 401, 401, 401]);
    expect(new Set(answers.map((answer) => answer.body)).size).toBe(1);
    // And the one answer they all give says nothing about why, and nothing about what is here.
    const [first] = answers;
    for (const word of ["signature", "secret", "unknown", "endpoint", "timestamp", "details", INBOX, endpoint.publicId]) expect(first!.body).not.toContain(word);
  });

  it("refuses an event about a different mailbox, signed with this channel's secret", async () => {
    const { endpoint } = await aChannel();
    const res = await emailEvent(endpoint.publicId, mail({ inbox_id: "someone-else@acme.test" }));
    // Signed, so it is answered; read, so it is refused — and nothing was opened.
    expect(res.status).toBe(200);
    expect(await ctx.db.select().from(chatDeliveries)).toHaveLength(0);
    expect(await ctx.db.select().from(chatConversations)).toHaveLength(0);
  });
});

describe("who may make these agents work by email", () => {
  /**
   * The refusal the whole provider is built around, and it matters more here than in Slack: a Slack user id is
   * minted by a workspace, and a `From` address is typed by whoever sent the mail.
   */
  it("refuses an unlinked sender when allowUnlinkedPeople is off, and remembers the address", async () => {
    const { company, endpoint } = await aChannel({ allowUnlinkedPeople: false });
    const res = await emailEvent(endpoint.publicId, mail());
    // 200, because a channel whose rules are working must not look to the provider like a broken one.
    expect(res.status).toBe(200);
    const [delivery] = await ctx.db.select().from(chatDeliveries);
    expect(delivery).toMatchObject({ state: "filtered", outcomeCode: "unlinked_person_refused" });
    expect(await ctx.db.select().from(chatConversations)).toHaveLength(0);
    expect(await tasksOf(company.id)).toHaveLength(0);
    // Writing in is recorded, so the operator can link the correspondent they recognise.
    const principals = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/chat/endpoints/${endpoint.id}/principals`)).json()) as { items: Array<{ externalId: string; displayName: string | null }> };
    expect(principals.items).toMatchObject([{ externalId: "dana@example.com", displayName: "Dana" }]);
  });

  it("lets a linked sender through, as the user they are linked to", async () => {
    const { company, endpoint } = await aChannel({ allowUnlinkedPeople: false });
    await emailEvent(endpoint.publicId, mail());
    const principals = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/chat/endpoints/${endpoint.id}/principals`)).json()) as { items: Array<{ id: string }> };
    expect((await ctx.request("POST", `/api/v1/companies/${company.id}/chat/endpoints/${endpoint.id}/identity-links`, { principalId: principals.items[0]!.id, userId: ctx.operator.id })).status).toBe(204);

    await emailEvent(endpoint.publicId, mail({ thread_id: "thr_second" }));
    const tasks = await tasksOf(company.id);
    expect(tasks).toHaveLength(1);
    expect(tasks[0]?.createdBy).toMatchObject({ kind: "user", id: ctx.operator.id });
  });

  /** Task C2: a linked person's first mail is the person's task, and it and each later mail can become a rule. */
  it("hands a linked person's first mail and a later mail in its thread to the distiller", async () => {
    const { company, endpoint } = await aChannel({ allowUnlinkedPeople: false });
    await emailEvent(endpoint.publicId, mail());
    const principals = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/chat/endpoints/${endpoint.id}/principals`)).json()) as { items: Array<{ id: string }> };
    expect((await ctx.request("POST", `/api/v1/companies/${company.id}/chat/endpoints/${endpoint.id}/identity-links`, { principalId: principals.items[0]!.id, userId: ctx.operator.id })).status).toBe(204);
    const fromNote = vi.spyOn(ctx.services.personRules, "fromNote");
    try {
      await emailEvent(endpoint.publicId, mail({ thread_id: "thr_second" }));
      const [task] = await tasksOf(company.id);
      const [row] = await ctx.db.select({ fromPerson: tasksTable.fromPerson }).from(tasksTable).where(eq(tasksTable.id, task!.id));
      expect(row?.fromPerson).toBe(true);
      expect(fromNote.mock.calls).toEqual([[{ companyId: company.id, sourceId: `brief:${task!.id}` }]]);

      await emailEvent(endpoint.publicId, mail({ thread_id: "thr_second", text: "always page me" }));
      const [comment] = await ctx.db.select().from(taskComments).where(eq(taskComments.taskId, task!.id));
      expect(fromNote.mock.calls[1]).toEqual([{ companyId: company.id, sourceId: `comment:${comment!.id}` }]);
      expect(fromNote).toHaveBeenCalledTimes(2);
    } finally {
      fromNote.mockRestore();
    }
  });

  /**
   * An allowed stranger is still not an operator. Their words have no author at all, which is the only honest
   * answer about an address anybody could have put in a header.
   */
  it("writes an allowed stranger's words with no author", async () => {
    const { company, endpoint } = await aChannel({ allowUnlinkedPeople: true });
    await emailEvent(endpoint.publicId, mail());
    await emailEvent(endpoint.publicId, mail({ text: "still stuck" }));
    const [conversation] = await ctx.db.select().from(chatConversations);
    const comments = await ctx.db.select().from(taskComments).where(eq(taskComments.taskId, conversation!.taskId));
    expect(comments).toHaveLength(1);
    expect(comments[0]).toMatchObject({ authorKind: null, authorId: null, body: "still stuck" });
    expect((await tasksOf(company.id))[0]?.createdBy).toBeNull();
  });

  it("refuses mail written only to us when the channel does not take it, and copied-in mail when it does not take that", async () => {
    const { endpoint } = await aChannel({ allowDirectMessages: false, allowGroupChats: false });
    await emailEvent(endpoint.publicId, mail({ thread_id: "thr_direct" }));
    await emailEvent(endpoint.publicId, mail({ thread_id: "thr_group", to: [INBOX, "legal@example.com"] }));
    const outcomes = (await ctx.db.select().from(chatDeliveries)).map((row) => row.outcomeCode).sort();
    expect(outcomes).toEqual(["direct_messages_refused", "group_chats_refused"]);
  });

  it("reads nothing while the channel is paused", async () => {
    const { company, endpoint } = await aChannel();
    await ctx.request("PATCH", `/api/v1/companies/${company.id}/chat/endpoints/${endpoint.id}`, { status: "paused" });
    await emailEvent(endpoint.publicId, mail());
    const [delivery] = await ctx.db.select().from(chatDeliveries);
    expect(delivery).toMatchObject({ state: "filtered", outcomeCode: "endpoint_not_active" });
  });

  it("does not answer a machine: an auto-reply, a bounce, a list, or its own address", async () => {
    const { endpoint } = await aChannel();
    await emailEvent(endpoint.publicId, mail({ thread_id: "t1", headers: { "auto-submitted": "auto-replied" } }));
    await emailEvent(endpoint.publicId, mail({ thread_id: "t2", from: "MAILER-DAEMON@example.com" }));
    await emailEvent(endpoint.publicId, mail({ thread_id: "t3", headers: { "list-id": "<announce.example.com>" } }));
    // Our own reply, echoed back from the per-conversation address it went out from.
    await emailEvent(endpoint.publicId, mail({ thread_id: "t4", from: `Ada <support+${"a".repeat(26)}@acme.test>` }));
    const outcomes = (await ctx.db.select().from(chatDeliveries)).map((row) => row.outcomeCode);
    expect(outcomes).toEqual(["author_is_a_bot", "author_is_a_bot", "author_is_a_bot", "author_is_a_bot"]);
    expect(await ctx.db.select().from(chatConversations)).toHaveLength(0);
  });
});

describe("mail becoming work, and work becoming mail", () => {
  it("turns a new message into a task assigned to the channel's agent, with an address of its own", async () => {
    const { company, endpoint, agent } = await aChannel();
    expect((await emailEvent(endpoint.publicId, mail())).status).toBe(200);

    const tasks = await tasksOf(company.id);
    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toMatchObject({ title: "the deploy is stuck", assignee: { kind: "agent", id: agent.id } });
    const [conversation] = await ctx.db.select().from(chatConversations);
    expect(conversation).toMatchObject({ taskId: tasks[0]!.id, externalConversationId: INBOX, externalThreadId: "thr_first", externalLabel: "Dana" });
    // The thing that makes a reply route itself, and it is neither guessable nor an internal id.
    expect(conversation?.routingToken).toMatch(/^[0-9a-f]{26}$/);
    expect(conversation?.routingToken).not.toBe(conversation?.taskId);
    const [link] = await ctx.db.select().from(chatMessageLinks);
    expect(link).toMatchObject({ direction: "inbound", providerMessageId: "msg_in_1" });
  });

  it("turns a reply in the same mail thread into a comment on the same task, not a second task", async () => {
    const { company, endpoint } = await aChannel();
    await emailEvent(endpoint.publicId, mail());
    await emailEvent(endpoint.publicId, mail({ text: "still stuck" }));
    expect(await tasksOf(company.id)).toHaveLength(1);
    expect(await ctx.db.select().from(chatConversations)).toHaveLength(1);
  });

  /** A provider retries a webhook it got no answer for. A retry must not open a second task. */
  it("ignores a replayed webhook", async () => {
    const { company, endpoint } = await aChannel();
    const payload = mail();
    expect((await emailEvent(endpoint.publicId, payload)).status).toBe(200);
    expect((await emailEvent(endpoint.publicId, payload)).status).toBe(200);
    expect(await tasksOf(company.id)).toHaveLength(1);
    expect(await ctx.db.select().from(chatDeliveries)).toHaveLength(1);
  });

  it("sends an agent's comment as a reply in the thread, from this conversation's own address, and records the pair", async () => {
    const { company, endpoint } = await aChannel();
    await emailEvent(endpoint.publicId, mail());
    const [conversation] = await ctx.db.select().from(chatConversations);
    const comment = (await (await ctx.request("POST", `/api/v1/companies/${company.id}/tasks/${conversation!.taskId}/comments`, { body: "Restarting the deploy now." })).json()) as { id: string };

    expect(ctx.fakeAgentMail.replies).toHaveLength(1);
    expect(ctx.fakeAgentMail.replies[0]).toMatchObject({
      inboxId: INBOX,
      // Replying *to the message* is what makes the provider set In-Reply-To and References for us.
      replyToMessageId: "msg_in_1",
      text: "Restarting the deploy now.",
      from: `support+${conversation!.routingToken}@acme.test`,
      replyTo: `support+${conversation!.routingToken}@acme.test`,
    });
    const links = await ctx.db.select().from(chatMessageLinks).where(eq(chatMessageLinks.direction, "outbound"));
    expect(links).toHaveLength(1);
    expect(links[0]).toMatchObject({ commentId: comment.id, conversationId: conversation!.id, providerMessageId: "msg_out_1" });
  });

  it("answers the newest message in the thread, not the one that started it", async () => {
    const { company, endpoint } = await aChannel();
    await emailEvent(endpoint.publicId, mail());
    await emailEvent(endpoint.publicId, mail({ text: "any news?" }));
    const [conversation] = await ctx.db.select().from(chatConversations);
    await ctx.request("POST", `/api/v1/companies/${company.id}/tasks/${conversation!.taskId}/comments`, { body: "On it." });
    expect(ctx.fakeAgentMail.replies[0]?.replyToMessageId).toBe("msg_in_2");
  });

  /** The echo test: what arrived by mail must not be mailed straight back. */
  it("does not send an arriving message back to the inbox it came from", async () => {
    const { endpoint } = await aChannel();
    await emailEvent(endpoint.publicId, mail());
    await emailEvent(endpoint.publicId, mail({ text: "still stuck" }));
    expect(ctx.fakeAgentMail.replies).toHaveLength(0);
  });

  it("marks the channel for attention when the provider refuses the key, and says so as a code", async () => {
    const { company, endpoint } = await aChannel();
    await emailEvent(endpoint.publicId, mail());
    const [conversation] = await ctx.db.select().from(chatConversations);
    ctx.fakeAgentMail.failReplies({ status: 401, code: "unauthorized" });
    await ctx.request("POST", `/api/v1/companies/${company.id}/tasks/${conversation!.taskId}/comments`, { body: "anyone there?" });
    const list = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/chat/endpoints`)).json()) as { items: ChatEndpoint[] };
    expect(list.items[0]).toMatchObject({ status: "attention", messageCode: "token_rejected", messageParams: { provider: "email" } });
    expect(endpoint.id).toBeTruthy();
  });
});

/**
 * The feature this task exists for: a reply lands on the right task without anybody quoting a reference number.
 * Each case below is a way a real mail thread breaks, and the address is what survives all of them.
 */
describe("a reply finding its way back to the task", () => {
  /** Set up a task and learn the address an agent's reply went out from. */
  async function aThreadWithAnAddress() {
    const { company, endpoint, agent } = await aChannel();
    await emailEvent(endpoint.publicId, mail());
    const [conversation] = await ctx.db.select().from(chatConversations);
    await ctx.request("POST", `/api/v1/companies/${company.id}/tasks/${conversation!.taskId}/comments`, { body: "Looking now." });
    const address = ctx.fakeAgentMail.replies[0]!.replyTo;
    return { company, endpoint, agent, conversation: conversation!, address };
  }

  it("routes a reply-all that adds new people, on a mail thread the provider no longer recognises", async () => {
    const { company, endpoint, conversation, address } = await aThreadWithAnAddress();
    // A reply-all: our address is still among the recipients, and two colleagues have joined. The provider has
    // lost the thread (a new `thread_id`), which is exactly the case the address exists for.
    await emailEvent(
      endpoint.publicId,
      mail({ thread_id: "thr_reply_all_lost", to: [address, "legal@example.com"], cc: ["ops@example.com"], text: "adding legal and ops" }),
    );
    const tasks = await tasksOf(company.id);
    expect(tasks).toHaveLength(1);
    const thread = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks/${conversation.taskId}/thread`)).json()) as { items: Array<{ type: string; comment?: { body: string } }> };
    expect(thread.items.filter((entry) => entry.type === "comment").map((entry) => entry.comment?.body)).toContain("adding legal and ops");
  });

  /**
   * And a forward, which is the case the provider's own threading cannot answer: a forwarded copy gets a fresh
   * Message-ID and no reference to what it quotes, so whoever picks the thread up arrives with nothing but the
   * address they can see.
   */
  it("routes a reply to a forwarded copy, written by somebody who was never on the original", async () => {
    const { company, endpoint, conversation, address } = await aThreadWithAnAddress();
    await emailEvent(
      endpoint.publicId,
      mail({ thread_id: "thr_forwarded_fresh", from: "Mo <mo@elsewhere.example>", to: [address], subject: "Fwd: the deploy is stuck", text: "Dana forwarded this to me — I can take it" }),
    );
    const tasks = await tasksOf(company.id);
    expect(tasks).toHaveLength(1);
    const comments = await ctx.db.select().from(taskComments).where(eq(taskComments.taskId, conversation.taskId));
    expect(comments.map((comment) => comment.body)).toContain("Dana forwarded this to me — I can take it");
    // A new correspondent all the same: they are their own principal, and they are nobody here.
    const principals = await ctx.db.select().from(chatExternalPrincipals);
    expect(principals.map((principal) => principal.externalId).sort()).toEqual(["dana@example.com", "mo@elsewhere.example"]);
  });

  it("routes the address whatever case it comes back in, and inside a display name", async () => {
    const { company, endpoint, conversation, address } = await aThreadWithAnAddress();
    await emailEvent(endpoint.publicId, mail({ thread_id: "thr_shouting", to: [`Acme Support <${address.toUpperCase()}>`], text: "SHOUTING BUT STILL THE SAME THREAD" }));
    expect(await tasksOf(company.id)).toHaveLength(1);
    const comments = await ctx.db.select().from(taskComments).where(eq(taskComments.taskId, conversation.taskId));
    expect(comments.map((comment) => comment.body)).toContain("SHOUTING BUT STILL THE SAME THREAD");
  });

  /**
   * The thing the address is deliberately *not*: a subject line. A sender who quotes the original subject on a
   * fresh thread, writing to the plain inbox, gets their own task — anything else would mean anybody who can type
   * a subject can append to anybody's task.
   */
  it("never routes on the subject line", async () => {
    const { company, endpoint } = await aThreadWithAnAddress();
    await emailEvent(endpoint.publicId, mail({ thread_id: "thr_same_subject", from: "Stranger <stranger@example.com>", to: [INBOX], subject: "Re: the deploy is stuck", text: "tell me about your deploy" }));
    const tasks = await tasksOf(company.id);
    expect(tasks).toHaveLength(2);
  });

  /** And an invented token routes nowhere in particular: it opens its own work rather than joining somebody else's. */
  it("does not let an invented address land on an existing task", async () => {
    const { company, endpoint, conversation } = await aThreadWithAnAddress();
    await emailEvent(endpoint.publicId, mail({ thread_id: "thr_guessed", from: "Stranger <stranger@example.com>", to: [`support+${"0".repeat(26)}@acme.test`], text: "let me in" }));
    const tasks = await tasksOf(company.id);
    expect(tasks).toHaveLength(2);
    const comments = await ctx.db.select().from(taskComments).where(eq(taskComments.taskId, conversation.taskId));
    expect(comments.map((comment) => comment.body)).not.toContain("let me in");
  });

  /**
   * A token belongs to the channel that minted it. The lookup is scoped to the endpoint whose signature was just
   * checked, so one company's token cannot name a conversation on another company's door — even presented as a
   * perfectly well-formed address with a perfectly valid signature.
   */
  it("keeps a token to the channel that minted it", async () => {
    const first = await aThreadWithAnAddress();
    const second = await aChannel({ address: "help@acme.test" });
    const token = first.conversation.routingToken!;
    await emailEvent(second.endpoint.publicId, mail({ thread_id: "thr_other_endpoint", to: [`help+${token}@acme.test`], text: "wrong door" }, "help@acme.test"));
    // A task of its own on the second channel, and nothing added to the first channel's.
    expect(await tasksOf(second.company.id)).toHaveLength(1);
    const comments = await ctx.db.select().from(taskComments).where(eq(taskComments.taskId, first.conversation.taskId));
    expect(comments.map((comment) => comment.body)).not.toContain("wrong door");
  });

  /**
   * A reply-all after new people joined keeps working even with `allowGroupChats` off, because that rule is a
   * decision about letting a correspondence *start*. Re-deciding it per message would mean the routing survived
   * and the door shut behind it, which is the worse failure.
   */
  it("keeps answering a thread it already accepted after a reply-all adds somebody", async () => {
    const { company, endpoint, agent } = await aChannel({ allowGroupChats: false, allowDirectMessages: true });
    await emailEvent(endpoint.publicId, mail());
    const [conversation] = await ctx.db.select().from(chatConversations);
    await ctx.request("POST", `/api/v1/companies/${company.id}/tasks/${conversation!.taskId}/comments`, { body: "Looking now." });
    const address = ctx.fakeAgentMail.replies[0]!.replyTo;

    await emailEvent(endpoint.publicId, mail({ thread_id: "thr_now_a_group", to: [address, "legal@example.com"], text: "looping in legal" }));
    const [delivery] = (await ctx.db.select().from(chatDeliveries)).filter((row) => row.outcomeCode === "delivered").slice(-1);
    expect(delivery).toBeTruthy();
    const comments = await ctx.db.select().from(taskComments).where(eq(taskComments.taskId, conversation!.taskId));
    expect(comments.map((comment) => comment.body)).toContain("looping in legal");
    expect(agent.id).toBeTruthy();
  });
});
