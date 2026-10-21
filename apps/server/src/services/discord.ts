import { createPublicKey, verify as verifySignature } from "node:crypto";

/**
 * Discord, as a seam.
 *
 * The same two halves as `slack.ts`, in the same order and for the same reason: verification first, because
 * everything below it is a decision about a payload, and a payload is not worth a decision until we know Discord
 * sent it. What differs is the proof. Slack and Discord both sign the bytes, but Slack signs them with a secret we
 * share and Discord signs them with a private key it keeps — so Slack's check is a digest we can also compute and
 * Discord's is a signature only Discord can make. Ours is the public half, and holding it lets us verify and never
 * forge, which is strictly better than a shared secret and the reason the column that names it is called after
 * what it is for rather than after what Slack puts in it.
 */

/** How far out of step with Discord's clock a request may be. The same bound Slack gets, and for the same reason:
 * without one, a captured request stays replayable for as long as the application's key does. Discord publishes no
 * window of its own, so this is ours, and five minutes is the number every other door in this product uses. */
export const DISCORD_TIMESTAMP_TOLERANCE_SECONDS = 300;

/** Why a request was not believed. A code, because none of this is ever shown to anybody. */
export type DiscordSignatureFailure = "missing_headers" | "timestamp_out_of_range" | "malformed_public_key" | "signature_mismatch";
export type DiscordSignatureResult = { ok: true } | { ok: false; reason: DiscordSignatureFailure };

/**
 * The DER wrapper that turns 32 raw bytes into a key Node will verify with.
 *
 * Discord prints its public key as 64 hex characters: the Ed25519 point and nothing else. Node's `createPublicKey`
 * wants a structured key, so the bytes are wrapped in the fixed SubjectPublicKeyInfo prefix for Ed25519 — an
 * algorithm identifier and two lengths, all constant for this curve. Spelled out here rather than fetched from a
 * library because it is twelve bytes and because a reader has to be able to see that nothing about the key is
 * being chosen at runtime.
 */
const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

const ed25519PublicKey = (publicKeyHex: string) => {
  const raw = Buffer.from(publicKeyHex, "hex");
  if (raw.length !== 32) throw new Error("an Ed25519 public key is 32 bytes");
  return createPublicKey({ key: Buffer.concat([ED25519_SPKI_PREFIX, raw]), format: "der", type: "spki" });
};

/**
 * Is this request from Discord?
 *
 * Takes the raw body as text and never an object, exactly as the Slack check does and for the identical reason:
 * Discord signs the bytes it sent, concatenated after the timestamp it sent, so a body that has been through
 * `JSON.parse` and back cannot be checked against the signature — and a caller holding a parsed object has
 * already done the thing this function exists to gate.
 *
 * No `timingSafeEqual` here, and none is needed: `crypto.verify` compares nothing of ours against anything of
 * theirs. It recomputes the curve equation, and there is no expected digest sitting in our memory for a timing
 * attack to extract one byte at a time. A malformed signature or a malformed key is simply a request we do not
 * believe — `verify` is allowed to throw on either, so it is wrapped.
 */
export function verifyDiscordSignature(input: { rawBody: string; signature: string | undefined; timestamp: string | undefined; publicKeyHex: string; now?: Date }): DiscordSignatureResult {
  const { rawBody, signature, timestamp, publicKeyHex } = input;
  if (!signature || !timestamp) return { ok: false, reason: "missing_headers" };
  const sent = Number(timestamp);
  if (!Number.isFinite(sent)) return { ok: false, reason: "missing_headers" };
  const nowSeconds = Math.floor((input.now ?? new Date()).getTime() / 1000);
  if (Math.abs(nowSeconds - sent) > DISCORD_TIMESTAMP_TOLERANCE_SECONDS) return { ok: false, reason: "timestamp_out_of_range" };
  if (!/^[0-9a-fA-F]{128}$/.test(signature)) return { ok: false, reason: "signature_mismatch" };
  let key;
  try {
    key = ed25519PublicKey(publicKeyHex);
  } catch {
    // A key we cannot parse is a configuration fault and not a forgery, which is why it has its own code — but it
    // is still a refusal, and the caller answers it the same way it answers every other.
    return { ok: false, reason: "malformed_public_key" };
  }
  try {
    const signed = Buffer.concat([Buffer.from(timestamp, "utf8"), Buffer.from(rawBody, "utf8")]);
    return verifySignature(null, signed, key, Buffer.from(signature, "hex")) ? { ok: true } : { ok: false, reason: "signature_mismatch" };
  } catch {
    return { ok: false, reason: "signature_mismatch" };
  }
}

/**
 * What a finished Discord install tells us.
 *
 * Note what is *not* in it: a bot token. Discord's authorization-code grant answers with a token for the person
 * who clicked, not for the bot — the bot's own token is minted once on the application's page and the operator
 * hands it over at install-start. So the only things this adds are the server the bot was added to and the person
 * who added it, which is exactly the evidence the installer link is built on.
 */
export interface DiscordInstallation {
  guildId: string;
  guildName: string;
  /**
   * The Discord user who authorized the install, when `identify` was granted. The one person this product has
   * evidence about in a server it has just met: they held enough authority there to add an application. Null if
   * Discord declines to say — then nobody is linked and the channel behaves as a Telegram one does.
   */
  authedUserId: string | null;
}

/** Who the bot token belongs to, which is what makes "did this message name us" and "is this us" answerable. */
export interface DiscordBot {
  id: string;
  username: string;
}

/** Where a posted message landed, so the pair can be recorded. */
export interface DiscordPostedMessage {
  id: string;
}

/**
 * The calls this slice makes against Discord, and no others.
 *
 * Three, the same three Slack has, and narrow for the same reason — except that the third is asked at install time
 * rather than per message: a Discord payload carries the author's name and id inside it, so there is nothing to
 * look up when somebody speaks. `describeBot` is about *us*, not them.
 */
export interface DiscordClient {
  /** Exchange the code the operator's browser came back with for the server and the person who added the bot. */
  completeInstall(input: { clientId: string; clientSecret: string; code: string; redirectUri: string }): Promise<DiscordInstallation>;
  /** Who this bot token belongs to. Asked at install, so a bad token fails before a browser is ever opened. */
  describeBot(input: { authorization: string }): Promise<DiscordBot>;
  /**
   * Say something in a channel, optionally as a reply to the message that started the thread. `authorization` is
   * the complete header value, which is what the vault holds, for the same reason it is for Slack: the credential
   * a connection opens with is the header, not the token inside it.
   */
  postMessage(input: { authorization: string; channelId: string; content: string; replyToMessageId?: string | undefined }): Promise<DiscordPostedMessage>;
}

/**
 * Discord answers a refused call with a status and a numeric code. The status is what decides, unlike Slack where
 * the body does, and the code is carried for the log — never the message, which is Discord's wording and not ours.
 */
export class DiscordApiError extends Error {
  constructor(
    readonly status: number,
    readonly discordCode: string,
  ) {
    super("discord refused the call");
    this.name = "DiscordApiError";
  }
}

const DISCORD_API = "https://discord.com/api/v10";

/** The real client. */
export function createDiscordClient(deps: { fetch?: typeof fetch } = {}): DiscordClient {
  const doFetch = deps.fetch ?? fetch;

  async function call<T>(path: string, init: RequestInit): Promise<T> {
    const response = await doFetch(`${DISCORD_API}${path}`, init);
    const payload = (await response.json().catch(() => ({}))) as { code?: number | string } & Record<string, unknown>;
    if (!response.ok) throw new DiscordApiError(response.status, String(payload.code ?? "unknown"));
    return payload as T;
  }

  return {
    async completeInstall({ clientId, clientSecret, code, redirectUri }) {
      // The client secret travels in the body rather than a query string: a URL is logged by things we do not own.
      const body = new URLSearchParams({ client_id: clientId, client_secret: clientSecret, grant_type: "authorization_code", code, redirect_uri: redirectUri });
      const token = await call<{ access_token?: string; guild?: { id?: string; name?: string } }>("/oauth2/token", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: body.toString(),
      });
      if (!token.access_token || !token.guild?.id) throw new DiscordApiError(400, "incomplete_installation");
      /**
       * Who clicked. A second call, because the grant answers with the server but not the person; the token it
       * answered with is the person's, is used for this one question, and is never stored — the channel speaks
       * with the bot token and has no use for a user's.
       */
      let authedUserId: string | null = null;
      try {
        const me = await call<{ user?: { id?: string } }>("/oauth2/@me", { headers: { authorization: `Bearer ${token.access_token}` } });
        authedUserId = me.user?.id ?? null;
      } catch {
        // `identify` is a scope an operator can decline. Then nobody is linked, which is a worse channel and not a
        // broken one, so the install finishes.
      }
      return { guildId: token.guild.id, guildName: token.guild.name ?? token.guild.id, authedUserId };
    },

    async describeBot({ authorization }) {
      const payload = await call<{ id?: string; username?: string }>("/users/@me", { headers: { authorization } });
      if (!payload.id) throw new DiscordApiError(400, "no_bot_identity");
      return { id: payload.id, username: payload.username ?? payload.id };
    },

    async postMessage({ authorization, channelId, content, replyToMessageId }) {
      const payload = await call<{ id?: string }>(`/channels/${encodeURIComponent(channelId)}/messages`, {
        method: "POST",
        headers: { authorization, "content-type": "application/json" },
        // `message_reference` is how a reply joins a thread in Discord, and `fail_if_not_exists: false` keeps a
        // deleted parent from turning an answer into a refused call: the message is still worth saying.
        body: JSON.stringify({ content, ...(replyToMessageId ? { message_reference: { message_id: replyToMessageId, fail_if_not_exists: false } } : {}) }),
      });
      if (!payload.id) throw new DiscordApiError(400, "no_message_id");
      return { id: payload.id };
    },
  };
}

/**
 * What an install asks for, and why each one is here.
 *
 * `bot` adds the application to a server. `identify` is what lets the callback name the person who added it, which
 * is the whole of the installer link — and it is the narrowest scope Discord has for that: it reads their id and
 * nothing about their servers, their email or their friends.
 */
export const DISCORD_INSTALL_SCOPES = ["bot", "identify"] as const;

/**
 * The permissions the bot is added with, as Discord's bitfield, built from named bits rather than written as a
 * number. Three, and deliberately the smallest set that makes a conversation possible: see a channel, say
 * something in it, and read enough history to reply in a thread. No permission to manage anything, and none to
 * read a server's members.
 */
const DISCORD_PERMISSIONS = {
  viewChannel: 1n << 10n,
  sendMessages: 1n << 11n,
  readMessageHistory: 1n << 16n,
  sendMessagesInThreads: 1n << 38n,
};
export const DISCORD_INSTALL_PERMISSIONS = String(Object.values(DISCORD_PERMISSIONS).reduce((all, bit) => all | bit, 0n));

/** Where to send the operator's browser to add the bot. State is ours; everything else is Discord's own form. */
export function discordAuthorizationUrl(input: { clientId: string; state: string; redirectUri: string }): string {
  const url = new URL("https://discord.com/oauth2/authorize");
  url.searchParams.set("client_id", input.clientId);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", DISCORD_INSTALL_SCOPES.join(" "));
  url.searchParams.set("permissions", DISCORD_INSTALL_PERMISSIONS);
  url.searchParams.set("redirect_uri", input.redirectUri);
  url.searchParams.set("state", input.state);
  return url.toString();
}
