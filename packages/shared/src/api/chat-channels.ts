import { z } from "zod";
import { Id } from "../domain/slug";
import { SecretKey } from "./secrets";

/**
 * A channel is the one place in this product where work arrives from the open internet.
 *
 * Everything in this file exists to answer one question before a single byte of a payload is believed: who is
 * allowed to make this company's agents work. The four booleans on an endpoint are that answer, and they are
 * booleans rather than a policy document because an operator has to be able to read their own door at a glance.
 *
 * Four providers share every shape in it. Where a provider needs something the others do not, it goes in that
 * provider's own install shape and nowhere else — there is one endpoint, one conversation and one delivery, and a
 * provider-shaped variant of any of the three would be four rulebooks pretending to be one.
 */

/**
 * The providers an adapter actually answers for. Six, and no seventh: naming one here puts its value in a check
 * constraint and its name on the Connectors page, which reads as a promise, and a promise with no adapter behind
 * it is the one kind of lie a connector list can tell.
 *
 * They differ in exactly one interesting way — how a request proves it came from them — and in little else that
 * reaches this file. Slack signs the bytes with a shared secret; Discord signs them with its own private key and
 * hands us the public half; Telegram signs nothing and instead returns a secret we chose; Microsoft signs a
 * bearer token with keys it publishes; AgentMail signs with Svix over the raw bytes; GitHub signs them with a
 * webhook secret. Everything after that proof is one set of rules.
 *
 * Two of the six are not quite the same shape underneath, and both say so where it matters. `email` has no
 * thread of its own to answer in, which is why `chat_conversations.routing_token` exists, and carries no evidence
 * of who is speaking, which is why it links nobody on install. `github` has no conversation either — its thread
 * is a pull request, its reply is a review comment, and its credential is minted per call from an App key.
 */
export const CHAT_PROVIDERS = ["slack", "discord", "telegram", "teams", "email", "github"] as const;
export const ChatProvider = z.enum(CHAT_PROVIDERS);
export type ChatProvider = z.infer<typeof ChatProvider>;

/**
 * Where an endpoint is in its life. `draft` is an install that has been started and not finished — the row exists
 * only to hold the state the browser carries to the provider and back, and only the two installs that go through a
 * browser ever write one — and it is the one status that accepts nothing inbound. `attention` is a door that is
 * still open but whose last event we could not complete.
 */
export const CHAT_ENDPOINT_STATUSES = ["draft", "active", "paused", "attention", "archived"] as const;
export const ChatEndpointStatus = z.enum(CHAT_ENDPOINT_STATUSES);
export type ChatEndpointStatus = z.infer<typeof ChatEndpointStatus>;

/**
 * What happens when a second message arrives while the agent is still answering the first. `queue` holds it for
 * the run in flight; `drop` refuses it. Named here and stored, though only `queue` is honoured by this slice —
 * the column is the endpoint's own setting and belongs with the other rules, not in a later migration.
 */
export const CHAT_CONCURRENCY_POLICIES = ["queue", "drop"] as const;
export const ChatConcurrencyPolicy = z.enum(CHAT_CONCURRENCY_POLICIES);
export type ChatConcurrencyPolicy = z.infer<typeof ChatConcurrencyPolicy>;

/**
 * What the adapter behind an endpoint can do, so a page never offers a thing the provider cannot. Five, not the
 * thirteen a mature adapter layer needs: a capability nothing reads is a claim nobody checks.
 */
export const ChatCapabilities = z
  .object({
    /** Whether a reply can be a thread, which is what keeps one task's conversation in one place. */
    threads: z.boolean(),
    directMessages: z.boolean(),
    messageEdits: z.boolean(),
    reactions: z.boolean(),
    files: z.boolean(),
  })
  .meta({ id: "ChatCapabilities" });
export type ChatCapabilities = z.infer<typeof ChatCapabilities>;

/** What a conversation is for, as far as this product is concerned: a thread, or a private exchange. */
export const CHAT_CONVERSATION_STATES = ["active", "completed", "unavailable"] as const;
export const ChatConversationState = z.enum(CHAT_CONVERSATION_STATES);
export type ChatConversationState = z.infer<typeof ChatConversationState>;

/**
 * An inbound event's fate. `filtered` is the important one and it is not a failure: it is the door deciding that
 * whoever knocked may not come in, and it is kept so an operator can see the refusals their own rules caused.
 */
export const CHAT_DELIVERY_STATES = ["received", "filtered", "processed", "failed"] as const;
export const ChatDeliveryState = z.enum(CHAT_DELIVERY_STATES);
export type ChatDeliveryState = z.infer<typeof ChatDeliveryState>;

/**
 * Why an event went no further, as a code the web renders. The server composes no sentences, and an inbound
 * refusal is exactly the place where a composed sentence would end up quoting a stranger's text back at an
 * operator. Asserted by exact equality against the `connectors.channels.outcome.*` keys.
 */
export const CHAT_DELIVERY_OUTCOME_CODES = [
  /** A comment was written on a task, or a task was opened. */
  "delivered",
  /** `requireAtMention` is on and the message did not name the bot. */
  "at_mention_required",
  /** The speaker is not linked to anyone here and `allowUnlinkedPeople` is off. */
  "unlinked_person_refused",
  /** A direct message arrived and `allowDirectMessages` is off. */
  "direct_messages_refused",
  /** A channel or group message arrived and `allowGroupChats` is off. */
  "group_chats_refused",
  /** The endpoint is paused, or still a draft install. */
  "endpoint_not_active",
  /** The provider's own bot, or any bot. A channel does not talk to itself. */
  "author_is_a_bot",
  /** Nothing in the payload this adapter knows how to turn into a message. */
  "unsupported_event",
  /**
   * The event belongs to a different installation of the same GitHub App.
   *
   * A GitHub App has one webhook URL for every account it is installed on, so an install somewhere else delivers
   * to this same door. Those events are not this channel's and the refusal is kept rather than silently dropped,
   * because an operator seeing a run of them is seeing somebody else's installation pointed at their instance.
   */
  "foreign_installation",
] as const;
export const ChatDeliveryOutcomeCode = z.enum(CHAT_DELIVERY_OUTCOME_CODES);
export type ChatDeliveryOutcomeCode = z.infer<typeof ChatDeliveryOutcomeCode>;

/** How an external person stands in relation to a user of this company. */
export const CHAT_IDENTITY_LINK_STATUSES = ["pending", "linked", "revoked"] as const;
export const ChatIdentityLinkStatus = z.enum(CHAT_IDENTITY_LINK_STATUSES);
export type ChatIdentityLinkStatus = z.infer<typeof ChatIdentityLinkStatus>;

export const CHAT_PRINCIPAL_KINDS = ["user", "bot", "app"] as const;
export const ChatPrincipalKind = z.enum(CHAT_PRINCIPAL_KINDS);
export type ChatPrincipalKind = z.infer<typeof ChatPrincipalKind>;

/** Whether a linked message came in or went out. Both halves of a pair are rows in the same table. */
export const CHAT_MESSAGE_DIRECTIONS = ["inbound", "outbound"] as const;
export const ChatMessageDirection = z.enum(CHAT_MESSAGE_DIRECTIONS);
export type ChatMessageDirection = z.infer<typeof ChatMessageDirection>;

/**
 * How an endpoint is doing, as a code the web renders into a sentence. Paperclip keeps prose here — a
 * `health_message` and a `last_error` — and we cannot: a provider's error string on an operator's screen is copy
 * the server composed, and in this file it would be copy a stranger could influence.
 */
export const CHAT_MESSAGE_CODES = [
  /** The install was started and the browser has not come back. */
  "install_pending",
  /** Installed, assigned, and listening. */
  "listening",
  /** The operator turned it off. Nothing inbound is read. */
  "paused",
  /** The provider refused the credential this channel opens with. Params: `provider`. */
  "token_rejected",
  /** The last inbound event could not be completed. Params: `code`. */
  "last_event_failed",
  /** Archived; kept for the history its conversations carry. */
  "archived",
] as const;
export const ChatMessageCode = z.enum(CHAT_MESSAGE_CODES);
export type ChatMessageCode = z.infer<typeof ChatMessageCode>;
export const ChatMessageParams = z.record(z.string(), z.union([z.string(), z.number()]));
export type ChatMessageParams = z.infer<typeof ChatMessageParams>;

/**
 * What a listing may say about a channel. No token, no signing secret, and no field one could arrive in: the two
 * `…SecretKey` fields are vault *key names*, so this page and the Secrets page agree on what exists without this
 * page ever holding a value.
 */
export const ChatEndpoint = z
  .object({
    id: Id,
    provider: ChatProvider,
    /** The segment of this endpoint's own inbound URL. Public by construction: it is in a URL the provider holds. */
    publicId: z.string(),
    /**
     * That URL, written out, because for two of the four providers an operator has to paste it somewhere: Discord
     * wants it as the interactions endpoint and Microsoft as the bot's messaging endpoint. It is an address and
     * not a credential — a request bearing it still has to prove itself — which is why a listing may carry it.
     */
    inboundUrl: z.url(),
    status: ChatEndpointStatus,
    /** The one agent that speaks on this channel. The Connectors page says this out loud, by name. */
    agentId: Id,
    agentName: z.string(),
    /** The tool connection this endpoint's credential is bound to, so the vault story is the same as every tool's. */
    connectionId: Id,
    /**
     * Where the channel is installed, as the provider identifies and labels it: a Slack workspace, a Discord
     * server, a Microsoft tenant, the inbox a mailbox belongs to, a GitHub installation and the account it sits
     * on, or — for Telegram, which has no such thing — the bot itself. Metadata an operator reads, never a
     * credential.
     */
    providerAccountId: z.string().nullable(),
    providerAccountLabel: z.string().nullable(),
    botExternalId: z.string().nullable(),
    botDisplayName: z.string().nullable(),
    /** Null for a provider that issues no such thing: a GitHub App has no bot token for this to be the name of. */
    botTokenSecretKey: SecretKey.nullable(),
    /**
     * The vault key naming whatever this provider's inbound requests are checked against, and null when the
     * provider gives us nothing to hold: Microsoft signs its tokens with keys it publishes, so a Teams channel
     * has no verification material of its own and the honest column value is nothing at all.
     */
    signingSecretKey: SecretKey.nullable(),
    /**
     * GitHub only, and null for Slack. A GitHub App has no standing token: it signs a short assertion with its
     * private key and trades that for one that lasts an hour, so the key is the credential and this names it.
     */
    appPrivateKeySecretKey: SecretKey.nullable(),
    /** GitHub only: the App's own numeric id, which its assertion is issued by. Public, and not a credential. */
    providerAppId: z.string().nullable(),
    /**
     * GitHub only: whether the installation covers every repository on the account or a chosen few. GitHub owns
     * that choice — it is made on GitHub's own screen and changed there — so this is read back, never set here.
     */
    repositorySelection: z.enum(["all", "selected"]).nullable(),
    capabilities: ChatCapabilities,
    /** The door. Four answers to "who may make this company's agents work", and nothing else decides it. */
    allowDirectMessages: z.boolean(),
    requireAtMention: z.boolean(),
    allowGroupChats: z.boolean(),
    allowUnlinkedPeople: z.boolean(),
    concurrencyPolicy: ChatConcurrencyPolicy,
    messageCode: ChatMessageCode,
    messageParams: ChatMessageParams.default({}),
    lastEventAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: "ChatEndpoint" });
export type ChatEndpoint = z.infer<typeof ChatEndpoint>;
export const ChatEndpointList = z.object({ items: z.array(ChatEndpoint) }).meta({ id: "ChatEndpointList" });
export type ChatEndpointList = z.infer<typeof ChatEndpointList>;

/**
 * The door, chosen at install time rather than defaulted afterwards, and written once so four installs cannot
 * drift apart. The defaults here are the closed ones: an operator who accepts them gets a channel only their own
 * linked people can use, and only by name. Spread into each install shape rather than nested, because an operator
 * filling in a form is choosing the door and the credentials in one breath.
 */
const doorRules = {
  allowDirectMessages: z.boolean().default(true),
  requireAtMention: z.boolean().default(true),
  allowGroupChats: z.boolean().default(false),
  allowUnlinkedPeople: z.boolean().default(false),
} as const;

/** The agent that will speak on a channel. Required everywhere: a channel with nobody behind it is a dead door. */
const whoAnswers = { agentId: Id } as const;

/**
 * Begin a Slack install.
 *
 * The three credentials come from the operator's own Slack app page and go straight to the vault. They are in a
 * request body and never in a response: `ChatEndpoint` has no field they could come back in.
 */
export const ChatSlackInstallStart = z
  .object({
    ...whoAnswers,
    clientId: z.string().trim().min(1).max(200),
    clientSecret: z.string().trim().min(1).max(4096),
    /** What every inbound request is checked against, before its body is read. */
    signingSecret: z.string().trim().min(1).max(4096),
    ...doorRules,
  })
  .meta({ id: "ChatSlackInstallStart" });
export type ChatSlackInstallStart = z.infer<typeof ChatSlackInstallStart>;

/** Where to send the operator's browser, and the endpoint the callback will finish. */
export const ChatSlackInstallStarted = z.object({ endpointId: Id, authorizationUrl: z.url() }).meta({ id: "ChatSlackInstallStarted" });
export type ChatSlackInstallStarted = z.infer<typeof ChatSlackInstallStarted>;

/**
 * Connect an AgentMail inbox, in one request. There is no browser half: AgentMail is opened with an API key the
 * operator already holds, not an OAuth dance, so there is nothing for a callback to finish.
 *
 * Two fields are missing on purpose.
 *
 * `requireAtMention` is absent because email has no mention. A message arrives addressed to this inbox or it does
 * not arrive at all, and a rule matched against the body — a name in the text — would be a rule any sender can
 * satisfy by typing a word. The endpoint stores it `false` and the page does not offer it.
 *
 * And nothing here links anybody. A Slack install knows who authorized the app and links that one person on that
 * evidence; connecting a mailbox with an API key produces no such person — no mail has arrived, and an API key
 * says which AgentMail account we hold, never which human is at a keyboard. So the operator's own first email is
 * a stranger's until they link the address, and `allowUnlinkedPeople` is the only thing that decides whether a
 * stranger's mail becomes work. Inventing an auto-link from, say, the operator's account email would be reading
 * a forgeable `From` as proof of identity, which is the one thing this provider must never do.
 */
export const ChatEmailInstall = z
  .object({
    ...whoAnswers,
    /** Straight to the vault and bound to this endpoint's tool connection. Never a column, never in a response. */
    apiKey: z.string().trim().min(1).max(4096),
    /** The AgentMail inbox this channel is. Replies come from it, and per-conversation addresses are built on it. */
    address: z.email().max(254),
    /**
     * The door, spelled out rather than spread from `doorRules`, because email has three of those four rules and
     * not the fourth. These two read as "mail addressed to us alone" and "mail where other people are also on the
     * thread" — being cc'd into somebody else's correspondence is a different decision from being written to, and
     * an operator who wants one and not the other can have that.
     */
    allowDirectMessages: z.boolean().default(true),
    allowGroupChats: z.boolean().default(false),
    /** Off by default, as everywhere. On, mail from any address at all can open work here. */
    allowUnlinkedPeople: z.boolean().default(false),
  })
  .strict()
  .meta({ id: "ChatEmailInstall" });
export type ChatEmailInstall = z.infer<typeof ChatEmailInstall>;

/**
 * Begin a Discord install.
 *
 * Four things, because Discord splits what Slack keeps together: the application's id and client secret authorize
 * the install, the bot token is what the agent speaks with, and the public key is what inbound requests are checked
 * against. Discord signs its requests with the matching private key, which it never shares — so the thing we hold
 * is genuinely public, and it is in the vault only because the inbound door has one place it looks for what it
 * checks against.
 */
export const ChatDiscordInstallStart = z
  .object({
    ...whoAnswers,
    /** Discord's application id, which is also its OAuth client id. A snowflake, not a credential. */
    applicationId: z.string().trim().regex(/^[0-9]{15,20}$/, "A Discord application id is 15 to 20 digits"),
    clientSecret: z.string().trim().min(1).max(4096),
    botToken: z.string().trim().min(1).max(4096),
    /** 64 hex characters: Ed25519's public half, as Discord's application page prints it. */
    publicKey: z
      .string()
      .trim()
      .regex(/^[0-9a-fA-F]{64}$/, "A Discord public key is 64 hexadecimal characters"),
    ...doorRules,
  })
  .meta({ id: "ChatDiscordInstallStart" });
export type ChatDiscordInstallStart = z.infer<typeof ChatDiscordInstallStart>;

/** Where to send the operator's browser to add the bot to a server, and the endpoint the callback will finish. */
export const ChatDiscordInstallStarted = z.object({ endpointId: Id, authorizationUrl: z.url() }).meta({ id: "ChatDiscordInstallStarted" });
export type ChatDiscordInstallStarted = z.infer<typeof ChatDiscordInstallStarted>;

/**
 * Install a Telegram channel.
 *
 * One credential and one step, because Telegram has no OAuth and no browser to send anywhere: the token BotFather
 * handed the operator *is* the install. We ask Telegram who the token belongs to, register this endpoint's URL as
 * the bot's webhook with a secret of our own choosing, and the channel is listening.
 *
 * Nothing in this shape names the person doing the install, and Telegram will not tell us — so unlike Slack and
 * Discord, nobody is linked by installing a Telegram channel. Either link somebody by hand afterwards or say so
 * here with `allowUnlinkedPeople`.
 */
export const ChatTelegramInstallStart = z
  .object({
    ...whoAnswers,
    /** `<digits>:<token>`, as BotFather prints it. Checked loosely: the shape, not the secret. */
    botToken: z
      .string()
      .trim()
      .regex(/^[0-9]{5,20}:[A-Za-z0-9_-]{20,}$/, "A Telegram bot token looks like 123456789:AA…"),
    ...doorRules,
  })
  .meta({ id: "ChatTelegramInstallStart" });
export type ChatTelegramInstallStart = z.infer<typeof ChatTelegramInstallStart>;

/**
 * Install a Microsoft Teams channel.
 *
 * One credential and one step, as Telegram, but the other way round: Microsoft will not come to us, so there is
 * nothing to register — the operator pastes this endpoint's own `inboundUrl` into their bot's messaging endpoint
 * once the channel exists. The app password is the only secret; what proves an inbound request is Microsoft's own
 * published signing keys, so this channel holds no verification material at all.
 *
 * Microsoft does not say who registered the application either, so no identity is linked by installing one.
 */
export const ChatTeamsInstallStart = z
  .object({
    ...whoAnswers,
    /** The bot's application (client) id, which is also the audience every inbound token must name. */
    appId: z.uuid(),
    appPassword: z.string().trim().min(1).max(4096),
    /** The directory the app lives in. `botframework.com` stands in for a multi-tenant app. */
    tenantId: z.union([z.uuid(), z.literal("botframework.com")]).default("botframework.com"),
    ...doorRules,
  })
  .meta({ id: "ChatTeamsInstallStart" });
export type ChatTeamsInstallStart = z.infer<typeof ChatTeamsInstallStart>;
/**
 * Begin a GitHub install.
 *
 * Nothing is copied by hand, which is the difference from Slack: GitHub will create the app for us from a
 * description we hand its own page, and then tell us the credentials exactly once. So this body carries no
 * secret at all — only who answers, what the app should be called, and the door.
 */
export const ChatGithubInstallStart = z
  .object({
    /** The agent that will take part in review. Required: a channel with nobody behind it is a dead door. */
    agentId: Id,
    /**
     * What the app is called on GitHub. Globally unique there, so a name somebody else has taken fails on
     * GitHub's own page — before anything here is written.
     */
    appName: z.string().trim().min(1).max(34),
    /**
     * The organization to create the app under. Omitted, GitHub creates it on the account of whoever is signed in
     * to that browser, which for a person trying this out is the right default.
     */
    organization: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/, "A GitHub account name")
      .optional(),
    /**
     * The door, chosen while it is being hung. `requireAtMention` on by default is what keeps an agent out of a
     * review conversation between two people: it answers when it is named, and not otherwise.
     */
    requireAtMention: z.boolean().default(true),
    allowUnlinkedPeople: z.boolean().default(false),
    /** A pull request is a conversation several people are in, so this is the rule GitHub's door turns on. */
    allowGroupChats: z.boolean().default(true),
    /** GitHub has no direct messages. Stored as given so the row says what it is, and nothing reads it. */
    allowDirectMessages: z.boolean().default(false),
  })
  .meta({ id: "ChatGithubInstallStart" });
export type ChatGithubInstallStart = z.infer<typeof ChatGithubInstallStart>;

/**
 * Where to send the operator's browser, and the endpoint the two callbacks will finish.
 *
 * A URL of ours rather than GitHub's, because GitHub's app-creation page is reached by a form POST and not a
 * link: the page this points at is a form that submits itself.
 */
export const ChatGithubInstallStarted = z.object({ endpointId: Id, registrationUrl: z.url() }).meta({ id: "ChatGithubInstallStarted" });
export type ChatGithubInstallStarted = z.infer<typeof ChatGithubInstallStarted>;

/**
 * A repository this channel's installation covers, read live from GitHub.
 *
 * Not stored. Which repositories an installation reaches is GitHub's own record, changed on GitHub's own screen,
 * and a copy of it here would be a second answer that goes stale — and one an operator might trust.
 */
export const ChatGithubRepository = z.object({ fullName: z.string(), private: z.boolean() }).meta({ id: "ChatGithubRepository" });
export type ChatGithubRepository = z.infer<typeof ChatGithubRepository>;
export const ChatGithubRepositoryList = z
  .object({ selection: z.enum(["all", "selected"]).nullable(), items: z.array(ChatGithubRepository) })
  .meta({ id: "ChatGithubRepositoryList" });
export type ChatGithubRepositoryList = z.infer<typeof ChatGithubRepositoryList>;

/** Changing the door after the fact, or who answers it. Every field optional; nothing here can carry a credential. */
export const ChatEndpointPatch = z
  .object({
    agentId: Id.optional(),
    status: z.enum(["active", "paused", "archived"]).optional(),
    allowDirectMessages: z.boolean().optional(),
    requireAtMention: z.boolean().optional(),
    allowGroupChats: z.boolean().optional(),
    allowUnlinkedPeople: z.boolean().optional(),
    concurrencyPolicy: ChatConcurrencyPolicy.optional(),
  })
  .strict()
  .meta({ id: "ChatEndpointPatch" });
export type ChatEndpointPatch = z.infer<typeof ChatEndpointPatch>;

/** One thread or DM, and the task it became. */
export const ChatConversation = z
  .object({
    id: Id,
    endpointId: Id,
    taskId: Id,
    externalConversationId: z.string(),
    externalThreadId: z.string(),
    externalLabel: z.string(),
    isDirectMessage: z.boolean(),
    state: ChatConversationState,
    lastActivityAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: "ChatConversation" });
export type ChatConversation = z.infer<typeof ChatConversation>;
export const ChatConversationList = z.object({ items: z.array(ChatConversation) }).meta({ id: "ChatConversationList" });
export type ChatConversationList = z.infer<typeof ChatConversationList>;

/**
 * One inbound event and what the door decided about it. The `outcome` is why an operator comes to this list: it
 * is the only place that says "your rules refused eleven messages yesterday", which is a thing worth knowing
 * whether or not it was intended.
 */
export const ChatDelivery = z
  .object({
    id: Id,
    endpointId: Id,
    conversationId: Id.nullable(),
    principalId: Id.nullable(),
    providerEventId: z.string(),
    state: ChatDeliveryState,
    outcomeCode: ChatDeliveryOutcomeCode.nullable(),
    receivedAt: z.iso.datetime(),
    processedAt: z.iso.datetime().nullable(),
  })
  .meta({ id: "ChatDelivery" });
export type ChatDelivery = z.infer<typeof ChatDelivery>;
export const ChatDeliveryList = z.object({ items: z.array(ChatDelivery) }).meta({ id: "ChatDeliveryList" });
export type ChatDeliveryList = z.infer<typeof ChatDeliveryList>;

/**
 * Somebody on the other side whom nobody here has vouched for yet.
 *
 * Every field but the id came out of an inbound payload, so this shape is a record of what a stranger says about
 * themselves. It is listed so an operator can link the person they recognise — and so they can see who has been
 * knocking, which with `allowUnlinkedPeople` off is the whole of what an unlinked person achieves.
 */
export const ChatExternalPrincipal = z
  .object({ id: Id, externalId: z.string(), displayName: z.string().nullable(), handle: z.string().nullable() })
  .meta({ id: "ChatExternalPrincipal" });
export type ChatExternalPrincipal = z.infer<typeof ChatExternalPrincipal>;
export const ChatExternalPrincipalList = z.object({ items: z.array(ChatExternalPrincipal) }).meta({ id: "ChatExternalPrincipalList" });
export type ChatExternalPrincipalList = z.infer<typeof ChatExternalPrincipalList>;

/** An operator saying "this external account is this person". The only way a principal is ever named here. */
export const ChatIdentityLinkCreate = z.object({ principalId: Id, userId: Id }).meta({ id: "ChatIdentityLinkCreate" });
export type ChatIdentityLinkCreate = z.infer<typeof ChatIdentityLinkCreate>;
