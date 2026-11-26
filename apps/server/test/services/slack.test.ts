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
  it("asks for the five scopes a conversation needs and no history scope beyond DMs", () => {
    const url = new URL(slackAuthorizationUrl({ clientId: "1234.5678", state: "abc", redirectUri: "https://hos.example/api/v1/chat/slack/callback" }));
    expect(url.origin + url.pathname).toBe("https://slack.com/oauth/v2/authorize");
    expect(url.searchParams.get("state")).toBe("abc");
    expect(url.searchParams.get("scope")?.split(",")).toEqual([...SLACK_INSTALL_SCOPES]);
    expect(url.searchParams.get("scope")).not.toContain("channels:history");
    expect(url.searchParams.get("scope")).not.toContain("files:read");
  });
});
