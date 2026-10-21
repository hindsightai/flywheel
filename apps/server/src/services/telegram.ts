import { randomBytes, timingSafeEqual } from "node:crypto";

/**
 * Telegram, as a seam.
 *
 * The same two halves as `slack.ts` and `discord.ts`, and the verification half is the one worth reading, because
 * Telegram signs nothing.
 *
 * **Why the URL does not carry the token.** Every walkthrough wires a Telegram bot up by putting the bot token in
 * the webhook path — `/telegram/<token>` — and treating "only Telegram knows this URL" as the authentication. It
 * is not. A URL is written down by everything it passes: the access log of every proxy in front of us, the
 * referrer of anything the path ever links to, a crash report, a `curl` in somebody's shell history, an error page
 * from a load balancer, the monitoring that records slow paths by name. A token in a path is a token in a dozen
 * plaintext files nobody is guarding, and it is the *bot's* token — the credential that reads every message the
 * bot can see and writes as the bot to everyone it can reach. So the path here carries the endpoint's public id,
 * which is an address and nothing more, and the proof is a secret of our own in a header: `setWebhook` takes a
 * `secret_token`, Telegram returns it on every update as `X-Telegram-Bot-Api-Secret-Token`, and headers are the one
 * part of a request that routine logging leaves alone. The bot token never leaves the vault and never appears in a
 * URL we publish.
 *
 * The cost of Telegram not signing anything is real and worth naming: this check proves the sender holds a secret
 * we chose, not that these particular bytes are unaltered. TLS carries the integrity. There is nothing better
 * available — Telegram offers no signature — and a shared secret in a header is what the provider gives us.
 */

/** Why a request was not believed. A code, because none of this is ever shown to anybody. */
export type TelegramSignatureFailure = "missing_headers" | "signature_mismatch";
export type TelegramSignatureResult = { ok: true } | { ok: false; reason: TelegramSignatureFailure };

/**
 * A secret for Telegram to hand back to us. Telegram allows 1–256 characters of `A-Za-z0-9_-`, which is exactly
 * base64url, so 32 bytes of it is both legal and far past guessing.
 */
export const newTelegramWebhookSecret = (): string => randomBytes(32).toString("base64url");

/**
 * Is this request from Telegram?
 *
 * Takes the raw body even though it does not read it, and that is deliberate: every door in this product has the
 * same signature, so the one call site cannot tell them apart and cannot accidentally parse before it verifies.
 *
 * `timingSafeEqual` over equal-length buffers, for the Slack reason: a `===` would leak the expected secret one
 * byte at a time to anyone willing to time the responses, and here the expected secret is the whole of the
 * authentication.
 */
export function verifyTelegramSecret(input: { rawBody: string; secretToken: string | undefined; webhookSecret: string }): TelegramSignatureResult {
  if (!input.secretToken) return { ok: false, reason: "missing_headers" };
  const a = Buffer.from(input.webhookSecret, "utf8");
  const b = Buffer.from(input.secretToken, "utf8");
  // timingSafeEqual throws on a length mismatch, which would itself be a side channel; a wrong length is simply wrong.
  if (a.length !== b.length) return { ok: false, reason: "signature_mismatch" };
  return timingSafeEqual(a, b) ? { ok: true } : { ok: false, reason: "signature_mismatch" };
}

/**
 * Who a bot token belongs to.
 *
 * `username` matters as much as `id` here, and more than it does for the other three providers: Telegram writes a
 * mention as `@username` and gives no id to match on, so this is what `requireAtMention` compares against. That is
 * safe for the reason the Slack display-name match was not — a bot's username is globally unique and only BotFather
 * can change it, so no member of a group can take it or impersonate it by renaming themselves.
 */
export interface TelegramBot {
  id: number;
  username: string;
}

/** Where a sent message landed, so the pair can be recorded. */
export interface TelegramSentMessage {
  messageId: number;
}

/**
 * The calls this slice makes against Telegram, and no others.
 *
 * Three. `describeBot` and `registerWebhook` are the whole install — there is no OAuth and no browser to send
 * anywhere — and `sendMessage` is the outbound half.
 */
export interface TelegramClient {
  /** Who this token belongs to. Asked at install, so a bad token fails before anything is written. */
  describeBot(input: { botToken: string }): Promise<TelegramBot>;
  /**
   * Point the bot at this endpoint's own URL, with a secret of ours it must hand back.
   *
   * `allowedUpdates` is the narrowing that matters: a bot that asks for everything is told about edits, reactions,
   * joins, polls and payments, and this slice turns exactly one kind of update into work.
   */
  registerWebhook(input: { botToken: string; url: string; secretToken: string; allowedUpdates: readonly string[] }): Promise<void>;
  /** Say something in a chat, in a forum topic or as a reply where the conversation has one. */
  sendMessage(input: { botToken: string; chatId: string; text: string; messageThreadId?: number | undefined; replyToMessageId?: number | undefined }): Promise<TelegramSentMessage>;
}

/**
 * Telegram answers 200 with `ok: false` for application failures, as Slack does, so the body decides and not the
 * status. The numeric `error_code` is carried and the `description` is not: it is Telegram's wording, it reaches a
 * log line, and it is not copy this product wrote.
 */
export class TelegramApiError extends Error {
  constructor(readonly errorCode: string) {
    super("telegram refused the call");
    this.name = "TelegramApiError";
  }
}

const TELEGRAM_API = "https://api.telegram.org";

/** The real client. */
export function createTelegramClient(deps: { fetch?: typeof fetch } = {}): TelegramClient {
  const doFetch = deps.fetch ?? fetch;

  /**
   * Telegram's API takes the bot token as a path segment and offers no header alternative, so this one URL is the
   * single place in this product where a credential is in a URL — ours, outbound, over TLS, to Telegram itself.
   * That is Telegram's design and not a choice; what we *do* choose is that our own inbound URL carries no token.
   */
  async function call<T>(botToken: string, method: string, body: unknown): Promise<T> {
    const response = await doFetch(`${TELEGRAM_API}/bot${botToken}/${method}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const payload = (await response.json().catch(() => ({}))) as { ok?: boolean; error_code?: number; result?: unknown };
    if (!payload.ok) throw new TelegramApiError(String(payload.error_code ?? response.status));
    return payload.result as T;
  }

  return {
    async describeBot({ botToken }) {
      const me = await call<{ id?: number; username?: string }>(botToken, "getMe", {});
      if (typeof me.id !== "number" || !me.username) throw new TelegramApiError("no_bot_identity");
      return { id: me.id, username: me.username };
    },

    async registerWebhook({ botToken, url, secretToken, allowedUpdates }) {
      await call<boolean>(botToken, "setWebhook", { url, secret_token: secretToken, allowed_updates: allowedUpdates, drop_pending_updates: true });
    },

    async sendMessage({ botToken, chatId, text, messageThreadId, replyToMessageId }) {
      const sent = await call<{ message_id?: number }>(botToken, "sendMessage", {
        chat_id: chatId,
        text,
        ...(messageThreadId === undefined ? {} : { message_thread_id: messageThreadId }),
        // `allow_sending_without_reply` keeps a deleted parent from turning an answer into a refused call.
        ...(replyToMessageId === undefined ? {} : { reply_to_message_id: replyToMessageId, allow_sending_without_reply: true }),
      });
      if (typeof sent.message_id !== "number") throw new TelegramApiError("no_message_id");
      return { messageId: sent.message_id };
    },
  };
}

/**
 * The updates a channel asks to be told about, and nothing else.
 *
 * One kind. A Telegram bot that does not narrow this is told about every edit, reaction, join, poll answer and
 * payment in every chat it is in, and this slice turns a message into work and does nothing with the rest — so
 * asking for the rest would be collecting a group's activity for no purpose.
 */
export const TELEGRAM_ALLOWED_UPDATES = ["message"] as const;
