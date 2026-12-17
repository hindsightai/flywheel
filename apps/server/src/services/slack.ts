import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Slack, as a seam.
 *
 * Two halves, and the order they appear in is the order they run in. `verifySlackSignature` comes first because
 * everything below it is a decision made about a payload, and a payload is not worth a decision until we know
 * Slack sent it. The client half is an interface so a test can answer for Slack without one being reachable.
 */

/** How far out of step with Slack's clock a request may be. Slack's own published window, and the reason the
 * timestamp is signed at all: without a bound, a captured request stays replayable forever. */
export const SLACK_TIMESTAMP_TOLERANCE_SECONDS = 300;

/** Why a request was not believed. A code, because none of this is ever shown to anybody. */
export type SlackSignatureFailure = "missing_headers" | "timestamp_out_of_range" | "signature_mismatch";
export type SlackSignatureResult = { ok: true } | { ok: false; reason: SlackSignatureFailure };

/**
 * Is this request from Slack?
 *
 * Takes the raw body as text and never an object, which is the whole point: Slack signs the bytes it sent, so a
 * body that has been through `JSON.parse` and back cannot be checked against the signature, and a caller holding
 * a parsed object has already done the thing this function exists to gate. The signature covers the version, the
 * timestamp and the body joined by colons; the timestamp is checked separately because a valid signature over a
 * three-day-old request is still a replay.
 *
 * The comparison is `timingSafeEqual` over equal-length buffers. A `===` here would leak the expected digest one
 * byte at a time to anyone willing to time the responses, and the expected digest is enough to forge a request.
 */
export function verifySlackSignature(input: { rawBody: string; signature: string | undefined; timestamp: string | undefined; signingSecret: string; now?: Date }): SlackSignatureResult {
  const { rawBody, signature, timestamp, signingSecret } = input;
  if (!signature || !timestamp) return { ok: false, reason: "missing_headers" };
  const sent = Number(timestamp);
  if (!Number.isFinite(sent)) return { ok: false, reason: "missing_headers" };
  const nowSeconds = Math.floor((input.now ?? new Date()).getTime() / 1000);
  if (Math.abs(nowSeconds - sent) > SLACK_TIMESTAMP_TOLERANCE_SECONDS) return { ok: false, reason: "timestamp_out_of_range" };
  const expected = `v0=${createHmac("sha256", signingSecret).update(`v0:${timestamp}:${rawBody}`).digest("hex")}`;
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(signature, "utf8");
  // timingSafeEqual throws on a length mismatch, which would itself be a side channel; a wrong length is simply wrong.
  if (a.length !== b.length) return { ok: false, reason: "signature_mismatch" };
  return timingSafeEqual(a, b) ? { ok: true } : { ok: false, reason: "signature_mismatch" };
}

/** What `oauth.v2.access` tells us about a finished install. The bot token is the only credential in it. */
export interface SlackInstallation {
  botToken: string;
  botUserId: string;
  teamId: string;
  teamName: string;
  appId: string | null;
  /**
   * The Slack user who completed the install. Slack calls it `authed_user`, and it is the one person in the
   * workspace this product has evidence about: they held admin enough to add an app. That evidence is what the
   * install uses to link them, so the operator who set the channel up can talk to it without first calling an
   * API by hand. Null if Slack omits it — then nobody is linked and the channel behaves as it did before.
   */
  authedUserId: string | null;
}

/** Where a posted message landed, so the pair can be recorded. */
export interface SlackPostedMessage {
  channel: string;
  ts: string;
}

/**
 * The calls this slice makes against Slack, and no others.
 *
 * Narrow on purpose: a connector interface wide enough to be convenient is one nobody can read to find out what
 * a channel is able to do to a workspace. Three calls — finish an install, say something, and ask who somebody
 * is — are the whole of it.
 */
export interface SlackClient {
  /** Exchange the code the operator's browser came back with for a bot token. */
  completeInstall(input: { clientId: string; clientSecret: string; code: string; redirectUri: string }): Promise<SlackInstallation>;
  /**
   * Say something in a channel, optionally inside a thread. `authorization` is the complete header value, which is
   * what the vault holds: the credential a connection opens with is the header, not the token inside it, so there
   * is one stored string and nobody assembles it twice.
   */
  postMessage(input: { authorization: string; channel: string; text: string; threadTs?: string | undefined; clientMessageId?: string | undefined }): Promise<SlackPostedMessage>;
  openDirectMessage(input: { authorization: string; userId: string }): Promise<string>;
  updateMessage(input: { authorization: string; channel: string; ts: string; text: string }): Promise<void>;
  findPostedMessage(input: { authorization: string; channel: string; threadTs?: string | undefined; clientMessageId: string; oldest: string }): Promise<SlackPostedMessage | null>;
  /** Who a user id belongs to, as Slack describes them. Every field of the answer is Slack's claim, not ours. */
  describeUser(input: { authorization: string; userId: string }): Promise<{ displayName: string | null; handle: string | null; isBot: boolean; activeWorkspaceIds: string[] }>;
}

/** Slack answers 200 with `ok: false` for application failures, so the body decides, not the status. */
export class SlackApiError extends Error {
  constructor(readonly slackCode: string, readonly retryAfterMs?: number) {
    super(`slack refused the call`);
    this.name = "SlackApiError";
  }
}

const SLACK_API = "https://slack.com/api";

/**
 * The real client.
 *
 * `error` from Slack is carried as a code on the exception and never as a message: it crosses into a log line
 * and, in one path, into an endpoint's `message_params`, and Slack's wording is not copy this product wrote.
 */
export function createSlackClient(deps: { fetch?: typeof fetch } = {}): SlackClient {
  const doFetch = deps.fetch ?? fetch;

  async function call<T>(method: string, body: URLSearchParams, authorization: string | null): Promise<T> {
    const response = await doFetch(`${SLACK_API}/${method}`, {
      method: "POST",
      signal: AbortSignal.timeout(15_000),
      headers: {
        "content-type": "application/x-www-form-urlencoded; charset=utf-8",
        ...(authorization ? { authorization } : {}),
      },
      body: body.toString(),
    });
    if (response.status === 429) {
      const seconds = Number(response.headers.get("retry-after"));
      throw new SlackApiError("ratelimited", Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 60_000);
    }
    // A proxy or Slack itself may fail after accepting a write. Leave it for reconciliation.
    if (response.status >= 500) throw new Error("Slack delivery status unknown");
    const payload = (await response.json()) as { ok?: boolean; error?: string } & Record<string, unknown>;
    if (!payload.ok) throw new SlackApiError(typeof payload.error === "string" ? payload.error : "unknown");
    return payload as T;
  }

  return {
    async completeInstall({ clientId, clientSecret, code, redirectUri }) {
      // The client secret travels in the body rather than a query string: a URL is logged by things we do not own.
      const body = new URLSearchParams({ client_id: clientId, client_secret: clientSecret, code, redirect_uri: redirectUri });
      const payload = await call<{ access_token?: string; bot_user_id?: string; app_id?: string; team?: { id?: string; name?: string }; authed_user?: { id?: string } }>("oauth.v2.access", body, null);
      if (!payload.access_token || !payload.bot_user_id || !payload.team?.id) throw new SlackApiError("incomplete_installation");
      return {
        botToken: payload.access_token,
        botUserId: payload.bot_user_id,
        teamId: payload.team.id,
        teamName: payload.team.name ?? payload.team.id,
        appId: payload.app_id ?? null,
        authedUserId: payload.authed_user?.id ?? null,
      };
    },

    async postMessage({ authorization, channel, text, threadTs, clientMessageId }) {
      const body = new URLSearchParams({ channel, text, ...(threadTs ? { thread_ts: threadTs } : {}) });
      if (clientMessageId) {
        body.set("client_msg_id", clientMessageId);
        body.set("unfurl_links", "false");
        body.set("unfurl_media", "false");
      }
      const payload = await call<{ channel?: string; ts?: string }>("chat.postMessage", body, authorization);
      if (!payload.ts) throw new SlackApiError("no_message_id");
      return { channel: payload.channel ?? channel, ts: payload.ts };
    },

    async openDirectMessage({ authorization, userId }) {
      const payload = await call<{ channel?: { id?: string } }>("conversations.open", new URLSearchParams({ users: userId }), authorization);
      if (!payload.channel?.id) throw new SlackApiError("no_dm");
      return payload.channel.id;
    },

    async updateMessage({ authorization, channel, ts, text }) {
      await call("chat.update", new URLSearchParams({ channel, ts, text }), authorization);
    },

    async findPostedMessage({ authorization, channel, clientMessageId, oldest, threadTs }) {
      const method = threadTs ? "conversations.replies" : "conversations.history";
      const body = new URLSearchParams({ channel, oldest, inclusive: "true", limit: "100" });
      if (threadTs) body.set("ts", threadTs);
      // Only a positive identifier match proves Slack accepted an uncertain write.
      const cursors = new Set<string>();
      for (;;) {
        const page = await call<{ messages?: Array<{ client_msg_id?: string; ts: string }>; response_metadata?: { next_cursor?: string } }>(method, body, authorization);
        const match = page.messages?.find(message => message.client_msg_id === clientMessageId);
        if (match) return { channel, ts: match.ts };
        const cursor = page.response_metadata?.next_cursor;
        if (!cursor || cursors.has(cursor)) return null;
        cursors.add(cursor);
        body.set("cursor", cursor);
      }
    },

    async describeUser({ authorization, userId }) {
      const payload = await call<{ user?: { real_name?: string; name?: string; is_bot?: boolean; deleted?: boolean; team_id?: string; enterprise_user?: { teams?: string[] }; profile?: { display_name?: string } } }>("users.info", new URLSearchParams({ user: userId }), authorization);
      const user = payload.user ?? {};
      return {
        displayName: user.profile?.display_name || user.real_name || null,
        handle: user.name ?? null,
        isBot: user.is_bot === true,
        activeWorkspaceIds: user.deleted || user.is_bot ? [] : [...new Set([...(user.team_id ? [user.team_id] : []), ...(user.enterprise_user?.teams ?? [])])],
      };
    },
  };
}

/**
 * The scopes an install asks for, and the reason each is here.
 *
 * Deliberately the smallest set that makes a conversation possible. No `files:read`, no `channels:history`: this
 * channel reads the messages Slack pushes to it and nothing it was not handed.
 */
export const SLACK_INSTALL_SCOPES = [
  /** Say something in a channel the bot is in. */
  "chat:write",
  /** Receive messages in channels the bot is a member of. */
  "channels:read",
  /** Receive direct messages, which is the whole of the DM path. */
  "im:history",
  /** Open and read the DM conversation list, so a DM can be answered in place. */
  "im:read",
  "im:write",
  /** Resolve a speaker's user id into the name an operator would recognise. */
  "users:read",
] as const;

/** Where to send the operator's browser to install. State is ours; everything else is Slack's own form. */
export function slackAuthorizationUrl(input: { clientId: string; state: string; redirectUri: string }): string {
  const url = new URL("https://slack.com/oauth/v2/authorize");
  url.searchParams.set("client_id", input.clientId);
  url.searchParams.set("scope", SLACK_INSTALL_SCOPES.join(","));
  url.searchParams.set("redirect_uri", input.redirectUri);
  url.searchParams.set("state", input.state);
  return url.toString();
}
