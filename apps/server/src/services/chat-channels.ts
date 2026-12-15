import { randomBytes } from "node:crypto";
import { and, asc, desc, eq, inArray, isNull, or } from "drizzle-orm";
import { chatConversations, chatDeliveries, chatEndpoints, chatExternalPrincipals, chatIdentityLinks, chatMessageLinks, newId, type Database, type Executor } from "@hindsight-os/db";
import type {
  ChatCapabilities,
  ChatConversation,
  ChatDelivery,
  ChatDeliveryOutcomeCode,
  ChatDiscordInstallStart,
  ChatDiscordInstallStarted,
  ChatEndpoint,
  ChatEndpointPatch,
  ChatMessageCode,
  ChatProvider,
  ChatSlackInstallStart,
  ChatSlackInstallStarted,
  ChatTeamsInstallStart,
  ChatTelegramInstallStart,
  CompanySecretBindingCreate,
  TaskComment,
} from "@hindsight-os/shared";
import { ConflictError, NotFoundError, UnauthorizedError, ValidationError } from "../errors";
import { findCompanyById } from "../repos/companies";
import { findAgent } from "../repos/agents";
import { SlackApiError, slackAuthorizationUrl, verifySlackSignature, type SlackClient } from "./slack";
import { routeSlackInboxReply, type SlackInboxCommands } from "./slack-inbox-inbound";
import { closeDelivery, linkedUserId, openDelivery, upsertPrincipal } from "./chat-inbound";
import { DiscordApiError, discordAuthorizationUrl, verifyDiscordSignature, type DiscordClient } from "./discord";
import { TelegramApiError, TELEGRAM_ALLOWED_UPDATES, newTelegramWebhookSecret, verifyTelegramSecret, type TelegramClient } from "./telegram";
import { TeamsApiError, createTeamsKeyStore, verifyTeamsToken, type TeamsClient, type TeamsKeyStore } from "./teams";
import type { RequestActor } from "../auth/current-actor";
import type { NoteRouter } from "./feedback-router";
import type { TaskService } from "./tasks";
import type { ToolConnectionsService } from "./tool-connections";

/**
 * Channels: a person in Slack, Discord, Telegram or Microsoft Teams, and the agent that answers them.
 *
 * The order of this file is the order a request travels. Install first, because a channel does not exist until a
 * workspace has handed over a credential. Then the inbound door, which is the only code in this product reached by
 * an unauthenticated request from the open internet, and which therefore reads top to bottom as a sequence of
 * refusals. Then outbound, which is the easy half.
 *
 * **One door, four adapters, and that is the shape on purpose.** The four providers differ in exactly two places:
 * how a request proves it came from them, and how to read a message out of the payload they send. Everything that
 * actually decides anything — is this channel open, is this a bot, is a direct message allowed, was the bot named,
 * is this person anybody here — is written once, below, and runs identically for all four. The alternative was
 * four copies of the refusal ladder, which is four chances for the one rule that matters to be subtly different in
 * the place nobody looks.
 *
 * What is *not* here, and deliberately: publications (an outbound queue with retries), actions (buttons, cards and
 * modals), slash commands, files, voice, endpoint resources (per-channel enablement), leases and the agent-facing
 * routes. This slice carries the six tables a conversation needs and nothing that would make it look finished
 * before it is.
 */

/**
 * What each adapter can do, stated once per provider.
 *
 * Threads and direct messages are the two that make a conversation possible, and all four have both — though what
 * a "thread" is differs: Slack keys replies to the message that started them, Discord makes a thread its own
 * channel and otherwise uses a reply reference, Telegram has forum topics and replies, Teams has a root activity.
 * All four can edit a message, react to one and carry a file; none of that is implemented here, so all four say
 * false — a capability nothing reads is a claim nobody checks.
 */
/**
 * The providers this door serves.
 *
 * Every provider but email, and the exclusion is a statement rather than a gap. Email is a channel on the same
 * model — the same endpoints, conversations, deliveries, links and identity rules — reached through a different
 * door: it is verified with Svix over the raw bytes, it has no thread of its own to answer in (its reply address
 * carries the routing instead), and its credential is an API key rather than an install. `chat-email.ts` owns
 * that, and the four tables below are keyed on this rather than on `ChatProvider` so that adding a provider to
 * the enum cannot quietly leave one of them answering for a door it does not serve.
 */
/**
 * The providers this door's adapters serve.
 *
 * Email is not among them. It is a channel on the same model: the same endpoints, conversations, deliveries, links
 * and identity rules. It is verified with Svix and has no thread of its own to answer in, so it does not fit
 * `verify` and `read`. Every decision after the proof is shared, and it is written once.
 */
export type NativeChatProvider = Exclude<ChatProvider, "email">;

/**
 * The same set as a value, because the inbound route has to decide.
 *
 * Its path is `/api/v1/chat/:provider/events/:publicId`, which matches `email` as readily as `slack` — and
 * email's own door is a different route with the same shape. Without this check the generic door would win on
 * mount order and hand an email webhook to an adapter that does not exist. So the route refuses a provider this
 * file does not serve, with the same refusal it gives an unknown one, and the two doors stop depending on which
 * was mounted first.
 */
export const NATIVE_CHAT_PROVIDERS: readonly NativeChatProvider[] = Object.freeze(["slack", "discord", "telegram", "teams"]);

const CAPABILITIES: Record<NativeChatProvider, ChatCapabilities> = {
  slack: { threads: true, directMessages: true, messageEdits: false, reactions: false, files: false },
  discord: { threads: true, directMessages: true, messageEdits: false, reactions: false, files: false },
  telegram: { threads: true, directMessages: true, messageEdits: false, reactions: false, files: false },
  teams: { threads: true, directMessages: true, messageEdits: false, reactions: false, files: false },
};

/**
 * A channel's own vault keys, derived from its public id so a company can install two apps on the same provider
 * without the second overwriting the first's credentials. The public id is lower-case hexadecimal by construction,
 * which is what makes the uppercased form a legal `SecretKey`.
 *
 * Three slots, and two of them are null for some providers, which is the whole of the per-provider variation in
 * this file's data model:
 *
 * - `botToken` — the credential the channel speaks with. Every provider has one.
 * - `verification` — whatever inbound requests are checked against. Slack's signing secret, Discord's Ed25519
 *   public key (public, and in the vault only because the door has one place it looks), the secret token Telegram
 *   hands back to us. Null for Teams, which is verified against keys Microsoft publishes.
 * - `clientSecret` — the OAuth client secret, for the two installs that go through a browser. Null for the two
 *   that do not.
 */
export const chatSecretKeys = (provider: NativeChatProvider, publicId: string): { botToken: string; verification: string | null; clientSecret: string | null } => {
  const suffix = publicId.toUpperCase();
  switch (provider) {
    case "slack":
      return { botToken: `SLACK_BOT_TOKEN_${suffix}`, verification: `SLACK_SIGNING_SECRET_${suffix}`, clientSecret: `SLACK_CLIENT_SECRET_${suffix}` };
    case "discord":
      return { botToken: `DISCORD_BOT_TOKEN_${suffix}`, verification: `DISCORD_PUBLIC_KEY_${suffix}`, clientSecret: `DISCORD_CLIENT_SECRET_${suffix}` };
    case "telegram":
      return { botToken: `TELEGRAM_BOT_TOKEN_${suffix}`, verification: `TELEGRAM_WEBHOOK_SECRET_${suffix}`, clientSecret: null };
    case "teams":
      return { botToken: `TEAMS_APP_PASSWORD_${suffix}`, verification: null, clientSecret: null };
  }
};

/**
 * Where a provider sends its requests, and what an operator pastes into Discord's and Microsoft's own settings.
 * One shape for all four, because a URL that varies per provider is a URL somebody gets wrong.
 */
export const chatInboundPath = (provider: ChatProvider, publicId: string): string => `/api/v1/chat/${provider}/events/${publicId}`;

/** 13 bytes of hexadecimal: short enough to read off a URL, long enough that nobody guesses one. */
const newPublicId = (): string => randomBytes(13).toString("hex");
const newState = (): string => randomBytes(32).toString("base64url");

export interface ChatChannelsServiceDeps {
  db: Database;
  log: { info(message: string, fields?: Record<string, unknown>): void; warn(message: string, fields?: Record<string, unknown>): void };
  /**
   * Only the methods this needs. A channel stores a handful of credentials and reads them back at call time; it
   * has no business anywhere else in the vault.
   */
  secrets: {
    put(companyId: string, key: string, value: string): Promise<void>;
    readValue(companyId: string, key: string, tx?: Executor): Promise<string | null>;
    bind(companyId: string, input: CompanySecretBindingCreate, actor: null): Promise<unknown>;
    bindings(companyId: string, filter: { targetType?: string | undefined; targetId?: string | undefined }): Promise<Array<{ configPath: string }>>;
  };
  /** A channel is a tool connection, for the same reason an aggregator is: that is where a credential is bound. */
  toolConnections: Pick<ToolConnectionsService, "listApplications" | "createApplication" | "createConnection" | "patchConnection">;
  /** Inbound turns a message into a task or a comment; both go through the one service that owns them. */
  tasks: Pick<TaskService, "createWithin" | "addCommentInTx">;
  /** The router gets a linked person's thread and messages after the commit. */
  notes?: NoteRouter | undefined;
  inbox: SlackInboxCommands;
  inboxPublicUrl: string;
  slack: SlackClient;
  discord: DiscordClient;
  telegram: TelegramClient;
  teams: TeamsClient;
  /** Microsoft's published signing keys. A seam, so a test answers for Microsoft without one being reachable. */
  teamsKeys?: TeamsKeyStore | undefined;
  /** Where a provider sends the operator's browser back, and the base of every inbound URL. */
  publicUrl: string;
}

type EndpointRow = typeof chatEndpoints.$inferSelect;

/** What the door decided, and what it did. Returned to the route so nothing in here writes a status code. */
export type InboundOutcome =
  | { kind: "challenge"; challenge: string }
  | { kind: "answer"; payload: unknown }
  | { kind: "acknowledged"; outcome: ChatDeliveryOutcomeCode; deliveryId: string | null; taskId?: string | undefined; commentId?: string | undefined };

/**
 * One message, as every adapter hands it over.
 *
 * Every field is the provider's claim about a stranger, which is why none of them is trusted for anything but
 * identification: `author` is recorded on a principal and never promotes anybody, and `mentionsBot` is the
 * adapter's answer to "did this name us" rather than a string the door matches itself — because every provider
 * writes a mention differently and only the adapter knows which of the forms is forgeable.
 */
/**
 * What opening a conversation needs, which is less than a whole message.
 *
 * One path opens a conversation: the upsert, the task it creates and the thread key it is scoped by are written
 * once.
 */
interface ConversationSeed {
  conversationId: string;
  /** `''` when the provider has no thread above this message. */
  threadId: string;
  isDirectMessage: boolean;
  /** The words the task is opened with. */
  text: string;
  /** Where to answer this one conversation, when the provider says so per conversation. Teams alone does. */
  providerUrl: string | null;
}

interface InboundMessage extends ConversationSeed {
  /** The provider's id for this delivery, so a retry finds the row it already made. */
  providerEventId: string;
  /** The account this arrived in: a workspace, a server, a tenant, or the bot itself for Telegram. */
  providerAccountId: string;
  /** Empty when the payload names no human author, which the door treats as a bot. */
  externalUserId: string;
  providerMessageId: string;
  parentAuthorId?: string | undefined;
  mentionsBot: boolean;
  author: { displayName: string | null; handle: string | null; isBot: boolean };
  /** Where to answer this one conversation, when the provider says so per conversation. Teams alone does. */
  providerUrl: string | null;
}

/** What an adapter makes of a verified request: an answer the provider is owed, a message, or nothing we read. */
type InboundRead = { kind: "challenge"; challenge: string } | { kind: "answer"; payload: unknown } | { kind: "unsupported" } | { kind: "message"; message: InboundMessage };

/** What verification learned that the rest of the request is not allowed to tell us. Teams' reply address. */
interface VerifiedContext {
  serviceUrl: string | null;
}

/**
 * One provider, reduced to the four things that genuinely differ.
 *
 * `verify` and `read` are the inbound half and are called in that order, with nothing between them that looks at
 * the body. `describeAuthor` exists only because Slack's payload does not name the speaker; the other three carry
 * the author inside the message, so they leave it out. `post` is the outbound half.
 */
interface ProviderAdapter {
  verify(input: { endpoint: EndpointRow; rawBody: string; header: (name: string) => string | undefined; now: Date | undefined }): Promise<{ ok: true; context: VerifiedContext } | { ok: false; reason: string }>;
  read(input: { endpoint: EndpointRow; rawBody: string; context: VerifiedContext }): InboundRead;
  describeAuthor?(input: { tx: Executor; endpoint: EndpointRow; externalUserId: string }): Promise<{ displayName: string | null; handle: string | null; isBot: boolean }>;
  post(input: { endpoint: EndpointRow; conversation: typeof chatConversations.$inferSelect; text: string }): Promise<{ providerMessageId: string }>;
  /** Did this failure mean the credential was refused? Then the endpoint wants an operator, not a retry. */
  credentialRefused(err: unknown): boolean;
  /** A code for the log. Never a message: a provider's wording is not copy this product wrote. */
  errorCode(err: unknown): string;
}

/**
 * How a channel's credential is held, per provider.
 *
 * `configPath` says where on the connection the credential belongs, which is also a plain statement of how the
 * provider is called: three of the four take an `Authorization` header, and Telegram takes its token as a path
 * segment of its own API URL because Telegram offers nothing else.
 */
const CONNECTION_SHAPE: Record<NativeChatProvider, { applicationKey: string; applicationName: string; url: string; configPath: string }> = {
  slack: { applicationKey: "slack", applicationName: "Slack", url: "https://slack.com/api", configPath: "headers.Authorization" },
  discord: { applicationKey: "discord", applicationName: "Discord", url: "https://discord.com/api/v10", configPath: "headers.Authorization" },
  telegram: { applicationKey: "telegram", applicationName: "Telegram", url: "https://api.telegram.org", configPath: "path.botToken" },
  teams: { applicationKey: "microsoft_teams", applicationName: "Microsoft Teams", url: "https://api.botframework.com", configPath: "auth.clientSecret" },
};

// ---- The payload shapes each adapter reads, and no more of them than it reads ----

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
  parent_user_id?: string;
}

interface SlackEventEnvelope {
  type?: string;
  challenge?: string;
  team_id?: string;
  event_id?: string;
  event?: SlackMessageEvent;
}

/**
 * Discord's two signed envelopes, which share one endpoint.
 *
 * An *interaction* has a top-level `type`, and `1` is the PING Discord sends when an operator saves the
 * interactions URL: answer it with `{ type: 1 }` or Discord refuses to accept the endpoint at all. A *webhook
 * event* has `type: 0` for its own ping and `type: 1` for an event, whose payload sits under `event.data`.
 *
 * A message's payload is Discord's `MESSAGE_CREATE`, which Discord itself pushes over the Gateway websocket this
 * slice does not open. Reading it out of the signed HTTP envelope is what makes the door complete and testable
 * without that connection; opening the Gateway is named in the report as what is left out.
 */
interface DiscordInteraction {
  type?: number;
  id?: string;
}

interface DiscordWebhookEvent {
  type?: number;
  event?: { type?: string; data?: DiscordMessage };
}

interface DiscordMessage {
  id?: string;
  channel_id?: string;
  guild_id?: string;
  content?: string;
  webhook_id?: string;
  author?: { id?: string; username?: string; global_name?: string | null; bot?: boolean };
  message_reference?: { message_id?: string };
  mentions?: Array<{ id?: string }>;
}

/** Telegram's update envelope, and the one update kind this slice asks to be told about. */
interface TelegramUpdate {
  update_id?: number;
  message?: TelegramMessage;
}

interface TelegramMessage {
  message_id?: number;
  text?: string;
  message_thread_id?: number;
  reply_to_message?: { message_id?: number };
  chat?: { id?: number; type?: string };
  from?: { id?: number; is_bot?: boolean; first_name?: string; last_name?: string; username?: string };
}

/** A Bot Framework activity, as much of it as this adapter reads. */
interface TeamsActivity {
  type?: string;
  id?: string;
  text?: string;
  replyToId?: string;
  serviceUrl?: string;
  conversation?: { id?: string; conversationType?: string; tenantId?: string };
  from?: { id?: string; name?: string; aadObjectId?: string; role?: string };
  recipient?: { id?: string };
  channelData?: { tenant?: { id?: string } };
  entities?: Array<{ type?: string; mentioned?: { id?: string } }>;
}

export function createChatChannelsService(deps: ChatChannelsServiceDeps) {
  const { db } = deps;
  const teamsKeys = deps.teamsKeys ?? createTeamsKeyStore();

  const callbackUri = (provider: NativeChatProvider): string => new URL(`/api/v1/chat/${provider}/callback`, deps.publicUrl).toString();
  const inboundUrl = (provider: ChatProvider, publicId: string): string => new URL(chatInboundPath(provider, publicId), deps.publicUrl).toString();

  async function requireCompany(companyId: string): Promise<void> {
    if (!(await findCompanyById(db, companyId))) throw new NotFoundError("Organization not found", { companyId });
  }

  const toEndpoint = (row: EndpointRow, agentName: string): ChatEndpoint => ({
    id: row.id,
    provider: row.provider as ChatProvider,
    publicId: row.publicId,
    inboundUrl: inboundUrl(row.provider as ChatProvider, row.publicId),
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

  const findEndpoint = async (companyId: string, id: string, tx: Executor = db): Promise<EndpointRow | undefined> =>
    (await tx.select().from(chatEndpoints).where(and(eq(chatEndpoints.companyId, companyId), eq(chatEndpoints.id, id))))[0];

  /**
   * Make the channel a tool connection, so its credential is held the way every other credential in this product is.
   *
   * The credential is *named* here (`credentialKeys`) and bound once the provider has actually handed one over: a
   * binding is a claim that a vault key exists, and for the two browser installs it does not yet at this point.
   * `config` carries the address and nothing else, because it is read back by every page that lists connections,
   * so a credential in it would be a credential on a screen.
   */
  async function provisionConnection(companyId: string, provider: NativeChatProvider, publicId: string, label: string): Promise<string> {
    const keys = chatSecretKeys(provider, publicId);
    const shape = CONNECTION_SHAPE[provider];
    const applications = await deps.toolConnections.listApplications(companyId);
    const application =
      applications.find((candidate) => candidate.key === shape.applicationKey) ??
      (await deps.toolConnections.createApplication(companyId, { key: shape.applicationKey, name: shape.applicationName, description: "", type: "mcp_http", status: "active" }));
    const connection = await deps.toolConnections.createConnection(companyId, {
      applicationId: application.id,
      name: label,
      description: "",
      transport: "rest_api",
      authKind: "api_key",
      credentialPolicy: "shared",
      config: { url: shape.url },
      credentialKeys: [keys.botToken],
      stdioTemplateKey: null,
    });
    return connection.id;
  }

  /**
   * The value behind this channel's bot-token key, or null. Every provider gives the key at install, so a null key is
   * a broken row. Each caller refuses on null, so "no key" and "no value behind the key" are 1 answer.
   */
  async function credentialOf(endpoint: EndpointRow, tx: Executor = db): Promise<string | null> {
    if (!endpoint.botTokenSecretKey) return null;
    return (await deps.secrets.readValue(endpoint.companyId, endpoint.botTokenSecretKey, tx)) ?? null;
  }

  async function slackAuthorization(companyId: string, endpointId: string, tx: Executor) {
    const endpoint = await findEndpoint(companyId, endpointId, tx);
    if (!endpoint || endpoint.provider !== "slack" || endpoint.status !== "active" || !endpoint.allowDirectMessages) {
      throw new SlackApiError("account_inactive");
    }
    const authorization = await credentialOf(endpoint, tx);
    if (!authorization) throw new SlackApiError("invalid_auth");
    return { authorization, endpoint };
  }

  /** The credential, on the channel's own tool connection. An install that is tried again binds 1 time. No credential is a column. */
  async function bindCredential(input: { companyId: string; connectionId: string; key: string; configPath: string; label: string }): Promise<void> {
    const bound = await deps.secrets.bindings(input.companyId, { targetType: "tool_connection", targetId: input.connectionId });
    if (bound.some((binding) => binding.configPath === input.configPath)) return;
    await deps.secrets.bind(
      input.companyId,
      { key: input.key, scope: "company", targetType: "tool_connection", targetId: input.connectionId, configPath: input.configPath, versionSelector: "latest", required: true, label: input.label },
      null,
    );
  }

  // ---- The adapters ----

  /**
   * Did this message name the bot?
   *
   * Slack writes a mention as `<@U123>`, which is why this looks for the id and not the display name: a display
   * name is something any member of the workspace can set to any string, so matching on it would let anybody
   * satisfy `requireAtMention` by renaming themselves.
   */
  const slackMentionsBot = (text: string, botExternalId: string | null): boolean => (botExternalId ? text.includes(`<@${botExternalId}>`) : false);

  /** The one-line title a new task gets. Content, not copy: it is the person's own words, trimmed to fit. */
  const titleFor = (text: string, fallback: string): string => {
    const firstLine = text
      .replace(/<@[^>]+>/g, " ")
      .replace(/<at>[^<]*<\/at>/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    return (firstLine.length > 120 ? `${firstLine.slice(0, 117)}…` : firstLine) || fallback;
  };

  const slackAdapter: ProviderAdapter = {
    async verify({ endpoint, rawBody, header, now }) {
      if (!endpoint.signingSecretKey) return { ok: false, reason: "no_verification_key" };
      const signingSecret = await deps.secrets.readValue(endpoint.companyId, endpoint.signingSecretKey);
      if (!signingSecret) return { ok: false, reason: "no_signing_secret" };
      const verified = verifySlackSignature({ rawBody, signature: header("x-slack-signature"), timestamp: header("x-slack-request-timestamp"), signingSecret, ...(now ? { now } : {}) });
      return verified.ok ? { ok: true, context: { serviceUrl: null } } : { ok: false, reason: verified.reason };
    },

    read({ endpoint, rawBody }) {
      const envelope = JSON.parse(rawBody) as SlackEventEnvelope;
      // Slack proves it owns the URL by asking us to echo a nonce. It is signed like everything else, so it is checked above.
      if (envelope.type === "url_verification") {
        if (typeof envelope.challenge !== "string") throw new ValidationError("This request could not be read");
        return { kind: "challenge", challenge: envelope.challenge };
      }
      const event = envelope.event;
      const eventId = envelope.event_id;
      if (envelope.type !== "event_callback" || !event || event.type !== "message" || !eventId || !event.ts || !event.channel) return { kind: "unsupported" };
      if (!envelope.team_id || envelope.team_id !== endpoint.providerAccountId ||
        !/^\d+\.\d+$/.test(event.ts) || (event.thread_ts && !/^\d+\.\d+$/.test(event.thread_ts))) return { kind: "unsupported" };
      const text = event.text ?? "";
      return {
        kind: "message",
        message: {
          providerEventId: eventId,
          providerAccountId: envelope.team_id,
          // A subtype or a `bot_id` means a message this channel must not answer, and a missing user means the
          // payload names no human author. All three read as "a bot said it", which is what they amount to.
          externalUserId: event.bot_id || event.subtype ? "" : (event.user ?? ""),
          conversationId: event.channel,
          // Slack calls the parent of a thread by its own ts, so `thread_ts ?? ts` keys every reply to the message that started it.
          threadId: event.thread_ts ?? event.ts,
          isDirectMessage: event.channel_type === "im",
          text,
          providerMessageId: event.ts,
          parentAuthorId: event.parent_user_id,
          mentionsBot: slackMentionsBot(text, endpoint.botExternalId),
          // Slack's payload does not say who spoke, only their id; `describeAuthor` below asks.
          author: { displayName: null, handle: null, isBot: false },
          providerUrl: null,
        },
      };
    },

    async describeAuthor({ tx, endpoint, externalUserId }) {
      // Fetched through Slack where we can, and a failure is not a refusal: the principal is still recorded, under
      // the id Slack gave, which is the part that matters for the link.
      const authorization = await credentialOf(endpoint, tx);
      if (!authorization) return { displayName: null, handle: null, isBot: false };
      try {
        return await deps.slack.describeUser({ authorization, userId: externalUserId });
      } catch (err) {
        deps.log.warn("could not describe a channel speaker", { endpointId: endpoint.id, provider: "slack", code: slackAdapter.errorCode(err) });
        return { displayName: null, handle: null, isBot: false };
      }
    },

    async post({ endpoint, conversation, text }) {
      const authorization = await credentialOf(endpoint);
      if (!authorization) throw new ConflictError("This channel has no credential", { endpointId: endpoint.id });
      const posted = await deps.slack.postMessage({ authorization, channel: conversation.externalConversationId, text, ...(conversation.externalThreadId ? { threadTs: conversation.externalThreadId } : {}) });
      return { providerMessageId: posted.ts };
    },

    credentialRefused: (err) => err instanceof SlackApiError && (err.slackCode === "invalid_auth" || err.slackCode === "token_revoked" || err.slackCode === "account_inactive"),
    errorCode: (err) => (err instanceof SlackApiError ? err.slackCode : "unknown"),
  };

  const discordAdapter: ProviderAdapter = {
    async verify({ endpoint, rawBody, header, now }) {
      if (!endpoint.signingSecretKey) return { ok: false, reason: "no_verification_key" };
      const publicKeyHex = await deps.secrets.readValue(endpoint.companyId, endpoint.signingSecretKey);
      if (!publicKeyHex) return { ok: false, reason: "no_public_key" };
      const verified = verifyDiscordSignature({ rawBody, signature: header("x-signature-ed25519"), timestamp: header("x-signature-timestamp"), publicKeyHex, ...(now ? { now } : {}) });
      return verified.ok ? { ok: true, context: { serviceUrl: null } } : { ok: false, reason: verified.reason };
    },

    read({ endpoint, rawBody }) {
      const envelope = JSON.parse(rawBody) as DiscordInteraction & DiscordWebhookEvent;
      /**
       * The PING, and the reason this endpoint exists at all before any message arrives: Discord posts a signed
       * `{ type: 1 }` when the operator saves the interactions URL and refuses to accept the URL unless the answer
       * is `{ type: 1 }` back. A webhook-events URL is pinged with `{ type: 0 }` and wants an empty 204.
       */
      if (envelope.type === 1 && envelope.event === undefined) return { kind: "answer", payload: { type: 1 } };
      if (envelope.type === 0) return { kind: "answer", payload: null };
      const message = envelope.event?.data;
      if (envelope.type !== 1 || envelope.event?.type !== "MESSAGE_CREATE" || !message?.id || !message.channel_id) return { kind: "unsupported" };
      const author = message.author ?? {};
      return {
        kind: "message",
        message: {
          providerEventId: message.id,
          // A message outside a server is a direct message, and Discord gives those no account of their own; the
          // endpoint's own server stands in, so the principal is keyed the same way wherever the person speaks.
          providerAccountId: message.guild_id ?? endpoint.providerAccountId ?? "",
          // A webhook message has no author worth naming, and a bot's is refused below either way.
          externalUserId: message.webhook_id ? "" : (author.id ?? ""),
          conversationId: message.channel_id,
          // A Discord thread is a channel of its own, so a thread's messages already key to it. Within a channel,
          // a reply is the only thing that groups messages, and the message it answers is that group's root.
          threadId: message.message_reference?.message_id ?? message.id,
          isDirectMessage: !message.guild_id,
          text: message.content ?? "",
          providerMessageId: message.id,
          // Discord resolves every mention into `mentions`, so this matches an id and never a name — and the id
          // is the bot's own, learned from the bot token at install rather than from anything in this payload.
          mentionsBot: Boolean(endpoint.botExternalId) && (message.mentions ?? []).some((mentioned) => mentioned.id === endpoint.botExternalId),
          author: { displayName: author.global_name ?? author.username ?? null, handle: author.username ?? null, isBot: author.bot === true || Boolean(message.webhook_id) },
          providerUrl: null,
        },
      };
    },

    async post({ endpoint, conversation, text }) {
      const authorization = await credentialOf(endpoint);
      if (!authorization) throw new ConflictError("This channel has no credential", { endpointId: endpoint.id });
      const posted = await deps.discord.postMessage({
        authorization,
        channelId: conversation.externalConversationId,
        content: text,
        ...(conversation.externalThreadId ? { replyToMessageId: conversation.externalThreadId } : {}),
      });
      return { providerMessageId: posted.id };
    },

    // 401 is Discord's answer to a token it does not accept, and the one failure an operator can act on.
    credentialRefused: (err) => err instanceof DiscordApiError && err.status === 401,
    errorCode: (err) => (err instanceof DiscordApiError ? `${err.status}/${err.discordCode}` : "unknown"),
  };

  const telegramAdapter: ProviderAdapter = {
    async verify({ endpoint, rawBody, header }) {
      if (!endpoint.signingSecretKey) return { ok: false, reason: "no_verification_key" };
      // Null key and null value are one answer: nothing to check the signature against, so the request is refused.
    const webhookSecret = endpoint.signingSecretKey === null ? null : await deps.secrets.readValue(endpoint.companyId, endpoint.signingSecretKey);
      if (!webhookSecret) return { ok: false, reason: "no_webhook_secret" };
      const verified = verifyTelegramSecret({ rawBody, secretToken: header("x-telegram-bot-api-secret-token"), webhookSecret });
      return verified.ok ? { ok: true, context: { serviceUrl: null } } : { ok: false, reason: verified.reason };
    },

    read({ endpoint, rawBody }) {
      const update = JSON.parse(rawBody) as TelegramUpdate;
      const message = update.message;
      if (typeof update.update_id !== "number" || !message || typeof message.message_id !== "number" || typeof message.chat?.id !== "number") return { kind: "unsupported" };
      const text = message.text ?? "";
      const from = message.from ?? {};
      const displayName = [from.first_name, from.last_name].filter(Boolean).join(" ") || null;
      // Telegram's bot username is what a mention is written with, and BotFather alone can change it — unlike a
      // Slack display name, no member of a group can take it, so matching on it cannot be gamed from inside.
      const username = endpoint.botDisplayName;
      return {
        kind: "message",
        message: {
          providerEventId: String(update.update_id),
          // Telegram has no workspace: the bot is the account, and two companies' bots are two accounts.
          providerAccountId: endpoint.providerAccountId ?? "",
          externalUserId: typeof from.id === "number" ? String(from.id) : "",
          conversationId: String(message.chat.id),
          // A forum topic is named directly; outside one, a reply's parent is the root of its group.
          threadId: String(message.message_thread_id ?? message.reply_to_message?.message_id ?? message.message_id),
          isDirectMessage: message.chat.type === "private",
          text,
          providerMessageId: String(message.message_id),
          mentionsBot: Boolean(username) && new RegExp(`@${username!.replace(/[^A-Za-z0-9_]/g, "")}\\b`, "i").test(text),
          author: { displayName, handle: from.username ?? null, isBot: from.is_bot === true },
          providerUrl: null,
        },
      };
    },

    async post({ endpoint, conversation, text }) {
      const botToken = await credentialOf(endpoint);
      if (!botToken) throw new ConflictError("This channel has no credential", { endpointId: endpoint.id });
      /**
       * A reply, and never `message_thread_id`: Telegram refuses a thread id in a chat that is not a forum, while
       * a reply to a message *inside* a topic lands in that topic. One call that is right in both shapes beats two
       * that each need the chat's kind remembered.
       */
      const replyToMessageId = Number(conversation.externalThreadId);
      const sent = await deps.telegram.sendMessage({
        botToken,
        chatId: conversation.externalConversationId,
        text,
        ...(Number.isFinite(replyToMessageId) && replyToMessageId > 0 ? { replyToMessageId } : {}),
      });
      return { providerMessageId: String(sent.messageId) };
    },

    // 401 is a revoked token; Telegram answers a deleted bot's calls the same way.
    credentialRefused: (err) => err instanceof TelegramApiError && err.errorCode === "401",
    errorCode: (err) => (err instanceof TelegramApiError ? err.errorCode : "unknown"),
  };

  const teamsAdapter: ProviderAdapter = {
    async verify({ endpoint, rawBody, header, now }) {
      // The audience, and the one thing that makes a correctly signed token belong to *this* bot rather than any
      // other bot Microsoft issues tokens for.
      if (!endpoint.providerClientId) return { ok: false, reason: "no_app_id" };
      const verified = await verifyTeamsToken({ rawBody, authorization: header("authorization"), appId: endpoint.providerClientId, keys: teamsKeys, ...(now ? { now } : {}) });
      return verified.ok ? { ok: true, context: { serviceUrl: verified.serviceUrl } } : { ok: false, reason: verified.reason };
    },

    read({ endpoint, rawBody, context }) {
      const activity = JSON.parse(rawBody) as TeamsActivity;
      if (activity.type !== "message" || !activity.id || !activity.conversation?.id) return { kind: "unsupported" };
      const from = activity.from ?? {};
      const botId = activity.recipient?.id ?? null;
      return {
        kind: "message",
        message: {
          providerEventId: activity.id,
          providerAccountId: activity.channelData?.tenant?.id ?? activity.conversation.tenantId ?? endpoint.providerAccountId ?? "",
          // A bot's activity, and our own echo, both read as a bot here. `role` is Microsoft's own word for it.
          externalUserId: from.role === "bot" || (botId !== null && from.id === botId) ? "" : (from.id ?? ""),
          conversationId: activity.conversation.id,
          // Teams names the activity a reply answers; a root activity is its own thread.
          threadId: activity.replyToId ?? activity.id,
          isDirectMessage: activity.conversation.conversationType === "personal",
          text: activity.text ?? "",
          providerMessageId: activity.id,
          // Teams resolves a mention into an entity carrying the mentioned id, and the id to match is the
          // activity's own recipient — which is this bot, as Microsoft addressed it, not a name in the text.
          mentionsBot: botId !== null && (activity.entities ?? []).some((entity) => entity.type === "mention" && entity.mentioned?.id === botId),
          author: { displayName: from.name ?? null, handle: from.aadObjectId ?? null, isBot: from.role === "bot" },
          /**
           * The verified token's service URL, and never the activity's. The body is a stranger's until this point
           * and the one in it would become the host of an outbound call carrying our bot's token.
           */
          providerUrl: context.serviceUrl,
        },
      };
    },

    async post({ endpoint, conversation, text }) {
      const appPassword = await credentialOf(endpoint);
      if (!appPassword || !endpoint.providerClientId || !conversation.providerUrl) throw new ConflictError("This channel has no credential", { endpointId: endpoint.id });
      const posted = await deps.teams.postActivity({
        appId: endpoint.providerClientId,
        appPassword,
        tenantId: endpoint.providerAccountId ?? "botframework.com",
        serviceUrl: conversation.providerUrl,
        conversationId: conversation.externalConversationId,
        text,
        ...(conversation.externalThreadId ? { replyToId: conversation.externalThreadId } : {}),
      });
      return { providerMessageId: posted.id };
    },

    credentialRefused: (err) => err instanceof TeamsApiError && (err.status === 401 || err.status === 403),
    errorCode: (err) => (err instanceof TeamsApiError ? String(err.status) : "unknown"),
  };

  const ADAPTERS: Record<NativeChatProvider, ProviderAdapter> = { slack: slackAdapter, discord: discordAdapter, telegram: telegramAdapter, teams: teamsAdapter };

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

  // `upsertPrincipal`, `linkedUserId`, `openDelivery` and `closeDelivery` live in `./chat-inbound` rather than
  // here. They were pulled out when email became the second provider that needed them, and the reason is the one
  // this file already argues for every other shared decision: a second copy of "is this person anybody here" is a
  // second place for the answer to drift.

  /**
   * The words of a linked person go to the router after the commit. `briefs` holds the task of each new
   * thread that a linked person started. `said` holds the comments of a linked person. A stranger has neither.
   */
  function notesFrom(companyId: string, briefs: readonly string[], said: readonly string[]): void {
    if (!deps.notes) return;
    for (const taskId of briefs) void deps.notes.route({ companyId, sourceId: `brief:${taskId}` });
    for (const commentId of said) void deps.notes.route({ companyId, sourceId: `comment:${commentId}` });
  }

  /**
   * The thread this message belongs to, and the task it is.
   *
   * A thread that has not been seen before opens a task assigned to the endpoint's agent. That is the whole of
   * "a message in a chat can become work", and it is why the agent is a column on the endpoint rather than a
   * routing decision made per message: a door answers with one voice.
   */
  async function conversationFor(
    tx: Executor,
    endpoint: EndpointRow,
    message: ConversationSeed,
    speaker: { actor: { kind: "user"; id: string } | null; label: string },
  ): Promise<{ id: string; taskId: string; created: boolean }> {
    const [existing] = await tx
      .select()
      .from(chatConversations)
      .where(and(eq(chatConversations.endpointId, endpoint.id), eq(chatConversations.externalConversationId, message.conversationId), eq(chatConversations.externalThreadId, message.threadId)));
    if (existing) {
      // The reply address can move between messages — Microsoft's service URL is per region and per activity — so
      // the one on the row is kept current rather than fixed at the first message.
      await tx
        .update(chatConversations)
        .set({ lastActivityAt: new Date(), updatedAt: new Date(), ...(message.providerUrl ? { providerUrl: message.providerUrl } : {}) })
        .where(eq(chatConversations.id, existing.id));
      return { id: existing.id, taskId: existing.taskId, created: false };
    }
    const task = await deps.tasks.createWithin(
      tx,
      endpoint.companyId,
      {
        // The provider's own title when it has one, and otherwise the words — with the provider's name as the
        // last resort for a message that carried none.
        title: titleFor(message.text, `A message from ${CONNECTION_SHAPE[endpoint.provider as NativeChatProvider]?.applicationName ?? "a channel"}`),
        description: message.text,
        status: "todo",
        priority: 0,
        assignee: { kind: "agent", id: endpoint.agentId },
        projectId: null,
        parentTaskId: null,
        dueDate: null,
      },
      speaker.actor,
      // Task C2: a thread that a linked person starts holds the person's own words.
      speaker.actor ? { fromPerson: true } : {},
    );
    const [row] = await tx
      .insert(chatConversations)
      .values({
        id: newId(),
        companyId: endpoint.companyId,
        endpointId: endpoint.id,
        taskId: task.id,
        externalConversationId: message.conversationId,
        externalThreadId: message.threadId,
        externalLabel: speaker.label,
        providerUrl: message.providerUrl,
        isDirectMessage: message.isDirectMessage,
        state: "active",
        lastActivityAt: new Date(),
      })
      .returning();
    if (!row) throw new Error("insert into chat_conversations returned no row");
    return { id: row.id, taskId: task.id, created: true };
  }

  /**
   * One inbound request, from the raw bytes, for any of the four providers.
   *
   * Nothing above the verification step reads the body, and that is the invariant this function exists to hold:
   * the endpoint is found by a URL segment, its adapter is handed the bytes and the headers, and only once the
   * adapter has accepted the request is anything parsed. A caller that has already parsed the body cannot use this
   * function, which is the point of taking `rawBody` as a string.
   */
  async function handleInbound(provider: NativeChatProvider, input: { publicId: string; rawBody: string; header: (name: string) => string | undefined; now?: Date }): Promise<InboundOutcome> {
    const [endpoint] = await db.select().from(chatEndpoints).where(and(eq(chatEndpoints.provider, provider), eq(chatEndpoints.publicId, input.publicId)));
    /**
     * Every refusal below answers with the same body and no details. An unknown address, a channel with no
     * verification material and a forged signature are three different facts about this instance, and telling them
     * apart is how an attacker finds a live endpoint to aim at — so `details` stays empty and the reason goes to
     * the log instead.
     */
    if (!endpoint) {
      deps.log.warn("inbound channel request refused", { provider, publicId: input.publicId, reason: "unknown_endpoint" });
      throw new UnauthorizedError("This request was not accepted");
    }

    const adapter = ADAPTERS[provider];
    const verified = await adapter.verify({ endpoint, rawBody: input.rawBody, header: input.header, now: input.now });
    if (!verified.ok) {
      // The reason is logged and never answered with: an attacker tuning a forgery learns nothing from our replies.
      deps.log.warn("inbound channel request refused", { provider, endpointId: endpoint.id, reason: verified.reason });
      throw new UnauthorizedError("This request was not accepted");
    }

    let read: InboundRead;
    try {
      read = adapter.read({ endpoint, rawBody: input.rawBody, context: verified.context });
    } catch (err) {
      if (err instanceof ValidationError) throw err;
      throw new ValidationError("This request could not be read");
    }
    if (read.kind === "challenge") return { kind: "challenge", challenge: read.challenge };
    if (read.kind === "answer") return { kind: "answer", payload: read.payload };
    if (read.kind === "unsupported") return { kind: "acknowledged", outcome: "unsupported_event", deliveryId: null };
    const message = read.message;

    const afterCommit: Array<() => void | Promise<void>> = [];
    const briefs: string[] = [];
    const said: string[] = [];
    const outcome = await db.transaction(async (tx) => {
      const deliveryId = await openDelivery(tx, endpoint.companyId, endpoint.id, message.providerEventId);
      // Already seen. A provider retries an event it got no answer for, and a retry must not open a second task.
      if (!deliveryId) return { kind: "acknowledged" as const, outcome: "delivered" as const, deliveryId: null };
      await tx.update(chatEndpoints).set({ lastEventAt: new Date(), updatedAt: new Date() }).where(eq(chatEndpoints.id, endpoint.id));

      const refuse = async (outcome: ChatDeliveryOutcomeCode, extra: { principalId?: string } = {}): Promise<InboundOutcome> => {
        await closeDelivery(tx, deliveryId, "filtered", outcome, extra);
        deps.log.info("channel refused an inbound message", { provider, endpointId: endpoint.id, outcome });
        return { kind: "acknowledged", outcome, deliveryId };
      };

      // A paused channel is a closed door, and a draft one is a door that was never hung.
      if (endpoint.status !== "active") return refuse("endpoint_not_active");
      // A bot's message, including our own echo. Without this a channel answers itself forever.
      if (message.author.isBot || !message.externalUserId) return refuse("author_is_a_bot");

      if (message.isDirectMessage && !endpoint.allowDirectMessages) return refuse("direct_messages_refused");
      if (!message.isDirectMessage && !endpoint.allowGroupChats) return refuse("group_chats_refused");

      // In a group, `requireAtMention` is what stops a bot reading every conversation it happens to sit in. A
      // direct message is already addressed to it, so the rule does not apply there and pretending otherwise would
      // be theatre.
      if (!message.isDirectMessage && endpoint.requireAtMention && !message.mentionsBot) return refuse("at_mention_required");

      // Who is speaking. Three of the four providers say so in the payload; Slack is asked.
      const profile = adapter.describeAuthor ? await adapter.describeAuthor({ tx, endpoint, externalUserId: message.externalUserId }) : message.author;
      const principalId = await upsertPrincipal(tx, { companyId: endpoint.companyId, provider, providerAccountId: message.providerAccountId, externalId: message.externalUserId, profile });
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
      if (provider === "slack" && message.threadId !== message.providerMessageId) {
        const routed = await routeSlackInboxReply(tx, deps.inbox, {
          endpointId: endpoint.id, companyId: endpoint.companyId, workspaceId: message.providerAccountId,
          memberId: message.externalUserId, dmId: message.conversationId, rootTs: message.threadId,
          parentMayBeBot: !message.parentAuthorId || message.parentAuthorId === endpoint.botExternalId,
          ts: message.providerMessageId, isDm: message.isDirectMessage, userId, text: message.text, deliveryId, publicUrl: deps.inboxPublicUrl,
        }, afterCommit);
        if (routed === "refused") return refuse("unsupported_event", { principalId });
        if (routed !== "unmapped") {
          if (typeof routed !== "string") {
            const authorization = await credentialOf(endpoint, tx);
            if (!authorization) throw new SlackApiError("invalid_auth");
            await deps.slack.postMessage({ authorization, channel: message.conversationId, threadTs: message.threadId,
              text: routed.guidance, clientMessageId: deliveryId });
          }
          await closeDelivery(tx, deliveryId, "processed", "delivered", { principalId });
          return { kind: "acknowledged" as const, outcome: "delivered" as const, deliveryId };
        }
      }
      const actor = userId ? ({ kind: "user", id: userId } as const) : null;
      const label = profile.displayName ?? profile.handle ?? message.externalUserId;
      const conversation = await conversationFor(tx, endpoint, message, { actor, label });
      if (conversation.created && actor) briefs.push(conversation.taskId);

      let comment: TaskComment | null = null;
      // A new thread's first message is already the task's description; a second comment saying it again is noise.
      if (!conversation.created) {
        comment = await deps.tasks.addCommentInTx(tx, endpoint.companyId, conversation.taskId, { body: message.text }, actor);
        if (actor) said.push(comment.id);
      }

      await tx.insert(chatMessageLinks).values({
        id: newId(),
        companyId: endpoint.companyId,
        endpointId: endpoint.id,
        conversationId: conversation.id,
        deliveryId,
        commentId: comment?.id ?? null,
        providerMessageId: message.providerMessageId,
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
    for (const finish of afterCommit) await finish();
    notesFrom(endpoint.companyId, briefs, said);
    return outcome;
  }

  // ---- Outbound ----

  /**
   * A comment on a task that is a conversation goes to the thread.
   *
   * Called after the comment's own transaction has committed, from the one funnel every operator and agent comment
   * passes through. Never from the inbound path: that writes its comment inside its own transaction and through
   * `addCommentInTx`, which does not call this — otherwise a message from a chat would be posted straight back to
   * the chat, and the channel would hold a conversation with itself.
   *
   * Never throws. A comment that landed has landed, and a provider being down is not a reason to fail the write
   * that already succeeded; the delivery it would have become is the retry queue this slice does not yet have.
   */
  async function publishComment(companyId: string, taskId: string, comment: TaskComment): Promise<void> {
    // Hoisted so the catch can name the one channel that failed, and only it.
    let provider: NativeChatProvider = "slack";
    let endpointId: string | null = null;
    try {
      /**
       * The task's conversation **on a provider this service serves**, which is why the endpoint is joined here
       * rather than read afterwards.
       *
       * Two things go wrong without that filter, and both were live for one commit. A task that is a mail thread
       * yields an email conversation, `ADAPTERS["email"]` is `undefined`, and the post throws — whereupon the
       * catch below marks *the email channel* as the one whose credential was refused, and the email publisher
       * that runs next sees a channel no longer active and says nothing. A comment on a mail thread went nowhere
       * and blamed the mailbox for it.
       *
       * Each publisher finding only its own conversations is also what lets a task be on two channels at once.
       */
      const [found] = await db
        .select({ conversation: chatConversations, endpoint: chatEndpoints })
        .from(chatConversations)
        .innerJoin(chatEndpoints, eq(chatEndpoints.id, chatConversations.endpointId))
        .where(
          and(
            eq(chatConversations.companyId, companyId),
            eq(chatConversations.taskId, taskId),
            eq(chatConversations.state, "active"),
            inArray(chatEndpoints.provider, [...NATIVE_CHAT_PROVIDERS]),
          ),
        )
        .orderBy(asc(chatConversations.createdAt));
      if (!found) return;
      const { conversation, endpoint } = found;
      if (endpoint.status !== "active") return;
      endpointId = endpoint.id;
      provider = endpoint.provider as NativeChatProvider;
      const adapter = ADAPTERS[provider];
      const posted = await adapter.post({ endpoint, conversation, text: comment.body });
      // The pair. Written after the post, with the id the provider answered, so this row is evidence rather than intent.
      await db.insert(chatMessageLinks).values({
        id: newId(),
        companyId,
        endpointId: endpoint.id,
        conversationId: conversation.id,
        deliveryId: null,
        commentId: comment.id,
        providerMessageId: posted.providerMessageId,
        direction: "outbound",
      });
      await db.update(chatConversations).set({ lastActivityAt: new Date(), updatedAt: new Date() }).where(eq(chatConversations.id, conversation.id));
    } catch (err) {
      const adapter = ADAPTERS[provider];
      deps.log.warn("could not publish a comment to its channel", { companyId, taskId, provider, commentId: comment.id, code: adapter.errorCode(err) });
      /**
       * A refused credential is the one failure an operator has something to do about, so it reaches the status —
       * and only of the one channel that refused it. Scoped by endpoint id rather than by company, which the Slack
       * version was not: a company with two channels would have had a bad token on one of them mark both as
       * needing attention.
       */
      if (endpointId && adapter.credentialRefused(err)) {
        await db
          .update(chatEndpoints)
          .set({ status: "attention", messageCode: "token_rejected", messageParams: { provider }, updatedAt: new Date() })
          .where(and(eq(chatEndpoints.id, endpointId), eq(chatEndpoints.status, "active")));
      }
    }
  }

  // ---- Install, the part that differs most and decides least ----

  /** The agent that will answer, checked the same way for every provider before anything is written. */
  async function requireAgent(companyId: string, agentId: string): Promise<{ id: string; name: string }> {
    await requireCompany(companyId);
    const agent = await findAgent(db, companyId, agentId);
    if (!agent) throw new NotFoundError("Agent not found", { agentId });
    if (agent.status === "retired") throw new ValidationError("A retired agent cannot answer a channel", { fields: [{ path: "agentId", message: "Choose an agent that is still working here" }] });
    return { id: agent.id, name: agent.name };
  }

  /** The four door booleans, read off whichever install shape asked for them. */
  type DoorRules = { allowDirectMessages: boolean; requireAtMention: boolean; allowGroupChats: boolean; allowUnlinkedPeople: boolean };

  /**
   * Link whoever just finished the install.
   *
   * Decided with Chris on 2026-10-21 after the Slack channel shipped unusable: `allowUnlinkedPeople` is off by
   * default, nothing links a person except an operator calling an API by hand, and there is no UI for it — so the
   * operator who installed the channel was a stranger to it and their first message was silently refused.
   *
   * This is the narrowest fix that makes it work, and deliberately not the general one: it links exactly one
   * person, on evidence this product actually has — the provider says who authorized the app, and that person held
   * enough authority in the account to add it. Nobody else is linked by this, the default stays closed, and an
   * operator still has to decide about everyone else.
   *
   * Only two of the four providers can do this at all. Telegram hands over a bot token with nobody's name attached
   * and Microsoft never says who registered an application, so a channel on either of those links nobody, and the
   * first person has to be linked by hand or let in deliberately.
   */
  async function linkInstaller(endpoint: EndpointRow, provider: NativeChatProvider, providerAccountId: string, authedUserId: string | null): Promise<void> {
    if (!authedUserId || !endpoint.installedByUserId) return;
    const installedByUserId = endpoint.installedByUserId;
    await db.transaction(async (tx) => {
      const principalId = await upsertPrincipal(tx, { companyId: endpoint.companyId, provider, providerAccountId, externalId: authedUserId, profile: { displayName: null, handle: null, isBot: false } });
      const now = new Date();
      await tx
        .insert(chatIdentityLinks)
        .values({ id: newId(), companyId: endpoint.companyId, endpointId: endpoint.id, principalId, userId: installedByUserId, status: "linked", confirmedAt: now, updatedAt: now })
        .onConflictDoUpdate({
          target: [chatIdentityLinks.endpointId, chatIdentityLinks.principalId],
          set: { userId: installedByUserId, status: "linked", confirmedAt: now, revokedAt: null, updatedAt: now },
        });
    });
    deps.log.info("linked the installer to their external account", { companyId: endpoint.companyId, endpointId: endpoint.id, provider });
  }

  /**
   * The row every install writes, with the fields the provider has at this point and no others.
   *
   * A draft for the two browser installs, because the credentials have somewhere to be and the state the provider
   * carries through the browser has to be findable when it comes back; a draft accepts nothing inbound, so a
   * half-finished install is a row and not a door. Active straight away for the two that finish in one step.
   */
  async function insertEndpoint(input: {
    companyId: string;
    provider: NativeChatProvider;
    publicId: string;
    connectionId: string;
    agentId: string;
    status: "draft" | "active";
    messageCode: ChatMessageCode;
    installedByUserId: string | null;
    oauthState: string | null;
    providerClientId: string | null;
    providerAccountId: string | null;
    providerAccountLabel: string | null;
    botExternalId: string | null;
    botDisplayName: string | null;
    rules: DoorRules;
  }): Promise<EndpointRow> {
    const keys = chatSecretKeys(input.provider, input.publicId);
    await db.insert(chatEndpoints).values({
      id: newId(),
      companyId: input.companyId,
      provider: input.provider,
      publicId: input.publicId,
      connectionId: input.connectionId,
      agentId: input.agentId,
      status: input.status,
      botTokenSecretKey: keys.botToken,
      signingSecretKey: keys.verification,
      clientSecretKey: keys.clientSecret,
      providerClientId: input.providerClientId,
      providerAccountId: input.providerAccountId,
      providerAccountLabel: input.providerAccountLabel,
      botExternalId: input.botExternalId,
      botDisplayName: input.botDisplayName,
      installedByUserId: input.installedByUserId,
      oauthState: input.oauthState,
      capabilities: CAPABILITIES[input.provider],
      allowDirectMessages: input.rules.allowDirectMessages,
      requireAtMention: input.rules.requireAtMention,
      allowGroupChats: input.rules.allowGroupChats,
      allowUnlinkedPeople: input.rules.allowUnlinkedPeople,
      messageCode: input.messageCode,
    });
    const [row] = await db.select().from(chatEndpoints).where(and(eq(chatEndpoints.provider, input.provider), eq(chatEndpoints.publicId, input.publicId)));
    return row!;
  }

  return {
    async openSlackDm(companyId: string, endpointId: string, memberId: string, tx: Executor = db) {
      const { endpoint, authorization } = await slackAuthorization(companyId, endpointId, tx);
      const member = await deps.slack.describeUser({ authorization, userId: memberId });
      if (member.isBot || !endpoint.providerAccountId || !member.activeWorkspaceIds.includes(endpoint.providerAccountId)) {
        throw new SlackApiError("user_not_in_workspace");
      }
      return deps.slack.openDirectMessage({ authorization, userId: memberId });
    },
    async postSlackInboxMessage(companyId: string, endpointId: string, input: Omit<Parameters<SlackClient["postMessage"]>[0], "authorization">, tx: Executor = db) {
      return deps.slack.postMessage({ ...input, authorization: (await slackAuthorization(companyId, endpointId, tx)).authorization });
    },
    async updateSlackInboxMessage(companyId: string, endpointId: string, input: Omit<Parameters<SlackClient["updateMessage"]>[0], "authorization">, tx: Executor = db) {
      return deps.slack.updateMessage({ ...input, authorization: (await slackAuthorization(companyId, endpointId, tx)).authorization });
    },
    async findSlackInboxMessage(companyId: string, endpointId: string, input: Omit<Parameters<SlackClient["findPostedMessage"]>[0], "authorization">, tx: Executor = db) {
      return deps.slack.findPostedMessage({ ...input, authorization: (await slackAuthorization(companyId, endpointId, tx)).authorization });
    },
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
     * state Slack carries through the browser has to be findable when it comes back.
     */
    async startSlackInstall(companyId: string, input: ChatSlackInstallStart, installedBy: RequestActor | null): Promise<ChatSlackInstallStarted> {
      const agent = await requireAgent(companyId, input.agentId);
      const publicId = newPublicId();
      const keys = chatSecretKeys("slack", publicId);
      // Straight to the vault, before anything is written that names them. None of the three is ever a column.
      await deps.secrets.put(companyId, keys.clientSecret!, input.clientSecret);
      await deps.secrets.put(companyId, keys.verification!, input.signingSecret);
      const connectionId = await provisionConnection(companyId, "slack", publicId, `Slack (${agent.name})`);
      const state = newState();
      const row = await insertEndpoint({
        companyId,
        provider: "slack",
        publicId,
        connectionId,
        agentId: input.agentId,
        status: "draft",
        messageCode: "install_pending",
        // Who to link once Slack says who authorized the app.
        installedByUserId: installedBy?.kind === "user" ? installedBy.id : null,
        oauthState: state,
        providerClientId: input.clientId,
        providerAccountId: null,
        providerAccountLabel: null,
        botExternalId: null,
        botDisplayName: null,
        rules: input,
      });
      deps.log.info("channel install started", { companyId, provider: "slack", endpointId: row.id, agentId: input.agentId });
      return { endpointId: row.id, authorizationUrl: slackAuthorizationUrl({ clientId: input.clientId, state, redirectUri: callbackUri("slack") }) };
    },

    /**
     * Finish one. Found by state alone, which is why the state is unique and is the only thing about the row that
     * travels through a browser: a code without the matching state belongs to somebody else's install attempt.
     */
    async completeSlackInstall(state: string, code: string): Promise<{ endpointId: string; teamName: string }> {
      const [endpoint] = await db.select().from(chatEndpoints).where(and(eq(chatEndpoints.provider, "slack"), eq(chatEndpoints.oauthState, state), eq(chatEndpoints.status, "draft")));
      if (!endpoint) throw new NotFoundError("No install is waiting for this", {});
      const clientSecret = endpoint.clientSecretKey ? await deps.secrets.readValue(endpoint.companyId, endpoint.clientSecretKey) : null;
      if (!clientSecret || !endpoint.providerClientId) throw new ConflictError("This install is missing what it needs to finish", { endpointId: endpoint.id });
      const installation = await deps.slack.completeInstall({ clientId: endpoint.providerClientId, clientSecret, code, redirectUri: callbackUri("slack") });
      // The whole header value, not the bare token: the connection opens its session with `Authorization` and
      // nothing else, so what is bound has to be what goes on the wire.
      // A Slack endpoint always has a `botTokenSecretKey`: `startSlackInstall` gave it before the browser left. So a
      // null here is a broken row, and it stops the install.
      if (!endpoint.botTokenSecretKey) throw new ConflictError("This install is missing the key its token belongs in", { endpointId: endpoint.id });
      await deps.secrets.put(endpoint.companyId, endpoint.botTokenSecretKey, `Bearer ${installation.botToken}`);
      await bindCredential({ companyId: endpoint.companyId, connectionId: endpoint.connectionId, key: endpoint.botTokenSecretKey, configPath: CONNECTION_SHAPE["slack"].configPath, label: `Slack (${installation.teamName})` });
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
      await linkInstaller(endpoint, "slack", installation.teamId, installation.authedUserId);
      deps.log.info("channel install completed", { companyId: endpoint.companyId, provider: "slack", endpointId: endpoint.id });
      return { endpointId: endpoint.id, teamName: installation.teamName };
    },

    /**
     * Begin a Discord install.
     *
     * The bot token is asked for up front and checked here, before a browser is opened: Discord's OAuth grant
     * never hands one over — a bot token is minted once on the application's page — so a wrong one would otherwise
     * not surface until the first message nobody could answer.
     */
    async startDiscordInstall(companyId: string, input: ChatDiscordInstallStart, installedBy: RequestActor | null): Promise<ChatDiscordInstallStarted> {
      const agent = await requireAgent(companyId, input.agentId);
      // `Bot <token>` is Discord's own scheme and the whole header value, so what the vault holds is what goes on
      // the wire — the same rule Slack's `Bearer` follows, and the reason nobody assembles a header twice.
      const authorization = `Bot ${input.botToken}`;
      const bot = await deps.discord.describeBot({ authorization }).catch(() => {
        throw new ValidationError("Discord did not accept that bot token", { fields: [{ path: "botToken", message: "Check the token on your application's Bot page" }] });
      });

      const publicId = newPublicId();
      const keys = chatSecretKeys("discord", publicId);
      await deps.secrets.put(companyId, keys.clientSecret!, input.clientSecret);
      // Lower-cased on the way in, so the verification path never has to care which case Discord's page printed.
      await deps.secrets.put(companyId, keys.verification!, input.publicKey.toLowerCase());
      await deps.secrets.put(companyId, keys.botToken, authorization);
      const connectionId = await provisionConnection(companyId, "discord", publicId, `Discord (${agent.name})`);
      await bindCredential({ companyId: companyId, connectionId: connectionId, key: keys.botToken, configPath: CONNECTION_SHAPE["discord"].configPath, label: `Discord (${bot.username})` });
      const state = newState();
      const row = await insertEndpoint({
        companyId,
        provider: "discord",
        publicId,
        connectionId,
        agentId: input.agentId,
        status: "draft",
        messageCode: "install_pending",
        installedByUserId: installedBy?.kind === "user" ? installedBy.id : null,
        oauthState: state,
        providerClientId: input.applicationId,
        providerAccountId: null,
        providerAccountLabel: null,
        botExternalId: bot.id,
        botDisplayName: bot.username,
        rules: input,
      });
      deps.log.info("channel install started", { companyId, provider: "discord", endpointId: row.id, agentId: input.agentId });
      return { endpointId: row.id, authorizationUrl: discordAuthorizationUrl({ clientId: input.applicationId, state, redirectUri: callbackUri("discord") }) };
    },

    /** Finish one. Found by state alone, for the reason Slack's is. */
    async completeDiscordInstall(state: string, code: string): Promise<{ endpointId: string; guildName: string }> {
      const [endpoint] = await db.select().from(chatEndpoints).where(and(eq(chatEndpoints.provider, "discord"), eq(chatEndpoints.oauthState, state), eq(chatEndpoints.status, "draft")));
      if (!endpoint) throw new NotFoundError("No install is waiting for this", {});
      const clientSecret = endpoint.clientSecretKey ? await deps.secrets.readValue(endpoint.companyId, endpoint.clientSecretKey) : null;
      if (!clientSecret || !endpoint.providerClientId) throw new ConflictError("This install is missing what it needs to finish", { endpointId: endpoint.id });
      const installation = await deps.discord.completeInstall({ clientId: endpoint.providerClientId, clientSecret, code, redirectUri: callbackUri("discord") });
      await db
        .update(chatEndpoints)
        .set({
          status: "active",
          messageCode: "listening",
          messageParams: {},
          providerAccountId: installation.guildId,
          providerAccountLabel: installation.guildName,
          oauthState: null,
          updatedAt: new Date(),
        })
        .where(eq(chatEndpoints.id, endpoint.id));
      await deps.toolConnections.patchConnection(endpoint.companyId, endpoint.connectionId, { enabled: true, status: "active" });
      await linkInstaller(endpoint, "discord", installation.guildId, installation.authedUserId);
      deps.log.info("channel install completed", { companyId: endpoint.companyId, provider: "discord", endpointId: endpoint.id });
      return { endpointId: endpoint.id, guildName: installation.guildName };
    },

    /**
     * Install a Telegram channel, in one step.
     *
     * There is no OAuth and no browser to send anywhere: the token is the install. Telegram is asked who the token
     * belongs to — so a wrong one fails here and not at the first message — and then pointed at this endpoint's own
     * URL with a secret of ours it must hand back on every update.
     *
     * Nobody is linked. Telegram will not say who pasted the token, so the first person to talk to this channel is
     * a stranger to it unless an operator links them or `allowUnlinkedPeople` is on.
     */
    async installTelegram(companyId: string, input: ChatTelegramInstallStart): Promise<ChatEndpoint> {
      const agent = await requireAgent(companyId, input.agentId);
      const bot = await deps.telegram.describeBot({ botToken: input.botToken }).catch(() => {
        throw new ValidationError("Telegram did not accept that bot token", { fields: [{ path: "botToken", message: "Check the token BotFather gave you" }] });
      });

      const publicId = newPublicId();
      const keys = chatSecretKeys("telegram", publicId);
      const webhookSecret = newTelegramWebhookSecret();
      await deps.secrets.put(companyId, keys.botToken, input.botToken);
      await deps.secrets.put(companyId, keys.verification!, webhookSecret);
      const connectionId = await provisionConnection(companyId, "telegram", publicId, `Telegram (${agent.name})`);
      await bindCredential({ companyId: companyId, connectionId: connectionId, key: keys.botToken, configPath: CONNECTION_SHAPE["telegram"].configPath, label: `Telegram (@${bot.username})` });

      /**
       * The webhook, registered before the row goes active. The URL carries the endpoint's public id and no token;
       * what proves an update is the secret, which travels in a header Telegram sets and logs do not record.
       */
      await deps.telegram
        .registerWebhook({ botToken: input.botToken, url: inboundUrl("telegram", publicId), secretToken: webhookSecret, allowedUpdates: TELEGRAM_ALLOWED_UPDATES })
        .catch(() => {
          throw new ConflictError("Telegram would not accept this channel's address", { provider: "telegram" });
        });

      const row = await insertEndpoint({
        companyId,
        provider: "telegram",
        publicId,
        connectionId,
        agentId: input.agentId,
        status: "active",
        messageCode: "listening",
        // Nothing to link, and nothing to carry through a browser.
        installedByUserId: null,
        oauthState: null,
        providerClientId: null,
        providerAccountId: String(bot.id),
        providerAccountLabel: `@${bot.username}`,
        botExternalId: String(bot.id),
        botDisplayName: bot.username,
        rules: input,
      });
      await deps.toolConnections.patchConnection(companyId, connectionId, { enabled: true, status: "active" });
      deps.log.info("channel install completed", { companyId, provider: "telegram", endpointId: row.id, agentId: input.agentId });
      return toEndpoint(row, agent.name);
    },

    /**
     * Install a Microsoft Teams channel, in one step.
     *
     * Also one step, and for the opposite reason to Telegram's: there is nothing to register, because Microsoft
     * will not come to us until an operator pastes this endpoint's `inboundUrl` into their bot's messaging
     * endpoint. What this does is prove the app id and password are a working pair now rather than at the first
     * message, and write the row so the URL to paste exists.
     *
     * Nobody is linked: Microsoft never says who registered the application.
     */
    async installTeams(companyId: string, input: ChatTeamsInstallStart): Promise<ChatEndpoint> {
      const agent = await requireAgent(companyId, input.agentId);
      await deps.teams.signIn({ appId: input.appId, appPassword: input.appPassword, tenantId: input.tenantId }).catch(() => {
        throw new ValidationError("Microsoft did not accept that app id and password", { fields: [{ path: "appPassword", message: "Check the client secret on your app registration" }] });
      });

      const publicId = newPublicId();
      const keys = chatSecretKeys("teams", publicId);
      await deps.secrets.put(companyId, keys.botToken, input.appPassword);
      const connectionId = await provisionConnection(companyId, "teams", publicId, `Microsoft Teams (${agent.name})`);
      await bindCredential({ companyId: companyId, connectionId: connectionId, key: keys.botToken, configPath: CONNECTION_SHAPE["teams"].configPath, label: "Microsoft Teams" });
      const row = await insertEndpoint({
        companyId,
        provider: "teams",
        publicId,
        connectionId,
        agentId: input.agentId,
        status: "active",
        messageCode: "listening",
        installedByUserId: null,
        oauthState: null,
        providerClientId: input.appId,
        // The tenant is the account, and it is also what a reply's token is minted against.
        providerAccountId: input.tenantId,
        providerAccountLabel: null,
        // Microsoft addresses the bot by its app id, and every inbound activity names it as the recipient.
        botExternalId: input.appId,
        botDisplayName: null,
        rules: input,
      });
      await deps.toolConnections.patchConnection(companyId, connectionId, { enabled: true, status: "active" });
      deps.log.info("channel install completed", { companyId, provider: "teams", endpointId: row.id, agentId: input.agentId });
      return toEndpoint(row, agent.name);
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
     * stranger who could turn the rule off. It is also the only way a Telegram or Teams channel gets its first
     * linked person, since neither install can name one.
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

    handleInbound,
    publishComment,
  };
}

export type ChatChannelsService = ReturnType<typeof createChatChannelsService>;
