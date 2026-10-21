import { randomBytes } from "node:crypto";
import { and, asc, desc, eq, isNull, or } from "drizzle-orm";
import { chatConversations, chatDeliveries, chatEndpoints, chatExternalPrincipals, chatIdentityLinks, chatMessageLinks, newId, type Database, type Executor } from "@hindsight-os/db";
import type {
  ChatCapabilities,
  ChatConversation,
  ChatDelivery,
  ChatDeliveryOutcomeCode,
  ChatEndpoint,
  ChatEndpointPatch,
  ChatMessageCode,
  ChatSlackInstallStart,
  ChatSlackInstallStarted,
  CompanySecretBindingCreate,
  TaskComment,
} from "@hindsight-os/shared";
import { ConflictError, NotFoundError, UnauthorizedError, ValidationError } from "../errors";
import { findCompanyById } from "../repos/companies";
import { findAgent } from "../repos/agents";
import { SlackApiError, slackAuthorizationUrl, verifySlackSignature, type SlackClient } from "./slack";
import type { RequestActor } from "../auth/current-actor";
import type { TaskService } from "./tasks";
import type { ToolConnectionsService } from "./tool-connections";

/**
 * Channels: a person in Slack, and the agent that answers them.
 *
 * The order of this file is the order a request travels. Install first, because a channel does not exist until a
 * workspace has handed over a bot token. Then the inbound door, which is the only code in this product reached by
 * an unauthenticated request from the open internet, and which therefore reads top to bottom as a sequence of
 * refusals. Then outbound, which is the easy half.
 *
 * What is *not* here, and deliberately: publications (an outbound queue with retries), actions (buttons and
 * modals), endpoint resources (per-channel enablement), leases and the agent-facing routes. This slice carries
 * the six tables a conversation needs and nothing that would make it look finished before it is.
 */

/** Slack's capabilities, stated once. Threads and DMs are the two that make a conversation possible. */
const SLACK_CAPABILITIES: ChatCapabilities = { threads: true, directMessages: true, messageEdits: false, reactions: false, files: false };

/**
 * A channel's own three vault keys, derived from its public id so a company can install two Slack apps without
 * the second overwriting the first's credentials. The public id is lower-case alphanumeric by construction,
 * which is what makes the uppercased form a legal `SecretKey`.
 */
export const slackSecretKeys = (publicId: string) => ({
  botToken: `SLACK_BOT_TOKEN_${publicId.toUpperCase()}`,
  signingSecret: `SLACK_SIGNING_SECRET_${publicId.toUpperCase()}`,
  clientSecret: `SLACK_CLIENT_SECRET_${publicId.toUpperCase()}`,
});

/** 13 bytes of base32-ish lower-case: short enough to read off a URL, long enough that nobody guesses one. */
const newPublicId = (): string => randomBytes(13).toString("hex");
const newState = (): string => randomBytes(32).toString("base64url");

export interface ChatChannelsServiceDeps {
  db: Database;
  log: { info(message: string, fields?: Record<string, unknown>): void; warn(message: string, fields?: Record<string, unknown>): void };
  /**
   * Only the methods this needs. A channel stores three credentials and reads two of them back at call time; it
   * has no business anywhere else in the vault.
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
  slack: SlackClient;
  /** Where Slack sends the operator's browser back, and the base of every inbound URL. */
  publicUrl: string;
}

type EndpointRow = typeof chatEndpoints.$inferSelect;

/** Slack's `message` event, as much of it as this adapter reads. Every field is the provider's claim. */
interface SlackMessageEvent {
  type?: string;
  subtype?: string;
  channel?: string;
  channel_type?: string;
  user?: string;
  bot_id?: string;
  text?: string;
  ts?: string;
  thread_ts?: string;
}

interface SlackEventEnvelope {
  type?: string;
  challenge?: string;
  team_id?: string;
  event_id?: string;
  event?: SlackMessageEvent;
}

/** What the door decided, and what it did. Returned to the route so nothing in here writes a status code. */
export type InboundOutcome =
  | { kind: "challenge"; challenge: string }
  | { kind: "acknowledged"; outcome: ChatDeliveryOutcomeCode; deliveryId: string | null; taskId?: string | undefined; commentId?: string | undefined };

export function createChatChannelsService(deps: ChatChannelsServiceDeps) {
  const { db } = deps;

  const slackCallbackUri = (): string => new URL("/api/v1/chat/slack/callback", deps.publicUrl).toString();

  async function requireCompany(companyId: string): Promise<void> {
    if (!(await findCompanyById(db, companyId))) throw new NotFoundError("Company not found", { companyId });
  }

  const toEndpoint = (row: EndpointRow, agentName: string): ChatEndpoint => ({
    id: row.id,
    provider: "slack",
    publicId: row.publicId,
    status: row.status as ChatEndpoint["status"],
    agentId: row.agentId,
    agentName,
    connectionId: row.connectionId,
    providerAccountId: row.providerAccountId,
    providerAccountLabel: row.providerAccountLabel,
    botExternalId: row.botExternalId,
    botDisplayName: row.botDisplayName,
    botTokenSecretKey: row.botTokenSecretKey,
    signingSecretKey: row.signingSecretKey,
    capabilities: row.capabilities,
    allowDirectMessages: row.allowDirectMessages,
    requireAtMention: row.requireAtMention,
    allowGroupChats: row.allowGroupChats,
    allowUnlinkedPeople: row.allowUnlinkedPeople,
    concurrencyPolicy: row.concurrencyPolicy as ChatEndpoint["concurrencyPolicy"],
    messageCode: row.messageCode as ChatMessageCode,
    messageParams: row.messageParams,
    lastEventAt: row.lastEventAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  });

  /** The agent's name is on the listing because "which agent speaks here" is the question the page answers. */
  async function withAgentName(rows: EndpointRow[]): Promise<ChatEndpoint[]> {
    const out: ChatEndpoint[] = [];
    for (const row of rows) {
      const agent = await findAgent(db, row.companyId, row.agentId);
      out.push(toEndpoint(row, agent?.name ?? ""));
    }
    return out;
  }

  const findEndpoint = async (companyId: string, id: string): Promise<EndpointRow | undefined> =>
    (await db.select().from(chatEndpoints).where(and(eq(chatEndpoints.companyId, companyId), eq(chatEndpoints.id, id))))[0];

  /**
   * Make the channel a tool connection, so its bot token is held the way every other credential in this product is.
   *
   * The token is *named* here (`credentialKeys`) and bound further down, in `completeSlackInstall`: a binding is a
   * claim that a vault key exists, and at install-start time this one does not — the workspace has not handed the
   * token over yet. `config` carries the address and nothing else, because it is read back by every page that lists
   * connections, so a credential in it would be a credential on a screen.
   */
  async function provisionConnection(companyId: string, publicId: string, label: string): Promise<string> {
    const keys = slackSecretKeys(publicId);
    const applications = await deps.toolConnections.listApplications(companyId);
    const application = applications.find((candidate) => candidate.key === "slack") ?? (await deps.toolConnections.createApplication(companyId, { key: "slack", name: "Slack", description: "", type: "mcp_http", status: "active" }));
    const connection = await deps.toolConnections.createConnection(companyId, {
      applicationId: application.id,
      name: label,
      description: "",
      transport: "rest_api",
      authKind: "api_key",
      credentialPolicy: "shared",
      config: { url: "https://slack.com/api" },
      credentialKeys: [keys.botToken],
      stdioTemplateKey: null,
    });
    return connection.id;
  }

  /** The token, named on the connection it opens. Called once the workspace has actually handed one over. */
  async function bindBotToken(companyId: string, connectionId: string, key: string, label: string): Promise<void> {
    const bound = await deps.secrets.bindings(companyId, { targetType: "tool_connection", targetId: connectionId });
    if (bound.some((binding) => binding.configPath === "headers.Authorization")) return;
    await deps.secrets.bind(companyId, { key, scope: "company", targetType: "tool_connection", targetId: connectionId, configPath: "headers.Authorization", versionSelector: "latest", required: true, label }, null);
  }

  // ---- The inbound door ----

  /**
   * Did this message name the bot?
   *
   * Slack writes a mention as `<@U123>`, which is why this looks for the id and not the display name: a display
   * name is something any member of the workspace can set to any string, so matching on it would let anybody
   * satisfy `requireAtMention` by renaming themselves.
   */
  const mentionsBot = (text: string, botExternalId: string | null): boolean => (botExternalId ? text.includes(`<@${botExternalId}>`) : false);

  /** The one-line title a new task gets. Content, not copy: it is the person's own words, trimmed to fit. */
  const titleFor = (text: string): string => {
    const firstLine = text.replace(/<@[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    return (firstLine.length > 120 ? `${firstLine.slice(0, 117)}…` : firstLine) || "A message from Slack";
  };

  /**
   * The speaker, remembered.
   *
   * Upsert rather than insert, because the same person says many things and because two events arriving at once
   * would otherwise race on the unique index. Everything written here came out of a payload; the row is a record
   * of a claim, not a statement that the claim is true.
   */
  async function upsertPrincipal(tx: Executor, companyId: string, teamId: string, userId: string, profile: { displayName: string | null; handle: string | null; isBot: boolean }): Promise<string> {
    const now = new Date();
    const [row] = await tx
      .insert(chatExternalPrincipals)
      .values({ id: newId(), companyId, provider: "slack", providerAccountId: teamId, externalId: userId, kind: profile.isBot ? "bot" : "user", displayName: profile.displayName, handle: profile.handle, isBot: profile.isBot, lastSeenAt: now, updatedAt: now })
      .onConflictDoUpdate({
        target: [chatExternalPrincipals.companyId, chatExternalPrincipals.provider, chatExternalPrincipals.providerAccountId, chatExternalPrincipals.externalId],
        set: { displayName: profile.displayName, handle: profile.handle, isBot: profile.isBot, lastSeenAt: now, updatedAt: now },
      })
      .returning();
    if (!row) throw new Error("upsert into chat_external_principals returned no row");
    return row.id;
  }

  /**
   * Is this person anybody here?
   *
   * `linked` and nothing else. A `pending` link is a link somebody proposed and nobody confirmed, and a `revoked`
   * one keeps its user id so the history reads — treating either as linked would make a revocation cosmetic.
   */
  async function linkedUserId(tx: Executor, companyId: string, endpointId: string, principalId: string): Promise<string | null> {
    const [link] = await tx
      .select()
      .from(chatIdentityLinks)
      .where(and(eq(chatIdentityLinks.companyId, companyId), eq(chatIdentityLinks.endpointId, endpointId), eq(chatIdentityLinks.principalId, principalId), eq(chatIdentityLinks.status, "linked")));
    return link?.userId ?? null;
  }

  /** The delivery row, written before any decision is acted on, so a replay of this event finds it already here. */
  async function openDelivery(tx: Executor, companyId: string, endpointId: string, providerEventId: string): Promise<string | null> {
    const [row] = await tx.insert(chatDeliveries).values({ id: newId(), companyId, endpointId, providerEventId, state: "received" }).onConflictDoNothing({ target: [chatDeliveries.endpointId, chatDeliveries.providerEventId] }).returning();
    return row?.id ?? null;
  }

  async function closeDelivery(tx: Executor, deliveryId: string, state: "filtered" | "processed" | "failed", outcome: ChatDeliveryOutcomeCode, extra: { conversationId?: string; principalId?: string } = {}): Promise<void> {
    await tx
      .update(chatDeliveries)
      .set({ state, outcomeCode: outcome, processedAt: new Date(), updatedAt: new Date(), ...(extra.conversationId ? { conversationId: extra.conversationId } : {}), ...(extra.principalId ? { principalId: extra.principalId } : {}) })
      .where(eq(chatDeliveries.id, deliveryId));
  }

  /**
   * The thread this message belongs to, and the task it is.
   *
   * A thread that has not been seen before opens a task assigned to the endpoint's agent. That is the whole of
   * "a message in Slack can become work", and it is why the agent is a column on the endpoint rather than a
   * routing decision made per message: a door answers with one voice.
   */
  async function conversationFor(
    tx: Executor,
    endpoint: EndpointRow,
    event: SlackMessageEvent,
    speaker: { actor: { kind: "user"; id: string } | null; label: string },
  ): Promise<{ id: string; taskId: string; created: boolean }> {
    const conversationId = event.channel ?? "";
    // Slack calls the parent of a thread by its own ts, so `thread_ts ?? ts` keys every reply to the message that started it.
    const threadId = event.thread_ts ?? event.ts ?? "";
    const [existing] = await tx
      .select()
      .from(chatConversations)
      .where(and(eq(chatConversations.endpointId, endpoint.id), eq(chatConversations.externalConversationId, conversationId), eq(chatConversations.externalThreadId, threadId)));
    if (existing) {
      await tx.update(chatConversations).set({ lastActivityAt: new Date(), updatedAt: new Date() }).where(eq(chatConversations.id, existing.id));
      return { id: existing.id, taskId: existing.taskId, created: false };
    }
    const task = await deps.tasks.createWithin(
      tx,
      endpoint.companyId,
      {
        title: titleFor(event.text ?? ""),
        description: event.text ?? "",
        status: "todo",
        priority: 0,
        assignee: { kind: "agent", id: endpoint.agentId },
        projectId: null,
        parentTaskId: null,
        goalId: null,
        dueDate: null,
      },
      speaker.actor,
    );
    const [row] = await tx
      .insert(chatConversations)
      .values({
        id: newId(),
        companyId: endpoint.companyId,
        endpointId: endpoint.id,
        taskId: task.id,
        externalConversationId: conversationId,
        externalThreadId: threadId,
        externalLabel: speaker.label,
        isDirectMessage: event.channel_type === "im",
        state: "active",
        lastActivityAt: new Date(),
      })
      .returning();
    if (!row) throw new Error("insert into chat_conversations returned no row");
    return { id: row.id, taskId: task.id, created: true };
  }

  /**
   * One Slack request, from the raw bytes.
   *
   * Nothing above the signature check reads the body, and that is the invariant this function exists to hold: the
   * endpoint is found by a URL segment, its signing secret is read from the vault, the bytes are checked against
   * it, and only then is anything parsed. A caller that has already parsed the body cannot use this function,
   * which is the point of taking `rawBody` as a string.
   */
  async function handleSlackRequest(input: { publicId: string; rawBody: string; signature: string | undefined; timestamp: string | undefined; now?: Date }): Promise<InboundOutcome> {
    const [endpoint] = await db.select().from(chatEndpoints).where(eq(chatEndpoints.publicId, input.publicId));
    /**
     * Every refusal below answers with the same body and no details. An unknown address, a channel with no signing
     * secret and a forged signature are three different facts about this instance, and telling them apart is how an
     * attacker finds a live endpoint to aim at — so `details` stays empty and the reason goes to the log instead.
     */
    if (!endpoint) {
      deps.log.warn("slack request refused", { publicId: input.publicId, reason: "unknown_endpoint" });
      throw new UnauthorizedError("This request was not accepted");
    }

    const signingSecret = await deps.secrets.readValue(endpoint.companyId, endpoint.signingSecretKey);
    if (!signingSecret) {
      deps.log.warn("slack request refused", { endpointId: endpoint.id, reason: "no_signing_secret" });
      throw new UnauthorizedError("This request was not accepted");
    }
    const verified = verifySlackSignature({ rawBody: input.rawBody, signature: input.signature, timestamp: input.timestamp, signingSecret, ...(input.now ? { now: input.now } : {}) });
    if (!verified.ok) {
      // The reason is logged and never answered with: an attacker tuning a forgery learns nothing from our replies.
      deps.log.warn("slack request refused", { endpointId: endpoint.id, reason: verified.reason });
      throw new UnauthorizedError("This request was not accepted");
    }

    let envelope: SlackEventEnvelope;
    try {
      envelope = JSON.parse(input.rawBody) as SlackEventEnvelope;
    } catch {
      throw new ValidationError("This request could not be read");
    }

    // Slack proves it owns the URL by asking us to echo a nonce. It is signed like everything else, so it is checked above.
    if (envelope.type === "url_verification") {
      if (typeof envelope.challenge !== "string") throw new ValidationError("This request could not be read");
      return { kind: "challenge", challenge: envelope.challenge };
    }

    const event = envelope.event;
    const eventId = envelope.event_id;
    if (envelope.type !== "event_callback" || !event || event.type !== "message" || !eventId || !event.ts || !event.channel) {
      return { kind: "acknowledged", outcome: "unsupported_event", deliveryId: null };
    }

    return db.transaction(async (tx) => {
      const deliveryId = await openDelivery(tx, endpoint.companyId, endpoint.id, eventId);
      // Already seen. Slack retries an event it got no answer for, and a retry must not open a second task.
      if (!deliveryId) return { kind: "acknowledged" as const, outcome: "delivered" as const, deliveryId: null };
      await tx.update(chatEndpoints).set({ lastEventAt: new Date(), updatedAt: new Date() }).where(eq(chatEndpoints.id, endpoint.id));

      const refuse = async (outcome: ChatDeliveryOutcomeCode, extra: { principalId?: string } = {}): Promise<InboundOutcome> => {
        await closeDelivery(tx, deliveryId, "filtered", outcome, extra);
        deps.log.info("channel refused an inbound message", { endpointId: endpoint.id, outcome });
        return { kind: "acknowledged", outcome, deliveryId };
      };

      // A paused channel is a closed door, and a draft one is a door that was never hung.
      if (endpoint.status !== "active") return refuse("endpoint_not_active");
      // A bot's message, including our own echo. Without this a channel answers itself forever.
      if (event.bot_id || !event.user || event.subtype) return refuse("author_is_a_bot");

      const isDirectMessage = event.channel_type === "im";
      if (isDirectMessage && !endpoint.allowDirectMessages) return refuse("direct_messages_refused");
      if (!isDirectMessage && !endpoint.allowGroupChats) return refuse("group_chats_refused");

      const text = event.text ?? "";
      // In a channel, `requireAtMention` is what stops a bot reading every conversation it happens to sit in. A DM
      // is already addressed to it, so the rule does not apply there and pretending otherwise would be theatre.
      if (!isDirectMessage && endpoint.requireAtMention && !mentionsBot(text, endpoint.botExternalId)) return refuse("at_mention_required");

      // Who is speaking. The profile is fetched through Slack where we can, and a failure is not a refusal: the
      // principal is still recorded, under the id Slack gave, which is the part that matters for the link.
      let profile = { displayName: null as string | null, handle: null as string | null, isBot: false };
      const authorization = await deps.secrets.readValue(endpoint.companyId, endpoint.botTokenSecretKey);
      if (authorization) {
        try {
          profile = await deps.slack.describeUser({ authorization, userId: event.user });
        } catch (err) {
          deps.log.warn("could not describe a slack speaker", { endpointId: endpoint.id, slackCode: err instanceof SlackApiError ? err.slackCode : "unknown" });
        }
      }
      const principalId = await upsertPrincipal(tx, endpoint.companyId, envelope.team_id ?? endpoint.providerAccountId ?? "", event.user, profile);
      if (profile.isBot) return refuse("author_is_a_bot", { principalId });

      const userId = await linkedUserId(tx, endpoint.companyId, endpoint.id, principalId);
      /**
       * The refusal this whole file is built around. An unlinked person is not an operator and not a user of this
       * company; with `allowUnlinkedPeople` off, they are not an author either, and the message goes no further.
       */
      if (!userId && !endpoint.allowUnlinkedPeople) return refuse("unlinked_person_refused", { principalId });

      /**
       * And when they are allowed in, they are still not an operator. A linked person comments as the user they
       * are linked to; an unlinked one comments as nobody — `null` all the way into `task_comments.author_kind` —
       * so nothing downstream that branches on "was this the operator" can ever answer yes for a stranger.
       */
      const actor = userId ? ({ kind: "user", id: userId } as const) : null;
      const label = profile.displayName ?? profile.handle ?? event.user;
      const conversation = await conversationFor(tx, endpoint, event, { actor, label });

      let comment: TaskComment | null = null;
      // A new thread's first message is already the task's description; a second comment saying it again is noise.
      if (!conversation.created) {
        comment = await deps.tasks.addCommentInTx(tx, endpoint.companyId, conversation.taskId, { body: text }, actor);
      }

      await tx.insert(chatMessageLinks).values({
        id: newId(),
        companyId: endpoint.companyId,
        endpointId: endpoint.id,
        conversationId: conversation.id,
        deliveryId,
        commentId: comment?.id ?? null,
        providerMessageId: event.ts ?? "",
        direction: "inbound",
      });
      await closeDelivery(tx, deliveryId, "processed", "delivered", { conversationId: conversation.id, principalId });
      return {
        kind: "acknowledged" as const,
        outcome: "delivered" as const,
        deliveryId,
        taskId: conversation.taskId,
        ...(comment ? { commentId: comment.id } : {}),
      };
    });
  }

  // ---- Outbound ----

  /**
   * A comment on a task that is a conversation goes to the thread.
   *
   * Called after the comment's own transaction has committed, from the one funnel every operator and agent comment
   * passes through. Never from the inbound path: that writes its comment inside its own transaction and through
   * `addCommentInTx`, which does not call this — otherwise a message from Slack would be posted straight back to
   * Slack, and the channel would hold a conversation with itself.
   *
   * Never throws. A comment that landed has landed, and Slack being down is not a reason to fail the write that
   * already succeeded; the delivery it would have become is the retry queue this slice does not yet have.
   */
  async function publishComment(companyId: string, taskId: string, comment: TaskComment): Promise<void> {
    try {
      const [conversation] = await db
        .select()
        .from(chatConversations)
        .where(and(eq(chatConversations.companyId, companyId), eq(chatConversations.taskId, taskId), eq(chatConversations.state, "active")))
        .orderBy(asc(chatConversations.createdAt));
      if (!conversation) return;
      const [endpoint] = await db.select().from(chatEndpoints).where(eq(chatEndpoints.id, conversation.endpointId));
      if (!endpoint || endpoint.status !== "active") return;
      const authorization = await deps.secrets.readValue(companyId, endpoint.botTokenSecretKey);
      if (!authorization) return;
      const posted = await deps.slack.postMessage({
        authorization,
        channel: conversation.externalConversationId,
        text: comment.body,
        ...(conversation.externalThreadId ? { threadTs: conversation.externalThreadId } : {}),
      });
      // The pair. Written after the post, with the id Slack answered, so this row is evidence rather than intent.
      await db.insert(chatMessageLinks).values({
        id: newId(),
        companyId,
        endpointId: endpoint.id,
        conversationId: conversation.id,
        deliveryId: null,
        commentId: comment.id,
        providerMessageId: posted.ts,
        direction: "outbound",
      });
      await db.update(chatConversations).set({ lastActivityAt: new Date(), updatedAt: new Date() }).where(eq(chatConversations.id, conversation.id));
    } catch (err) {
      const slackCode = err instanceof SlackApiError ? err.slackCode : "unknown";
      deps.log.warn("could not publish a comment to its channel", { companyId, taskId, commentId: comment.id, slackCode });
      // A refused token is the one failure an operator has something to do about, so it reaches the endpoint's status.
      if (slackCode === "invalid_auth" || slackCode === "token_revoked" || slackCode === "account_inactive") {
        await db
          .update(chatEndpoints)
          .set({ status: "attention", messageCode: "token_rejected", messageParams: { provider: "slack" }, updatedAt: new Date() })
          .where(and(eq(chatEndpoints.companyId, companyId), eq(chatEndpoints.status, "active")));
      }
    }
  }

  return {
    async list(companyId: string): Promise<ChatEndpoint[]> {
      await requireCompany(companyId);
      // Drafts are installs in flight and archives are history; neither is a channel anybody can use.
      const rows = await db
        .select()
        .from(chatEndpoints)
        .where(and(eq(chatEndpoints.companyId, companyId), or(eq(chatEndpoints.status, "active"), eq(chatEndpoints.status, "paused"), eq(chatEndpoints.status, "attention"))))
        .orderBy(asc(chatEndpoints.createdAt));
      return withAgentName(rows);
    },

    /**
     * Begin a Slack install.
     *
     * The endpoint row is written now, as a draft, because the three credentials have somewhere to be and the
     * state Slack carries through the browser has to be findable when it comes back. A draft accepts nothing
     * inbound, so a half-finished install is a row and not a door.
     */
    async startSlackInstall(companyId: string, input: ChatSlackInstallStart, installedBy: RequestActor | null): Promise<ChatSlackInstallStarted> {
      await requireCompany(companyId);
      const agent = await findAgent(db, companyId, input.agentId);
      if (!agent) throw new NotFoundError("Agent not found", { agentId: input.agentId });
      if (agent.status === "retired") throw new ValidationError("A retired agent cannot answer a channel", { fields: [{ path: "agentId", message: "Choose an agent that is still working here" }] });

      const publicId = newPublicId();
      const keys = slackSecretKeys(publicId);
      // Straight to the vault, before anything is written that names them. None of the three is ever a column.
      await deps.secrets.put(companyId, keys.clientSecret, input.clientSecret);
      await deps.secrets.put(companyId, keys.signingSecret, input.signingSecret);
      const connectionId = await provisionConnection(companyId, publicId, `Slack (${agent.name})`);
      const state = newState();
      await db.insert(chatEndpoints).values({
        id: newId(),
        companyId,
        provider: "slack",
        publicId,
        connectionId,
        agentId: input.agentId,
        status: "draft",
        botTokenSecretKey: keys.botToken,
        signingSecretKey: keys.signingSecret,
        clientSecretKey: keys.clientSecret,
        providerClientId: input.clientId,
        // Who to link once Slack says who authorized the app.
        installedByUserId: installedBy?.kind === "user" ? installedBy.id : null,
        oauthState: state,
        capabilities: SLACK_CAPABILITIES,
        allowDirectMessages: input.allowDirectMessages,
        requireAtMention: input.requireAtMention,
        allowGroupChats: input.allowGroupChats,
        allowUnlinkedPeople: input.allowUnlinkedPeople,
        messageCode: "install_pending",
      });
      const [row] = await db.select().from(chatEndpoints).where(eq(chatEndpoints.publicId, publicId));
      deps.log.info("slack install started", { companyId, endpointId: row?.id, agentId: input.agentId });
      return { endpointId: row!.id, authorizationUrl: slackAuthorizationUrl({ clientId: input.clientId, state, redirectUri: slackCallbackUri() }) };
    },

    /**
     * Finish one. Found by state alone, which is why the state is unique and is the only thing about the row that
     * travels through a browser: a code without the matching state belongs to somebody else's install attempt.
     */
    async completeSlackInstall(state: string, code: string): Promise<{ endpointId: string; teamName: string }> {
      const [endpoint] = await db.select().from(chatEndpoints).where(and(eq(chatEndpoints.oauthState, state), eq(chatEndpoints.status, "draft")));
      if (!endpoint) throw new NotFoundError("No install is waiting for this", {});
      const clientSecret = await deps.secrets.readValue(endpoint.companyId, endpoint.clientSecretKey);
      if (!clientSecret || !endpoint.providerClientId) throw new ConflictError("This install is missing what it needs to finish", { endpointId: endpoint.id });
      const installation = await deps.slack.completeInstall({ clientId: endpoint.providerClientId, clientSecret, code, redirectUri: slackCallbackUri() });
      // The whole header value, not the bare token: the connection opens its session with `Authorization` and
      // nothing else, so what is bound has to be what goes on the wire.
      await deps.secrets.put(endpoint.companyId, endpoint.botTokenSecretKey, `Bearer ${installation.botToken}`);
      await bindBotToken(endpoint.companyId, endpoint.connectionId, endpoint.botTokenSecretKey, `Slack (${installation.teamName})`);
      await db
        .update(chatEndpoints)
        .set({
          status: "active",
          messageCode: "listening",
          messageParams: {},
          providerAccountId: installation.teamId,
          providerAccountLabel: installation.teamName,
          botExternalId: installation.botUserId,
          botDisplayName: installation.teamName,
          // The state is spent. Clearing it closes the window in which a replayed callback could find this row.
          oauthState: null,
          updatedAt: new Date(),
        })
        .where(eq(chatEndpoints.id, endpoint.id));
      await deps.toolConnections.patchConnection(endpoint.companyId, endpoint.connectionId, { enabled: true, status: "active" });
      /**
       * Link whoever just finished the install.
       *
       * Decided with Chris on 2026-10-21 after the channel shipped unusable: `allowUnlinkedPeople` is off by
       * default, nothing links a person except an operator calling an API by hand, and there is no UI for it — so
       * the operator who installed the channel was a stranger to it and their first message was silently refused.
       *
       * This is the narrowest fix that makes it work, and deliberately not the general one: it links exactly one
       * person, on evidence this product actually has — Slack says who authorized the app, and that person held
       * enough authority in the workspace to add it. Nobody else in the channel is linked by this, the default
       * stays closed, and an operator still has to decide about everyone else. The holistic pass is recorded in
       * `docs/superpowers/research/2026-10-21-who-may-do-what.md`.
       */
      if (installation.authedUserId && endpoint.installedByUserId) {
        await db.transaction(async (tx) => {
          const profile = { displayName: null, handle: null, isBot: false };
          const principalId = await upsertPrincipal(tx, endpoint.companyId, installation.teamId, installation.authedUserId!, profile);
          const now = new Date();
          await tx
            .insert(chatIdentityLinks)
            .values({ id: newId(), companyId: endpoint.companyId, endpointId: endpoint.id, principalId, userId: endpoint.installedByUserId, status: "linked", confirmedAt: now, updatedAt: now })
            .onConflictDoUpdate({
              target: [chatIdentityLinks.endpointId, chatIdentityLinks.principalId],
              set: { userId: endpoint.installedByUserId, status: "linked", confirmedAt: now, revokedAt: null, updatedAt: now },
            });
        });
        deps.log.info("linked the installer to their slack account", { companyId: endpoint.companyId, endpointId: endpoint.id });
      }
      deps.log.info("slack install completed", { companyId: endpoint.companyId, endpointId: endpoint.id, teamId: installation.teamId });
      return { endpointId: endpoint.id, teamName: installation.teamName };
    },

    /** The door, changed after the fact. Nothing here can carry a credential, and nothing here reads one. */
    async patch(companyId: string, id: string, input: ChatEndpointPatch): Promise<ChatEndpoint> {
      await requireCompany(companyId);
      const existing = await findEndpoint(companyId, id);
      if (!existing) throw new NotFoundError("Channel not found", { endpointId: id });
      if (input.agentId) {
        const agent = await findAgent(db, companyId, input.agentId);
        if (!agent) throw new NotFoundError("Agent not found", { agentId: input.agentId });
      }
      const status = input.status ?? existing.status;
      const messageCode: ChatMessageCode = status === "active" ? "listening" : status === "paused" ? "paused" : status === "archived" ? "archived" : (existing.messageCode as ChatMessageCode);
      const [row] = await db
        .update(chatEndpoints)
        .set({
          ...(input.agentId ? { agentId: input.agentId } : {}),
          ...(input.status ? { status: input.status, messageCode, messageParams: {} } : {}),
          ...(input.allowDirectMessages === undefined ? {} : { allowDirectMessages: input.allowDirectMessages }),
          ...(input.requireAtMention === undefined ? {} : { requireAtMention: input.requireAtMention }),
          ...(input.allowGroupChats === undefined ? {} : { allowGroupChats: input.allowGroupChats }),
          ...(input.allowUnlinkedPeople === undefined ? {} : { allowUnlinkedPeople: input.allowUnlinkedPeople }),
          ...(input.concurrencyPolicy ? { concurrencyPolicy: input.concurrencyPolicy } : {}),
          updatedAt: new Date(),
        })
        .where(and(eq(chatEndpoints.companyId, companyId), eq(chatEndpoints.id, id)))
        .returning();
      const agent = await findAgent(db, companyId, row!.agentId);
      return toEndpoint(row!, agent?.name ?? "");
    },

    /** The conversations a channel is holding, newest first. */
    async conversations(companyId: string, endpointId: string): Promise<ChatConversation[]> {
      await requireCompany(companyId);
      const rows = await db
        .select()
        .from(chatConversations)
        .where(and(eq(chatConversations.companyId, companyId), eq(chatConversations.endpointId, endpointId)))
        .orderBy(desc(chatConversations.createdAt));
      return rows.map((row) => ({
        id: row.id,
        endpointId: row.endpointId,
        taskId: row.taskId,
        externalConversationId: row.externalConversationId,
        externalThreadId: row.externalThreadId,
        externalLabel: row.externalLabel,
        isDirectMessage: row.isDirectMessage,
        state: row.state as ChatConversation["state"],
        lastActivityAt: row.lastActivityAt?.toISOString() ?? null,
        createdAt: row.createdAt.toISOString(),
      }));
    },

    /** What came in and what the rules decided about it. The refusals are the reason this list exists. */
    async deliveries(companyId: string, endpointId: string): Promise<ChatDelivery[]> {
      await requireCompany(companyId);
      const rows = await db
        .select()
        .from(chatDeliveries)
        .where(and(eq(chatDeliveries.companyId, companyId), eq(chatDeliveries.endpointId, endpointId)))
        .orderBy(desc(chatDeliveries.receivedAt))
        .limit(100);
      return rows.map((row) => ({
        id: row.id,
        endpointId: row.endpointId,
        conversationId: row.conversationId,
        principalId: row.principalId,
        providerEventId: row.providerEventId,
        state: row.state as ChatDelivery["state"],
        outcomeCode: (row.outcomeCode as ChatDelivery["outcomeCode"]) ?? null,
        receivedAt: row.receivedAt.toISOString(),
        processedAt: row.processedAt?.toISOString() ?? null,
      }));
    },

    /**
     * Link an external person to a user of this company, or propose the link.
     *
     * The only way a principal ever gains a name here. An operator does this; nothing in the inbound path can,
     * which is what keeps `allowUnlinkedPeople` meaningful — a stranger who could link themselves would be a
     * stranger who could turn the rule off.
     */
    async linkIdentity(companyId: string, endpointId: string, input: { principalId: string; userId: string }): Promise<void> {
      await requireCompany(companyId);
      const endpoint = await findEndpoint(companyId, endpointId);
      if (!endpoint) throw new NotFoundError("Channel not found", { endpointId });
      const now = new Date();
      await db
        .insert(chatIdentityLinks)
        .values({ id: newId(), companyId, endpointId, principalId: input.principalId, userId: input.userId, status: "linked", confirmedAt: now, updatedAt: now })
        .onConflictDoUpdate({
          target: [chatIdentityLinks.endpointId, chatIdentityLinks.principalId],
          set: { userId: input.userId, status: "linked", confirmedAt: now, revokedAt: null, updatedAt: now },
        });
    },

    /** Unlinked principals an operator has not decided about yet. The queue the link above empties. */
    async unlinkedPrincipals(companyId: string, endpointId: string): Promise<Array<{ id: string; externalId: string; displayName: string | null; handle: string | null }>> {
      await requireCompany(companyId);
      const rows = await db
        .select({ id: chatExternalPrincipals.id, externalId: chatExternalPrincipals.externalId, displayName: chatExternalPrincipals.displayName, handle: chatExternalPrincipals.handle })
        .from(chatExternalPrincipals)
        .leftJoin(chatIdentityLinks, and(eq(chatIdentityLinks.principalId, chatExternalPrincipals.id), eq(chatIdentityLinks.endpointId, endpointId), eq(chatIdentityLinks.status, "linked")))
        .where(and(eq(chatExternalPrincipals.companyId, companyId), eq(chatExternalPrincipals.isBot, false), isNull(chatIdentityLinks.id)))
        .orderBy(desc(chatExternalPrincipals.lastSeenAt));
      return rows;
    },

    handleSlackRequest,
    publishComment,
  };
}

export type ChatChannelsService = ReturnType<typeof createChatChannelsService>;
