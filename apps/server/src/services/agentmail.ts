import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * AgentMail, as a seam.
 *
 * Same shape as `slack.ts`, and for the same reason: verification first, because everything below it is a
 * decision made about a payload and a payload is not worth a decision until we know the provider sent it. The
 * client half is an interface so a test can answer for a mail provider without one being reachable.
 */

/** How far out of step with the provider's clock a request may be. Without a bound, a captured one replays forever. */
export const AGENTMAIL_TIMESTAMP_TOLERANCE_SECONDS = 300;

/** Why a request was not believed. A code, because none of this is ever shown to anybody. */
export type AgentMailSignatureFailure = "missing_headers" | "timestamp_out_of_range" | "signature_mismatch";
export type AgentMailSignatureResult = { ok: true } | { ok: false; reason: AgentMailSignatureFailure };

/**
 * Is this request from AgentMail?
 *
 * AgentMail signs its webhooks with the Svix scheme, which is three headers and one HMAC: the signed content is
 * the delivery id, the timestamp and the body joined by dots, the key is the base64 payload of a `whsec_` secret,
 * and the header carries a space-separated list of versioned signatures so a secret can be rotated without a gap.
 *
 * Takes the raw body as text and never an object, which is the whole point: the provider signs the bytes it sent,
 * so a body that has been through `JSON.parse` and back cannot be checked against the signature, and a caller
 * holding a parsed object has already done the thing this function exists to gate.
 *
 * Every comparison is `timingSafeEqual` over equal-length buffers. A `===` here would leak the expected digest
 * one byte at a time to anyone willing to time the responses, and the expected digest is enough to forge a
 * request. The timestamp is checked separately, because a valid signature over a three-day-old request is still
 * a replay.
 */
export function verifyAgentMailSignature(input: {
  rawBody: string;
  id: string | undefined;
  timestamp: string | undefined;
  signature: string | undefined;
  webhookSecret: string;
  now?: Date;
}): AgentMailSignatureResult {
  const { rawBody, id, timestamp, signature, webhookSecret } = input;
  if (!id || !timestamp || !signature) return { ok: false, reason: "missing_headers" };
  const sent = Number(timestamp);
  if (!Number.isFinite(sent)) return { ok: false, reason: "missing_headers" };
  const nowSeconds = Math.floor((input.now ?? new Date()).getTime() / 1000);
  if (Math.abs(nowSeconds - sent) > AGENTMAIL_TIMESTAMP_TOLERANCE_SECONDS) return { ok: false, reason: "timestamp_out_of_range" };

  // `whsec_` is a label on the secret, not part of the key. A secret stored without it is still usable.
  const key = Buffer.from(webhookSecret.startsWith("whsec_") ? webhookSecret.slice("whsec_".length) : webhookSecret, "base64");
  if (key.length === 0) return { ok: false, reason: "signature_mismatch" };
  const expected = Buffer.from(createHmac("sha256", key).update(`${id}.${timestamp}.${rawBody}`).digest("base64"), "utf8");

  // Any one of the offered signatures may be the right one; a wrong version prefix is simply not a candidate.
  for (const candidate of signature.split(" ")) {
    const [version, value] = candidate.split(",", 2);
    if (version !== "v1" || !value) continue;
    const sentSignature = Buffer.from(value, "utf8");
    // timingSafeEqual throws on a length mismatch, which would itself be a side channel; a wrong length is wrong.
    if (sentSignature.length === expected.length && timingSafeEqual(sentSignature, expected)) return { ok: true };
  }
  return { ok: false, reason: "signature_mismatch" };
}

/** One inbound mail, as much of it as this adapter reads. Every field is the provider's claim about a stranger. */
export interface AgentMailMessage {
  inboxId: string;
  threadId: string;
  messageId: string;
  from: string;
  to: string[];
  cc: string[];
  bcc: string[];
  replyTo: string[];
  subject: string;
  text: string;
  /** The message with the quoted history taken off, where the provider offers it. Preferred for a comment body. */
  extractedText: string | null;
  /** Lower-cased header names. Read only to recognise a machine; never to decide where a message goes. */
  headers: Record<string, string>;
  labels: string[];
}

/** What arrived, once the envelope around it is understood. `null` for an event this adapter has no use for. */
export interface AgentMailEvent {
  kind: "message.received";
  message: AgentMailMessage;
}

const asStrings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : typeof value === "string" ? [value] : []);
const asString = (value: unknown, fallback = ""): string => (typeof value === "string" ? value : fallback);

/**
 * The webhook envelope, read without a schema library on purpose.
 *
 * Everything in here is a stranger's claim arriving through a provider, and the only fields that matter are the
 * few named below; a strict parse of the rest would reject a payload for carrying a field AgentMail added this
 * morning, and a channel that stops reading mail because a provider grew a column is worse than one that ignores
 * it. Anything missing or of the wrong type reads as absent, and the caller refuses what it cannot use.
 */
export function readAgentMailEvent(payload: unknown): AgentMailEvent | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const envelope = payload as Record<string, unknown>;
  // Both spellings are in the wild: `event_type: "message.received"` and `type: "message_received"`.
  const kind = asString(envelope.event_type) || asString(envelope.type).replace(/^message_/, "message.");
  if (kind !== "message.received") return null;
  const raw = envelope.message;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const message = raw as Record<string, unknown>;
  const inboxId = asString(message.inbox_id);
  const messageId = asString(message.message_id);
  const threadId = asString(message.thread_id);
  if (!inboxId || !messageId || !threadId) return null;
  const headers: Record<string, string> = {};
  if (message.headers && typeof message.headers === "object" && !Array.isArray(message.headers)) {
    for (const [name, value] of Object.entries(message.headers as Record<string, unknown>)) {
      if (typeof value === "string") headers[name.toLowerCase()] = value;
    }
  }
  return {
    kind: "message.received",
    message: {
      inboxId,
      threadId,
      messageId,
      from: asString(message.from),
      to: asStrings(message.to),
      cc: asStrings(message.cc),
      bcc: asStrings(message.bcc),
      replyTo: asStrings(message.reply_to),
      subject: asString(message.subject),
      text: asString(message.text),
      extractedText: typeof message.extracted_text === "string" ? message.extracted_text : null,
      headers,
      labels: asStrings(message.labels),
    },
  };
}

/** The mailbox this channel is. `inboxId` is AgentMail's handle for it, and for AgentMail that is the address. */
export interface AgentMailInbox {
  inboxId: string;
  address: string;
  displayName: string | null;
  organizationId: string | null;
}

/** A registered webhook. The secret is the only credential AgentMail hands back, and it goes straight to the vault. */
export interface AgentMailWebhook {
  webhookId: string;
  secret: string;
}

/** Where a sent message landed, so the pair can be recorded. */
export interface AgentMailSentMessage {
  messageId: string;
  threadId: string;
}

/**
 * The calls this slice makes against AgentMail, and no others.
 *
 * Narrow on purpose, like the Slack seam: an interface wide enough to be convenient is one nobody can read to
 * find out what a channel is able to do to a mailbox. `authorization` is the complete header value in every
 * call, because the credential a connection opens with is the header and not the token inside it — there is one
 * stored string and nobody assembles it twice.
 */
export interface AgentMailClient {
  /** Prove the key works, and learn which account it belongs to. Nothing is created. */
  inspectKey(input: { authorization: string }): Promise<{ organizationId: string | null }>;
  /** The inbox this channel will be, made if the account does not have it yet. */
  ensureInbox(input: { authorization: string; address: string; displayName: string }): Promise<AgentMailInbox>;
  /** Point the inbox at our own door. The answer carries the secret every inbound request is checked against. */
  createWebhook(input: { authorization: string; inboxId: string; url: string }): Promise<AgentMailWebhook>;
  /**
   * Answer a message, inside its thread.
   *
   * `replyToMessageId` is what makes the provider set `In-Reply-To` and `References` for us, so the thread holds
   * on the other side. `from` and `replyTo` carry the per-conversation address — see `chat-email.ts` for why that
   * is the routing and the threading headers are only the corroboration.
   */
  reply(input: {
    authorization: string;
    inboxId: string;
    replyToMessageId: string;
    from: string;
    replyTo: string;
    text: string;
  }): Promise<AgentMailSentMessage>;
}

/**
 * AgentMail refused a call, as a code and never as a sentence.
 *
 * The provider's own wording crosses into a log line and, in one path, into an endpoint's `message_params`. A
 * provider's prose is not copy this product wrote, and its error bodies can carry addresses and keys, so only
 * the code travels.
 */
export class AgentMailApiError extends Error {
  constructor(
    readonly status: number,
    readonly providerCode: string,
  ) {
    super("agentmail refused the call");
    this.name = "AgentMailApiError";
  }
}

const AGENTMAIL_API = "https://api.agentmail.to/v0";

/** The codes this product is willing to repeat. Anything else becomes `unknown`: a provider's body is not ours. */
const KNOWN_PROVIDER_CODES = new Set([
  "unauthorized",
  "forbidden",
  "not_found",
  "already_exists",
  "resource_taken",
  "validation_error",
  "limit_exceeded",
  "domain_not_verified",
  "rate_limit_exceeded",
  "service_unavailable",
  "internal_error",
]);

/** The real client. One request shape, one error shape, and nothing read out of a response but the fields named. */
export function createAgentMailClient(deps: { fetch?: typeof fetch } = {}): AgentMailClient {
  const doFetch = deps.fetch ?? fetch;

  async function call<T>(path: string, authorization: string, init: { method: string; body?: unknown } = { method: "GET" }): Promise<T> {
    const response = await doFetch(`${AGENTMAIL_API}${path}`, {
      method: init.method,
      headers: { authorization, ...(init.body === undefined ? {} : { "content-type": "application/json" }) },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    });
    if (!response.ok) {
      let code = "unknown";
      try {
        const body = (await response.json()) as { code?: unknown };
        if (typeof body.code === "string" && KNOWN_PROVIDER_CODES.has(body.code)) code = body.code;
      } catch {
        // A malformed or truncated body must not replace the HTTP status, which is the part we can rely on.
      }
      throw new AgentMailApiError(response.status, code);
    }
    return (await response.json()) as T;
  }

  const inboxOf = (payload: { inbox_id?: string; display_name?: string; organization_id?: string }, address: string): AgentMailInbox => ({
    inboxId: payload.inbox_id ?? address,
    address: (payload.inbox_id ?? address).toLowerCase(),
    displayName: payload.display_name ?? null,
    organizationId: payload.organization_id ?? null,
  });

  return {
    async inspectKey({ authorization }) {
      const payload = await call<{ organization_id?: string }>("/auth/me", authorization);
      return { organizationId: payload.organization_id ?? null };
    },

    async ensureInbox({ authorization, address, displayName }) {
      const [username, domain] = address.split("@");
      if (!username || !domain) throw new AgentMailApiError(400, "validation_error");
      try {
        return inboxOf(await call<{ inbox_id?: string; display_name?: string; organization_id?: string }>(`/inboxes/${encodeURIComponent(address)}`, authorization), address);
      } catch (err) {
        // Not there yet is the ordinary case on a first install; anything else is the operator's to fix.
        if (!(err instanceof AgentMailApiError) || err.status !== 404) throw err;
      }
      return inboxOf(
        await call<{ inbox_id?: string; display_name?: string; organization_id?: string }>("/inboxes", authorization, { method: "POST", body: { username, domain, display_name: displayName } }),
        address,
      );
    },

    async createWebhook({ authorization, inboxId, url }) {
      const payload = await call<{ webhook_id?: string; secret?: string }>(`/inboxes/${encodeURIComponent(inboxId)}/webhooks`, authorization, {
        method: "POST",
        body: { url, event_types: ["message.received"] },
      });
      if (!payload.webhook_id || !payload.secret) throw new AgentMailApiError(502, "internal_error");
      return { webhookId: payload.webhook_id, secret: payload.secret };
    },

    async reply({ authorization, inboxId, replyToMessageId, from, replyTo, text }) {
      const payload = await call<{ message_id?: string; thread_id?: string }>(
        `/inboxes/${encodeURIComponent(inboxId)}/messages/${encodeURIComponent(replyToMessageId)}/reply`,
        authorization,
        // `reply_all: false`: a provider that inherited the original Bcc into a reply-all would copy our answer
        // to people the sender hid from each other, which is theirs to reveal and never ours.
        { method: "POST", body: { text, from, reply_to: [replyTo], reply_all: false } },
      );
      if (!payload.message_id) throw new AgentMailApiError(502, "internal_error");
      return { messageId: payload.message_id, threadId: payload.thread_id ?? "" };
    },
  };
}
