import { z } from "zod";
import { Id } from "../domain/slug";
import { SecretKey } from "./secrets";

/**
 * A channel is the one place in this product where work arrives from the open internet.
 *
 * Everything in this file exists to answer one question before a single byte of a payload is believed: who is
 * allowed to make this company's agents work. The four booleans on an endpoint are that answer, and they are
 * booleans rather than a policy document because an operator has to be able to read their own door at a glance.
 */

/**
 * Two providers, because two is what this product can actually serve. Naming a third here would put a value in a
 * check constraint that no adapter answers, which reads as a promise on the Connectors page and is not one.
 *
 * `email` is AgentMail, and it is a provider on this model rather than a system beside it: a mail thread is a
 * conversation, an arriving message is a delivery, and the pairing of their message to our comment is a message
 * link. The one thing it does not share is evidence of who is speaking — see `ChatEmailInstall`.
 */
export const CHAT_PROVIDERS = ["slack", "email"] as const;
export const ChatProvider = z.enum(CHAT_PROVIDERS);
export type ChatProvider = z.infer<typeof ChatProvider>;

/**
 * Where an endpoint is in its life. `draft` is an install that has been started and not finished — the row exists
 * only to hold the state the browser carries to Slack and back — and it is the one status that accepts nothing
 * inbound. `attention` is a door that is still open but whose last event we could not complete.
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
  /** Slack refused the bot token. Params: `provider`. */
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
    /** The segment of this endpoint's own inbound URL. Public by construction: it is in a URL Slack holds. */
    publicId: z.string(),
    status: ChatEndpointStatus,
    /** The one agent that speaks on this channel. The Connectors page says this out loud, by name. */
    agentId: Id,
    agentName: z.string(),
    /** The tool connection this endpoint's credential is bound to, so the vault story is the same as every tool's. */
    connectionId: Id,
    /** The Slack workspace, as Slack identifies and labels it. */
    providerAccountId: z.string().nullable(),
    providerAccountLabel: z.string().nullable(),
    botExternalId: z.string().nullable(),
    botDisplayName: z.string().nullable(),
    botTokenSecretKey: SecretKey,
    signingSecretKey: SecretKey,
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
 * Begin a Slack install.
 *
 * The three credentials come from the operator's own Slack app page and go straight to the vault. They are in a
 * request body and never in a response: `ChatEndpoint` has no field they could come back in.
 */
export const ChatSlackInstallStart = z
  .object({
    /** The agent that will speak on this channel. Required: a channel with nobody behind it is a dead door. */
    agentId: Id,
    clientId: z.string().trim().min(1).max(200),
    clientSecret: z.string().trim().min(1).max(4096),
    /** What every inbound request is checked against, before its body is read. */
    signingSecret: z.string().trim().min(1).max(4096),
    /**
     * The door, chosen at install time rather than defaulted afterwards. Defaults here are the closed ones:
     * an operator who accepts them gets a channel only their own linked people can use, and only by name.
     */
    allowDirectMessages: z.boolean().default(true),
    requireAtMention: z.boolean().default(true),
    allowGroupChats: z.boolean().default(false),
    allowUnlinkedPeople: z.boolean().default(false),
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
    /** The agent that answers this mailbox. Required: a door with nobody behind it answers nobody. */
    agentId: Id,
    /** Straight to the vault and bound to this endpoint's tool connection. Never a column, never in a response. */
    apiKey: z.string().trim().min(1).max(4096),
    /** The AgentMail inbox this channel is. Replies come from it, and per-conversation addresses are built on it. */
    address: z.email().max(254),
    /**
     * The door. For email these two read as "mail addressed to us alone" and "mail where other people are also
     * on the thread" — being cc'd into somebody else's correspondence is a different decision from being written
     * to, and an operator who wants one and not the other can have that.
     */
    allowDirectMessages: z.boolean().default(true),
    allowGroupChats: z.boolean().default(false),
    /** Off by default, as everywhere. On, mail from any address at all can open work here. */
    allowUnlinkedPeople: z.boolean().default(false),
  })
  .strict()
  .meta({ id: "ChatEmailInstall" });
export type ChatEmailInstall = z.infer<typeof ChatEmailInstall>;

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

/** An operator saying "this Slack account is this person". The only way a principal is ever named here. */
export const ChatIdentityLinkCreate = z.object({ principalId: Id, userId: Id }).meta({ id: "ChatIdentityLinkCreate" });
export type ChatIdentityLinkCreate = z.infer<typeof ChatIdentityLinkCreate>;
