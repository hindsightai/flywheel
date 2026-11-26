import { asksToReadTheWeb } from "../../src/domain/web-access";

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
