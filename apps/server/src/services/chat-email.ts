import { randomBytes } from "node:crypto";
import { and, asc, desc, eq, ne } from "drizzle-orm";
import { chatConversations, chatEndpoints, chatMessageLinks, newId, type Database, type Executor } from "@hindsight-os/db";
import type { ChatDeliveryOutcomeCode, ChatEmailInstall, ChatEndpoint, CompanySecretBindingCreate, TaskComment } from "@hindsight-os/shared";
import { ConflictError, NotFoundError, UnauthorizedError, ValidationError } from "../errors";
import { findAgent } from "../repos/agents";
import { findCompanyById } from "../repos/companies";
import { AgentMailApiError, readAgentMailEvent, verifyAgentMailSignature, type AgentMailClient, type AgentMailMessage } from "./agentmail";
import { closeDelivery, linkedUserId, openDelivery, upsertPrincipal } from "./chat-inbound";
import type { ChatChannelsService } from "./chat-channels";
import type { NoteRouter } from "./feedback-router";
import type { NoteSource } from "./person-notes";
import type { TaskService } from "./tasks";
import type { ToolConnectionsService } from "./tool-connections";

/**
 * Email as a channel: a person writes to the company, and it becomes work an agent answers from their inbox.
 *
 * Another provider on the model Slack built, not a system beside it. A mail thread is a `chat_conversation` bound
 * to a task, an arriving message is a `chat_delivery`, and the pairing of their message with our comment is a
 * `chat_message_links` row. The order of this file is the order a request travels: install, the inbound door,
 * then outbound.
 *
 * ---
 *
 * **How a reply finds its task, and why it is the address and not anything else.**
 *
 * Three candidate mechanisms, and the reasoning is here rather than in a commit message because the choice is
 * the whole feature:
 *
 * 1. *A reference in the subject line* — `[#1234]`, the way a ticket system does it. Rejected outright, and not
 *    on taste: a subject is free text the sender edits at will, so routing on it means anybody who can type
 *    `[#1234]` can append to task 1234, and a forward mangles it with `Fwd:` anyway. Nothing in this file reads
 *    the subject for any purpose but the title of a new task.
 *
 * 2. *The threading headers* — `In-Reply-To` and `References`, which AgentMail has already resolved into a
 *    `thread_id` by the time the webhook arrives. Correct when it works, and it is checked second. But it is the
 *    sender's mail client that has to carry those headers, and the one case where a client reliably does not is
 *    a forward: a forwarded copy gets a fresh `Message-ID` and, in most clients, no reference to what it quotes,
 *    so a reply to a forwarded thread arrives as a brand-new mail thread and `thread_id` has nothing to match.
 *
 * 3. *A per-conversation address* — `support+<token>@acme.com`, which is what this does. An agent's reply goes
 *    out `From:` and `Reply-To:` that address, and after that the addressing a mail client does on its own is
 *    the routing. It survives the two cases the task asks about for one reason: the token travels in an address
 *    rather than in a header or a body.
 *
 *    - *Reply-all:* a reply-all is addressed to the `Reply-To` (or `From`) of the message being answered plus
 *      everyone else on it. Ours is still in that list, token and all, and the extra recipients only add
 *      addresses — they cannot remove the one that routes.
 *    - *A forward:* the tokened address is in the `From:` of the message that got forwarded, which is the one
 *      header every client reproduces in the quoted block it builds. Whoever picks the thread up — replying to
 *      the forward, or writing fresh to the address they can see — addresses the token. This is precisely where
 *      `thread_id` gives up, which is why the address is checked first and the provider's thread second.
 *
 *    The token is 26 hex characters from `randomBytes`, not the task id: it crosses the open internet in a
 *    header anybody on the thread can read, and a guessable one would let a stranger aim mail at a task they
 *    were never part of. Matching is case-insensitive and scoped to the endpoint, because mail systems
 *    normalise the case of a local part and because a token must never resolve across companies.
 *
 * ---
 *
 * **Identity, which is weaker here than anywhere else.**
 *
 * A `From` address is a line of text the sending client chose. We do not evaluate SPF, DKIM or DMARC, and even a
 * DMARC pass would only say that the domain authorised *some* sender — never which human, and never that the
 * human is the person a company's records call by that address. So a matching email address is not treated as
 * proof of identity anywhere in this file. What it is, is a stable handle to remember a correspondent by, which
 * is exactly what `chat_external_principals` is for.
 *
 * The rules are the ones Slack already has, applied unchanged: an unlinked sender is refused when
 * `allowUnlinkedPeople` is off; when it is on they are admitted as *no author at all* — a `null` actor straight
 * into `task_comments.author_kind` — so nothing downstream that branches on "was this an operator" can answer
 * yes for a stranger. An identity link, when an operator makes one, means "mail from this address may be
 * attributed to this person"; it is attribution, never authority.
 *
 * And nothing here links anybody automatically. The Slack install links whoever authorised the app, on evidence
 * Slack hands over and that person's presence at the browser finishing the install. Connecting a mailbox with an
 * API key produces no comparable evidence — no mail has arrived, and a key says which AgentMail account we hold,
 * never who is holding it — so no principal exists to link and none is invented.
 */

/** What this adapter can do, stated once. No threads of its own: a mail thread *is* the conversation. */
const EMAIL_CAPABILITIES: ChatEndpoint["capabilities"] = { threads: true, directMessages: true, messageEdits: false, reactions: false, files: false };

/**
 * A channel's own two vault keys, derived from its public id so a company can connect two mailboxes without the
 * second overwriting the first's credentials. The public id is lower-case hex by construction, which is what
 * makes the uppercased form a legal `SecretKey`.
 */
export const emailSecretKeys = (publicId: string) => ({
  apiKey: `AGENTMAIL_API_KEY_${publicId.toUpperCase()}`,
  webhookSecret: `AGENTMAIL_WEBHOOK_SECRET_${publicId.toUpperCase()}`,
});

/** 13 bytes of hex: short enough to read off a URL, long enough that nobody guesses one. As Slack's. */
const newPublicId = (): string => randomBytes(13).toString("hex");
/** And the same length again for a conversation's own address, for the reasons in the header comment. */
const newRoutingToken = (): string => randomBytes(13).toString("hex");
const ROUTING_TOKEN = /^[0-9a-f]{26}$/;

/**
 * The address out of a header value, whatever shape the sender's client wrote it in.
 *
 * `Dana <dana@example.com>` and `dana@example.com` are the same address, and the angle-bracket form is what a
 * mail client writes by default, so a reader that only handled the bare form would fail on most real mail.
 * Lower-cased, because a local part's case is not preserved across mail systems and two spellings of one
 * correspondent must not become two principals.
 */
export function emailAddressOf(value: string): string {
  const bracketed = /<([^<>]*)>\s*$/.exec(value.trim());
  return (bracketed?.[1] ?? value).trim().toLowerCase();
}

/** The two halves of an address. `null` for anything that is not one. */
const splitAddress = (address: string): { local: string; domain: string } | null => {
  const at = address.lastIndexOf("@");
  if (at <= 0 || at === address.length - 1) return null;
  return { local: address.slice(0, at), domain: address.slice(at + 1) };
};

/**
 * The per-conversation address: the inbox's own local part, a `+`, and the token.
 *
 * Sub-addressing rather than one alias per conversation, because an alias is a resource in somebody else's
 * account — a thousand tasks would be a thousand mailboxes to create, pay for and clean up, and an install that
 * ran out of them would stop being able to answer. A `+` suffix is free, instant, and delivered to the same
 * inbox by every mail system that implements RFC 5233.
 */
export function routingAddress(inboxAddress: string, token: string): string {
  const parts = splitAddress(inboxAddress.toLowerCase());
  if (!parts) return inboxAddress;
  return `${parts.local}+${token}@${parts.domain}`;
}

/**
 * Is this address this inbox, with or without a token on it, and what is the token?
 *
 * `null` when the address belongs to somebody else — which is how the recipient list is sorted into "us" and
 * "the other people on the thread".
 */
function tokenFor(inboxAddress: string, candidate: string): { mine: true; token: string | null } | null {
  const inbox = splitAddress(inboxAddress.toLowerCase());
  const address = splitAddress(candidate);
  if (!inbox || !address || address.domain !== inbox.domain) return null;
  if (address.local === inbox.local) return { mine: true, token: null };
  if (!address.local.startsWith(`${inbox.local}+`)) return null;
  const token = address.local.slice(inbox.local.length + 1);
  // A suffix that is not one of ours is still mail to this inbox; it simply routes nowhere in particular.
  return { mine: true, token: ROUTING_TOKEN.test(token) ? token : null };
}

/**
 * Did a machine write this?
 *
 * A channel that answers an auto-responder has started a loop that neither side will end, and one that answers a
 * bounce is writing to a mailbox that just told us it does not exist. The signals are the standard ones, read
 * from headers rather than guessed from the body — and the sender being this inbox itself is in the list,
 * because our own reply coming back as an event is the loop in its purest form.
 */
export function looksAutomatic(message: AgentMailMessage, inboxAddress: string): boolean {
  const from = emailAddressOf(message.from);
  if (tokenFor(inboxAddress, from)) return true;
  const headers = message.headers;
  const autoSubmitted = headers["auto-submitted"]?.toLowerCase();
  if (autoSubmitted && autoSubmitted !== "no") return true;
  if (headers["x-autoreply"] || headers["x-auto-response-suppress"] || headers["list-id"] || headers["list-unsubscribe"]) return true;
  const precedence = headers["precedence"]?.toLowerCase();
  if (precedence === "bulk" || precedence === "list" || precedence === "junk") return true;
  const local = splitAddress(from)?.local ?? "";
  return ["mailer-daemon", "postmaster", "no-reply", "noreply", "do-not-reply", "donotreply"].includes(local);
}

export interface ChatEmailServiceDeps {
  db: Database;
  log: { info(message: string, fields?: Record<string, unknown>): void; warn(message: string, fields?: Record<string, unknown>): void };
  /**
   * Only the methods this needs. A channel stores two credentials and reads both back at call time; it has no
   * business anywhere else in the vault.
   */
  secrets: {
    put(companyId: string, key: string, value: string): Promise<void>;
    readValue(companyId: string, key: string): Promise<string | null>;
    bind(companyId: string, input: CompanySecretBindingCreate, actor: null): Promise<unknown>;
    bindings(companyId: string, filter: { targetType?: string | undefined; targetId?: string | undefined }): Promise<Array<{ configPath: string }>>;
  };
  /** A channel is a tool connection, for the same reason an aggregator is: that is where a credential is bound. */
  toolConnections: Pick<ToolConnectionsService, "listApplications" | "createApplication" | "createConnection" | "patchConnection">;
  /** Inbound turns a message into a task or a comment; both go through the one service that owns them. */
  tasks: Pick<TaskService, "createWithin" | "addCommentInTx">;
  /** The router gets a linked person's mail after the commit. */
  notes?: NoteRouter | undefined;
  /** The listing and the door's settings are one page and one service; only the email halves live here. */
  channels: Pick<ChatChannelsService, "list">;
  agentmail: AgentMailClient;
  /** The base of this endpoint's own webhook URL. */
  publicUrl: string;
}

type EndpointRow = typeof chatEndpoints.$inferSelect;

/** What the door decided, and what it did. Returned to the route so nothing in here writes a status code. */
export type EmailInboundOutcome = {
  outcome: ChatDeliveryOutcomeCode;
  deliveryId: string | null;
  taskId?: string | undefined;
  commentId?: string | undefined;
};

export function createChatEmailService(deps: ChatEmailServiceDeps) {
  const { db } = deps;

  const webhookUrl = (publicId: string): string => new URL(`/api/v1/chat/email/events/${publicId}`, deps.publicUrl).toString();

  async function requireCompany(companyId: string): Promise<void> {
    if (!(await findCompanyById(db, companyId))) throw new NotFoundError("Organization not found", { companyId });
  }

  /**
   * Make the channel a tool connection, so its API key is held the way every other credential in this product is.
   *
   * `config` carries the address of the API and nothing else, because it is read back by every page that lists
   * connections — a credential in it would be a credential on a screen.
   */
  async function provisionConnection(companyId: string, apiKeyName: string, label: string): Promise<string> {
    const applications = await deps.toolConnections.listApplications(companyId);
    const application =
      applications.find((candidate) => candidate.key === "agentmail") ??
      (await deps.toolConnections.createApplication(companyId, { key: "agentmail", name: "AgentMail", description: "", type: "mcp_http", status: "active" }));
    const connection = await deps.toolConnections.createConnection(companyId, {
      applicationId: application.id,
      name: label,
      description: "",
      transport: "rest_api",
      authKind: "api_key",
      credentialPolicy: "shared",
      config: { url: "https://api.agentmail.to/v0" },
      credentialKeys: [apiKeyName],
      stdioTemplateKey: null,
    });
    return connection.id;
  }

  /** The key, named on the connection it opens. Exactly as Slack binds its bot token, and to the same config path. */
  async function bindApiKey(companyId: string, connectionId: string, key: string, label: string): Promise<void> {
    const bound = await deps.secrets.bindings(companyId, { targetType: "tool_connection", targetId: connectionId });
    if (bound.some((binding) => binding.configPath === "headers.Authorization")) return;
    await deps.secrets.bind(companyId, { key, scope: "company", targetType: "tool_connection", targetId: connectionId, configPath: "headers.Authorization", versionSelector: "latest", required: true, label }, null);
  }

  // ---- The inbound door ----

  /** The one-line title a new task gets: the subject, trimmed to fit. Content, not routing — see the header. */
  const titleFor = (subject: string): string => {
    const line = subject.replace(/\s+/g, " ").trim();
    return (line.length > 120 ? `${line.slice(0, 117)}…` : line) || "A message by email";
  };

  /** What the comment says. The quoted history is dropped where the provider offers a version without it. */
  const bodyFor = (message: AgentMailMessage): string => {
    const text = (message.extractedText ?? message.text).trim();
    return text.length > 100_000 ? `${text.slice(0, 100_000)}…` : text;
  };

  /** Everybody this message was addressed to, as bare lower-case addresses. */
  const recipientsOf = (message: AgentMailMessage): string[] => [...message.to, ...message.cc, ...message.bcc].map(emailAddressOf).filter(Boolean);

  /**
   * The conversation this message belongs to, in the order the header comment argues for: our own address
   * first, the provider's thread second, and a new task when neither answers.
   */
  async function conversationFor(
    tx: Executor,
    endpoint: EndpointRow,
    message: AgentMailMessage,
    speaker: { actor: { kind: "user"; id: string } | null; label: string },
  ): Promise<{ id: string; taskId: string; created: boolean }> {
    const inboxAddress = (endpoint.botExternalId ?? "").toLowerCase();

    // 1. The address. A token on any recipient of this message names the conversation it belongs to.
    for (const recipient of recipientsOf(message)) {
      const token = tokenFor(inboxAddress, recipient)?.token;
      if (!token) continue;
      const [byToken] = await tx
        .select()
        .from(chatConversations)
        .where(and(eq(chatConversations.endpointId, endpoint.id), eq(chatConversations.routingToken, token)));
      if (byToken) {
        await tx.update(chatConversations).set({ lastActivityAt: new Date(), updatedAt: new Date() }).where(eq(chatConversations.id, byToken.id));
        return { id: byToken.id, taskId: byToken.taskId, created: false };
      }
    }

    // 2. The provider's thread, which is its reading of `In-Reply-To` and `References`.
    const [byThread] = await tx
      .select()
      .from(chatConversations)
      .where(and(eq(chatConversations.endpointId, endpoint.id), eq(chatConversations.externalConversationId, inboxAddress), eq(chatConversations.externalThreadId, message.threadId)));
    if (byThread) {
      await tx.update(chatConversations).set({ lastActivityAt: new Date(), updatedAt: new Date() }).where(eq(chatConversations.id, byThread.id));
      return { id: byThread.id, taskId: byThread.taskId, created: false };
    }

    // 3. Neither: this is a new correspondence, and it opens a task the channel's agent answers.
    const task = await deps.tasks.createWithin(
      tx,
      endpoint.companyId,
      {
        title: titleFor(message.subject),
        description: bodyFor(message),
        status: "todo",
        priority: 0,
        assignee: { kind: "agent", id: endpoint.agentId },
        projectId: null,
        parentTaskId: null,
        dueDate: null,
      },
      speaker.actor,
      // Task C2: mail that a linked person starts holds the person's own words.
      speaker.actor ? { fromPerson: true } : {},
    );
    const routingToken = newRoutingToken();
    const [row] = await tx
      .insert(chatConversations)
      .values({
        id: newId(),
        companyId: endpoint.companyId,
        endpointId: endpoint.id,
        taskId: task.id,
        // The inbox stands where Slack puts a channel: the place this conversation lives.
        externalConversationId: inboxAddress,
        externalThreadId: message.threadId,
        externalLabel: speaker.label,
        routingToken,
        isDirectMessage: false,
        state: "active",
        lastActivityAt: new Date(),
      })
      .returning();
    if (!row) throw new Error("insert into chat_conversations returned no row");
    return { id: row.id, taskId: task.id, created: true };
  }

  /**
   * One AgentMail webhook, from the raw bytes.
   *
   * Nothing above the signature check reads the body, and that is the invariant this function exists to hold: the
   * endpoint is found by a URL segment, its webhook secret is read from the vault, the bytes are checked against
   * it, and only then is anything parsed. A caller that has already parsed the body cannot use this function,
   * which is the point of taking `rawBody` as a string.
   */
  async function handleEmailRequest(input: {
    publicId: string;
    rawBody: string;
    id: string | undefined;
    timestamp: string | undefined;
    signature: string | undefined;
    now?: Date;
  }): Promise<EmailInboundOutcome> {
    const [endpoint] = await db
      .select()
      .from(chatEndpoints)
      .where(and(eq(chatEndpoints.publicId, input.publicId), eq(chatEndpoints.provider, "email")));
    /**
     * Every refusal below answers with the same body and no details. An unknown address, a channel with no
     * webhook secret and a forged signature are three different facts about this instance, and telling them apart
     * is how an attacker finds a live endpoint to aim at — so `details` stays empty and the reason goes to the
     * log instead.
     */
    if (!endpoint) {
      deps.log.warn("agentmail request refused", { publicId: input.publicId, reason: "unknown_endpoint" });
      throw new UnauthorizedError("This request was not accepted");
    }

    // `signingSecretKey` is nullable since the channel model grew a provider that has no verification material of
    // its own (Teams, verified against keys Microsoft publishes). An email channel always has one, so a null here
    // is a broken install rather than a provider difference — and either way the door treats "no key named" and
    // "no value behind the key" as one answer, because both mean nothing can be verified.
    const webhookSecret = endpoint.signingSecretKey === null ? null : await deps.secrets.readValue(endpoint.companyId, endpoint.signingSecretKey);
    if (!webhookSecret) {
      deps.log.warn("agentmail request refused", { endpointId: endpoint.id, reason: "no_webhook_secret" });
      throw new UnauthorizedError("This request was not accepted");
    }
    const verified = verifyAgentMailSignature({
      rawBody: input.rawBody,
      id: input.id,
      timestamp: input.timestamp,
      signature: input.signature,
      webhookSecret,
      ...(input.now ? { now: input.now } : {}),
    });
    if (!verified.ok) {
      // The reason is logged and never answered with: an attacker tuning a forgery learns nothing from our replies.
      deps.log.warn("agentmail request refused", { endpointId: endpoint.id, reason: verified.reason });
      throw new UnauthorizedError("This request was not accepted");
    }

    let payload: unknown;
    try {
      payload = JSON.parse(input.rawBody);
    } catch {
      throw new ValidationError("This request could not be read");
    }

    const event = readAgentMailEvent(payload);
    if (!event) return { outcome: "unsupported_event", deliveryId: null };
    const message = event.message;
    const inboxAddress = (endpoint.botExternalId ?? "").toLowerCase();
    // An event about somebody else's mailbox, signed with this endpoint's secret, is not this endpoint's mail.
    if (message.inboxId.toLowerCase() !== inboxAddress) return { outcome: "unsupported_event", deliveryId: null };

    // The notes of a linked person. The router gets them after the commit.
    const notes: NoteSource[] = [];
    const outcome = await db.transaction(async (tx) => {
      // The provider's message id, not the webhook delivery id: a retried delivery carries the same mail, and a
      // retry must not open a second task.
      const deliveryId = await openDelivery(tx, endpoint.companyId, endpoint.id, message.messageId);
      if (!deliveryId) return { outcome: "delivered" as const, deliveryId: null };
      await tx.update(chatEndpoints).set({ lastEventAt: new Date(), updatedAt: new Date() }).where(eq(chatEndpoints.id, endpoint.id));

      const refuse = async (outcome: ChatDeliveryOutcomeCode, extra: { principalId?: string } = {}): Promise<EmailInboundOutcome> => {
        await closeDelivery(tx, deliveryId, "filtered", outcome, extra);
        deps.log.info("channel refused an inbound message", { endpointId: endpoint.id, outcome });
        return { outcome, deliveryId };
      };

      // A paused channel is a closed door, and a draft one is a door that was never hung.
      if (endpoint.status !== "active") return refuse("endpoint_not_active");
      // An auto-reply, a bounce, a mailing list, or our own message echoed back. A channel does not talk to itself.
      if (looksAutomatic(message, inboxAddress)) return refuse("author_is_a_bot");

      const from = emailAddressOf(message.from);
      if (!from) return refuse("unsupported_event");

      /**
       * The sender, remembered under the address they wrote from.
       *
       * The address is a handle, not a credential: nothing below reads it as evidence of who this is. It is
       * recorded before any decision, because an operator whose own rules are refusing mail needs to see who has
       * been writing — with `allowUnlinkedPeople` off, being remembered is the whole of what a stranger achieves.
       */
      const principalId = await upsertPrincipal(tx, {
        companyId: endpoint.companyId,
        provider: "email",
        providerAccountId: endpoint.providerAccountId ?? inboxAddress,
        externalId: from,
        // A display name out of a `From` header is the sender's own choice of words, which is why it is stored
        // beside the address and never instead of it.
        profile: { displayName: emailDisplayName(message.from), handle: from, isBot: false },
      });

      const userId = await linkedUserId(tx, endpoint.companyId, endpoint.id, principalId);
      /**
       * The refusal this file is built around, and the reason email needs it more than Slack does: a Slack user
       * id is minted by a workspace, and a `From` address is typed by whoever sent the mail. With
       * `allowUnlinkedPeople` off, an unlinked sender goes no further than the principal row above.
       */
      if (!userId && !endpoint.allowUnlinkedPeople) return refuse("unlinked_person_refused", { principalId });

      /**
       * And when they are allowed in, they are still not an operator. A linked sender's words are attributed to
       * the user an operator linked them to; an unlinked sender's words have no author at all — `null` all the
       * way into `task_comments.author_kind` — so nothing that branches on "was this the operator" can ever
       * answer yes for an address anybody could have put in a header.
       */
      const actor = userId ? ({ kind: "user", id: userId } as const) : null;
      const label = emailDisplayName(message.from) ?? from;

      const conversation = await conversationFor(tx, endpoint, message, { actor, label });

      /**
       * The door's two remaining rules, applied only to mail that opens a conversation.
       *
       * `allowDirectMessages` is "written to us", `allowGroupChats` is "copied in alongside other people", and
       * both are a decision about letting a correspondence *start*. Re-deciding them on every message would mean
       * a reply-all that adds one colleague silently ends a thread an operator already accepted — the routing
       * would have survived and the door would have shut behind it, which is the worse failure.
       */
      if (conversation.created) {
        const others = recipientsOf(message).filter((recipient) => !tokenFor(inboxAddress, recipient));
        const addressedToUsAlone = others.length === 0;
        if (addressedToUsAlone && !endpoint.allowDirectMessages) return refuse("direct_messages_refused", { principalId });
        if (!addressedToUsAlone && !endpoint.allowGroupChats) return refuse("group_chats_refused", { principalId });
      }

      let comment: TaskComment | null = null;
      // A new thread's first message is already the task's description; a second comment saying it again is noise.
      if (!conversation.created) {
        comment = await deps.tasks.addCommentInTx(tx, endpoint.companyId, conversation.taskId, { body: bodyFor(message) }, actor);
      }
      if (actor) notes.push({ companyId: endpoint.companyId, sourceId: comment ? `comment:${comment.id}` : `brief:${conversation.taskId}` });

      await tx.insert(chatMessageLinks).values({
        id: newId(),
        companyId: endpoint.companyId,
        endpointId: endpoint.id,
        conversationId: conversation.id,
        deliveryId,
        commentId: comment?.id ?? null,
        providerMessageId: message.messageId,
        direction: "inbound",
      });
      await closeDelivery(tx, deliveryId, "processed", "delivered", { conversationId: conversation.id, principalId });
      return {
        outcome: "delivered" as const,
        deliveryId,
        taskId: conversation.taskId,
        ...(comment ? { commentId: comment.id } : {}),
      };
    });
    if (deps.notes) for (const note of notes) void deps.notes.route(note);
    return outcome;
  }

  // ---- Outbound ----

  /**
   * A comment on a task that is a mail thread becomes a reply in that thread.
   *
   * Called after the comment's own transaction has committed, from the one funnel every operator and agent
   * comment passes through. Never from the inbound path, which writes its comment through `addCommentInTx` — a
   * message that arrived being mailed straight back would be the channel corresponding with itself.
   *
   * Never throws. A comment that landed has landed, and a mail provider being down is not a reason to fail a
   * write that already succeeded.
   */
  async function publishComment(companyId: string, taskId: string, comment: TaskComment): Promise<void> {
    try {
      const [found] = await db
        .select({ conversation: chatConversations, endpoint: chatEndpoints })
        .from(chatConversations)
        .innerJoin(chatEndpoints, eq(chatEndpoints.id, chatConversations.endpointId))
        .where(
          and(
            eq(chatConversations.companyId, companyId),
            eq(chatConversations.taskId, taskId),
            eq(chatConversations.state, "active"),
            eq(chatEndpoints.provider, "email"),
            eq(chatEndpoints.status, "active"),
          ),
        )
        .orderBy(asc(chatConversations.createdAt));
      if (!found) return;
      const { conversation, endpoint } = found;
      const token = conversation.routingToken;
      const inboxAddress = (endpoint.botExternalId ?? "").toLowerCase();
      if (!token || !inboxAddress) return;

      /**
       * The message we are answering: the newest inbound one on this conversation.
       *
       * Replying *to a message* rather than sending to an address is what makes the provider set `In-Reply-To`
       * and `References`, so the recipient's client keeps our answer inside the thread it belongs to. The
       * recipients come from that message too, inside the provider, which is why nothing here assembles a `To`.
       */
      const [answering] = await db
        .select()
        .from(chatMessageLinks)
        .where(and(eq(chatMessageLinks.conversationId, conversation.id), eq(chatMessageLinks.direction, "inbound")))
        .orderBy(desc(chatMessageLinks.createdAt));
      if (!answering) return;

      // Nullable since a provider with no bot token joined the model; an email channel always names one, so a
      // null is a broken row and the caller's existing refusal is the right answer to both.
      const authorization = endpoint.botTokenSecretKey === null ? null : await deps.secrets.readValue(companyId, endpoint.botTokenSecretKey);
      if (!authorization) return;
      const address = routingAddress(inboxAddress, token);
      const sent = await deps.agentmail.reply({
        authorization,
        inboxId: endpoint.botExternalId!,
        replyToMessageId: answering.providerMessageId,
        // Both, deliberately: `Reply-To` is what a client uses when it has one, and `From` is the header a
        // forwarded copy reproduces. The token is in each, so either path back finds this task.
        from: address,
        replyTo: address,
        text: comment.body,
      });

      // The pair. Written after the send, with the id the provider answered, so this row is evidence not intent.
      await db.insert(chatMessageLinks).values({
        id: newId(),
        companyId,
        endpointId: endpoint.id,
        conversationId: conversation.id,
        deliveryId: null,
        commentId: comment.id,
        providerMessageId: sent.messageId,
        direction: "outbound",
      });
      await db.update(chatConversations).set({ lastActivityAt: new Date(), updatedAt: new Date() }).where(eq(chatConversations.id, conversation.id));
    } catch (err) {
      const providerCode = err instanceof AgentMailApiError ? err.providerCode : "unknown";
      deps.log.warn("could not publish a comment to its channel", { companyId, taskId, commentId: comment.id, providerCode });
      // A refused key is the one failure an operator has something to do about, so it reaches the endpoint's status.
      if (err instanceof AgentMailApiError && (err.status === 401 || err.status === 403)) {
        await db
          .update(chatEndpoints)
          .set({ status: "attention", messageCode: "token_rejected", messageParams: { provider: "email" }, updatedAt: new Date() })
          .where(and(eq(chatEndpoints.companyId, companyId), eq(chatEndpoints.provider, "email"), eq(chatEndpoints.status, "active")));
      }
    }
  }

  return {
    /**
     * Connect a mailbox, in one request.
     *
     * The order is the order that cannot leave a credential somewhere it does not belong: the key goes to the
     * vault first, then the connection that names it, then the provider is asked whether the key works at all,
     * then the webhook, whose secret is the second credential — and only once both are in the vault does a row
     * go `active` and the door open. A failure anywhere above leaves a draft, which accepts nothing inbound.
     */
    async install(companyId: string, input: ChatEmailInstall): Promise<ChatEndpoint> {
      await requireCompany(companyId);
      const agent = await findAgent(db, companyId, input.agentId);
      if (!agent) throw new NotFoundError("Agent not found", { agentId: input.agentId });
      if (agent.status === "retired") throw new ValidationError("A retired agent cannot answer a channel", { fields: [{ path: "agentId", message: "Choose an agent that is still working here" }] });
      const address = input.address.trim().toLowerCase();
      if (!splitAddress(address)) throw new ValidationError("That is not an address a mailbox can have", { fields: [{ path: "address", message: "Use a full email address" }] });
      /**
       * A sub-addressed mailbox cannot be the inbox, because the `+` suffix is how this channel names a
       * conversation. One installed on `support+sales@` would mint addresses nothing could parse back.
       */
      if (splitAddress(address)!.local.includes("+")) {
        throw new ValidationError("A mailbox for a channel cannot have a + in it", { fields: [{ path: "address", message: "Use the plain address; replies get their own suffix automatically" }] });
      }
      /**
       * One mailbox, one channel. `chat_endpoints_live_bot_uq` already refuses the second — but it would refuse it
       * at the last write of the install, after a webhook had been registered against somebody else's inbox and
       * with nothing to clean it up. Asked here, the answer costs one query and the operator gets a sentence.
       */
      const [taken] = await db
        .select({ id: chatEndpoints.id })
        .from(chatEndpoints)
        .where(and(eq(chatEndpoints.provider, "email"), eq(chatEndpoints.botExternalId, address), ne(chatEndpoints.status, "archived")));
      if (taken) throw new ConflictError("That mailbox already answers a channel", { field: "address" });

      const publicId = newPublicId();
      const keys = emailSecretKeys(publicId);
      // Straight to the vault, before anything is written that names it. Neither credential is ever a column.
      await deps.secrets.put(companyId, keys.apiKey, `Bearer ${input.apiKey}`);
      const connectionId = await provisionConnection(companyId, keys.apiKey, `AgentMail (${agent.name})`);
      const [draft] = await db
        .insert(chatEndpoints)
        .values({
          id: newId(),
          companyId,
          provider: "email",
          publicId,
          connectionId,
          agentId: input.agentId,
          status: "draft",
          botTokenSecretKey: keys.apiKey,
          signingSecretKey: keys.webhookSecret,
          // No OAuth, so no client secret and no state: there is no browser in this install to carry one.
          clientSecretKey: null,
          capabilities: EMAIL_CAPABILITIES,
          allowDirectMessages: input.allowDirectMessages,
          // Email has no mention to require. Stored false so the column means what it says.
          requireAtMention: false,
          allowGroupChats: input.allowGroupChats,
          allowUnlinkedPeople: input.allowUnlinkedPeople,
          messageCode: "install_pending",
        })
        .returning();
      if (!draft) throw new Error("insert into chat_endpoints returned no row");

      const authorization = `Bearer ${input.apiKey}`;
      let inbox: Awaited<ReturnType<AgentMailClient["ensureInbox"]>>;
      let webhook: Awaited<ReturnType<AgentMailClient["createWebhook"]>>;
      try {
        // Does the key work, and whose account is it? Asked before anything is created with it.
        const account = await deps.agentmail.inspectKey({ authorization });
        inbox = await deps.agentmail.ensureInbox({ authorization, address, displayName: agent.name });
        webhook = await deps.agentmail.createWebhook({ authorization, inboxId: inbox.inboxId, url: webhookUrl(publicId) });
        if (account.organizationId) inbox = { ...inbox, organizationId: inbox.organizationId ?? account.organizationId };
      } catch (err) {
        const providerCode = err instanceof AgentMailApiError ? err.providerCode : "unknown";
        const status = err instanceof AgentMailApiError ? err.status : 0;
        deps.log.warn("agentmail install did not finish", { companyId, endpointId: draft.id, providerCode, status });
        // The code, never the provider's sentence: its error bodies carry addresses and sometimes keys.
        throw new ConflictError("The mail provider did not accept this", { providerCode });
      }

      // The second credential, and the one every inbound request is checked against.
      await deps.secrets.put(companyId, keys.webhookSecret, webhook.secret);
      await bindApiKey(companyId, connectionId, keys.apiKey, `AgentMail (${inbox.address})`);
      const [row] = await db
        .update(chatEndpoints)
        .set({
          status: "active",
          messageCode: "listening",
          messageParams: {},
          providerAccountId: inbox.organizationId,
          providerAccountLabel: inbox.address,
          botExternalId: inbox.inboxId.toLowerCase(),
          botDisplayName: inbox.displayName ?? agent.name,
          updatedAt: new Date(),
        })
        .where(eq(chatEndpoints.id, draft.id))
        .returning();
      await deps.toolConnections.patchConnection(companyId, connectionId, { enabled: true, status: "active" });
      deps.log.info("agentmail channel connected", { companyId, endpointId: draft.id, webhookId: webhook.webhookId });
      const listed = await deps.channels.list(companyId);
      const endpoint = listed.find((candidate) => candidate.id === row!.id);
      if (!endpoint) throw new Error("the channel that was just connected is not listed");
      return endpoint;
    },

    handleEmailRequest,
    publishComment,
  };
}

/**
 * The name beside an address, if the sender wrote one.
 *
 * Returned separately from the address because it is the only field of a `From` header a sender can make say
 * anything at all — `"Chris Latimer" <attacker@example.com>` is a legal header — so it is stored for an operator
 * to read and never compared against anybody.
 */
function emailDisplayName(from: string): string | null {
  const match = /^\s*(.*?)\s*<[^<>]*>\s*$/.exec(from);
  const name = match?.[1]?.replace(/^"(.*)"$/, "$1").trim();
  return name ? name : null;
}

export type ChatEmailService = ReturnType<typeof createChatEmailService>;
