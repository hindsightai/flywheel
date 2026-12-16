import { createHmac } from "node:crypto";
import { verifySlackSignature, slackAuthorizationUrl, SLACK_INSTALL_SCOPES } from "../../src/services/slack";

const SECRET = "a-signing-secret-only-slack-and-we-know";
const sign = (timestamp: string, rawBody: string, secret = SECRET) => `v0=${createHmac("sha256", secret).update(`v0:${timestamp}:${rawBody}`).digest("hex")}`;

const NOW = new Date("2026-10-21T12:00:00.000Z");
const TS = String(Math.floor(NOW.getTime() / 1000));

describe("Slack's request signature", () => {
  const body = JSON.stringify({ type: "event_callback", event: { type: "message", text: "hello" } });

  it("believes a request Slack signed", () => {
    expect(verifySlackSignature({ rawBody: body, signature: sign(TS, body), timestamp: TS, signingSecret: SECRET, now: NOW })).toEqual({ ok: true });
  });

  it("refuses a request with no signature at all", () => {
    expect(verifySlackSignature({ rawBody: body, signature: undefined, timestamp: TS, signingSecret: SECRET, now: NOW })).toEqual({ ok: false, reason: "missing_headers" });
    expect(verifySlackSignature({ rawBody: body, signature: sign(TS, body), timestamp: undefined, signingSecret: SECRET, now: NOW })).toEqual({ ok: false, reason: "missing_headers" });
  });

  it("refuses a signature made with somebody else's secret", () => {
    const forged = sign(TS, body, "the-secret-an-attacker-guessed");
    expect(verifySlackSignature({ rawBody: body, signature: forged, timestamp: TS, signingSecret: SECRET, now: NOW })).toEqual({ ok: false, reason: "signature_mismatch" });
  });

  /**
   * The reason the signature covers the body rather than the headers alone: a valid signature over one payload
   * must not carry a different payload in with it.
   */
  it("refuses a valid signature over a body that has been changed since", () => {
    const signature = sign(TS, body);
    const tampered = JSON.stringify({ type: "event_callback", event: { type: "message", text: "delete everything" } });
    expect(verifySlackSignature({ rawBody: tampered, signature, timestamp: TS, signingSecret: SECRET, now: NOW })).toEqual({ ok: false, reason: "signature_mismatch" });
  });

  /** A captured request stays forgeable forever unless the clock is part of what was signed. */
  it("refuses a correctly signed request from six minutes ago", () => {
    const old = String(Number(TS) - 360);
    expect(verifySlackSignature({ rawBody: body, signature: sign(old, body), timestamp: old, signingSecret: SECRET, now: NOW })).toEqual({ ok: false, reason: "timestamp_out_of_range" });
  });

  it("refuses a timestamp that is not a number, rather than comparing against NaN", () => {
    expect(verifySlackSignature({ rawBody: body, signature: sign(TS, body), timestamp: "soon", signingSecret: SECRET, now: NOW })).toEqual({ ok: false, reason: "missing_headers" });
  });

  it("refuses a signature of the wrong length without throwing", () => {
    expect(verifySlackSignature({ rawBody: body, signature: "v0=00", timestamp: TS, signingSecret: SECRET, now: NOW })).toEqual({ ok: false, reason: "signature_mismatch" });
  });
});

describe("the install URL", () => {
  it("asks for the scopes a conversation needs and no history scope beyond DMs", () => {
    const url = new URL(slackAuthorizationUrl({ clientId: "1234.5678", state: "abc", redirectUri: "https://flywheel.example/api/v1/chat/slack/callback" }));
    expect(url.origin + url.pathname).toBe("https://slack.com/oauth/v2/authorize");
    expect(url.searchParams.get("state")).toBe("abc");
    expect(url.searchParams.get("scope")?.split(",")).toEqual([...SLACK_INSTALL_SCOPES]);
    expect(url.searchParams.get("scope")).not.toContain("channels:history");
    expect(url.searchParams.get("scope")).not.toContain("files:read");
  });
});

describe("personal inbox delivery", () => {
  it("opens the linked person's DM and posts an identifiable reply without expanding links", async () => {
    const { createSlackClient } = await import("../../src/services/slack");
    const requests: Array<{ url: string; body: URLSearchParams }> = [];
    const client = createSlackClient({ fetch: async (input, init) => {
      requests.push({ url: String(input), body: new URLSearchParams(String(init?.body)) });
      return Response.json(requests.length === 1 ? { ok: true, channel: { id: "D1" } } : { ok: true, channel: "D1", ts: "2" });
    } });
    const authorization = "Bearer test";
    const channel = await client.openDirectMessage({ authorization, userId: "U1" });
    await client.postMessage({ authorization, channel, text: "A question", threadTs: "1", clientMessageId: "id" });
    expect(requests[0]?.body.get("users")).toBe("U1");
    expect(requests[1]?.body.get("thread_ts")).toBe("1");
    expect(requests[1]?.body.get("unfurl_links")).toBe("false");
    expect(requests[1]?.body.get("client_msg_id")).toBe("id");
  });

  it("finds an accepted reply on a later page of the same thread", async () => {
    const { createSlackClient } = await import("../../src/services/slack");
    const client = createSlackClient({ fetch: async (url, init) => {
      expect(String(url)).toContain("conversations.replies");
      const params = new URLSearchParams(String(init?.body));
      expect([params.get("channel"), params.get("ts")]).toEqual(["D1", "123"]);
      return Response.json(params.has("cursor") ? { ok: true, messages: [{ ts: "125", client_msg_id: "dedup" }] } :
        { ok: true, messages: [{ ts: "124" }], response_metadata: { next_cursor: "second" } });
    } });
    expect(await client.findPostedMessage({ authorization: "test", channel: "D1", threadTs: "123",
      oldest: "122", clientMessageId: "dedup" })).toEqual({ channel: "D1", ts: "125" });
  });

  it("keeps Slack's rate-limit delay even for a non-JSON rejection", async () => {
    const { createSlackClient } = await import("../../src/services/slack");
    const client = createSlackClient({ fetch: async () => new Response("retry later", { status: 429, headers: { "retry-after": "12" } }) });
    await expect(client.postMessage({ authorization: "test", channel: "D1", text: "a" })).rejects.toMatchObject({ slackCode: "ratelimited", retryAfterMs: 12000 });
  });
});
