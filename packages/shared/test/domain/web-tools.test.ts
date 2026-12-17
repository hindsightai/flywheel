import { asksToReadTheWeb, webToolAccess } from "../../src/domain/web-tools";

describe("asksToReadTheWeb", () => {
  /** The ask that found this, in the Chief's own words, from Harbourline Safety. */
  it("reads the Chief's ask for three public safety sites as a web ask", () => {
    expect(
      asksToReadTheWeb({
        account: "Web page reading: RNLI, RLSS and British Canoeing",
        purpose:
          "The team reads the public safety pages of RNLI, RLSS and British Canoeing for cold water shock times, water temperature figures and self-rescue steps. My web search and page fetch tools are not approved in this company, so no agent can open a source page.",
      }),
    ).toBe(true);
  });

  it("reads the phrases an agent writes for the same ask", () => {
    const purpose = "The analyst needs it to finish the gate.";
    for (const account of ["WebSearch and WebFetch", "Read the web", "Browsing the web", "Page fetch", "Web access"]) {
      expect(asksToReadTheWeb({ account, purpose })).toBe(true);
    }
  });

  /** An account ask stays an account ask: the Connectors page is the right door for these. */
  it("leaves an account ask alone, including one whose name holds the word web", () => {
    expect(asksToReadTheWeb({ account: "YouTube Studio", purpose: "The analyst reads watch hours from Studio." })).toBe(false);
    expect(asksToReadTheWeb({ account: "Stripe", purpose: "The finance agent reads last month's revenue." })).toBe(false);
    expect(asksToReadTheWeb({ account: "Google Search Console", purpose: "The marketer reads which queries bring the traffic." })).toBe(false);
    expect(asksToReadTheWeb({ account: "Webflow", purpose: "Publishing the site needs the account." })).toBe(false);
  });
});

describe("webToolAccess", () => {
  const team = "11111111-1111-7111-8111-111111111111";
  const other = "22222222-2222-7222-8222-222222222222";

  it("allows both web tools when no row decides", () => {
    expect(webToolAccess(team, [])).toEqual({ web_search: true, web_fetch: true });
    expect(webToolAccess(null, [])).toEqual({ web_search: true, web_fetch: true });
  });

  it("turns a tool off for every team from the row for every team", () => {
    const rows = [{ businessFunctionId: null, toolName: "web_fetch", permission: "off" }];
    expect(webToolAccess(team, rows)).toEqual({ web_search: true, web_fetch: false });
    expect(webToolAccess(null, rows)).toEqual({ web_search: true, web_fetch: false });
  });

  it("lets the row of a team win over the row for every team, for that team alone", () => {
    const rows = [
      { businessFunctionId: null, toolName: "web_search", permission: "off" },
      { businessFunctionId: team, toolName: "web_search", permission: "allow" },
    ];
    expect(webToolAccess(team, rows).web_search).toBe(true);
    expect(webToolAccess(other, rows).web_search).toBe(false);
    expect(webToolAccess(null, rows).web_search).toBe(false);
  });
});
