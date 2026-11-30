import { AccessRequest, AccessRequestCreate, AccessRequestDecide, AccessRequestList, AccessRequestView } from "../../src/api/access-requests";

const ID = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f50";
const NOW = "2026-10-24T12:00:00.000Z";

describe("AccessRequestCreate", () => {
  it("names the account and why the work needs it, with no origins when there is no sign-in page to open", () => {
    expect(AccessRequestCreate.parse({ account: "youtube", purpose: "The analyst reads watch hours from Studio; without it the gate is unmeasured" })).toEqual({
      account: "youtube",
      purpose: "The analyst reads watch hours from Studio; without it the gate is unmeasured",
      origins: [],
      identity: null,
      kind: null,
      seenInBrowser: null,
    });
  });

  it("takes what the agent saw in the browser, and refuses an empty one", () => {
    const base = { account: "youtube", purpose: "To read watch hours" };
    expect(AccessRequestCreate.parse({ ...base, seenInBrowser: "  The page showed the channel @other.  " }).seenInBrowser).toBe("The page showed the channel @other.");
    expect(AccessRequestCreate.safeParse({ ...base, seenInBrowser: " " }).success).toBe(false);
    expect(AccessRequestCreate.safeParse({ ...base, seenInBrowser: "x".repeat(601) }).success).toBe(false);
  });

  it("takes an identity and a kind, both optional", () => {
    expect(AccessRequestCreate.parse({ account: "Google Calendar", purpose: "Book the interview.", identity: "googlecalendar" })).toMatchObject({ identity: "googlecalendar", kind: null });
    expect(AccessRequestCreate.parse({ account: "a calendar", purpose: "Book the interview.", kind: "calendar" }).kind).toBe("calendar");
    expect(AccessRequestCreate.safeParse({ account: "x", purpose: "y", kind: "no-such-kind" }).success).toBe(false);
    expect(AccessRequestCreate.parse({ account: "x", purpose: "y" })).toMatchObject({ identity: null, kind: null });
  });

  it("rejects an empty account, an empty purpose, an origin that is not a url, and more origins than one account has", () => {
    const base = { account: "youtube", purpose: "To read watch hours" };
    expect(AccessRequestCreate.safeParse({ ...base, account: "  " }).success).toBe(false);
    expect(AccessRequestCreate.safeParse({ ...base, purpose: "" }).success).toBe(false);
    expect(AccessRequestCreate.safeParse({ ...base, origins: ["studio.youtube.com"] }).success).toBe(false);
    expect(AccessRequestCreate.safeParse({ ...base, origins: Array.from({ length: 11 }, (_, i) => `https://example.com/${i}`) }).success).toBe(false);
    expect(AccessRequestCreate.parse({ ...base, origins: ["https://studio.youtube.com"] }).origins).toEqual(["https://studio.youtube.com"]);
  });
});

describe("AccessRequestDecide", () => {
  it("refuses a connected decision that names no connection: the ask existed to leave that state", () => {
    const refused = AccessRequestDecide.safeParse({ status: "connected" });
    expect(refused.success).toBe(false);
    expect(refused.error?.issues[0]?.path).toEqual(["connectionId"]);
  });

  it("takes a connected decision with its connection, and a decline with none", () => {
    expect(AccessRequestDecide.parse({ status: "connected", connectionId: ID })).toEqual({ status: "connected", connectionId: ID });
    expect(AccessRequestDecide.parse({ status: "declined" })).toEqual({ status: "declined" });
    expect(AccessRequestDecide.safeParse({ status: "pending" }).success).toBe(false);
  });

  /** The operator's sentence travels with the decision, because "no, use the public API instead" is the useful half of a decline. */
  it("carries an optional note, which is a sentence and not a place for a value", () => {
    expect(AccessRequestDecide.parse({ status: "declined", note: "  Use the public API instead.  " })).toEqual({ status: "declined", note: "Use the public API instead." });
    expect(AccessRequestDecide.safeParse({ status: "declined", note: "x".repeat(601) }).success).toBe(false);
  });
});

describe("AccessRequestView", () => {
  /** The Connectors href is the web's to build from the company slug; only the browser door is the server's to resolve. */
  it("carries the browser door beside the requests, and nothing resembling a href or a credential", () => {
    const request = {
      id: ID,
      companyId: ID,
      account: "youtube",
      purpose: "To read watch hours",
      origins: ["https://studio.youtube.com"],
      requestedBy: { kind: "agent", id: ID },
      status: "pending",
      connectionId: null,
      taskId: null,
      identity: null,
      kind: null,
      ways: null,
      sameLogin: null,
      seenInBrowser: null,
      decidedBy: null,
      decidedAt: null,
      createdAt: NOW,
    };
    expect(AccessRequest.parse(request).status).toBe("pending");
    const view = AccessRequestView.parse({ items: [request], browserConnectionId: null });
    expect(view.browserConnectionId).toBeNull();
    expect(Object.keys(view)).toEqual(["items", "browserConnectionId"]);
    // The agent's own read carries no door at all: neither is an agent's to walk through.
    expect(Object.keys(AccessRequestList.parse({ items: [request] }))).toEqual(["items"]);
  });
});
