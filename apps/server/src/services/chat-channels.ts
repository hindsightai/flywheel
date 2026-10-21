import { createHash, randomBytes } from "node:crypto";
import { and, asc, desc, eq, isNull, or } from "drizzle-orm";
import { chatConversations, chatDeliveries, chatEndpoints, chatExternalPrincipals, chatIdentityLinks, chatMessageLinks, newId, type Database, type Executor } from "@hindsight-os/db";
import type {
  ChatCapabilities,
  ChatConversation,
  ChatDelivery,
  ChatDeliveryOutcomeCode,
  ChatEndpoint,
  ChatEndpointPatch,
  ChatGithubInstallStart,
  ChatGithubInstallStarted,
  ChatGithubRepositoryList,
  ChatMessageCode,
  ChatProvider,
  ChatSlackInstallStart,
  ChatSlackInstallStarted,
  CompanySecretBindingCreate,
  TaskComment,
} from "@hindsight-os/shared";
import { ConflictError, NotFoundError, UnauthorizedError, ValidationError } from "../errors";
import { findCompanyById } from "../repos/companies";
import { findAgent } from "../repos/agents";
import { SlackApiError, slackAuthorizationUrl, verifySlackSignature, type SlackClient } from "./slack";
import {
  GithubApiError,
  githubAppManifest,
  githubAppRegistrationUrl,
  githubBotLogin,
  githubCredentialRejected,
  githubInstallUrl,
  verifyGithubSignature,
  type GithubAppIdentity,
  type GithubClient,
} from "./github";
import type { RequestActor } from "../auth/current-actor";
import type { TaskService } from "./tasks";
import type { ToolConnectionsService } from "./tool-connections";

/**
 * Channels: a person where they already are, and the agent that answers them.
 *
 * Two providers now, and they are one door with different furniture. Slack's conversation is a thread and its
 * people are workspace members; GitHub's is a pull request and its people are logins. Everything that decides
 * *who may make this company's agents work* is shared between them, which is the whole reason GitHub is another
 * provider on this model and not a second system beside it.
 *
 * The order of this file is the order a request travels. Install first, because a channel does not exist until a
 * provider has handed over a credential. Then the inbound door, which is the only code in this product reached by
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
 * GitHub's. A review thread is a thread; there is nothing resembling a direct message, and this slice neither
 * edits a comment it has written nor reacts to one, so three of the five are false and say so.
 */
const GITHUB_CAPABILITIES: ChatCapabilities = { threads: true, directMessages: false, messageEdits: false, reactions: false, files: false };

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

/**
 * And GitHub's three, the same way. The private key stands where Slack's bot token stands — it is the credential
 * the channel opens with — and the webhook secret stands where the signing secret does.
 */
export const githubSecretKeys = (publicId: string) => ({
  privateKey: `GITHUB_APP_PRIVATE_KEY_${publicId.toUpperCase()}`,
  webhookSecret: `GITHUB_WEBHOOK_SECRET_${publicId.toUpperCase()}`,
  clientSecret: `GITHUB_CLIENT_SECRET_${publicId.toUpperCase()}`,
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
  github: GithubClient;
  /** Where a provider sends the operator's browser back, and the base of every inbound URL. */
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

/**
 * GitHub's `pull_request_review_comment` body, as much of it as this adapter reads. Every field is GitHub's
 * claim about what somebody wrote, which is why `sender` and `comment.user` are read separately: the first is
 * who made the request, the second is who the comment is attributed to, and a bot can be either.
 */
interface GithubReviewCommentEvent {
  action?: string;
  installation?: { id?: number };
  repository?: { full_name?: string; name?: string; owner?: { login?: string } };
  pull_request?: { number?: number; title?: string; html_url?: string };
  comment?: {
    id?: number;
    body?: string;
    path?: string;
    html_url?: string;
    in_reply_to_id?: number;
    user?: { login?: string; id?: number; type?: string };
  };
  sender?: { login?: string; id?: number; type?: string };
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
    provider: row.provider as ChatProvider,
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
    appPrivateKeySecretKey: row.appPrivateKeySecretKey,
    providerAppId: row.providerAppId,
    repositorySelection: row.repositorySelection as ChatEndpoint["repositorySelection"],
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
  async function provisionConnection(input: { companyId: string; provider: ChatProvider; credentialKey: string; label: string }): Promise<string> {
    const { companyId, provider } = input;
    const catalogue = provider === "slack" ? { name: "Slack", url: "https://slack.com/api" } : { name: "GitHub", url: "https://api.github.com" };
    const applications = await deps.toolConnections.listApplications(companyId);
    const application =
      applications.find((candidate) => candidate.key === provider) ??
      (await deps.toolConnections.createApplication(companyId, { key: provider, name: catalogue.name, description: "", type: "mcp_http", status: "active" }));
    const connection = await deps.toolConnections.createConnection(companyId, {
      applicationId: application.id,
      name: input.label,
      description: "",
      transport: "rest_api",
      authKind: "api_key",
      credentialPolicy: "shared",
      config: { url: catalogue.url },
      credentialKeys: [input.credentialKey],
      stdioTemplateKey: null,
    });
    return connection.id;
  }

  /**
   * The credential, named on the connection it opens. Called once the provider has actually handed one over.
   *
   * The config path differs because the credentials differ in kind, not in how they are held: Slack's bot token
   * *is* an `Authorization` header, and GitHub's private key is not a header at all — it is the key an assertion
   * is signed with. Both are bound to the channel's own tool connection, which is where every other credential
   * in this product lives, and neither is ever a column.
   */
  async function bindChannelCredential(input: { companyId: string; connectionId: string; key: string; configPath: string; label: string }): Promise<void> {
    const bound = await deps.secrets.bindings(input.companyId, { targetType: "tool_connection", targetId: input.connectionId });
    if (bound.some((binding) => binding.configPath === input.configPath)) return;
    await deps.secrets.bind(
      input.companyId,
      { key: input.key, scope: "company", targetType: "tool_connection", targetId: input.connectionId, configPath: input.configPath, versionSelector: "latest", required: true, label: input.label },
      null,
    );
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

  /**
   * And on GitHub, where there is no id form at all.
   *
   * GitHub writes a mention as the login itself, so this matches the App's own bot login — `name[bot]` — and the
   * bare slug people actually type. A login is not something another account can take: GitHub owns that
   * namespace, which is what makes matching on a name safe here and unsafe on Slack. Case-insensitive because
   * GitHub logins are, and bounded on the right so `@review-bot-two` does not satisfy `@review-bot`.
   */
  const mentionsGithubBot = (text: string, botLogin: string | null): boolean => {
    if (!botLogin) return false;
    const slug = botLogin.endsWith("[bot]") ? botLogin.slice(0, -"[bot]".length) : botLogin;
    return new RegExp(`@${slug.replace(/[.*+?^${}()|[\]\\-]/g, "\\$&")}(\\[bot\\])?(?![\\w-])`, "i").test(text);
  };

  /**
   * The one-line title a new task gets. Content, not copy: it is the person's own words, trimmed to fit.
   *
   * The fallback is the caller's because what stands in for words nobody wrote differs by provider — on GitHub
   * the pull request has a title of its own, which is better than any sentence this file could compose.
   */
  const titleFor = (text: string, fallback: string): string => {
    const firstLine = text.replace(/<@[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    return (firstLine.length > 120 ? `${firstLine.slice(0, 117)}…` : firstLine) || fallback;
  };

  /**
   * The speaker, remembered.
   *
   * Upsert rather than insert, because the same person says many things and because two events arriving at once
   * would otherwise race on the unique index. Everything written here came out of a payload; the row is a record
   * of a claim, not a statement that the claim is true.
   */
  async function upsertPrincipal(
    tx: Executor,
    where: { companyId: string; provider: ChatProvider; providerAccountId: string; externalId: string },
    profile: { displayName: string | null; handle: string | null; isBot: boolean },
  ): Promise<string> {
    const { companyId, provider } = where;
    const now = new Date();
    const [row] = await tx
      .insert(chatExternalPrincipals)
      .values({
        id: newId(),
        companyId,
        provider,
        providerAccountId: where.providerAccountId,
        externalId: where.externalId,
        kind: profile.isBot ? "bot" : "user",
        displayName: profile.displayName,
        handle: profile.handle,
        isBot: profile.isBot,
        lastSeenAt: now,
        updatedAt: now,
      })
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
   * The conversation this message belongs to, and the task it is.
   *
   * One shared function for both providers, because "where does this belong" is the same question in each: a pair
   * of external ids that is either already a task here or becomes one. Slack's pair is a channel and a thread;
   * GitHub's is a repository and a pull request number. A pair that has not been seen before opens a task
   * assigned to the endpoint's agent — which is why the agent is a column on the endpoint rather than a routing
   * decision made per message: a door answers with one voice.
   */
  async function conversationFor(
    tx: Executor,
    endpoint: EndpointRow,
    where: { conversationId: string; threadId: string; isDirectMessage: boolean; title: string; description: string; providerUrl: string | null },
    speaker: { actor: { kind: "user"; id: string } | null; label: string },
  ): Promise<{ id: string; taskId: string; created: boolean }> {
    const [existing] = await tx
      .select()
      .from(chatConversations)
      .where(and(eq(chatConversations.endpointId, endpoint.id), eq(chatConversations.externalConversationId, where.conversationId), eq(chatConversations.externalThreadId, where.threadId)));
    if (existing) {
      await tx.update(chatConversations).set({ lastActivityAt: new Date(), updatedAt: new Date() }).where(eq(chatConversations.id, existing.id));
      return { id: existing.id, taskId: existing.taskId, created: false };
    }
    const task = await deps.tasks.createWithin(
      tx,
      endpoint.companyId,
      {
        title: where.title,
        description: where.description,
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
        externalConversationId: where.conversationId,
        externalThreadId: where.threadId,
        externalLabel: speaker.label,
        providerUrl: where.providerUrl,
        isDirectMessage: where.isDirectMessage,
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
      const authorization = endpoint.botTokenSecretKey ? await deps.secrets.readValue(endpoint.companyId, endpoint.botTokenSecretKey) : null;
      if (authorization) {
        try {
          profile = await deps.slack.describeUser({ authorization, userId: event.user });
        } catch (err) {
          deps.log.warn("could not describe a slack speaker", { endpointId: endpoint.id, slackCode: err instanceof SlackApiError ? err.slackCode : "unknown" });
        }
      }
      const principalId = await upsertPrincipal(
        tx,
        { companyId: endpoint.companyId, provider: "slack", providerAccountId: envelope.team_id ?? endpoint.providerAccountId ?? "", externalId: event.user },
        profile,
      );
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
      const conversation = await conversationFor(
        tx,
        endpoint,
        {
          conversationId: event.channel ?? "",
          // Slack calls the parent of a thread by its own ts, so `thread_ts ?? ts` keys every reply to the message that started it.
          threadId: event.thread_ts ?? event.ts ?? "",
          isDirectMessage,
          title: titleFor(text, "A message from Slack"),
          description: text,
          providerUrl: null,
        },
        { actor, label },
      );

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

  /** The App's own identity, assembled from the row and the vault. Null means this channel cannot call GitHub. */
  async function githubAppFor(endpoint: EndpointRow): Promise<GithubAppIdentity | null> {
    if (!endpoint.providerAppId || !endpoint.appPrivateKeySecretKey) return null;
    const privateKey = await deps.secrets.readValue(endpoint.companyId, endpoint.appPrivateKeySecretKey);
    return privateKey ? { appId: endpoint.providerAppId, privateKey } : null;
  }

  const githubWebhookUrl = (publicId: string): string => new URL(`/api/v1/chat/github/events/${publicId}`, deps.publicUrl).toString();
  const githubRedirectUri = (): string => new URL("/api/v1/chat/github/registered", deps.publicUrl).toString();
  const githubSetupUri = (publicId: string): string => new URL(`/api/v1/chat/github/installed/${publicId}`, deps.publicUrl).toString();

  /**
   * One GitHub request, from the raw bytes.
   *
   * The same invariant as the Slack door above, and it is the reason both take `rawBody` as a string: the
   * endpoint is found by a URL segment, its webhook secret is read from the vault, the bytes are checked against
   * it, and only then is anything parsed. A caller that has already parsed the body cannot use this function.
   *
   * One difference from Slack, and it is GitHub's: the signature covers the body alone, with no timestamp in it,
   * so there is no replay window to enforce here. What stops a replay is `X-GitHub-Delivery` and the unique index
   * on `chat_deliveries` — the same guard that stops GitHub's own retries opening a second task.
   */
  async function handleGithubRequest(input: { publicId: string; rawBody: string; signature: string | undefined; event: string | undefined; deliveryId: string | undefined }): Promise<InboundOutcome> {
    const [endpoint] = await db.select().from(chatEndpoints).where(eq(chatEndpoints.publicId, input.publicId));
    /**
     * Every refusal below answers with the same body and no details, for the reason the Slack door does: an
     * unknown address, a channel with no webhook secret and a forged signature are three different facts about
     * this instance, and telling them apart is how an attacker finds a live endpoint to aim at.
     */
    if (!endpoint || endpoint.provider !== "github") {
      deps.log.warn("github request refused", { publicId: input.publicId, reason: "unknown_endpoint" });
      throw new UnauthorizedError("This request was not accepted");
    }
    const webhookSecret = await deps.secrets.readValue(endpoint.companyId, endpoint.signingSecretKey);
    if (!webhookSecret) {
      deps.log.warn("github request refused", { endpointId: endpoint.id, reason: "no_webhook_secret" });
      throw new UnauthorizedError("This request was not accepted");
    }
    const verified = verifyGithubSignature({ rawBody: input.rawBody, signature: input.signature, webhookSecret });
    if (!verified.ok) {
      // The reason is logged and never answered with: an attacker tuning a forgery learns nothing from our replies.
      deps.log.warn("github request refused", { endpointId: endpoint.id, reason: verified.reason });
      throw new UnauthorizedError("This request was not accepted");
    }

    let payload: GithubReviewCommentEvent;
    try {
      payload = JSON.parse(input.rawBody) as GithubReviewCommentEvent;
    } catch {
      throw new ValidationError("This request could not be read");
    }

    /**
     * GitHub delivers its own lifecycle events — an install, a change of repositories, the registration ping —
     * whether or not the App subscribed to them, so "not a review comment" is the ordinary case and not an error.
     */
    const comment = payload.comment;
    const repoFullName = payload.repository?.full_name;
    const pullNumber = payload.pull_request?.number;
    if (input.event !== "pull_request_review_comment" || payload.action !== "created" || !comment?.id || !repoFullName || !pullNumber || comment.user?.id === undefined) {
      return { kind: "acknowledged", outcome: "unsupported_event", deliveryId: null };
    }

    // GitHub's own delivery id, which survives its retries and an operator's redelivery alike. A digest of the
    // bytes when it sends none, so the replay guard below has a key either way.
    const providerEventId = input.deliveryId ?? `sha256:${createHash("sha256").update(input.rawBody, "utf8").digest("hex")}`;
    const installationId = payload.installation?.id === undefined ? null : String(payload.installation.id);

    return db.transaction(async (tx) => {
      const deliveryId = await openDelivery(tx, endpoint.companyId, endpoint.id, providerEventId);
      // Already seen. GitHub retries an event it got no answer for, and a retry must not open a second task.
      if (!deliveryId) return { kind: "acknowledged" as const, outcome: "delivered" as const, deliveryId: null };
      await tx.update(chatEndpoints).set({ lastEventAt: new Date(), updatedAt: new Date() }).where(eq(chatEndpoints.id, endpoint.id));

      const refuse = async (outcome: ChatDeliveryOutcomeCode, extra: { principalId?: string } = {}): Promise<InboundOutcome> => {
        await closeDelivery(tx, deliveryId, "filtered", outcome, extra);
        deps.log.info("channel refused an inbound message", { endpointId: endpoint.id, outcome });
        return { kind: "acknowledged", outcome, deliveryId };
      };

      /**
       * Somebody else's installation.
       *
       * A GitHub App has one webhook URL for every account it is installed on, so an install elsewhere delivers
       * here. Those events are not this channel's work and are refused before the author or the rules are
       * considered — a pull request in a repository this company does not have a channel on must not be able to
       * open a task in it, whatever its review comments say.
       */
      if (endpoint.providerAccountId && installationId !== endpoint.providerAccountId) return refuse("foreign_installation");
      // A paused channel is a closed door, and a draft one is a door that was never hung.
      if (endpoint.status !== "active") return refuse("endpoint_not_active");

      /**
       * A bot's comment, including our own. Three tests because GitHub gives three chances to be wrong: the
       * sender of the request, the author of the comment, and the App's own bot login — which is checked by name
       * because GitHub owns the login namespace, so no other account can take ours.
       */
      const authorLogin = comment.user?.login ?? "";
      if (payload.sender?.type === "Bot" || comment.user?.type === "Bot" || (endpoint.botExternalId && authorLogin.toLowerCase() === endpoint.botExternalId.toLowerCase())) {
        return refuse("author_is_a_bot");
      }

      // A pull request is a conversation several people are in, which is the rule this maps onto. GitHub has
      // nothing resembling a direct message, so `allowDirectMessages` decides nothing here and is not consulted.
      if (!endpoint.allowGroupChats) return refuse("group_chats_refused");

      const body = comment.body ?? "";
      // What stops an agent joining a review conversation between two people who were not talking to it.
      if (endpoint.requireAtMention && !mentionsGithubBot(body, endpoint.botExternalId)) return refuse("at_mention_required");

      /**
       * Who is speaking. A GitHub login is an external principal exactly as a Slack user is, and it is keyed by
       * the numeric account id rather than the login: a login can be changed by the person who holds it, and a
       * link that followed a renameable name would silently follow it onto somebody else's account.
       */
      const principalId = await upsertPrincipal(
        tx,
        { companyId: endpoint.companyId, provider: "github", providerAccountId: installationId ?? endpoint.providerAccountId ?? "", externalId: String(comment.user!.id) },
        { displayName: null, handle: authorLogin || null, isBot: false },
      );

      const userId = await linkedUserId(tx, endpoint.companyId, endpoint.id, principalId);
      /** The same refusal the Slack door is built around, and the same rule: an unlinked person may knock. */
      if (!userId && !endpoint.allowUnlinkedPeople) return refuse("unlinked_person_refused", { principalId });

      /**
       * And when they are allowed in, they are still not an operator. A linked person comments as the user they
       * are linked to; an unlinked one comments as nobody — `null` all the way into `task_comments.author_kind`.
       */
      const actor = userId ? ({ kind: "user", id: userId } as const) : null;
      /**
       * The pull request is the conversation, so every review comment on it lands on one task. Keyed by the
       * repository's full name lower-cased — GitHub's casing is not stable between payloads — and the number.
       */
      const pullRequestUrl = payload.pull_request?.html_url ?? null;
      const conversation = await conversationFor(
        tx,
        endpoint,
        {
          conversationId: repoFullName.toLowerCase(),
          threadId: String(pullNumber),
          isDirectMessage: false,
          // Content, not copy: the reviewer's own words, and the pull request's own title when they wrote none.
          title: titleFor(body, payload.pull_request?.title || `${repoFullName.toLowerCase()}#${pullNumber}`),
          description: pullRequestUrl ? `${body}\n\n${pullRequestUrl}` : body,
          providerUrl: pullRequestUrl,
        },
        { actor, label: authorLogin },
      );

      let taskComment: TaskComment | null = null;
      // The first comment on a new conversation is already the task's description; saying it twice is noise.
      if (!conversation.created) {
        taskComment = await deps.tasks.addCommentInTx(tx, endpoint.companyId, conversation.taskId, { body }, actor);
      }

      await tx.insert(chatMessageLinks).values({
        id: newId(),
        companyId: endpoint.companyId,
        endpointId: endpoint.id,
        conversationId: conversation.id,
        deliveryId,
        commentId: taskComment?.id ?? null,
        providerMessageId: String(comment.id),
        direction: "inbound",
      });
      await closeDelivery(tx, deliveryId, "processed", "delivered", { conversationId: conversation.id, principalId });
      return {
        kind: "acknowledged" as const,
        outcome: "delivered" as const,
        deliveryId,
        taskId: conversation.taskId,
        ...(taskComment ? { commentId: taskComment.id } : {}),
      };
    });
  }

  // ---- Outbound ----

  /** The endpoint, marked for an operator's attention. Scoped to the one channel whose credential was refused. */
  async function markForAttention(endpointId: string, provider: ChatProvider): Promise<void> {
    await db
      .update(chatEndpoints)
      .set({ status: "attention", messageCode: "token_rejected", messageParams: { provider }, updatedAt: new Date() })
      .where(and(eq(chatEndpoints.id, endpointId), eq(chatEndpoints.status, "active")));
  }

  /**
   * An agent's comment, back on the pull request as a review comment.
   *
   * It is a reply inside the thread of the last review comment that arrived, which is the whole reason the
   * inbound path records a message link for every comment it reads: without that row there is no thread to reply
   * into, and the only alternative would be opening a new review comment — which needs a commit sha, a file path
   * and a line, three chances to write a remark onto the wrong line of somebody's diff.
   *
   * Never throws, for the reason the Slack half does not: a comment that landed has landed, and GitHub being
   * down is not a reason to fail a write that already succeeded.
   */
  async function publishToGithub(endpoint: EndpointRow, conversation: typeof chatConversations.$inferSelect, comment: TaskComment): Promise<void> {
    const companyId = endpoint.companyId;
    try {
      const app = await githubAppFor(endpoint);
      if (!app || !endpoint.providerAccountId) return;
      const [owner, repo] = conversation.externalConversationId.split("/");
      const pullNumber = Number(conversation.externalThreadId);
      if (!owner || !repo || !Number.isSafeInteger(pullNumber)) return;
      const [latest] = await db
        .select()
        .from(chatMessageLinks)
        .where(and(eq(chatMessageLinks.conversationId, conversation.id), eq(chatMessageLinks.direction, "inbound")))
        .orderBy(desc(chatMessageLinks.createdAt))
        .limit(1);
      // Nothing was ever said to us here, so there is no review thread to say anything in.
      if (!latest) return;
      const posted = await deps.github.replyToReviewComment({ app, installationId: endpoint.providerAccountId, owner, repo, pullNumber, commentId: latest.providerMessageId, body: comment.body });
      // The pair. Written after the reply, with the id GitHub answered, so this row is evidence rather than intent.
      await db.insert(chatMessageLinks).values({
        id: newId(),
        companyId,
        endpointId: endpoint.id,
        conversationId: conversation.id,
        deliveryId: null,
        commentId: comment.id,
        providerMessageId: posted.commentId,
        direction: "outbound",
      });
      await db.update(chatConversations).set({ lastActivityAt: new Date(), updatedAt: new Date() }).where(eq(chatConversations.id, conversation.id));
    } catch (err) {
      const githubCode = err instanceof GithubApiError ? err.githubCode : "unknown";
      deps.log.warn("could not publish a comment to its channel", { companyId, taskId: conversation.taskId, commentId: comment.id, githubCode });
      // A rejected key or a removed App is the one failure an operator has something to do about.
      if (githubCredentialRejected(err)) await markForAttention(endpoint.id, "github");
    }
  }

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
      if (endpoint.provider === "github") return await publishToGithub(endpoint, conversation, comment);
      if (!endpoint.botTokenSecretKey) return;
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
        const [conversation] = await db
          .select({ endpointId: chatConversations.endpointId })
          .from(chatConversations)
          .where(and(eq(chatConversations.companyId, companyId), eq(chatConversations.taskId, taskId), eq(chatConversations.state, "active")))
          .orderBy(asc(chatConversations.createdAt));
        if (conversation) await markForAttention(conversation.endpointId, "slack");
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
      const connectionId = await provisionConnection({ companyId, provider: "slack", credentialKey: keys.botToken, label: `Slack (${agent.name})` });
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
      if (!clientSecret || !endpoint.providerClientId || !endpoint.botTokenSecretKey) throw new ConflictError("This install is missing what it needs to finish", { endpointId: endpoint.id });
      const botTokenSecretKey = endpoint.botTokenSecretKey;
      const installation = await deps.slack.completeInstall({ clientId: endpoint.providerClientId, clientSecret, code, redirectUri: slackCallbackUri() });
      // The whole header value, not the bare token: the connection opens its session with `Authorization` and
      // nothing else, so what is bound has to be what goes on the wire.
      await deps.secrets.put(endpoint.companyId, botTokenSecretKey, `Bearer ${installation.botToken}`);
      await bindChannelCredential({
        companyId: endpoint.companyId,
        connectionId: endpoint.connectionId,
        key: botTokenSecretKey,
        configPath: "headers.Authorization",
        label: `Slack (${installation.teamName})`,
      });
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
          const principalId = await upsertPrincipal(
            tx,
            { companyId: endpoint.companyId, provider: "slack", providerAccountId: installation.teamId, externalId: installation.authedUserId! },
            profile,
          );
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

    /**
     * Begin a GitHub install.
     *
     * Three hops, not Slack's two, because GitHub will create the App for us rather than asking an operator to
     * copy three fields out of a settings page: this one writes the draft, the next hands GitHub a description
     * of the App and takes back its credentials, and the last puts the App on an account.
     *
     * No credential is in the request body at all, so unlike Slack's there is nothing to put in the vault here —
     * only the three keys that will name what GitHub hands over at the next hop.
     */
    async startGithubInstall(companyId: string, input: ChatGithubInstallStart, installedBy: RequestActor | null): Promise<ChatGithubInstallStarted> {
      await requireCompany(companyId);
      const agent = await findAgent(db, companyId, input.agentId);
      if (!agent) throw new NotFoundError("Agent not found", { agentId: input.agentId });
      if (agent.status === "retired") throw new ValidationError("A retired agent cannot answer a channel", { fields: [{ path: "agentId", message: "Choose an agent that is still working here" }] });

      const publicId = newPublicId();
      const keys = githubSecretKeys(publicId);
      const connectionId = await provisionConnection({ companyId, provider: "github", credentialKey: keys.privateKey, label: `GitHub (${agent.name})` });
      const state = newState();
      await db.insert(chatEndpoints).values({
        id: newId(),
        companyId,
        provider: "github",
        publicId,
        connectionId,
        agentId: input.agentId,
        status: "draft",
        // GitHub has no bot token; the private key is the credential and it has a column that says so.
        botTokenSecretKey: null,
        signingSecretKey: keys.webhookSecret,
        clientSecretKey: keys.clientSecret,
        appPrivateKeySecretKey: keys.privateKey,
        /**
         * The account the App is being created under, remembered so the form page can aim at the right one. It
         * is overwritten with the account the App was actually installed on once GitHub says what that was.
         */
        providerAccountLabel: input.organization ?? null,
        // Who to link once GitHub says the App went onto their own account.
        installedByUserId: installedBy?.kind === "user" ? installedBy.id : null,
        oauthState: state,
        capabilities: GITHUB_CAPABILITIES,
        allowDirectMessages: input.allowDirectMessages,
        requireAtMention: input.requireAtMention,
        allowGroupChats: input.allowGroupChats,
        allowUnlinkedPeople: input.allowUnlinkedPeople,
        messageCode: "install_pending",
        messageParams: { name: input.appName },
      });
      const [row] = await db.select().from(chatEndpoints).where(eq(chatEndpoints.publicId, publicId));
      deps.log.info("github install started", { companyId, endpointId: row?.id, agentId: input.agentId });
      return { endpointId: row!.id, registrationUrl: new URL(`/api/v1/chat/github/register/${state}`, deps.publicUrl).toString() };
    },

    /**
     * The description of the App, and where to submit it.
     *
     * GitHub's app-creation screen takes a manifest in a form field, so there is no link an operator can follow —
     * a page of ours submits the form on their behalf. Only the state travels through the browser, and the
     * manifest is built here from the row it finds, so nothing a caller supplies reaches GitHub.
     */
    async githubRegistration(state: string): Promise<{ action: string; manifest: string }> {
      const [endpoint] = await db.select().from(chatEndpoints).where(and(eq(chatEndpoints.oauthState, state), eq(chatEndpoints.status, "draft")));
      if (!endpoint || endpoint.provider !== "github") throw new NotFoundError("No install is waiting for this", {});
      const name = endpoint.messageParams["name"];
      const manifest = githubAppManifest({
        name: typeof name === "string" ? name : endpoint.publicId,
        publicUrl: deps.publicUrl,
        webhookUrl: githubWebhookUrl(endpoint.publicId),
        redirectUrl: githubRedirectUri(),
        setupUrl: githubSetupUri(endpoint.publicId),
      });
      return { action: githubAppRegistrationUrl({ state, organization: endpoint.providerAccountLabel ?? undefined }), manifest: JSON.stringify(manifest) };
    },

    /**
     * Turn the code GitHub came back with into an App, and put its credentials in the vault.
     *
     * The state is spent *before* the exchange, not after, and that order is the point: the code is single-use
     * and the exchange creates an App on somebody's GitHub account, so a replayed callback that got as far as
     * calling GitHub a second time would create a second App nobody asked for and nothing here would own. If the
     * exchange then fails, the install is finished — the operator starts a new one, which is a draft row and a
     * wasted name, and never a stray App.
     */
    async completeGithubRegistration(state: string, code: string): Promise<{ endpointId: string; installUrl: string }> {
      const [claimed] = await db
        .update(chatEndpoints)
        .set({ oauthState: null, updatedAt: new Date() })
        .where(and(eq(chatEndpoints.oauthState, state), eq(chatEndpoints.status, "draft")))
        .returning();
      if (!claimed || claimed.provider !== "github") throw new NotFoundError("No install is waiting for this", {});
      const registration = await deps.github.convertAppManifest({ code });
      /**
       * Straight to the vault, before anything is written that names them. This is the one moment GitHub will
       * ever tell us these three — there is no call that reads a private key back — so nothing goes between.
       */
      await deps.secrets.put(claimed.companyId, claimed.appPrivateKeySecretKey!, registration.privateKey);
      await deps.secrets.put(claimed.companyId, claimed.signingSecretKey, registration.webhookSecret);
      await deps.secrets.put(claimed.companyId, claimed.clientSecretKey, registration.clientSecret);
      await bindChannelCredential({
        companyId: claimed.companyId,
        connectionId: claimed.connectionId,
        key: claimed.appPrivateKeySecretKey!,
        // Not a header: this key signs an assertion that is traded for the token a header carries.
        configPath: "credentials.appPrivateKey",
        label: `GitHub (${registration.slug})`,
      });
      await db
        .update(chatEndpoints)
        .set({
          providerAppId: registration.appId,
          providerClientId: registration.clientId,
          // The login GitHub writes our comments under, and the name a mention has to match.
          botExternalId: githubBotLogin(registration.slug),
          botDisplayName: registration.slug,
          updatedAt: new Date(),
        })
        .where(eq(chatEndpoints.id, claimed.id));
      deps.log.info("github app registered", { companyId: claimed.companyId, endpointId: claimed.id, appId: registration.appId });
      return { endpointId: claimed.id, installUrl: githubInstallUrl(registration.slug) };
    },

    /**
     * Finish the install, by asking GitHub what happened rather than believing the browser.
     *
     * GitHub sends the browser to the App's setup URL with an installation id in the query string, on a request
     * nobody signed — so it is ignored, and the installation is read back as the App itself. The setup URL names
     * the channel because it has to: GitHub bakes that URL into the App at creation and round-trips nothing to
     * it, so one URL per channel is the only way it can say which channel it belongs to.
     *
     * Reachable again later, because `setup_on_update` is on: an operator who adds a repository comes back
     * through here, and what changes is the repository selection, not the credential.
     */
    async completeGithubInstall(publicId: string): Promise<{ endpointId: string; accountLabel: string }> {
      const [endpoint] = await db.select().from(chatEndpoints).where(eq(chatEndpoints.publicId, publicId));
      if (!endpoint || endpoint.provider !== "github") throw new NotFoundError("No install is waiting for this", {});
      if (endpoint.status === "archived") throw new ConflictError("This channel has been archived", { endpointId: endpoint.id });
      const app = await githubAppFor(endpoint);
      if (!app) throw new ConflictError("This install is missing what it needs to finish", { endpointId: endpoint.id });

      const installations = await deps.github.listInstallations({ app });
      /**
       * Exactly one. A private App installed on one account has one live installation, and an answer of none is
       * an install that has not happened yet (or is waiting on an organization owner's approval) rather than a
       * failure. More than one is an App somebody installed twice, and picking one of them would quietly bind
       * this channel to whichever GitHub listed first.
       */
      if (installations.length !== 1) {
        deps.log.warn("github install did not settle on one installation", { endpointId: endpoint.id, count: installations.length });
        throw new ConflictError("This install is not finished", { endpointId: endpoint.id });
      }
      const installation = installations[0]!;
      await db
        .update(chatEndpoints)
        .set({
          status: "active",
          messageCode: "listening",
          messageParams: {},
          providerAccountId: installation.installationId,
          providerAccountLabel: installation.accountLogin,
          repositorySelection: installation.repositorySelection,
          updatedAt: new Date(),
        })
        .where(eq(chatEndpoints.id, endpoint.id));
      await deps.toolConnections.patchConnection(endpoint.companyId, endpoint.connectionId, { enabled: true, status: "active" });

      /**
       * Link whoever installed it, on the only evidence GitHub gives that is worth acting on.
       *
       * Slack names the person who authorized the app in the answer to its own token exchange, and this product
       * links them (see `completeSlackInstall`). GitHub has no equivalent. Its browser return names nobody; its
       * App-authenticated read of an installation names the *account* the App went onto; and the one payload that
       * does name a person — the `installation` webhook's sender — is a claim arriving at an unauthenticated
       * door, which this product never turns into an identity.
       *
       * So the link is made in exactly one case, and it is the case where the account *is* a person: an App
       * installed on somebody's own GitHub account. An organization install links nobody, the default stays
       * closed, and an operator links the people they recognise from the principals list.
       */
      if (installation.installerExternalId && endpoint.installedByUserId) {
        await db.transaction(async (tx) => {
          const principalId = await upsertPrincipal(
            tx,
            { companyId: endpoint.companyId, provider: "github", providerAccountId: installation.installationId, externalId: installation.installerExternalId! },
            { displayName: null, handle: installation.installerLogin, isBot: false },
          );
          const now = new Date();
          await tx
            .insert(chatIdentityLinks)
            .values({ id: newId(), companyId: endpoint.companyId, endpointId: endpoint.id, principalId, userId: endpoint.installedByUserId, status: "linked", confirmedAt: now, updatedAt: now })
            .onConflictDoUpdate({
              target: [chatIdentityLinks.endpointId, chatIdentityLinks.principalId],
              set: { userId: endpoint.installedByUserId, status: "linked", confirmedAt: now, revokedAt: null, updatedAt: now },
            });
        });
        deps.log.info("linked the installer to their github account", { companyId: endpoint.companyId, endpointId: endpoint.id });
      }
      deps.log.info("github install completed", { companyId: endpoint.companyId, endpointId: endpoint.id, installationId: installation.installationId });
      return { endpointId: endpoint.id, accountLabel: installation.accountLogin };
    },

    /**
     * The repositories this channel's installation reaches, read live.
     *
     * Not stored, and that is deliberate: which repositories an installation covers is GitHub's record, changed
     * on GitHub's own screen, and a copy here would be a second answer that goes stale — and one an operator
     * might act on. With a selection of `all` it is not even a fixed set: it grows as repositories are created.
     */
    async githubRepositories(companyId: string, endpointId: string): Promise<ChatGithubRepositoryList> {
      await requireCompany(companyId);
      const endpoint = await findEndpoint(companyId, endpointId);
      if (!endpoint || endpoint.provider !== "github") throw new NotFoundError("Channel not found", { endpointId });
      const app = await githubAppFor(endpoint);
      if (!app || !endpoint.providerAccountId) return { selection: null, items: [] };
      try {
        return await deps.github.listRepositories({ app, installationId: endpoint.providerAccountId });
      } catch (err) {
        const githubCode = err instanceof GithubApiError ? err.githubCode : "unknown";
        deps.log.warn("could not list a channel's repositories", { companyId, endpointId, githubCode });
        if (githubCredentialRejected(err)) await markForAttention(endpoint.id, "github");
        throw new ConflictError("GitHub could not be reached for this channel", { endpointId });
      }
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
    handleGithubRequest,
    publishComment,
  };
}

export type ChatChannelsService = ReturnType<typeof createChatChannelsService>;
